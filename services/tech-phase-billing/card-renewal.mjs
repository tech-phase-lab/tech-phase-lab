import { cardOrderOutcome } from './settlement.mjs';
import { settleCardOrder } from './card-checkout.mjs';
// Tech Phase PRO card renewals, one run (modelled on RESOLUTE's renewalJob, services/resolute-api/payments/renewal.mjs).
//  1. settles card orders whose answer is not final (lost answer, PENDING capture): first periods and renewals;
//  2. charges contracts whose paid period has ended: a merchant-initiated SUBSEQUENT charge on the saved card for
//     period n (n = periods paid), at the contract's server price, monthly or yearly, JPY or USD;
//  3. deletes saved cards at PayPal that are no longer needed (auto-renew off, ended contracts);
//  4. sends receipts for every paid charge and the notices (pre-renewal where promised, could not renew, expired card).
// Never: a second charge for the same period (unique index + lock), a charge without a saved card and recorded consent,
// a retry with a new key after an unknown answer, a retry with the same key outside PayPal's idempotency window, a
// charge while a refund, reversal or dispute is under review, or any change to refunds (those stay notification-driven).
export const SAME_KEY_WINDOW = 6 * 3600000;
export const PENDING_LIMIT = 14 * 86400000;
/** Pre-renewal notices by billing period. The current PRO terms promise none; the yearly 30-day notice is proposed in
 * docs/PRO-CARD-COPY-PROPOSAL-2026-11-29.md (card network practice for long intervals). Monthly: none. */
export const UPCOMING_NOTICE_DAYS = Object.freeze({ year: 30 });
const month = at => new Date(at).toISOString().slice(0, 7);
/** The saved card expires before the month of the charge (YYYY-MM compare; a card is valid through its expiry month). */
export const cardExpired = (expiry, at) => typeof expiry === 'string' && /^[0-9]{4}-(0[1-9]|1[0-2])$/.test(expiry) && expiry < month(at);

export function cardRenewalJob({ store, cards, paypal, notify = null, now = Date.now, enabled = false, upcomingDays = UPCOMING_NOTICE_DAYS }) {
  return async () => {
    const report = { enabled, charged: 0, settled: 0, pending: 0, declined: 0, ended: 0, uncertain: 0, review: 0, skipped: 0,
      tokensDeleted: 0, tokenErrors: 0, notices: 0, noticeErrors: 0, errors: 0 };
    if (!enabled) return report;
    const time = now(), clock = () => time;
    const review = async (order, codeName) => { await cards.review(order, codeName, time); report.review++; };
    /** Apply an Orders v2 answer for a renewal; declines go to the retry schedule, not just the order row. */
    async function finish(order, remote, retried = false) {
      if (order.purpose === 'renewal') {
        let outcome;
        try { outcome = cardOrderOutcome(order, remote, time); } catch { return review(order, 'PROVIDER_MISMATCH'); }
        if (outcome.state === 'declined') { report[(await cards.declined(order, outcome.failure, time)) === 'ended' ? 'ended' : 'declined']++; return; }
        if (outcome.state === 'pending' && time - Date.parse(order.created_at) > PENDING_LIMIT) return review(order, 'PENDING_TOO_LONG');
        if (outcome.state === 'not-captured') {
          // PAYER_ACTION_REQUIRED: the bank wants the cardholder present, impossible for a renewal. Nothing was taken.
          if (remote.status === 'PAYER_ACTION_REQUIRED') { report[(await cards.declined(order, 'PAYER_ACTION_REQUIRED', time)) === 'ended' ? 'ended' : 'declined']++; return; }
          return review(order, 'NOT_CAPTURED');
        }
      } else {
        let outcome;
        try { outcome = cardOrderOutcome(order, remote, time); } catch { return review(order, 'PROVIDER_MISMATCH'); }
        if (outcome.state === 'not-captured') {
          // Our capture request never reached PayPal (it says not captured). Within the idempotency window the same
          // PayPal-Request-Id is safe to send again; after it nothing was taken, so the member may simply start again.
          if (!retried && remote.status === 'APPROVED' && time - Date.parse(order.created_at) < SAME_KEY_WINDOW) {
            let captured;
            try { captured = await paypal.captureOrder(order.paypal_order_id, order.capture_key); }
            catch (error) {
              if (error?.message === 'PAYPAL_DECLINED') { await cards.mark(order, 'declined', error.detail?.issue ?? 'CAPTURE_DECLINED', time); report.declined++; return; }
              report.uncertain++; return;
            }
            return finish(order, captured, true);
          }
          await cards.mark(order, 'abandoned', 'NOT_CAPTURED', time); report.skipped++; return;
        }
        if (outcome.state === 'pending' && time - Date.parse(order.created_at) > PENDING_LIMIT) return review(order, 'PENDING_TOO_LONG');
      }
      const status = await settleCardOrder({ store, cards, now: clock }, order, remote);
      if (status === 'verified') report[order.purpose === 'renewal' ? 'charged' : 'settled']++;
      else if (status === 'payment-pending') report.pending++;
      else if (status === 'review-required') report.review++;
      else if (status === 'declined') report.declined++;
    }
    async function charge(order, contract) {
      let remote;
      try { remote = await paypal.chargeVault(order, contract); }
      catch (error) {
        if (error?.message === 'PAYPAL_DECLINED') { report[(await cards.declined(order, error.detail?.issue ?? 'DECLINED', time)) === 'ended' ? 'ended' : 'declined']++; return; }
        await cards.mark(order, 'uncertain', 'CHARGE_UNKNOWN', time); report.uncertain++; return;
      }
      if (!/^[A-Z0-9]{8,32}$/.test(remote?.id ?? '')) { await cards.mark(order, 'uncertain', 'CHARGE_UNKNOWN', time); report.uncertain++; return; }
      await finish(await cards.bindRenewal(order, remote.id, time), remote);
    }
    // 1. Unfinished charges first: they block a new charge for the same period anyway.
    for (const order of await cards.openCharges()) {
      try {
        if (order.paypal_order_id) {
          let remote;
          try { remote = await paypal.getOrder(order.paypal_order_id); }
          catch (error) {
            if (error?.message === 'PAYPAL_RESOURCE_NOT_FOUND' && order.purpose === 'renewal') { await review(order, 'ORDER_NOT_FOUND'); continue; }
            report.uncertain++; continue;
          }
          await finish(order, remote);
        } else if (order.purpose === 'renewal' && time - Date.parse(order.created_at) < SAME_KEY_WINDOW) {
          // The charge answer was lost before we learnt the PayPal order: the same PayPal-Request-Id returns that order.
          const contract = await cards.contract(order.subscription_id);
          if (!contract?.vault_id) { await review(order, 'UNCERTAIN_NO_CARD'); continue; }
          await charge(order, contract);
        } else await review(order, 'UNCERTAIN');
      } catch { report.errors++; }
    }
    // 2. Periods that have ended.
    for (const row of await cards.due(time)) {
      try {
        let contract = row;
        if (cardExpired(contract.expiry, time)) {
          // PayPal may have a newer expiry from the card network; ask before ending anything.
          let fresh = null;
          try { fresh = (await paypal.getPaymentToken(contract.vault_id))?.payment_source?.card?.expiry ?? null; }
          catch (error) { if (error?.message === 'PAYPAL_RESOURCE_NOT_FOUND') { await cards.tokenGone(contract.vault_id, 'TOKEN_DELETED', time); report.ended++; continue; } throw error; }
          if (cardExpired(fresh ?? contract.expiry, time)) { await cards.end(contract.subscription_id, 'CARD_EXPIRED', time); report.ended++; continue; }
          await cards.updateExpiry(contract.subscription_id, fresh, time);
          contract = { ...contract, expiry: fresh };
        }
        const started = await cards.begin(contract, time);
        if (started.skip) { report.skipped++; continue; }
        await charge(started.order, started.contract);
      } catch { report.errors++; }
    }
    // 3. Saved cards that are no longer needed.
    for (const t of await cards.tokensToDelete()) {
      try { await paypal.deletePaymentToken(t.vault_id); await cards.tokenGone(t.vault_id, 'TOKEN_DELETED', time); report.tokensDeleted++; }
      catch { report.tokenErrors++; }
    }
    // 4. Receipts and notices: claimed first; a failed send is retried on later runs with the same idempotency key.
    for (const n of await cards.noticesDue(time, { upcomingDays })) {
      try {
        if (!await cards.claimNotice(n, time)) continue;
        let state = 'failed';
        try { state = notify ? await notify(n) : 'skipped'; } catch { state = 'failed'; }
        if (!['mail', 'skipped', 'failed'].includes(state)) state = 'failed';
        await cards.finishNotice(n, state, time);
        report[state === 'failed' ? 'noticeErrors' : 'notices']++;
      } catch { report.noticeErrors++; }
    }
    return report;
  };
}
