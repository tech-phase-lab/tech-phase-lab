"use client";
import { useCallback, useEffect, useRef, useState, useSyncExternalStore, type ReactNode } from "react";
import Link from "next/link";
import ResearchToolShell from "../../research-tool-shell";
import { useResearchLanguage } from "../../use-research-language";
import { useIdentityRefresh } from "../../identity-provider";
import { billingRequest, billingReturn, billingSummary, cardReturnFromUrl, clearPendingCardCheckout, pendingCardCheckout, proBankUrl, proThanksUrl, resoluteBankUrl, resoluteCardReturnUrl, returnTarget, verifyBillingReturn } from "@/lib/membership/billing-client";
import { rememberOffer } from "../../pro-offer-card";
import { getJson, readContract, rpFormUrl, type Contract } from "../account-data";
import CardStopGuide from "../cancel/card-stop";
import CardChangeSheet from "./card-change-sheet";
import { LIST_PRICE, billingState, dayLabel, historyDate, methodLabel, money, paymentPlan, paymentStatus, paypalAutopayUrl, sampleContract,
  type BillingMode, type Currency, type Period, type PreviewKind } from "./billing-data";
import a from "../account.module.css";
import styles from "./styles.module.css";

export type BillingPreview = { kind: PreviewKind; period: Period; currency: Currency };
type View = { state: "loading" } | { state: "error" } | { state: "ok"; contract: Contract };

/** The PRO features named on the no-contract card (owner pack, Nov 29): two columns, six names. */
const FEATURES: [string, string][] = [["RIZEL'S DESK", "RIZEL'S DESK"], ["トレジャーハント", "Treasure Hunt"], ["クジラの足あと", "Whale Tracks"],
  ["テーマランキング", "Theme Ranking"], ["リアルタイム監視", "Live monitoring"], ["銘柄比較", "Stock Comparison"]];
/** The crown on a gold rounded square: the same crown as the account page's PRO MEMBER badge. */
const crown = <span className={styles.crown} aria-hidden="true"><svg width="22" height="22" viewBox="0 0 24 24" fill="none" stroke="#2a1f05" strokeWidth="1.8" strokeLinejoin="round"><path d="M3.5 8l4.5 4 4-7 4 7 4.5-4-1.8 10H5.3z" /></svg></span>;

/**
 * 「お支払いと履歴」 (見本1-2, owner pack Dec 2; it replaces the Nov 29 「PROの契約」 page): payment method, history and, while the plan renews,
 * 「PROを解約する」. The plan itself is on the account page's PRO card. A member with no contract still sees the Nov 29 no-contract view.
 * Nothing is bought here: a new subscription starts from the PRO card on the account page. A member who comes back from PayPal
 * (?billing=…) is still checked automatically, and an interrupted checkout is resumed from that card with the same currency and period.
 */
const noSubscription = () => () => {};
export default function BillingScreen({ mode = "sandbox", preview = null }: { mode?: BillingMode; preview?: BillingPreview | null } = {}) {
  const [lang, setLang] = useResearchLanguage(), ja = lang === "ja";
  const t = (jp: string, en: string) => ja ? jp : en;
  const refreshIdentity = useIdentityRefresh();
  const [view, setView] = useState<View>(() => preview ? { state: "ok", contract: sampleContract(preview.kind, preview.period, preview.currency) } : { state: "loading" });
  const [notice, setNotice] = useState("");
  const [resume, setResume] = useState<{ currency: Currency; period: Period } | null>(null);
  const automaticCheck = useRef<string | null>(null);
  const [changeSheet, setChangeSheet] = useState(false);
  const closeChangeSheet = useCallback(() => setChangeSheet(false), []);

  // Live: the account contract (the same read the account page uses). Sandbox: the same projection from the Sandbox service.
  const fetchContract = useCallback(async (signal?: AbortSignal) => readContract(mode === "live"
    ? await getJson("/api/research/account/contract", signal) : await billingRequest("account", undefined, signal, mode)), [mode]);
  const load = useCallback((signal?: AbortSignal) => fetchContract(signal).then(
    contract => { if (!signal?.aborted) setView({ state: "ok", contract }); },
    () => { if (!signal?.aborted) setView({ state: "error" }); }), [fetchContract]);
  const reload = useCallback(() => { setView({ state: "loading" }); void load(); }, [load]);

  // Back from ROBOT PAYMENT's card form or PayPal (this page is the shared return link). A RESOLUTE order goes straight on to
  // RESOLUTE's own screen and a PRO sign-up to PRO's complete page (owner pack pro-thanks-1205); both wait there. Read only.
  const handingOff = useSyncExternalStore(noSubscription, () => !preview && mode === "live" &&
    (Boolean(cardReturnFromUrl(window.location.search) ?? pendingCardCheckout()) || Boolean(billingReturn(window.location.search).id)), () => false);
  useEffect(() => {
    if (preview || mode !== "live") return;
    const returned = cardReturnFromUrl(window.location.search), pending = returnTarget(returned, pendingCardCheckout()), paypal = billingReturn(window.location.search);
    // ROBOT PAYMENT appends its result (payment and auto-charge numbers) to this URL. It is never trusted (only the kickback
    // counts); take it out of the address bar and history.
    if (new URLSearchParams(window.location.search).has("cod")) window.history.replaceState(window.history.state, "", window.location.pathname);
    const language = ja ? "ja" : "en";
    if (pending) {
      clearPendingCardCheckout();
      // A RESOLUTE bank transfer (バンクチェック) goes on to お振込のご案内, which waits there for ROBOT PAYMENT's 受付 notice.
      if (pending.kind === "resolute-bank") { window.location.replace(resoluteBankUrl(pending.id)); return; }
      // A Tech Phase PRO yearly bank transfer (owner, Dec 11): its own お振込のご案内.
      if (pending.kind === "pro-bank") { window.location.replace(proBankUrl(pending.id)); return; }
      window.location.replace(pending.kind === "resolute" ? resoluteCardReturnUrl(language, pending.id, returned?.gid) : proThanksUrl(language, { card: pending.id, gid: returned?.gid }));
      return;
    }
    if (paypal.id) window.location.replace(proThanksUrl(language, { paypal: paypal.id, cancel: paypal.cancelled }));
  // eslint-disable-next-line react-hooks/exhaustive-deps -- once per arrival; the language only picks the hand-off page's language
  }, [mode, preview]);

  useEffect(() => {
    if (preview || handingOff) return; // the display check never calls the billing service; a return is handed off above
    const controller = new AbortController(), signal = controller.signal;
    const returned = billingReturn(window.location.search);
    const contract = load(signal);
    (async () => {
      if (returned.id && returned.cancelled) setNotice("returned-cancelled");
      // The checkout state: an interrupted checkout (resumed from the PRO card) and the automatic check after PayPal.
      try { await refreshIdentity(); } catch { /* the reads below use the session cookie */ }
      const current = billingSummary(await billingRequest("status", undefined, signal, mode), mode);
      if (signal.aborted) return;
      const sub = current.subscription;
      if (sub && ["creating", "approval_pending"].includes(sub.state)) setResume({ currency: sub.currency, period: sub.period === "year" ? "year" : "month" });
      if (!returned.id || returned.cancelled || returned.id !== sub?.id) return;
      if (current.plan === "pro" || current.reviewRequired) { setNotice(current.reviewRequired ? "review" : "verified"); return; }
      if (automaticCheck.current === returned.id) return;
      automaticCheck.current = returned.id;
      setNotice("checking-payment");
      const result = await verifyBillingReturn(returned, current, signal);
      if (signal.aborted) return;
      setNotice(result ? result.notice : "pending");
      if (result?.summary.subscription && !["creating", "approval_pending"].includes(result.summary.subscription.state)) setResume(null);
      await contract; await load(signal); // show what the check found
    })().catch(() => { if (!signal.aborted && returned.id && !returned.cancelled) setNotice("pending"); });
    return () => controller.abort();
  }, [refreshIdentity, load, mode, preview, handingOff]);

  // The same line as CARD_FAILED in billing-client (owner pack 2026-12-03); PayPal stays selectable on the account page.
  const cardFailed = t("このカードは使えませんでした。PayPalでもお支払いできます。", "This card could not be used. You can also pay with PayPal.");
  const notices: Record<string, string> = {
    "card-failed": cardFailed,
    "returned-cancelled": t("PayPalでのお手続きを中断しました。お支払いは行われていません。", "You left PayPal before finishing. Nothing was charged."),
    "checking-payment": t("お支払いを確認しています。", "Checking your payment."),
    verified: t("お支払いを確認しました。", "Your payment is confirmed."),
    pending: t("お支払いはまだ確認できていません。しばらくしてから、もう一度開いてください。", "Your payment is not confirmed yet. Open this page again in a little while."),
    review: t("このお支払いは運営側での確認が必要です。", "This payment needs a manual review."),
  };

  const contract = view.state === "ok" ? view.contract : null;
  const state = contract ? billingState(contract) : null;
  const perUnit = (period: Period | null) => period === "year" ? t("/ 年", "/ year") : period === "month" ? t("/ 月", "/ month") : "";
  const head = (tag?: ReactNode) => <div className={styles.head}>{crown}<p className={styles.name}>Tech Phase <b>PRO</b></p>{tag}</div>;

  // 見本1-2 (owner pack, Dec 2): 「履歴」 rows read date, plan and amount; 「支払い済み」 is not shown, a refund or reversal still is.
  const history = contract && <>
    <h2 className={styles.label}>{t("履歴", "History")}</h2>
    {contract.payments === null ? <p className={styles.empty} role="status">{t("支払いの履歴を確認できませんでした。", "Could not load your payment history.")}</p>
      : contract.payments.length === 0 ? <p className={styles.empty}>{t("まだ支払いはありません", "No payments yet")}</p>
      : <ul className={styles.history}>{contract.payments.map((p, i) => <li key={`${p.paidAt}-${i}`}>
          <time dateTime={p.paidAt}>{historyDate(p.paidAt, ja)}</time><b>{paymentPlan(p, ja)}</b>
          <span className={p.status === "paid" ? styles.amount : styles.adverse}>{money(p.amount, p.currency)}{p.status !== "paid" && ` ${paymentStatus(p, ja)}`}</span></li>)}</ul>}
  </>;
  const card = contract?.paymentMethod?.provider === "card" ? contract.card ?? null : null;
  const method = () => contract && <>
    <h2 className={styles.label}>{t("お支払い方法", "Payment method")}</h2>
    {contract.paymentMethod?.provider === "bank"
      // PRO yearly paid by bank transfer (owner, Dec 11): one year, no automatic renewal; nothing to change.
      ? <><div className={styles.method}><span className={styles.pp} aria-hidden="true">BANK</span><span className={styles.methodText}>{methodLabel(contract.paymentMethod, ja)}</span></div>
        <p className={styles.empty} data-bank-term="">{t("有効期限", "Valid until")} {contract.accessExpiresAt ? dayLabel(contract.accessExpiresAt, ja) : "—"}・{t("自動更新なし", "No automatic renewal")}</p></>
      : contract.paymentMethod?.provider === "card"
      // Card (ROBOT PAYMENT): 「変更」 opens ROBOT PAYMENT's card-change form, which asks for these two numbers. English readers get the
      // form's English version, lang=en (owner, Dec 5; checked on the real form: "Information Change Form", button "Next").
      ? <><div className={styles.method}><span className={styles.pp} aria-hidden="true">CARD</span><span className={styles.methodText}>{methodLabel(contract.paymentMethod, ja)}</span>
          {/* 「変更 ›」 opens the カードの変更 sheet with the two numbers and copy buttons (owner pack pro-thanks-1205); no numbers box here. */}
          {card?.changeUrl && (card.paymentNumber && card.autoChargeNumber
            ? <button type="button" className={styles.change} data-card-change="" onClick={() => setChangeSheet(true)}>{t("変更", "Change")} ›</button>
            : <a href={rpFormUrl(card.changeUrl, card.paymentNumber, ja)} target="_blank" rel="noopener noreferrer">{t("変更", "Change")} ›</a>)}</div>
        {changeSheet && card?.changeUrl && card.paymentNumber && card.autoChargeNumber && <CardChangeSheet ja={ja} paymentNumber={card.paymentNumber} autoChargeNumber={card.autoChargeNumber}
          changeUrl={card.changeUrl} onClose={closeChangeSheet} />}
        {card?.notice === "retrying" && <p className={styles.problem} role="alert">{t("カードでのお支払いができませんでした。カード情報を変更してください。数日後にもう一度請求します。", "Your card payment didn't go through. Please update your card details. We'll try again in a few days.")}</p>}
        {card?.notice === "stopped-after-failure" && <p className={styles.problem} role="alert">{cardFailed}</p>}</>
      : <div className={styles.method}><span className={styles.pp} aria-hidden="true">PP</span><span className={styles.methodText}>{methodLabel(contract.paymentMethod, ja)}</span>
      <a href={paypalAutopayUrl(mode)} target="_blank" rel="noopener noreferrer" onClick={preview ? e => e.preventDefault() : undefined}>{t("変更", "Change")} ›</a></div>}
  </>;

  let body: ReactNode;
  if (handingOff || view.state === "loading") body = <div className={a.skel} style={{ marginTop: 20, height: 420 }} aria-busy="true" aria-label={t("契約を確認しています", "Checking your plan")} />;
  else if (view.state === "error" || state?.kind === "unknown") body = <section className={`${a.cd} ${styles.card}`}>
    {head()}
    <p className={styles.problem} role="alert">{t("契約の状態を確認できませんでした。時間をおいて、もう一度お試しください。", "Could not check your plan. Please try again shortly.")}</p>
    {!preview && <button type="button" className={`${a.btn} ${a.gbtO} ${a.btnS}`} style={{ marginTop: 14 }} onClick={reload}>{t("もう一度確認する", "Check again")}</button>}
  </section>;
  else if (state?.kind === "active") body = <>
    {/* 「解約する」 was pressed but ROBOT PAYMENT has not stopped the auto-charge yet: the stop form again, every visit (owner, Dec 4). */}
    {card?.cancelRequested && card.stopUrl && card.paymentNumber && card.autoChargeNumber && <CardStopGuide ja={ja} card={card} heading="h2" until={contract?.accessExpiresAt ? dayLabel(contract.accessExpiresAt, ja) : null} />}
    {method()}
    {history}
    {/* 「年額に切り替える（2か月分お得）」 is left out: the billing service cannot change the plan of a running subscription yet. */}
    <Link className={styles.cancel} href="/research/account/cancel" prefetch={false} onClick={preview ? e => e.preventDefault() : undefined}>{t("PROを解約する", "Cancel PRO")}</Link>
  </>;
  // Renewal stopped: the same page without the cancel link; 「PROを続ける」 is on the account page's PRO card (見本1-4).
  else if (state?.kind === "stopped") body = <>
    {method()}
    {history}
  </>;
  else if (state?.kind === "none") {
    const currency: Currency = state.currency ?? (ja ? "JPY" : "USD");
    body = <>
      <section className={`${a.cd} ${a.cdGold} ${styles.card}`}>
        {head()}
        <p className={styles.price}><b>{money(LIST_PRICE[currency].month, currency)}</b><span>{perUnit("month")}</span>
          <span className={styles.or}>{t("または", "or")} {money(LIST_PRICE[currency].year, currency)} {perUnit("year")}</span></p>
        <ul className={styles.features}>{FEATURES.map(([jp, en]) => <li key={en}>{ja ? jp : en}</li>)}</ul>
      </section>
      <Link className={`${a.btn} ${a.gbt} ${styles.cta}`} href="/research/pro" prefetch={false}
        onClick={e => { if (preview) { e.preventDefault(); return; } if (resume) rememberOffer(resume.currency, resume.period); }}>{t("PROの内容を見る", "See what PRO includes")}</Link>
      {history}
    </>;
  }

  return <ResearchToolShell showTools={false} showHeading={false} lang={lang} setLang={setLang} title={t("お支払いと履歴", "Billing & history")} description="">
    <div className={`${a.page} ${styles.wrap}`}>
      <div className={`${a.kick} ${a.kickGold}`}>BILLING</div>
      <h1 className={a.h1}>{t("お支払いと履歴", "Billing & history")}</h1>
      {mode === "sandbox" && !preview && <p className={a.previewBar}>{t("PayPal Sandboxのテスト環境です。実際の請求や本番のPRO会員状態への変更はありません。", "PayPal Sandbox test environment. No real charge and no change to production PRO membership.")}</p>}
      {preview && <p className={a.previewBar} role="status">{t("表示の確認中です。金額や日付は表示例です。ここでの操作は、実際の契約や支払いには反映されません。", "Previewing the view. Amounts and dates are samples. Nothing here changes a real plan or payment.")}</p>}
      {notice && !handingOff && <p className={styles.notice} role="status">{notices[notice]}</p>}
      {body}
    </div>
  </ResearchToolShell>;
}
