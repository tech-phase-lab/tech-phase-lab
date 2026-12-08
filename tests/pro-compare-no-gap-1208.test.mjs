// PRO Stock Comparison, Dec 2-8: factors shown as 「—」 in production.
// - Valuation, Dec 2-7 (every company): Treasure Hunt's daily run failed from Nov 30 (AttributeError, fixed Dec 5 in #1173), its list stayed
//   at the Nov 25 close and passed the seven-day limit on Dec 2; since the fix landed on a Saturday and the run is weekdays-only, the list
//   was renewed only on Monday Dec 7 at 22:39 UTC. A late figure is now shown and scored with its own close date, and the PRO check reports
//   it as stale so the monitor still alerts.
// - Price momentum, Dec 8 08:22 and 09:55 (AAPL, MSFT): covered by tests/comparison-credit-store.test.mjs and twelve-durable-copies.test.mjs.
import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { buildTwelveFinancials } from "../lib/research/twelve-data-financials.ts";
import { applyValueCheck, parseValueFigure, valueAsOfLine, VALUE_STALE_MAX_DAYS } from "../lib/research/comparison-value.ts";
import { comparisonMetric, comparisonScores } from "../lib/research/comparison-scorecard.ts";
import { buildComparison } from "../lib/research/comparison.ts";
import { summarizeComparison } from "../lib/research/pro-check.ts";
import { parseValueFigures } from "../lib/research/value-check.ts";

const read = path => readFileSync(new URL(`../${path}`, import.meta.url), "utf8");
const now = Date.parse("2026-12-07T15:46:00Z"), at = new Date(now).toISOString();
function bundle(ticker) {
  const periods = ["2026-09-30", "2026-06-30", "2026-03-31", "2025-12-31", "2025-09-30"];
  return { ticker, retrievedAt: at, accountingBasis: "us-gaap",
    income: { meta: { symbol: ticker, currency: "USD", period: "Quarterly" }, income_statement: periods.map((fiscal_date, i) => ({ fiscal_date, quarter: [3, 2, 1, 4, 3][i], year: i < 3 ? 2026 : 2025, sales: i === 4 ? 100 : 120, operating_income: i === 4 ? 20 : 24, eps_diluted: 2 })) },
    cashFlow: { meta: { symbol: ticker, currency: "USD", period: "Quarterly" }, cash_flow: [{ fiscal_date: periods[0], quarter: 3, year: 2026, operating_activities: { operating_cash_flow: 30 }, investing_activities: { capital_expenditures: -12 } }] },
    statistics: { retrievedAt: at, payload: { meta: { symbol: ticker, currency: "USD" }, statistics: { valuations_metrics: { forward_pe: 20, trailing_pe: 24 }, financials: { most_recent_quarter: periods[0], income_statement: { diluted_eps_ttm: 5 }, balance_sheet: { current_ratio_mrq: 2, total_cash_mrq: 100, total_debt_mrq: 50 } } } } },
    series: { retrievedAt: at, adjust: "splits", payload: { meta: { symbol: ticker, currency: "USD", interval: "1day" }, values: [{ datetime: "2026-12-04", close: "120" }, { datetime: "2026-09-04", close: "100" }] } } };
}
const company = ticker => ({ ...buildTwelveFinancials(bundle(ticker), now), ticker, name: ticker, peer: "x", caution: { ja: "", en: "" } });
const figure = (score, asOf) => ({ score, exact: score, basis: "pe-ps", period: null, asOf });

test("Dec 7: Treasure Hunt's list still at the Nov 25 close: valuation is shown with that close, scored, and the check reports it stale", () => {
  const companies = applyValueCheck([company("AAPL"), company("MSFT")], { values: { AAPL: figure(-12, "2026-11-25"), MSFT: figure(8, "2026-11-25") } }, now);
  const [aapl] = companies;
  assert.equal(comparisonScores(aapl, now).find(s => s.id === "valuation").value, 3.8);
  assert.equal(comparisonMetric(aapl, "valuation", "ja", now), "11/25終値時点：5年平均より12%高い");
  assert.equal(valueAsOfLine(companies, "ja", now), "割安性は11/25の終値で計算（最新の計算が遅れています）");
  assert.equal(valueAsOfLine(companies, "en", now), "Valuation as of the Nov 25 close (the latest calculation is delayed)");
  const result = summarizeComparison(buildComparison(companies, now), now);
  for (const c of result.companies) {
    assert.deepEqual(c.factors.missing, [], `${c.ticker}: no 「—」`);
    assert.deepEqual(c.stale, ["valuation"], `${c.ticker}: still reported, so the monitor alerts`);
  }
  // A current list: nothing stale, the usual line.
  const fresh = applyValueCheck([company("AAPL")], { values: { AAPL: figure(-12, "2026-12-04") } }, now);
  assert.deepEqual(summarizeComparison(buildComparison([...fresh, ...applyValueCheck([company("MSFT")], { values: { MSFT: figure(8, "2026-12-04") } }, now)], now), now).companies.map(c => c.stale), [[], []]);
  assert.equal(valueAsOfLine(fresh, "ja", now), "割安性は12/4の終値で計算");
  // Past VALUE_STALE_MAX_DAYS it is 未取得 (missing, alerted as such).
  assert.equal(VALUE_STALE_MAX_DAYS, 30);
  const [gone] = applyValueCheck([company("AAPL")], { values: { AAPL: figure(-12, "2026-11-01") } }, now);
  assert.equal(comparisonScores(gone, now).find(s => s.id === "valuation").value, null);
});

test("a company whose figure for the new close is not calculated yet keeps its last one, with that close (compact row's fifth element)", () => {
  assert.deepEqual(parseValueFigure([12, 12.4, "ps", null, "2026-12-04"], "2026-12-07"), { score: 12, exact: 12.4, basis: "ps", period: null, asOf: "2026-12-04" });
  assert.equal(parseValueFigure([12, 12.4, "ps", null], "2026-12-07").asOf, "2026-12-07");
  assert.equal(parseValueFigure([12, 12.4, "ps", null, "2026-12-09"], "2026-12-07").asOf, "2026-12-07", "never later than the list");
  assert.equal(parseValueFigure([12, 12.4, "ps", null, "junk"], "2026-12-07").asOf, "2026-12-07");
  const list = parseValueFigures({ ok: true, asOf: "2026-12-07", values: { AAPL: [5, 5, "pe-ps", null], ZZZ: [3, 3, "ps", null, "2026-12-04"] } });
  assert.equal(list.values.AAPL.asOf, "2026-12-07"); assert.equal(list.values.ZZZ.asOf, "2026-12-04");
});

test("the comparison's list is used even when its close differs from the ranking's copy (each figure carries its own close)", () => {
  const server = read("lib/research/value-check-server.ts");
  assert.match(server, /return figures \? \{ \.\.\.ranking, values: figures\.values \} : ranking;/);
  assert.doesNotMatch(server, /figures\.asOf === ranking\.asOf/);
});
