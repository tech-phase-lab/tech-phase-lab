import "server-only";
import { handleCardKickback } from "./card-payment";
import { forwardCardKickback } from "@/services/tech-phase-billing/live-transport.mjs";

/** Forward a RESOLUTE kickback to the RESOLUTE payment service (same fixed-host checks as the live-payments route). */
async function forwardResolute(kind: "payment" | "auto", query: string) {
  const base = process.env.RESOLUTE_API_URL, secret = process.env.RESOLUTE_API_SERVICE_TOKEN;
  if (!base || !secret || secret.length < 43) throw Error("Unavailable");
  const url = new URL(base);
  if (url.protocol !== "https:" || !url.hostname.endsWith(".up.railway.app") || url.port || url.username || url.password ||
      url.pathname !== "/" || url.search || url.hash) throw Error("Unavailable");
  url.pathname = "/internal/v1/live-payments/card-kickback";
  const response = await fetch(url, { method: "POST", cache: "no-store", redirect: "error", signal: AbortSignal.timeout(15000),
    headers: { "X-Resolute-Service-Token": secret, "Content-Type": "application/json" }, body: JSON.stringify({ kind, query }) });
  return { status: response.status, result: await response.json().catch(() => null) };
}
export function kickbackRoute(request: Request, kind: string, token: string | null) {
  return handleCardKickback(request, kind, token, process.env, {
    pro: (kind, query) => forwardCardKickback(process.env, kind, query),
    resolute: forwardResolute,
  });
}
