/** Card-failure notice at the top of the PRO screens (owner, Dec 5). Shown while a failed card charge awaits ROBOT PAYMENT's retry;
 * it goes away once the card is changed and the payment goes through. Same words as the email (services/tech-phase-billing/signup-mail.mjs). */
export const PAYMENT_NOTICE = {
  ja: "カードのお支払いができませんでした。カードを変更してください。",
  en: "Your card payment didn't go through. Please use a different card.",
} as const;
/** お支払いと履歴: its 「変更」 opens ROBOT PAYMENT's card-change form, with the two numbers the form asks for. */
export const CARD_CHANGE_PATH = "/research/account/billing";
export function paymentNoticeHref(lang: "ja" | "en") { return lang === "en" ? `${CARD_CHANGE_PATH}?lang=en` : CARD_CHANGE_PATH; }
/** The billing page shows its own card notice next to 「変更」, so the banner is not repeated there. */
export function paymentNoticeShown(notice: string | null | undefined, pathname: string | null | undefined) {
  return notice === "card-failed" && !(pathname ?? "").startsWith(CARD_CHANGE_PATH);
}
