"use client";
import { useEffect, useRef, useState, type ReactNode } from "react";
import { checkoutUrl, liveApprovalUrl, liveCheckoutRequest, liveOrder } from "@/lib/resolute/live-checkout";
import { ConsentCheck, ConsentError, useConsent } from "../../legal/consent-check";
import { OWNED_COPY } from "@/lib/resolute/purchase-state";
import { bankGuideUrl, readBankState, readCardAvailable, usePurchaseState, type BankState } from "../checkout/owned";
import { postBankForm, postCardForm } from "@/lib/membership/billing-client";
import PayChoice, { type PayMethod } from "../pay-choice";
import { setCardYen } from "./price-switch";

/** The sign-in service's readable cookie: a non-zero time when this device has a signed-in session. Only a hint for starting a read
 * early; the server still decides (a signed-out answer is "no card"). */
const maybeSignedIn = () => { try { return /(?:^|;\s*)__client_uat=[1-9]\d*(?:;|$)/.test(document.cookie); } catch { return false; } };
const lineStyle = { margin: "12px 0 0", fontSize: 12.5, lineHeight: 1.5, textAlign: "left" } as const;

/**
 * The LP's gold button (owner, Nov 24): one tick, one press, then PayPal. Pressing it creates the order on the server —
 * the member's own order when signed in, otherwise a guest order (no login needed) — and goes straight to PayPal. After
 * paying, PayPal returns to the checkout page, which completes the payment by itself (no second tick, no second button).
 * The amount is decided by the server when the order is created. If it is not the price this page showed (the page was
 * opened before the 2027-03-01 switch), the checkout page shows the order's amount first. Anything else (sales closed, an
 * error) opens the checkout page, which explains it; the link itself also leads there without JavaScript.
 * The purchase block shows only the price, the consent tick and this button (owner, Dec 2): no auto-renewal or refund line
 * here. Those terms stay in the FAQ, the terms, the 特商法 page and the checkout screen. The tick time goes with the order and
 * is the consent used when the payment is completed.
 */
export default function BuyButton({ language, shownValue, className, children, note, navigate = url => window.location.assign(url) }: {
 language: "ja" | "en"; shownValue: string; className: string; children: ReactNode; navigate?: (url: string) => void;
 /** A line under the button for buyers (「ログインなしでも購入できます」); never shown to a purchaser. */
 note?: ReactNode;
}) {
 const [busy, setBusy] = useState(false);
 const consent = useConsent(), en = language === "en";
 // Owner, Nov 30: signed in and already owning RESOLUTE (or the owner's / HQ's account): 「購入済みです」 and the RESOLUTE home, no buy button.
 // Signed out, or before the answer: the button as before (the server refuses a second order in any case).
 const purchase = usePurchaseState(true);
 const [refused, setRefused] = useState(false);
 // Card (ROBOT PAYMENT, owner pack 2026-12-03): only for a signed-in member who does not own RESOLUTE and whom the server
 // allows (testers / owner accounts now, everyone at launch). Everyone else keeps the one-press PayPal button exactly as before.
 const [cardAnswer, setCardAnswer] = useState(false);
 const [method, setMethod] = useState<PayMethod>("card");
 const [bankState, setBankState] = useState<BankState | null>(null);
 const signedInBuyer = purchase?.state === "available";
 const card = Boolean(signedInBuyer && cardAnswer);
 // A device that is signed in (the sign-in service's own cookie says so) asks about card at the same time as the purchase check, so
 // カード / PayPal open together with the answer instead of one round trip later (Dec 9). Signed out: never asked, as before.
 useEffect(() => {
  if (!signedInBuyer && !maybeSignedIn()) return;
  let active = true;
  void readCardAvailable().then(next => { if (active) setCardAnswer(next); });
  // Bank transfer (owner pack resolute-bank-1209): offered with card on the Japanese page, and a member whose bank order still waits
  // for money gets 「お振込のご案内を見る」 instead of a second purchase.
  void readBankState().then(next => { if (active) setBankState(next); });
  return () => { active = false; };
 }, [signedInBuyer]);
 const bank = card && !en && bankState?.available === true;
 const waitingBank = signedInBuyer && !en ? bankState?.orderId ?? null : null;
 // English: Card selected → the page's price shows the yen amount charged (owner, Dec 5). Japanese is always yen already.
 const cardYen = en && card && method === "card" && !refused && purchase?.state !== "owned";
 useEffect(() => { setCardYen(cardYen); }, [cardYen]);
 useEffect(() => () => setCardYen(false), []);
 const lock = useRef(false), requestKey = useRef<string | null>(null);
 // Coming back from PayPal with the browser's back button restores this page from memory: make the button usable again.
 useEffect(() => {
  const reset = (event: PageTransitionEvent) => { if (event.persisted) { lock.current = false; setBusy(false); } };
  window.addEventListener("pageshow", reset);
  return () => window.removeEventListener("pageshow", reset);
 }, []);
 async function create(guest: boolean, consentAt: string) {
  requestKey.current ??= crypto.randomUUID();
  if (guest) await liveCheckoutRequest("session", {}, true);
  return liveOrder(await liveCheckoutRequest("orders", { kind: "initial", language, requestKey: requestKey.current, consentAt }, guest));
 }
 async function buy() {
  if (lock.current) return;
  const consentAt = consent.require();
  if (!consentAt) return;
  lock.current = true; setBusy(true);
  let guest = false;
  try {
   let order;
   try { order = await create(false, consentAt); }
   catch (e) {
    const code = e instanceof Error ? e.message : "";
    if (code === "AUTH_REQUIRED") { guest = true; order = await create(true, consentAt); }
    else if (code === "ORDER_EXPIRED") { requestKey.current = null; order = await create(false, consentAt); }
    else throw e;
   }
   const approval = liveApprovalUrl(order.approvalUrl);
   navigate(approval && order.quote.value === shownValue ? approval : checkoutUrl(language, order.orderId, false, guest));
  } catch (e) {
   const code = e instanceof Error ? e.message : "";
   requestKey.current = null;
   if (code === "ALREADY_PURCHASED") { lock.current = false; setBusy(false); setRefused(true); return; }
   navigate(checkoutUrl(language));
  }
 }
 // The same tick, then ROBOT PAYMENT's card form (yen). The server prices the order; the form is posted, not navigated to.
 async function buyByCard() {
  if (lock.current) return;
  const consentAt = consent.require();
  if (!consentAt) return;
  lock.current = true; setBusy(true);
  try {
   const data = await liveCheckoutRequest("card-orders", { kind: "initial", language, requestKey: crypto.randomUUID(), consentAt });
   if (!data.form || typeof data.orderId !== "string") throw Error("PAYMENT_UNAVAILABLE");
   postCardForm(data.form, { kind: "resolute", id: data.orderId });
  } catch (e) {
   const code = e instanceof Error ? e.message : "";
   if (code === "ALREADY_PURCHASED") { lock.current = false; setBusy(false); setRefused(true); return; }
   navigate(checkoutUrl(language));
  }
 }
 // The same tick, then ROBOT PAYMENT's bank transfer form (yen, Japanese page). Coming back opens お振込のご案内.
 async function buyByBank() {
  if (lock.current) return;
  const consentAt = consent.require();
  if (!consentAt) return;
  lock.current = true; setBusy(true);
  try {
   const data = await liveCheckoutRequest("bank-orders", { kind: "initial", language: "ja", requestKey: crypto.randomUUID(), consentAt });
   if (!data.form || typeof data.orderId !== "string") throw Error("PAYMENT_UNAVAILABLE");
   postBankForm(data.form, data.orderId);
  } catch (e) {
   const code = e instanceof Error ? e.message : "";
   if (code === "ALREADY_PURCHASED") { lock.current = false; setBusy(false); setRefused(true); return; }
   // A bank order already waits for money: its お振込のご案内 instead of a second order.
   navigate(code === "BANK_PENDING" ? "/resolute/bank" : checkoutUrl(language));
  }
 }
 if (refused || purchase?.state === "owned") {
  const copy = OWNED_COPY[language];
  return <div data-owned="">
   <p style={{ ...lineStyle, textAlign: "center", fontSize: 15, fontWeight: 700 }} role="status">{copy.title}</p>
   <a href={`/resolute?lang=${language}`} className={className}>{copy.home}</a>
  </div>;
 }
 // A bank order waiting for money (owner pack resolute-bank-1209 §3-3): the same button, its words and address changed, no new purchase.
 if (waitingBank) return <a href={bankGuideUrl(waitingBank)} className={className} data-buy="bank-guide">お振込のご案内を見る</a>;
 // Card allowed (owner pack checkout-1203): カード / PayPal boxes over the consent row, then one 「購入する」 to the chosen method.
 if (card) return <>
  <PayChoice en={en} value={method} onChange={setMethod} bank={bank}><ConsentCheck en={en} consent={consent} /></PayChoice>
  <a href={checkoutUrl(language)} className={className} aria-busy={busy || undefined} data-buy={method}
   onClick={event => { event.preventDefault(); void (method === "card" ? buyByCard() : method === "bank" && bank ? buyByBank() : buy()); }}>{en ? "Buy now" : "購入する"}</a>
  <ConsentError en={en} consent={consent} />
  {note}
 </>;
 return <>
  <ConsentCheck en={en} consent={consent} />
  <a href={checkoutUrl(language)} className={className} aria-busy={busy || undefined} data-buy="paypal"
   onClick={event => { event.preventDefault(); void buy(); }}>{children}</a>
  <ConsentError en={en} consent={consent} />
  {note}
 </>;
}
