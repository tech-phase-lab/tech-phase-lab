/**
 * A checkout that never became a contract (owner, Dec 6): still 'creating', with no PayPal subscription id and no first card payment,
 * and older than the few seconds a PayPal create takes. A PayPal create that failed (PayPal answered 403 on production) or an
 * abandoned card form leaves such a row. The member never saw a PayPal approval link and no card was charged, so nothing can be
 * approved, charged or stopped. It is never the member's contract: the account summary skips it, account deletion counts it as
 * nothing to stop, and a card checkout closes it (at once: the member has moved on to the card). A checkout that does have a PayPal
 * subscription id (approval pending) is a real checkout and keeps today's behaviour, as does one still being created.
 */
export const CREATE_WINDOW_MS = 10 * 60000;
const time = v => v instanceof Date ? v.getTime() : Date.parse(String(v ?? ''));
export function neverAttached(row, now = Date.now(), window = CREATE_WINDOW_MS) {
  if (!row || row.state !== 'creating' || row.paypal_id || row.rp_first_gid) return false;
  const created = time(row.created_at);
  return window === 0 || (Number.isFinite(created) && now - created > window);
}
/** The same rule in SQL for the summary ($2 is "now"; no provider column needed, so older and sandbox databases read it too). A row
 * with a recorded payment is never skipped. */
export const NEVER_ATTACHED_SQL = (S) => `(state='creating' AND paypal_id IS NULL AND created_at < $2::timestamptz - interval '${CREATE_WINDOW_MS / 1000} seconds'
  AND NOT EXISTS (SELECT 1 FROM ${S}.payments p WHERE p.subscription_id=${S}.subscriptions.id))`;

/**
 * A PayPal checkout the member opened but never approved (production, Dec 6: HQ test member 03 could not delete the account).
 * PayPal created the subscription (we hold its id) and still reports APPROVAL_PENDING, nothing was ever paid (no payment row, no
 * last_payment at PayPal) and no review hold exists. PayPal's Cancel endpoint only stops ACTIVE / SUSPENDED subscriptions, so
 * there is nothing we can stop at PayPal; the only way it can still become a contract is the member approving it on the open
 * PayPal page. Window (owner, Dec 6): 72 hours, the same as the live recovery job's abandonment threshold (live-recovery.mjs
 * ABANDON_AFTER_MS is this constant); after that window the pending subscription is not the member's contract.
 *   'abandoned': older than the window, account deletion counts it as nothing to stop (erase_member closes it, 017).
 *   'pending':   inside the window, deletion waits (reason 'checkout-pending': finish or leave the PayPal page, then wait).
 *   null:        anything else (approved, paid, held, not APPROVAL_PENDING): today's rules apply.
 * The window and conditions are repeated in SQL in db/tech-phase/017_member_erasure_unapproved_checkout.sql (a test keeps them equal).
 */
export const APPROVAL_WINDOW_MS = 72 * 3600000;
export function unapprovedCheckout(row, remote, now = Date.now(), window = APPROVAL_WINDOW_MS) {
  if (!row?.paypal_id || !['creating', 'approval_pending'].includes(row.state) || remote?.status !== 'APPROVAL_PENDING') return null;
  if (row.has_payments !== false || row.held !== false || remote.billing_info?.last_payment) return null;
  const created = time(row.created_at);
  if (!Number.isFinite(created) || !Number.isFinite(now)) return null;
  return now - created > window ? 'abandoned' : 'pending';
}
/**
 * The same checkout when PayPal answers 404 for it (production, Dec 7: HQ test member 03, a monthly checkout opened 14:19Z and never
 * approved; hours later PayPal's authenticated GET answered 404, so the deletion check, the account card and the recovery job all read
 * it as unconfirmed although nothing was ever approved or paid). PayPal keeps an unapproved subscription only while its approval link
 * lives; after that it no longer knows it, so it cannot be approved, charged or stopped. Same row conditions as above (our PayPal id,
 * still creating / approval_pending, no payment row, no review hold) and the same 72-hour window, so deletion, the recovery job (which
 * closes such a row as 'expired' after 72 hours on the same 404) and erase_member (017) agree:
 *   'abandoned' after the window, 'pending' inside it (deletion waits with 'checkout-pending'), null for anything else.
 * Only a genuine authenticated 404 (PAYPAL_SUBSCRIPTION_NOT_FOUND) qualifies; PayPal being unreachable never does.
 */
export function missingCheckout(row, error, now = Date.now(), window = APPROVAL_WINDOW_MS) {
  if (error?.message !== 'PAYPAL_SUBSCRIPTION_NOT_FOUND') return null;
  return unapprovedCheckout(row, {status: 'APPROVAL_PENDING'}, now, window);
}
