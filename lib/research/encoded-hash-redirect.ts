/** A path whose `#` arrived percent-encoded (`/research%23research-main`) names no page and showed the 404 screen: the owner, Dec 15,
 * right after signing in, while the production deployment was switching over. proxy.ts sends such a request to the decoded address
 * (`/research#research-main`) instead. Returns the path to redirect to (path, query, then the hash), or null when there is nothing to fix.
 * Only the first `%23` is turned back into the hash; the path before it must still be a site path. */
const ENCODED_HASH = /%23/i;
export function encodedHashRedirect(pathname: string, search = ""): string | null {
  const at = pathname.search(ENCODED_HASH);
  if (at < 0) return null;
  const path = pathname.slice(0, at) || "/";
  if (!path.startsWith("/") || path.startsWith("//")) return null;
  let hash = pathname.slice(at + 3);
  try { hash = decodeURIComponent(hash); } catch { /* keep it as sent */ }
  return `${path}${search}${hash ? `#${hash}` : ""}`;
}
