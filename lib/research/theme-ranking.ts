import { THEMES, type GroupId, type ThemeDefinition } from "./theme-definitions.ts";

export type Period = "1d" | "1w" | "1m" | "3m" | "6m" | "ytd" | "1y";
export const PERIODS: readonly Period[] = ["1d", "1w", "1m", "3m", "6m", "ytd", "1y"];
/** Trading-day look-backs: yesterday, one week, one month, three months, six months, one year. "ytd" is measured from the last close of
 * the previous calendar year (owner, Nov 10), so it has no fixed length here. */
export const PERIOD_DAYS: Record<Exclude<Period, "ytd">, number> = { "1d": 1, "1w": 5, "1m": 21, "3m": 63, "6m": 126, "1y": 252 };

/** One stock's daily closes, newest first, as the price source returns them; `dates` (same order, YYYY-MM-DD) lets "ytd" find the year end. */
export type CloseSeries = { ticker: string; closes: number[]; asOf: string; dates?: string[] };
export type StockReturns = { ticker: string; returns: Partial<Record<Period, number>> };

/** Percent change from the close `days` trading days back to the latest close; null when the history is too short. */
export function periodReturn(closes: readonly number[], days: number): number | null {
  if (closes.length <= days) return null;
  const latest = closes[0], base = closes[days];
  return Number.isFinite(latest) && Number.isFinite(base) && base > 0 ? (latest / base - 1) * 100 : null;
}

/** Percent change from the last close of the previous calendar year; null without that close in the history. */
export function yearToDateReturn(closes: readonly number[], dates: readonly string[] | undefined): number | null {
  if (!dates || dates.length !== closes.length || !closes.length) return null;
  const year = dates[0].slice(0, 4);
  const index = dates.findIndex(date => date.slice(0, 4) < year);
  if (index <= 0) return null;
  const latest = closes[0], base = closes[index];
  return Number.isFinite(latest) && Number.isFinite(base) && base > 0 ? (latest / base - 1) * 100 : null;
}

/**
 * Corporate actions the price source has not adjusted for, checked against the issuer's filing and a second price source. Every close
 * dated before `before` is multiplied by `factor`, so a period that spans the event compares like with like.
 *
 * HON, June 29, 2026 (Form 8-K filed that day, Items 2.01 and 5.03): Honeywell spun off Honeywell Aerospace (HONA, one share for every two
 * HON shares) and did a one-for-two reverse split the same morning. Twelve Data's history keeps the pre-event closes as traded, so the
 * 6-month, year-to-date and 1-year returns read about 5 points too high (YTD +17.1% against +11.7% at the Nov 27, 2026 close). The factor is
 * the reverse split (2) times the usual spin-off adjustment, 1 − 221.01 / 464.42: HONA's last when-issued close (221.01) against the
 * Jun 26 close of two old HON shares (2 × 232.21 = 464.42).
 */
export const UNADJUSTED_ACTIONS: Readonly<Record<string, readonly { before: string; factor: number }[]>> = {
  HON: [{ before: "2026-06-29", factor: 2 * (1 - 221.01 / 464.42) }],
};
/** The series with UNADJUSTED_ACTIONS applied; a series without dates, or with no action, is returned as it is. */
export function adjustedSeries(series: CloseSeries): CloseSeries {
  const actions = UNADJUSTED_ACTIONS[series.ticker];
  if (!actions?.length || !series.dates || series.dates.length !== series.closes.length) return series;
  const dates = series.dates;
  return { ...series, closes: series.closes.map((close, i) => actions.reduce((value, action) => dates[i] < action.before ? value * action.factor : value, close)) };
}

export function stockReturns(raw: CloseSeries): StockReturns {
  const series = adjustedSeries(raw);
  const returns: Partial<Record<Period, number>> = {};
  for (const period of PERIODS) {
    const value = period === "ytd" ? yearToDateReturn(series.closes, series.dates) : periodReturn(series.closes, PERIOD_DAYS[period]);
    if (value !== null) returns[period] = value;
  }
  return { ticker: series.ticker, returns };
}

export type ThemeRow = {
  id: string; group: GroupId; ja: string; en: string; rank: number; value: number; covered: number; total: number;
  leader: { ticker: string; value: number }; laggard: { ticker: string; value: number };
  members: { ticker: string; value: number | null }[];
};
/** A theme needs at least two members with a number before it is ranked at all. */
export const MIN_COVERED = 2;

export function rankThemes(stocks: readonly StockReturns[], period: Period, themes: readonly ThemeDefinition[] = THEMES): ThemeRow[] {
  const byTicker = new Map(stocks.map(stock => [stock.ticker, stock]));
  const rows = themes.flatMap(theme => {
    const members = theme.tickers.map(ticker => ({ ticker, value: byTicker.get(ticker)?.returns[period] ?? null }));
    const priced = members.filter((member): member is { ticker: string; value: number } => member.value !== null);
    if (priced.length < MIN_COVERED) return [];
    const sorted = [...priced].sort((a, b) => b.value - a.value);
    return [{ id: theme.id, group: theme.group, ja: theme.ja, en: theme.en, rank: 0, value: priced.reduce((sum, member) => sum + member.value, 0) / priced.length,
      covered: priced.length, total: theme.tickers.length, leader: sorted[0], laggard: sorted.at(-1)!,
      members: [...members].sort((a, b) => (b.value ?? -Infinity) - (a.value ?? -Infinity)) }];
  });
  return rows.sort((a, b) => b.value - a.value || a.id.localeCompare(b.id)).map((row, index) => ({ ...row, rank: index + 1 }));
}

/** Same rule as the other PRO tools: signed in, PRO, and the access window still open. */
export function themeRankingAccess(member: { status: string; plan: string; accessExpiresAt?: number; ownerAccount?: boolean }, now = Date.now()): 200 | 401 | 403 | 503 {
  if (member.status === "unavailable") return 503;
  if (member.status === "signed-in" && member.ownerAccount === true) return 200; // the owner's accounts always have every feature
  if (member.status !== "signed-in") return 401;
  return member.plan === "pro" && Number.isFinite(member.accessExpiresAt) && member.accessExpiresAt! > now ? 200 : 403;
}

/** Owner-only look at the finished screen before the price feed is connected. Plainly labelled as a sample on screen;
 * never served by an API and never shown to members. Deterministic so the preview does not shuffle on every visit. */
export function sampleStockReturns(tickers: readonly string[]): StockReturns[] {
  let seed = 20261025;
  const next = () => { seed = (seed * 16807) % 2147483647; return seed / 2147483647; };
  return tickers.map(ticker => ({ ticker, returns: { "1d": (next() - 0.45) * 6, "1w": (next() - 0.4) * 14, "1m": (next() - 0.35) * 30, "3m": (next() - 0.3) * 55, "6m": (next() - 0.3) * 80, "ytd": (next() - 0.3) * 95, "1y": (next() - 0.25) * 130 } }));
}
