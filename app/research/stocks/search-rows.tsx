"use client";
import { useEffect, useRef, useState } from "react";
import { useStockFavorites } from "../use-stock-favorites";
import { factsUrl, prewarm, useQuotes, shortName, type CardQuote } from "../price/use-market";
import StockLogo from "../watchlist/stock-logo";
import AreaChart from "../watchlist/area-chart";
import { useWatchlistSectors } from "../watchlist/use-watchlist-sectors";
import { useQuoteClock } from "../watchlist/use-quote-clock";
import { watchlistSessionChart } from "@/lib/research/watchlist-chart";
import { marketPhase } from "@/lib/research/us-market-session";
import { searchCardQuote, searchExtendedLine, searchQuoteTickers, searchResultName, searchResultTag, tagNeedsProfile } from "@/lib/research/search-result-card";
import type { SectorLabel } from "@/lib/research/watchlist-sector";
import { showWatchToast } from "../price/star-button";
import styles from "./search-redesign.module.css";

import type { StockDirectoryEntry } from "@/lib/research/stock-directory";
type Entry = StockDirectoryEntry;
const keyOf = (entry: Entry) => `${entry.ticker}:${entry.cik}:${entry.exchange}`;
const number = (value: number) => value.toLocaleString("en-US", { minimumFractionDigits: 2, maximumFractionDigits: 2 });
const percent = (value: number) => `${value > 0 ? "+" : value < 0 ? "−" : ""}${Math.abs(value).toFixed(2)}%`;
const toneOf = (value: number | null | undefined) => value == null || value === 0 ? "flat" : value > 0 ? "up" : "down";
/** Speed-1209 (owner: no feedback between tapping a result and the stock opening): the touched card is marked pressed at once, from the
 * finger itself (no render), and keeps the mark while the stock is drawn. A scroll that cancels the touch, or a release that is not a tap,
 * takes it away. The stock is drawn on the frame after the mark is painted, so the mark is always seen. */
const PRESSED_MS = 1_200;
/** The results on a phone's first screen (390 x 844: about six cards) and a little more. */
const FIRST_SCREEN = 8;
function press(row: Element | null) {
  if (!(row instanceof HTMLElement)) return;
  row.dataset.pressed = "";
  const timer = window.setTimeout(() => { delete row.dataset.pressed; }, PRESSED_MS);
  const release = () => { window.clearTimeout(timer); delete row.dataset.pressed; };
  row.addEventListener("pointercancel", release, { once: true });
}
/** The phone card's figures start with the tap itself (never on a touch, which may only scroll: their reads cost the provider more), so the
 * card can show price and figures together. The PC board reads its own. */
function warmFigures(ticker: string) {
  try { if (!window.matchMedia("(min-width:1024px)").matches) prewarm(factsUrl(ticker)); } catch { /* the card reads them itself */ }
}
function afterPaint(run: () => void) {
  if (typeof requestAnimationFrame !== "function") { run(); return; }
  requestAnimationFrame(() => { setTimeout(run, 0); });
}

/** The search results (owner, Nov 25; design sheet 01_銘柄検索_検索結果): one card per stock, every card the same height however many there are.
 * Logo; the ticker large with the company name and the watchlist's tag under it (the tag moves to its own line when it does not fit, never cut
 * with an ellipsis); the watchlist's intraday sparkline without its high / low figures; the price and the day's signed change (no ▲▼, owner
 * market-board-1207), and while pre-market / after-hours trading is under way 「アフター +0.46%」 (none without extended data), all right-aligned in tabular figures; the star.
 * Prices, sparklines and SEC tags are read only for cards that have been on screen, in one batched quotes request (the Twelve Data lease path). */
/** `onPrefetch`: a finger or the mouse button is down on a result, so its page can start reading before the click (owner, Dec 8: slow to open). */
/** `onSelect` gets the row's own quote too (speed, Dec 10), so the chosen stock's card shows that price the moment it opens. */
export default function SearchRows({ results, lang, onSelect, onPrefetch, sectors = {} }: { results: Entry[]; lang: "ja" | "en"; onSelect: (entry: Entry, quote?: CardQuote) => unknown; onPrefetch?: (entry: Entry) => unknown; sectors?: Record<string, SectorLabel> }) {
  const ja = lang === "ja";
  const favorites = useStockFavorites();
  const now = useQuoteClock();
  const list = useRef<HTMLUListElement>(null);
  const [seen, setSeen] = useState<ReadonlySet<string>>(() => new Set());
  const resultKey = results.map(keyOf).join("|");
  useEffect(() => {
    const root = list.current;
    if (!root) return;
    const mark = (tickers: string[]) => setSeen(previous => tickers.every(ticker => previous.has(ticker)) ? previous : new Set([...previous, ...tickers]));
    const cards = Array.from(root.querySelectorAll<HTMLElement>("[data-ticker]"));
    // Without an observer (old browsers), the first screenful.
    if (typeof IntersectionObserver === "undefined") { mark(cards.slice(0, 8).map(card => card.dataset.ticker ?? "")); return; }
    const observer = new IntersectionObserver(entries => {
      const shown = entries.filter(entry => entry.isIntersecting).map(entry => (entry.target as HTMLElement).dataset.ticker ?? "").filter(Boolean);
      if (shown.length) mark(shown);
    }, { rootMargin: "160px 0px" });
    for (const card of cards) observer.observe(card);
    return () => observer.disconnect();
  }, [resultKey]);
  // The first screenful asks for its prices with the results themselves (speed, owner Dec 14), not after the observer has reported them.
  const tickers = searchQuoteTickers(results, new Set([...seen, ...results.slice(0, FIRST_SCREEN).map(entry => entry.ticker)]));
  // Every 60 seconds (the server keeps a quote about a minute); `keep`: cards already drawn keep their numbers while newly shown ones are added.
  const { data } = useQuotes(tickers, true, false, true);
  const fetchedSectors = useWatchlistSectors(tickers.filter(ticker => tagNeedsProfile(ticker, sectors[ticker])), 4);
  const regularNow = now !== null && marketPhase(new Date(now)) === "regular";
  return <ul className={styles.list} ref={list}>{results.map(entry => {
    const quote = searchCardQuote(data?.[entry.ticker], entry.ticker);
    const tone = toneOf(quote?.percentChange);
    const extended = searchExtendedLine(quote, now);
    // The chart is the watchlist row's own (lib/research/watchlist-chart.ts watchlistSessionChart, owner Dec 14: 「合ってるのか？」): the regular
    // session's 5-minute closes of the day the shown price and change belong to, the previous close as the dotted line, ending on the latest
    // price while it trades and on the close outside it. It was drawn from the pre-market / after-hours quote instead: a line of a few
    // extended-hours points against the regular close, beside the regular day's change.
    const chart = quote ? watchlistSessionChart(quote, regularNow) : null;
    const values = chart?.values;
    const tag = searchResultTag(entry.ticker, sectors[entry.ticker], fetchedSectors[entry.ticker])?.[lang];
    const name = searchResultName(entry.ticker, shortName((quote ? data?.[entry.ticker]?.name : undefined) ?? entry.name, entry.ticker), lang);
    const registered = favorites.lists.some(item => item.tickers.includes(entry.ticker));
    return <li className={styles.row} key={keyOf(entry)} data-ticker={entry.ticker}>
      <button type="button" className={styles.main} onPointerDown={event => { press(event.currentTarget.closest("li")); onPrefetch?.(entry); }}
        onClick={event => { const row = event.currentTarget.closest("li"); if (row instanceof HTMLElement && !("pressed" in row.dataset)) press(row); warmFigures(entry.ticker); afterPaint(() => onSelect(entry, data?.[entry.ticker])); }} aria-label={`${entry.name} ${entry.ticker}`}>
        <StockLogo ticker={entry.ticker} className={styles.tile} />
        <span className={styles.names}>
          <b>{entry.ticker}</b>
          <span className={styles.nameLine} data-long={name.length > 18 || undefined}><span className={styles.name}>{name}</span>{tag && <span className={styles.tag}>{tag}</span>}</span>
        </span>
        <span className={styles.spark}>{chart && values ? <AreaChart className={styles.sparkChart} values={values} reference={chart.reference} levels={false} label={ja ? `${entry.ticker}の当日の値動き` : `${entry.ticker} intraday trend`} /> : null}</span>
        <span className={styles.quote}>
          <b>{quote ? number(quote.price) : "—"}</b>
          <span className={styles[tone]}>{quote?.percentChange == null ? "" : percent(quote.percentChange)}</span>
          {extended && <span className={styles.extended}><small className={styles.extTag}>{extended.session === "pre" ? (ja ? "プレ" : "Pre") : (ja ? "アフター" : "After")}</small><span className={styles[toneOf(extended.percentChange)]}>{percent(extended.percentChange)}</span></span>}
        </span>
      </button>
      <button type="button" className={styles.star} aria-pressed={registered} disabled={!favorites.editable} aria-label={registered ? (ja ? `${entry.ticker}をウォッチリストから外す` : `Remove ${entry.ticker} from watchlist`) : (ja ? `${entry.ticker}をウォッチリストに追加` : `Add ${entry.ticker} to watchlist`)}
        onClick={() => {
          if (registered) { for (const item of favorites.lists) if (item.tickers.includes(entry.ticker)) favorites.setMembership(item.id, entry.ticker, false); showWatchToast(ja ? "ウォッチリストから外しました" : "Removed from watchlist"); }
          else if (favorites.toggle(entry.ticker, entry.name)) showWatchToast(ja ? "ウォッチリストに追加しました" : "Added to watchlist");
        }}>
        <svg width="22" height="22" viewBox="0 0 24 24" fill={registered ? "currentColor" : "none"} stroke="currentColor" strokeWidth="1.7" strokeLinejoin="round" aria-hidden="true"><path d="m12 3 2.7 5.6 6.1.9-4.4 4.3 1 6.1L12 17l-5.4 2.9 1-6.1-4.4-4.3 6.1-.9Z" /></svg>
      </button>
    </li>;
  })}</ul>;
}
