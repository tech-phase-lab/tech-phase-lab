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
