import type { FavoriteQuote } from "./favorite-lists.ts";
import { twelveNumber } from "./twelve-data-values.ts";
import { marketPhase, regularCloseMinutes, usMarketSession } from "./us-market-session.ts";

/** Pure helpers for the Twelve Data price display (cards, detail page, indices). No network, no key. */
type Row = Record<string, unknown>;
const obj = (x: unknown): Row => x !== null && typeof x === "object" && !Array.isArray(x) ? x as Row : {};
const n = twelveNumber;

/** The largest pre-market / after-hours move from the close that is shown; anything beyond is treated as a bad print and left out. */
export const EXTENDED_MAX_MOVE = 1;
export type MarketQuote = {
  ticker: string; name: string; exchange: string; currency: string;
  price: number; change: number | null; percentChange: number | null; previousClose: number | null;
  open: number | null; high: number | null; low: number | null; volume: number | null;
  week52Low: number | null; week52High: number | null; asOf: string; marketOpen: boolean;
  /** Pre-market / after-hours price (prepost=true), when the provider has one. */
  extended: { price: number; change: number | null; percentChange: number | null; asOf: string; session: "pre" | "post" } | null;
  /** The provider's session date (`datetime`, YYYY-MM-DD): the day the change and volume belong to. Absent in copies stored before Nov 27. */
  session?: string | null;
  /** The last trade's time (`last_quote_at`) when the provider gives one; never the day bar's opening `timestamp`. */
  lastTradeAt?: string | null;
};
export type Bar = { at: string; open: number; high: number; low: number; close: number; volume: number | null };
export type ChartRange = "1d" | "1w" | "1m" | "3m" | "6m" | "ytd" | "1y" | "3y" | "5y";
export const CHART_RANGES: ChartRange[] = ["1d", "1w", "1m", "3m", "6m", "ytd", "1y", "3y", "5y"];
export const isChartRange = (x: unknown): x is ChartRange => typeof x === "string" && (CHART_RANGES as string[]).includes(x);
export const TICKER_RE = /^[A-Z][A-Z0-9.\-]{0,9}$/;

const easternClock = new Intl.DateTimeFormat("en-US", { timeZone: "America/New_York", hourCycle: "h23", hour: "2-digit", minute: "2-digit" });
function easternMinutes(ms: number): number { const parts = easternClock.formatToParts(new Date(ms)); const get = (t: string) => Number(parts.find(p => p.type === t)?.value ?? 0); return get("hour") * 60 + get("minute"); }
/** One /quote answer for one symbol. Rejects an error body, a different symbol and non-positive prices. */
export function parseQuote(raw: unknown, ticker: string): MarketQuote | null {
  const q = obj(raw);
  if (q.status === "error" || (typeof q.symbol === "string" && q.symbol.toUpperCase() !== ticker.toUpperCase())) return null;
  const price = n(q.close);
  // `timestamp` is the OPENING time of the day's bar; `last_quote_at` is the last quote (owner screenshot, Nov 11: "23:30 JST" after the close).
  const lastTrade = n(q.last_quote_at), seconds = lastTrade ?? n(q.timestamp);
  if (price === null || price <= 0) return null;
  const at = seconds !== null && seconds > 0 ? seconds * 1000 : Date.parse(`${String(q.datetime)}T20:00:00Z`);
  if (!Number.isFinite(at)) return null;
  const year = obj(q.fifty_two_week);
  const extPrice = n(q.extended_price), extAt = n(q.extended_timestamp);
  // A print stamped inside the regular session (owner, Nov 29: BJRI's 「After 12:59:00」 on the 13:00 half day) is the regular session's last trade,
  // not an after-hours price: it is dropped rather than labelled 「時間外」.
  const extIso = extPrice !== null && extPrice > 0 && extAt !== null && extAt > 0 ? new Date(extAt * 1000).toISOString() : null;
  const extSession = extIso === null ? null : extendedSessionAt(extIso);
  // A pre-market / after-hours price more than half away from the close is a broken print, not a move (owner, Dec 2: APLX at 22.22 against a 1.95
  // close, +1039%, was another ticker's price): it is dropped, so the row shows 「時間外 —」 rather than a false number.
  const extSane = extPrice !== null && price > 0 && Math.abs(extPrice - price) / price <= EXTENDED_MAX_MOVE;
  const extended = extIso !== null && extSession !== null && extPrice !== null && extSane
    ? { price: extPrice, change: n(q.extended_change), percentChange: n(q.extended_percent_change), asOf: extIso, session: extSession } : null;
  const positive = (x: unknown) => { const v = n(x); return v !== null && v > 0 ? v : null; };
  return {
    ticker, name: typeof q.name === "string" ? q.name : ticker, exchange: typeof q.exchange === "string" ? q.exchange : "",
    currency: typeof q.currency === "string" && /^[A-Z]{3}$/.test(q.currency) ? q.currency : "USD",
    price, change: n(q.change), percentChange: n(q.percent_change), previousClose: positive(q.previous_close),
    open: positive(q.open), high: positive(q.high), low: positive(q.low), volume: n(q.volume),
    week52Low: positive(year.low), week52High: positive(year.high), asOf: new Date(at).toISOString(), marketOpen: q.is_market_open === true, extended,
    session: typeof q.datetime === "string" && /^\d{4}-\d{2}-\d{2}/.test(q.datetime) ? q.datetime.slice(0, 10) : null,
    lastTradeAt: lastTrade !== null && lastTrade > 0 ? new Date(lastTrade * 1000).toISOString() : null,
  };
}
const easternDate = new Intl.DateTimeFormat("en-CA", { timeZone: "America/New_York", year: "numeric", month: "2-digit", day: "2-digit" });
/** Owner, Dec 15 23:30 (「市場が開いたらまず反映させるのが当たり前じゃない？」): for about a minute after the open the provider's quote is still the previous
 * session's (SPY −1.11% at 23:30:29 JST was Monday's move, while Tuesday opened +0.5%). During the regular session a quote whose session date is
 * before today's in New York is read as the close it is: the latest trade (the extended price the provider stamps after that close) against that
 * close, or no change at all when there is none, never the previous day's move. Any other quote is returned unchanged. */
export function openingQuote<Q extends Pick<MarketQuote, "price" | "change" | "percentChange" | "extended" | "session">>(quote: Q, now = Date.now()): Q {
  if (!quote.session || marketPhase(new Date(now)) !== "regular" || quote.session >= easternDate.format(new Date(now))) return quote;
  const close = quote.price, latest = quote.extended?.price ?? null;
  if (latest === null) return { ...quote, change: null, percentChange: null };
  const change = Math.round((latest - close) * 10000) / 10000;
  return { ...quote, price: latest, change, percentChange: Math.round((change / close) * 1e6) / 1e4, extended: null };
}
/** A multi-symbol /quote answer is keyed by symbol; a single-symbol answer is the quote itself. */
export function parseQuotes(raw: unknown, tickers: readonly string[]): Record<string, MarketQuote> {
  const body = obj(raw), out: Record<string, MarketQuote> = {};
  for (const ticker of tickers) {
    const one = tickers.length === 1 && "close" in body ? body : body[ticker];
    const quote = parseQuote(one, ticker);
    if (quote) out[ticker] = quote;
  }
  return out;
}
/** Bars newest-first in the answer; returned oldest-first, only well-formed ones. */
export function parseBars(raw: unknown): Bar[] {
  const body = obj(raw);
  if (body.status === "error" || !Array.isArray(body.values)) return [];
  const bars: Bar[] = [];
  for (const item of body.values) {
    const r = obj(item), open = n(r.open), high = n(r.high), low = n(r.low), close = n(r.close);
    if (typeof r.datetime !== "string" || open === null || high === null || low === null || close === null || close <= 0) continue;
    bars.push({ at: r.datetime, open, high, low, close, volume: n(r.volume) });
  }
  return bars.sort((a, b) => a.at.localeCompare(b.at));
}
/** Extra bars fetched before the visible ones, so the 75-bar moving average is already complete at the left edge of the chart. */
export const WARMUP = 74;
/** How many bars of the range are drawn (null = decided by the calendar: the last session, the last five sessions, this year). */
function visibleSize(range: ChartRange, now: number): number | null {
  const ytdDays = Math.min(260, Math.max(5, Math.ceil((now - Date.UTC(new Date(now).getUTCFullYear(), 0, 1)) / 86400000)));
  return { "1d": null, "1w": null, "1m": 23, "3m": 66, "6m": 130, ytd: null, "1y": 252, "3y": 156, "5y": 260 }[range] ?? ytdDays;
}
export function chartSpec(range: ChartRange, now = Date.now()): { interval: "5min" | "30min" | "1day" | "1week"; size: number } {
  const ytdDays = Math.min(260, Math.max(5, Math.ceil((now - Date.UTC(new Date(now).getUTCFullYear(), 0, 1)) / 86400000)));
  switch (range) {
    case "1d": return { interval: "5min", size: 400 + WARMUP };   // two sessions with pre-market and after-hours (16 hours of 5-minute bars each)
    case "1w": return { interval: "30min", size: 230 + WARMUP };
    case "ytd": return { interval: "1day", size: ytdDays + WARMUP };
    case "3y": case "5y": return { interval: "1week", size: (visibleSize(range, now) ?? 0) + WARMUP };
    default: return { interval: "1day", size: (visibleSize(range, now) ?? 0) + WARMUP };
  }
}
const day = (at: string) => at.slice(0, 10);
/** True for a bar outside the regular 9:30–16:00 session (pre-market or after-hours). `at` is New York time; a date-only `at` is never extended. */
export function isExtendedBar(b: Bar): boolean {
  if (b.at.length < 16) return false;
  const m = Number(b.at.slice(11, 13)) * 60 + Number(b.at.slice(14, 16));
  // On an early-close day (13:00) the after-hours session starts at 13:00.
  return m < 9 * 60 + 30 || m >= regularCloseMinutes(b.at.slice(0, 10));
}
/** Keeps what the range means: the last session for 1D, the last five sessions for 1W, this calendar year for YTD, otherwise the last N bars. */
export function trimBars(bars: Bar[], range: ChartRange, now = Date.now()): Bar[] {
  if (!bars.length) return bars;
  const last = bars[bars.length - 1], days = [...new Set(bars.map(b => day(b.at)))];
  // Before the market has traded much (pre-market, the first minutes), the day alone is a stub: show the previous session with it.
  // Only the regular-session bars count: a pre-market morning has dozens of extended bars and still no session to show.
  if (range === "1d") { const today = bars.filter(b => day(b.at) === day(last.at)); return today.filter(b => !isExtendedBar(b)).length < 30 && days.length > 1 ? bars.filter(b => day(b.at) >= days[days.length - 2]) : today; }
  if (range === "1w") { const keep = new Set(days.slice(-5)); return bars.filter(b => keep.has(day(b.at))); }
  if (range === "ytd") return bars.filter(b => b.at.slice(0, 4) === last.at.slice(0, 4));
  const size = visibleSize(range, now);
  return size ? bars.slice(-size) : bars;
}
/** What is drawn, and the bars before it (for the moving averages). */
export function splitBars(all: Bar[], range: ChartRange, now = Date.now()): { bars: Bar[]; before: Bar[] } {
  const bars = trimBars(all, range, now);
  return { bars, before: all.slice(0, all.length - bars.length).slice(-WARMUP) };
}
/** Simple moving averages of the close over the drawn bars, using the bars before them where needed (null where the history is too short). */
export function movingAverages(before: Bar[], bars: Bar[], periods: readonly number[]): (number | null)[][] {
  const closes = [...before, ...bars].map(b => b.close), offset = before.length;
  return periods.map(period => bars.map((_, i) => {
    const end = offset + i + 1;
    if (end < period) return null;
    let sum = 0;
    for (let k = end - period; k < end; k++) sum += closes[k];
    return sum / period;
  }));
}
export function rangeChange(bars: Bar[], previousClose: number | null, range: ChartRange) {
  if (!bars.length) return null;
  const base = range === "1d" && previousClose ? previousClose : bars[0].open > 0 && range !== "1d" ? bars[0].open : bars[0].open;
  const last = bars[bars.length - 1].close;
  if (!(base > 0)) return null;
  return { change: last - base, percent: (last / base - 1) * 100 };
}

const easternParts = new Intl.DateTimeFormat("en-US", { timeZone: "America/New_York", hourCycle: "h23", year: "numeric", month: "2-digit", day: "2-digit", hour: "2-digit", minute: "2-digit", second: "2-digit" });
/** "2026-11-09 15:55:00" in New York time (daylight saving included) as an ISO instant; "" when it is not a datetime. */
export function easternToIso(text: string): string {
  const m = text.match(/^(\d{4})-(\d{2})-(\d{2})(?:[ T](\d{2}):(\d{2})(?::(\d{2}))?)?$/);
  if (!m) return "";
  const [y, mo, d, h, mi, se] = [m[1], m[2], m[3], m[4] ?? "0", m[5] ?? "0", m[6] ?? "0"].map(Number);
  const guess = Date.UTC(y, mo - 1, d, h, mi, se);
  const seen = Object.fromEntries(easternParts.formatToParts(new Date(guess)).map(p => [p.type, Number(p.value)]));
  const offset = Date.UTC(seen.year, seen.month - 1, seen.day, seen.hour, seen.minute, seen.second) - guess;
  return new Date(guess - offset).toISOString();
}
/** FavoriteQuote (the watchlist's own contract) from a quote and the same session's 5-minute closes. */
export function toFavoriteQuote(q: MarketQuote, intraday: Bar[] = [], now = Date.now()): FavoriteQuote {
  // A pre-market / after-hours price without the provider's percentage (it sometimes leaves extended_percent_change empty) is measured from the
  // regular close itself, rather than dropped: the row lost its 「時間外」 then (owner, Nov 25: MRVL).
  let extended = q.extended ? { ...q.extended, percentChange: q.extended.percentChange ?? (q.price > 0 ? (q.extended.price - q.price) / q.price * 100 : null) } : null;
  // The provider's extended_timestamp / price can stand still for hours for some stocks while their 5-minute bars go on (owner, Nov 25: GOOGL's
  // after-hours print was three hours old while its bars ran to the minute). A newer pre-market / after-hours bar of the row's own chart is then
  // the session's price; it is the same series the chart draws, so the price and the chart's last point agree.
  const lastBar = intraday[intraday.length - 1], barIso = lastBar && isExtendedBar(lastBar) ? easternToIso(lastBar.at) : "";
  if (barIso && q.price > 0 && lastBar.close > 0 && Math.abs(lastBar.close - q.price) / q.price <= EXTENDED_MAX_MOVE && (!extended || Date.parse(barIso) > Date.parse(extended.asOf))) {
    const minutes = Number(lastBar.at.slice(11, 13)) * 60 + Number(lastBar.at.slice(14, 16));
    extended = { price: lastBar.close, change: lastBar.close - q.price, percentChange: (lastBar.close - q.price) / q.price * 100, asOf: barIso, session: minutes < 9 * 60 + 30 ? "pre" : "post" };
  }
  // A copy stored before the regular-session check (parseQuote) may still carry a print from inside the regular session: never a 時間外 price.
  if (extended) { const at = extendedSessionAt(extended.asOf); extended = at === null ? null : { ...extended, session: at }; }
  const history = intraday.map(b => ({ at: easternToIso(b.at), price: b.close })).filter(p => Number.isFinite(Date.parse(p.at)));
  return { ticker: q.ticker, price: q.price, change: q.change, percentChange: q.percentChange, currency: q.currency, asOf: q.asOf,
    session: q.marketOpen ? "regular" : "closed", delayed: false, source: "twelve-data", ...(history.length > 1 ? { history } : {}),
    ...(extended && extended.percentChange !== null && Number.isFinite(extended.percentChange) ? { extended: { price: extended.price, percentChange: extended.percentChange, asOf: extended.asOf, session: extended.session, live: extendedIsCurrent(extended, now) } } : {}) };
}

const easternDay = new Intl.DateTimeFormat("en-CA", { timeZone: "America/New_York", year: "numeric", month: "2-digit", day: "2-digit" });

const easternWeekday = new Intl.DateTimeFormat("en-US", { timeZone: "America/New_York", weekday: "short" });
/** The extended session a print's time belongs to (New York clock, NYSE calendar with its 13:00 early closes): "pre" before 09:30, "post" from the
 * regular close (16:00, or 13:00 on an early-close day) on, or null for a print stamped inside the regular session, on a weekend or on a holiday. */
export function extendedSessionAt(asOf: string): "pre" | "post" | null {
  const at = Date.parse(asOf);
  if (!Number.isFinite(at)) return null;
  const known = usMarketSession(new Date(at));
  if (known === "regular" || known === "holiday") return null;
  if (known === null && marketPhase(new Date(at)) === "regular") return null;
  if (["Sat", "Sun"].includes(easternWeekday.format(at))) return null;
  return easternMinutes(at) < 9 * 60 + 30 ? "pre" : "post";
}
/** Below this size a move prints as ±0.00% and its pre-market / after-hours line is left out everywhere (owner, Nov 28). */
export const EXTENDED_MIN_PERCENT = 0.005;
/** The pre-market / after-hours line a page may show for a quote, or null (owner, Nov 28–29). Left out: a move that rounds to ±0.00%, a print stamped
 * inside the regular session (BJRI 「After 12:59」 on the 13:00 half day), and a print older than the quote's own regular-session price (an earlier
 * day's after-hours, or a pre-market price once that day's regular session has traded). The session is re-read from the print's own time. */
export function shownExtended<E extends { price: number; percentChange: number | null; asOf: string; session: "pre" | "post" }>(
  ext: E | null | undefined, regularAsOf?: string | null): (E & { percentChange: number }) | null {
  if (!ext || !Number.isFinite(ext.price) || !(ext.price > 0)) return null;
  const percent = ext.percentChange;
  if (percent === null || !Number.isFinite(percent) || Math.abs(percent) < EXTENDED_MIN_PERCENT) return null;
  const session = extendedSessionAt(ext.asOf);
  if (session === null) return null;
  const regular = regularAsOf ? Date.parse(regularAsOf) : NaN;
  if (Number.isFinite(regular)) {
    const extDay = easternDay.format(Date.parse(ext.asOf)), regularDay = easternDay.format(regular);
    if (extDay < regularDay) return null;
    if (session === "pre" && extDay === regularDay && easternMinutes(regular) > 9 * 60 + 30) return null;
  }
  return { ...ext, session, percentChange: percent };
}
/** True while the pre-market / after-hours session the price belongs to is the one under way now (New York clock, same day). However old the print
 * (the provider's time trails the clock, and a stock can go long without a print), it is still that session's latest price, so every row of a list
 * shows 「プレ」/「アフター」 during that session (owner, Nov 18: SNDK; Nov 25: MRVL, then GOOGL with a print three hours old). */
export function extendedIsCurrent(extended: { asOf: string; session: "pre" | "post" }, now = Date.now()): boolean {
  const at = Date.parse(extended.asOf);
  if (!Number.isFinite(at) || !Number.isFinite(now) || at > now + 60_000) return false;
  return marketPhase(new Date(now)) === extended.session && easternDay.format(at) === easternDay.format(now);
}

/** `nextEarningsKnown`: the date was looked up (the site's calendar, or a provider answer read now or kept from earlier). With no date that
 * means the company has not announced one yet (未発表 / TBA); without it the date could not be read and the card shows "—" (owner, 11/26). */
export type MarketFacts = { eps: number | null; marketCap: number | null; dividendYield: number | null; nextEarnings: string | null; nextEarningsKnown?: boolean };
export type StatFacts = Omit<MarketFacts, "nextEarnings" | "nextEarningsKnown">;
/** True when the statistics carry at least one figure the card shows; an answer without any is never stored as a valid one (QA, Nov 25). */
export const hasStatFacts = (value: StatFacts | null | undefined): value is StatFacts => !!value && (value.eps !== null || value.marketCap !== null || value.dividendYield !== null);
export function parseStatistics(raw: unknown, ticker: string): StatFacts | null {
  const root = obj(raw), meta = obj(root.meta), s = obj(root.statistics);
  if (root.status === "error" || (typeof meta.symbol === "string" && meta.symbol.toUpperCase() !== ticker.toUpperCase())) return null;
  const valuations = obj(s.valuations_metrics), income = obj(obj(s.financials).income_statement), dividends = obj(s.dividends_and_splits);
  const cap = n(valuations.market_capitalization), yieldRaw = n(dividends.forward_annual_dividend_yield) ?? n(dividends.trailing_annual_dividend_yield);
  return { eps: n(income.diluted_eps_ttm), marketCap: cap !== null && cap > 0 ? cap : null,
    // The provider states the yield as a fraction (0.0006 = 0.06%).
    dividendYield: yieldRaw !== null && yieldRaw >= 0 && yieldRaw < 1 ? yieldRaw * 100 : null };
}
/** 次回決算 (owner, Dec 18: MU's card still showed 「12月17日」 after Micron's results were out). An earnings date stops being "next" at once:
 * when the site has published that company's results on it (or on the day before, for a release that lands the evening before in New
 * York), or when the day is past in New York. `today` is New York's date (newYorkDate). */
const NONE: ReadonlySet<string> = new Set();
const DAY_MS = 86_400_000;
const shiftDay = (day: string, days: number) => new Date(Date.parse(`${day}T00:00:00Z`) + days * DAY_MS).toISOString().slice(0, 10);
/** The New York calendar date of an instant (ms). */
export const newYorkDate = (at: number) => easternDay.format(at);
export const earningsDateOver = (day: string, today: string, reported: ReadonlySet<string> = NONE) =>
  day < today || reported.has(day) || reported.has(shiftDay(day, -1));
/** The New York dates on which the site published a company's earnings results (the results feed's `publicAt`). */
export function reportedDays(ticker: string, briefs: unknown): Set<string> {
  const days = new Set<string>();
  if (!Array.isArray(briefs)) return days;
  for (const item of briefs) {
    const brief = obj(item);
    // Monthly sales reports (ir-monthly-…, lib/research/earnings-results-history.ts) are not 決算.
    if (brief.ticker !== ticker || (brief.kind !== undefined && brief.kind !== "earnings") || String(brief.researchId ?? "").startsWith("ir-monthly-")) continue;
    const at = Date.parse(String(brief.publicAt ?? brief.publishedAt ?? ""));
    if (Number.isFinite(at)) days.add(newYorkDate(at));
  }
  return days;
}
/** A date the results may be published on now or within the day (today or tomorrow in New York): the facts are then asked again within
 * a minute, not in six hours, and the results feed is consulted. */
export const nextEarningsSoon = (day: string | null | undefined, now: number) => !!day && day <= shiftDay(newYorkDate(now), 1);

/** The next earnings date at or after `today` (and not already reported) from Twelve Data's /earnings answer. */
export function parseNextEarnings(raw: unknown, today: string, reported: ReadonlySet<string> = NONE): string | null {
  const list = obj(raw).earnings;
  if (!Array.isArray(list)) return null;
  const dates = list.map(item => obj(item).date).filter((d): d is string => typeof d === "string" && /^\d{4}-\d{2}-\d{2}$/.test(d) && !earningsDateOver(d, today, reported)).sort();
  return dates[0] ?? null;
}

/** "715.41 USD": one half-width space between the number and the currency. */
export const money = (value: number, currency = "USD") => `${value.toFixed(2)} ${currency}`;
export const signedMoney = (value: number, currency = "USD") => `${value < 0 ? "−" : "+"}${Math.abs(value).toFixed(2)} ${currency}`;
/** "+1.86 (+2.40%)": the amount and the percentage in one run, the way the cards show it. */
export const signedBoth = (amount: number, percent: number) => `${amount < 0 ? "−" : "+"}${Math.abs(amount).toFixed(2)} (${percent < 0 ? "−" : "+"}${Math.abs(percent).toFixed(2)}%)`;
export const signedPercent = (value: number) => `${value < 0 ? "−" : "+"}${Math.abs(value).toFixed(2)}%`;
export const plain = (value: number) => value.toFixed(2);
export function compact(value: number): string {
  const abs = Math.abs(value);
  if (abs >= 1e11) return `${(value / 1e12).toFixed(2)}T`;
  if (abs >= 1e9) return `${(value / 1e9).toFixed(1)}B`;
  if (abs >= 1e6) return `${(value / 1e6).toFixed(1)}M`;
  if (abs >= 1e3) return `${(value / 1e3).toFixed(1)}K`;
  return String(Math.round(value));
}
export const dateJa = (iso: string | null, lang: "ja" | "en" = "ja") => {
  const m = iso?.match(/^\d{4}-(\d{2})-(\d{2})$/);
  if (!m) return "—";
  return lang === "ja" ? `${Number(m[1])}月${Number(m[2])}日` : new Date(`${iso}T00:00:00Z`).toLocaleDateString("en-US", { month: "short", day: "numeric", timeZone: "UTC" });
};
/** 次回決算: the date when announced, 未発表 / TBA when the lookup found none, "—" when it could not be read. */
export const nextEarningsText = (facts: Pick<MarketFacts, "nextEarnings" | "nextEarningsKnown"> | null | undefined, lang: "ja" | "en" = "ja") =>
  facts?.nextEarnings ? dateJa(facts.nextEarnings, lang) : facts?.nextEarningsKnown ? (lang === "ja" ? "未発表" : "TBA") : "—";
/** Where the price sits in its 52-week range, 0–100. */
export function rangePosition(price: number, low: number | null, high: number | null): number | null {
  if (low === null || high === null || !(high > low)) return null;
  return Math.max(0, Math.min(100, (price - low) / (high - low) * 100));
}
export function nextEarningsFromSite(ticker: string, events: { ticker?: string; startsAt?: string; date?: string }[], today: string, reported: ReadonlySet<string> = NONE): string | null {
  const dates = events.filter(e => e.ticker === ticker).map(e => (e.date ?? e.startsAt ?? "").slice(0, 10)).filter(d => /^\d{4}-\d{2}-\d{2}$/.test(d) && !earningsDateOver(d, today, reported)).sort();
  return dates[0] ?? null;
}
/** 次回決算 as the facts answer it (loadMarketFacts): the calendar's next date that is neither past in New York nor reported, else the
 * provider's kept date under the same rule. `stored`: the provider's kept date, undefined when there is no copy. A calendar date whose
 * results are out counts as looked up, so with no later date the cell says 未発表 / TBA (nextEarningsText), not "—". */
export function nextEarningsFacts(ticker: string, events: { ticker?: string; startsAt?: string; date?: string }[], today: string, reported: ReadonlySet<string>,
  stored: string | null | undefined): Pick<MarketFacts, "nextEarnings" | "nextEarningsKnown"> {
  const own = nextEarningsFromSite(ticker, events, today, reported);
  const provider = stored && !earningsDateOver(stored, today, reported) ? stored : null;
  return { nextEarnings: own ?? provider, nextEarningsKnown: own !== null || nextEarningsFromSite(ticker, events, today) !== null || stored !== undefined };
}

/** Splits the bars the provider returned (pre-market and after-hours included) into the regular ones and the trailing extended-hours bars of the
 * last day. A bar's `at` is New York time. Nothing is invented: with no extended bars the second list is empty. */
export function splitExtendedBars(bars: Bar[]): { regular: Bar[]; extended: Bar[] } {
  if (!bars.length) return { regular: bars, extended: [] };
  const lastDay = bars[bars.length - 1].at.slice(0, 10);
  let cut = bars.length;
  while (cut > 0 && bars[cut - 1].at.slice(0, 10) === lastDay && isExtendedBar(bars[cut - 1])) cut--;
  return cut === 0 ? { regular: bars, extended: [] } : { regular: bars.slice(0, cut), extended: bars.slice(cut) };
}

/** The quotes as /api/research/market/quotes answers them (`quotes`), also drawn into a stock page's first HTML (app/research/quote/[ticker]). */
export function quoteAnswer(quotes: Record<string, MarketQuote>, history: Record<string, Bar[]> = {}) {
  return Object.fromEntries(Object.values(quotes).map(q => [q.ticker, { ...toFavoriteQuote(q, history[q.ticker]), name: q.name, exchange: q.exchange, open: q.open, high: q.high, low: q.low, previousClose: q.previousClose, volume: q.volume, week52Low: q.week52Low, week52High: q.week52High }]));
}
