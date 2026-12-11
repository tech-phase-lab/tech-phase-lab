/** Has the signed-in visitor already bought RESOLUTE? (owner, Nov 30: someone who owns it never buys it a second time.)
 * Read from the /api/resolute/entitlements answer the RESOLUTE screens already use:
 * - `owned`: an active RESOLUTE use right (canUseTools), or the owner's / HQ audit account (`operatorAccount`, set by that route from the
 *   verified session; they have every RESOLUTE feature without a purchase and get the same 「購入済み」 view).
 * - `renew`: a buyer whose included alerts have ended. The first purchase stays closed; the annual renewal (/resolute/checkout?kind=renewal)
 *   works as before, so the notice offers it.
 * - `available`: signed in, nothing bought; `signed-out`: 401; `unknown`: no usable answer (the screen then behaves as before and the server
 *   refuses a second order anyway). */
export type PurchaseState = { state: "owned"; renew: boolean } | { state: "available" | "signed-out" | "unknown" };

export function purchaseStateFromAnswer(status: number, body: unknown): PurchaseState {
  const answer = body && typeof body === "object" ? body as { canUseTools?: unknown; canReceiveNotifications?: unknown; operatorAccount?: unknown; accessBasis?: unknown } : {};
  if (answer.operatorAccount === true) return { state: "owned", renew: false };
  if (status === 401) return { state: "signed-out" };
  if (status !== 200 || typeof answer.canUseTools !== "boolean") return { state: "unknown" };
  if (!answer.canUseTools) return { state: "available" };
  const operator = answer.accessBasis === "owner" || answer.accessBasis === "hq_audit";
  return { state: "owned", renew: !operator && answer.canReceiveNotifications === false };
}

/** The owner viewing the site as FREE (the entitlement answer's `ownerFreeView`, set only for the owner's own verified session): the
 * purchase screens show the normal purchase button. The payment proxy still refuses the owner's order (ALREADY_PURCHASED); in this view
 * that refusal is shown as OWNER_FREE_VIEW (a line under the button), never as 「購入済み」 (owner, Dec 11). */
export const ownerFreeViewAnswer = (body: unknown) => Boolean(body && typeof body === "object" && (body as { ownerFreeView?: unknown }).ownerFreeView === true);
/** The error code a purchase screen shows for a refused order: ALREADY_PURCHASED becomes OWNER_FREE_VIEW while the owner views as FREE. */
export const ownerFreeViewRefusal = (code: string, freeView: boolean) => code === "ALREADY_PURCHASED" && freeView ? "OWNER_FREE_VIEW" : code;
export const OWNER_FREE_VIEW_COPY = {
  ja: "運営者アカウントでFREE表示を確認中のため、購入は行われません。",
  en: "You are viewing as FREE with the owner account, so nothing is purchased.",
} as const;

/** The words of the 「購入済み」 view, JA and EN. */
export const OWNED_COPY = {
  ja: { title: "購入済みです", lead: "このアカウントはRESOLUTEを購入済みです。もう一度購入する必要はありません。", home: "RESOLUTEホームへ", renew: "通知サービスを更新する", renewLead: "通知の対象期間が終わっています。更新はこちらから。" },
  en: { title: "Already purchased", lead: "This account already owns RESOLUTE. There’s no need to buy it again.", home: "Go to RESOLUTE home", renew: "Renew alerts", renewLead: "Your included alerts have ended. You can renew them here." },
} as const;
