"use client";
import { useEffect, useState, type ReactNode } from "react";
import styles from "./plan-cards.module.css";
import { priceFont } from "./price-font";
import { ConsentCheck, ConsentError, useConsent } from "../legal/consent-check";
import { CARRIED_CONSENT_KEY, carriedConsent, withConsent } from "@/lib/legal/consent";
import PaySheet, { EMAIL_STEP_NOTE, type SheetMethod } from "./pay-sheet";
import { dropGuestSignin, keepGuestSignin, takeGuestSignin } from "@/lib/membership/guest-signin";
import { rememberAccountReturn } from "@/lib/research/account-return";
import { giveGuestEmail, guestPaypalClient, startGuestBank, startGuestCard, startGuestPaypal, startGuestPaypalPage } from "@/lib/membership/pro-guest-client";

export type OfferCurrency = "JPY" | "USD";
export type OfferPeriod = "month" | "year";

/** Display prices (owner decision, Nov 2026). The charged amounts are set on the server and in PayPal, never taken from here. */
const AMOUNT: Record<OfferCurrency, Record<OfferPeriod, number>> = { JPY: { month: 2980, year: 29800 }, USD: { month: 20, year: 200 } };
const TWELVE_MONTHS: Record<OfferCurrency, number> = { JPY: 35760, USD: 240 };
/** The small words under the struck-through yearly figure: it is twelve monthly payments, not an earlier price (owner pack, Nov 17, section 8). */
export function offerPrice(currency: OfferCurrency, period: OfferPeriod, ja: boolean) {
  const money = (value: number) => ja ? `${value.toLocaleString("en-US")}${currency === "JPY" ? "円" : "ドル"}` : `${currency === "JPY" ? "¥" : "$"}${value.toLocaleString("en-US")}`;
  const unit = period === "year"
    ? currency === "JPY" ? (ja ? "/ 年(税込)" : "/ year (tax incl.)") : (ja ? "/ 年" : "/ year")
    : currency === "JPY" ? (ja ? "/ 月(税込)" : "/ month (tax incl.)") : (ja ? "/ 月" : "/ month");
  return { amount: money(AMOUNT[currency][period]), unit, twelveMonths: period === "year" ? money(TWELVE_MONTHS[currency]) : null };
}

/** Whether PRO's お支払い方法 shows 銀行振込 (owner, Dec 11: 29,800円 is often paid by bank transfer): yearly, yen, the Japanese page,
 * and this member may use it (allowed: the card audience with the bank flag; owner accounts always). Monthly never. */
export const proBankRow = ({ ja, period, currency, allowed }: { ja: boolean; period: OfferPeriod; currency: OfferCurrency; allowed: boolean }) =>
  allowed && ja && period === "year" && currency === "JPY";

/** Where a buyer who chose to sign in from the guest e-mail step comes back to: this page, the tick time and pay=sheet (the purchase
 * card then opens お支払い方法 directly; account-view.tsx). */
export const proSheetReturn = (path: string, at: string) => `${path}?${new URLSearchParams({ pay: "sheet", consentAt: at })}`;

const KEY = "tech-phase:pro-offer:v1";
/** The last choice on this device, so the introduction card and the account card open on the same selection. */
export function remembered(): { currency?: OfferCurrency; period?: OfferPeriod } {
  try {
    const value = JSON.parse(sessionStorage.getItem(KEY) ?? "{}");
    return { currency: value.currency === "JPY" || value.currency === "USD" ? value.currency : undefined, period: value.period === "month" || value.period === "year" ? value.period : undefined };
  } catch { return {}; }
}
function remember(value: { currency: OfferCurrency | null; period: OfferPeriod | null }) { try { sessionStorage.setItem(KEY, JSON.stringify(value)); } catch { /* optional */ } }
/** The PRO plan page sends a member with an interrupted checkout here with that checkout's currency and period already chosen,
 * so the card's PayPal button resumes the same subscription (the server reuses an open one only for the same currency and period). */
export const rememberOffer = (currency: OfferCurrency, period: OfferPeriod) => remember({ currency, period });

/**
 * The PRO introduction card (docs/design/pro-card-pack): JPY/USD and monthly/yearly switch on the card, price, the gold consent
 * row and one 「申し込む」 that opens お支払い方法 (カード / PayPal, owner pack checkout-1203), then the feature list (children).
 * Gold is used on this card only. Every caller gets the same button and consent row (owner, Dec 7: the old lawyer-wording button
 * was still shown where card payment was not offered, e.g. the owner viewing as FREE).
 * First choice: monthly (owner decision, Nov 13: the lower price shows first); USD when the reader browses in English (the site's only overseas signal), otherwise JPY.
 */
export default function ProOfferCard({ ja, onSubscribe, onCardSubscribe, onBankSubscribe, onPaypalStart, paypalClientId, openSheetAt, href, cardCheck = false, cardAvailable, signInHref, guest, busy = false, disabled = false, yearly = "shown", notice, children }: {
  ja: boolean; onSubscribe?: (currency: OfferCurrency, period: OfferPeriod, consentAt: string) => void; href?: string; busy?: boolean; disabled?: boolean; notice?: ReactNode; children: ReactNode;
  /** Card payment (ROBOT PAYMENT, yen only). When given, 「申し込む」 opens お支払い方法; without it, 「申し込む」 goes straight to PayPal. */
  onCardSubscribe?: (period: OfferPeriod, consentAt: string) => void;
  /** PRO yearly by bank transfer (owner, Dec 11). When given, the yearly yen sheet on the Japanese page shows 銀行振込 under PayPal. */
  onBankSubscribe?: (consentAt: string) => void;
  /** PayPal's own button in お支払い方法 (owner, Dec 8: PayPal log-in only, no guest card): the public client id and the server checkout
   * started when the button is pressed. With both, 「申し込む」 always opens お支払い方法 (PayPal only while card payment is off). */
  paypalClientId?: string; onPaypalStart?: (currency: OfferCurrency, period: OfferPeriod, consentAt: string) => Promise<{ id: string; paypalId: string }>;
  /** Open お支払い方法 with this tick time (a member who chose PayPal on the PRO introduction card arrives here). */
  openSheetAt?: string | null;
  /** The linking card (PRO introduction): ask the server whether this reader may pay by card; if so, 「申し込む」 opens the sheet. */
  cardCheck?: boolean;
  /** Card payment decided on the server before the page is sent (owner pack pro-page-flash-1204). */
  cardAvailable?: boolean;
  /** Signed-out readers on the PRO page (owner pack pro-page-flash-1204): the same 「申し込む」 and gold row; pressing it (ticked) signs in
   * first, then comes back to this page, where the ticked consent and the chosen month/year and currency are kept. */
  signInHref?: string;
  /** PRO without logging in (owner, Dec 12; on only with TECH_PHASE_PRO_GUEST_CHECKOUT_ENABLED): with signInHref, 「申し込む」 opens the same
   * お支払い方法 instead of the sign-in page; the sheet first asks for one e-mail address (receipt and the link that attaches PRO to an
   * account). card / bank: the rows open to everyone (pro-guest.ts proGuestRows). PayPal always. */
  guest?: { card: boolean; bank: boolean };
  /** Yearly for this member (owner pack yearly-first-1207, 4). "hidden": may not choose yearly — no 年額 tab, 17%OFF or 初回限定!!,
   * monthly only. "pending": a signed-in member whose answer is not in yet — the same, unseen, until it is (owner, Dec 7: nothing
   * shows and then disappears). Both keep the place, so nothing moves when the answer arrives. */
  yearly?: "shown" | "pending" | "hidden";
}) {
  // Whether 「申し込む」 opens お支払い方法 or goes straight on. The button and consent row never depend on it (owner, Dec 7).
  const [linkCard, setLinkCard] = useState(false);
  const [linkBank, setLinkBank] = useState(false);
  useEffect(() => {
    if (!cardCheck || !href || cardAvailable !== undefined) return;
    let active = true;
    fetch("/api/research/billing/live/card-available", { cache: "no-store", credentials: "same-origin", redirect: "error" })
      .then(r => r.ok ? r.json() : null).then(v => { if (active) { setLinkCard(v?.card === true); setLinkBank(v?.card === true && v?.proBank === true); } })
      .catch(() => { if (active) { setLinkCard(false); setLinkBank(false); } });
    return () => { active = false; };
  }, [cardCheck, href, cardAvailable]);
  // Signed out: 「申し込む」 signs in first; card is decided after that, on the purchase screen. A guest buyer: the rows open to everyone.
  const guestBuy = Boolean(signInHref && guest);
  const cardOffered = guestBuy ? Boolean(guest?.card) : Boolean(signInHref) || (onSubscribe ? Boolean(onCardSubscribe) : Boolean(href) && (linkCard || (cardCheck && cardAvailable === true)));
  const [guestClient, setGuestClient] = useState<string | null>(null);
  const [guestFailed, setGuestFailed] = useState(false);
  useEffect(() => {
    if (!guestBuy) return;
    const controller = new AbortController();
    guestPaypalClient(AbortSignal.any([controller.signal, AbortSignal.timeout(15_000)])).then(id => { if (!controller.signal.aborted) setGuestClient(id); }).catch(() => {});
    return () => controller.abort();
  }, [guestBuy]);
  const canStart = Boolean(signInHref || onSubscribe || (href && !disabled));
  const [sheet, setSheet] = useState<string | null>(null);
  const paypalButton = Boolean(onSubscribe && onPaypalStart && paypalClientId);
  useEffect(() => { if (!openSheetAt) return; const id = setTimeout(() => setSheet(openSheetAt), 0); return () => clearTimeout(id); }, [openSheetAt]);
  // Signed in and on the way (pay=sheet, owner pack fix-1213 §7-8): the record kept for a cancelled sign-in is no longer needed.
  useEffect(() => { if (openSheetAt && onSubscribe) try { dropGuestSignin(sessionStorage); } catch { /* optional */ } }, [openSheetAt, onSubscribe]);
  const t = (a: string, b: string) => ja ? a : b;
  const [pickedCurrency, setCurrency] = useState<OfferCurrency | null>(null);
  const [pickedPeriod, setPeriod] = useState<OfferPeriod | null>(null);
  const consent = useConsent();
  // Back from a sign-in that failed or was given up (owner pack fix-1213 §7-8): the e-mail sheet again, with the tick and the address.
  const [guestDraft, setGuestDraft] = useState("");
  const restoreTick = consent.restore;
  useEffect(() => {
    if (!signInHref || !guest) return;
    let back = null;
    try { back = takeGuestSignin(sessionStorage, "pro", window.location.pathname); } catch { back = null; }
    if (!back) return;
    const found = back, id = setTimeout(() => { restoreTick(found.at); setGuestDraft(found.email); setSheet(found.at); }, 0);
    return () => clearTimeout(id);
  // eslint-disable-next-line react-hooks/exhaustive-deps -- once, on arrival
  }, []);
  // The last choice is in this tab's storage, which the server cannot read: the switches and the price keep their place hidden until it is read, so nothing visibly switches.
  const [choiceRead, setChoiceRead] = useState(false);
  useEffect(() => { const saved = remembered(); const id = setTimeout(() => { if (saved.currency) setCurrency(saved.currency); if (saved.period) setPeriod(saved.period); setChoiceRead(true); }, 0); return () => clearTimeout(id); }, []);
  // The purchase screen (account page) starts ticked when the reader ticked on the PRO page's card just before (owner, Nov 25).
  const restore = consent.restore, purchase = Boolean(onSubscribe);
  useEffect(() => {
    if (!purchase) return;
    let stored: string | null = null;
    try { stored = sessionStorage.getItem(CARRIED_CONSENT_KEY); } catch { /* optional */ }
    const at = carriedConsent(new URLSearchParams(window.location.search).get("consentAt")) ?? carriedConsent(stored);
    if (!at) return;
    const id = setTimeout(() => restore(at), 0);
    return () => clearTimeout(id);
  // eslint-disable-next-line react-hooks/exhaustive-deps -- once, on arrival
  }, [purchase]);
  const currency: OfferCurrency = pickedCurrency ?? (ja ? "JPY" : "USD");
  const period: OfferPeriod = yearly === "hidden" ? "month" : pickedPeriod ?? "month";
  const yearlyUnseen = yearly !== "shown";
  const pick = (c: OfferCurrency | null, p: OfferPeriod | null) => { const nextC = c ?? pickedCurrency ?? currency, nextP = p ?? pickedPeriod ?? period; setCurrency(nextC); setPeriod(nextP); remember({ currency: nextC, period: nextP }); };
  const price = offerPrice(currency, period, ja);
  const tab = (active: boolean, label: string, onClick: () => void) => <button type="button" className={styles.tab} aria-pressed={active} onClick={onClick}>{label}</button>;
  // The sheet's choice (the period and currency picked above stay as they are). Card is charged in yen.
  // 銀行振込 (yearly only): the purchase screen's own handler, or the linking card's link with pay=bank.
  const bankOffered = proBankRow({ ja, period, currency, allowed: guestBuy ? Boolean(guest?.bank) : onSubscribe ? Boolean(onBankSubscribe) : Boolean(href) && linkBank });
  function choose(method: SheetMethod) {
    const at = sheet; setSheet(null);
    if (!at) return;
    if (method === "bank" && !bankOffered) return;
    if (guestBuy) { guestStart(method, at); return; }
    if (onSubscribe) { if (method === "bank" && onBankSubscribe) onBankSubscribe(at); else if (method === "card" && onCardSubscribe) onCardSubscribe(period, at); else onSubscribe(currency, period, at); return; }
    if (!href) return;
    remember({ currency, period });
    try { sessionStorage.setItem(CARRIED_CONSENT_KEY, at); } catch { /* the link still carries it */ }
    window.location.assign(`${withConsent(href, at)}&pay=${method}`);
  }
  // Card payment not offered (card payments off, or not this reader yet): no sheet, straight to PayPal (owner, Dec 7). The linking
  // card goes on to the purchase screen with the tick time, as before.
  function straight(at: string) {
    if (onSubscribe) { onSubscribe(currency, period, at); return; }
    if (!href) return;
    try { sessionStorage.setItem(CARRIED_CONSENT_KEY, at); } catch { /* the link still carries it */ }
    window.location.assign(withConsent(href, at));
  }
  // A guest buyer, after the e-mail step: the same three checkouts under this browser's guest token. A refusal shows one line.
  function guestStart(method: SheetMethod, at: string) {
    remember({ currency, period }); setGuestFailed(false);
    const lang = ja ? "ja" : "en";
    const started = method === "card" ? startGuestCard(period, at, lang) : method === "bank" ? startGuestBank(at)
      // PayPal without its own button (the client id did not load): PayPal's page, back through the billing page as a guest.
      : startGuestPaypalPage(currency, period, at);
    started.catch(() => setGuestFailed(true));
  }
  // sheet: the buyer chose 「ログインして申し込む」 in the guest e-mail step (owner, Dec 13). After signing in (or signing up) they come
  // back to this page with the tick time and pay=sheet, and the purchase card opens お支払い方法 at once with the same plan.
  function signIn(to: string, at: string, sheet = false) {
    remember({ currency, period });
    try { sessionStorage.setItem(CARRIED_CONSENT_KEY, at); rememberAccountReturn(sessionStorage, sheet ? proSheetReturn(window.location.pathname, at) : window.location.pathname); } catch { /* the link still carries it */ }
    window.location.assign(withConsent(to, at));
  }
  return <article className={`${styles.proCard} ${priceFont.variable}`} data-choice={choiceRead ? "read" : undefined}>
    <div className={styles.head}>
      <svg width="26" height="22" viewBox="0 0 26 22" fill="none" stroke="#d9b25f" strokeWidth="1.7" strokeLinejoin="round" strokeLinecap="round" aria-hidden="true"><path d="M3 18 L2 6 L8.5 11 L13 3 L17.5 11 L24 6 L23 18 Z" /><path d="M3.5 20.5 H22.5" /></svg>
      <span>TECH PHASE PRO</span>
    </div>
    <div className={styles.tabs}>
      <div className={styles.tabGroup}>{tab(currency === "JPY", t("日本円", "JPY"), () => pick("JPY", null))}{tab(currency === "USD", t("ドル", "USD"), () => pick("USD", null))}</div>
      <div className={styles.tabGroup}>
        {tab(period === "month", t("月額", "Monthly"), () => pick(null, "month"))}
        <span className={styles.yearTab} style={yearlyUnseen ? { visibility: "hidden" } : undefined} aria-hidden={yearlyUnseen || undefined} inert={yearlyUnseen || undefined} data-yearly={yearly}><span className={styles.bubbleStack} aria-hidden="true">
          {/* 年額 chosen: 「初回限定!!」 right above the bubble (owner pack yearly-first-1207). Monthly: the bubble alone, as before. */}
          {period === "year" && <span className={styles.firstTime} data-first-time="">{t("初回限定!!", "First time")}</span>}
          <span className={styles.bubble}>{t("17%OFF", "17% OFF")}<i /></span></span>{tab(period === "year", t("年額", "Yearly"), () => pick(null, "year"))}</span>
      </div>
    </div>
    {/* A remembered yearly choice waits, unseen, for the answer too, so a yearly price never shows and then turns monthly. */}
    <p className={styles.priceRow} aria-live="polite" style={yearly === "pending" && period === "year" ? { visibility: "hidden" } : undefined}>
      <span className={styles.priceN}>{price.amount}</span><span className={styles.priceU}>{price.unit}</span>
      {price.twelveMonths && <span className={styles.priceOldBox}><del className={styles.priceOld}>{price.twelveMonths}</del></span>}
    </p>
    {canStart
      // Owner pack checkout-1203, every branch alike (owner, Dec 7: card available, PayPal only, signed out / link): the gold consent
      // row and one 「申し込む」. With card payment it opens お支払い方法 (カード / PayPal); without it, PayPal straight away. No tick:
      // nothing starts, the red line instead. While the purchase screen is still checking (disabled), the same shape, greyed.
      ? <><ConsentCheck en={!ja} consent={consent} />
        <button type="button" className={styles.paypal} disabled={busy || disabled} data-subscribe="" onClick={() => { const at = consent.require(); if (at) { if (guestBuy) { setGuestFailed(false); setSheet(at); } else if (signInHref) signIn(signInHref, at); else if (cardOffered || paypalButton) setSheet(at); else straight(at); } }}>
          {t("申し込む", "Subscribe")}</button><ConsentError en={!ja} consent={consent} />
        {guestFailed && <p className={styles.guestError} role="alert">{t("お手続きを始められませんでした。時間をおいて、もう一度お試しください。", "We couldn’t start your purchase. Please try again shortly.")}</p>}
        {sheet && !disabled && <PaySheet<SheetMethod> ja={ja} onChoose={choose} onClose={() => setSheet(null)} card={cardOffered} bank={bankOffered}
          paypal={guestBuy ? (guestClient ? { clientId: guestClient, start: async () => {
            try { return await startGuestPaypal(currency, period, sheet); } catch (error) { setSheet(null); setGuestFailed(true); throw error; }
          } } : undefined) : paypalButton && paypalClientId && onPaypalStart ? { clientId: paypalClientId, start: async () => {
            // A refused checkout (e.g. one already in progress) closes the sheet so the card's own message shows.
            try { return await onPaypalStart(currency, period, sheet); } catch (error) { setSheet(null); throw error; }
          } } : undefined}
          email={guestBuy ? { note: EMAIL_STEP_NOTE[ja ? "ja" : "en"], initial: guestDraft,
            submit: address => giveGuestEmail(address, ja ? "ja" : "en"),
            // 「ログイン ›」 (owner pack fix-1213 §7): sign in, then back here with the plan and tick, straight to お支払い方法 (pay=sheet).
            signIn: signInHref ? draft => { const at = sheet; setSheet(null); if (!at) return;
              try { keepGuestSignin(sessionStorage, { kind: "pro", at, email: draft, path: window.location.pathname }); } catch { /* optional */ }
              signIn(signInHref, at, true); } : undefined } : undefined}
          cardYen={{ amount: `¥${AMOUNT.JPY[period].toLocaleString("en-US")} / ${period}`, usd: `$${AMOUNT.USD[period]}` }} />}</>
      : <button type="button" className={styles.paypal} disabled data-subscribe="">{t("申し込む", "Subscribe")}</button>}
    {notice}
    <p className={styles.includes}>{t("無料プランのすべての機能に加えて", "Everything in Free, plus")}</p>
    {children}
  </article>;
}
