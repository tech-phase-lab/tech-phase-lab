import rosters from './thermometer-rosters.json' with { type: 'json' };
import { dailyMove, equalWeightLevels, realizedVolatility, sessionFear, sessionShock, sessionIntraday, stockShock, type ShockReading, type FearReading, type IntradayReading, type BasketSeries, type StockShock } from './thermometer-basket.ts';
import { calculateTemperature, calculateVixContext, validSessionDate, type DailyClose } from './thermometer.ts';
import { bigDrops, similarDays } from './similar-days.ts';
import type { TwelveLease } from './twelve-lease.ts';

export type ThermometerRosters = { nasdaq100: string[]; semiconductors: string[] };
export const THERMOMETER_ROSTERS: ThermometerRosters = { nasdaq100: rosters.nasdaq100.tickers, semiconductors: rosters.semiconductors.tickers };
/**
 * NASDAQ-100 changes Nasdaq has announced but that are not in force yet when the roster file was built (audit resolute-promise-1213 #9).
 * Each applies from its effective day (U.S. Eastern date, the first session with the new list). Once the file is rebuilt after that day
 * (scripts/resolute/build-thermometer-rosters.mjs), the entry changes nothing and can be removed.
 */
export const NASDAQ100_CHANGES: readonly { effective: string; add: readonly string[]; remove: readonly string[] }[] = [
  // Annual reconstitution, effective before the open on Monday, December 21, 2026.
  { effective: '2026-12-21', add: ['ANT', 'GM', 'HLT', 'KMB', 'MDLN'], remove: ['ALNY', 'CRWV', 'DXCM', 'MCHP', 'ODFL'] },
];
const easternDay = (now: Date) => new Intl.DateTimeFormat('en-CA', { timeZone: 'America/New_York', year: 'numeric', month: '2-digit', day: '2-digit' }).format(now);
/** The rosters in force on `now`: the file's lists with the announced NASDAQ-100 changes whose day has come. */
export function thermometerRosters(now: Date = new Date(), base: ThermometerRosters = THERMOMETER_ROSTERS): ThermometerRosters {
  const day = easternDay(now);
  let nasdaq100 = [...base.nasdaq100];
  for (const change of NASDAQ100_CHANGES) {
    if (change.effective > day) continue;
    nasdaq100 = [...nasdaq100.filter(t => !change.remove.includes(t)), ...change.add.filter(t => !nasdaq100.includes(t))];
  }
  return { nasdaq100: nasdaq100.sort(), semiconductors: [...base.semiconductors] };
}
/** `lease`: each request of CHUNK symbols is leased from the monitor's allocator and paced first (refresh-thermometer.mts passes one;
 * without it, as in tests, requests are sent as before). A request not granted before the lease's deadline is not sent: its tickers are
 * missing, as after a provider error. A 429 pauses the lease to the next minute; nothing is retried. */
/** `historyBars` (Nov 30, memory): daily bars read per symbol, HISTORY_BARS unless smaller. The Shock Gauge's own fallback read
 * (risk-moves.mjs) needs only the last sessions' moves, so it asks for SHOCK_HISTORY_BARS: the same credits (charged per symbol), a
 * fraction of the memory. The temperature, VIX context and 「今日と似た日」 need ten years and come back unavailable from a short read. */
export type ThermometerProviderConfig = { enabled: boolean; apiKey?: string; rosters?: ThermometerRosters; lease?: TwelveLease; historyBars?: number };
type ProviderFailure = { status: 'unavailable'; reason: 'not-configured' | 'provider-error' | 'invalid-data' };
const CHUNK = 10;
export const SHOCK_SESSIONS = 10;
/** Daily bars read per symbol: about 20 years (Twelve Data's maximum is 5000), so the gauge's reference reaches back past 2008
 * (owner, Nov 26: only a historic crash may put the needle at the far left). Credits are charged per symbol, not per bar. */
export const HISTORY_BARS = 5000;
/** Bars enough for every Shock Gauge number (the SHOCK_SESSIONS sessions, each with its SHOCK_TYPICAL_DAYS-day usual move, the
 * stocks' own moves and the intraday extremes), with room for holidays and gaps: the same numbers as a HISTORY_BARS read. */
export const SHOCK_HISTORY_BARS = 160;
/** Each stock keeps only its last TAIL_BARS bars once its basket's levels are built (Nov 30, memory: two baskets of 5000-bar series,
 * about 700,000 bars, were held at once and the run was killed at its 250 MB limit). Every per-stock number reads at most the last
 * SHOCK_SESSIONS + SHOCK_TYPICAL_DAYS + 2 bars, so the results are unchanged. */
export const TAIL_BARS = 200;
/** One shared string per date across all symbols (5000 dates instead of 700,000 copies). */
function internDates() { const seen = new Map<string, string>(); return (d: string) => { let v = seen.get(d); if (v === undefined) { v = d; seen.set(d, v); } return v; }; }
/** About three months of sessions for the home chart line (owner, Nov 25: 01 ホーム). */
export const TRAIL_SESSIONS = 63;
/** The basket's level for the last TRAIL_SESSIONS sessions up to the confirmed session (same data, no extra calls), rebased so the
 * first session of the line is 100 and rounded to 0.01. The chart only draws the shape, and the rebased line stays small and inside
 * the reader's bounds however far the 20-year chained level (HISTORY_BARS, since #885) has grown (owner, Nov 26 §2). */
export function basketTrail(levels: readonly DailyClose[], session: string): DailyClose[] {
  const bars = levels.filter(bar => bar.date <= session).slice(-TRAIL_SESSIONS), base = bars[0]?.close;
  if (!base || !Number.isFinite(base) || base <= 0) return [];
  return bars.map(bar => ({ date: bar.date, close: Math.round(bar.close / base * 10000) / 100 }));
}
export type ShockSession = { nas100: ShockReading | null; sox: ShockReading | null; fear: FearReading | null };
/** Sessions for which each rostered stock's own move is kept (single-company news, owner Nov 25). Stored only, never served. */
export const STOCK_SESSIONS = 3;
/** Twelve Data treats a date-only end_date as exclusive, so ask for the day after the confirmed session. Later bars are dropped by the calculator. */
function dayAfter(date: string): string { const next = new Date(`${date}T00:00:00Z`); next.setUTCDate(next.getUTCDate() + 1); return next.toISOString().slice(0, 10); }
/** Parses a multi-symbol (or single-symbol) Twelve Data time_series reply into daily closes per ticker.
 * Tickers that the provider did not return, or returned with bad numbers, are reported as missing, never guessed.
 */
export function parseStockHistories(payload: unknown, tickers: readonly string[], intern: (date: string) => string = d => d): { series: Record<string, DailyClose[]>; missing: string[] } {
  const series: Record<string, DailyClose[]> = {}, missing: string[] = [];
  const body = (payload && typeof payload === 'object' ? payload : {}) as Record<string, unknown>;
  for (const ticker of tickers) {
    const entry = (tickers.length === 1 && Array.isArray(body.values) ? body : body[ticker]) as Record<string, unknown> | undefined;
    const values = entry && entry.status !== 'error' && Array.isArray(entry.values) ? entry.values : null;
    const bars: DailyClose[] = [], list = values ?? [];
    // Only the newest TAIL_BARS bars carry the intraday range (the only ones that read it), whichever order the provider sends.
    const newestFirst = list.length > 1 && String((list[0] as Record<string, unknown>)?.datetime) > String((list[list.length - 1] as Record<string, unknown>)?.datetime);
    for (const [i, item] of list.entries()) {
      const row = (item ?? {}) as Record<string, unknown>;
      const close = Number(row.close), high = Number(row.high), low = Number(row.low);
      const recent = newestFirst ? i < TAIL_BARS : i >= list.length - TAIL_BARS;
      // The intraday range is kept only when it is consistent with the close (Shock Gauge intraday extreme, owner Nov 26).
      const range = recent && Number.isFinite(high) && Number.isFinite(low) && low > 0 && low <= close * 1.0001 && high >= close * 0.9999 ? { high, low } : {};
      if (validSessionDate(row.datetime) && Number.isFinite(close) && close > 0) bars.push({ date: intern(row.datetime), close, ...range });
    }
    if (bars.length) series[ticker] = bars; else missing.push(ticker);
  }
  return { series, missing };
}
/** The last TAIL_BARS bars by date (the provider sends newest first; the calculators sort for themselves). */
function tailBars(bars: DailyClose[]): DailyClose[] {
  return bars.slice().sort((a, b) => a.date < b.date ? -1 : a.date > b.date ? 1 : 0).slice(-TAIL_BARS);
}
/** Server/job entry point. Injected fetch allows all acceptance tests without API calls.
 * No environment lookup, retries, raw-history response, or logging of credentialed URLs.
 * Caller owns session-finality, scheduling and durable caching; this is not a browser endpoint.
 * `missing` lists tickers that could not be loaded; the run continues without them.
 */
export async function collectThermometer(config: ThermometerProviderConfig, confirmedSession: string, fetcher: typeof fetch) {
  const notConfigured: ProviderFailure = { status: 'unavailable', reason: 'not-configured' };
  if (!config.enabled || !config.apiKey) return { asOf: confirmedSession, nas100: notConfigured, sox: notConfigured, vix: notConfigured, missing: [] as string[] };
  if (!validSessionDate(confirmedSession)) throw new Error('invalid-confirmed-session');
  const lists = config.rosters ?? thermometerRosters();
  const missing: string[] = [], intern = internDates();
  const bars = Number.isInteger(config.historyBars) && config.historyBars! > 0 ? Math.min(HISTORY_BARS, config.historyBars!) : HISTORY_BARS;
  async function loadBasket(tickers: readonly string[]): Promise<{ levels: DailyClose[]; series: BasketSeries } | ProviderFailure> {
    const series: Record<string, DailyClose[]> = {};
    let reached = false;
    for (let i = 0; i < tickers.length; i += CHUNK) {
      const chunk = tickers.slice(i, i + CHUNK);
      const url = new URL('https://api.twelvedata.com/time_series');
      for (const [key, value] of Object.entries({ symbol: chunk.join(','), interval: '1day', outputsize: String(bars), adjust: 'splits', end_date: dayAfter(confirmedSession), apikey: config.apiKey! })) url.searchParams.set(key, value);
      if (config.lease && !await config.lease.take(chunk.length, 'resolute-thermometer')) { missing.push(...chunk); continue; }
      try {
        const response = await fetcher(url, { cache: 'no-store', redirect: 'error', signal: AbortSignal.timeout(30000) });
        if (response.status === 429) config.lease?.limited();
        if (!response.ok) { missing.push(...chunk); continue; }
        const parsed = parseStockHistories(await response.json(), chunk, intern);
        reached = true;
        Object.assign(series, parsed.series); missing.push(...parsed.missing);
      } catch { missing.push(...chunk); }
    }
    if (!reached) return { status: 'unavailable', reason: 'provider-error' };
    const levels = equalWeightLevels(series);
    if (!levels.length) return { status: 'unavailable', reason: 'invalid-data' };
    // The levels hold the whole history; each stock keeps only its recent bars (TAIL_BARS), so the full series are freed here.
    for (const ticker of Object.keys(series)) if (series[ticker].length > TAIL_BARS) series[ticker] = tailBars(series[ticker]);
    return { levels, series };
  }
  // Independent failures: the semiconductor basket never contaminates the large-cap one. Fear is derived from the large-cap basket.
  const large = await loadBasket(lists.nasdaq100), chips = await loadBasket(lists.semiconductors);
  const nas100 = 'levels' in large ? calculateTemperature('nas100', large.levels, confirmedSession) : large;
  const sox = 'levels' in chips ? calculateTemperature('sox', chips.levels, confirmedSession) : chips;
  const vix = 'levels' in large ? calculateVixContext(realizedVolatility(large.levels), confirmedSession) : large;
  // Day-over-day basket moves for the Shock Gauge stars; independent of the 10-year history the temperature needs.
  const moves = { nas100: 'levels' in large ? dailyMove(large.levels, confirmedSession) : null, sox: 'levels' in chips ? dailyMove(chips.levels, confirmedSession) : null };
  // Shock Gauge (Nov 25): how unusual and how broad each basket's move was, and the fear index change, for the last
  // SHOCK_SESSIONS sessions (from the same data: no extra provider calls). Kept in every snapshot so a story's close is
  // still measurable on the next morning even if one snapshot is missing.
  const shock: Record<string, ShockSession> = {};
  if ('levels' in large) {
    const dates = large.levels.map(bar => bar.date).filter(date => date <= confirmedSession).slice(-SHOCK_SESSIONS);
    for (const date of dates) shock[date] = { nas100: sessionShock(large.levels, large.series, date), sox: 'levels' in chips ? sessionShock(chips.levels, chips.series, date) : null, fear: sessionFear(large.levels, date) };
  }
  // Single-company news (owner, Nov 25): every rostered stock's own move and usual move on the last STOCK_SESSIONS sessions,
  // from the same daily closes (no extra provider calls). Kept apart from `shock` so the site's snapshot stays small.
  const shockStocks: Record<string, Record<string, StockShock>> = {};
  const allSeries: BasketSeries = { ...('series' in large ? large.series : {}), ...('series' in chips ? chips.series : {}) };
  for (const date of Object.keys(shock).slice(-STOCK_SESSIONS)) {
    const day: Record<string, StockShock> = {};
    for (const [ticker, bars] of Object.entries(allSeries)) { const s = stockShock(bars, date); if (s) day[ticker] = s; }
    if (Object.keys(day).length) shockStocks[date] = day;
  }
  const trail = { nas100: 'levels' in large ? basketTrail(large.levels, confirmedSession) : null, sox: 'levels' in chips ? basketTrail(chips.levels, confirmedSession) : null };
  // Shock Gauge intraday extreme (owner, Nov 26): each basket's deepest intraday fall or highest rise against the previous close,
  // from the same daily bars (high / low). Stored beside the snapshot, never served to the site.
  const shockIntraday: Record<string, { nas100: IntradayReading | null; sox: IntradayReading | null }> = {};
  for (const date of Object.keys(shock)) {
    const day = { nas100: 'levels' in large ? sessionIntraday(large.levels, large.series, date) : null, sox: 'levels' in chips ? sessionIntraday(chips.levels, chips.series, date) : null };
    if (day.nas100 || day.sox) shockIntraday[date] = day;
  }
  // 今夜のひと息「今日と似た日」(Nov 25): the days in the past ten years that moved like tonight, and the past big falls, from the
  // same basket levels (no extra provider calls). Each basket on its own; a basket without ten years of levels gets none.
  const history = { nas100: 'levels' in large ? similarDays(large.levels, confirmedSession) : null, sox: 'levels' in chips ? similarDays(chips.levels, confirmedSession) : null };
  const drops = { nas100: 'levels' in large ? bigDrops(large.levels, confirmedSession) : null, sox: 'levels' in chips ? bigDrops(chips.levels, confirmedSession) : null };
  return { asOf: confirmedSession, nas100, sox, vix, moves, shock, shockStocks, shockIntraday, trail, history, drops, missing: [...new Set(missing)].sort() };
}
