// RESOLUTE 「購入する」 → お支払い方法 (owner pack resolute-paysheet-1209). Which rows PRO's sheet shows for RESOLUTE, in one place for
// the LP and the checkout screen.
import { resolutePrice } from "../../lib/resolute/price.ts";

/**
 * 銀行振込 for a buyer without an account. OFF on purpose: ROBOT PAYMENT's bank notices (受付 ap=BANK, 入金 ap=BAN_SAL) carry no
 * e-mail address, so a guest bank order would leave nobody to send the 入金 confirmation to or to hand the purchase to. The pack
 * says an address field is then needed after choosing the row, and the owner sends its mockup first. Until that step is built the
 * row is hidden from guests (members keep it). Turn this on only together with that step.
 */
export const GUEST_BANK_TRANSFER = false;

/** The PayPal row's small line on RESOLUTE (PRO keeps its own). */
export const RESOLUTE_PAYPAL_SUB = { ja: "PayPalのアカウントで支払う", en: "Pay with your PayPal account" } as const;

export type SheetRows = { card: boolean; bank: boolean };
/**
 * member: signed in and not owning RESOLUTE. memberCard: card allowed for this member (flag + audience/testers + owner accounts).
 * guestCard: signed out and card without an account is open (audience everyone). bank: bank transfer available (member's flag answer
 * and the payment service ready). English never shows bank (yen-only bank transfer; owner pack §2). PayPal is always there.
 * Neither card nor bank: no sheet, the one-press PayPal button as before.
 */
export function resoluteSheetRows({ en, member, memberCard, guestCard, bank }: { en: boolean; member: boolean; memberCard: boolean; guestCard: boolean; bank: boolean }): SheetRows {
  const card = member ? memberCard : guestCard;
  return { card, bank: !en && bank && (member ? memberCard : GUEST_BANK_TRANSFER) };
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
