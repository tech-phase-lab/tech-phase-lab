export type Phase = "checking" | "paid" | "slow" | "failed";
/** Poll every 2 s; after the first minute (state ③) every 5 s in the background; stop after 15 minutes. */
export const proThanksDelay = (elapsed: number) => elapsed < 60_000 ? 2000 : elapsed < 900_000 ? 5000 : null;
/**
 * PayPal return: ask PayPal again (reconcile) while PRO is not confirmed. On arrival PayPal usually has not taken the first payment
 * yet (the subscription reads APPROVED / ACTIVE with no last payment), so one check on arrival left the member waiting for the webhook
 * or the 5-minute recovery job (up to ~20 min of 「確認に時間がかかっています」). Every 10 s for the first 2 minutes, then every 60 s.
 * `last` is the elapsed time of the previous reconcile (null: none yet).
 */
export const proThanksReconcileDue = (elapsed: number, last: number | null) =>
  last === null || elapsed - last >= (elapsed < 120_000 ? 10_000 : 60_000);
/** 「2,980円（税込）」 in Japanese yen (the pack's own wording); ¥2,980 in English; $20 for a PayPal plan in dollars. */
export function paidLabel(amount: number, currency: "JPY" | "USD", ja: boolean) {
  if (currency === "USD") return `$${amount.toLocaleString("en-US")}`;
  return ja ? `${amount.toLocaleString("en-US")}円（税込）` : `¥${amount.toLocaleString("en-US")}`;
}
/** 「2027年1月5日」 / "Jan 5, 2027" in Japan time. */
export function nextLabel(iso: string, ja: boolean) {
  const d = new Date(Date.parse(iso) + 9 * 3600_000), y = d.getUTCFullYear(), m = d.getUTCMonth(), day = d.getUTCDate();
  return ja ? `${y}年${m + 1}月${day}日` : `${["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"][m]} ${day}, ${y}`;
}
