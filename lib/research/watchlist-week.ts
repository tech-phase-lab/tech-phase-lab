import type { StockReturns } from "./theme-ranking.ts";
import { recapWindow } from "./stock-notebook.ts";

/** 銘柄手帳 weekly moves: every stock on the list, ranked by its one-week price change, news or no news. */
export type WeekMover = { ticker: string; change: number };
export type WeekSummary = { up: number; down: number; flat: number; covered: number; missing: number; ranked: WeekMover[] };

export function weekSummary(stocks: readonly StockReturns[], tickers: readonly string[]): WeekSummary {
  const wanted = new Set(tickers);
  const ranked: WeekMover[] = [];
  for (const stock of stocks) {
    const change = stock.returns["1w"];
    if (wanted.has(stock.ticker) && typeof change === "number" && Number.isFinite(change)) ranked.push({ ticker: stock.ticker, change });
  }
  ranked.sort((a, b) => b.change - a.change);
  const up = ranked.filter(item => item.change > 0.005).length, down = ranked.filter(item => item.change < -0.005).length;
  return { up, down, flat: ranked.length - up - down, covered: ranked.length, missing: wanted.size - ranked.length, ranked };
}

/** One trading day's close (YYYY-MM-DD, the exchange's own date). */
export type DailyClose = { date: string; close: number };
/** How many of the newest daily closes are kept per ticker: two full weeks with holidays to spare. */
export const WEEK_BARS = 12;

const JST_OFFSET_MS = 9 * 3_600_000;
const isoDay = (instant: number) => new Date(instant).toISOString().slice(0, 10);
/** Monday and Friday (YYYY-MM-DD) of the week the notebook shows at `now` (recapWindow: the week that just ended on Monday and Tuesday in
 * Japan, this week from Wednesday). U.S. trading dates share the calendar date of the Japanese Monday-to-Friday the label shows. */
export function weekBounds(now: number): { monday: string; friday: string } {
  const { from } = recapWindow(now);
  return { monday: isoDay(from + JST_OFFSET_MS), friday: isoDay(from + JST_OFFSET_MS + 4 * 86_400_000) };
}

/** The week's move (percent): the last close inside Monday-Friday against the last close before that Monday, so a holiday or a
 * half-finished week is measured from the previous week's final close (Nov 29: the five-bars-back reading started from the Thursday
 * before the week on Thanksgiving week). `bars` is newest first. null when the week has no close yet or the base is missing. */
export function weekChange(bars: readonly DailyClose[], monday: string, friday: string): { change: number; base: string; end: string } | null {
  const end = bars.find(bar => bar.date <= friday);
  const base = bars.find(bar => bar.date < monday);
  if (!end || !base || end.date < monday) return null;
  if (!(Number.isFinite(end.close) && Number.isFinite(base.close) && base.close > 0)) return null;
  return { change: (end.close / base.close - 1) * 100, base: base.date, end: end.date };
}

export const TICKER_PATTERN = /^[A-Z][A-Z0-9.-]{0,14}$/;
export const WEEK_TICKER_LIMIT = 100;
/** The query list is cleaned the same way on the server and in tests: valid, unique, sorted, capped. */
export function cleanTickers(raw: string | null): string[] {
  return [...new Set((raw ?? "").split(",").map(item => item.trim().toUpperCase()).filter(item => TICKER_PATTERN.test(item)))].sort().slice(0, WEEK_TICKER_LIMIT);
}
/** A tile's percent at one decimal; the sign follows the rounded figure, so a move under 0.05% reads 0.0% with no sign (not "−0.0%"). */
export function tilePercent(value: number): string {
  const shown = Number(value.toFixed(1));
  return `${shown > 0 ? "+" : shown < 0 ? "−" : ""}${Math.abs(shown).toFixed(1)}%`;
}
/** The tile's colour: up, down, or flat when it rounds to 0.0%. */
export function tileDirection(value: number): "up" | "down" | "flat" {
  const shown = Number(value.toFixed(1));
  return shown > 0 ? "up" : shown < 0 ? "down" : "flat";
}
export const signedPercent = (value: number) => `${value > 0 ? "+" : value < 0 ? "−" : ""}${Math.abs(value).toFixed(2)}%`;
