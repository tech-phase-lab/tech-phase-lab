/** What the server can tell about the reader before the first paint, from cookies alone (no identity lookup: the research shell must not
 * wait on the identity service, owner Oct 21). Presentation only: every protected API still verifies membership itself.
 *
 *  - "remembered": this device holds the last verified PRO/owner display (the same hint MemberDisplayProvider keeps in localStorage,
 *    mirrored into a readable cookie by member-hint-boot), so the page is drawn as that member at once instead of after hydration.
 *  - "visitor": no session at all (the identity SDK's readable `__client_uat` absent or "0", no `__session`; the same rule as the news
 *    first paint, lib/research/news-first-paint.ts) and no remembered display: a signed-out visitor, so the page is drawn in its final
 *    signed-out form instead of an 「会員情報を確認中…」 step (owner: pages that 「無駄に2,3回切り替わりながら立ち上がる」).
 *  - null: a session is present but not verified here; the page waits for the client check as before. */
export const MEMBER_HINT_COOKIE = "tp-member-hint";
export type RememberedDisplay = { plan: "free" | "pro"; owner: boolean; ownerMode: boolean; ownerAccount: boolean; accessExpiresAt: number };
export type FirstMemberView = { kind: "visitor" } | { kind: "remembered"; display: RememberedDisplay } | null;
type Cookie = { name: string; value: string };

export function hasSessionCookie(cookies: readonly Cookie[]): boolean {
  return cookies.some(cookie => (/^__client_uat(?:_[A-Za-z0-9-]+)?$/.test(cookie.name) && cookie.value !== "" && cookie.value !== "0") || (/^__session(?:_[A-Za-z0-9-]+)?$/.test(cookie.name) && cookie.value !== ""));
}

/** plan.owner.ownerMode.ownerAccount.accessExpiresAt, e.g. "pro.0.0.0.1799999999999" (member-hint-boot writes the same form). */
export function encodeMemberHint(hint: RememberedDisplay): string {
  return [hint.plan, hint.owner ? 1 : 0, hint.ownerMode ? 1 : 0, hint.ownerAccount ? 1 : 0, Math.round(hint.accessExpiresAt)].join(".");
}

/** The same validity rule as the provider's readHint: a PRO plan or the owner account, not yet expired. */
export function decodeMemberHint(value: string | undefined, now = Date.now()): RememberedDisplay | null {
  const match = /^(free|pro)\.([01])\.([01])\.([01])\.(\d{1,16})$/.exec(value ?? "");
  if (!match) return null;
  const display: RememberedDisplay = { plan: match[1] as "free" | "pro", owner: match[2] === "1", ownerMode: match[3] === "1", ownerAccount: match[4] === "1", accessExpiresAt: Number(match[5]) };
  return (display.plan === "pro" || display.ownerAccount) && display.accessExpiresAt > now ? display : null;
}

export function firstMemberView(cookies: readonly Cookie[], now = Date.now()): FirstMemberView {
  const display = decodeMemberHint(cookies.find(cookie => cookie.name === MEMBER_HINT_COOKIE)?.value, now);
  if (display) return { kind: "remembered", display };
  return hasSessionCookie(cookies) ? null : { kind: "visitor" };
}

/** Browser side: keep the readable cookie in step with the stored hint (null clears it). */
export function writeMemberHintCookie(hint: RememberedDisplay | null) {
  try {
    const secure = window.location.protocol === "https:" ? "; Secure" : "";
    const seconds = hint ? Math.floor(Math.min(hint.accessExpiresAt - Date.now(), 400 * 86_400_000) / 1000) : 0;
    document.cookie = hint && seconds > 0
      ? `${MEMBER_HINT_COOKIE}=${encodeMemberHint(hint)}; Max-Age=${seconds}; Path=/; SameSite=Lax${secure}`
      : `${MEMBER_HINT_COOKIE}=; Max-Age=0; Path=/; SameSite=Lax${secure}`;
  } catch { /* no document or cookies blocked */ }
}
