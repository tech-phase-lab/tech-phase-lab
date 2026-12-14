"use client";
import { useEffect, useRef, useState, type ReactNode } from "react";
import { checkoutUrl, liveApprovalUrl, liveCheckoutRequest, liveOrder } from "@/lib/resolute/live-checkout";
import { ConsentCheck, ConsentError, useConsent } from "../../legal/consent-check";
import { OWNED_COPY, OWNER_FREE_VIEW_COPY } from "@/lib/resolute/purchase-state";
import { bankGuideUrl, readBankState, readCardAvailable, readGuestBankAvailable, readGuestCardAvailable, readPurchaseState, usePurchaseState, type BankState } from "../checkout/owned";
import { postBankForm, postCardForm } from "@/lib/membership/billing-client";
import PaySheet, { type SheetMethod } from "../../research/pay-sheet";
import { GUEST_BANK_EMAIL_NOTE, RESOLUTE_PAYPAL_SUB, SHEET_SPOT, cardYenRow, resoluteBankReturn, resoluteSheetRows, sheetWanted } from "../pay-rows";
import { dropGuestSignin, keepGuestSignin, takeGuestSignin } from "@/lib/membership/guest-signin";
import { rememberAccountReturn } from "@/lib/research/account-return";
import { carriedConsent } from "@/lib/legal/consent";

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
 // The owner viewing as FREE pressed a payment: the proxy refuses the owner's order; said under the button, never 「購入済み」 (Dec 11).
 const [freeViewRefused, setFreeViewRefused] = useState(false);
 // Card (ROBOT PAYMENT, owner pack 2026-12-03): a signed-in member who does not own RESOLUTE and whom the server allows (testers /
 // owner accounts now, everyone at launch), and since resolute-paysheet-1209 §3 a buyer without an account while card is open to
 // everyone. Nobody with card or bank: the one-press PayPal button exactly as before.
 const [cardAnswer, setCardAnswer] = useState(false);
 const [guestCardAnswer, setGuestCardAnswer] = useState(false);
 // Bank transfer without an account (owner order Dec 12): the row asks for an address first; it is sent with the order.
 const [guestBankAnswer, setGuestBankAnswer] = useState(false);
 const guestBankEmail = useRef<string | null>(null);
 const [bankState, setBankState] = useState<BankState | null>(null);
 // 「購入する」 → お支払い方法 (owner pack resolute-paysheet-1209): the sheet is open while this holds the tick time.
 const [sheet, setSheet] = useState<string | null>(null);
 const signedInBuyer = purchase?.state === "available", signedOut = purchase?.state === "signed-out";
 // No usable purchase answer (the check failed or timed out): card without an account is still asked. The server answers guestCard
 // only for a request without a session, so a signed-in member is never offered the guest card this way (Dec 11).
 const guestLike = signedOut || purchase?.state === "unknown";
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
  if (!guestLike) return;
  let active = true;
  void readGuestCardAvailable().then(next => { if (active) setGuestCardAnswer(next); });
  void readGuestBankAvailable().then(next => { if (active) setGuestBankAnswer(next); });
  return () => { active = false; };
 }, [guestLike]);
 const rows = resoluteSheetRows({ en, member: signedInBuyer, memberCard: cardAnswer, guestCard: guestLike && guestCardAnswer, bank: bankState?.available === true, guestBank: guestLike && guestBankAnswer });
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
   if (code === "OWNER_FREE_VIEW") { lock.current = false; setBusy(false); setFreeViewRefused(true); return; }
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
   if (code === "OWNER_FREE_VIEW") { lock.current = false; setBusy(false); setFreeViewRefused(true); return; }
   navigate(checkoutUrl(language));
  }
 }
 // The same tick, then ROBOT PAYMENT's bank transfer form (yen, Japanese page). Coming back opens お振込のご案内.
 async function buyByBank(consentAt: string) {
  if (lock.current) return;
  lock.current = true; setBusy(true);
  try {
   // Without an account: the guest session first, then the order with the address from the sheet's e-mail step.
   const guest = !signedInBuyer && Boolean(guestBankEmail.current);
   if (guest) await liveCheckoutRequest("session", {}, true);
   const data = await liveCheckoutRequest("bank-orders", { kind: "initial", language: "ja", requestKey: crypto.randomUUID(), consentAt, ...(guest ? { email: guestBankEmail.current } : {}) }, guest);
   if (!data.form || typeof data.orderId !== "string") throw Error("PAYMENT_UNAVAILABLE");
   postBankForm(data.form, data.orderId);
  } catch (e) {
   const code = e instanceof Error ? e.message : "";
   if (code === "ALREADY_PURCHASED") { lock.current = false; setBusy(false); setRefused(true); return; }
   if (code === "OWNER_FREE_VIEW") { lock.current = false; setBusy(false); setFreeViewRefused(true); return; }
   // A bank order already waits for money: its お振込のご案内 instead of a second order.
   navigate(code === "BANK_PENDING" ? "/resolute/bank" : checkoutUrl(language));
  }
 }
 // Pressed before the answers arrived (Dec 11): a guest or member could reach PayPal without ever seeing the お支払い方法 sheet.
 // The press waits for the same reads (one per page, already on their way) and then opens the sheet whenever card or bank is
 // offered; only when PayPal is the one way does it go straight on to PayPal, as before.
 async function pressBeforeAnswers() {
  if (lock.current) return;
  const consentAt = consent.require();
  if (!consentAt) return;
  lock.current = true; setBusy(true);
  let answer;
  try {
   const state = (await readPurchaseState()).state;
   const member = state === "available", guestish = state === "signed-out" || state === "unknown";
   const [memberCard, bank, guestCard, guestBank] = await Promise.all([member ? readCardAvailable() : false, member ? readBankState() : null, guestish ? readGuestCardAvailable() : false, guestish ? readGuestBankAvailable() : false]);
   answer = { state, memberCard, bank, guestCard, guestBank, rows: resoluteSheetRows({ en, member, memberCard, guestCard: guestish && guestCard, bank: bank?.available === true, guestBank: guestish && guestBank }) };
  } catch { answer = null; }
  lock.current = false; setBusy(false);
  if (!answer) { void buy(consentAt); return; }
  if (answer.state === "owned") return; // the 「購入済み」 view replaces the button
  setCardAnswer(answer.memberCard); setGuestCardAnswer(answer.guestCard); setGuestBankAnswer(answer.guestBank); if (answer.bank) setBankState(answer.bank);
  if (answer.state === "available" && !en && answer.bank?.orderId) return;
  if (sheetWanted(answer.rows)) setSheet(consentAt); else void buy(consentAt);
 }
 // Every answer this button waits for is in: signed in (purchase, card, bank), signed out or unknown (guest card).
 const [guestAnswered, setGuestAnswered] = useState(false);
 useEffect(() => { if (guestLike) void readGuestCardAvailable().then(() => setGuestAnswered(true)); }, [guestLike]);
 const [memberAnswered, setMemberAnswered] = useState(false);
 useEffect(() => { if (signedInBuyer) void readBankState().then(() => setMemberAnswered(true)); }, [signedInBuyer]);
 const answered = purchase !== null && (signedInBuyer ? memberAnswered : guestLike ? guestAnswered : true);
 // Back from signing in via 「ログイン ›」 on the bank e-mail step (owner pack fix-1213 §7-8), once every answer is in: the tick is restored
 // and the bank transfer goes straight on (no e-mail sheet: the account's address is used), as pressing 銀行振込 signed in would. A bank
 // order that still waits keeps 「お振込のご案内を見る」; without bank for this account, お支払い方法 opens instead. The first buy button on
 // the page takes it (the address bar is cleaned at once, so no other one does).
 useEffect(() => {
  if (!answered || !signedInBuyer || en) return;
  const params = new URLSearchParams(window.location.search), at = params.get("pay") === "bank" ? carriedConsent(params.get("consentAt")) : null;
  if (!at) return;
  params.delete("pay"); params.delete("consentAt");
  window.history.replaceState(window.history.state, "", window.location.pathname + (params.size ? `?${params}` : "") + window.location.hash);
  try { dropGuestSignin(window.sessionStorage); } catch { /* optional */ }
  consent.restore(at);
  if (waitingBank) return;
  if (rows.bank) void buyByBank(at); else if (sheetWanted(rows)) setSheet(at);
 // eslint-disable-next-line react-hooks/exhaustive-deps -- once the answers are in
 }, [answered, signedInBuyer]);
 // Back from a sign-in that failed or was given up: the bank e-mail sheet again, with the tick and the address typed before.
 const [guestDraft, setGuestDraft] = useState<{ email: string } | null>(null);
 useEffect(() => {
  if (!answered || !guestLike || signedInBuyer || en || !rows.bank) return;
  let back = null;
  try { back = takeGuestSignin(window.sessionStorage, "resolute-bank", window.location.pathname); } catch { back = null; }
  if (!back) return;
  consent.restore(back.at); setGuestDraft({ email: back.email }); setSheet(back.at);
 // eslint-disable-next-line react-hooks/exhaustive-deps -- once the answers are in
 }, [answered, guestLike, rows.bank]);
 function signInForBank(draft: string) {
  const at = sheet; setSheet(null); setGuestDraft(null);
  if (!at) return;
  try {
   keepGuestSignin(window.sessionStorage, { kind: "resolute-bank", at, email: draft, path: window.location.pathname });
   rememberAccountReturn(window.sessionStorage, resoluteBankReturn(at));
  } catch { /* the sign-in page still opens */ }
  window.location.assign("/research/account");
 }
 if (refused || purchase?.state === "owned") {
  const copy = OWNED_COPY[language];
  // display: contents: the line and the button sit in the buy column itself, so the button has the purchase button's size (owner, Dec 11).
  return <div data-owned="" style={{ display: "contents" }}>
   <p style={{ ...lineStyle, textAlign: "center", fontSize: 15, fontWeight: 700 }} role="status">{copy.title}</p>
   <a href={`/resolute?lang=${language}`} className={className}>{copy.home}</a>
  </div>;
 }
 // A bank order waiting for money (owner pack resolute-bank-1209 §3-3): the same button, its words and address changed, no new purchase.
 if (waitingBank) return <a href={bankGuideUrl(waitingBank)} className={className} data-buy="bank-guide">お振込のご案内を見る</a>;
 // Card or bank offered (owner pack resolute-paysheet-1209): the consent row, one 「RESOLUTEを手に入れる」 (the same words as the PayPal-only
 // button below, so the button never changes its words when the answers arrive; owner, Dec 14), then PRO's お支払い方法 sheet with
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
    onClick={event => { event.preventDefault(); if (lock.current) return; const at = consent.require(); if (at) setSheet(at); }}>{children}</a>
   {freeViewRefused && <p style={lineStyle} role="status" data-owner-free-view="">{OWNER_FREE_VIEW_COPY[language]}</p>}
   <ConsentError en={en} consent={consent} />
   {note}
   {sheet && <div style={SHEET_SPOT}><PaySheet<SheetMethod> ja={!en} onChoose={choose} onClose={() => setSheet(null)} card={rows.card} bank={rows.bank}
    paypalSub={RESOLUTE_PAYPAL_SUB[language]} cardYen={en ? cardYenRow() : undefined}
    email={rows.bank && !signedInBuyer ? { methods: ["bank"], note: GUEST_BANK_EMAIL_NOTE, submit: async address => { guestBankEmail.current = address; },
     signIn: signInForBank, ...(guestDraft ? { initial: guestDraft.email, startAt: "bank" as const } : {}) } : undefined} /></div>}
  </>;
 }
 return <>
  <ConsentCheck en={en} consent={consent} />
  <a href={checkoutUrl(language)} className={className} aria-busy={busy || undefined} data-buy="paypal"
   onClick={event => { event.preventDefault(); void (answered ? buy() : pressBeforeAnswers()); }}>{children}</a>
  {freeViewRefused && <p style={lineStyle} role="status" data-owner-free-view="">{OWNER_FREE_VIEW_COPY[language]}</p>}
  <ConsentError en={en} consent={consent} />
  {note}
 </>;
}
