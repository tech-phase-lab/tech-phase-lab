import "server-only";
import { parseTimeSeries } from "../research/theme-prices.ts";
import type { Quote } from "./calc.ts";
import { createBatcher } from "./quote-batcher.ts";
import { providerLimited, reserveCredits, sharedReader } from "../research/twelve-gateway";
import type { ReadSpec } from "../research/twelve-budget.ts";
import type { FxHistory } from "./fx-history.ts";

/** Latest closing prices and the USD/JPY rate for the portfolio. Twelve Data key stays in the environment; nothing is invented without it. */
const BASE = () => process.env.TWELVE_DATA_BASE_URL || "https://api.twelvedata.com";
export const quotesConfigured = () => !!process.env.TWELVE_DATA_API_KEY;
export const TICKER_PATTERN = /^[A-Z][A-Z0-9.\-]{0,9}$/;

async function series(symbols: string[], key: string, size = 3, caller = "portfolio-quote") {
  const url = new URL(`${BASE()}/time_series`);
  url.searchParams.set("symbol", symbols.join(","));
  url.searchParams.set("interval", "1day");
  url.searchParams.set("outputsize", String(size));
  url.searchParams.set("apikey", key);
  await reserveCredits(symbols.length, "user", caller); // one credit per symbol, inside the site's share of the plan's minute (the allocator's lease)
  const response = await fetch(url, { cache: "no-store", signal: AbortSignal.timeout(12_000) });
  if (response.status === 429) providerLimited();
  if (!response.ok) throw new Error(`Twelve Data ${response.status}`);
  const body = await response.json() as Record<string, unknown>;
  // A single symbol comes back unwrapped; wrap it so one parser handles both.
  return parseTimeSeries(symbols.length === 1 && body && typeof body === "object" && "values" in body ? { [symbols[0]]: body } : body, symbols);
}

/** The U.S. Eastern date (YYYY-MM-DD) and minutes past midnight at `now`. */
function easternClock(now: number) {
  const parts = new Intl.DateTimeFormat("en-US", { timeZone: "America/New_York", year: "numeric", month: "2-digit", day: "2-digit", hour: "2-digit", minute: "2-digit", hour12: false }).formatToParts(now);
  const get = (type: string) => parts.find(part => part.type === type)?.value ?? "";
  return { date: `${get("year")}-${get("month")}-${get("day")}`, minutes: Number(get("hour")) % 24 * 60 + Number(get("minute")) };
}

/** The last finished session's close. The provider's daily series carries today's bar while the session is still running (its "close" is the
 * latest trade), and the screen calls the figure 「○月○日の終値」: before 16:00 Eastern a bar dated today is skipped and the previous
 * session's close is used, with its own date (Nov 29 audit). After 16:00 today's bar is the close. */
export function completedClose(series: { closes: readonly number[]; dates?: readonly string[]; asOf: string }, now = Date.now()): { close: number; asOf: string } | null {
  const dates = series.dates ?? [series.asOf];
  const clock = easternClock(now);
  const index = dates[0] === clock.date && clock.minutes < 16 * 60 ? 1 : 0;
  const close = series.closes[index], asOf = dates[index];
  return typeof asOf === "string" && Number.isFinite(close) && close > 0 ? { close, asOf } : null;
}

const readMany = async (tickers: string[]): Promise<Map<string, Quote>> => {
  const key = process.env.TWELVE_DATA_API_KEY;
  if (!key) throw new Error("not-configured");
  const now = Date.now();
  return new Map((await series(tickers, key)).flatMap(item => {
    const done = completedClose(item, now);
    return done ? [[item.ticker, { ticker: item.ticker, close: done.close, asOf: done.asOf }] as const] : [];
  }));
};
// Only tickers that missed the cache reach this; the ones that miss together go out as one request.
const fetchQuote = createBatcher<Quote>(readMany);

/** Ten-minute copy per ticker, shared by every reader and instance whatever else they hold (lib/research/twelve-budget.ts); a symbol the
 * provider does not know is kept as null. A read the plan's minute has no room for (or that fails) shows the last good close, with its own
 * date, for up to a week (owner, Nov 23); only a ticker never read before fails the answer. */
const PORTFOLIO: ReadSpec = { name: "portfolio-quote-v3", slotMs: 600_000, staleMs: 7 * 86_400_000 };
async function oneQuote(ticker: string) {
  const got = await sharedReader.read<Quote | null>(PORTFOLIO, ticker, () => fetchQuote(ticker));
  if (!got) throw new Error("unavailable");
  return got;
}

async function loadUsdJpy(): Promise<number | null> {
  const got = await sharedReader.read<number>(PORTFOLIO, "USD/JPY", async () => {
    const key = process.env.TWELVE_DATA_API_KEY;
    if (!key) throw new Error("not-configured");
    const fx = (await series(["USD/JPY"], key))[0];
    if (!fx || !(fx.closes[0] > 50 && fx.closes[0] < 400)) throw new Error("fx-unusable");
    return fx.closes[0];
  });
  return got?.value ?? null; // the yen value is simply not shown
}

/** Latest closes per ticker plus USD/JPY; `stale` lists the tickers shown with an earlier close (each quote keeps its own `asOf`). A symbol
 * with no data is simply absent; the answer fails only when a ticker has never been read and cannot be read now. */
export async function loadQuotes(tickers: string[]): Promise<{ quotes: Record<string, Quote>; usdJpy: number | null; asOf: string | null; stale: string[] }> {
  if (!process.env.TWELVE_DATA_API_KEY) throw new Error("not-configured");
  const sorted = [...new Set(tickers)].sort();
  const [found, usdJpy] = await Promise.all([Promise.all(sorted.map(oneQuote)), loadUsdJpy().catch(() => null)]);
  const quotes: Record<string, Quote> = {}, stale: string[] = [];
  found.forEach((got, index) => { if (got.value) { quotes[sorted[index]] = got.value; if (!got.fresh) stale.push(sorted[index]); } });
  const asOf = Object.values(quotes).map(q => q.asOf).sort().at(-1) ?? null;
  return { quotes, usdJpy, asOf, stale };
}

/** USD/JPY daily closes for the yen gain of lots whose broker screen showed no yen cost (owner, Nov 29: the yen gain is always shown, from
 * the close of the purchase day). One series for every member, the provider's longest (5,000 sessions, about 19 years), one credit; read at
 * most every six hours through the shared reader (the allocator's lease, the cross-instance copy and the monitor's durable copy), and a
 * copy up to 30 days old is used when no fresher read can be had. Never one call per member or per holding. */
const FX_HISTORY: ReadSpec = { name: "portfolio-usdjpy-history-v1", slotMs: 6 * 3_600_000, staleMs: 30 * 86_400_000, durable: true };
export async function loadUsdJpyHistory(): Promise<FxHistory | null> {
  if (!process.env.TWELVE_DATA_API_KEY) throw new Error("not-configured");
  const got = await sharedReader.read<FxHistory>(FX_HISTORY, "USD/JPY", async () => {
    const key = process.env.TWELVE_DATA_API_KEY;
    if (!key) throw new Error("not-configured");
    const fx = (await series(["USD/JPY"], key, 5000, "portfolio-fx-history"))[0];
    if (!fx?.dates || fx.dates.length !== fx.closes.length || !fx.closes.length) throw new Error("fx-history-unusable");
    return { dates: fx.dates, closes: fx.closes };
  });
  return got?.value ?? null;
}
