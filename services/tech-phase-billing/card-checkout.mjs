import { consentTime } from './checkout.mjs';
import { cardAuthentication, cardOrderOutcome } from './settlement.mjs';
// Card checkout for Tech Phase PRO (PayPal Expanded Checkout card fields). Internal authenticated-service API: userId
// must come from verified Clerk authentication. The browser only ever sends our subscription id and the PayPal order
// id that this service created for it; prices, plans, 3-D Secure and the vault request are set here.
//
//  start   - reserve the card contract and create a PayPal order (3-D Secure always, save the card on success).
//  capture - after the card fields finished 3-D Secure: re-read the order, require a liability shift of POSSIBLE/YES,
//            capture once (fixed PayPal-Request-Id), then record the payment and grant exactly the first period.
//  settle  - shared with webhooks and the scheduler: apply any Orders v2 answer for one of our card orders.
export const CARD_RESULTS = Object.freeze(['verified', 'payment-pending', 'review-required', 'declined', 'authentication-failed', 'card-currency-unavailable']);
export function cardSalesEnabled(env) { return env?.TECH_PHASE_CARD_BILLING_ENABLED === 'true'; }
/**
 * Currencies offered for card payment. Default both; TECH_PHASE_CARD_CURRENCIES ("USD", "JPY", "JPY,USD") narrows it
 * without a deploy. Sandbox (Nov 29): USD card orders complete, every JPY card order is refused with 422 PAYER_CANNOT_PAY
 * (open question with PayPal). A currency PayPal refuses this way is answered card-currency-unavailable, and the
 * browser offers PayPal for it instead. An invalid value offers no card at all (never a guess).
 */
export function cardCurrencies(env) {
  const raw = env?.TECH_PHASE_CARD_CURRENCIES;
  if (raw === undefined || raw === '') return ['JPY', 'USD'];
  const list = String(raw).split(',').map(s => s.trim());
  return list.length <= 2 && list.every(c => ['JPY', 'USD'].includes(c)) && new Set(list).size === list.length ? ['JPY', 'USD'].filter(c => list.includes(c)) : [];
}
/** PayPal refuses card payment in this currency for this merchant (e.g. JPY in the Japanese Sandbox, Nov 29). */
export const currencyRefused = error => error?.message === 'PAYPAL_DECLINED' && error.detail?.issue === 'PAYER_CANNOT_PAY';
export function cardRenewalsEnabled(env) { return env?.TECH_PHASE_CARD_RENEWALS_ENABLED === 'true'; }
/** Card notifications are processed only while one of the card flags is on; otherwise they are ignored exactly as before. */
export function cardNotificationsEnabled(env) { return cardSalesEnabled(env) || cardRenewalsEnabled(env); }

/** Apply an Orders v2 answer to one of our card orders. Returns 'verified' | 'payment-pending' | 'review-required' | 'declined'. */
export async function settleCardOrder({ store, cards, now = Date.now }, order, remote) {
  let outcome;
  try { outcome = cardOrderOutcome(order, remote, now()); }
  catch { await cards.review(order, 'PROVIDER_MISMATCH', now()); return 'review-required'; }
  if (outcome.state === 'paid' || outcome.state === 'adverse') {
    let state;
    try { state = await cards.settle(order.id, outcome, now()); }
    catch (error) { if (!['PAYMENT_CONFLICT', 'PERIOD_CONFLICT', 'PAYMENT_MISMATCH'].includes(error?.message)) throw error;
      await cards.review(order, error.message, now()); return 'review-required'; }
    if (outcome.state === 'adverse') {
      // Already refunded when we first see it: keep the evidence and hold, as for a refund notification.
      const sub = await cards.subscription(order.subscription_id);
      await store.holdTransaction(outcome.captureId, outcome.reason === 'REFUNDED' ? 'REFUNDED' : 'REVERSED');
      await store.hold(sub.user_id, sub.id, outcome.reason === 'PARTIALLY_REFUNDED' ? 'PARTIALLY_REFUNDED' : 'REFUNDED');
      return 'review-required';
    }
    return state === 'review' ? 'review-required' : 'verified';
  }
  if (outcome.state === 'pending') { await cards.mark(order, 'pending', null, now()); return 'payment-pending'; }
  if (outcome.state === 'declined') { await cards.mark(order, 'declined', outcome.failure, now()); return 'declined'; }
  // Not captured: still the member's to finish (first period), or an answer that needs another look.
  await cards.mark(order, 'uncertain', 'NOT_CAPTURED', now());
  return 'payment-pending';
}

/** The billing page's reconcile for either contract type: card rows re-read their card orders, every other row takes
 * the PayPal Subscriptions reconciliation exactly as before. */
export function contractReconciler({ store, reconciliation, card }) {
  return async (userId, id) => {
    const row = await store.get(userId, id);
    return row?.kind === 'card' ? card.reconcile(userId, id) : reconciliation.reconcile(userId, id);
  };
}

export function cardCheckoutService({ store, cards, paypal, termsVersion, enabled = () => false, currencies = () => ['JPY', 'USD'], now = Date.now }) {
  const result = async (userId, status) => ({ status, ...(await store.entitlement(userId, now())) });
  async function finish(userId, order, remote) {
    const status = await settleCardOrder({ store, cards, now }, order, remote);
    if (status === 'verified' && await store.hasReviewHold(userId, order.subscription_id)) return result(userId, 'review-required');
    return result(userId, status);
  }
  /** Re-read an order whose answer was lost or is pending; never capture again from here. */
  async function reread(userId, order) {
    let remote;
    try { remote = await paypal.getOrder(order.paypal_order_id); } catch { return result(userId, 'payment-pending'); }
    return finish(userId, order, remote);
  }
  return {
    config() {
      if (!enabled()) return { enabled: false };
      const list = currencies();
      if (!list.length) return { enabled: false };
      return { enabled: true, environment: paypal.environment ?? 'sandbox', clientId: paypal.cardClientId(), currencies: list };
    },
    async start(userId, currency, acceptedTerms, period = 'month', consentAt) {
      if (!enabled()) throw Error('BILLING_DISABLED');
      if (!termsVersion || acceptedTerms !== termsVersion) throw Error('TERMS_REQUIRED');
      const agreedAt = consentTime(consentAt, now());
      if (['JPY', 'USD'].includes(currency) && !currencies().includes(currency)) throw Error('CARD_CURRENCY_UNAVAILABLE');
      const { subscription, order } = await cards.reserve(userId, currency, termsVersion, period, agreedAt, now());
      let remote;
      // A lost create answer leaves at most an unapproved PayPal order: nothing can be charged on it without the member.
      try { remote = await paypal.createCardOrder(order); }
      catch (error) {
        await cards.mark(order, 'abandoned', currencyRefused(error) ? 'PAYER_CANNOT_PAY' : 'CREATE_FAILED', now()).catch(() => {});
        if (currencyRefused(error)) throw Error('CARD_CURRENCY_UNAVAILABLE');
        throw error?.message === 'PAYPAL_DECLINED' ? Error('PAYPAL_UNAVAILABLE') : error;
      }
      await cards.bind(order, remote.id, now());
      return { id: subscription.id, orderId: remote.id };
    },
    async capture(userId, id, paypalOrderId) {
      if (!enabled()) throw Error('BILLING_DISABLED');
      const order = await cards.firstOrder(userId, id, paypalOrderId);
      if (!order) throw Error('SUBSCRIPTION_NOT_FOUND');
      if (order.state === 'paid') return result(userId, await store.hasReviewHold(userId, id) ? 'review-required' : 'verified');
      if (['capturing', 'pending', 'uncertain'].includes(order.state)) return reread(userId, order);
      if (order.state === 'declined') return result(userId, order.failure === 'AUTHENTICATION_FAILED' ? 'authentication-failed' : order.failure === 'PAYER_CANNOT_PAY' ? 'card-currency-unavailable' : 'declined');
      if (order.state !== 'created') throw Error('CARD_ORDER_CLOSED');
      const before = await paypal.getOrder(paypalOrderId);
      let outcome;
      try { outcome = cardOrderOutcome(order, before, now()); }
      catch { await cards.review(order, 'PROVIDER_MISMATCH', now()); return result(userId, 'review-required'); }
      if (outcome.state !== 'not-captured') return finish(userId, order, before);
      // 3-D Secure: capture only with a liability shift (POSSIBLE or YES). Otherwise nothing is charged and the
      // member can try again (a new order); this order is closed.
      if (outcome.status !== 'APPROVED' || cardAuthentication(before) !== 'passed') {
        await cards.mark(order, 'declined', 'AUTHENTICATION_FAILED', now());
        return result(userId, 'authentication-failed');
      }
      if (!await cards.claimCapture(order, now())) return reread(userId, await cards.order(order.id));
      let captured;
      try { captured = await paypal.captureOrder(paypalOrderId, order.capture_key); }
      catch (error) {
        if (error?.message === 'PAYPAL_DECLINED') {
          await cards.mark(order, 'declined', error.detail?.issue ?? 'CAPTURE_DECLINED', now());
          return result(userId, currencyRefused(error) ? 'card-currency-unavailable' : 'declined');
        }
        // Unknown result: never capture again with another key. Read the order now; the scheduler and the
        // PAYMENT.CAPTURE.* notifications settle it later if PayPal cannot answer yet.
        await cards.mark(order, 'uncertain', 'CAPTURE_UNKNOWN', now());
        return reread(userId, { ...order, state: 'uncertain' });
      }
      return finish(userId, order, captured);
    },
    /** The billing page's "check again" for a card contract: re-read every order whose answer is not final. */
    async reconcile(userId, id) {
      const sub = await store.get(userId, id);
      if (!sub || sub.kind !== 'card') throw Error('SUBSCRIPTION_NOT_FOUND');
      let status = null;
      for (const order of await cards.openOrders(id)) {
        if (!order.paypal_order_id) continue;
        try { status = (await reread(userId, order)).status; } catch { status = 'payment-pending'; }
      }
      const held = await store.hasReviewHold(userId, id);
      const contract = await cards.contract(id);
      const fallback = held || contract?.state === 'review' ? 'review-required' : ['active', 'past_due', 'stopped', 'ended'].includes(contract?.state) ? 'verified' : 'payment-pending';
      return result(userId, held ? 'review-required' : status === 'payment-pending' ? status : fallback);
    },
  };
}
