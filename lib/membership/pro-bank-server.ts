import "server-only";
import { liveGateway } from "@/services/tech-phase-billing/live-transport.mjs";
import { liveOrigin } from "@/services/tech-phase-billing/live-http.mjs";
import { bankStatusFromAnswer, type BankOrderView } from "@/lib/resolute/bank-order";

/**
 * Server-side reads of the PRO billing service for お振込のご案内 (owner, Dec 11): the member's own bank order, and the order that still
 * waits for money. Through the same live gateway as every billing call (service token, member id from Clerk). Any failure is "nothing".
 */
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;
async function call(userId: string, action: "bank-order" | "bank-pending", body?: object): Promise<unknown> {
  try {
    const origin = liveOrigin(process.env);
    const gateway = liveGateway({ env: process.env, identity: async () => userId });
    const request = new Request(`${origin}/api/research/billing/live/${action}`, body
      ? { method: "POST", headers: { origin, "content-type": "application/json" }, body: JSON.stringify(body) } : { method: "GET" });
    const response = await gateway(request, action);
    return response.ok ? await response.json() : null;
  } catch { return null; }
}
export async function waitingProBankOrder(userId: string): Promise<string | null> {
  const answer = await call(userId, "bank-pending") as { orderId?: unknown } | null;
  return typeof answer?.orderId === "string" && UUID.test(answer.orderId) ? answer.orderId : null;
}
export async function readProBankOrder(userId: string, orderId: string): Promise<BankOrderView | null> {
  if (!UUID.test(orderId)) return null;
  return bankStatusFromAnswer(await call(userId, "bank-order", { id: orderId }));
}
