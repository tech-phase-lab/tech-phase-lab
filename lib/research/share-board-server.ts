import "server-only";
import { loadSnapshotIntraday, loadSnapshotQuotes, marketDataConfigured, peekBoardSnapshot, peekLeveragedSnapshot, storedMarketCap, type BoardQuote } from "./market-data";
import { peekThemeGroup } from "./theme-prices";
import { isBudgetError, sharedReader } from "./twelve-gateway";
import { STALE_LIMIT_MS, type ReadSpec } from "./twelve-budget.ts";
import { BOARD_SNAPSHOT_QUOTES } from "./market-snapshot.ts";
import { leveragedRows, type LeveragedRow } from "./leveraged-etfs.ts";
import { toFavoriteQuote, type Bar, type MarketQuote } from "./market-quote.ts";
import { BOARD_SYMBOLS, HEAT_TICKERS, extraQuoteSymbols, shareBoardDue, tileBars, tileSeries, type BoardTile, type HeatCell } from "./share-board.ts";

/** シェアボード's data (owner pack share-board-1201). Twelve Data's plan is shared by the whole site (610 credits a minute, no upgrade), so a
 * visitor never asks the provider: everything comes from shared copies the site's minute job keeps (app/api/research/compare/warm).
 * - 株価ボード: each tile's 5-minute series (the same shared copy the stock pages' 5-minute chart uses) every 5 minutes while its market
 *   trades, and the quotes no other snapshot carries (QCOM, AMAT, LRCX, DELL, META) every 2 minutes during the regular session. The other
 *   quotes are マーケット's own: SPY, QQQ, SOXX, ドル円, BTC and gold from its board snapshot, the stocks from its レバETF snapshot.
 * - ヒートマップ: the day change from those quotes, else テーマランキング's own kept genre copy; market cap from the stored statistics. No credit.
 * - レバETF: the マーケット「レバETF」 snapshot's rows, built exactly as its list's answer is. No credit.
 * While a market is closed nothing is read again (lib/research/share-board.ts shareBoardDue). */
const SPEC: ReadSpec = { name: "md-share-board-v1", slotMs: 60_000, staleMs: STALE_LIMIT_MS * 5 };
type Snapshot = { at: number; charts: Record<string, { at: number; bars: Bar[] }>; quotes: Record<string, { at: number; value: MarketQuote }>; caps?: { at: number; values: Record<string, number> } };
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
    const charts = { ...(old?.charts ?? {}) }, quotes = { ...(old?.quotes ?? {}) };
    const extra = extraQuoteSymbols(new Set([...BOARD_SNAPSHOT_QUOTES, ...Object.keys(lev?.quotes ?? {})]));
    const taken: Record<string, number> = {};
    for (const [id, entry] of Object.entries(charts)) taken[`chart:${id}`] = entry.at;
    for (const [id, entry] of Object.entries(quotes)) taken[`quote:${id}`] = entry.at;
    const due = shareBoardDue(taken, extra, now);
    let spent = 0, read = 0, failed = 0;
    const chartJobs = due.filter(job => job.kind === "chart"), quoteIds = due.filter(job => job.kind === "quote").map(job => job.id);
    await Promise.all([
      ...chartJobs.map(async job => {
        let asked = false;
        try {
          const got = await loadSnapshotIntraday(job.id, () => { asked = true; spent++; });
          const bars = tileBars(job.id, got.value);
          if (got.fresh && bars.length) { charts[job.id] = { at: now, bars }; read++; return; }
          // A refused minute keeps the last copy; with none yet, the last good shared copy stands in with its own time.
          if (!charts[job.id] && bars.length) charts[job.id] = { at: got.at, bars };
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
    ]);
    // Market caps: the stored statistics (no credit), a few times a day.
    let caps = old?.caps;
    if (!caps || now - caps.at >= CAPS_EVERY_MS) {
      const values = { ...(caps?.values ?? {}) };
      const tickers = [...new Set([...HEAT_TICKERS, ...BOARD_SYMBOLS.filter(id => !id.includes("/"))])];
      await Promise.all(tickers.map(async ticker => { const cap = await storedMarketCap(ticker).catch(() => null); if (cap) values[ticker] = cap; }));
      caps = { at: now, values };
    }
    if (read || !old || caps !== old.caps) await sharedReader.save(SPEC, "all", { value: { at: Date.now(), charts, quotes, caps }, at: Date.now() });
    return { spent, read, failed };
  })().finally(() => { run = null; });
}

export type ShareBoardView = { at: number | null; tiles: Record<string, BoardTile>; heat: Record<string, HeatCell>; leveraged: LeveragedRow[] };
type Quoted = { price: number; percentChange: number | null; previousClose: number | null };
const fromBoard = (q: BoardQuote): Quoted => ({ price: q.price, percentChange: q.percentChange, previousClose: q.change === null ? null : q.price - q.change });
const fromMarket = (q: MarketQuote): Quoted => ({ price: q.price, percentChange: q.percentChange, previousClose: q.previousClose });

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
    return value ? fromMarket(value) : null;
  };
  const tiles: Record<string, BoardTile> = {};
  for (const id of BOARD_SYMBOLS) {
    const q = quote(id), series = tileSeries(id, snapshot?.charts[id]?.bars ?? []);
    tiles[id] = { price: q?.price ?? null, percentChange: q?.percentChange ?? null, previousClose: q?.previousClose ?? null, ...series };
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
