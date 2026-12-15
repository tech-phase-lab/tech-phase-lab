import { easternToIso, splitBars, WARMUP, type Bar } from "./market-quote.ts";
import { displayClock, type DisplayLang } from "./display-time.ts";

/** The market board's period buttons: the candle size and the span each one shows (owner, Nov 13). */
export type BoardPeriod = "5m" | "15m" | "1h" | "3h" | "1d" | "1w" | "1m" | "6m" | "1y" | "5y";
export const DEFAULT_PERIOD: BoardPeriod = "15m";
/** Always visible, in this order; the rest sit in the "More" pull-down. */
export const PRIMARY_PERIODS: readonly BoardPeriod[] = ["5m", "15m", "1d", "1m", "6m", "1y"];
export const OTHER_PERIODS: readonly BoardPeriod[] = ["1h", "3h", "1w", "5y"];
export const BOARD_PERIODS: readonly BoardPeriod[] = [...PRIMARY_PERIODS, ...OTHER_PERIODS];
export const isBoardPeriod = (value: unknown): value is BoardPeriod => typeof value === "string" && (BOARD_PERIODS as readonly string[]).includes(value);

export const PERIOD_LABEL: Record<BoardPeriod, { ja: string; en: string; jaNote: string; enNote: string }> = {
  "5m": { ja: "5分", en: "5m", jaNote: "5分足 ・ 直近1日", enNote: "5-min candles · last day" },
  "15m": { ja: "15分", en: "15m", jaNote: "15分足 ・ 直近5日", enNote: "15-min candles · last 5 days" },
  "1h": { ja: "1時間", en: "1h", jaNote: "1時間足 ・ 直近1ヶ月", enNote: "1-hour candles · last month" },
  "3h": { ja: "3時間", en: "3h", jaNote: "3時間足 ・ 直近3ヶ月", enNote: "3-hour candles · last 3 months" },
  "1d": { ja: "1日", en: "1D", jaNote: "日足 ・ 直近3ヶ月", enNote: "Daily candles · last 3 months" },
  "1w": { ja: "1週間", en: "1W", jaNote: "週足 ・ 直近2年", enNote: "Weekly candles · last 2 years" },
  "1m": { ja: "1ヶ月", en: "1M", jaNote: "日足 ・ 直近1ヶ月", enNote: "Daily candles · last month" },
  "6m": { ja: "6ヶ月", en: "6M", jaNote: "日足 ・ 直近6ヶ月", enNote: "Daily candles · last 6 months" },
  "1y": { ja: "1年", en: "1Y", jaNote: "日足 ・ 直近1年", enNote: "Daily candles · last year" },
  "5y": { ja: "5年", en: "5Y", jaNote: "週足 ・ 直近5年", enNote: "Weekly candles · last 5 years" },
};

/** Candles of 5 / 15 / 60 / 180 minutes carry pre-market and after-hours bars (drawn in bands) and refresh every 15 seconds; the longer ones do not. */
export const isIntradayPeriod = (period: BoardPeriod) => period === "5m" || period === "15m" || period === "1h" || period === "3h";
export const periodInterval = (period: BoardPeriod): "intraday" | "daily" | "weekly" => isIntradayPeriod(period) ? "intraday" : period === "1w" || period === "5y" ? "weekly" : "daily";

type Series = { interval: "5min" | "15min" | "30min" | "1day" | "1week"; size: number };
/** What is asked of the provider. 1h and 3h share one series of 30-minute bars (the provider has no pre-market / after-hours hourly bars), the daily periods share one, the weekly ones share one. */
export function periodSeries(period: BoardPeriod): Series {
  switch (period) {
    case "5m": return { interval: "5min", size: 400 + WARMUP };
    case "15m": return { interval: "15min", size: 330 + WARMUP };
    case "1h": case "3h": return { interval: "30min", size: 2016 + 2 * WARMUP };
    case "1w": case "5y": return { interval: "1week", size: 260 + WARMUP };
    default: return { interval: "1day", size: 252 + WARMUP };
  }
}

const minutesOf = (at: string) => Number(at.slice(11, 13)) * 60 + Number(at.slice(14, 16));
/** Pre-market (before 9:30), regular (9:30–16:00) or after-hours (16:00 on), by the bar's New York time. */
export const segmentOf = (at: string): "pre" | "regular" | "post" => at.length < 16 ? "regular" : minutesOf(at) < 570 ? "pre" : minutesOf(at) >= 960 ? "post" : "regular";
const stamp = (day: string, minutes: number) => `${day} ${String(Math.floor(minutes / 60)).padStart(2, "0")}:${String(minutes % 60).padStart(2, "0")}:00`;

/** One bar from several: open of the first, highest high, lowest low, close of the last, summed volume (unknown when none of them knew it). */
export function mergeBars(group: Bar[], at: string = group[0].at): Bar {
  const volumes = group.map(b => b.volume).filter((v): v is number => v !== null);
  return { at, open: group[0].open, high: Math.max(...group.map(b => b.high)), low: Math.min(...group.map(b => b.low)), close: group[group.length - 1].close, volume: volumes.length ? volumes.reduce((a, b) => a + b, 0) : null };
}
/** Bars cut into runs by `keyOf` (consecutive bars with the same key), each run merged in chunks of `size`. */
function chunked(bars: Bar[], size: number, keyOf: (b: Bar) => string, atOf: (chunk: Bar[]) => string): Bar[] {
  const out: Bar[] = [];
  let run: Bar[] = [], key = "";
  const flush = () => { for (let i = 0; i < run.length; i += size) { const chunk = run.slice(i, i + size); out.push(mergeBars(chunk, atOf(chunk))); } run = []; };
  for (const bar of bars) { const k = keyOf(bar); if (k !== key) { flush(); key = k; } run.push(bar); }
  flush();
  return out;
}
/** Hourly bars from 30-minute ones: the regular session in hours from 9:30 (9:30, 10:30 … 15:30), pre-market and after-hours in clock hours. */
export function hourlyBars(bars: Bar[]): Bar[] {
  const bucket = (b: Bar) => { const m = minutesOf(b.at); return segmentOf(b.at) === "regular" ? 570 + Math.floor((m - 570) / 60) * 60 : Math.floor(m / 60) * 60; };
  return chunked(bars, Infinity, b => `${b.at.slice(0, 10)}|${segmentOf(b.at)}|${bucket(b)}`, chunk => stamp(chunk[0].at.slice(0, 10), bucket(chunk[0])));
}
/** Three consecutive bars made one, within the same day and the same session part (pre-market, regular, after-hours); the last of a part may be shorter. */
export function groupBars(bars: Bar[], size = 3): Bar[] {
  return chunked(bars, size, b => `${b.at.slice(0, 10)}|${segmentOf(b.at)}`, chunk => chunk[0].at);
}

const lastDays = (bars: Bar[], days: number) => { const keep = new Set([...new Set(bars.map(b => b.at.slice(0, 10)))].slice(-days)); return bars.filter(b => keep.has(b.at.slice(0, 10))); };
const lastN = (bars: Bar[], n: number) => bars.slice(-n);
const withBefore = (all: Bar[], bars: Bar[]) => ({ bars, before: all.slice(0, all.length - bars.length).slice(-WARMUP) });

/** The drawn bars of a period (and the bars before them, for the moving averages) from the series `periodSeries` asked for. */
export function shapePeriod(period: BoardPeriod, all: Bar[], now = Date.now()): { bars: Bar[]; before: Bar[] } {
  switch (period) {
    case "5m": return splitBars(all, "1d", now);
    case "15m": return splitBars(all, "1w", now);
    case "1h": { const hourly = hourlyBars(all); return withBefore(hourly, lastDays(hourly, 22)); }
    case "3h": { const three = groupBars(hourlyBars(all), 3); return withBefore(three, lastDays(three, 63)); }
    case "1d": return withBefore(all, lastN(all, 66));
    case "1m": return withBefore(all, lastN(all, 23));
    case "6m": return withBefore(all, lastN(all, 130));
    case "1y": return withBefore(all, lastN(all, 252));
    case "1w": return withBefore(all, lastN(all, 104));
    case "5y": return withBefore(all, lastN(all, 260));
  }
}

/** The market board's chart, owner Nov 14: a high or low 3% or more away from its own bar's open / close is a bad print (SPY 15-minute lows of 691–722 against
 * closes near 750 came in the provider's data), so it is drawn cut back to the body; the vertical scale follows the cut bars. */
export const WICK_LIMIT = 0.03;
export function clampWick(bar: Bar, limit = WICK_LIMIT): Bar {
  const top = Math.max(bar.open, bar.close), bottom = Math.min(bar.open, bar.close);
  const high = bar.high >= top * (1 + limit) ? top : bar.high, low = bar.low <= bottom * (1 - limit) ? bottom : bar.low;
  return high === bar.high && low === bar.low ? bar : { ...bar, high, low };
}
export const clampWicks = (bars: Bar[], limit = WICK_LIMIT): Bar[] => bars.map(bar => clampWick(bar, limit));

/** Pre-market / after-hours stray prints (owner, Dec 10: QQQ 5分 「また壊れている」). The provider's 5-minute bar of Dec 9 16:40 New York time
 * (06:40 JST) came as open 646.14, high 657.11, low 642.525, close 657.11 on 745 shares, between bars closing at 653.01 and opening at 657.07:
 * a 14-dollar candle drawn across the whole after-hours stretch. It is only about 2% off, so the 3% rule above (WICK_LIMIT, against the bar's own
 * body) let it through. In the thin extended hours a price is checked against its neighbours instead: an open more than 1% beyond both the
 * previous bar's close and its own close (outside the path between them) is cut back to the close; a high / low more than 1% beyond the previous close, the open, the close and the
 * next open is cut back to the body. The close is never changed and no bar is left out. Only bars of the same New York day count as neighbours (the overnight gap is real). The regular session keeps the 3% rule alone; a real move survives, because its
 * open sits next to the previous close and the next bar opens where it closed. Used only for symbols with U.S. trading sessions (not FX, crypto, metals). */
export const STRAY_PRINT_LIMIT = 0.01;
/** Late-reported prints (owner, Dec 12: SPY 5分 の長い下ヒゲ). After the Dec 11 close (official close 705.29) the provider's after-hours SPY bars near 707 came
 * with lows of exactly 705.29 (16:50, 17:05, 17:10, 17:35, 17:45 ET) and 703.6517 (16:00, 16:20): trades at the closing price reported late, not the
 * after-hours market. They are only 0.2–0.5% off, inside the 1% rule. A wick is therefore also measured against how far the bars around it move: beyond
 * the neighbours by more than LATE_PRINT_BODIES times the median body (|open − close|) of up to LATE_PRINT_WINDOW bars either side in the same day and part,
 * and at least LATE_PRINT_FLOOR, it is cut back to the body. Needs four such bars; the 1% rule stays the ceiling. */
export const LATE_PRINT_BODIES = 10, LATE_PRINT_FLOOR = 0.0015, LATE_PRINT_WINDOW = 12;
function localWickLimit(bars: Bar[], k: number, limit: number): number {
  const day = bars[k].at.slice(0, 10), part = segmentOf(bars[k].at), bodies: number[] = [];
  for (let j = Math.max(0, k - LATE_PRINT_WINDOW); j <= Math.min(bars.length - 1, k + LATE_PRINT_WINDOW); j++) {
    const b = bars[j];
    if (j !== k && b.at.length >= 16 && b.at.slice(0, 10) === day && segmentOf(b.at) === part && b.close > 0) bodies.push(Math.abs(b.open - b.close) / b.close);
  }
  if (bodies.length < 4) return limit;
  bodies.sort((a, b) => a - b);
  const mid = bodies.length >> 1, median = bodies.length % 2 ? bodies[mid] : (bodies[mid - 1] + bodies[mid]) / 2;
  return Math.min(limit, Math.max(LATE_PRINT_FLOOR, LATE_PRINT_BODIES * median));
}
export function clampStrayPrints(bars: Bar[], limit = STRAY_PRINT_LIMIT): Bar[] {
  return bars.map((bar, k) => {
    if (bar.at.length < 16 || segmentOf(bar.at) === "regular") return bar;
    const sameDay = (other: Bar | undefined) => other && other.at.slice(0, 10) === bar.at.slice(0, 10) ? other : undefined;
    const prev = sameDay(bars[k - 1])?.close, next = sameDay(bars[k + 1])?.open;
    const open = prev !== undefined && (bar.open < Math.min(prev, bar.close) * (1 - limit) || bar.open > Math.max(prev, bar.close) * (1 + limit)) ? bar.close : bar.open;
    const refs = [open, bar.close, ...(prev === undefined ? [] : [prev]), ...(next === undefined ? [] : [next])];
    const top = Math.max(open, bar.close), bottom = Math.min(open, bar.close);
    const wick = localWickLimit(bars, k, limit);
    const high = bar.high > Math.max(...refs) * (1 + wick) ? top : bar.high, low = bar.low < Math.min(...refs) * (1 - wick) ? bottom : bar.low;
    return open === bar.open && high === bar.high && low === bar.low ? bar : { ...bar, open, high, low };
  });
}

/** The board's 15-minute chart: the latest trading day only (pre-market from 4:00, the session from 9:30, after-hours 16:00–20:00, New York time), which on a
 * weekend or a holiday is the last day that traded. While the new day has only pre-market bars, the previous day is kept in front of them (no near-empty chart).
 * The dropped bars move to `before`, so the moving averages run on. */
export function latestTradingDay(bars: Bar[], before: Bar[] = []): { bars: Bar[]; before: Bar[] } {
  if (!bars.length) return { bars, before };
  const days = [...new Set(bars.map(b => b.at.slice(0, 10)))];
  let keep = days.length - 1;
  const today = bars.filter(b => b.at.slice(0, 10) === days[keep]);
  if (keep > 0 && (today.length < 2 || today.every(b => segmentOf(b.at) === "pre"))) keep--;
  const cut = bars.findIndex(b => b.at.slice(0, 10) >= days[keep]);
  return { bars: bars.slice(cut), before: [...before, ...bars.slice(0, cut)].slice(-WARMUP) };
}

/** What a chart draws of a period's series, shared by the market board and the stock pages (owner, Nov 14 / Nov 15): the 15-minute chart is the latest
 * trading day only, and on every intraday chart (5 minutes to 3 hours) the bad prints are cut back to the bar's body. Daily, weekly and year-to-date
 * series are drawn as they come (the same object, so a zoomed chart keeps its view). `sessions`: the symbol trades in U.S. sessions (stocks, ETFs), so
 * stray pre-market / after-hours prints are cut back too (clampStrayPrints); false for FX, crypto and metals, which trade around the clock. */
export function drawnSeries<T extends { bars: Bar[]; before: Bar[] }>(period: BoardPeriod | "ytd", series: T, sessions = true): { bars: Bar[]; before: Bar[] } {
  const set = period === "15m" ? latestTradingDay(series.bars, series.before) : series;
  return period !== "ytd" && isIntradayPeriod(period) ? { bars: clampWicks(sessions ? clampStrayPrints(set.bars) : set.bars), before: set.before } : set;
}
/** The period charts that mark where pre-market, the session and after-hours begin instead of evenly spaced times (owner, Nov 14 for 15 minutes; Dec 10
 * for 5 minutes, whose evenly spaced 「12/10 06:50」 was the last time under the chart while the bars on the right were 12/10 18:00 JST pre-market). */
export const sessionTickPeriod = (period: string) => period === "5m" || period === "15m";

const SEGMENT_START = { pre: 240, regular: 570, post: 960 } as const;
/** Where each part of a day begins (pre-market, session, after-hours) and its nominal start in the site's zone: in Japan time 18:00 / 23:30 / 06:00 in winter,
 * 17:00 / 22:30 / 05:00 in summer (worked out from New York time); on the English site U.S. Eastern 04:00 / 09:30 / 16:00 all year (owner, Nov 17).
 * `previous` is the bar just before the first one, so a view that starts mid-part gets no tick there. */
export function sessionTicks(bars: Bar[], previous?: Bar, lang: DisplayLang = "ja"): { index: number; label: string }[] {
  const out: { index: number; label: string }[] = [];
  bars.forEach((bar, k) => {
    if (bar.at.length < 16) return;
    const prev = k ? bars[k - 1] : previous, segment = segmentOf(bar.at);
    if (prev && prev.at.slice(0, 10) === bar.at.slice(0, 10) && segmentOf(prev.at) === segment) return;
    const iso = easternToIso(stamp(bar.at.slice(0, 10), SEGMENT_START[segment]));
    if (iso) out.push({ index: k, label: displayClock(iso, lang) });
  });
  return out;
}

/** The session times that fit under the chart (at least `gap` apart in the 390-wide frame). When two are too close the later one stays (owner, Dec 10:
 * on QQQ 5分 a short after-hours run pushed out the 12/10 18:00 time where the プレ band starts, so the band again read as that morning's after-hours). */
export function spacedTicks<T extends { index: number }>(ticks: T[], step: number, gap = 34): T[] {
  return ticks.filter((tick, k) => k === ticks.length - 1 || step * (ticks[k + 1].index - tick.index) >= gap);
}

/** The band of the extended hours under way: only while it is pre-market or after-hours now (`phase`), over the trailing bars of that part on the right
 * (`from` = their first index; `from` = bars.length when none has come yet, so the chart keeps an empty stretch for it). Otherwise no band and no word. */
export function liveBand(bars: Bar[], phase: string, ja: boolean): { from: number; label: string } | null {
  if (phase !== "pre" && phase !== "post") return null;
  const want = phase === "pre" ? "pre" : "post", lastDay = bars.length ? bars[bars.length - 1].at.slice(0, 10) : "";
  let from = bars.length;
  while (from > 0 && bars[from - 1].at.length >= 16 && bars[from - 1].at.slice(0, 10) === lastDay && segmentOf(bars[from - 1].at) === want) from--;
  return { from, label: phase === "pre" ? (ja ? "プレ" : "Pre") : (ja ? "アフター" : "After") };
}

/** Today's pre-market bars once the session has opened (prod check, Dec 15, owner: 「プレの範囲おかしくない？」): during the session and
 * after-hours the pre-market part of the latest day gets the same faint band and one word as the part under way, from its first bar to the
 * session's first bar. `to` is the index after the last pre-market bar. null outside the session / after-hours (pre-market itself is the live
 * band) or when the latest day has no pre-market bar. */
export function preBand(bars: Bar[], phase: string, ja: boolean): { from: number; to: number; label: string } | null {
  if (phase !== "regular" && phase !== "post") return null;
  const lastDay = bars.length ? bars[bars.length - 1].at.slice(0, 10) : "";
  let from = -1, to = -1;
  bars.forEach((bar, k) => { if (bar.at.length >= 16 && bar.at.slice(0, 10) === lastDay && segmentOf(bar.at) === "pre") { if (from < 0) from = k; to = k + 1; } });
  return from < 0 ? null : { from, to, label: ja ? "プレ" : "Pre" };
}

/** The bar length (minutes) of the stock pages' intraday periods whose live band is drawn to the clock (bandSlots); null for the others. */
export const bandBarMinutes = (period: string): number | null => period === "5m" ? 5 : period === "15m" ? 15 : period === "1h" ? 60 : null;
const newYorkClock = new Intl.DateTimeFormat("en-US", { timeZone: "America/New_York", year: "numeric", month: "2-digit", day: "2-digit", hour: "2-digit", minute: "2-digit", hourCycle: "h23" });
/** Where the live band's bars stand on the clock (owner, Dec 14: 「プレの範囲おかしくない？」). A thin stock trades only now and then before the open
 * (CRDO, Dec 14: 15-minute bars at 04:30 and 07:00 New York time only, at 08:51), so one slot per bar squeezed nearly five hours of pre-market into
 * two candles at the right edge, under 「18:00」. Each bar of the part under way gets the slot of its own time, counted in `size`-minute steps from
 * the part's start (04:00 New York time for pre-market, 16:00 for after-hours; 18:00 / 06:00 JST in winter, 17:00 / 05:00 in summer), and `now` is
 * the slot of the current time, so the band runs from the part's start to now. `rel[i]` is the slot of bars[from + i]. null when the band's bars
 * are not today's in New York (the band is then drawn as before). */
export function bandSlots(bars: Bar[], from: number, phase: string, at: number, size: number): { rel: number[]; now: number } | null {
  if (phase !== "pre" && phase !== "post" || !(size > 0) || !Number.isFinite(at)) return null;
  const p = Object.fromEntries(newYorkClock.formatToParts(new Date(at)).map(part => [part.type, part.value]));
  const today = `${p.year}-${p.month}-${p.day}`, start = SEGMENT_START[phase === "pre" ? "pre" : "post"];
  const nowMinutes = Number(p.hour) * 60 + Number(p.minute);
  const tail = bars.slice(from);
  if (tail.some(bar => bar.at.slice(0, 10) !== today)) return null;
  const rel: number[] = [];
  for (const bar of tail) rel.push(Math.max(rel.length ? rel[rel.length - 1] + 1 : 0, Math.floor((minutesOf(bar.at) - start) / size)));
  return { rel, now: Math.max(0, Math.floor((nowMinutes - start) / size)) };
}

/** The lowest drawn height (in the chart's 390-wide frame) of a bar that has any volume, so a pre-market / after-hours bar stays visible next to the session. */
export const VOLUME_FLOOR = 1.5;
/** The volume row of a chart, one entry per bar (owner, Nov 15: the row must run under the whole chart, not only under the session).
 * The provider's pre-market / after-hours 15-minute bars do carry volume, but a few hundred shares at most against the session's millions
 * (MSFT, Nov 9: 0–358 shares a bar before 9:30, 0–260 after 16:00, 0.25–10 million in the session), so on a linear scale they were 0px tall.
 * Heights stay true to the provider's figures (nothing is made up: a bar with no volume has no height); a bar with some volume is at least
 * VOLUME_FLOOR tall, and pre-market / after-hours bars are marked `extended` so they are drawn muted. The chart also draws a faint baseline
 * across the full width, so stretches of zero volume still read as one row. */
export function volumeBars(bars: Bar[], height: number): { height: number; extended: boolean }[] {
  const max = Math.max(1, ...bars.map(bar => bar.volume ?? 0));
  return bars.map(bar => {
    const volume = bar.volume ?? 0;
    return { height: volume > 0 ? Math.max(VOLUME_FLOOR, volume / max * height) : 0, extended: segmentOf(bar.at) !== "regular" };
  });
}

/** The chart's right-axis numbers (owner, Dec 6: ドル円 read 「161」「161」「161」, ユーロ円 「174」 on every line). The old rule gave a price of 100 or more no
 * decimals whatever the span, so four grid lines 0.03 yen apart all printed the same. The number of decimals now follows the gap between two grid
 * lines (`span` / 4): at least the old count, and enough that neighbouring lines differ (at most 6). Wide spans print exactly as before. */
export function axisFormatter(span: number): (value: number) => string {
  const gap = span / 4;
  const need = gap > 0 && Number.isFinite(gap) ? Math.min(6, Math.max(0, Math.ceil(-Math.log10(gap)))) : 0;
  return (value: number) => {
    const a = Math.abs(value);
    if (a >= 10000) {
      const thousands = value >= 100000 ? 0 : 1;
      if (gap >= 10 ** (3 - thousands)) return `${(value / 1000).toFixed(thousands)}K`;
      return value.toFixed(need);
    }
    return value.toFixed(Math.max(a >= 100 ? 0 : a >= 10 ? 2 : 4, need));
  };
}

/** The マーケット snapshot's first charts keyed as the chart store keys them (`<id>:15m`), or null without a usable one. The store starts with them,
 * so the server's first HTML already draws the chart instead of 「チャートを読み込み中…」 until the script runs (startup-followup, Dec 9). */
export function firstCharts(snapshot: { charts: Record<string, { bars: Bar[]; before: Bar[] }> } | null): Record<string, { bars: Bar[]; before: Bar[] }> | null {
  if (!snapshot) return null;
  const entries = Object.entries(snapshot.charts).filter(([, series]) => Array.isArray(series?.bars) && series.bars.length >= 2).map(([id, series]) => [`${id}:${DEFAULT_PERIOD}`, { bars: series.bars, before: series.before ?? [] }] as const);
  return entries.length ? Object.fromEntries(entries) : null;
}

/** How many of the newest bars an intraday chart (5 minutes to 3 hours, every market) opens on (owner, Dec 10: 「そもそも最初細かすぎる、もう少しズームしていい」).
 * 66 five-minute bars are about five and a half hours; each candle is then about 3 px wide on a 375 px phone. Older bars stay one pinch or 「全体」 away. */
export const INITIAL_INTRADAY_BARS = 66;
export function initialWindow(total: number, interval: "intraday" | "daily" | "weekly"): { start: number; len: number } {
  const len = interval === "intraday" ? Math.min(total, INITIAL_INTRADAY_BARS) : total;
  return { start: total - len, len };
}
/** The least height of a candle's body in the chart's 390-wide frame (owner, Dec 10: 「こんな点じゃだめ、ローソク足だよ？」): a one-trade pre-market /
 * after-hours bar (open = high = low = close) is drawn as a small candle as wide as the others, not as a dash. */
export const MIN_BODY = 3;
