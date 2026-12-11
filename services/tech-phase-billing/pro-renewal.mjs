// Renewing Tech Phase PRO yearly after a year paid by bank transfer (owner order Dec 11). A bank-paid year never renews by itself
// (provider 'robotpayment-bank'), so 「年額は初回のみ」 (owner, Dec 7) would leave those members no way to buy the next year. The rule:
// a member whose LATEST recorded Tech Phase PRO payment is a bank-paid year (not refunded, reversed, disputed or held) may buy yearly
// again (bank transfer, card or PayPal, ¥29,800) from RENEWAL_WINDOW_DAYS before that access ends, and at any time after it lapsed.
// A renewal paid before the end starts where the current access ends (bank.mjs deposit, card.mjs payment, checkout.mjs startTime),
// so no day is lost. Everyone else keeps the first-time-only rule. Read only; nothing here grants or writes.
export const RENEWAL_WINDOW_DAYS = 30;
const DAY = 86400000;
export const RENEWAL_WINDOW = RENEWAL_WINDOW_DAYS * DAY;
const schema = mode => {
  if (!['sandbox', 'live'].includes(mode)) throw Error('BILLING_DISABLED');
  return `tech_phase_billing_${mode}`;
};

/** The end of the member's current access chain (the same rule as store.entitlement, without the card grace), or null. */
export async function accessChainEnd(db, mode, userId, now) {
  const S = schema(mode);
  const rows = (await db.query(`SELECT period_start,period_end FROM ${S}.entitlement_periods WHERE user_id=$1 AND period_end > $2 ORDER BY period_start`,
    [userId, new Date(now)])).rows;
  let current = null;
  for (const r of rows) {
    const start = new Date(r.period_start).getTime(), end = new Date(r.period_end).getTime();
    if (start <= now || (current !== null && start <= current)) current = Math.max(current ?? 0, end);
  }
  return current === null ? null : new Date(current).toISOString();
}

/** Pure: whether the renewal window is open for an access ending at `until` (null: lapsed). */
export function renewalWindowOpen(until, now) {
  if (until === null) return true;
  const end = Date.parse(until);
  return Number.isFinite(end) && end - now <= RENEWAL_WINDOW;
}

/**
 * { open, accessUntil, subscriptionId }. open: this member may buy yearly again now (see above). subscriptionId: the bank-paid
 * subscription that makes them a renewing member (null when they are not one). accessUntil: the end of their current access, or null.
 * provider is read through to_jsonb so a database without 014 still answers (no bank member there).
 */
export async function bankRenewal(db, mode, userId, now) {
  const S = schema(mode);
  if (typeof userId !== 'string' || !userId || !Number.isFinite(now)) throw Error('INVALID_INPUT');
  const latest = (await db.query(`SELECT s.id,coalesce(to_jsonb(s)->>'provider','paypal') AS provider,
      (EXISTS (SELECT 1 FROM ${S}.review_holds h WHERE h.subscription_id=s.id)
       OR EXISTS (SELECT 1 FROM ${S}.adverse_transactions a WHERE a.transaction_id=p.transaction_id)) AS held
    FROM ${S}.payments p JOIN ${S}.subscriptions s ON s.id=p.subscription_id
    WHERE s.user_id=$1 ORDER BY p.paid_at DESC,p.transaction_id DESC LIMIT 1`, [userId])).rows[0];
  const accessUntil = await accessChainEnd(db, mode, userId, now);
  if (!latest || latest.provider !== 'robotpayment-bank' || latest.held === true) return { open: false, accessUntil, subscriptionId: null };
  return { open: renewalWindowOpen(accessUntil, now), accessUntil, subscriptionId: latest.id };
}
