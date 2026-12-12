// Tech Phase PRO without logging in (owner order Dec 11-12), web side. Billing service side: services/tech-phase-billing/guest.mjs.
// A signed-out buyer gets a random browser token in an httpOnly cookie; the billing service only ever sees its sha256 (the guest id).
// The token never reaches page scripts, a URL or storage. Pure helpers here; the cookie is read and written in pro-guest-server.ts.
import { createHash, randomBytes } from "node:crypto";
import { liveEnabled, liveGuestEnabled, liveSalesEnabled } from "../../services/tech-phase-billing/live-http.mjs";
import { robotPaymentConfig } from "../../services/tech-phase-billing/robot-payment.mjs";

type Env = Record<string, string | undefined>;
/** The guest buyer's browser token (64 hex). __Host-: this site only, https, path /. */
export const PRO_GUEST_COOKIE = "__Host-tech-phase-pro-guest";
/** The claim link from the e-mail, kept between opening it and signing in (Clerk's sign-in may reload the page). Never in a URL or storage. */
export const PRO_CLAIM_COOKIE = "__Host-tech-phase-pro-claim";
export const PRO_GUEST_MAX_AGE = 60 * 86400;
export const PRO_CLAIM_MAX_AGE = 30 * 86400;
export const guestToken = (value: unknown): string | null => typeof value === "string" && /^[a-f0-9]{64}$/.test(value) ? value : null;
export const newGuestToken = () => randomBytes(32).toString("hex");
/** The guest id the billing service sees: never the token itself. */
export const guestIdOf = (token: string) => `guest_${createHash("sha256").update(token).digest("hex")}`;
export const claimToken = (value: unknown): string | null => typeof value === "string" && /^[A-Za-z0-9_-]{43}$/.test(value) ? value : null;

/** PRO without logging in is on: the live billing switches, live sales and TECH_PHASE_PRO_GUEST_CHECKOUT_ENABLED=true. */
export function proGuestCheckoutEnabled(env: Env): boolean {
  return liveEnabled(env) && liveSalesEnabled(env) && liveGuestEnabled(env);
}
/**
 * The rows a signed-out buyer sees in お支払い方法. PayPal always (monthly and yearly). Card and bank transfer only while card payment
 * is open to everyone (ROBOT_PAYMENT_AUDIENCE=everyone): in testers-only mode a guest has no user id to be a tester, exactly as
 * RESOLUTE's guest card (card-payment.ts guestCardCheckoutAllowed). Bank transfer: yearly, yen, Japanese page only (the sheet decides).
 */
export function proGuestRows(env: Env): { enabled: boolean; card: boolean; bank: boolean } {
  if (!proGuestCheckoutEnabled(env)) return { enabled: false, card: false, bank: false };
  const config = robotPaymentConfig(env);
  const everyone = config.enabled && config.audience === "everyone";
  return { enabled: true, card: everyone, bank: everyone && Boolean(config.proBank) };
}
/** Billing actions a signed-out buyer may call through the site (the billing service checks the same list). */
export const PRO_GUEST_ACTIONS = new Set(["guest-email", "status", "paypal-client", "create", "reconcile", "card-create", "card-status", "bank-create", "bank-order", "bank-pending"]);
