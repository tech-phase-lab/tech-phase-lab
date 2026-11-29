"use client";
import { useCallback, useEffect, useRef, useState, type ReactNode } from "react";
import Link from "next/link";
import ResearchToolShell from "../../research-tool-shell";
import { useResearchLanguage } from "../../use-research-language";
import { useIdentityRefresh } from "../../identity-provider";
import { billingRequest, billingReturn, billingSummary, verifyBillingReturn } from "@/lib/membership/billing-client";
import { rememberOffer } from "../../pro-offer-card";
import { UpgradeSheet } from "../account-sheets";
import { getJson, readContract, type Contract } from "../account-data";
import { LIST_PRICE, billingState, dayLabel, historyDate, methodChangeable, methodLabel, money, paymentPlan, paymentStatus, paypalAutopayUrl, sampleContract, untilLabel,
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
 * The PRO plan page (owner pack, Nov 29): 1 active, 2 renewal stopped (PRO until the end of the paid period), 3 no contract.
 * Nothing is bought here: a new subscription starts from the PRO card on the account page. A member who comes back from PayPal
 * (?billing=…) is still checked automatically, and an interrupted checkout is resumed from that card with the same currency and period.
 */
export default function BillingScreen({ mode = "sandbox", preview = null }: { mode?: BillingMode; preview?: BillingPreview | null } = {}) {
  const [lang, setLang] = useResearchLanguage(), ja = lang === "ja";
  const t = (jp: string, en: string) => ja ? jp : en;
  const refreshIdentity = useIdentityRefresh();
  const [view, setView] = useState<View>(() => preview ? { state: "ok", contract: sampleContract(preview.kind, preview.period, preview.currency) } : { state: "loading" });
  const [notice, setNotice] = useState("");
  const [resume, setResume] = useState<{ currency: Currency; period: Period } | null>(null);
  const [salesOpen, setSalesOpen] = useState(mode === "sandbox");
  const [restart, setRestart] = useState(false);
  const automaticCheck = useRef<string | null>(null);

  // Live: the account contract (the same read the account page uses). Sandbox: the same projection from the Sandbox service.
  const fetchContract = useCallback(async (signal?: AbortSignal) => readContract(mode === "live"
    ? await getJson("/api/research/account/contract", signal) : await billingRequest("account", undefined, signal, mode)), [mode]);
  const load = useCallback((signal?: AbortSignal) => fetchContract(signal).then(
    contract => { if (!signal?.aborted) setView({ state: "ok", contract }); },
    () => { if (!signal?.aborted) setView({ state: "error" }); }), [fetchContract]);
  const reload = useCallback(() => { setView({ state: "loading" }); void load(); }, [load]);

  useEffect(() => {
    if (preview) return; // the display check never calls the billing service
    const controller = new AbortController(), signal = controller.signal;
    const returned = billingReturn(window.location.search);
    const contract = load(signal);
    billingRequest("readiness", undefined, signal, mode).then(r => { if (!signal.aborted) setSalesOpen(r.enabled === true && (mode === "sandbox" || r.salesEnabled === true)); }).catch(() => {});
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
  }, [refreshIdentity, load, mode, preview]);

  const notices: Record<string, string> = {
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
  const box = (label: string, value: string) => <div className={styles.box}><span>{label}</span><b>{value}</b></div>;

  const history = contract && <>
    <h2 className={styles.label}>{t("支払いの履歴", "Payment history")}</h2>
    {contract.payments === null ? <p className={styles.empty} role="status">{t("支払いの履歴を確認できませんでした。", "Could not load your payment history.")}</p>
      : contract.payments.length === 0 ? <p className={styles.empty}>{t("まだ支払いはありません", "No payments yet")}</p>
      : <ul className={styles.history}>{contract.payments.map((p, i) => <li key={`${p.paidAt}-${i}`}>
          <time dateTime={p.paidAt}>{historyDate(p.paidAt, ja)}</time><b>{paymentPlan(p, ja)}</b>
          <span className={p.status === "paid" ? styles.paid : styles.adverse}>{money(p.amount, p.currency)} {paymentStatus(p, ja)}</span></li>)}</ul>}
  </>;

  let body: ReactNode;
  if (view.state === "loading") body = <div className={a.skel} style={{ marginTop: 20, height: 420 }} aria-busy="true" aria-label={t("契約を確認しています", "Checking your plan")} />;
  else if (view.state === "error" || state?.kind === "unknown") body = <section className={`${a.cd} ${styles.card}`}>
    {head()}
    <p className={styles.problem} role="alert">{t("契約の状態を確認できませんでした。時間をおいて、もう一度お試しください。", "Could not check your plan. Please try again shortly.")}</p>
    {!preview && <button type="button" className={`${a.btn} ${a.gbtO} ${a.btnS}`} style={{ marginTop: 14 }} onClick={reload}>{t("もう一度確認する", "Check again")}</button>}
  </section>;
  else if (state?.kind === "active") body = <>
    <section className={`${a.cd} ${a.cdGold} ${styles.card}`}>
      {head(<span className={`${a.pt} ${a.ptOn} ${styles.tag}`}>{t("契約中", "Active")}</span>)}
      <p className={styles.price}><b>{money(state.amount, state.currency)}</b><span>{perUnit(state.period)}{t("・自動更新", " · auto-renews")}</span></p>
      <div className={styles.pair} data-pair="">{box(t("次回の請求", "Next charge"), dayLabel(state.nextBillingAt, ja))}{state.startedAt && box(t("開始日", "Started"), dayLabel(state.startedAt, ja))}</div>
    </section>
    <h2 className={styles.label}>{t("支払い方法", "Payment method")}</h2>
    <div className={styles.method}><span className={styles.pp} aria-hidden="true">{contract!.paymentMethod?.provider === "card" ? "CARD" : "PP"}</span><span className={styles.methodText}>{methodLabel(contract!.paymentMethod, ja)}</span>
      {methodChangeable(contract!.paymentMethod) && <a href={paypalAutopayUrl(mode)} target="_blank" rel="noopener noreferrer" onClick={preview ? e => e.preventDefault() : undefined}>{t("変更", "Change")}</a>}</div>
    {history}
    {/* 「年額に切り替える（2か月分お得）」 is left out: the billing service cannot change the plan of a running subscription yet. */}
    <Link className={styles.cancel} href="/research/account/cancel" prefetch={false} onClick={preview ? e => e.preventDefault() : undefined}>{t("解約する", "Cancel")}</Link>
  </>;
  else if (state?.kind === "stopped") body = <>
    <section className={`${a.cd} ${a.cdGold} ${styles.card} ${styles.dim}`}>
      {head(<span className={`${a.pt} ${styles.tag} ${styles.untilTag}`}>{untilLabel(state.accessExpiresAt, ja)}</span>)}
      <p className={styles.price}><b>{money(state.amount, state.currency)}</b><span>{perUnit(state.period)}{t("・自動更新は止まっています", " · Auto-renew is off")}</span></p>
      <div className={styles.pair} data-pair="">{box(t("PROを使える期限", "PRO until"), dayLabel(state.accessExpiresAt, ja))}{box(t("次回の請求", "Next charge"), t("なし", "None"))}</div>
      <p className={styles.oneLine} data-one-line="">{t("期限を過ぎるとFREEに戻ります。", "Your plan returns to FREE after this date.")}</p>
    </section>
    {history}
    <button type="button" className={`${a.btn} ${a.gbt} ${styles.cta}`} onClick={() => { if (!preview) setRestart(true); }}>{t("もう一度PROに申し込む", "Restart PRO")}</button>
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
      <Link className={`${a.btn} ${a.gbt} ${styles.cta}`} href="/research/account" prefetch={false}
        onClick={e => { if (preview) { e.preventDefault(); return; } if (resume) rememberOffer(resume.currency, resume.period); }}>{t("PROの内容を見る", "See what PRO includes")}</Link>
      {history}
    </>;
  }

  return <ResearchToolShell showTools={false} showHeading={false} lang={lang} setLang={setLang} title={t("PROの契約", "Your PRO plan")} description="">
    <div className={`${a.page} ${styles.wrap}`}>
      <div className={`${a.kick} ${a.kickGold}`}>PRO MEMBERSHIP</div>
      <h1 className={a.h1}>{t("PROの契約", "Your PRO plan")}</h1>
      {mode === "sandbox" && !preview && <p className={a.previewBar}>{t("PayPal Sandboxのテスト環境です。実際の請求や本番のPRO会員状態への変更はありません。", "PayPal Sandbox test environment. No real charge and no change to production PRO membership.")}</p>}
      {preview && <p className={a.previewBar} role="status">{t("表示の確認中です。金額や日付は表示例です。ここでの操作は、実際の契約や支払いには反映されません。", "Previewing the view. Amounts and dates are samples. Nothing here changes a real plan or payment.")}</p>}
      {notice && <p className={styles.notice} role="status">{notices[notice]}</p>}
      {body}
      <Link className={styles.back} href="/research/account" prefetch={false}>← {t("マイアカウントへ戻る", "Back to my account")}</Link>
      {restart && state?.kind === "stopped" && <UpgradeSheet ja={ja} mode={mode} blocked={!salesOpen} refresh={refreshIdentity} onClose={() => setRestart(false)} currency={state.currency} period={state.period ?? "month"} />}
    </div>
  </ResearchToolShell>;
}
