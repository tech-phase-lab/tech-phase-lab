"use client";
import { useEffect, useRef, useState, type ReactNode } from "react";
import { checkoutUrl, liveApprovalUrl, liveCheckoutRequest, liveOrder } from "@/lib/resolute/live-checkout";
import { ConsentCheck, ConsentError, useConsent } from "../../legal/consent-check";
import { OWNED_COPY } from "@/lib/resolute/purchase-state";
import { bankGuideUrl, readBankState, readCardAvailable, readGuestCardAvailable, usePurchaseState, type BankState } from "../checkout/owned";
import { postBankForm, postCardForm } from "@/lib/membership/billing-client";
import PaySheet, { type SheetMethod } from "../../research/pay-sheet";
import { RESOLUTE_PAYPAL_SUB, SHEET_SPOT, cardYenRow, resoluteSheetRows, sheetWanted } from "../pay-rows";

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
 // Card (ROBOT PAYMENT, owner pack 2026-12-03): a signed-in member who does not own RESOLUTE and whom the server allows (testers /
 // owner accounts now, everyone at launch), and since resolute-paysheet-1209 §3 a buyer without an account while card is open to
 // everyone. Nobody with card or bank: the one-press PayPal button exactly as before.
 const [cardAnswer, setCardAnswer] = useState(false);
 const [guestCardAnswer, setGuestCardAnswer] = useState(false);
 const [bankState, setBankState] = useState<BankState | null>(null);
 // 「購入する」 → お支払い方法 (owner pack resolute-paysheet-1209): the sheet is open while this holds the tick time.
 const [sheet, setSheet] = useState<string | null>(null);
 const signedInBuyer = purchase?.state === "available", signedOut = purchase?.state === "signed-out";
 // A device that is signed in (the sign-in service's own cookie says so) asks about card at the same time as the purchase check, so
 // the buy section opens together with the answer instead of one round trip later (Dec 9).
 useEffect(() => {
  if (!signedInBuyer && !maybeSignedIn()) return;
  let active = true;
  void readCardAvailable().then(next => { if (active) setCardAnswer(next); });
  // Bank transfer (owner pack resolute-bank-1209): offered with card on the Japanese page, and a member whose bank order still waits
  // for money gets 「お振込のご案内を見る」 instead of a second purchase.
  void readBankState().then(next => { if (active) setBankState(next); });
  return () => { active = false; };
 }, [signedInBuyer]);
 // Signed out: is card without an account open? (one read; bank is never offered without an account yet, see pay-rows.ts)
 useEffect(() => {
  if (!signedOut) return;
  let active = true;
  void readGuestCardAvailable().then(next => { if (active) setGuestCardAnswer(next); });
  return () => { active = false; };
 }, [signedOut]);
 const rows = resoluteSheetRows({ en, member: signedInBuyer, memberCard: cardAnswer, guestCard: signedOut && guestCardAnswer, bank: bankState?.available === true });
 const waitingBank = signedInBuyer && !en ? bankState?.orderId ?? null : null;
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
 async function buy(ticked?: string) {
  if (lock.current) return;
  const consentAt = ticked ?? consent.require();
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
 // Without an account (resolute-paysheet-1209 §3): the guest session first, then a guest card order; the buyer types the e-mail on
 // ROBOT PAYMENT's form and it comes back with ROBOT PAYMENT's notice.
 async function buyByCard(consentAt: string) {
  if (lock.current) return;
  lock.current = true; setBusy(true);
  try {
   const order = { kind: "initial", language, requestKey: crypto.randomUUID(), consentAt };
   const guest = !signedInBuyer;
   if (guest) await liveCheckoutRequest("session", {}, true);
   const data = await liveCheckoutRequest("card-orders", order, guest);
   if (!data.form || typeof data.orderId !== "string") throw Error("PAYMENT_UNAVAILABLE");
   postCardForm(data.form, { kind: "resolute", id: data.orderId, lang: language });
  } catch (e) {
   const code = e instanceof Error ? e.message : "";
   if (code === "ALREADY_PURCHASED") { lock.current = false; setBusy(false); setRefused(true); return; }
   navigate(checkoutUrl(language));
  }
 }
 // The same tick, then ROBOT PAYMENT's bank transfer form (yen, Japanese page). Coming back opens お振込のご案内.
 async function buyByBank(consentAt: string) {
  if (lock.current) return;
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
 // Card or bank offered (owner pack resolute-paysheet-1209): the consent row, one 「購入する」, then PRO's お支払い方法 sheet with
 // カード / PayPal / 銀行振込. A row goes straight on to that payment. The tick is checked before the sheet opens (as before).
 if (sheetWanted(rows)) {
  const choose = (method: SheetMethod) => {
   const at = sheet; setSheet(null);
   if (!at) return;
   void (method === "card" && rows.card ? buyByCard(at) : method === "bank" && rows.bank ? buyByBank(at) : buy(at));
  };
  return <>
   <ConsentCheck en={en} consent={consent} />
   <a href={checkoutUrl(language)} className={className} aria-busy={busy || undefined} data-buy="sheet"
    onClick={event => { event.preventDefault(); if (lock.current) return; const at = consent.require(); if (at) setSheet(at); }}>{en ? "Buy now" : "購入する"}</a>
   <ConsentError en={en} consent={consent} />
   {note}
   {sheet && <div style={SHEET_SPOT}><PaySheet<SheetMethod> ja={!en} onChoose={choose} onClose={() => setSheet(null)} card={rows.card} bank={rows.bank}
    paypalSub={RESOLUTE_PAYPAL_SUB[language]} cardYen={en ? cardYenRow() : undefined} /></div>}
  </>;
 }
 return <>
  <ConsentCheck en={en} consent={consent} />
  <a href={checkoutUrl(language)} className={className} aria-busy={busy || undefined} data-buy="paypal"
   onClick={event => { event.preventDefault(); void buy(); }}>{children}</a>
  <ConsentError en={en} consent={consent} />
  {note}
 </>;
}
