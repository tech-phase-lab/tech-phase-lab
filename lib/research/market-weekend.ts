import type { Bar } from "./market-quote.ts";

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
 * Crypto trades through the weekend and keeps all its bars. */
const CRYPTO = new Set(["BTC/USD", "ETH/USD", "SOL/USD", "XRP/USD"]);

/** When a symbol opens again on Sunday (minutes after midnight, New York time), or null when it trades through the weekend (crypto, stocks are not
 * concerned: they have no weekend bars). FX: 17:00. Metals and oil: 18:00 (the provider's gold and silver bars stay flat until then, Nov 29). */
export function weekendReopen(symbol: string): number | null {
  if (!symbol.includes("/") || CRYPTO.has(symbol)) return null;
  return /^(XAU|XAG|XPT|XCU|WTI)\//.test(symbol) ? 18 * 60 : 17 * 60;
}

/** True for a bar stamped (New York time, "YYYY-MM-DD HH:MM:SS") inside the weekend closure: Friday from 17:00, Saturday, Sunday before `reopen`.
 * A date-only (daily / weekly) bar is never one. */
export function inWeekendClosure(at: string, reopen: number): boolean {
  if (at.length < 16) return false;
  const weekday = new Date(Date.UTC(Number(at.slice(0, 4)), Number(at.slice(5, 7)) - 1, Number(at.slice(8, 10)))).getUTCDay();
  const minutes = Number(at.slice(11, 13)) * 60 + Number(at.slice(14, 16));
  return weekday === 6 || (weekday === 5 && minutes >= 17 * 60) || (weekday === 0 && minutes < reopen);
}

/** The bars of a series without the closed weekend hours (FX and metals); every other series is returned as it is. */
export function withoutWeekendBars(symbol: string, bars: Bar[]): Bar[] {
  const reopen = weekendReopen(symbol);
  return reopen === null ? bars : bars.filter(bar => !inWeekendClosure(bar.at, reopen));
}

/** The time zone to ask an intraday series of a currency pair, metal or crypto in: New York, the zone the charts read (stocks already come in it).
 * Daily and weekly bars carry dates only and are asked as before. */
export function seriesTimezone(symbol: string, interval: string): { timezone?: "America/New_York" } {
  return symbol.includes("/") && /min$|h$/.test(interval) ? { timezone: "America/New_York" } : {};
}
