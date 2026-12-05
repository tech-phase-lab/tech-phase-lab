/** How RESOLUTE's pages ask for the access check again when the answer was only "busy" (429) or briefly unavailable (5xx, network).
 * Production QA, Dec 5: a buyer moving through the pages at a normal pace got 429 from the shared limiter and saw
 * 「利用権を確認できませんでした」 instead of the page. A busy answer is never a verdict on the purchase: the page asks again with a short
 * backoff, and keeps the access already confirmed in this tab while it does. */

/** Attempts after the first before a page with no confirmed access says it could not check (about 20 seconds in all). */
export const ENTITLEMENT_RETRY_LIMIT = 6;
/** The longest wait between two attempts, whatever the server's Retry-After says. */
export const ENTITLEMENT_RETRY_MAX_MS = 5000;

/** True for an answer that says nothing about the purchase: the limiter (429) or a short outage (5xx). */
export function transientEntitlementStatus(status: number): boolean {
  return status === 429 || (status >= 500 && status <= 599);
}

/** The wait before attempt `failures + 1` (failures counts the busy answers so far, from 0), or null once the attempts are used up.
 *  Doubles from 800 ms; a Retry-After in seconds is followed up to ENTITLEMENT_RETRY_MAX_MS. */
export function entitlementRetryDelay(failures: number, retryAfter: string | null = null): number | null {
  if (!Number.isInteger(failures) || failures < 0 || failures >= ENTITLEMENT_RETRY_LIMIT) return null;
  const backoff = Math.min(ENTITLEMENT_RETRY_MAX_MS, 800 * 2 ** failures);
  const seconds = retryAfter === null ? NaN : Number(retryAfter.trim());
  const hinted = Number.isFinite(seconds) && seconds > 0 ? Math.min(ENTITLEMENT_RETRY_MAX_MS, seconds * 1000) : 0;
  return Math.max(backoff, hinted);
}
