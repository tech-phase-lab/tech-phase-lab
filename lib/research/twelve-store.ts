import "server-only";
import { AsyncLocalStorage } from "node:async_hooks";
import { unstable_cache } from "next/cache";
import { parseUsage, shareInflight } from "./twelve-credit-gate";
import { providerSymbol } from "./provider-symbol";
import { COST, STATISTICS_MAX_AGE_DAYS, USER_SERIES_CEILING, daySlot, hourSlot, weekSlot } from "./twelve-warm-plan";
import { reserveCredits, sharedMeterUsage } from "./twelve-gateway";
import { durableGet, durablePut } from "./twelve-copies";
import type { Tier } from "./twelve-budget.ts";

/** The comparison's shared store of provider data (statistics, price series, statements), kept in the Next.js data cache that every
 * instance reads. Each entry is keyed by ticker and time slot (day, hour or week), so a reader looks at the current and the previous slot and
 * a writer fills the current one; nothing has to be overwritten or invalidated.
 *
 * A read is cache-only unless it runs inside `fetching(...)`: a missing entry then costs nothing and is reported as missing. Only the
 * background job (app/api/research/compare/warm, once a minute, under WARM_CEILING) ever spends credits; a user's request never does
 * (owner, Nov 26), so the provider's cost does not grow with users or page views. */

export type Raw = { payload: unknown; retrievedAt: string };
export type Series = Raw & { adjust: "splits" };
export type Statements = { income: unknown; cashFlow: unknown; retrievedAt: string };

const BASE = () => process.env.TWELVE_DATA_BASE_URL || "https://api.twelvedata.com";
export const providerConfigured = () => !!process.env.TWELVE_DATA_API_KEY;

class CacheMiss extends Error { constructor() { super("cache-miss"); } }
const mode = new AsyncLocalStorage<{ fetch: true; tier: Tier }>();
/** Runs `read` with permission to call the provider on a cache miss (the entry is then stored for everyone). Each call's credits are
 * granted by the central allocator under `tier` (lib/research/twelve-gateway.ts); a refusal is a miss, never a failure of the symbol. */
export const fetching = <T>(read: () => Promise<T>, tier: Tier = "background") => mode.run({ fetch: true, tier }, read);

/** unstable_cache keys on the callback's source text, which a new build can change (minified names); a fixed text keeps the shared entries
 * across deployments. A change of shape needs a new name (v2, ...). */
function sharedCache<T>(name: string, revalidateSeconds: number, read: (ticker: string) => Promise<T>) {
  const callback = async (ticker: string, slot: number) => {
    void slot;
    if (!mode.getStore()?.fetch) throw new CacheMiss();
    return read(ticker);
  };
  callback.toString = () => name;
  return unstable_cache(callback, [name], { revalidate: revalidateSeconds });
}

/** One provider call, no retry and no waiting (a busy minute is simply a miss). The key never reaches the browser or the log. */
export async function providerCall(path: string, params: Record<string, string>, timeoutMs = 10_000): Promise<unknown | null> {
  const key = process.env.TWELVE_DATA_API_KEY;
  if (!key) return null;
  const cost = path === "statistics" ? COST.statistics : path === "income_statement" || path === "cash_flow" ? COST.statements / 2 : COST.series;
  try { await reserveCredits(cost, mode.getStore()?.tier ?? "background", `compare-${path}`); } catch { throw new ProviderLimited(); }
  const url = new URL(`${BASE()}/${path}`);
  for (const [k, v] of Object.entries(params)) url.searchParams.set(k, v);
  url.searchParams.set("apikey", key);
  let limited = false;
  try {
    const response = await fetch(url, { cache: "no-store", signal: AbortSignal.timeout(timeoutMs) });
    const body = await response.json().catch(() => ({})) as { status?: unknown; code?: unknown; message?: unknown };
    if (!response.ok || body?.status === "error") {
      console.warn(`twelve-data ${path} ${params.symbol} ${response.status} ${String(body?.code ?? "")} ${String(body?.message ?? "").slice(0, 160)}`);
      limited = response.status === 429 || body?.code === 429;
      return null;
    }
    return body;
  } catch { console.warn(`twelve-data ${path} ${params.symbol} failed`); return null; }
  finally {
    spent(cost);
    if (limited) { if (meter) meter.used = Math.max(meter.used ?? 0, USER_SERIES_CEILING); else meter = { at: Date.now(), used: USER_SERIES_CEILING }; }
  }
}

/** A refused call (the minute is full) is a miss like any other, but not a sign the symbol is unknown. */
class ProviderLimited extends Error { constructor() { super("provider-limited"); } }
const required = <T>(value: T | null, reason: string): T => {
  if (value !== null) return value;
  throw meter && meter.used !== null && meter.used >= USER_SERIES_CEILING ? new ProviderLimited() : new Error(reason);
};
const stamp = () => new Date().toISOString();

/** Production, Nov 26: these 50-credit copies were gone from the runtime cache within hours (ASML and AVNT, stored at 00:21 UTC, and UNFI,
 * stored at 03:30, were all missing by 08:05), so each one is also kept by the monitor (lib/research/twelve-copies.ts) and read back from
 * there. The runtime copy is kept up to STATISTICS_MAX_AGE_DAYS too (a skipped daily refresh keeps the last good copy). */
const statisticsDay = sharedCache("comparison-store-statistics-day-v1", 8 * 86400, async (ticker): Promise<Raw> => {
  const raw = { payload: required(await providerCall("statistics", { symbol: providerSymbol(ticker) }), "statistics-unavailable"), retrievedAt: stamp() };
  await durablePut("compare-statistics", ticker, { at: Date.parse(raw.retrievedAt), value: raw.payload }).catch(() => false);
  return raw;
});
/** The monitor's copy of a company's statistics (a miss when it has none or cannot be reached). */
async function keptStatistics(ticker: string): Promise<Raw | null> {
  const kept = (await durableGet("compare-statistics", [ticker]).catch(() => ({})) as Record<string, { at: number; value: unknown }>)[ticker];
  return kept && kept.value !== null && kept.value !== undefined ? { payload: kept.value, retrievedAt: new Date(kept.at).toISOString() } : null;
}
const seriesParams = (ticker: string) => ({ symbol: providerSymbol(ticker), interval: "1day", outputsize: "100", adjust: "splits" });
const readSeries = async (ticker: string): Promise<Series> => {
  const series: Series = { payload: required(await providerCall("time_series", seriesParams(ticker), 4_000), "series-unavailable"), adjust: "splits", retrievedAt: stamp() };
  await durablePut("compare-series", ticker, { at: Date.parse(series.retrievedAt), value: series.payload }).catch(() => false);
  return series;
};
/** The monitor's copy of a company's daily series, at most SERIES_KEPT_DAYS old. Production, Nov 27: the runtime cache is regional, so a
 *  comparison served in kix1 never saw the series the job stored in sfo1 (BRK-B against ORCL: 「株価 —」). */
const SERIES_KEPT_DAYS = 3;
async function keptSeries(ticker: string, now: number): Promise<Series | null> {
  // Asked twice when the monitor does not answer: this copy is the last one before price momentum shows 「—」 (Dec 8, PRO check).
  const kept = (await durableGet("compare-series", [ticker], 2).catch(() => ({})) as Record<string, { at: number; value: unknown }>)[ticker];
  if (!kept || kept.value === null || kept.value === undefined || now - kept.at > SERIES_KEPT_DAYS * 86400_000) return null;
  return { payload: kept.value, adjust: "splits", retrievedAt: new Date(kept.at).toISOString() };
}
const seriesHour = sharedCache("comparison-store-series-hour-v1", 3 * 3600, readSeries);
const seriesDay = sharedCache("comparison-store-series-day-v1", 3 * 86400, readSeries);
async function readStatements(ticker: string): Promise<Statements> {
  const [income, cashFlow] = await Promise.all([
    providerCall("income_statement", { symbol: providerSymbol(ticker), period: "quarterly" }),
    providerCall("cash_flow", { symbol: providerSymbol(ticker), period: "quarterly" }),
  ]);
  const statements = { income: required(income, "statements-unavailable"), cashFlow, retrievedAt: stamp() };
  // 200 credits a company: kept by the monitor as well (compressed; lib/research/twelve-copies.ts), like the statistics above. A read after
  // an earnings release (statementsRelease below) is the newest copy and replaces it there too.
  await durablePut("compare-statements", ticker, { at: Date.parse(statements.retrievedAt), value: { income: statements.income, cashFlow: statements.cashFlow } }).catch(() => false);
  return statements;
}
const statementsWeek = sharedCache("comparison-store-statements-week-v1", 21 * 86400, readStatements);
/** The monitor's copy of a company's statements, at most two weeks old (the weekly slots read below hold this week's and last week's). */
async function keptStatements(ticker: string, now: number): Promise<Statements | null> {
  const kept = (await durableGet("compare-statements", [ticker]).catch(() => ({})) as Record<string, { at: number; value: unknown }>)[ticker];
  const value = kept?.value as { income?: unknown; cashFlow?: unknown } | null | undefined;
  if (!kept || !value || value.income === undefined || value.income === null || now - kept.at > 14 * 86400_000) return null;
  return { income: value.income, cashFlow: value.cashFlow ?? null, retrievedAt: new Date(kept.at).toISOString() };
}

async function peek<T>(store: (ticker: string, slot: number) => Promise<T>, ticker: string, slots: number[]): Promise<T | null> {
  for (const slot of slots) {
    try { return await store(ticker, slot); } catch (error) { if (!(error instanceof CacheMiss)) console.warn(`comparison store ${ticker}: ${error instanceof Error ? error.message : "unreadable"}`); }
  }
  return null;
}
const running = new Map<string, Promise<unknown>>();
async function fill<T>(name: string, store: (ticker: string, slot: number) => Promise<T>, ticker: string, slot: number, tier: Tier = "background"): Promise<T | null> {
  try { return await shareInflight(running, `${name}:${ticker}:${slot}`, () => fetching(() => store(ticker, slot), tier)) as T; }
  catch { return null; }
}

// ---- the minute's credit meter (one credit per read; remembered ten seconds, and this instance's own spending is added meanwhile) ----
let meter: { at: number; used: number | null } | null = null;
function spent(credits: number) { if (meter && meter.used !== null) meter.used += credits; }
const meterReads = new Map<string, Promise<number | null>>();
export async function minuteUsage(maxAgeMs = 10_000): Promise<number | null> {
  if (meter && Date.now() - meter.at < maxAgeMs) return meter.used;
  // Companies of one comparison ask together: they share one read.
  return shareInflight(meterReads, "usage", readMeter);
}
// The meter is the site's shared reading (one read per four seconds for every instance), not one read per instance.
async function readMeter(): Promise<number | null> {
  const used = await sharedMeterUsage().catch(() => null);
  meter = { at: Date.now(), used };
  return meter.used;
}

// ---- what a user's comparison reads ----
/** The newest stored statistics (current ratio, cash, debt) up to STATISTICS_MAX_AGE_DAYS old; never fetched for a user. A day whose
 * refresh was skipped keeps the last good copy (owner, Nov 26: a skipped refresh used to turn financial strength into "—" after 36 hours,
 * which dropped the factor for every company in the comparison and moved the overall scores). */
export async function cachedStatistics(ticker: string, now = Date.now()): Promise<Raw | null> {
  const d = daySlot(now);
  const fresh = (value: Raw | null) => value && now - Date.parse(value.retrievedAt) <= STATISTICS_MAX_AGE_DAYS * 86_400_000 ? value : null;
  return fresh(await peek(statisticsDay, ticker, Array.from({ length: STATISTICS_MAX_AGE_DAYS + 1 }, (_, i) => d - i))) ?? fresh(await keptStatistics(ticker));
}
/** The stored quarterly statements, this week's or last week's; never fetched for a user. */
export async function cachedStatements(ticker: string, now = Date.now()): Promise<Statements | null> {
  const w = weekSlot(now);
  return await peek(statementsWeek, ticker, [w, w - 1]) ?? keptStatements(ticker, now);
}
/** The daily price series, read from the shared store only (owner, Nov 26: a user's request never calls the provider, so the cost never
 * grows with users or page views): the background job's copy from today, else yesterday's (it holds every completed daily close up to
 * yesterday, which is all the momentum factor reads). An hour copy written by an older build is still read first. */
export async function userSeries(ticker: string, now = Date.now()): Promise<Series | null> {
  const h = hourSlot(now), d = daySlot(now);
  return await peek(seriesHour, ticker, [h, h - 1]) ?? await peek(seriesDay, ticker, [d, d - 1]) ?? keptSeries(ticker, now);
}

/** The provider's statements read again after a newer earnings release, by the background job only: at most two reads per company and
 * release (RELEASE_ATTEMPTS), each in its own slot keyed by the release day, so a statement stored earlier in the week never hides the
 * new quarter. */
const statementsRelease = sharedCache("comparison-store-statements-release-v1", 60 * 86400, readStatements);
const releaseSlot = (releaseDay: string, attempt: number) => Math.floor(Date.parse(releaseDay) / 86_400_000) * 10 + attempt;
export const RELEASE_ATTEMPTS = 2;
/** The newest statements read after the release of `releaseDay` (YYYY-MM-DD), the later attempt first; null when none was read yet. */
export async function releaseStatements(ticker: string, releaseDay: string): Promise<(Statements & { attempt: number }) | null> {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(releaseDay)) return null;
  for (let attempt = RELEASE_ATTEMPTS - 1; attempt >= 0; attempt--) {
    const value = await peek(statementsRelease, ticker, [releaseSlot(releaseDay, attempt)]);
    if (value) return { ...value, attempt };
  }
  return null;
}
export const warmReleaseStatements = (ticker: string, releaseDay: string, attempt: number) => fill("statements-release", statementsRelease, ticker, releaseSlot(releaseDay, attempt), "warm");

// ---- what the background job writes (it checks the meter itself) ----
export const warmStatistics = (ticker: string, now = Date.now()) => fill("statistics", statisticsDay, ticker, daySlot(now), "warm");
export const warmSeries = (ticker: string, now = Date.now()) => fill("series-day", seriesDay, ticker, daySlot(now), "warm");
export const warmStatements = (ticker: string, now = Date.now()) => fill("statements", statementsWeek, ticker, weekSlot(now), "warm");
/** True when this slot already holds the entry (a repeated call in the same minute costs nothing). */
export const hasStatisticsToday = async (ticker: string, now = Date.now()) => !!await peek(statisticsDay, ticker, [daySlot(now)])
  // A copy the runtime cache has lost is not bought again the same day.
  || await keptStatistics(ticker).then(kept => !!kept && daySlot(Date.parse(kept.retrievedAt)) === daySlot(now));
export const hasSeriesToday = async (ticker: string, now = Date.now()) => !!await peek(seriesDay, ticker, [daySlot(now)])
  || await keptSeries(ticker, now).then(kept => !!kept && daySlot(Date.parse(kept.retrievedAt)) === daySlot(now));

/** A small shared note per company and week, written by the background job: does its filing leave a figure only the provider's statements can
 * fill? Computed by the caller (the comparison server), stored here so the job checks the filing once a week, not daily. */
export function weeklyNote<T>(name: string, compute: (ticker: string) => Promise<T>) {
  const store = sharedCache(name, 21 * 86400, compute);
  return {
    read: (ticker: string, now = Date.now()) => peek(store, ticker, [weekSlot(now), weekSlot(now) - 1]),
    write: (ticker: string, now = Date.now()) => fill(name, store, ticker, weekSlot(now), "warm"),
  };
}
