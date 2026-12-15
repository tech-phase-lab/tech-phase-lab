import "server-only";
import { loadBoardWithState, loadSnapshotIntraday, loadSnapshotIntraday1m, loadSnapshotQuotes, marketDataConfigured, peekBoardSnapshot, peekLeveragedSnapshot, storedMarketCap, type BoardQuote } from "./market-data";
import { peekThemeGroup } from "./theme-prices";
import { isBudgetError, sharedReader } from "./twelve-gateway";
import { STALE_LIMIT_MS, type ReadSpec } from "./twelve-budget.ts";
import { BOARD_SNAPSHOT_QUOTES } from "./market-snapshot.ts";
import { leveragedRows, type LeveragedRow } from "./leveraged-etfs.ts";
import { toFavoriteQuote, type Bar, type MarketQuote } from "./market-quote.ts";
import { BOARD_SYMBOLS, COPPER, HEAT_TICKERS, SHARE_PER_RUN, alignedTile, aroundTheClock, extraQuoteSymbols, fiveMinuteCovers, oneMinuteChart, shareBoardDue, storedTileBars, tileBehind, type BoardTile, type HeatCell, type TileQuote } from "./share-board.ts";

/** シェアボード's data (owner pack share-board-1201). Twelve Data's plan is shared by the whole site (610 credits a minute, no upgrade), so a
 * visitor never asks the provider: everything comes from shared copies the site's minute job keeps (app/api/research/compare/warm).
 * - 株価ボード: each tile's 5-minute series (the same shared copy the stock pages' 5-minute chart uses) every 5 minutes while its market
 *   trades, and the quotes no other snapshot carries (AAPL, AMZN, META, QCOM, AMAT, LRCX, INTC, SPCX, ANT, IWM, and COMEX copper read the board's way) every 2 minutes during the regular session. The other
 *   quotes are マーケット's own: SPY, QQQ, SOXX, ドル円, BTC and gold from its board snapshot, the stocks from its レバETF snapshot.
 * - ヒートマップ: the day change from those quotes, else テーマランキング's own kept genre copy; market cap from the stored statistics. No credit.
 * - レバETF: the マーケット「レバETF」 snapshot's rows, built exactly as its list's answer is. No credit.
 * While a market is closed nothing is read again (lib/research/share-board.ts shareBoardDue). */
const SPEC: ReadSpec = { name: "md-share-board-v1", slotMs: 60_000, staleMs: STALE_LIMIT_MS * 5 };
/** `interval` "1min": a stock's or ETF's 1-minute copy taken 9:30–10:00 New York time (chart-1min-open-1215); absent: the 5-minute copy. */
type Snapshot = { at: number; charts: Record<string, { at: number; bars: Bar[]; interval?: "1min" }>; quotes: Record<string, { at: number; value: MarketQuote }>;
  /** Quotes read the マーケット board's way (one symbol on its own exchange): COMEX copper. */
  boardQuotes?: Record<string, { at: number; value: BoardQuote }>; caps?: { at: number; values: Record<string, number> } };
/** Quotes the マーケット board reader serves (asked on their own exchange; share-board-5-1201's copper). */
const BOARD_READ_QUOTES: readonly string[] = [COPPER];
const CAPS_EVERY_MS = 6 * 3600_000;

async function current(): Promise<Snapshot | null> {
  return (await sharedReader.read<Snapshot>(SPEC, "all", null).catch(() => null))?.value ?? null;
}

let run: Promise<{ spent: number; read: number; failed: number }> | null = null;
/** One minute of the background refresh: the credits asked of the provider (spent), the copies stored and those refused or failed. */
export function refreshShareBoardSnapshot(now = Date.now()): Promise<{ spent: number; read: number; failed: number }> {
  return run ??= (async () => {
    if (!marketDataConfigured()) return { spent: 0, read: 0, failed: 0 };
    const [old, lev] = await Promise.all([current(), peekLeveragedSnapshot()]);
    const charts = { ...(old?.charts ?? {}) }, quotes = { ...(old?.quotes ?? {}) }, boardQuotes = { ...(old?.boardQuotes ?? {}) };
    const extra = extraQuoteSymbols(new Set([...BOARD_SNAPSHOT_QUOTES, ...Object.keys(lev?.quotes ?? {})]));
    const taken: Record<string, number> = {};
    for (const [id, entry] of Object.entries(charts)) taken[`chart:${id}`] = entry.at;
    for (const [id, entry] of Object.entries(quotes)) taken[`quote:${id}`] = entry.at;
    for (const [id, entry] of Object.entries(boardQuotes)) taken[`quote:${id}`] = entry.at;
    // A copy that does not cover its tile's window (taken before the open, or in its first minutes) is read again after a minute.
    const behind = new Set(Object.entries(charts).filter(([id, entry]) => tileBehind(id, entry.bars, now)).map(([id]) => id));
    const due = shareBoardDue(taken, [...extra, ...BOARD_READ_QUOTES], now, SHARE_PER_RUN, behind);
    let spent = 0, read = 0, failed = 0;
    const chartJobs = due.filter(job => job.kind === "chart"), dueQuotes = due.filter(job => job.kind === "quote").map(job => job.id);
    const quoteIds = dueQuotes.filter(id => !BOARD_READ_QUOTES.includes(id)), boardIds = dueQuotes.filter(id => BOARD_READ_QUOTES.includes(id));
    await Promise.all([
      ...chartJobs.map(async job => {
        let asked = false;
        // Owner, Dec 15 (chart-1min-open-1215): a U.S. stock or ETF is read in 1-minute bars from 9:30 to 10:00 New York time, then in
        // 5-minute bars as before; the same cadence (SHARE_CHART_AGE_MS, SHARE_RETRY_MS). Symbols that trade around the clock: 5-minute bars.
        const oneMinute = oneMinuteChart(job.id, now), interval = oneMinute ? { interval: "1min" as const } : {};
        try {
          const got = await (oneMinute ? loadSnapshotIntraday1m(job.id, () => { asked = true; spent++; }) : loadSnapshotIntraday(job.id, () => { asked = true; spent++; }));
          // The last two sessions are kept: the view picks the window the price belongs to (lib/research/share-board.ts alignedTile).
          const bars = storedTileBars(job.id, got.value);
          // After 10:00 the stored 1-minute copy stays until the 5-minute copy has its bars from 9:30 (no gap, no 「チャート更新中」 at the switch).
          // It keeps its own time, so the 5-minute copy is read again after a minute.
          const stored = charts[job.id], keepOneMinute = !oneMinute && stored?.interval === "1min" && !fiveMinuteCovers(bars, stored.bars);
          if (got.fresh && bars.length && !keepOneMinute) { charts[job.id] = { at: now, bars, ...interval }; read++; return; }
          // A refused minute keeps the last copy; with none yet, the last good shared copy stands in with its own time.
          if (!charts[job.id] && bars.length) charts[job.id] = { at: got.at, bars, ...interval };
          failed++;
        } catch (error) { if (asked && isBudgetError(error)) spent--; failed++; }
      }),
      (async () => {
        if (!quoteIds.length) return;
        const got = await loadSnapshotQuotes(quoteIds, quoteIds.length, credits => { spent += credits; }).catch(() => ({} as Awaited<ReturnType<typeof loadSnapshotQuotes>>));
        for (const id of quoteIds) {
          const hit = got[id];
          if (hit?.fresh && hit.value) { quotes[id] = { at: now, value: hit.value }; read++; }
          else { if (hit?.value && !quotes[id]) quotes[id] = { at: hit.at, value: hit.value }; failed++; }
        }
      })(),
      (async () => {
        if (!boardIds.length) return;
        // One credit each when the board's shared one-minute copy is not current (counted as spent: the reader does not say).
        spent += boardIds.length;
        const got = await loadBoardWithState(boardIds).catch(() => ({ items: [] as BoardQuote[], stale: 0 }));
        for (const id of boardIds) {
          const item = got.items.find(entry => entry.id === id);
          if (item) { boardQuotes[id] = { at: now, value: item }; read++; } else failed++;
        }
      })(),
    ]);
    // Market caps: the stored statistics (no credit), a few times a day.
    let caps = old?.caps;
    if (!caps || now - caps.at >= CAPS_EVERY_MS) {
      const values = { ...(caps?.values ?? {}) };
      const tickers = [...new Set([...HEAT_TICKERS, ...BOARD_SYMBOLS.filter(id => !aroundTheClock(id))])];
      await Promise.all(tickers.map(async ticker => { const cap = await storedMarketCap(ticker).catch(() => null); if (cap) values[ticker] = cap; }));
      caps = { at: now, values };
    }
    // A symbol with no chart or no quote after its reads is named in the log (share-board-5-1201: a tile the provider cannot serve is not shown).
    const missing = BOARD_SYMBOLS.filter(id => !charts[id]?.bars.length && taken[`chart:${id}`] === undefined && chartJobs.some(job => job.id === id));
    if (missing.length) console.warn(`share board: no 5-minute bars for ${missing.join(",")}`);
    if (read || !old || caps !== old.caps) await sharedReader.save(SPEC, "all", { value: { at: Date.now(), charts, quotes, boardQuotes, caps }, at: Date.now() });
    return { spent, read, failed };
  })().finally(() => { run = null; });
}

export type ShareBoardView = { at: number | null; tiles: Record<string, BoardTile>; heat: Record<string, HeatCell>; leveraged: LeveragedRow[] };
type Quoted = TileQuote;
const fromBoard = (q: BoardQuote): Quoted => ({ price: q.price, percentChange: q.percentChange, previousClose: q.change === null ? null : q.price - q.change, asOf: q.asOf });
const fromMarket = (q: MarketQuote): Quoted => ({ price: q.price, percentChange: q.percentChange, previousClose: q.previousClose, asOf: q.asOf });

/** The page's data, assembled from the shared snapshots only. One instance builds it at most every VIEW_MS, however many visitors ask. */
const VIEW_MS = 15_000;
let view: { at: number; value: Promise<ShareBoardView | null> } | null = null;
export function loadShareBoardView(): Promise<ShareBoardView | null> {
  const now = Date.now();
  if (!view || now - view.at >= VIEW_MS) {
    const value = buildView(now).catch(() => null);
    view = { at: now, value };
    void value.then(result => { if (!result && view?.value === value) view = null; });
  }
  return view.value;
}
async function buildView(now: number): Promise<ShareBoardView | null> {
  if (!marketDataConfigured()) return null;
  const [snapshot, board, lev, tech] = await Promise.all([current(), peekBoardSnapshot().catch(() => null), peekLeveragedSnapshot().catch(() => null), peekThemeGroup("tech").catch(() => null)]);
  if (!snapshot && !board && !lev) return null;
  const quote = (id: string): Quoted | null => {
    const fromBoardSnapshot = board?.quotes[id];
    if (fromBoardSnapshot) return fromBoard(fromBoardSnapshot);
    const value = lev?.quotes[id] ?? snapshot?.quotes[id]?.value;
    if (value) return fromMarket(value);
    const read = snapshot?.boardQuotes?.[id]?.value;
    return read ? fromBoard(read) : null;
  };
  const tiles: Record<string, BoardTile> = {};
  for (const id of BOARD_SYMBOLS) {
    // Owner, Dec 10: the line, its high / low and the price come from the same window, and the line ends at the price shown.
    tiles[id] = alignedTile(id, quote(id), snapshot?.charts[id]?.bars ?? [], now);
  }
  const themeDay = new Map((tech?.stocks ?? []).map(stock => [stock.ticker, stock.returns["1d"]]));
  const heat: Record<string, HeatCell> = {};
  for (const ticker of HEAT_TICKERS) {
    const change = quote(ticker)?.percentChange ?? themeDay.get(ticker) ?? null;
    heat[ticker] = { percentChange: typeof change === "number" && Number.isFinite(change) ? change : null, cap: snapshot?.caps?.values[ticker] ?? null };
  }
  // The マーケット「レバETF」 answer's own rows (app/api/research/market/leveraged/route.ts).
  const shaped = Object.fromEntries(Object.entries(lev?.quotes ?? {}).map(([symbol, q]) => [symbol, { price: q.price, percentChange: q.percentChange, volume: q.volume, extended: toFavoriteQuote(q, [], now).extended ?? null, session: q.session ?? null, lastTradeAt: q.lastTradeAt ?? null }]));
  const leveraged = leveragedRows(shaped, now, lev?.adv ?? {});
  return { at: snapshot?.at ?? null, tiles, heat, leveraged };
}
