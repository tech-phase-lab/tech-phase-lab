import "server-only";
import { buildComparison } from "./comparison";
import { loadComparisonFinancials, resolveComparisonCompany } from "./comparison-server";
import { applyValueCheck } from "./comparison-value";
import { loadValueSnapshot } from "./value-check-server";
import { PRO_CHECK_PAIRS, rotationForDay, summarizeComparison, type ProCheckPair } from "./pro-check";

/** The rotation stops starting new comparisons after this long, so the answer stays inside the route's 120 seconds (a company nobody has
 *  opened for a day waits for the SEC). A comparison not reached is reported as "time-budget", never as a failure of the comparison. */
export const PRO_CHECK_BUDGET_MS = 80_000;

/** The fixed pairs' and the day's rotation's real comparisons (lib/research/pro-check.ts), built the way /api/research/compare builds a
 *  member's: the same shared stores (the provider is never called from a request, comparison-server.ts), the same valuation copy, the same
 *  buildComparison. Read-only: unlike a member's read it does not ask the monitor for missing valuation figures. One comparison at a time,
 *  as a member's comparison loads. */
export async function runProCheck(now = Date.now()): Promise<ProCheckPair[]> {
  const started = Date.now();
  const values = await loadValueSnapshot().catch(() => null);
  const one = async (tickers: readonly string[]): Promise<ProCheckPair> => {
    try {
      const selected = await Promise.all(tickers.map(resolveComparisonCompany));
      if (selected.some(c => !c)) return { tickers: [...tickers], ok: false, error: "unknown-company" };
      const companies = applyValueCheck(await Promise.all(selected.map(async company => ({ ...company!, ...await loadComparisonFinancials(company!.ticker) }))), values, now);
      return summarizeComparison(buildComparison(companies, now), now);
    } catch { return { tickers: [...tickers], ok: false, error: "unavailable" }; }
  };
  const pairs: ProCheckPair[] = [];
  for (const tickers of PRO_CHECK_PAIRS) pairs.push(await one(tickers));
  for (const tickers of rotationForDay(now)) {
    pairs.push(Date.now() - started > PRO_CHECK_BUDGET_MS ? { tickers, ok: false, error: "time-budget", rotation: true } : { ...await one(tickers), rotation: true });
  }
  return pairs;
}
