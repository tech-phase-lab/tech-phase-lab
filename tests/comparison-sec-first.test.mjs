import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { stripTypeScriptTypes } from "node:module";
import { extractFinancials, emptyFinancials } from "../lib/research/comparison.ts";
import { prepareComparisonAnalysis, currentComparisonAnalysis, preparePreRevenueAnalysis, appendFilingFinancialItems, appendEquityItem } from "../lib/research/comparison-analysis.ts";
import { buildSecMarketEvidence } from "../lib/research/sec-market-evidence.ts";
import { appendMarketItems } from "../lib/research/twelve-data-financials.ts";
import { hasRecentBalance, hasRecentQuarter, comparisonAvailability, comparisonScores } from "../lib/research/comparison-scorecard.ts";
import { carryWithholding, fillFromProvider } from "../lib/research/comparison-fill.ts";

const NOW = Date.parse("2026-11-13T12:00:00Z");
const fixture = t => JSON.parse(readFileSync(new URL(`./fixtures/sec-companyfacts-${t}.json`, import.meta.url), "utf8"));
const series = { adjust: "splits", retrievedAt: "2026-11-13T11:00:00Z", payload: { meta: { symbol: "MU", interval: "1day", currency: "USD" }, status: "ok", values: [{ datetime: "2026-11-12", close: "120" }, { datetime: "2026-08-12", close: "100" }] } };
const statistics = { retrievedAt: "2026-11-13T09:00:00Z", payload: { meta: { symbol: "MU", currency: "USD" }, statistics: { valuations_metrics: { forward_pe: "11.5" } } } };

async function server(stubs, cache = "fn => async (...a) => fn(...a)") {
  let text = readFileSync(new URL("../lib/research/comparison-server.ts", import.meta.url), "utf8")
    .replace('import "server-only";', "")
    .replace('import { unstable_cache } from "next/cache";', `const unstable_cache = ${cache};`)
    .replace(/import \{ comparisonCatalog \}[^;]*;/, "const comparisonCatalog = [];")
    .replace(/import providers from[^;]*;/, 'const providers = [{ ticker: "MU", supplementalSources: [{ cik: "723125" }] }, { ticker: "ASML", supplementalSources: [{ cik: "937966" }] }];')
    .replace(/import \{ parseSecDirectory \}[^;]*;/, "const parseSecDirectory = () => [];")
    .replace(/import \{ emptyFinancials \}[^;]*;/, "const emptyFinancials = globalThis.__t.emptyFinancials;")
    .replace(/import \{ prepareComparisonAnalysis, currentComparisonAnalysis, preparePreRevenueAnalysis \}[^;]*;/, "const { prepareComparisonAnalysis, currentComparisonAnalysis, preparePreRevenueAnalysis } = globalThis.__t;")
    .replace(/import \{ appendEquityItem, appendFilingFinancialItems \}[^;]*;/, "const { appendEquityItem, appendFilingFinancialItems } = globalThis.__t;")
    .replace(/import \{ loadSecComparison \}[^;]*;/, "const loadSecComparison = globalThis.__t.loadSecComparison;")
    .replace(/import \{ loadMarketInputs, loadTwelveComparisonState \}[^;]*;/, "const { loadMarketInputs, loadTwelveComparisonState } = globalThis.__t;")
    .replace(/import \{ releaseStatements \}[^;]*;/, "const releaseStatements = async (...a) => (await globalThis.__t.releaseStatements?.(...a)) ?? null;")
    .replace(/import \{ freshEnough \}[^;]*;/, "const freshEnough = (cachedRead) => cachedRead();")
    .replace(/import \{ buildSecMarketEvidence \}[^;]*;/, "const buildSecMarketEvidence = globalThis.__t.buildSecMarketEvidence;")
    .replace(/import \{ appendMarketItems \}[^;]*;/, "const appendMarketItems = globalThis.__t.appendMarketItems;")
    .replace(/import \{ comparisonScores, hasRecentBalance, hasRecentQuarter \}[^;]*;/, "const { comparisonScores, hasRecentBalance, hasRecentQuarter } = globalThis.__t;")
    .replace(/import \{ fillFromProvider \}[^;]*;/, "const fillFromProvider = globalThis.__t.fillFromProvider;")
    .replace(/import \{ carryWithholding \}[^;]*;/, "const carryWithholding = globalThis.__t.carryWithholding;")
    .replace('"./comparison-exclusions"', JSON.stringify(new URL("../lib/research/comparison-exclusions.ts", import.meta.url).href))
    .replace(/import \{ readCompanyRiskEvents, type RiskEvent \}[^;]*;/, "const readCompanyRiskEvents = async (...a) => (await globalThis.__t?.readCompanyRiskEvents?.(...a)) ?? [];")
    .replace(/import \{ recentBriefs \}[^;]*;/, "const recentBriefs = async () => globalThis.__t?.briefs ?? null;")
    .replace('"./comparison-release"', JSON.stringify(new URL("../lib/research/comparison-release.ts", import.meta.url).href))
    .replace(/import type \{ Financials \}[^;]*;/, "");
  globalThis.__t = { emptyFinancials, prepareComparisonAnalysis, currentComparisonAnalysis, appendFilingFinancialItems, appendEquityItem, buildSecMarketEvidence, appendMarketItems, hasRecentBalance, hasRecentQuarter, comparisonScores, fillFromProvider, carryWithholding, preparePreRevenueAnalysis, ...stubs };
  return import("data:text/javascript;base64," + Buffer.from(stripTypeScriptTypes(text)).toString("base64") + `#${Math.random()}`);
}
const withClock = async fn => { const real = Date.now; Date.now = () => NOW; try { return await fn(); } finally { Date.now = real; } };
const mu = () => extractFinancials("MU", "723125", fixture("MU"), NOW);

test("SEC first: a US filer is served from the filing; the provider is asked only for the price series and forward P/E", () => withClock(async () => {
  let twelveStatements = 0, marketAsked = 0;
  const { loadComparisonFinancials } = await server({
    loadSecComparison: async () => mu(),
    loadMarketInputs: async () => { marketAsked++; return { series, statistics }; },
    loadTwelveComparisonState: async () => { twelveStatements++; return { data: null, busy: false }; },
  });
  const c = await loadComparisonFinancials("MU");
  // The provider's statements are read only when a factor is still empty after the filing (owner, Nov 14: fill every figure we can).
  // Valuation is never filled from the provider (it is Treasure Hunt's figure, added per comparison), so it does not count here.
  assert.equal(twelveStatements, comparisonScores(c, NOW).some(s => s.id !== "valuation" && s.value === null) ? 1 : 0); assert.equal(marketAsked, 1);
  assert.equal(c.quarterRevenue.basis, "us-gaap"); assert.equal(c.quarterRevenue.end, "2026-09-03");
  assert.equal(c.twelveData.margins.length, 4);
  const scores = Object.fromEntries(comparisonScores(c, NOW).map(s => [s.id, s.value]));
  assert.equal(scores.valuation, null); assert.equal(scores.momentum, 7); assert.ok(scores.stability > 0); // valuation: applyValueCheck
  assert.ok(!c.preparedAnalysis.items.some(i => i.id === "valuation"));
  assert.ok(currentComparisonAnalysis(c, NOW)); // the saved text matches this exact evidence
}));

test("SEC first: if the provider's price inputs are missing the filing's numbers still show, only the market factors are left out", () => withClock(async () => {
  const { loadComparisonFinancials } = await server({ loadSecComparison: async () => mu(), loadMarketInputs: async () => ({}), loadTwelveComparisonState: async () => ({ data: null, busy: false }) });
  const c = await loadComparisonFinancials("MU");
  const scores = Object.fromEntries(comparisonScores(c, NOW).map(s => [s.id, s.value]));
  assert.equal(scores.valuation, null); assert.equal(scores.momentum, null);
  assert.ok(scores.growth !== null && scores.profitability !== null);
}));

test("a company the SEC cannot serve falls back to the provider's statements; busy is said only when nothing else has it", () => withClock(async () => {
  const twelveFinancials = { ...emptyFinancials("ASML", "unavailable"), status: "ready", quarterRevenue: { value: 1, unit: "EUR", start: null, end: "2026-09-30", filed: null, accession: null, tag: "sales", basis: "twelve-standardized" } };
  const unsupported = async () => emptyFinancials("ASML", "unsupported");
  let result = await (await server({ loadSecComparison: unsupported, loadMarketInputs: async () => ({}), loadTwelveComparisonState: async () => ({ data: { financials: twelveFinancials, scores: [{ id: "financial", value: 5 }] }, busy: false }) })).loadComparisonFinancials("ASML");
  assert.equal(result.quarterRevenue.basis, "twelve-standardized");
  // Nothing stored yet: the answer comes at once without "busy"; the background job (not this request) fills the store (owner, Nov 26).
  result = await (await server({ loadSecComparison: unsupported, loadMarketInputs: async () => ({}), loadTwelveComparisonState: async () => ({ data: null, busy: false }) })).loadComparisonFinancials("ASML");
  assert.equal(result.busy, undefined);
  assert.doesNotMatch(comparisonAvailability(result, "ja", NOW), /混み合っています/);
}));

test("a newer earnings release without its quarterly report: the statements the job read after the release give the new quarter, and no pending sentence is set", () => withClock(async () => {
  // The trimmed fixture has no balance figures: a balance as the filing gives it (cash, current ratio, debt) for this test.
  const read = mu(), cash = { ...read.quarterRevenue, value: 9e9, tag: "CashAndCashEquivalentsAtCarryingValue", start: null };
  const filed = { ...read, balance: { ...read.balance, cash, currentRatio: 2.5, debtTotal: { value: 1e9, source: "total" } } };
  // MU's filing ends 2026-09-03; an earnings 8-K of 2026-11-10 is out without its 10-Q (the NVDA case of Nov 26).
  const pending = { ...filed, dataWarnings: [{ ja: "2026-11-10の新しい決算発表は数値の反映が未確認です。", en: "Figures from the newer earnings release on 2026-11-10 are not verified." }] };
  const newer = { ...filed, balance: null, twelveData: undefined, quarterRevenue: { ...filed.quarterRevenue, end: "2026-11-01", basis: "twelve-standardized" } };
  const asked = [];
  const { loadComparisonFinancials, releaseDay } = await server({ loadSecComparison: async () => pending, loadMarketInputs: async () => ({}),
    releaseStatements: async (t, day) => { asked.push([t, day]); return { income: {}, cashFlow: null, retrievedAt: "2026-11-12T00:00:00Z", attempt: 0 }; },
    loadTwelveComparisonState: async (t, stored) => ({ data: stored ? { financials: newer, scores: [] } : null, busy: false }) });
  assert.equal(releaseDay(pending, NOW), "2026-11-10");
  const c = await loadComparisonFinancials("MU");
  assert.deepEqual(asked, [["MU", "2026-11-10"]]);
  assert.equal(c.quarterRevenue.end, "2026-11-01");
  assert.equal(c.previousQuarterShown, undefined);
  // The provider has no statistics for its new quarter yet: financial strength comes from the filing's balance (the previous quarter),
  // said on screen, rather than "—" (reviewer, Nov 26).
  const financial = comparisonScores(c, NOW).find(s => s.id === "financial").value;
  assert.notEqual(financial, null);
  assert.equal(c.balanceFromQuarter, filed.balance.end); assert.equal(c.supplementedFromQuarter, filed.balance.end);
  assert.ok(c.supplemented.includes("financial"));
  // Nothing read after the release yet: the filing's previous quarter, without the old sentence either.
  const { loadComparisonFinancials: load2 } = await server({ loadSecComparison: async () => pending, loadMarketInputs: async () => ({}),
    loadTwelveComparisonState: async () => ({ data: null, busy: false }) });
  const old = await load2("MU");
  assert.equal(old.quarterRevenue.end, "2026-09-03"); assert.equal(old.previousQuarterShown, undefined); assert.deepEqual(old.dataWarnings, []);
}));

test("the provider's standardized statements compare with a filing under the same 100-day window as before; two different filing bases never rank", async () => {
  const { comparableQuarters, comparisonLeaders } = await import("../lib/research/comparison-scorecard.ts");
  const company = (ticker, end, basis, extra = {}) => ({ ...emptyFinancials(ticker, "unavailable", new Date(NOW).toISOString()), status: "ready", quarterSourceUrl: "https://example.test/", preparedAnalysis: { version: 1 },
    quarterRevenue: { value: 100, unit: "USD", start: null, end, filed: null, accession: null, tag: "sales", basis }, quarterRevenueGrowth: 10, quarterOperatingMargin: 20, ...extra });
  const sec = company("AMD", "2026-09-26", "us-gaap"), provider = company("ASML", "2026-06-30", "twelve-standardized"), old = company("MU", "2026-05-20", "twelve-standardized");
  assert.equal(comparableQuarters([sec, provider], NOW), true);  // 88 days: ranks today (both from the provider) and still ranks
  assert.equal(comparableQuarters([sec, old], NOW), false);      // 129 days: no ranking, as before
  assert.equal(comparableQuarters([sec, company("TSM", "2026-09-30", "ifrs-full")], NOW), false); // two different filing bases still never rank
  assert.equal(comparableQuarters([provider, company("TSM", "2026-09-30", "ifrs-full")], NOW), true); // provider-standardized beside a filing does
  const worse = company("ASML", "2026-06-30", "twelve-standardized", { quarterRevenueGrowth: 0, quarterOperatingMargin: 5 });
  assert.deepEqual(comparisonLeaders([sec, worse], "growth", NOW), [true, false]);
});

// ---- HQ, Nov 29 follow-up ----
test("a release with no 10-Q and no provider quarter (NVDA): the monitor's checked reading of the 8-K gives the new quarter's revenue and operating income", () => withClock(async () => {
  const read = mu(), cash = { ...read.quarterRevenue, value: 9e9, tag: "CashAndCashEquivalentsAtCarryingValue", start: null };
  // A quarter to Aug 1 (52/53-week year): the next one ends Oct 31, reported on Nov 10.
  const qr = { ...read.quarterRevenue, start: "2026-05-03", end: "2026-08-01" };
  const filed = { ...read, quarterRevenue: qr, quarterSourceUrl: "https://www.sec.gov/Archives/edgar/data/723125/000072312526000040/mu-20260801.htm", balance: { ...read.balance, end: "2026-08-01", cash: { ...cash, end: "2026-08-01" }, currentRatio: 2.5, debtTotal: { value: 1e9, source: "total" } } };
  const pending = { ...filed, dataWarnings: [{ ja: "2026-11-10の新しい決算発表は数値の反映が未確認です。", en: "Figures from the newer earnings release on 2026-11-10 are not verified." }] };
  const q = filed.quarterRevenue.value / 1e6;
  const money = m => `$${(m / 1000).toFixed(3)}B`;
  const brief = { researchId: "ir-flash-1", kind: "earnings", ticker: "MU", period: "Q1 FY2027", method: null, publisher: "Micron IR (SEC 8-K)",
    url: "https://www.sec.gov/Archives/edgar/data/723125/000072312526000050/ex991.htm", publishedAt: "2026-11-10T21:00:00Z",
    facts: [{ key: "revenue", ja: "売上高", en: "Revenue", value: money(q * 1.2), comparisons: { yearAgo: money(q * 0.8) } },
      { key: "operating-income", ja: "営業利益", en: "Operating income", value: money(q * 0.3), comparisons: { yearAgo: money(q * 0.1) } }] };
  const { loadComparisonFinancials } = await server({ loadSecComparison: async () => pending, loadMarketInputs: async () => ({}),
    loadTwelveComparisonState: async () => ({ data: null, busy: false }), briefs: [brief] });
  const c = await loadComparisonFinancials("MU");
  assert.equal(c.release.period, "Q1 FY2027"); assert.equal(c.release.fromQuarter, "2026-08-01");
  assert.equal(c.quarterRevenue.end, "2026-10-31"); assert.equal(c.quarterRevenueGrowth.toFixed(0), "50");
  assert.deepEqual(c.dataWarnings, []);
  assert.notEqual(comparisonScores(c, NOW).find(s => s.id === "financial").value, null, "the previous quarter's balance, said on screen");
  // No monitor reading of that release: the filing's previous quarter, as before.
  const { loadComparisonFinancials: load2 } = await server({ loadSecComparison: async () => pending, loadMarketInputs: async () => ({}), loadTwelveComparisonState: async () => ({ data: null, busy: false }) });
  assert.equal((await load2("MU")).quarterRevenue.end, "2026-08-01");
}));

test("a company's filing events ride on its answer; a failed or slow read never breaks or delays the comparison", () => withClock(async () => {
  const event = { kind: "cyber", form: "8-K", filed: "2024-02-22", url: "https://www.sec.gov/Archives/edgar/data/723125/000072312524000010/x.htm" };
  const base = { loadSecComparison: async () => mu(), loadMarketInputs: async () => ({}), loadTwelveComparisonState: async () => ({ data: null, busy: false }) };
  const seen = [];
  const c = await (await server({ ...base, readCompanyRiskEvents: async cik => { seen.push(cik); return [event]; } })).loadComparisonFinancials("MU");
  assert.deepEqual(c.riskEvents, [event]); assert.deepEqual(seen, ["723125"]);
  const failed = await (await server({ ...base, readCompanyRiskEvents: async () => { throw new Error("sec-unavailable"); } })).loadComparisonFinancials("MU");
  assert.equal(failed.riskEvents, undefined);
  const started = performance.now();
  const slow = await (await server({ ...base, readCompanyRiskEvents: () => new Promise(() => {}) })).loadComparisonFinancials("MU");
  assert.equal(slow.riskEvents, undefined); assert.ok(performance.now() - started < 4000);
}));

test("a foreign filer shown with its fiscal year only (NBIS, ASML): the provider's quarter is used when it is newer than that year", () => withClock(async () => {
  const year = { ...mu(), periodMonths: 12, quarterRevenue: { ...mu().quarterRevenue, start: "2025-01-01", end: "2025-12-31" },
    dataWarnings: [{ ja: "年次決算後の四半期数値は未取得です。", en: "Quarterly figures after the annual report are unavailable." }] };
  const quarter = { ...mu(), quarterRevenue: { ...mu().quarterRevenue, start: "2026-07-01", end: "2026-09-30", basis: "twelve-standardized" } };
  const { loadComparisonFinancials, statementsNeeded } = await server({ loadSecComparison: async () => year, loadMarketInputs: async () => ({}),
    loadTwelveComparisonState: async () => ({ data: { financials: quarter, scores: [] }, busy: false }) });
  const c = await loadComparisonFinancials("MU");
  assert.equal(c.quarterRevenue.end, "2026-09-30"); assert.equal(c.periodMonths, undefined);
  assert.equal((await statementsNeeded("MU")).needs, true, "the background job reads its statements weekly");
}));

// A cache that keeps what a read returns and nothing when the read throws, as Next's unstable_cache does.
const KEEPING_CACHE = "fn => { const kept = new Map(); return async (...a) => { const k = JSON.stringify(a); if (kept.has(k)) return kept.get(k); const v = await fn(...a); kept.set(k, v); return v; }; }";

test("Dec 1: a read the SEC refused is not cached as the company's figures; the next read asks again", () => withClock(async () => {
  const realFetch = globalThis.fetch;
  let refuse = true, reads = 0;
  globalThis.fetch = async () => refuse ? new Response("", { status: 429 }) : new Response("{}", { status: 200 });
  try {
    const loadSecComparison = async (ticker, cik, fetchText) => {
      reads++;
      try { await fetchText("https://data.sec.gov/api/xbrl/companyfacts/CIK0000723125.json", 1000); } catch { return emptyFinancials(ticker, "unavailable"); }
      return mu();
    };
    const { loadComparisonFinancials, transientSecFailure } = await server({ loadSecComparison, loadMarketInputs: async () => ({}),
      loadTwelveComparisonState: async () => ({ data: null, busy: false }) }, KEEPING_CACHE);
    assert.equal((await loadComparisonFinancials("MU")).status, "unavailable");
    refuse = false;
    const second = await loadComparisonFinancials("MU");
    assert.equal(reads, 2, "the refused read was not stored, so the SEC was asked again");
    assert.notEqual(second.status, "unavailable");
    assert.equal(transientSecFailure(Object.assign(Error("sec-unavailable"), { status: 429 })), true);
    assert.equal(transientSecFailure(Object.assign(Error("sec-unavailable"), { status: 503 })), true);
    assert.equal(transientSecFailure(Object.assign(Error("sec-unavailable"), { status: 404 })), false);
    assert.equal(transientSecFailure(Error("sec-too-large")), false);
    assert.equal(transientSecFailure(new TypeError("fetch failed")), true);
  } finally { globalThis.fetch = realFetch; }
}));

test("a company the SEC has no figures for (404) keeps its cached answer", () => withClock(async () => {
  const realFetch = globalThis.fetch;
  let reads = 0;
  globalThis.fetch = async () => new Response("", { status: 404 });
  try {
    const loadSecComparison = async (ticker, cik, fetchText) => {
      reads++;
      try { await fetchText("https://data.sec.gov/api/xbrl/companyfacts/CIK0000723125.json", 1000); } catch { return emptyFinancials(ticker, "unavailable"); }
      return mu();
    };
    const { loadComparisonFinancials } = await server({ loadSecComparison, loadMarketInputs: async () => ({}),
      loadTwelveComparisonState: async () => ({ data: null, busy: false }) }, KEEPING_CACHE);
    await loadComparisonFinancials("MU");
    await loadComparisonFinancials("MU");
    assert.equal(reads, 1);
  } finally { globalThis.fetch = realFetch; }
}));
