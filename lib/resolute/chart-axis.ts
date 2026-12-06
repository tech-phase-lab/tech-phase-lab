/** The home chart's axes (owner pack resolute-home-1206 §1). Vertical: % from the close of the chart's first day (three months ago),
 * gridlines every 2, 4, 5 or 10 points so that 3–5 of them span the line. Horizontal: the month names under the first trading day
 * of each month. Nothing here is drawn inside the chart (no highs or lows). */

export const TICK_STEPS = [2, 4, 5, 10] as const;

/** % from the first close for each day of the series (one decimal of precision is not needed: the line uses the exact values). */
export function fromFirstPct(closes: readonly number[]): number[] {
  const first = closes[0];
  return first > 0 ? closes.map(c => (c / first - 1) * 100) : [];
}

/** The line and 「前日比」 tell the same story (owner, Dec 6: 「グラフなんか変じゃね？」): the line's last two points must be the
 * move's own two closes (date and previous date) and their change the move's, within the line's 0.01 rounding. Both come from the
 * same basket levels (thermometer-provider.ts basketTrail, thermometer-basket.ts dailyMove), so a mismatch means the stored data is broken: the card
 * still draws the line and reports the mismatch (market-chart-card.tsx reportMismatch). */
export function lineAgreesWithMove(line: readonly { date: string; close: number }[], move: { date: string; previousDate: string; changePercent: number } | null | undefined): boolean {
  if (!move) return true;
  const last = line.at(-1), prev = line.at(-2);
  if (!last || !prev || last.date !== move.date || prev.date !== move.previousDate || !(prev.close > 0)) return false;
  return Math.abs((last.close / prev.close - 1) * 100 - move.changePercent) <= 0.1;
}

/** The gridlines (top first) for a series of % values: the smallest step in TICK_STEPS that needs at most five lines to cover the
 * values (0% included); fewer than three are widened to three. A series wider than five lines of 10 keeps the step of 10. */
export function chartTicks(values: readonly number[]): number[] {
  const lo = Math.min(0, ...values), hi = Math.max(0, ...values);
  const span = (step: number) => {
    const bottom = Math.floor(lo / step + 1e-9) * step;
    let top = Math.ceil(hi / step - 1e-9) * step;
    if (bottom === top) top += step;
    return { step, bottom, top, count: Math.round((top - bottom) / step) + 1 };
  };
  let pick = TICK_STEPS.map(span).find(s => s.count <= 5) ?? span(10);
  while (pick.count < 3) {
    // A line is added on the side the values come closest to, so the line does not run along an edge.
    pick = lo - pick.bottom < pick.top - hi ? { ...pick, bottom: pick.bottom - pick.step, count: pick.count + 1 } : { ...pick, top: pick.top + pick.step, count: pick.count + 1 };
  }
  const out: number[] = [];
  for (let v = pick.top; v >= pick.bottom - 1e-9; v -= pick.step) out.push(Math.round(v * 10) / 10 || 0);
  return out;
}

/** A gridline's label: +4%, 0%, −4% (a true minus sign). */
export const tickLabel = (v: number) => `${v > 0 ? "+" : v < 0 ? "−" : ""}${Math.abs(v)}%`;

const MONTHS = { ja: ["1月", "2月", "3月", "4月", "5月", "6月", "7月", "8月", "9月", "10月", "11月", "12月"], en: ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"] } as const;
export type MonthMark = { label: string; at: number; align: "start" | "center" | "end" };
/** Month names at the first trading day of each month in the series (dates YYYY-MM-DD, oldest first). `at` is 0–1 across the chart.
 * The first one is aligned to its left and the last to its right when they would run past the card's edge. A month whose first
 * day in the series is the chart's first day but that is followed by the next month within a few days is left out (they would overlap). */
export function monthMarks(dates: readonly string[], locale: "ja" | "en"): MonthMark[] {
  const n = dates.length;
  if (n < 2) return [];
  const marks: { month: number; i: number }[] = [];
  dates.forEach((d, i) => {
    const m = Number(d.slice(5, 7));
    if (!(m >= 1 && m <= 12)) return;
    if (!marks.length || marks.at(-1)!.month !== m) marks.push({ month: m, i });
  });
  const gap = 0.12;
  const kept = marks.filter((m, k) => !(k === 0 && marks[1] && (marks[1].i - m.i) / (n - 1) < gap));
  return kept.map((m, k) => {
    const at = m.i / (n - 1);
    const align = k === 0 && at < 0.06 ? "start" : k === kept.length - 1 && at > 0.94 ? "end" : "center";
    return { label: MONTHS[locale][m.month - 1], at, align };
  });
}
