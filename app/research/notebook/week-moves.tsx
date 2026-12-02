"use client";
import { useEffect, useMemo, useState, type CSSProperties } from "react";
import Link from "next/link";
import type { Language } from "@/lib/research/data";
import { sampleStockReturns } from "@/lib/research/theme-ranking";
import { tileDirection, tilePercent, weekSummary, type WeekMover } from "@/lib/research/watchlist-week";
import { useOwnerAccount, useResearchOwner } from "../member-display-provider";
import { notebookWeek } from "./notebook-data";
import styles from "./week-moves.module.css";

type Data = { asOf: string | null; from?: string | null; up: number; down: number; flat: number; covered: number; missing: number; ranked?: WeekMover[] };
type State = "loading" | "ready" | "not-connected" | "sign-in" | "error";

/** 銘柄手帳, this week's price moves for every stock in the chosen list, as a row of tiles: they do not depend on any news existing.
 * Every signed-in member, FREE or PRO, sees each stock's move (owner, Dec 2: the notebook is FREE); signed out, the line asks to sign in.
 * A price problem is told here, in this strip only. */
export default function WeekMoves({ tickers, lang }: { tickers: string[]; lang: Language }) {
  const t = (a: string, b: string) => lang === "ja" ? a : b;
  const ownerAccount = useOwnerAccount();
  const ownerRole = useResearchOwner();
  const owner = ownerAccount || ownerRole;
  const key = tickers.join(",");
  const [state, setState] = useState<State>("loading");
  const [data, setData] = useState<Data | null>(null);
  const [sample, setSample] = useState(false);
  const [attempt, setAttempt] = useState(0);

  useEffect(() => {
    if (!key) return;
    let active = true;
    // The same read the page waits for before it opens (notebook-data.ts); the reload button asks again.
    void notebookWeek(key, attempt > 0).then(({ ok, body }) => {
      if (!active) return;
      if (ok && body) { setData(body as unknown as Data); setState("ready"); }
      else setState(body?.error === "not-connected" ? "not-connected" : body?.error === "sign-in" ? "sign-in" : "error");
    });
    return () => { active = false; };
  }, [key, attempt]);

  const shown = useMemo<Data | null>(() => {
    if (!sample) return data;
    const summary = weekSummary(sampleStockReturns(tickers), tickers);
    return { asOf: "SAMPLE", ...summary };
  }, [sample, data, tickers]);

  const rows = shown?.ranked;
  const reach = Math.max(1, ...(rows ?? []).map(item => Math.abs(item.change)));
  const retry = () => { setState("loading"); setAttempt(value => value + 1); };

  const counts = (extra?: string) => shown && <ul className={extra ? `${styles.counts} ${extra}` : styles.counts}>
    <li><span>{t("上昇", "Up")}</span><strong data-dir="up">{shown.up}</strong></li>
    <li><span>{t("下落", "Down")}</span><strong data-dir="down">{shown.down}</strong></li>
    <li><span>{t("変わらず", "Flat")}</span><strong>{shown.flat}</strong></li>
  </ul>;

  if (!key) return null;
  return <section className={styles.week} aria-label={t("今週の値動き", "This week's moves")}>
    <h2 className={styles.deskTitle} aria-hidden="true">{t("今週の値動き", "This week's moves")}</h2>
    {state === "loading" && !sample ? <p role="status" className={styles.note}>{t("株価を集計中…", "Loading weekly price changes…")}</p>
      : state === "sign-in" && !sample ? <p className={styles.note}>{t("ログインすると、今週の値動きが見られます。", "Sign in to see this week's moves.")}</p>
      : state === "error" && !sample ? <p role="alert" className={styles.note}>{t("株価を取得できませんでした", "Prices could not be loaded")}<button type="button" onClick={retry}>{t("再読み込み", "Reload")}</button></p>
      : state === "not-connected" && !sample ? <p className={styles.note}>{t("株価データの接続準備中です。", "Price data is being connected.")}
        {owner && <button type="button" onClick={() => setSample(true)}>{t("見本で確認(運営者のみ)", "Sample (owner only)")}</button>}</p>
      : shown && <>
        {sample && <p role="status" className={styles.sample}><b>SAMPLE</b>{t("見た目の確認用の見本です。実際の株価ではありません。", "A preview with sample numbers, not real prices.")}</p>}
        {/* Computers (owner pack pc-3pages-1129, section 3): the three counts and, under them, each stock's move; the phone keeps the tiles. */}
        {rows && <>{counts(styles.deskOnly)}<ul className={styles.moveList}>{[...rows].sort((a, b) => b.change - a.change).map(item => <li key={item.ticker} data-dir={tileDirection(item.change)}>
          <Link href={`/research/stocks?q=${encodeURIComponent(item.ticker)}`}><b>{item.ticker}</b><strong>{tilePercent(item.change)}</strong></Link>
        </li>)}</ul></>}
        {rows ? <ul className={`${styles.tiles} ${styles.phoneOnly}`}>{[...rows].sort((a, b) => b.change - a.change).map(item => <li key={item.ticker} data-dir={tileDirection(item.change)} style={{ "--reach": `${Math.max(8, Math.abs(item.change) / reach * 100)}%` } as CSSProperties}>
          <Link href={`/research/stocks?q=${encodeURIComponent(item.ticker)}`}><b>{item.ticker}</b><strong>{tilePercent(item.change)}</strong><i aria-hidden="true"><u /></i></Link>
        </li>)}</ul>
        : counts()}
        {shown.missing > 0 && <p className={styles.fine}>{t(`株価が取れなかった銘柄が${shown.missing}件あります。`, `${shown.missing} stock(s) had no price data.`)}</p>}
      </>}
  </section>;
}
