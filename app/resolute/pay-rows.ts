// RESOLUTE 「購入する」 → お支払い方法 (owner pack resolute-paysheet-1209). Which rows PRO's sheet shows for RESOLUTE, in one place for
// the LP and the checkout screen.
import { resolutePrice } from "../../lib/resolute/price.ts";

/**
 * 銀行振込 for a buyer without an account (owner order Dec 12). ROBOT PAYMENT's bank notices (受付 ap=BANK, 入金 ap=BAN_SAL) carry no
 * e-mail address, so the sheet asks for one after the row is tapped (pay-sheet.tsx EmailStep) and it goes with the order: the 入金
 * receipt with its 受け取り link reaches the buyer. The step is built, so the row may show; whether it does is the server's answer
 * (card-available guestBank: card open to everyone, bank flag, RESOLUTE guest checkout and RESOLUTE_GUEST_BANK_ENABLED).
 */
export const GUEST_BANK_TRANSFER = true;
/** The line over the e-mail field when a guest taps 銀行振込 (Japanese page only). */
// One line, the same as PRO's (owner pack fix-1213 §7-1; pay-sheet.tsx EMAIL_STEP_NOTE.ja).
export const GUEST_BANK_EMAIL_NOTE = "お申し込みの確認と、ご案内をメールでお送りします。";

/** The PayPal row's small line on RESOLUTE (PRO keeps its own). */
export const RESOLUTE_PAYPAL_SUB = { ja: "PayPalのアカウントで支払う", en: "Pay with your PayPal account" } as const;

/**
 * How each method renews, one line under its row (owner order Dec 13): card renews yearly by ROBOT PAYMENT's automatic billing at the
 * renewal fee (yen for everyone, PRO members the member price); PayPal and bank transfer never renew automatically, the buyer is
 * emailed 30 days before the expiry. The same words as the FAQ, 第21条 and the 特商法 rows.
 */
export const RESOLUTE_RENEWAL_ROWS = {
  ja: { card: "1年後に同じカードで自動的に更新されます。更新時のお支払いは5,980円、PRO会員は3,980円です。更新日の前日まで、アカウントページから止められます。",
    paypal: "自動では更新されません。期限の30日前までにメールでご案内します。", bank: "自動では更新されません。期限の30日前までにメールでご案内します。" },
  en: { card: "Renews automatically on the same card after one year. The renewal payment is ¥5,980, or ¥3,980 for PRO members. You can stop it on your account page until the day before.",
    paypal: "Doesn’t renew automatically. We’ll email you at least 30 days before it expires." },
} as const;

export type SheetRows = { card: boolean; bank: boolean };
/**
 * member: signed in and not owning RESOLUTE. memberCard: card allowed for this member (flag + audience/testers + owner accounts).
 * guestCard: signed out and card without an account is open (audience everyone). guestBank: signed out and bank transfer without an
 * account is open (the server's answer). bank: bank transfer available (member's flag answer
 * and the payment service ready). English never shows bank (yen-only bank transfer; owner pack §2). PayPal is always there.
 * Neither card nor bank: no sheet, the one-press PayPal button as before.
 */
export function resoluteSheetRows({ en, member, memberCard, guestCard, bank, guestBank = false }: { en: boolean; member: boolean; memberCard: boolean; guestCard: boolean; bank: boolean; guestBank?: boolean }): SheetRows {
  const card = member ? memberCard : guestCard;
  return { card, bank: !en && (member ? bank && memberCard : GUEST_BANK_TRANSFER && guestBank) };
}
export const sheetWanted = (rows: SheetRows) => rows.card || rows.bank;
/** Where RESOLUTE places PRO's sheet: no box of its own (no gap in the buy column), and the sheet's words start on the left as in the
 * pack's sample (the RESOLUTE purchase blocks centre their text; PRO's page does not). */
export const SHEET_SPOT = { display: "contents", textAlign: "left" } as const;
/** English card row (owner, Dec 5, as PRO's sheet): the yen amount charged and the line on the rate (the price that applies now). */
export function cardYenRow(now = Date.now()) {
  const yen = resolutePrice("ja", now), usd = resolutePrice("en", now);
  return { amount: `¥${Number(yen.value).toLocaleString("en-US")}`, usd: `$${Number(usd.value)}` };
}

/** Where a guest who pressed 「ログイン ›」 on the bank e-mail step comes back after signing in (owner pack fix-1213 §7-8): the RESOLUTE
 * page with the tick time and pay=bank. The buy button then goes straight on to the bank transfer (the form, then お振込のご案内), as a
 * signed-in buyer pressing 銀行振込 would; without bank for this account it opens お支払い方法 instead. Japanese page only. */
export const RESOLUTE_BANK_RETURN_PATH = "/resolute/lp";
export const resoluteBankReturn = (at: string) => `${RESOLUTE_BANK_RETURN_PATH}?${new URLSearchParams({ pay: "bank", consentAt: at })}`;
