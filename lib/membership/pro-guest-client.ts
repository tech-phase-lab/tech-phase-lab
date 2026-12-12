// Tech Phase PRO without logging in (owner, Dec 12), browser side: the pay sheet's e-mail step and the same three checkouts as a member's,
// under this browser's guest token (an httpOnly cookie the site sets at the e-mail step; this code never sees it).
import { billingRequest, paypalButtonCheckout, postBankForm, postCardForm, proBankUrl } from "./billing-client";

const TERMS = "pro-live-v1";
/** The e-mail step: the address the receipt and the claim link go to. */
export async function giveGuestEmail(email: string, language: "ja" | "en") {
  await billingRequest("guest-email", { email, language }, AbortSignal.timeout(20_000), "live");
}
/** Card (ROBOT PAYMENT): the form is prefilled with the address given above; back from it, the thanks page as a guest. */
export async function startGuestCard(period: "month" | "year", consentAt: string, language: "ja" | "en") {
  const result = await billingRequest("card-create", { period, acceptedTerms: TERMS, consentAt, language }, AbortSignal.timeout(20_000), "live");
  if (typeof result.id !== "string") throw Error("billing-unavailable");
  postCardForm(result.form, { kind: "pro", id: result.id, lang: language });
}
/** Yearly bank transfer: ROBOT PAYMENT's bank form; an order that still waits goes straight to its お振込のご案内. */
export async function startGuestBank(consentAt: string) {
  const result = await billingRequest("bank-create", { acceptedTerms: TERMS, consentAt }, AbortSignal.timeout(20_000), "live");
  if (result.state === "waiting") { window.location.assign(proBankUrl(result.orderId)); return; }
  postBankForm(result.form, result.orderId, "pro-bank");
}
/** PayPal's own button: the subscription is created when the button is pressed. */
export async function startGuestPaypal(currency: "JPY" | "USD", period: "month" | "year", consentAt: string) {
  const result = await billingRequest("create", { currency, period, acceptedTerms: TERMS, consentAt }, AbortSignal.timeout(20_000), "live");
  const button = paypalButtonCheckout(result);
  if (!button) throw Error("billing-unavailable");
  return button;
}
/** The public PayPal client id (never a secret), for PayPal's button in the guest sheet. */
export async function guestPaypalClient(signal: AbortSignal): Promise<string | null> {
  const id = (await billingRequest("paypal-client", undefined, signal, "live")).clientId;
  return typeof id === "string" && /^[A-Za-z0-9_-]{16,128}$/.test(id) ? id : null;
}
/** PayPal without its own button (its client id did not load): PayPal's approval page; back through the billing page as a guest. */
export async function startGuestPaypalPage(currency: "JPY" | "USD", period: "month" | "year", consentAt: string) {
  const result = await billingRequest("create", { currency, period, acceptedTerms: TERMS, consentAt }, AbortSignal.timeout(20_000), "live");
  if (typeof result.approvalUrl !== "string" || !result.approvalUrl.startsWith("https://www.paypal.com/")) throw Error("billing-unavailable");
  window.location.assign(result.approvalUrl);
}
