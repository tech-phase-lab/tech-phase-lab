"use client";
import Link from "next/link";
import { useEffect, useState, type ReactNode } from "react";
import styles from "./plan-cards.module.css";
import { priceFont } from "./price-font";
import AgreeButton from "../legal/agree-button";
import { ConsentCheck, ConsentError, useConsent } from "../legal/consent-check";
import { CARRIED_CONSENT_KEY, carriedConsent, withConsent } from "@/lib/legal/consent";
import PaySheet, { type PayMethod } from "./pay-sheet";
import { rememberAccountReturn } from "@/lib/research/account-return";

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
 * The PRO introduction card (docs/design/pro-card-pack): JPY/USD and monthly/yearly switch on the card, price, a PayPal button
 * that goes straight to PayPal (no confirmation sheet), then the feature list (children). Gold is used on this card only.
 * First choice: monthly (owner decision, Nov 13: the lower price shows first); USD when the reader browses in English (the site's only overseas signal), otherwise JPY.
 */
export default function ProOfferCard({ ja, onSubscribe, onCardSubscribe, href, cardCheck = false, cardAvailable, signInHref, busy = false, disabled = false, notice, children }: {
  ja: boolean; onSubscribe?: (currency: OfferCurrency, period: OfferPeriod, consentAt: string) => void; href?: string; busy?: boolean; disabled?: boolean; notice?: ReactNode; children: ReactNode;
  /** Card payment (ROBOT PAYMENT, yen only). When given, the button reads 「申し込む」 and opens お支払い方法 (owner pack checkout-1203). */
  onCardSubscribe?: (period: OfferPeriod, consentAt: string) => void;
  /** The linking card (PRO page): ask the server whether this reader may pay by card; if so, the same 「申し込む」 and sheet. */
  cardCheck?: boolean;
  /** Card payment decided on the server before the page is sent (owner pack pro-page-flash-1204), so the first paint already has the right button. */
  cardAvailable?: boolean;
  /** Signed-out readers on the PRO page (owner pack pro-page-flash-1204): the same 「申し込む」 and gold row; pressing it (ticked) signs in
   * first, then comes back to this page, where the ticked consent and the chosen month/year and currency are kept. */
  signInHref?: string;
}) {
  // Card not available (everyone but testers and the owner until launch, and signed-out readers): the card is exactly as before.
  // null: not known yet (only a linking card the server did not decide for); the button and consent row keep their place empty until then.
  const [linkCard, setLinkCard] = useState<boolean | null>(cardCheck && href && cardAvailable === undefined ? null : false);
  useEffect(() => {
    if (!cardCheck || !href || cardAvailable !== undefined) return;
    let active = true;
    fetch("/api/research/billing/live/card-available", { cache: "no-store", credentials: "same-origin", redirect: "error" })
      .then(r => r.ok ? r.json() : null).then(v => { if (active) setLinkCard(v?.card === true); }).catch(() => { if (active) setLinkCard(false); });
    return () => { active = false; };
  }, [cardCheck, href, cardAvailable]);
  const cardPending = linkCard === null;
  const cardMode = Boolean(signInHref) || Boolean(onCardSubscribe && onSubscribe) || (Boolean(href) && (linkCard === true || (cardCheck && cardAvailable === true)));
  const [sheet, setSheet] = useState<string | null>(null);
  const t = (a: string, b: string) => ja ? a : b;
  const [pickedCurrency, setCurrency] = useState<OfferCurrency | null>(null);
  const [pickedPeriod, setPeriod] = useState<OfferPeriod | null>(null);
  const consent = useConsent();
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
  const period: OfferPeriod = pickedPeriod ?? "month";
  const pick = (c: OfferCurrency | null, p: OfferPeriod | null) => { const nextC = c ?? pickedCurrency ?? currency, nextP = p ?? pickedPeriod ?? period; setCurrency(nextC); setPeriod(nextP); remember({ currency: nextC, period: nextP }); };
  const price = offerPrice(currency, period, ja);
  const tab = (active: boolean, label: string, onClick: () => void) => <button type="button" className={styles.tab} aria-pressed={active} onClick={onClick}>{label}</button>;
  const label = busy ? t("PayPalへ移動しています…", "Opening PayPal…") : t("PayPalで申し込む", "Subscribe with PayPal");
  // The sheet's choice (the period and currency picked above stay as they are). Card is charged in yen.
  function choose(method: PayMethod) {
    const at = sheet; setSheet(null);
    if (!at) return;
    if (onSubscribe) { if (method === "card" && onCardSubscribe) onCardSubscribe(period, at); else onSubscribe(currency, period, at); return; }
    if (!href) return;
    remember({ currency, period });
    try { sessionStorage.setItem(CARRIED_CONSENT_KEY, at); } catch { /* the link still carries it */ }
    window.location.assign(`${withConsent(href, at)}&pay=${method}`);
  }
  function signIn(to: string, at: string) {
    remember({ currency, period });
    try { sessionStorage.setItem(CARRIED_CONSENT_KEY, at); rememberAccountReturn(sessionStorage, window.location.pathname); } catch { /* the link still carries it */ }
    window.location.assign(withConsent(to, at));
  }
  const cardShape = (pending: boolean) => <><ConsentCheck en={!ja} consent={consent} gold />
    <button type="button" className={styles.paypal} disabled={pending || busy || disabled} data-subscribe="" onClick={() => { const at = consent.require(); if (at) { if (signInHref) signIn(signInHref, at); else setSheet(at); } }}>
      {t("申し込む", "Subscribe")}</button>{!pending && <ConsentError en={!ja} consent={consent} />}</>;
  return <article className={`${styles.proCard} ${priceFont.variable}`} data-choice={choiceRead ? "read" : undefined}>
    <div className={styles.head}>
      <svg width="26" height="22" viewBox="0 0 26 22" fill="none" stroke="#d9b25f" strokeWidth="1.7" strokeLinejoin="round" strokeLinecap="round" aria-hidden="true"><path d="M3 18 L2 6 L8.5 11 L13 3 L17.5 11 L24 6 L23 18 Z" /><path d="M3.5 20.5 H22.5" /></svg>
      <span>TECH PHASE PRO</span>
    </div>
    <div className={styles.tabs}>
      <div className={styles.tabGroup}>{tab(currency === "JPY", t("日本円", "JPY"), () => pick("JPY", null))}{tab(currency === "USD", t("ドル", "USD"), () => pick("USD", null))}</div>
      <div className={styles.tabGroup}>
        {tab(period === "month", t("月額", "Monthly"), () => pick(null, "month"))}
        <span className={styles.yearTab}><span className={styles.bubble} aria-hidden="true">{t("17%OFF", "17% OFF")}<i /></span>{tab(period === "year", t("年額", "Yearly"), () => pick(null, "year"))}</span>
      </div>
    </div>
    <p className={styles.priceRow} aria-live="polite">
      <span className={styles.priceN}>{price.amount}</span><span className={styles.priceU}>{price.unit}</span>
      {price.twelveMonths && <span className={styles.priceOldBox}><del className={styles.priceOld}>{price.twelveMonths}</del></span>}
    </p>
    {cardPending
      // Not known yet: the same place, kept empty (never the PayPal-only button for a moment).
      ? <div style={{ visibility: "hidden" }} aria-hidden="true" inert data-card-pending="">{cardShape(true)}</div>
      : cardMode
      // Card allowed (owner pack checkout-1203): the same card, 「申し込む」, then お支払い方法 (カード / PayPal). No tick: no sheet.
      // While the purchase screen is still checking (disabled), the same shape, greyed, so it never turns into the PayPal-only button.
      ? <>{cardShape(false)}
        {sheet && !disabled && <PaySheet ja={ja} onChoose={choose} onClose={() => setSheet(null)}
          cardYen={{ amount: `¥${AMOUNT.JPY[period].toLocaleString("en-US")} / ${period}`, usd: `$${AMOUNT.USD[period]}` }} />}</>
      : onSubscribe
      // The account page's button goes straight to PayPal, so it is the final one: the lawyer's wording. No renewal line above the
      // tick (owner, Dec 2): renewal and cancelling are in the terms the member agrees to.
      // The consent line sits right above it (lawyer review, Nov 24): without the tick, nothing starts and the red line shows under it.
      ? <><ConsentCheck en={!ja} consent={consent} />
        <AgreeButton en={!ja} className={styles.paypal} disabled={busy || disabled} busy={busy} busyLabel={label} onClick={() => { const at = consent.require(); if (at) onSubscribe(currency, period, at); }} /><ConsentError en={!ja} consent={consent} /></>
      // A card that only links on to the purchase screen has the same tick right above its button (lawyer: every purchase
      // button; owner, Nov 25). Unticked, the link does not move; ticked, the time goes with it to the account page.
      : href && !disabled ? <><ConsentCheck en={!ja} consent={consent} />
        <Link className={styles.paypal} href={consent.agreedAt ? withConsent(href, consent.agreedAt) : href} prefetch={false} onClick={event => {
          const at = consent.require();
          if (!at) { event.preventDefault(); return; }
          try { sessionStorage.setItem(CARRIED_CONSENT_KEY, at); } catch { /* the link still carries it */ }
        }}>{label}</Link><ConsentError en={!ja} consent={consent} /></>
      : <button type="button" className={styles.paypal} disabled>{label}</button>}
    {notice}
    <p className={styles.includes}>{t("無料プランのすべての機能に加えて", "Everything in Free, plus")}</p>
    {children}
  </article>;
}
