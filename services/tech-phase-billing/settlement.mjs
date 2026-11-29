import { offer, planKey, periodOfMinor, MONTHS } from './paypal.mjs';
const reject = () => { throw Error('SETTLEMENT_REVIEW_REQUIRED'); };
export function amountMinor(money, currency) {
  if (money?.currency_code !== currency || typeof money.value !== 'string') return null;
  const pattern = currency === 'JPY' ? /^(0|[1-9]\d{0,8})(?:\.0{1,2})?$/ : /^(0|[1-9]\d{0,8})(?:\.\d{1,2})?$/;
  if (!['JPY','USD'].includes(currency) || !pattern.test(money.value)) return null;
  const [whole, fraction = ''] = money.value.split('.');
  return currency === 'JPY' ? Number(whole) : Number(whole) * 100 + Number(fraction.padEnd(2,'0'));
}
// Calculate each boundary from the original anchor, not from the previous clamped
// month: Jan 31 -> Feb 28 -> Mar 31. Reject dates outside the bounded contract.
export function monthlyBoundary(anchor, count) {
  const date = new Date(anchor);
  if (!Number.isFinite(date.getTime()) || !Number.isInteger(count) || count < 0 || count > 1200) reject();
  const day = date.getUTCDate();
  date.setUTCDate(1); date.setUTCMonth(date.getUTCMonth() + count);
  const last = new Date(Date.UTC(date.getUTCFullYear(),date.getUTCMonth() + 1,0)).getUTCDate();
  date.setUTCDate(Math.min(day,last));
  return date.toISOString();
}
// The billing period (month/year) of a stored contract, from its stored price.
export const localPeriod = local => periodOfMinor(local.currency, local.minor);
export function assertSubscription(local, remote, plans) {
  if (!local?.paypal_id || remote?.id !== local.paypal_id || remote.custom_id !== local.id ||
      !plans[planKey(local.currency, localPeriod(local))] || remote.plan_id !== plans[planKey(local.currency, localPeriod(local))] || (remote.quantity !== undefined && remote.quantity !== '1') ||
      (remote.shipping_amount && amountMinor(remote.shipping_amount,local.currency) !== 0)) reject();
}
// Conservative automatic settlement: only the latest paid regular cycle with a
// matching completed transaction, no arrears, and a consistent monthly schedule.
// Dates alone, cycle counts alone, approval and ACTIVE never grant access.
export function verifiedPeriod(local, remote, transactions, plans, now = Date.now(), storedPeriod = null) {
  assertSubscription(local,remote,plans);
  const period = localPeriod(local), months = MONTHS[period];
  const q = offer(local.currency, period), info = remote.billing_info, cycles = info?.cycle_executions, cycle = cycles?.[0];
  if (!['ACTIVE','CANCELLED','SUSPENDED','EXPIRED'].includes(remote.status) || local.minor !== q.minor ||
      !Array.isArray(cycles) || cycles.length !== 1 || cycle.tenure_type !== 'REGULAR' || cycle.sequence !== 1 ||
      !Number.isInteger(cycle.cycles_completed) || cycle.cycles_completed < 1 ||
      info.failed_payments_count !== 0 || amountMinor(info.outstanding_balance,q.currency) !== 0 ||
      amountMinor(info.last_payment?.amount,q.currency) !== q.minor) reject();
  // A yearly cycle is 12 calendar months from the original anchor (Feb 29 -> Feb 28 -> Feb 29).
  const expectedStart = monthlyBoundary(remote.start_time,(cycle.cycles_completed - 1) * months);
  const expectedEnd = monthlyBoundary(remote.start_time,cycle.cycles_completed * months);
  // PayPal can schedule the first renewal on the following UTC date (observed
  // in Sandbox). Bound that initial offset to less than 24 hours; retain the
  // existing strict renewal rule instead of extrapolating an unverified clock.
  // Never infer extra cycles from an arbitrary next_billing_time.
  const next = Date.parse(info.next_billing_time);
  let start, end;
  if (Number.isFinite(next)) {
    end = new Date(next).toISOString();
    start = cycle.cycles_completed === 1 ? expectedStart : expectedStart.slice(0,10) + end.slice(10);
  } else {
    // Cancellation can remove next_billing_time. Retain an already verified
    // immutable period for this exact payment; do not guess a new expiry.
    if (remote.status === 'ACTIVE' || info.next_billing_time || !storedPeriod) reject();
    start = storedPeriod.periodStart; end = storedPeriod.periodEnd;
  }
  const paid = Date.parse(info.last_payment?.time);
  const endOffset = Date.parse(end) - Date.parse(expectedEnd);
  const firstRenewalOffset = cycle.cycles_completed === 1 && endOffset >= 0 && endOffset < 86400000;
  if (typeof start !== 'string' || typeof end !== 'string' ||
      !Number.isFinite(Date.parse(start)) || !Number.isFinite(Date.parse(end)) ||
      start.slice(0,10) !== expectedStart.slice(0,10) ||
      (end.slice(0,10) !== expectedEnd.slice(0,10) && !firstRenewalOffset) ||
      !Number.isFinite(paid) || paid < Date.parse(start) || paid >= Date.parse(end) || paid > now ||
      !Array.isArray(transactions)) reject();
  const matches = transactions.filter(t => Date.parse(t.time) === paid);
  if (matches.length !== 1) reject();
  const payment = matches[0];
  if (!/^[A-Za-z0-9-]{3,50}$/.test(payment.id ?? '') || payment.status !== 'COMPLETED' ||
      amountMinor(payment.amount_with_breakdown?.gross_amount,q.currency) !== q.minor) reject();
  return { transactionId: payment.id, currency:q.currency, minor:q.minor,
    paidAt:new Date(paid).toISOString(), periodStart:start, periodEnd:end };
}
export function reconciliationService({ store, paypal, plans, now = Date.now }) {
  return {
    async reconcile(userId, id) {
      const local = await store.get(userId,id);
      if (!local?.paypal_id) throw Error('SUBSCRIPTION_NOT_FOUND');
      const first = await paypal.get(local.paypal_id);
      assertSubscription(local,first,plans);
      await store.providerState(userId,id,first.status);
      const paid = Date.parse(first.billing_info?.last_payment?.time);
      if (!Number.isFinite(paid)) return { status:await store.hasReviewHold(userId,id) ? 'review-required' : 'payment-pending', ...(await store.entitlement(userId,now())) };
      if (paid > now()) reject();
      const result = await paypal.transactions(local.paypal_id,new Date(paid - 1000).toISOString(),new Date(paid + 1000).toISOString());
      if (!Array.isArray(result?.transactions)) reject();
      // Compare provider evidence across the transaction fetch to reject a mixed
      // renewal snapshot. Caller retries from durable state, never guessed dates.
      const latest = await paypal.get(local.paypal_id);
      assertSubscription(local,latest,plans);
      if (JSON.stringify([first.status,first.start_time,first.billing_info]) !==
          JSON.stringify([latest.status,latest.start_time,latest.billing_info])) throw Error('SETTLEMENT_RETRY');
      if (result.transactions.some(t => ['REFUNDED','PARTIALLY_REFUNDED'].includes(t.status))) {
        await store.hold(userId,id,result.transactions.find(t=>['REFUNDED','PARTIALLY_REFUNDED'].includes(t.status)).status);
        return { status:'review-required', ...(await store.entitlement(userId,now())) };
      }
      const matches = result.transactions.filter(t => Date.parse(t.time) === paid);
      const storedPeriod = !latest.billing_info?.next_billing_time && matches.length === 1
        ? await store.paidPeriod(userId,id,matches[0].id) : null;
      const payment = verifiedPeriod(local,latest,result.transactions,plans,now(),storedPeriod);
      await store.recordPayment({ eventId:`reconcile.${payment.transactionId}`,eventType:'PAYMENT.SALE.COMPLETED',id,...payment });
      // A crash between the payment and period writes remains FREE and is
      // recoverable. Each insert is immutable and keyed by the same transaction.
      await store.grantPeriod(userId,id,payment);
      return { status:await store.hasReviewHold(userId,id) ? 'review-required' : 'verified', ...(await store.entitlement(userId,now())) };
    },
  };
}

// ---- Card contracts (Orders v2 + saved card). Same rule as above: only a completed capture of the exact server
// price for one of our orders grants a period; order status, dates or browser input alone never do.
const CAPTURE_ID = /^[A-Za-z0-9-]{3,50}$/;
const SKEW = 5 * 60000;
/** 3-D Secure gate before the first capture (https://developer.paypal.com/expanded/3d-secure): continue only when the
 * liability shifts (POSSIBLE or YES). NO, UNKNOWN or a missing result never captures (Japan requires 3-D Secure). */
export const LIABILITY_SHIFT_OK = Object.freeze(['POSSIBLE', 'YES']);
export function cardAuthentication(remote) {
  return LIABILITY_SHIFT_OK.includes(remote?.payment_source?.card?.authentication_result?.liability_shift) ? 'passed' : 'failed';
}
/** Period n of a card contract (0 = first), each boundary from the original anchor with monthlyBoundary:
 * monthly Jan 31 -> Feb 28 -> Mar 31; yearly Feb 29 -> Feb 28 -> Feb 29. Same rule for JPY and USD. */
export function cardPeriod(anchor, index, period) {
  const months = MONTHS[period];
  if (!months || !Number.isInteger(index) || index < 0) reject();
  return { periodStart: monthlyBoundary(anchor, index * months), periodEnd: monthlyBoundary(anchor, (index + 1) * months) };
}
const text = (value, pattern) => typeof value === 'string' && pattern.test(value) ? value : null;
/**
 * What an Orders v2 answer (create, get or capture) says about one of our card orders. Any mismatch with the order we
 * created (PayPal order id, intent, our id, currency, server price, more than one unit or capture) needs review.
 * Returns {state:'paid'|'pending'|'declined'|'adverse'|'not-captured', ...}; never the payer's name or address.
 */
export function cardOrderOutcome(local, remote, now = Date.now()) {
  if (!local?.paypal_order_id || remote?.id !== local.paypal_order_id || remote.intent !== 'CAPTURE') reject();
  const q = offer(local.currency, periodOfMinor(local.currency, local.minor)), units = remote.purchase_units;
  if (q.minor !== local.minor || !Array.isArray(units) || units.length !== 1) reject();
  const unit = units[0], captures = unit.payments?.captures ?? [];
  if ((unit.amount !== undefined && amountMinor(unit.amount, q.currency) !== q.minor) ||
      (unit.custom_id !== undefined && unit.custom_id !== local.id) || !Array.isArray(captures) || captures.length > 1) reject();
  const capture = captures[0];
  if (!capture) {
    if (remote.status === 'VOIDED') return { state: 'declined', failure: 'ORDER_VOIDED' };
    if (['CREATED', 'SAVED', 'APPROVED', 'PAYER_ACTION_REQUIRED'].includes(remote.status) && unit.custom_id === local.id) return { state: 'not-captured', status: remote.status };
    reject();
  }
  if (!CAPTURE_ID.test(capture.id ?? '') || amountMinor(capture.amount, q.currency) !== q.minor ||
      (capture.custom_id !== undefined && capture.custom_id !== local.id) || (unit.custom_id !== local.id && capture.custom_id !== local.id)) reject();
  const captureId = capture.id;
  if (capture.status === 'PENDING') return { state: 'pending', captureId };
  if (['DECLINED', 'FAILED'].includes(capture.status)) return { state: 'declined', captureId, failure: `CAPTURE_${capture.status}` };
  if (!['COMPLETED', 'REFUNDED', 'PARTIALLY_REFUNDED'].includes(capture.status)) reject();
  const paid = Date.parse(capture.create_time ?? capture.update_time), created = Date.parse(local.created_at);
  if (!Number.isFinite(paid) || paid > now + SKEW || (Number.isFinite(created) && paid < created - SKEW)) reject();
  const card = remote.payment_source?.card ?? {}, vault = card.attributes?.vault, network = capture.network_transaction_reference;
  const result = { state: capture.status === 'COMPLETED' ? 'paid' : 'adverse', captureId, currency: q.currency, minor: q.minor,
    paidAt: new Date(paid).toISOString(),
    card: { brand: text(card.brand, /^[A-Z][A-Z_]{1,24}$/), last4: text(card.last_digits, /^[0-9]{4}$/), expiry: text(card.expiry, /^[0-9]{4}-(0[1-9]|1[0-2])$/) },
    vault: { id: text(vault?.id, /^[A-Za-z0-9_-]{1,64}$/), status: text(vault?.status, /^[A-Z_]{1,24}$/), customerId: text(vault?.customer?.id, /^[A-Za-z0-9_-]{1,64}$/) },
    network: { id: text(network?.id, /^[A-Za-z0-9_.:-]{1,64}$/), date: text(network?.date, /^[0-9]{4}$/), network: text(network?.network, /^[A-Z][A-Z_]{1,24}$/) } };
  if (result.state === 'adverse') result.reason = capture.status;
  return result;
}
