// Confirmation mail after a self-service account deletion. Uses Resend, the same provider and fixed API as the RESOLUTE
// mails (services/resolute-api/payments/receipt-mail.mjs). OFF unless ACCOUNT_DELETION_MAIL_ENABLED is exactly "true"
// and ACCOUNT_DELETION_RESEND_API_KEY / ACCOUNT_DELETION_MAIL_FROM are set on the website. The address is read from Clerk
// just before the account is deleted, used once here and never stored or logged.
import { randomUUID } from "node:crypto";
import type { Env } from "./member-erasure.ts";

const EMAIL = /^[A-Za-z0-9.!#$%&'*+/=?^_`{|}~-]+@[A-Za-z0-9.-]+\.[A-Za-z]{2,}$/;
const validEmail = (value: unknown): value is string => typeof value === "string" && value.length <= 320 && EMAIL.test(value);
type Fetch = (url: string, init: RequestInit) => Promise<Response>;

export function deletionMailConfig(env: Env): { apiKey: string; from: string } | null {
  if ((env.ACCOUNT_DELETION_MAIL_ENABLED ?? "").trim().toLowerCase() !== "true") return null;
  const apiKey = env.ACCOUNT_DELETION_RESEND_API_KEY ?? "", from = env.ACCOUNT_DELETION_MAIL_FROM ?? "";
  // "Tech Phase <no-reply@example>" or a bare address.
  const address = from.match(/<([^<>]+)>\s*$/)?.[1] ?? from;
  if (!/^re_[A-Za-z0-9_-]{10,200}$/.test(apiKey) || !validEmail(address) || /[\r\n]/.test(from) || from.length > 200) return null;
  return { apiKey, from };
}

export const DELETION_MAIL = {
  subject: "【Tech Phase】アカウントの削除が完了しました / Your account has been deleted",
  text: [
    "Tech Phase のアカウントの削除を受け付け、完了しました。",
    "",
    "・ログイン情報と、保存した記事・ノート、ウォッチリスト、通知の設定、RESOLUTE の診断と通知の設定は削除しました。システム内の一部の処理は数日以内に完了します。",
    "・PRO の継続課金と RESOLUTE の自動更新は止めました。",
    "・お支払いの記録は、法令で定める期間、お名前やアカウントと結び付けない形で保管します。",
    "",
    "お心当たりがない場合は、このメールに返信せず、サイトのお問い合わせからご連絡ください。",
    "",
    "We have deleted your Tech Phase account: your sign-in, saved research and notes, watchlists, notification settings and",
    "RESOLUTE plans and alerts (a few background steps finish within days). PRO renewal and RESOLUTE automatic renewal are stopped.",
    "Payment records are kept for the legally required period without a link to you or your account.",
    "If you did not ask for this, please contact us through the site (do not reply to this mail).",
    "",
    "Tech Phase Research — https://techphase.app",
  ].join("\n"),
};

/** One send. True only when Resend accepted it. Never throws; never logs the address. */
export async function sendDeletionMail(config: { apiKey: string; from: string }, to: string, request: Fetch = fetch): Promise<boolean> {
  if (!validEmail(to)) return false;
  try {
    const response = await request("https://api.resend.com/emails", {
      method: "POST", cache: "no-store", redirect: "error", signal: AbortSignal.timeout(15000),
      headers: { Authorization: "Bearer " + config.apiKey, "Content-Type": "application/json", "Idempotency-Key": "tech-phase-account-deletion-" + randomUUID() },
      body: JSON.stringify({ from: config.from, to: [to], subject: DELETION_MAIL.subject, text: DELETION_MAIL.text, tags: [{ name: "tech_phase", value: "account_deletion" }] }),
    });
    if (!response.ok) { await response.body?.cancel(); return false; }
    const data = await response.json().catch(() => null) as { id?: unknown } | null;
    return typeof data?.id === "string";
  } catch { return false; }
}
