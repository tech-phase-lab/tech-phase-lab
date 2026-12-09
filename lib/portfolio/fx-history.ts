import type { Holding } from "./calc.ts";

/** USD/JPY daily closes, newest first (the provider's order), shared by every reader: one series for everyone, read once in a while
 * (lib/portfolio/quotes.ts loadUsdJpyHistory), never a call per member or per holding. */
export type FxHistory = { dates: string[]; closes: number[] };

export const ISO_DAY = /^\d{4}-\d{2}-\d{2}$/;
/** How far back from a purchase day the last close may lie (a weekend, a holiday, a gap in the series); further than that is not guessed. */
const MAX_GAP_DAYS = 7;

/** Only a well-formed series is used: matching lengths, dates newest first, every close a plausible USD/JPY rate. */
export function parseFxHistory(value: unknown): FxHistory | null {
  const v = value as Partial<FxHistory> | null;
  if (!v || !Array.isArray(v.dates) || !Array.isArray(v.closes) || !v.dates.length || v.dates.length !== v.closes.length) return null;
  for (let i = 0; i < v.dates.length; i++) {
    if (typeof v.dates[i] !== "string" || !ISO_DAY.test(v.dates[i]) || !(v.closes[i] > 50 && v.closes[i] < 400)) return null;
    if (i > 0 && !(v.dates[i] < v.dates[i - 1])) return null;
  }
  return { dates: v.dates, closes: v.closes };
}

/** The USD/JPY close on `day`, or the last close before it (a weekend or holiday purchase uses the previous session's rate). null when the
 * series does not reach that far back or the nearest close is more than a week earlier. */
export function rateOn(history: FxHistory, day: string): number | null {
  if (!ISO_DAY.test(day)) return null;
  const index = history.dates.findIndex(date => date <= day);
  if (index < 0) return null;
  const gap = (Date.parse(`${day}T00:00:00Z`) - Date.parse(`${history.dates[index]}T00:00:00Z`)) / 86_400_000;
  return gap <= MAX_GAP_DAYS ? history.closes[index] : null;
}

/** Every lot with a yen rate for its yen gain: the rate the broker screen or the member gave, otherwise the USD/JPY close on the purchase day.
 * Display only: the derived rate is never written back, so the stored lot keeps what was entered. */
export function withPurchaseFx(lots: readonly Holding[], history: FxHistory | null): Holding[] {
  return lots.map(lot => {
    if (lot.avgCostFx !== undefined || lot.avgCostUsd === undefined || !lot.boughtOn || !history) return lot;
    const rate = rateOn(history, lot.boughtOn);
    return rate === null ? lot : { ...lot, avgCostFx: rate };
  });
}

/** Lots that have neither a yen rate nor a purchase day: the screen asks for the day (default today), so the yen gain is never missing. */
export const needsPurchaseDay = (lots: readonly Holding[]) => lots.filter(lot => lot.avgCostFx === undefined && lot.avgCostUsd !== undefined && !lot.boughtOn);
/** Whether the shared series has to be read at all: only when some lot's rate comes from its purchase day. */
export const usesFxHistory = (lots: readonly Holding[]) => lots.some(lot => lot.avgCostFx === undefined && lot.avgCostUsd !== undefined && !!lot.boughtOn);
