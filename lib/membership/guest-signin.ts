// 「アカウントをお持ちの方 ログイン ›」 on the guest e-mail step (owner pack fix-1213 §7-8), browser side. Pressing it keeps, in this
// tab only, what is needed if the sign-in fails or is given up: the page, the tick time and the address typed so far. Back on that
// page still signed out, the e-mail sheet opens again with them. A successful sign-in comes back through the account return with
// pay=… instead, and that arrival drops this record. Nothing here is an identity, a payment or an entitlement.
import { carriedConsent } from "../legal/consent.ts";

export const GUEST_SIGNIN_KEY = "tech-phase:guest-signin:v1";
export const GUEST_SIGNIN_MAX_AGE = 30 * 60 * 1000;
export type GuestSigninKind = "pro" | "resolute-bank";
export type GuestSignin = { kind: GuestSigninKind; at: string; email: string; path: string };
type Store = Pick<Storage, "getItem" | "setItem" | "removeItem">;

export function keepGuestSignin(storage: Store, value: GuestSignin, now = Date.now()) {
  try { storage.setItem(GUEST_SIGNIN_KEY, JSON.stringify({ ...value, email: value.email.slice(0, 254), t: now })); } catch { /* optional */ }
}
export function dropGuestSignin(storage: Store) { try { storage.removeItem(GUEST_SIGNIN_KEY); } catch { /* optional */ } }
/** The record for this kind and page, if fresh (and the tick still valid); it is removed once read. */
export function takeGuestSignin(storage: Store, kind: GuestSigninKind, path: string, now = Date.now()): GuestSignin | null {
  let v: { kind?: unknown; at?: unknown; email?: unknown; path?: unknown; t?: unknown } | null = null;
  try { v = JSON.parse(storage.getItem(GUEST_SIGNIN_KEY) ?? "null"); } catch { v = null; }
  if (!v || v.kind !== kind || v.path !== path) return null;
  dropGuestSignin(storage);
  const at = carriedConsent(v.at, now);
  if (!at || typeof v.t !== "number" || now - v.t > GUEST_SIGNIN_MAX_AGE || v.t > now + 60_000) return null;
  return { kind, at, path, email: typeof v.email === "string" ? v.email.slice(0, 254) : "" };
}
