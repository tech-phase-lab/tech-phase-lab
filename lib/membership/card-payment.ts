// ROBOT PAYMENT card payments, web side (owner pack 2026-12-03). Provider code lives in services/tech-phase-billing/robot-payment.mjs.
// Everything here is inert unless ROBOT_PAYMENT_ENABLED=true and ROBOT_PAYMENT_STORE_ID are set (default OFF).
import { isOwnerAccount } from "./entitlements.ts";
import {
  bankVisible, cardVisible, kickbackSourceAllowed, parseKickback, proBankVisible, robotPaymentConfig,
} from "../../services/tech-phase-billing/robot-payment.mjs";

type Env = Record<string, string | undefined>;
/** Card checkout is shown to: everyone (ROBOT_PAYMENT_AUDIENCE=everyone), or the testers list, and always the owner accounts. */
export function cardCheckoutAllowed(env: Env, userId: string | null | undefined): boolean {
  return Boolean(userId) && cardVisible(robotPaymentConfig(env), userId, isOwnerAccount(userId));
}
/** RESOLUTE bank transfer (バンクチェック) is shown to the same members as card, only while ROBOT_PAYMENT_BANK_ENABLED is "true" too.
 * The owner accounts always (AGENTS.md: the owner can use every feature). Whether the database is ready is the payment service's answer. */
export function bankCheckoutAllowed(env: Env, userId: string | null | undefined): boolean {
  return Boolean(userId) && bankVisible(robotPaymentConfig(env), userId, isOwnerAccount(userId));
}
/** Tech Phase PRO yearly by bank transfer (owner, Dec 11): exactly the members who see RESOLUTE's bank row (the card audience,
 * ROBOT_PAYMENT_BANK_ENABLED), so it goes public together with card; ROBOT_PAYMENT_PRO_BANK_ENABLED=false closes it alone. The owner
 * accounts always (AGENTS.md). Yearly only, yen only, Japanese only (the sheet decides that). The billing service checks its table. */
export function proBankCheckoutAllowed(env: Env, userId: string | null | undefined): boolean {
  return Boolean(userId) && proBankVisible(robotPaymentConfig(env), userId, isOwnerAccount(userId));
}
/** RESOLUTE card purchase without an account (owner pack resolute-paysheet-1209 §3): the same audience gate as members' card, but a
 * guest has no user id, so only while card is open to everyone (ROBOT_PAYMENT_AUDIENCE=everyone). In testers-only mode the card row is
 * hidden from guests. RESOLUTE's own switches must be on too (live PayPal ledger and guest checkout). The payment service still refuses
 * the order until db/resolute/037 is applied. */
export function guestCardCheckoutAllowed(env: Env): boolean {
  const config = robotPaymentConfig(env);
  return config.enabled && config.audience === "everyone" && env.RESOLUTE_PAYPAL_LIVE_ENABLED === "true" && env.RESOLUTE_GUEST_CHECKOUT_ENABLED === "true";
}
/** RESOLUTE bank transfer without an account (owner order Dec 12): guest card's gate, the bank flag, and RESOLUTE_GUEST_BANK_ENABLED
 * exactly "true" (its own switch, so it can open after the e-mail step is checked on production). The payment service still needs 036/037. */
export function guestBankCheckoutAllowed(env: Env): boolean {
  return guestCardCheckoutAllowed(env) && robotPaymentConfig(env).bank && env.RESOLUTE_GUEST_BANK_ENABLED === "true";
}
/** The caller's address as Vercel reports it. Vercel overwrites these headers, so a client cannot choose them. */
export function kickbackSource(headers: Headers): string | null {
  const value = headers.get("x-vercel-forwarded-for") ?? headers.get("x-real-ip") ?? "";
  const first = value.split(",")[0]?.trim() ?? "";
  return /^[0-9a-fA-F:.]{3,45}$/.test(first) ? first : null;
}
type Forward = (kind: "payment" | "auto", query: string) => Promise<{ status: number; result: unknown }>;
/**
 * One ROBOT PAYMENT kickback (HTTP GET from ROBOT PAYMENT to 決済結果通知URL / 自動課金結果通知URL).
 * ROBOT PAYMENT counts it as delivered when the first line of our answer is HTML, so "OK" (HTML) is returned only once the
 * ledger has recorded it (or already had it). Anything else answers without HTML, ROBOT PAYMENT shows 通知エラー and can
 * send it again. Checks: flag on, optional path token, source IP, strict shape; then forward by order code (P = PRO, R = RESOLUTE).
 */
export async function handleCardKickback(request: Request, kind: string, token: string | null, env: Env,
  forward: { pro: Forward; resolute: Forward }, log: (line: object) => void = line => console.error(JSON.stringify(line))) {
  const plain = (status: number) => new Response(null, { status, headers: { "Cache-Control": "no-store" } });
  const config = robotPaymentConfig(env);
  if (!config.enabled) return plain(404);
  if (request.method !== "GET" || (kind !== "payment" && kind !== "auto")) return plain(404);
  // Optional extra secret in the URL (ROBOT_PAYMENT_KICKBACK_TOKEN). When set, the registered URLs must end with /<token>.
  const expected = env.ROBOT_PAYMENT_KICKBACK_TOKEN;
  const source = kickbackSource(request.headers);
  if (expected ? token !== expected : token !== null) {
    // From ROBOT PAYMENT's own address but on the wrong path: the URL registered in ROBOT PAYMENT's settings (決済結果通知URL or
    // 自動課金結果通知URL) lacks or has a different token, and that payment would never reach the ledger. Logged (never the token) so
    // it is seen before launch; anyone else still gets a silent 404.
    if (source && kickbackSourceAllowed(config, source)) log({ event: "ROBOT_PAYMENT_KICKBACK_REFUSED", reason: "token", kind, tokenPresent: token !== null });
    return plain(404);
  }
  if (!source || !kickbackSourceAllowed(config, source)) {
    // The address is ROBOT PAYMENT's or an attacker's; never a member's personal data. Logged so a changed source can be added.
    log({ event: "ROBOT_PAYMENT_KICKBACK_REFUSED", reason: "source", source });
    return plain(403);
  }
  const query = new URL(request.url).search.slice(1);
  let parsed;
  try { parsed = parseKickback(kind, new URLSearchParams(query)); }
  catch { log({ event: "ROBOT_PAYMENT_KICKBACK_REFUSED", reason: "shape", kind }); return plain(400); }
  try {
    const { status, result } = await (parsed.order.line === "P" ? forward.pro : forward.resolute)(kind, query);
    const ok = status === 200;
    log({ event: ok ? "ROBOT_PAYMENT_KICKBACK_OK" : "ROBOT_PAYMENT_KICKBACK_FAILED", kind, line: parsed.order.line, rst: parsed.rst, status,
      ...((parsed as { method?: string }).method === "bank" ? { bank: (parsed as { stage?: string }).stage } : {}),
      result: typeof (result as { result?: unknown })?.result === "string" ? (result as { result: string }).result : (result as { error?: unknown })?.error ?? null });
    if (!ok) return plain(status >= 400 && status < 500 ? 409 : 503);
    return new Response("<html><body>OK</body></html>\n", { status: 200, headers: { "Content-Type": "text/html; charset=utf-8", "Cache-Control": "no-store" } });
  } catch {
    log({ event: "ROBOT_PAYMENT_KICKBACK_FAILED", kind, line: parsed.order.line, rst: parsed.rst, status: 0 });
    return plain(503);
  }
}
