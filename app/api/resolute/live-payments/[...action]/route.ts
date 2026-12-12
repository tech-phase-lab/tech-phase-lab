import { randomBytes } from "node:crypto";
import { cookies } from "next/headers";
import { auth } from "@clerk/nextjs/server";
import { isHqAuditAccount, isOwnerAccount } from "@/lib/membership/entitlements";
import { fetchResoluteEntitlements } from "@/lib/resolute/transport";
import { bankCheckoutAllowed, cardCheckoutAllowed, guestBankCheckoutAllowed, guestCardCheckoutAllowed } from "@/lib/membership/card-payment";

export const dynamic = "force-dynamic";
export const runtime = "nodejs";
const headers = { "Cache-Control": "private, no-store" };
async function handle(request: Request, context: { params: Promise<{ action: string[] }> }) {
  try {
    const { userId, getToken } = await auth();
    const { action } = await context.params;
    const path = action.join("/");
    const guest = path.startsWith("guest/");
    if (!userId && !guest) return Response.json({ error: "AUTH_REQUIRED" }, { status: 401, headers });
    if (process.env.RESOLUTE_PAYPAL_LIVE_ENABLED !== "true")
      return Response.json({ error: "PAYMENT_DISABLED" }, { status: 503, headers });
    if ((guest || path === "claim" || path === "recovery/claim") && process.env.RESOLUTE_GUEST_CHECKOUT_ENABLED !== "true")
      return Response.json({ error: "PAYMENT_DISABLED" }, { status: 503, headers });
    const route = guest ? path.slice(6) : path;
    if (path === "audit" && !isOwnerAccount(userId))
      return Response.json({ error: "PAYMENT_ACCESS_DENIED" }, { status: 403, headers });
    // No second purchase (owner, Nov 30). The owner's and HQ's accounts have RESOLUTE without one: a new order is refused with the same
    // ALREADY_PURCHASED a buyer gets from the payment service (which refuses a member's second first purchase from its own ledger). A guest
    // order from a signed-in session is checked here too, so an owner of RESOLUTE cannot buy it again as a guest.
    // Card (ROBOT PAYMENT) orders: members allowed to see card checkout only (flag + audience/testers + owner accounts).
    if (path === "card-orders" && !cardCheckoutAllowed(process.env, userId))
      return Response.json({ error: "PAYMENT_DISABLED" }, { status: 503, headers });
    // Card without an account (owner pack resolute-paysheet-1209 §3): only while card is open to everyone (a guest has no user id).
    if (guest && route === "card-orders" && !guestCardCheckoutAllowed(process.env))
      return Response.json({ error: "PAYMENT_DISABLED" }, { status: 503, headers });
    // Bank transfer without an account (owner order Dec 12): the address comes with the order (the sheet's e-mail step).
    if (guest && route === "bank-orders" && !guestBankCheckoutAllowed(process.env))
      return Response.json({ error: "PAYMENT_DISABLED" }, { status: 503, headers });
    // Bank transfer (RESOLUTE, owner pack resolute-bank-1209): the same members as card, and only while ROBOT_PAYMENT_BANK_ENABLED is on.
    if (path === "bank-orders" && !bankCheckoutAllowed(process.env, userId))
      return Response.json({ error: "PAYMENT_DISABLED" }, { status: 503, headers });
    if (request.method === "POST" && (route === "orders" || route === "card-orders" || route === "bank-orders") && userId) {
      if (isOwnerAccount(userId) || isHqAuditAccount(userId)) return Response.json({ error: "ALREADY_PURCHASED" }, { status: 409, headers });
      if (guest && await ownsResolute(getToken)) return Response.json({ error: "ALREADY_PURCHASED" }, { status: 409, headers });
    }
    // HQ audit account (owner, Nov 30): RESOLUTE member screens only; no purchase, claim or renewal change.
    if (isHqAuditAccount(userId) && request.method !== "GET")
      return Response.json({ error: "PAYMENT_ACCESS_DENIED" }, { status: 403, headers });
    if (!(request.method === "POST" && (guest ? ["session", "orders", "card-orders", "bank-orders", "capture"] : ["orders", "card-orders", "bank-orders", "card-confirm", "capture", "claim", "recovery/claim", "auto-renewal"]).includes(route)) &&
        !(request.method === "GET" && ((!guest && (path === "audit" || path === "access" || path === "auto-renewal" || path === "bank-pending" || /^bank-orders\/[0-9a-f-]{36}$/i.test(path))) || /^orders\/[0-9a-f-]{36}$/i.test(route) || (guest && /^bank-orders\/[0-9a-f-]{36}$/i.test(route)))))
      return Response.json({ error: "NOT_FOUND" }, { status: 404, headers });
    // Stopping automatic renewal must work even while sales are closed.
    if (request.method === "POST" && path !== "card-confirm" && !["claim", "recovery/claim", "auto-renewal"].includes(path) && process.env.RESOLUTE_LIVE_SALES_ENABLED !== "true")
      return Response.json({ error: "PAYMENT_DISABLED" }, { status: 503, headers });
    const incoming = new URL(request.url);
    if (incoming.search || request.method === "POST" && request.headers.get("origin") !== incoming.origin)
      return Response.json({ error: "INVALID_ORIGIN" }, { status: 403, headers });
    const jar = await cookies();
    const cookieName = "__Host-resolute-guest";
    let guestToken = jar.get(cookieName)?.value;
    if (guestToken && !/^[a-f0-9]{64}$/.test(guestToken)) guestToken = undefined;
    if (guest && route === "session") {
      // Establish the capability before creating any order. A lost upstream response
      // can then be retried without losing proof of ownership.
      guestToken ??= randomBytes(32).toString("hex");
      jar.set(cookieName, guestToken, { httpOnly: true, secure: true, sameSite: "lax", path: "/", maxAge: 30 * 86400 });
      return Response.json({ ready: true, sandbox: false }, { headers });
    }
    if ((guest || path === "claim") && !guestToken)
      return Response.json({ error: "GUEST_SESSION_REQUIRED" }, { status: 401, headers });
    const recoveryToken = jar.get("__Host-resolute-recovery")?.value;
    if (path === "recovery/claim" && (!recoveryToken || recoveryToken.length > 512))
      return Response.json({ error: "INVALID_RECOVERY_LINK" }, { status: 400, headers });
    const base = process.env.RESOLUTE_API_URL, secret = process.env.RESOLUTE_API_SERVICE_TOKEN;
    if (!base || !secret || secret.length < 43) throw Error("Unavailable");
    const url = new URL(base);
    if (url.protocol !== "https:" || !url.hostname.endsWith(".up.railway.app") || url.port || url.username ||
        url.password || url.pathname !== "/" || url.search || url.hash) throw Error("Unavailable");
    url.pathname = `/internal/v1/live-payments/${path}`;
    const token = guest ? null : await getToken(); if (!guest && !token) throw Error("Unavailable");
    let body: string | undefined;
    if (request.method === "POST") {
      if (!request.headers.get("content-type")?.startsWith("application/json"))
        return Response.json({ error: "JSON_REQUIRED" }, { status: 415, headers });
      const reader = request.body?.getReader(); if (!reader) throw Error("Missing body");
      const parts: Uint8Array[] = []; let size = 0;
      for (;;) { const { done, value } = await reader.read(); if (done) break;
        size += value.byteLength; if (size > 2048) { await reader.cancel();
          return Response.json({ error: "BODY_TOO_LARGE" }, { status: 413, headers }); }
        parts.push(value);
      }
      body = Buffer.concat(parts).toString("utf8");
    }
    const response = await fetch(url, { method: request.method, body, cache: "no-store", redirect: "error",
      signal: AbortSignal.timeout(20000), headers: { ...(token ? { Authorization: `Bearer ${token}` } : {}),
        ...((guest || path === "claim") && guestToken ? { "X-Resolute-Guest-Token": guestToken } : {}),
        ...(path === "recovery/claim" && recoveryToken ? { "X-Resolute-Recovery-Token": recoveryToken } : {}),
        "X-Resolute-Service-Token": secret, "Content-Type": "application/json" } });
    // Only our fixed backend may answer; failures never expose upstream text or secrets.
    if (!response.headers.get("content-type")?.startsWith("application/json")) throw Error("Invalid response");
    const text = await response.text(); if (text.length > 65536) throw Error("Oversize response");
    return Response.json(JSON.parse(text), { status: response.status, headers });
  } catch { return Response.json({ error: "PAYMENT_UNAVAILABLE" }, { status: 503, headers }); }
}
/** The signed-in session's RESOLUTE use right. An unreadable answer is not a purchase: the guest order goes on, and its claim is refused
 * later by the payment service if the account turns out to own RESOLUTE. */
async function ownsResolute(getToken: () => Promise<string | null>) {
  try {
    const token = await getToken();
    return Boolean(token && (await fetchResoluteEntitlements(token, process.env.RESOLUTE_API_URL, process.env.RESOLUTE_API_SERVICE_TOKEN)).canUseTools);
  }
  catch { return false; }
}
export const GET = handle;
export const POST = handle;
