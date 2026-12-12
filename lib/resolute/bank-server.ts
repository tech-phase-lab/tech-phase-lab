import "server-only";
import { bankStatusFromAnswer, type BankOrderView } from "./bank-order";

/**
 * Server-side reads of the RESOLUTE payment service for bank transfer (owner pack resolute-bank-1209): the member's own order for
 * お振込のご案内, and the order that still waits for money (the RESOLUTE entry and the checkout send that member to 案内).
 * Same fixed-host rules as the live-payments route. Any failure is "nothing" (the pages then behave as before).
 */
async function call(path: string, token: string | null, guestToken: string | null = null): Promise<unknown> {
  const base = process.env.RESOLUTE_API_URL, secret = process.env.RESOLUTE_API_SERVICE_TOKEN;
  if (process.env.RESOLUTE_PAYPAL_LIVE_ENABLED !== "true" || !base || !secret || secret.length < 43) return null;
  if (guestToken ? !/^[a-f0-9]{64}$/.test(guestToken) : !token || token.length > 16384) return null;
  const url = new URL(base);
  if (url.protocol !== "https:" || !url.hostname.endsWith(".up.railway.app") || url.port || url.username || url.password ||
      url.pathname !== "/" || url.search || url.hash) return null;
  url.pathname = `/internal/v1/live-payments/${path}`;
  try {
    const response = await fetch(url, { method: "GET", cache: "no-store", redirect: "error", signal: AbortSignal.timeout(8000),
      headers: { ...(guestToken ? { "X-Resolute-Guest-Token": guestToken } : { Authorization: `Bearer ${token}` }), "X-Resolute-Service-Token": secret, Accept: "application/json" } });
    if (!response.ok || !response.headers.get("content-type")?.startsWith("application/json")) { await response.body?.cancel(); return null; }
    const text = await response.text();
    return text.length > 16384 ? null : JSON.parse(text);
  } catch { return null; }
}
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;
/** The member's bank order that still waits for money, or null. Asked only while ROBOT_PAYMENT_ENABLED is on. */
export async function waitingBankOrder(token: string | null): Promise<string | null> {
  if (process.env.ROBOT_PAYMENT_ENABLED !== "true") return null;
  const answer = await call("bank-pending", token) as { orderId?: unknown } | null;
  return typeof answer?.orderId === "string" && UUID.test(answer.orderId) ? answer.orderId : null;
}
/** One bank order of this member, for お振込のご案内. null when it cannot be read. */
export async function readBankOrder(token: string | null, orderId: string): Promise<BankOrderView | null> {
  if (!UUID.test(orderId)) return null;
  return bankStatusFromAnswer(await call(`bank-orders/${orderId}`, token));
}
/** A bank order bought without an account (owner order Dec 12), read with this browser's RESOLUTE guest token (the same capability as
 * the guest checkout). Only while RESOLUTE guest checkout is on. null when it cannot be read. */
export async function readGuestBankOrder(guestToken: string | null, orderId: string): Promise<BankOrderView | null> {
  if (!UUID.test(orderId) || !guestToken || process.env.RESOLUTE_GUEST_CHECKOUT_ENABLED !== "true") return null;
  return bankStatusFromAnswer(await call(`guest/bank-orders/${orderId}`, null, guestToken));
}
