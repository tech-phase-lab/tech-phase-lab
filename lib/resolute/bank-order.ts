/** お振込のご案内 (RESOLUTE bank transfer, owner pack resolute-bank-1209): the checked shape of one bank order as the payment service
 * reports it, and the words the page shows. Pure; used by the page (server) and the tests. */
export type BankAccount = { bankCode: string; bankName: string; branchCode: string; branchName: string; type: string; number: string; holder: string };
/** preparing: ROBOT PAYMENT's 受付 notice is not in yet (the page shows 準備中 and looks again); waiting / underpaid: show the account;
 * confirming / paid: the money arrived; expired / cancelled / refused / review: no account any more. */
export type BankStatus = "preparing" | "waiting" | "underpaid" | "confirming" | "paid" | "expired" | "cancelled" | "refused" | "review";
/** email (pay-screens-1214 §2): the address saved at checkout by a buyer without an account (guest orders only; never a member's). */
export type BankOrderView = { orderId: string; status: BankStatus; amount: number; payBy: string | null; account: BankAccount | null; email?: string };
const STATUSES = new Set<BankStatus>(["preparing", "waiting", "underpaid", "confirming", "paid", "expired", "cancelled", "refused", "review"]);
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;
const text = (v: unknown, max = 80) => typeof v === "string" && v.length >= 1 && v.length <= max && !/[\u0000-\u001f\u007f]/.test(v);

export function bankStatusFromAnswer(value: unknown): BankOrderView | null {
  const o = value as { orderId?: unknown; provider?: unknown; sandbox?: unknown; email?: unknown; bank?: { status?: unknown; amount?: unknown; payBy?: unknown; account?: unknown } } | null;
  if (!o || typeof o !== "object" || o.sandbox !== false || o.provider !== "bank" || typeof o.orderId !== "string" || !UUID.test(o.orderId) || !o.bank) return null;
  const { status, amount, payBy, account } = o.bank;
  if (typeof status !== "string" || !STATUSES.has(status as BankStatus) || !Number.isInteger(amount) || (amount as number) < 1 || (amount as number) > 9_999_999) return null;
  let checked: BankAccount | null = null;
  if (account != null) {
    const a = account as Record<string, unknown>;
    if (!/^\d{4}$/.test(String(a.bankCode)) || !/^\d{3}$/.test(String(a.branchCode)) || !/^\d{1,8}$/.test(String(a.number)) ||
        ![a.bankName, a.branchName, a.type, a.holder].every(v => text(v))) return null;
    checked = { bankCode: String(a.bankCode), bankName: String(a.bankName), branchCode: String(a.branchCode), branchName: String(a.branchName),
      type: String(a.type), number: String(a.number), holder: String(a.holder) };
  }
  if (payBy != null && !(typeof payBy === "string" && /^\d{8}$/.test(payBy))) return null;
  if ((status === "waiting" || status === "underpaid") && (!checked || !payBy)) return null;
  const email = typeof o.email === "string" && o.email.length >= 6 && o.email.length <= 254 && /^[^\s@<>"]+@[^\s@<>"]+\.[A-Za-z]{2,63}$/.test(o.email) ? o.email : null;
  return { orderId: o.orderId, status: status as BankStatus, amount: amount as number, payBy: (payBy as string | null) ?? null, account: (status === "waiting" || status === "underpaid") ? checked : null,
    ...(email ? { email } : {}) };
}
/** ¥7,980 */
export const yenLabel = (amount: number) => `¥${amount.toLocaleString("en-US")}`;
const WEEK = ["日", "月", "火", "水", "木", "金", "土"];
/** 「期限 12月20日（日）」 from exp (yyyymmdd, a Japan calendar day). */
export function payByLabel(payBy: string) {
  const y = Number(payBy.slice(0, 4)), m = Number(payBy.slice(4, 6)), d = Number(payBy.slice(6));
  return `期限 ${m}月${d}日（${WEEK[new Date(Date.UTC(y, m - 1, d)).getUTCDay()]}）`;
}
/** The words of お振込のご案内, as in the owner's sample (振込案内_見本.png). */
export const BANK_COPY = {
  word: "RESOLUTE",
  title: "お振込のご案内",
  lead: "入金を確認したら、メールでお知らせします",
  amount: "お振込金額",
  bank: "銀行",
  branch: "支店",
  account: "口座",
  holder: "名義",
  copy: "コピー",
  copied: "コピーしました",
  back: "Tech Phaseに戻る",
  note: "※購入した時と同じ名前でお振込ください",
  // The 送信先 row (pay-screens-1214 §2): buyers without an account only.
  sendTo: "送信先",
  change: "変更",
  // No account yet (pay-wait-1214 §2): the two lines under the spinner.
  preparing: "振込先を準備しています",
  preparingNote: "20秒ほどかかることがあります",
} as const;
