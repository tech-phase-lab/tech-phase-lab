import { CARD_CHANGE_URL, STOP_URL, PRO_CARD_OFFERS, cardPeriod, kickbackOutcome, noticeKey, parseKickback, parseOrderCode, proFormFields, searchPayment } from './robot-payment.mjs';
import { consentTime } from './checkout.mjs';
import { logCheckoutCreated } from './checkout-log.mjs';
const periodOf = minor => Object.values(PRO_CARD_OFFERS).find(o => o.minor === minor)?.period ?? null;
const iso = v => v ? new Date(v).toISOString() : null;
const DAY = 86400000, JST = 9 * 3600000;
/** ROBOT PAYMENT retries a failed automatic charge 7 days later (monthly or longer cycles; help 201513497 / 201513437). */
export const RETRY_DAYS = 7;
/** A charge that lands this long after the paid period ended is still the retry of that cycle (not a fresh start). */
export const RETRY_SPAN = 20 * DAY;
/** 12:00 JST on the JST date `days` after `iso`: the expected retry day shown as the next billing date. */
const retryDay = (iso, days) => { const d = new Date(Date.parse(iso) + JST + days * DAY); return new Date(Date.UTC(d.getUTCFullYear(), d.getUTCMonth(), d.getUTCDate(), 3)).toISOString(); };
/**
 * Tech Phase PRO paid by card through ROBOT PAYMENT. Same ledger as PayPal (subscriptions/payments/periods), so PRO access,
 * the account page and the cancel flow read one source. Only kickbacks change payment state; the return from the card
 * form never does. cards: cardStore(); api: robotPaymentApi() (stop via the static-IP transport when one is configured).
 */
export function cardService({ cards, store, config, api, termsVersion, now = Date.now, search = searchPayment }) {
  const ready = () => { if (!config?.enabled) throw Error('CARD_DISABLED'); };
  async function payment(k) {
    const sub = await cards.byCode(`P${k.order.id.replaceAll('-', '')}`);
    if (!sub) throw Error('SUBSCRIPTION_NOT_FOUND');
    const offer = PRO_CARD_OFFERS[periodOf(sub.minor)];
    if (k.rst === 1 && (k.total !== sub.minor || (k.actp !== null && k.actp !== offer.actp) || (k.acam !== null && k.acam !== sub.minor))) throw Error('PAYMENT_MISMATCH');
    const outcome = kickbackOutcome(k), paidAt = new Date(now()).toISOString();
    // Paid while an earlier (stopped) plan still runs: the new period starts where that one ends (owner, Dec 6), never overlapping it.
    const current = outcome === 'paid' && !sub.rp_first_gid ? await store.entitlement(sub.user_id, now()) : null;
    const startAt = current?.plan === 'pro' && Date.parse(current.proExpiresAt) > Date.parse(paidAt) ? current.proExpiresAt : paidAt;
    return cards.notice(noticeKey(k), sub.id, outcome, async (db, locked) => {
      if (outcome === 'declined') {
        // The member sees CARD_FAILED (PayPal stays). A paid or stopped contract is never downgraded by a late refusal.
        return locked.state === 'creating' ? cards.update(db, locked.id, { card_notice: 'declined' }) : locked;
      }
      if (locked.rp_first_gid && locked.rp_first_gid !== k.gid) throw Error('PAYMENT_CONFLICT');
      const span = { ...cardPeriod(startAt, startAt, offer.period), periodStart: startAt };
      await cards.pay(db, locked, { gid: k.gid, paidAt, ...span});
      // Paid after the checkout was abandoned for PayPal: the money is real, so the access is granted, but the row stays
      // closed and is flagged for the owner (refund or stop in the ROBOT PAYMENT admin screen).
      const late = ['cancelled', 'expired'].includes(locked.state) && await cards.hasOtherOpen(db, locked.user_id, locked.id);
      return cards.update(db, locked.id, { state: late ? locked.state : 'active', rp_first_gid: k.gid, rp_acid: k.acid ?? locked.rp_acid,
        rp_anchor_at: startAt, next_billing_at: span.periodEnd, card_notice: late ? 'charged-after-cancel' : null });
    });
  }
  async function automatic(k) {
    const sub = await cards.byCode(`P${k.order.id.replaceAll('-', '')}`);
    if (!sub || !sub.rp_first_gid || (sub.rp_acid && sub.rp_acid !== k.acid)) throw Error('SUBSCRIPTION_NOT_FOUND');
    const outcome = kickbackOutcome(k), at = new Date(now()).toISOString();
    return cards.notice(noticeKey(k), sub.id, outcome, async (db, locked) => {
      const fields = locked.rp_acid ? {} : { rp_acid: k.acid };
      if (outcome === 'renewed') {
        // A retried charge that succeeds after the paid period ended pays for that same cycle: the new period starts where
        // the last one ended (no lost days, next billing date stays on the contract's day). An on-time charge starts now.
        const last = await cards.lastPeriodEnd(db, locked.id), paid = Date.parse(at);
        const start = last && Date.parse(last) < paid && paid - Date.parse(last) <= RETRY_SPAN ? last : at;
        const span = cardPeriod(iso(locked.rp_anchor_at), start, periodOf(locked.minor));
        await cards.pay(db, locked, { gid: k.gid, paidAt: at, ...span});
        const stopped = locked.state === 'cancelled' || Boolean(locked.cancel_requested_at);
        return cards.update(db, locked.id, { ...fields, next_billing_at: span.periodEnd, state: locked.state === 'cancelled' ? 'cancelled' : 'active',
          card_notice: stopped ? 'charged-after-cancel' : null });
      }
      // Failed, ROBOT PAYMENT retries: the contract stays (never cancelled here); paid periods are untouched, so PRO lasts to the end
      // of the paid period and comes back with the retry. The account page shows the card notice and the retry day as next billing.
      if (outcome === 'retrying') return cards.update(db, locked.id, { ...fields, state: locked.state === 'cancelled' ? 'cancelled' : 'suspended', card_notice: 'retrying',
        ...(locked.state === 'cancelled' ? {} : { next_billing_at: retryDay(at, RETRY_DAYS) }) });
      // stopped / stopped-after-failure: no more charges. Paid periods stay, so PRO lasts to the end of the paid period.
      return cards.update(db, locked.id, { ...fields, state: 'cancelled', next_billing_at: null, card_notice: outcome,
        cancel_requested_at: locked.cancel_requested_at ?? new Date(at) });
    });
  }
  function view(sub) {
    if (!sub) return null;
    const open = !['cancelled', 'expired'].includes(sub.state);
    return { id: sub.id, state: sub.state, period: periodOf(sub.minor), notice: sub.card_notice ?? null,
      paymentNumber: sub.rp_first_gid ?? null, autoChargeNumber: sub.rp_acid ?? null, cancelRequested: Boolean(sub.cancel_requested_at),
      changeUrl: open && sub.rp_first_gid && config.storeId ? `${CARD_CHANGE_URL}?aid=${config.storeId}` : null,
      stopUrl: open && sub.rp_first_gid && config.storeId ? `${STOP_URL}?aid=${config.storeId}` : null };
  }
  return {
    async start(userId, period, acceptedTerms, consentAt, { email = null, language = 'ja' } = {}) {
      ready();
      if (config.mode === 'token') throw Error('TOKEN_METHOD_NOT_BUILT');
      if (!termsVersion || acceptedTerms !== termsVersion) throw Error('TERMS_REQUIRED');
      if (!Object.hasOwn(PRO_CARD_OFFERS, period)) throw Error('INVALID_INPUT');
      const row = await cards.reserve(userId, period, termsVersion, consentTime(consentAt, now()));
      const current = await store.entitlement(userId, now()); // a stopped plan still in its paid period: the new one follows it
      logCheckoutCreated({ provider: 'robotpayment', period, currency: 'JPY', resumed: row.resumed === true });
      return { id: row.id, form: proFormFields(config, { id: row.id, period, email, language, now: now(), startsAt: current.plan === 'pro' ? current.proExpiresAt : null }) };
    },
    /** Read only: the return page polls this until the kickback has arrived. */
    async status(userId, id, gid = null) {
      ready();
      let sub = await cards.get(userId, id);
      if (!sub) throw Error('SUBSCRIPTION_NOT_FOUND');
      // Back from the card form (owner pack pro-thanks-1205): when the inquiry is on, ask ROBOT PAYMENT for this payment now. It goes
      // through the same handler and notice key as the kickback, so whichever arrives first settles it and the other is a no-op.
      if (gid !== null && config.inquiry && config.apiKey && !sub.rp_first_gid && sub.card_notice !== 'declined') {
        let found = null;
        try { found = await search(config, gid); } catch { found = null; } // unreachable: the kickback still settles it
        const order = found && parseOrderCode(found.cod ?? '');
        if (found && order?.line === 'P' && order.id === sub.id && (found.rst === 1 || found.rst === 2)) {
          try { await payment({ kind: 'payment', gid: found.gid, rst: found.rst, order, acid: found.acid, ec: '', total: found.total, actp: null, acam: null }); }
          catch { /* a mismatch is left to the kickback and the owner's review */ }
          sub = await cards.get(userId, id);
        }
      }
      const outcome = sub.rp_first_gid ? 'paid' : sub.card_notice === 'declined' ? 'declined' : 'pending';
      return { id: sub.id, outcome, period: periodOf(sub.minor), amount: String(sub.minor), currency: 'JPY', nextBillingAt: iso(sub.next_billing_at),
        ...(await store.entitlement(userId, now())) };
    },
    /** One kickback (already checked for source and shape by the gateway). Returns 'processed' or 'duplicate'. */
    async kickback(kind, query) {
      ready();
      const k = parseKickback(kind, new URLSearchParams(query));
      // A バンクチェック notice (受付 or 入金) never changes a card contract: PRO bank orders go to bank.mjs (card-wiring.mjs).
      if (k.order.line !== 'P' || k.method === 'bank') throw Error('INVALID_KICKBACK');
      const result = kind === 'payment' ? await payment(k) : await automatic(k);
      return result.duplicate ? 'duplicate' : 'processed';
    },
    /**
     * Cancel = stop automatic billing; PRO stays until the paid period ends (paid periods are never removed).
     * With a static-IP transport the stop API is called now. Without one (12/16 link method) the member finishes on
     * ROBOT PAYMENT's stop form with the two numbers we show; its kickback (rst=4) then closes the contract here.
     */
    async cancel(userId, id) {
      ready();
      const sub = await cards.get(userId, id);
      if (!sub) throw Error('SUBSCRIPTION_NOT_FOUND');
      if (['cancelled', 'expired'].includes(sub.state)) return { status: 'cancelled' };
      if (!sub.rp_first_gid) { await cards.stopped(userId, id); return { status: 'cancelled' }; } // nothing was ever charged
      if (api?.available && sub.rp_acid) {
        try { await api.stopAutoBilling(sub.rp_acid); await cards.stopped(userId, id); return { status: 'cancelled' }; }
        catch { /* fall back to the member's own stop form */ }
      }
      const marked = await cards.requestCancel(userId, id);
      return { status: 'stop-form', card: view(marked) };
    },
    /** Contract projection for the account and billing pages (same shape as the PayPal one, plus card details). */
    async account(userId, payments) {
      ready();
      const sub = await cards.latest(userId);
      if (!sub || !sub.rp_first_gid) return null;
      const summary = await store.entitlement(userId, now());
      // 「解約する」 alone does not stop ROBOT PAYMENT's auto-charge: the contract stays active (card.cancelRequested shows the stop-form
      // guidance again) until ROBOT PAYMENT's stop kickback (rst=4) closes it (owner, Dec 4).
      const active = sub.state === 'active' || sub.state === 'suspended';
      return { accessPlan: summary.plan, verification: 'verified', status: active ? 'active' : summary.plan === 'pro' ? 'renewal-stopped' : 'none',
        autoRenew: active, amount: String(sub.minor), currency: 'JPY', period: periodOf(sub.minor),
        nextBillingAt: active ? iso(sub.next_billing_at) : null, accessExpiresAt: summary.proExpiresAt, startedAt: iso(sub.rp_anchor_at),
        paymentMethod: { provider: 'card', brand: null, last4: null }, payments, unavailableFields: [], reason: null, card: view(sub) };
    },
    view,
  };
}
