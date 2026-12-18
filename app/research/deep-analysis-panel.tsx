"use client";
import { useEffect, useState } from "react";
import type { Language } from "@/lib/research/data";
import type { DeepAnalysis } from "@/lib/research/deep-analysis";
import type { DeepAnalysisDraft } from "@/lib/research/deep-analysis-draft";
import { formatDisplay, zoneLabel } from "@/lib/research/display-time";
import MarketReactionView from "./market-reaction-view";
import styles from "./deep-analysis-panel.module.css";
import { useIdentitySignedIn } from "./identity-provider";
import ProOverlay from "./pro-overlay";
import { useOwnerAccount } from "./member-display-provider";

type State = { status: "loading" } | { status: "locked" } | { status: "unavailable" } | { status: "ready"; items: DeepAnalysis[] };

/** PRO deep analysis of earnings (by ticker) or U.S. indicators. */
/** `embedded`: the analyses only, inside the stock page's 決算の深掘り section (owner, Dec 14: one deep-dive section at the bottom of the
 * page, below the news monitor). The section's own heading and results stand in for this panel's heading and 「何が変わったか」. */
/** `ownerDraft` (the MU page, owner, Dec 18): the owner accounts also see the draft written with the prepared remarks, below the published analysis. */
export default function DeepAnalysisPanel({ lang, ticker, kind, embedded = false, ownerDraft = false }: { lang: Language; ticker?: string; kind: "earnings" | "indicator"; embedded?: boolean; ownerDraft?: boolean }) {
  const signedIn = useIdentitySignedIn();
  const [fetched, setState] = useState<State>({ status: "loading" });
  // Signed out: nothing, without asking the server (which would only answer 401).
  const state: State = signedIn === true ? fetched : signedIn === false ? { status: "locked" } : { status: "loading" };
  const ja = lang === "ja";
  useEffect(() => {
    if (signedIn !== true) return;
    const controller = new AbortController();
    // Only this panel's analyses (a company's own, or the indicators): the whole list could leave this company out (audit, Nov 30).
    const query = new URLSearchParams({ kind, limit: "3", ...(ticker ? { subject: ticker } : {}) });
    fetch(`/api/research/deep-analysis?${query}`, { cache: "no-store", signal: controller.signal })
      .then(async response => {
        if (response.status === 401 || response.status === 403) return setState({ status: "locked" });
        if (!response.ok) return setState({ status: "unavailable" });
        const { items } = await response.json() as { items: DeepAnalysis[] };
        setState({ status: "ready", items });
      })
      .catch(error => { if (!controller.signal.aborted) { void error; setState({ status: "unavailable" }); } });
    return () => controller.abort();
  }, [signedIn, kind, ticker]);
  const title = kind === "earnings" ? (ja ? "決算の深掘り分析" : "Earnings deep dive") : (ja ? "経済指標の深掘り分析" : "Indicator deep dive");
  // Not PRO, under the calendar's economic results (owner, Dec 13): the RIZEL'S DESK cover over the panel's own heading and an empty shape.
  // The analyses themselves never reach this browser: the route answers 401/403 without them (app/api/research/deep-analysis/route.ts).
  if (state.status === "locked" && kind === "indicator") return <section className={`${styles.panel} ${styles.lockedPanel}`} aria-label={title} data-pro-lock="">
    <span className={styles.badge}>PRO</span><h3>{title}</h3>
    <div className={styles.lockedShape} aria-hidden="true"><i /><i /><i /><i /></div>
    <ProOverlay lang={lang} />
  </section>;
  // Elsewhere (a company page's earnings dive), not PRO: nothing at all (FREE members already have the PRO trial; owner decision, Nov 2026).
  if (state.status !== "ready") return null;
  const items = state.items.filter(item => item.kind === kind && (!ticker || item.subject === ticker)).slice(0, 3);
  if (!items.length) return null;
  const format = (value: string) => formatDisplay(value, lang, { month: "short", day: "numeric", hour: "2-digit", minute: "2-digit" });
  if (embedded) return <><div className={styles.embedded} data-deep-analysis="">{items.map(item => <DeepAnalysisArticle key={item.id} item={{ ...item, summary: null }} lang={lang} format={format} />)}</div>
    {ownerDraft && ticker && <OwnerDraft lang={lang} ticker={ticker} format={format} />}</>;
  return <section className={styles.panel} aria-label={title}><span className={styles.badge}>PRO</span><h3>{title}</h3>
    {items.map(item => <DeepAnalysisArticle key={item.id} item={item} lang={lang} format={format} />)}
  </section>;
}

const DRAFT_LABEL = { ja: "下書き（説明原稿あり）", en: "Draft (with prepared remarks)" } as const;

/** Owner accounts only (owner, Dec 18: 「考察を作り直したバージョンもみてみたい どっちも見ないと分からないから」): the same release analysed
 * again with the prepared remarks, below the published analysis, in the same panel style. Members never ask for it, and the route answers
 * 404 to anyone but the owner accounts (app/api/research/deep-analysis-draft/route.ts). */
function OwnerDraft({ lang, ticker, format }: { lang: Language; ticker: string; format: (value: string) => string }) {
  const owner = useOwnerAccount();
  const [items, setItems] = useState<DeepAnalysisDraft[]>([]);
  useEffect(() => {
    if (!owner) return;
    const controller = new AbortController();
    fetch(`/api/research/deep-analysis-draft?${new URLSearchParams({ subject: ticker })}`, { cache: "no-store", signal: controller.signal })
      .then(async response => setItems(response.ok ? ((await response.json()) as { items?: DeepAnalysisDraft[] }).items ?? [] : []))
      .catch(() => { if (!controller.signal.aborted) setItems([]); });
    return () => controller.abort();
  }, [owner, ticker]);
  if (!owner || !items.length) return null;
  return <div className={styles.embedded} data-deep-analysis-draft="">
    <span className={styles.badge}>{DRAFT_LABEL[lang]}</span>
    {items.map(item => <DeepAnalysisArticle key={item.id} item={{ ...item, summary: null }} lang={lang} format={format} />)}
  </div>;
}

/** The monitor's fixed headline (used when a model's headline fails its checks) says 決算 also for an indicator (owner, Dec 14: U.S. CPI). */
export function shownHeadline(item: Pick<DeepAnalysis, "kind" | "headline">) {
  return item.kind === "indicator" && item.headline.ja === "この決算の要点" ? { ja: "この指標の要点", en: item.headline.en } : item.headline;
}

const CASE_LABEL = { base: { ja: "基本線", en: "Base" }, upside: { ja: "上振れ", en: "Upside" }, reassessment: { ja: "見直し", en: "Reassessment" } } as const;

/** One analysis as a short research note: the question, what changed, sections, conditional readings, next checks, then the
 * next-day market reaction once that session has closed. An analysis stored before Nov 18 has only sections without headings and one next check. */
export function DeepAnalysisArticle({ item, lang, format }: { item: DeepAnalysis; lang: Language; format: (value: string) => string }) {
  const ja = lang === "ja";
  const sections = item.sections?.length ? item.sections : item.points.map(point => ({ ...point, heading: null }));
  const next = item.next?.length ? item.next : item.watch ? [item.watch] : [];
  const structured = sections.some(section => section.heading);
  return <article className={styles.item}>
      <p className={styles.kicker}>{item.subject}{ja ? (item.kind === "earnings" ? " · この決算の問い" : " · この発表の問い") : " · The question"}</p>
      <strong className={styles.question}>{shownHeadline(item)[lang]}</strong>
      {item.summary && <p className={styles.summary}><span>{ja ? "何が変わったか" : "What changed"}</span>{item.summary[lang]}</p>}
      {structured
        ? sections.map((section, index) => <section key={index} className={styles.section}>
          <h4>{section.heading ? section.heading[lang] : (ja ? `論点 ${index + 1}` : `Point ${index + 1}`)}</h4><p>{section[lang]}</p></section>)
        : <ul>{sections.map((section, index) => <li key={index}>{section[lang]}</li>)}</ul>}
      {!!item.scenarios?.length && <div className={styles.block}><h4>{ja ? "読み方の分岐" : "How to read what comes next"}</h4>
        <p className={styles.blockNote}>{ja ? "次の開示で確かめる条件です。予想ではありません。" : "Conditions to test against the next disclosures, not forecasts."}</p>
        {item.scenarios.map(scenario => <p key={scenario.case} className={styles.scenario}><b>{CASE_LABEL[scenario.case][lang]}</b>{scenario[lang]}</p>)}</div>}
      {/* わからないこと is not shown (owner, Dec 14). */}
      {!!next.length && (structured || next.length > 1
        ? <div className={styles.block}><h4>{ja ? "次に見ること" : "What to check next"}</h4><ol>{next.map((check, index) => <li key={index}>{check[lang]}</li>)}</ol></div>
        : <p className={styles.watch}>{ja ? "次に見るべき点：" : "What to watch: "}{next[0][lang]}</p>)}
      {item.reaction && <MarketReactionView reaction={item.reaction} ticker={item.subject} lang={lang} />}
      <p className={styles.meta}>{ja ? "分析" : "Analyzed"} {format(item.publishedAt)} {zoneLabel(lang)} · <a href={item.sourceUrl} target="_blank" rel="noreferrer">{ja ? "元の発表" : "Source"}</a></p>
    </article>;
}
