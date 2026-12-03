import type { LiveOrder } from "../../../lib/resolute/live-checkout.ts";

export type Phase = "checking" | "paid" | "slow" | "cancelled" | "declined";
/** Poll every 2 s; after the first minute (state ③) every 5 s in the background; stop after 15 minutes. */
export const thanksDelay = (elapsed: number) => elapsed < 60_000 ? 2000 : elapsed < 900_000 ? 5000 : null;
/** What the order says the page should show. "capture": PayPal approved, complete it now; "checkout": let the checkout screen explain. */
export function thanksStep(order: LiveOrder | null, cancelled: boolean): Phase | "capture" | "checkout" | "wait" {
  if (!order) return "wait";
  if (order.state === "paid") return "paid";
  if (order.state === "declined") return "declined";
  if (["held", "suspended", "revoked"].includes(order.state)) return "checkout";
  if (order.provider !== "card" && order.state === "created") return cancelled ? "cancelled" : order.approved ? "capture" : "wait";
  return "wait";
}
