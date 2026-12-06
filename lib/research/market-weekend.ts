import { easternToIso, type Bar, type MarketQuote } from "./market-quote.ts";

/** Currency pairs, metals and crypto on the market board (owner, Dec 6: ドル円 15分 with long wicks and 「161」 on every axis label, 金・銀 5分 a solid
 * block of red / green candles at 3790–3791 with ±0.00%).
 *
 * 1. Times. Twelve Data stamps a currency pair or a metal in its "exchange" zone, which for Forex is Sydney (UTC+11 in December), and crypto in UTC,
 *    while every chart reads a bar's time as New York time (stocks come in New York time). USD/JPY's 15-minute bar of 04:45 UTC on Dec 6 came as
 *    "2026-12-06 15:45:00", and the Japanese chart wrote it as 12/7 05:45 instead of 12/6 13:45. These series are now asked in New York time.
 * 2. The weekend. Spot FX and metals close on Friday at 17:00 New York time and open again on Sunday evening, but the provider keeps sending bars
 *    for the closed hours: a flat line with a few hundredths of noise (XAU/USD 3790.39–3790.62 from Fri 17:00 on Dec 4; USD/JPY bodies of 0.003 yen
 *    inside 0.012-yen ranges). Drawn as the newest day, they filled the chart: the scale zoomed in on the noise, so the wicks looked long and the
 *    axis rounded to one number. Those bars are left out, so the chart shows the last session (Friday) until the market opens again.
 * Crypto trades through the weekend and keeps all its bars. COMEX copper ("HG1") is stamped in Sydney time too and is treated the same way. */
const CRYPTO = new Set(["BTC/USD", "ETH/USD", "SOL/USD", "XRP/USD"]);

/** When a symbol opens again on Sunday (minutes after midnight, New York time), or null when it trades through the weekend (crypto; stocks are not
 * concerned: they have no weekend bars). Every one closes on Friday at 17:00. Read from the provider's own 15-minute bars (New York time):
 * - FX (USD/JPY, EUR/JPY, EUR/USD, GBP/USD): 17:00. The bars never stop; Friday 17:00 to Sunday 17:00 they only carry noise.
 * - Gold, silver, platinum (XAU/XAG/XPT): 18:00. Flat bars all weekend (XAU 3532.75–3533.21 on Sunday Nov 22 until 17:45), the first real move at
 *   18:00 (XAU 3533 → 3569 on Nov 22, 3654 → 3693 on Nov 29; XPT 1305 → 1316 on Nov 22).
 * - Copper (COMEX, "HG1"; the board's XCU/USD reads it) and WTI oil: 18:00. A few stray bars after Friday 17:00 and from Sunday 17:00 / 17:30 at
 *   Friday's level, the first real move at 18:00 (WTI 83.72 → 83.00, HG1 5.47 → 5.56 on Nov 22). */
export function weekendReopen(symbol: string): number | null {
  if (symbol === "HG1") return 18 * 60;
  if (!symbol.includes("/") || CRYPTO.has(symbol)) return null;
  return /^(XAU|XAG|XPT|XPD|XCU|WTI)\//.test(symbol) ? 18 * 60 : 17 * 60;
}

/** True for a bar stamped (New York time, "YYYY-MM-DD HH:MM:SS") inside the weekend closure: Friday from 17:00, Saturday, Sunday before `reopen`.
 * A date-only (daily / weekly) bar is never one. */
export function inWeekendClosure(at: string, reopen: number): boolean {
  if (at.length < 16) return false;
  const weekday = new Date(Date.UTC(Number(at.slice(0, 4)), Number(at.slice(5, 7)) - 1, Number(at.slice(8, 10)))).getUTCDay();
  const minutes = Number(at.slice(11, 13)) * 60 + Number(at.slice(14, 16));
  return weekday === 6 || (weekday === 5 && minutes >= 17 * 60) || (weekday === 0 && minutes < reopen);
}

const weekdayOf = (date: string) => new Date(Date.UTC(Number(date.slice(0, 4)), Number(date.slice(5, 7)) - 1, Number(date.slice(8, 10)))).getUTCDay();
/** The bars of a series without the closed weekend hours (FX and metals); every other series is returned as it is. Daily bars (`interval` "1day")
 * also lose the Sunday-dated bar: the provider's day ends at 15:00 New York time, so its Sunday bar holds the closed hours only (XAU/USD Dec 6:
 * 3790.39–3790.62, owner Dec 6). Weekly bars are dated Mondays and kept. */
export function withoutWeekendBars(symbol: string, bars: Bar[], interval = ""): Bar[] {
  const reopen = weekendReopen(symbol);
  if (reopen === null) return bars;
  return bars.filter(bar => bar.at.length < 16 ? !(interval === "1day" && weekdayOf(bar.at) === 0) : !inWeekendClosure(bar.at, reopen));
}

const newYorkClock = new Intl.DateTimeFormat("en-CA", { timeZone: "America/New_York", hourCycle: "h23", year: "numeric", month: "2-digit", day: "2-digit", hour: "2-digit", minute: "2-digit" });
/** "YYYY-MM-DD HH:MM:00", New York time. */
export function newYorkStamp(now: number): string {
  const p = Object.fromEntries(newYorkClock.formatToParts(new Date(now)).map(part => [part.type, part.value]));
  return `${p.year}-${p.month}-${p.day} ${p.hour}:${p.minute}:00`;
}
/** True while `symbol` (FX or a metal) is in its weekend closure now. The provider's is_market_open is not used: it answered true on Sunday, Dec 6. */
export function weekendClosedNow(symbol: string, now: number): boolean {
  const reopen = weekendReopen(symbol);
  return reopen !== null && inWeekendClosure(newYorkStamp(now), reopen);
}
const shiftDay = (date: string, days: number) => new Date(Date.UTC(Number(date.slice(0, 4)), Number(date.slice(5, 7)) - 1, Number(date.slice(8, 10)) + days)).toISOString().slice(0, 10);

/** Owner, Dec 6 (「土日は金曜の値動きを出してください。株価カードと同じく、最後に取引があった日の終値と、その前の取引日の終値を比べる形で」):
 * while FX or a metal is closed for the weekend, its quote is Friday's: the price is Friday's close (the last bar before 17:00 New York time), the
 * change runs from Thursday's close (the last bar before Thursday 17:00), and open / high / low are Friday's session (Thursday 17:00 to Friday
 * 17:00, the way these markets count a day). `bars`: the symbol's intraday bars in New York time. null when the bars do not reach both closes
 * (the provider's own quote is then kept). */
export function weekendQuote(quote: MarketQuote, symbol: string, bars: Bar[], now: number): MarketQuote | null {
  if (!weekendClosedNow(symbol, now)) return null;
  const today = newYorkStamp(now).slice(0, 10), back = { 5: 0, 6: 1, 0: 2 }[weekdayOf(today)];
  if (back === undefined) return null;
  const friday = shiftDay(today, -back), thursday = shiftDay(friday, -1);
  const kept = withoutWeekendBars(symbol, bars).filter(bar => bar.at.length >= 16).sort((a, b) => a.at.localeCompare(b.at));
  const before = (stamp: string) => { for (let k = kept.length - 1; k >= 0; k--) if (kept[k].at < stamp) return kept[k]; return null; };
  const close = before(`${friday} 17:00:00`), previous = before(`${thursday} 17:00:00`);
  const session = kept.filter(bar => bar.at >= `${thursday} 17:00:00` && bar.at < `${friday} 17:00:00`);
  if (!close || !previous || !session.length || close.at.slice(0, 10) !== friday || previous.at.slice(0, 10) !== thursday || !(previous.close > 0)) return null;
  const asOf = easternToIso(`${friday} 17:00:00`);
  return { ...quote, price: close.close, change: close.close - previous.close, percentChange: (close.close / previous.close - 1) * 100, previousClose: previous.close,
    open: session[0].open, high: Math.max(...session.map(bar => bar.high)), low: Math.min(...session.map(bar => bar.low)), asOf, marketOpen: false, extended: null,
    session: friday, lastTradeAt: asOf };
}

/** The time zone to ask an intraday series of a currency pair, metal or crypto in: New York, the zone the charts read (stocks already come in it).
 * Daily and weekly bars carry dates only and are asked as before. */
export function seriesTimezone(symbol: string, interval: string): { timezone?: "America/New_York" } {
  return (symbol.includes("/") || symbol === "HG1") && /min$|h$/.test(interval) ? { timezone: "America/New_York" } : {};
}

/** Daily and weekly bars of FX and metals by the New York session (owner, Dec 6: the 1日 panel closed at 3,791 while the header said $3,792).
 * The provider's own day ends at 15:00 New York time (20:00 UTC: its XAU/USD bar of Dec 4 closed at 3784.24, the 14:00–15:00 close), so its
 * Saturday-dated bar held Friday's last two hours and then the closed hours, and its weekly bar closed on a Sunday value (XAU/USD week of
 * Nov 30: 3790.44 against Friday's 3792.39; USD/JPY 160.698 against 160.717). These markets count a day from 17:00 to 17:00: Thursday 17:00 to
 * Friday 17:00 is Friday's bar, so Friday's bar closes at Friday's close, the price the header shows over the weekend.
 * Built from the provider's 2-hour bars in New York time, which start on odd hours (15:00–17:00, 17:00–19:00), so no bar straddles 17:00. */
const naive = (at: string) => Date.UTC(Number(at.slice(0, 4)), Number(at.slice(5, 7)) - 1, Number(at.slice(8, 10)), Number(at.slice(11, 13)), Number(at.slice(14, 16)));
const naiveStamp = (ms: number) => new Date(ms).toISOString().replace("T", " ").slice(0, 19);
/** The session date (New York) a bar starting at `at` belongs to: the next day from 17:00. */
export const sessionDate = (at: string) => naiveStamp(naive(at) + 7 * 3600_000).slice(0, 10);
/** One bar per New York session (dated by the day it ends), from 2-hour bars in New York time. A bar lying wholly inside the weekend closure is
 * left out (Sunday's 17:00–19:00 bar of a metal, which opens at 18:00, is kept: it belongs to Monday). No Saturday or Sunday session remains. */
export function sessionBars(symbol: string, twoHour: Bar[]): Bar[] {
  const reopen = weekendReopen(symbol);
  const kept = [...twoHour].filter(bar => bar.at.length >= 16).sort((a, b) => a.at.localeCompare(b.at))
    .filter(bar => reopen === null || !(inWeekendClosure(bar.at, reopen) && inWeekendClosure(naiveStamp(naive(bar.at) + 119 * 60_000), reopen)));
  const out: Bar[] = [];
  let day = "", group: Bar[] = [];
  const flush = () => {
    if (!group.length || [0, 6].includes(weekdayOf(day))) { group = []; return; }
    const volumes = group.map(bar => bar.volume).filter((v): v is number => v !== null);
    out.push({ at: day, open: group[0].open, high: Math.max(...group.map(bar => bar.high)), low: Math.min(...group.map(bar => bar.low)), close: group[group.length - 1].close, volume: volumes.length ? volumes.reduce((a, b) => a + b, 0) : null });
    group = [];
  };
  for (const bar of kept) { const d = sessionDate(bar.at); if (d !== day) { flush(); day = d; } group.push(bar); }
  flush();
  return out;
}
/** Weekly bars (dated Monday, as the provider dates them) from the sessions: a week the sessions cover whole is rebuilt from them (it closes at
 * Friday's close); an older week the 2-hour history does not reach keeps the provider's bar. */
export function sessionWeeks(sessions: Bar[], providerWeeks: Bar[]): Bar[] {
  if (!sessions.length) return providerWeeks;
  const monday = (date: string) => shiftDay(date, -((weekdayOf(date) + 6) % 7));
  const first = sessions[0].at, firstWhole = weekdayOf(first) === 1 ? first : shiftDay(monday(first), 7);
  const weeks = new Map<string, Bar[]>();
  for (const bar of sessions) { const key = monday(bar.at); if (key >= firstWhole) weeks.set(key, [...(weeks.get(key) ?? []), bar]); }
  const built = [...weeks].map(([at, group]) => {
    const volumes = group.map(bar => bar.volume).filter((v): v is number => v !== null);
    return { at, open: group[0].open, high: Math.max(...group.map(bar => bar.high)), low: Math.min(...group.map(bar => bar.low)), close: group[group.length - 1].close, volume: volumes.length ? volumes.reduce((a, b) => a + b, 0) : null };
  });
  return [...providerWeeks.filter(bar => bar.at < firstWhole), ...built].sort((a, b) => a.at.localeCompare(b.at));
}
/** How many pages of 5,000 2-hour bars cover `count` daily or weekly bars (a week holds 84 two-hour bars, closed hours included), at most 6. */
export const twoHourPages = (interval: "1day" | "1week", count: number) => Math.min(6, Math.max(1, Math.ceil((interval === "1week" ? count * 84 : Math.ceil(count * 7 / 5) * 12 + 48) / 5000)));
