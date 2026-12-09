/** Whether this browser's identity token cookie (`__session`, or the identity SDK's suffixed `__session_<id>`, a JWT of about 60 seconds) is
 * still valid for at least `marginMs` (speed-1209: a PRO member opening ハイテク速報 after a while sent its first reads with a lapsed token, got
 * the FREE answer drawn on screen, and then the full list replaced it). Presentation timing only: it decides whether a page first renews the
 * sign-in before asking, never what the server answers. The token's signature is not checked here; the server verifies every request. */
export function sessionTokenFresh(cookieHeader: string, now = Date.now(), marginMs = 5_000): boolean {
  const tokens = cookieHeader.split(";").map(part => part.trim()).filter(part => /^__session(?:_[A-Za-z0-9-]+)?=/.test(part)).map(part => part.slice(part.indexOf("=") + 1));
  if (!tokens.length) return false;
  return tokens.every(token => {
    const exp = tokenExpiry(token);
    return exp !== null && exp * 1000 - now > marginMs;
  });
}
function tokenExpiry(token: string): number | null {
  const payload = token.split(".")[1];
  if (!payload) return null;
  try {
    const text = atob(payload.replace(/-/g, "+").replace(/_/g, "/").padEnd(Math.ceil(payload.length / 4) * 4, "="));
    const exp = (JSON.parse(text) as { exp?: unknown }).exp;
    return typeof exp === "number" && Number.isFinite(exp) ? exp : null;
  } catch { return null; }
}
/** The browser's own cookies; false where they cannot be read. */
export function browserSessionTokenFresh(now = Date.now()): boolean {
  try { return sessionTokenFresh(document.cookie, now); } catch { return false; }
}
