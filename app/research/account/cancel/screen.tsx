"use client";
import { useCallback, useEffect, useRef, useState } from "react";
import Link from "next/link";
import ResearchToolShell from "../../research-tool-shell";
import { useResearchLanguage } from "../../use-research-language";
import { billingRequest, billingSummary } from "@/lib/membership/billing-client";
import { getJson, readCard, readContract, type CardInfo, type Contract } from "../account-data";
import { dayLabel } from "../billing/billing-data";
import styles from "./styles.module.css";

type Mode = "live" | "sandbox";
type View = { state: "loading" } | { state: "error" } | { state: "ready"; contract: Contract };
const checkMark = <svg width="30" height="30" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true"><path d="M6 12.5l4 4.5 8-10" /></svg>;

/**
 * 見本1-3 / 1-4 (owner pack, Dec 2): the only confirmation. 「解約する」 here cancels; nothing is listed, nothing holds the member back,
 * no reason is asked. The day comes from the member's own contract. How resuming is charged is said on the resume sheet, not here.
 */
export default function CancelScreen({ mode }: { mode: Mode }) {
  const [lang, setLang] = useResearchLanguage(), ja = lang === "ja";
  const t = (a: string, b: string) => ja ? a : b;
  const [view, setView] = useState<View>({ state: "loading" });
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState(false);
  const [done, setDone] = useState(false);
  // Card contract without the stop API (12/16 link method): the member finishes on ROBOT PAYMENT's stop form with two numbers.
  const [stopForm, setStopForm] = useState<CardInfo | null>(null);
  const locked = useRef(false);
  const load = useCallback(async (signal?: AbortSignal) => {
    try { setView({ state: "ready", contract: readContract(await getJson("/api/research/account/contract", signal)) }); }
    catch { if (!signal?.aborted) setView({ state: "error" }); }
  }, []);
  useEffect(() => { const controller = new AbortController(); void load(controller.signal); return () => controller.abort(); }, [load]);
  async function cancel() {
    if (locked.current) return;
    locked.current = true; setBusy(true); setError(false);
    try {
      // The same two calls the account page used for "自動更新を停止する": find this member's contract, then stop its renewal.
      const signal = AbortSignal.timeout(30_000);
      const current = billingSummary(await billingRequest("status", undefined, signal, mode), mode);
      const sub = current.subscription;
      if (!sub || !["active", "suspended"].includes(sub.state)) throw new Error("not-cancellable");
      const result = await billingRequest("cancel", { id: sub.id }, signal, mode);
      if (result.status === "stop-form") { const card = readCard(result.card); if (!card?.stopUrl) throw new Error("stop-form"); setStopForm(card); return; }
      setDone(true);
      await load();
    } catch { setError(true); }
    finally { locked.current = false; setBusy(false); }
  }
  const contract = view.state === "ready" ? view.contract : null;
  const end = contract?.accessExpiresAt ?? contract?.nextBillingAt;
  const until = end ? dayLabel(end, ja) : null;
  const stopped = contract?.status === "renewal-stopped";
  const pendingStop = stopForm ?? (contract?.card?.cancelRequested && contract.status === "active" ? contract.card : null);
  const active = contract?.status === "active" && contract.verification === "verified";
  return <ResearchToolShell lang={lang} setLang={setLang} title={t("PROを解約しますか？", "Cancel PRO?")} description="" showHeading={false}>
    <div className={styles.page}>
      {pendingStop?.stopUrl ? <div className={styles.done} data-card-stop="">
        <h1 className={styles.doneTitle}>{t("最後に、カード決済の自動課金を止めてください", "One last step: stop the card's automatic billing")}</h1>
        <p className={styles.doneText}>{t("下のボタンからROBOT PAYMENT（カード決済会社）の退会フォームを開き、次の2つの番号を入れて「退会」を押してください。止めた後も、" + (until ?? "期間の終わり") + "までPROを使えます。",
          "Open ROBOT PAYMENT's (our card processor) stop form below, enter these two numbers and press the stop button. You keep PRO until " + (until ?? "the end of the paid period") + ".")}</p>
        <p className={styles.doneText} data-card-numbers="">{t("決済番号", "Payment number")}: <b>{pendingStop.paymentNumber}</b><br />{t("自動課金番号", "Auto-charge number")}: <b>{pendingStop.autoChargeNumber}</b></p>
        <a className={styles.stop} href={pendingStop.stopUrl} target="_blank" rel="noopener noreferrer">{t("退会フォームを開く", "Open the stop form")}</a>
        <Link className={styles.back} href="/research/account" prefetch={false}>{t("戻る", "Back")}</Link>
      </div> : (done || stopped) && until ? <div className={styles.done} data-cancel-done="">
        <div className={styles.doneMark}>{checkMark}</div>
        <h1 className={styles.doneTitle}>{t("解約しました", "PRO canceled")}</h1>
        <p className={styles.doneText}>{t(`${until}までPROを使えます`, `You can use PRO until ${until}`)}</p>
      </div> : <>
        <p className={styles.kick}>CANCEL</p>
        <h1 className={styles.title}>{t("PROを解約しますか？", "Cancel PRO?")}</h1>
        {view.state === "loading" && <p className={styles.status} role="status" aria-busy="true">{t("契約を確認しています…", "Checking your contract…")}</p>}
        {view.state === "error" && <p className={styles.status} role="alert">{t("契約の状態を確認できませんでした。時間をおいて、もう一度お試しください。", "Could not check your contract. Please try again shortly.")}</p>}
        {contract && !active && <p className={styles.status} role="status">{t("いま、解約できる契約はありません。", "There is no contract to cancel right now.")}</p>}
        {active && <>
          {until && <div className={styles.until} data-until="">
            <b>{t(`${until}まで使えます`, `You can use PRO until ${until}`)}</b>
            <span data-one-line="">{t("それ以降の自動更新と請求はありません。", "No more renewals or charges after that.")}</span>
          </div>}
          <p className={styles.keep}>{t("お気に入りや通知の設定は残ります。", "Your watchlist and alert settings stay.")}</p>
          <div className={styles.actions}>
            {error && <p className={styles.err} role="alert">{t("解約できませんでした。契約の状態を確認して、もう一度お試しください。", "Could not cancel. Check your contract and try again.")}</p>}
            <button type="button" className={styles.stop} disabled={busy} onClick={() => void cancel()}>{busy ? t("手続きしています…", "Processing…") : t("解約する", "Cancel PRO")}</button>
            <Link className={styles.back} href="/research/account" prefetch={false}>{t("戻る", "Back")}</Link>
          </div>
        </>}
      </>}
    </div>
  </ResearchToolShell>;
}
