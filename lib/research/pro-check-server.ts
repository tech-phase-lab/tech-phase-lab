import "server-only";
import { buildComparison } from "./comparison";
import { loadComparisonFinancials, resolveComparisonCompany } from "./comparison-server";
import { applyValueCheck } from "./comparison-value";
import { visibleRiskEvents } from "./comparison-events";
import { loadValueSnapshot } from "./value-check-server";
import { PRO_CHECK_PAIRS, rotationForDay, summarizeComparison, type ProCheckPair } from "./pro-check";

/** The rotation stops starting new comparisons after this long, so the answer stays inside the route's 120 seconds (a company nobody has
 *  opened for a day waits for the SEC). A comparison not reached is reported as "time-budget", never as a failure of the comparison. */
export const PRO_CHECK_BUDGET_MS = 80_000;
/** Dec 1: a pause between comparisons. A member compares two or three companies; the check compares up to 52 in a row, and with a cold
 *  cache each needs two or three SEC reads. The SEC refuses an address that asks more than ten times a second, for minutes, so a check
 *  run in one burst could fail on the SEC's refusal (every company "unavailable" in a few seconds) while members' comparisons were fine. */
export const PRO_CHECK_PAIR_GAP_MS = 400;
const pause = (ms: number) => new Promise(resolve => setTimeout(resolve, ms));

/** The fixed pairs' and the day's rotation's real comparisons (lib/research/pro-check.ts), built the way /api/research/compare builds a
 *  member's: the same shared stores (the provider is never called from a request, comparison-server.ts), the same valuation copy, the same
 *  buildComparison. Read-only: unlike a member's read it does not ask the monitor for missing valuation figures. One comparison at a time,
 *  as a member's comparison loads. */
export async function runProCheck(now = Date.now(), gapMs = PRO_CHECK_PAIR_GAP_MS): Promise<ProCheckPair[]> {
  const started = Date.now();
  const values = await loadValueSnapshot().catch(() => null);
  const one = async (tickers: readonly string[]): Promise<ProCheckPair> => {
    try {
      const selected = await Promise.all(tickers.map(resolveComparisonCompany));
      if (selected.some(c => !c)) return { tickers: [...tickers], ok: false, error: "unknown-company" };
      // A member's view: the SEC / DOJ events only once they are public (owner pack fix-1213 §5-3).
      const companies = applyValueCheck(await Promise.all(selected.map(async company => { const figures = await loadComparisonFinancials(company!.ticker); return { ...company!, ...figures, riskEvents: visibleRiskEvents(figures.riskEvents, false) }; })), values, now);
      return summarizeComparison(buildComparison(companies, now), now);
    } catch { return { tickers: [...tickers], ok: false, error: "unavailable" }; }
  };
  const pairs: ProCheckPair[] = [];
  for (const tickers of PRO_CHECK_PAIRS) { if (pairs.length) await pause(gapMs); pairs.push(await one(tickers)); }
  for (const tickers of rotationForDay(now)) {
    if (Date.now() - started > PRO_CHECK_BUDGET_MS) { pairs.push({ tickers, ok: false, error: "time-budget", rotation: true }); continue; }
    await pause(gapMs);
    pairs.push({ ...await one(tickers), rotation: true });
  }
  return pairs;
}
