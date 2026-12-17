"use client";

import { useEffect, useState, type ReactNode } from "react";
import type { ResultBrief, ResultFact } from "@/lib/research/market-results";
import type { EpsConsensus } from "@/lib/research/x-post-copy";
import { parseAmount } from "@/lib/research/x-post-copy";
import { cardCopy, cardLoading, earningsCard, monthlyCard, periodText, type CardRow, type Dot, type EarningsCard } from "@/lib/research/earnings-card";
import { percentText, reactionDay, reactionLines, type ReactionQuote } from "@/lib/research/earnings-reaction";
import { formatDisplay } from "@/lib/research/display-time";
import calendarStyles from "./event-calendar.module.css";
import { prose } from "../../keep-tail";

/** The EPS consensus (Twelve Data) for this report, matched to the EPS basis it was reported on: the adjusted EPS first, then GAAP. */
function useConsensus(ticker: string, at: string, facts: ResultFact[]): { consensus: EpsConsensus | null; key: string | null } {
  const candidates = ["adjusted-eps", "eps"].map(key => ({ key, value: (() => { const f = facts.find(fact => fact.key === key); return f ? parseAmount(f.value) : null; })() }))
    .filter((c): c is { key: string; value: number } => c.value !== null);
  const signature = candidates.map(c => `${c.key}:${c.value}`).join("|");
  const [found, setFound] = useState<{ consensus: EpsConsensus | null; key: string | null; for: string }>({ consensus: null, key: null, for: "" });
  useEffect(() => {
    if (!signature) return;
    const controller = new AbortController();
    (async () => {
      const parts = signature.split("|");
      for (const part of parts) {
        const [key, value] = part.split(":");
        const other = parts.find(p => p !== part)?.split(":")[1];
        const query = new URLSearchParams({ ticker, at, eps: value, ...(other ? { other } : {}) });
        const body = await fetch(`/api/research/earnings-consensus?${query}`, { signal: controller.signal }).then(r => r.ok ? r.json() : null).catch(() => null);
        if (body?.consensus) { setFound({ consensus: body.consensus, key, for: signature }); return; }
      }
    })();
    return () => controller.abort();
  }, [ticker, at, signature]);
  return found.for === signature ? found : { consensus: null, key: null };
}

/** The quotes behind 「アフター」 / 「時間外」 (owner, Dec 15: the move appeared after the rest of the card). Every card of the list mounts in
 * the same commit; each used to send its own request, so the move came last and, for a visitor who is not signed in, a list of
 * cards could meet the per-address limit. The cards' tickers are now asked for together in one request (up to 100, the route's
 * limit), and an answer is kept for this page, so a card opened, or drawn again (language, period), shows the move at once. */
const QUOTE_TTL_MS = 60_000;
const quoteCache = new Map<string, { at: number; quote: ReactionQuote | null }>();
const quoteWaiters = new Map<string, ((quote: ReactionQuote | null) => void)[]>();
let quoteBatch: Set<string> | null = null;
function cachedQuote(ticker: string): ReactionQuote | null | undefined {
  const hit = quoteCache.get(ticker);
  return hit && Date.now() - hit.at < QUOTE_TTL_MS ? hit.quote : undefined;
}
function requestQuote(ticker: string, done: (quote: ReactionQuote | null) => void) {
  const waiting = quoteWaiters.get(ticker);
  if (waiting) { waiting.push(done); return; }
  quoteWaiters.set(ticker, [done]);
  if (!quoteBatch) {
    const batch = quoteBatch = new Set<string>();
    queueMicrotask(() => {
      quoteBatch = null;
      const tickers = [...batch];
      for (let i = 0; i < tickers.length; i += 100) {
        const part = tickers.slice(i, i + 100);
        fetch(`/api/research/market/quotes?tickers=${part.map(encodeURIComponent).join(",")}`, { cache: "no-store" })
          .then(r => r.ok ? r.json() : null).catch(() => null).then(body => {
            for (const t of part) {
              const quote = (body?.quotes?.[t] ?? null) as ReactionQuote | null;
              if (body) quoteCache.set(t, { at: Date.now(), quote });
              const listeners = quoteWaiters.get(t) ?? [];
              quoteWaiters.delete(t);
              for (const listener of listeners) listener(quote);
            }
          });
      }
    });
  }
  quoteBatch.add(ticker);
}

/** The move after the release, large at the top right (見本_決算カード.png): the extended session first (時間外 / プレマーケット), then the
 * regular session's (翌日 / 当日 / its date). 「取得中」 until a move stamped after the release exists. */
function ReleaseMove({ ticker, releasedAt, lang }: { ticker: string; releasedAt: string; lang: "ja" | "en" }) {
  const ja = lang === "ja";
  const [found, setFound] = useState<{ ticker: string; quote: ReactionQuote | null } | null>(null);
  const quote = found?.ticker === ticker ? found.quote : cachedQuote(ticker) ?? null;
  useEffect(() => {
    if (cachedQuote(ticker) !== undefined) return;
    let live = true;
    requestQuote(ticker, answer => { if (live) setFound({ ticker, quote: answer }); });
    return () => { live = false; };
  }, [ticker]);
  const lines = reactionLines(quote, releasedAt);
  const regular = lines.find(line => line.label === "通常取引"), extended = lines.find(line => line !== regular);
  const shown = extended ?? regular;
  const name = !shown ? (ja ? "時間外" : "After hours") : shown === extended ? (ja ? extended.label : extended.labelEn)
    : (() => { const day = reactionDay(shown.at, releasedAt); return day === "next" ? (ja ? "翌日" : "Next day") : day === "same" ? (ja ? "当日" : "Same day") : new Intl.DateTimeFormat("en-US", { timeZone: "America/New_York", month: "numeric", day: "numeric" }).format(new Date(shown.at)); })();
  return <p className={calendarStyles.cardMove}>
    <small>{name}</small>
    {shown ? <b data-tone={shown.percent < 0 ? "down" : "up"}>{percentText(shown.percent).replace("-", "−")}</b> : <b>{ja ? "取得中" : "Pending"}</b>}
  </p>;
}

/** Company names for the card's header (the watched companies; others show the ticker alone). */
const NAMES: Record<string, string> = { MU: "マイクロン", SKHY: "SKハイニックス", SNDK: "サンディスク", NBIS: "ネビウス", NVDA: "エヌビディア", AMD: "AMD",
  AVGO: "ブロードコム", ARM: "アーム", TSM: "TSMC", ASML: "ASML", MRVL: "マーベル", ANET: "アリスタ", CRDO: "クレド", CRWV: "コアウィーブ",
  VRT: "バーティブ", GEV: "GEベルノバ", DELL: "デル", PLTR: "パランティア", MSFT: "マイクロソフト", AMZN: "アマゾン", GOOGL: "アルファベット", ORCL: "オラクル" };

const DotMark = ({ dot }: { dot: Dot | null }) => dot ? <i className={calendarStyles.dot} data-dot={dot} aria-hidden="true" /> : null;
const Name = ({ row, lang }: { row: CardRow; lang: "ja" | "en" }) => <th scope="row">{row.label[lang]}{row.basis && <small>{row.basis[lang]}</small>}</th>;
// a loss shows only the year-ago figure (one line, as a percentage); its words (赤字縮小（前年−0.87ドル）) are the cell's title
const Yoy = ({ row, lang }: { row: CardRow; lang: "ja" | "en" }) => <td className={calendarStyles.cardYoy} data-tone={row.yoyTone ?? undefined} title={row.yoyWords?.[lang]}>{row.yoy?.[lang] ?? ""}</td>;

function Copy({ text, ready, lang }: { text: string; ready: boolean; lang: "ja" | "en" }) {
  const [state, setState] = useState<"idle" | "copied" | "failed">("idle");
  const ja = lang === "ja";
  const copy = async () => { try { await navigator.clipboard.writeText(text); setState("copied"); } catch { setState("failed"); } setTimeout(() => setState("idle"), 2500); };
  // 売上と調整後EPSがそろうまで押せない (earnings-card-1202 §5)
  return <button type="button" className={calendarStyles.cardCopy} disabled={!ready} onClick={copy} title={ready ? undefined : (ja ? "売上と調整後EPSがそろうとコピーできます" : "Copy once revenue and adjusted EPS are available.")}>
    {state === "copied" ? (ja ? "コピーしました" : "Copied") : state === "failed" ? (ja ? "コピーできませんでした" : "Copy failed") : (ja ? "X用にコピー" : "Copy for X")}
  </button>;
}

/**
 * The opened earnings card (owner, Dec 2, earnings-card-1202, 見本_決算カード.png): verdict chips, 今期の実績 (adjusted first; 予想 only
 * when an expectation exists), 事業別の売上, 次の四半期の見通し, その他の数字 (closed), the legend of the dots, 決算資料のポイント, then the
 * source and 「X用にコピー」. The figures are the release's own (lib/research/earnings-card.ts); no source of an expectation is named.
 */
export default function EarningsResultTable({ ticker, releasedAt, facts, brief = null, lang, canCopy = false, source }: {
  ticker: string; releasedAt: string; facts: ResultFact[]; brief?: ResultBrief | null; lang: "ja" | "en";
  /** The copy for X: the owner accounts only, as before (#980). */
  canCopy?: boolean;
  /** The release's own link (出典). */
  source?: ReactNode;
}) {
  const ja = lang === "ja";
  const { consensus, key } = useConsensus(ticker, releasedAt, facts);
  const monthly = brief?.researchId.startsWith("ir-monthly-") ? monthlyCard(brief.period, facts) : null;
  const card: EarningsCard = earningsCard(facts, brief?.points ?? [], consensus, key);
  const [now] = useState(() => Date.now());
  // TSMC's monthly revenue report: its own small card (this month, from last month, the year to date), no results checks
  if (monthly) return <div className={calendarStyles.card}>
    <div className={calendarStyles.cardHead}><div><b>{ticker}</b><small>{ja ? `${NAMES[ticker] ?? ticker} ${monthly.period.ja}の月次売上` : `${ticker} monthly revenue ${monthly.period.en}`}</small></div></div>
    <table className={calendarStyles.cardTable}>
      <thead><tr><th scope="col">{ja ? "項目" : "Item"}</th><th scope="col">{ja ? "実績" : "Actual"}</th><th scope="col">{ja ? "前年比" : "YoY"}</th></tr></thead>
      <tbody>{monthly.rows.map(r => [<tr key={r.key}><Name row={r} lang={lang} /><td className={calendarStyles.cardActual}><DotMark dot={r.dot} />{r.actual[lang]}</td><Yoy row={r} lang={lang} /></tr>,
        r.note ? <tr key={`${r.key}-note`} className={calendarStyles.cardNote}><td colSpan={3}>{prose(r.note[lang])}</td></tr> : null])}</tbody>
    </table>
    <div className={calendarStyles.cardFoot}>{source && <p className={calendarStyles.sourceLine}>{ja ? "出典：" : "Source: "}{source}</p>}</div>
  </div>;
  if (!card.results.length && !card.outlook.length) return null;
  const period = periodText(brief?.period ?? "");
  const at = formatDisplay(releasedAt, lang, { month: "numeric", day: "numeric", hour: "2-digit", minute: "2-digit", hourCycle: "h23" });
  const withConsensus = card.mode === "consensus";
  const head = <div className={calendarStyles.cardHead}>
    <div><b>{ticker}</b><small>{[ja ? NAMES[ticker] : null, period[lang]].filter(Boolean).join(" ")}・{at}</small></div>
    <ReleaseMove ticker={ticker} releasedAt={releasedAt} lang={lang} />
  </div>;
  const foot = <div className={calendarStyles.cardFoot}>
    {source && <p className={calendarStyles.sourceLine}>{ja ? "出典：" : "Source: "}{source}</p>}
    {canCopy && <Copy text={cardCopy(ticker, period, card)} ready={card.copyReady} lang={lang} />}
  </div>;
  // §7-4: three or more required figures missing in the first 30 minutes: wait for the rest instead of a thin table
  if (cardLoading(card, brief?.publishedAt ?? releasedAt, now)) return <div className={calendarStyles.card}>{head}
    <p role="status" className={calendarStyles.cardLoading}>{ja ? "決算資料を読み込んでいます" : "Loading the earnings release"}</p>{foot}</div>;
  const legend = card.legend[lang].split("|");
  return <div className={calendarStyles.card}>
    {head}
    {!!card.chips.length && <ul className={calendarStyles.chips}>{card.chips.map(c => <li key={c.label.ja}><DotMark dot={c.dot} />{c.label[lang]}</li>)}</ul>}
    <h3 className={calendarStyles.cardSection}>{ja ? "今期の実績" : "This quarter"}</h3>
    <table className={calendarStyles.cardTable}>
      <thead><tr><th scope="col">{ja ? "項目" : "Item"}</th><th scope="col">{ja ? "実績" : "Actual"}</th>{withConsensus && <th scope="col">{ja ? "予想" : "Est."}</th>}<th scope="col">{ja ? "前年比" : "YoY"}</th></tr></thead>
      <tbody>{card.results.map(r => <tr key={r.key} data-absent={r.absent || undefined}><Name row={r} lang={lang} /><td className={calendarStyles.cardActual}><DotMark dot={r.dot} />{r.actual[lang]}</td>
        {withConsensus && <td className={calendarStyles.cardEst}>{r.absent ? "" : r.consensus?.[lang] ?? "—"}</td>}<Yoy row={r} lang={lang} /></tr>)}
        {/* audit-fixes-1208 B14: a loss row's 前年比 / YoY cell holds the prior-year figure (lib/research/earnings-card.ts yoyOf), not a change; said once under the rows. */}
        {card.results.some(r => r.yoyWords) && <tr className={calendarStyles.cardNote}><td colSpan={withConsensus ? 4 : 3}>{ja ? "赤字がある行の前年比は、前年の値です。" : "Where there is a loss, YoY shows the prior-year figure."}</td></tr>}</tbody>
    </table>
    {!!card.segments.length && <>
      <h3 className={calendarStyles.cardSection}>{ja ? "事業別の売上" : "Revenue by segment"}</h3>
      <table className={calendarStyles.cardTable}>
        <thead><tr><th scope="col">{ja ? "事業" : "Segment"}</th><th scope="col">{ja ? "売上" : "Revenue"}</th><th scope="col">{ja ? "構成比" : "Share"}</th><th scope="col">{ja ? "前年比" : "YoY"}</th></tr></thead>
        <tbody>{card.segments.map(r => [<tr key={r.key}><Name row={r} lang={lang} /><td className={calendarStyles.cardActual}><DotMark dot={r.dot} />{r.actual[lang]}</td>
          <td className={calendarStyles.cardEst}>{r.share ?? ""}</td><Yoy row={r} lang={lang} /></tr>,
          r.note ? <tr key={`${r.key}-note`} className={calendarStyles.cardNote}><td colSpan={4}>{prose(r.note[lang])}</td></tr> : null])}</tbody>
      </table>
    </>}
    {!!card.outlook.length && <>
      <h3 className={calendarStyles.cardSection}>{ja ? "次の四半期の見通し" : "Outlook"}</h3>
      <table className={calendarStyles.cardTable}>
        <thead><tr><th scope="col">{ja ? "項目" : "Item"}</th><th scope="col">{ja ? "会社見通し" : "Guidance"}</th>{withConsensus && <th scope="col">{ja ? "予想" : "Est."}</th>}</tr></thead>
        <tbody>{card.outlook.map(r => <tr key={r.key} data-absent={r.absent || undefined}><Name row={r} lang={lang} /><td className={calendarStyles.cardActual}><DotMark dot={r.dot} />{r.actual[lang]}</td>
          {withConsensus && <td className={calendarStyles.cardEst}>{r.consensus?.[lang] ?? "—"}</td>}</tr>)}</tbody>
      </table>
    </>}
    {!!card.others.length && <details className={calendarStyles.others}>
      <summary>{ja ? "その他の数字（GAAPの数字・現金など）" : "Other figures (GAAP, cash)"}</summary>
      <table className={calendarStyles.cardTable}>
        <tbody>{card.others.map(r => [<tr key={r.key}><Name row={r} lang={lang} /><td className={calendarStyles.cardActual}><DotMark dot={r.dot} />{r.actual[lang]}</td><Yoy row={r} lang={lang} /></tr>,
          r.note ? <tr key={`${r.key}-note`} className={calendarStyles.cardNote}><td colSpan={3}>{prose(r.note[lang])}</td></tr> : null])}</tbody>
      </table>
    </details>}
    <p className={calendarStyles.legend}><span><DotMark dot="up" />{legend[0]}</span><span><DotMark dot="even" />{legend[1]}</span><span><DotMark dot="down" />{legend[2]}</span></p>
    {!!card.points.length && <div className={calendarStyles.points}><h3>{ja ? "決算資料のポイント" : "From the release"}</h3><p>{card.points.map(p => p[lang]).join(ja ? "" : " ")}</p></div>}
    {foot}
  </div>;
}
