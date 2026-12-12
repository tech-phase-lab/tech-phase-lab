"use client";

import { useEffect, useState } from "react";
import Link from "next/link";
import ResearchToolShell from "../research-tool-shell";
import { useResearchLanguage } from "../use-research-language";
import MarketBoard from "../price/market-board";
import styles from "./market.module.css";

import type { MacroQuote } from "@/lib/research/macro";
import { dayLabel } from "@/lib/research/display-time";
import type { MarketSnapshotView } from "../price/market-board";
import type { MarketChoice } from "@/lib/research/market-board-choice";
import type { Bar } from "@/lib/research/market-quote";

/** `initial`: the values the server drew into the page (page.tsx); then nothing is asked here. */
const TREASURY_PAGE = "https://home.treasury.gov/resource-center/data-chart-center/interest-rates/TextView?type=daily_treasury_yield_curve";
/** The sources behind the values shown (audit, Nov 30: yields from the Treasury's daily curve, WTI from the market quote; FRED only as a fallback). */
function macroSources(quotes: MacroQuote[] | null, ja: boolean): string {
  const used = new Set((quotes ?? []).map(quote => quote.source ?? "fred"));
  const names = [
    used.has("treasury") && (ja ? "米財務省（利回り）" : "U.S. Treasury (yields)"),
    used.has("board") && (ja ? "Twelve Data（原油）" : "Twelve Data (crude oil)"),
    (used.has("fred") || !used.size) && (ja ? "FRED（FRB・EIA）" : "FRED (Federal Reserve / EIA)"),
  ].filter(Boolean);
  return names.join(ja ? "・" : ", ");
}

function MacroCards({ ja, initial }: { ja: boolean; initial: MacroQuote[] | null }) {
  const [quotes, setQuotes] = useState<MacroQuote[] | null>(initial);
  useEffect(() => {
    if (initial) return;
    const controller = new AbortController();
    fetch("/api/research/macro", { signal: controller.signal }).then(response => {
      if (!response.ok) throw new Error("Unavailable");
      return response.json();
    }).then(data => setQuotes(data.items)).catch(() => { if (!controller.signal.aborted) setQuotes([]); });
    return () => controller.abort();
  }, [initial]);
  const series = [
    { id: "DCOILWTICO", name: ja ? "WTI原油" : "WTI Crude", unit: ja ? "現物 · ドル／バレル" : "Spot · USD/barrel" },
    { id: "DGS10", name: ja ? "米国10年債" : "U.S. 10-Year", unit: ja ? "利回り" : "Yield" },
    { id: "DGS30", name: ja ? "米国30年債" : "U.S. 30-Year", unit: ja ? "利回り" : "Yield" },
  ];
  return <section className={styles.macro} aria-label={ja ? "原油・米国債利回り" : "Oil and Treasury yields"}>
    <div className={styles.macroHeading}><h2>{ja ? "原油・米国債" : "Oil & Treasuries"}</h2><span>{ja ? "日次データ" : "Daily data"}</span></div>
    <div className={styles.macroGrid}>{series.map(item => {
      const quote = quotes?.find(quote => quote.id === item.id);
      const value = quote?.value;
      const oil = item.id === "DCOILWTICO";
      const change = value !== undefined && quote?.previous !== undefined ? value - quote.previous : null;
      return <article className={styles.macroCard} key={item.id}>
        {/* External audit F23 (Dec 12): WTI from the market board (Twelve Data) is not FRED's DCOILWTICO series, so it gets no FRED link. */}
        {quote?.source === "board" ? <span className={styles.macroName}>{item.name}</span> : <a href={quote?.source === "treasury" ? TREASURY_PAGE : `https://fred.stlouisfed.org/series/${item.id}`} target="_blank" rel="noopener noreferrer">{item.name}</a>}
        <p className={styles.macroUnit}>{item.unit}</p>
        <p className={styles.macroValue}>{value === undefined ? "—" : `${oil ? "$" : ""}${value.toFixed(2)}${oil ? "" : "%"}`}</p>
        <p className={styles.macroChange}>{change === null ? (quotes === null ? (ja ? "読込中…" : "Loading…") : (ja ? "取得できませんでした" : "Data unavailable")) : `${ja ? "前回比" : "Change"} ${change > 0 ? "+" : ""}${oil ? change.toFixed(2) + " USD" : (change * 100).toFixed(0) + " bp"}`}</p>
        {quote?.date && <time dateTime={quote.date}>{dayLabel(quote.date, ja ? "ja" : "en")}</time>}
      </article>;
    })}</div>
    <p className={styles.note}>{ja ? <>出典：{macroSources(quotes, true)}<br />掲載日付時点の値です。</> : `Source: ${macroSources(quotes, false)}. Values as of the dates shown.`}</p>
    <a className={styles.treasury} href={TREASURY_PAGE} target="_blank" rel="noopener noreferrer">{ja ? "米国債利回り · 米財務省の公式データ" : "Treasury yields · Official U.S. Treasury data"}</a>
  </section>;
}

/** マーケット. `initialSnapshot` / `initialMacro`: the shared copies the server drew into the first HTML (page.tsx), so the cards, the first
 * chart and 原油・米国債 are on screen before the page's script has loaded (speed, Nov 26); the screen then refreshes them as before. */
export default function MarketScreen({ initialSnapshot = null, initialMacro = null, initialNow = null, initialChoice = null, initialChart = null }: { initialSnapshot?: MarketSnapshotView | null; initialMacro?: MacroQuote[] | null; initialNow?: number | null; initialChoice?: MarketChoice | null; initialChart?: { bars: Bar[]; before: Bar[] } | null }) {
  const [lang, setLang] = useResearchLanguage();
  const ja = lang === "ja";
  // シェアボード (owner pack share-board-1201): a mint-outlined button right of the title, with the share icon. Nothing else on the page changes.
  const share = <Link className={styles.shareBoard} href="/research/share-board"><svg viewBox="0 0 24 24" aria-hidden="true"><path d="M12 3v12M8 7l4-4 4 4M5 12v7a1 1 0 0 0 1 1h12a1 1 0 0 0 1-1v-7" /></svg>{ja ? "シェアボード" : "Share Board"}</Link>;
  return <ResearchToolShell lang={lang} setLang={setLang} title={ja ? "マーケット" : "Markets"} description="" eyebrow="MARKET" headingAction={share} freshness>
    <MarketBoard initialSnapshot={initialSnapshot} initialNow={initialNow} initialChoice={initialChoice} initialChart={initialChart} />
    <MacroCards ja={ja} initial={initialMacro} />
  </ResearchToolShell>;
}
