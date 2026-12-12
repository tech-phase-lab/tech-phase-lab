import "server-only";
import { cookies } from "next/headers";
import { PRO_CLAIM_COOKIE, PRO_CLAIM_MAX_AGE, PRO_GUEST_COOKIE, PRO_GUEST_MAX_AGE, claimToken, guestIdOf, guestToken, newGuestToken } from "./pro-guest";

const options = (maxAge: number) => ({ httpOnly: true, secure: true, sameSite: "lax" as const, path: "/", maxAge });
/** The guest id of this browser, or null (no token yet). */
export async function currentGuestId(): Promise<string | null> {
  const token = guestToken((await cookies()).get(PRO_GUEST_COOKIE)?.value);
  return token ? guestIdOf(token) : null;
}
/** The guest id, creating the browser token first when there is none (the pay sheet's e-mail step). fresh: replace it (the old one was claimed). */
export async function ensureGuestId(fresh = false): Promise<string> {
  const jar = await cookies();
  let token = fresh ? null : guestToken(jar.get(PRO_GUEST_COOKIE)?.value);
  if (!token) { token = newGuestToken(); jar.set(PRO_GUEST_COOKIE, token, options(PRO_GUEST_MAX_AGE)); }
  return guestIdOf(token);
}
export async function readClaimToken(): Promise<string | null> { return claimToken((await cookies()).get(PRO_CLAIM_COOKIE)?.value); }
export async function keepClaimToken(token: string) { (await cookies()).set(PRO_CLAIM_COOKIE, token, options(PRO_CLAIM_MAX_AGE)); }
export async function forgetClaimToken() { (await cookies()).set(PRO_CLAIM_COOKIE, "", options(0)); }
