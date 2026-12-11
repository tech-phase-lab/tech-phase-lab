/** お振込のご案内 for Tech Phase PRO yearly (owner, Dec 11): the words of the PRO page. The order shape and the date / amount labels
 * are RESOLUTE's (lib/resolute/bank-order.ts): the same page, Tech Phase PRO words. Pure; used by the page and the tests. */
import { BANK_COPY } from "../resolute/bank-order.ts";
export const PRO_BANK_COPY = {
  ...BANK_COPY,
  word: "TECH PHASE PRO",
  plan: "Tech Phase PRO 年額",
  term: "1年間・自動更新なし",
  back: "Tech Phaseに戻る",
} as const;
/** Where the page sends a member whose order is no longer waiting: paid → the account page (PRO is on); anything else → the PRO page. */
export function proBankLeave(status: string): string | null {
  if (["preparing", "waiting", "underpaid"].includes(status)) return null;
  return status === "paid" || status === "confirming" ? "/research/account" : "/research/pro";
}
