// Owner, Nov 29: whatever companies a member compares, the Stock Comparison's 長所・短所 never talk about the share price (no price move, no
// valuation of the stock, no target, no buy or sell advice), and every missing figure says why. HQ's production audit of 305 companies
// (169 comparisons) found the valuation bullet 「5年平均より61%安い」 on 125 cards and a share-price disclaimer in 250 stability explanations.
import test from "node:test";
import assert from "node:assert/strict";
import { mentionsSharePrice, withoutPriceTalk, PRICE_TRAIT_IDS } from "../lib/research/comparison-price-talk.ts";
import { buildTwelveFinancials } from "../lib/research/twelve-data-financials.ts";
import { applyValueCheck, valueFigureText } from "../lib/research/comparison-value.ts";
import { comparisonMetric, detailTraits, listedTraits, overallComparison } from "../lib/research/comparison-scorecard.ts";
import { buildComparison, extractFinancials, operatingFinanceServices } from "../lib/research/comparison.ts";
import { cardTraits, rotationForDay, summarizeComparison, PRO_CHECK_ROTATION, PRO_CHECK_ROTATION_PER_DAY } from "../lib/research/pro-check.ts";
import { twelveFactorMethods } from "../lib/research/twelve-data-factors.ts";
import { EXTENSION_CAPEX_NAME } from "../lib/research/comparison-filings.ts";
import providers from "../lib/research/providers.json" with { type: "json" };

const now = Date.parse("2026-10-04T10:00:00Z"), at = new Date(now).toISOString();
function bundle(ticker, closeNow = "120") {
  const periods = ["2026-08-31", "2026-05-31", "2026-02-28", "2025-11-30", "2025-08-31"];
  return { ticker, retrievedAt: at, accountingBasis: "us-gaap",
    income: { meta: { symbol: ticker, currency: "USD", period: "Quarterly" }, income_statement: periods.map((fiscal_date, i) => ({ fiscal_date, quarter: [4, 3, 2, 1, 4][i], year: i < 4 ? 2026 : 2025, sales: i === 4 ? 100 : 120, operating_income: [24, 26, 28, 30, 20][i], eps_diluted: 2 })) },
    cashFlow: { meta: { symbol: ticker, currency: "USD", period: "Quarterly" }, cash_flow: [{ fiscal_date: periods[0], quarter: 4, year: 2026, operating_activities: { operating_cash_flow: 30 }, investing_activities: { capital_expenditures: -12 } }] },
    statistics: { retrievedAt: at, payload: { meta: { symbol: ticker, currency: "USD" }, statistics: { valuations_metrics: { forward_pe: 20, trailing_pe: 24 }, financials: { most_recent_quarter: periods[0], income_statement: { diluted_eps_ttm: 5 }, balance_sheet: { current_ratio_mrq: 2, total_cash_mrq: 100, total_debt_mrq: 150 } } } } },
    series: { retrievedAt: at, adjust: "splits", payload: { meta: { symbol: ticker, currency: "USD", interval: "1day" }, values: [{ datetime: "2026-10-02", close: closeNow }, { datetime: "2026-07-03", close: "100" }] } } };
}
const figure = score => ({ score, exact: score, pe: score, ps: score, peNow: 20, psNow: 4, basis: "pe-ps", period: null, asOf: "2026-10-02" });
const company = (ticker, close) => ({ ...buildTwelveFinancials(bundle(ticker, close), now), ticker, name: `Example ${ticker}`, peer: "example", caution: { ja: "", en: "" } });

test("the share-price words in both languages, and the business words that are not", () => {
  for (const text of ["5年平均より61%安い", "上場後の平均より64%安い", "決算データのある期間の平均より59%高い", "PBRが5年平均より32%安い", "純資産倍率（PBR）が5年平均と同じ水準",
    "株価が約3か月で14.8%下がっています", "実績PERはMUより高い", "割安", "目標株価", "買い推奨", "時価総額", "株価モメンタム",
    "61% below its 5-year average", "P/B 32% below its 5-year average", "In line with its 5-year average", "Trailing P/E exceeds MU",
    "its share price fell 14.8%", "It doesn't measure stock-price stability or guarantee future results.", "undervalued", "price target", "Price momentum"])
    assert.ok(mentionsSharePrice(text), text);
  for (const text of ["売上成長 +105.9%", "営業利益率 66.2%", "簡易FCF率 22.2%", "流動比率 4.59倍", "有利子負債が現金を上回る", "株主資本がマイナス",
    "自社株買いや累積損失など、原因はこの数値だけでは特定できません。", "メモリ価格下落で減益リスク", "平均株式数 +10.2%", "税引前黒字 4/4四半期", "売上減少 -54.2%",
    "Revenue growth +8.1%", "Debt exceeds cash", "Negative shareholders' equity", "such as buybacks or accumulated losses", "Memory price risk", "Pre-tax margin 40.1%"])
    assert.ok(!mentionsSharePrice(text), text);
  assert.deepEqual([...PRICE_TRAIT_IDS].sort(), ["momentum", "valuation", "weak-momentum", "weak-valuation"]);
});

test("the hard filter: a price bullet is dropped by id or by its words; a price sentence leaves an otherwise sound explanation", () => {
  const item = (id, kind, short, detail = short) => ({ id, kind, short, detail });
  const kept = withoutPriceTalk([
    item("valuation", "strength", { ja: "5年平均より61%安い", en: "61% below its 5-year average" }),
    item("momentum", "weakness", { ja: "約3か月 -30.8%", en: "~3 months -30.8%" }),
    item("future-rule", "strength", { ja: "PERが低い", en: "Low P/E" }),
    item("stability", "strength", { ja: "営業黒字 4/4四半期", en: "Profitable 4/4 quarters" }, twelveFactorMethods.stability),
    item("revenue-growth", "strength", { ja: "売上成長 +8.1%", en: "Revenue growth +8.1%" }),
  ]);
  assert.deepEqual(kept.map(i => i.id), ["stability", "revenue-growth"]);
  const stability = kept[0].detail;
  assert.ok(!mentionsSharePrice(stability.ja) && !mentionsSharePrice(stability.en), JSON.stringify(stability));
  assert.match(stability.ja, /^安定性：直近4四半期の営業黒字割合と営業利益率のばらつきから計算。$/);
  assert.match(stability.en, /^Stability combines how many of four consecutive quarters were profitable/);
});

test("whatever the valuation and the price move, the card, the detail panel and the summary's caution never talk about the price", () => {
  // AAA 61% below its average with the price up 20%; BBB 45% above with the price down 40%: the old card listed both as bullets.
  const companies = applyValueCheck([company("AAA", "120"), company("BBB", "60")], { values: { AAA: figure(61), BBB: figure(-45) } }, now);
  for (const c of companies) {
    const card = cardTraits(c, now), panel = detailTraits(c, now);
    for (const i of [...card.strengths, ...card.weaknesses, ...panel]) {
      assert.ok(!PRICE_TRAIT_IDS.includes(i.id), `${c.ticker} ${i.id}`);
      for (const text of [i.short.ja, i.short.en, i.detail.ja, i.detail.en]) assert.ok(!mentionsSharePrice(text), `${c.ticker} ${i.id}: ${text}`);
    }
    // The valuation stays a score and a snapshot line.
    assert.match(comparisonMetric(c, "valuation", "ja", now), /5年平均より\d+%(安い|高い)/);
  }
  const result = summarizeComparison(buildComparison(companies, now), now);
  for (const c of result.companies) assert.deepEqual(c.priceTalk, [], c.ticker);
  // The summary's one caution comes from the listed weaknesses, so it is never the price fall either.
  for (const lang of ["ja", "en"]) assert.doesNotMatch(overallComparison(companies, lang, now).description, /株価が[^。]*下がって|share price fell/);
});

test("a saved analysis from before the rule (a valuation and a momentum bullet in it) is filtered when it is shown", () => {
  const [c] = applyValueCheck([company("AAA", "120")], { values: { AAA: figure(61) } }, now);
  const old = { ...c, preparedAnalysis: { ...c.preparedAnalysis, items: [...c.preparedAnalysis.items,
    { id: "valuation", kind: "strength", short: { ja: "5年平均より61%安い", en: "61% below its 5-year average" }, detail: twelveFactorMethods.valuation },
    { id: "momentum", kind: "strength", short: { ja: "約3か月 +20.0%", en: "~3 months +20.0%" }, detail: twelveFactorMethods.momentum }] } };
  const listed = listedTraits(old, old.preparedAnalysis.items, now);
  assert.ok(!listed.some(i => i.id === "valuation" || i.id === "momentum"));
  assert.ok(listed.length > 0);
});

test("missing figures say why: capital spending the reader cannot use, a financial firm's equity ratio, a price series not loaded yet", () => {
  const base = company("AAA", "120");
  const noCapex = { ...base, operatingCash: { ...base.quarterRevenue, value: 30 }, capex: null, quarterFcfMargin: null, twelveData: undefined };
  assert.equal(comparisonMetric(noCapex, "cash", "ja", now), "設備投資の記載を読み取れず算出せず");
  assert.equal(comparisonMetric({ ...noCapex, operatingCash: null }, "cash", "en", now), "Cash flow not available");
  const bank = { ...base, sectorKind: "bank", sectorMetrics: { capitalRatio: null, roe: null, niiMargin: null }, twelveData: undefined, balance: null };
  assert.equal(comparisonMetric(bank, "financial", "ja", now), "自己資本比率の元データを読み取れず");
  const noSeries = { ...base, twelveData: { ...base.twelveData, momentum: null } };
  assert.equal(comparisonMetric({ ...noSeries, priceSeries: "missing" }, "momentum", "ja", now), "株価データを取得中です");
  assert.equal(comparisonMetric(noSeries, "momentum", "ja", now), "株価の履歴が不足（上場直後など）");
});

test("a bitcoin miner or data-centre operator filed as 'finance services' (SIC 6199) is measured as an ordinary company", () => {
  const usd = rows => ({ units: { USD: rows } });
  const at = (end, val) => ({ end, val, accn: "0000000000-26-000001", filed: "2026-11-05", form: "10-Q" });
  const facts = (current) => ({ Assets: usd([at("2026-09-30", 20613)]), AssetsCurrent: usd([at("2026-09-30", 5000)]), LiabilitiesCurrent: usd([at("2026-09-30", current)]) });
  assert.equal(operatingFinanceServices("6199", facts(3133)), true, "IREN: a classified balance sheet");
  assert.equal(operatingFinanceServices("6199", facts(19000)), false, "Circle: customer money is most of its assets");
  assert.equal(operatingFinanceServices("6199", { Assets: usd([at("2026-09-30", 100)]) }), false, "a lender: no current items");
  assert.equal(operatingFinanceServices("6199", { ...facts(10), AssetsCurrent: usd([at("2025-12-31", 5)]) }), false, "current items only in an older filing");
  for (const sic of ["6022", "6141", "6211", "6311", undefined]) assert.equal(operatingFinanceServices(sic, facts(10)), false, String(sic));
  const payload = { cik: 1, facts: { "us-gaap": facts(3133) } };
  assert.equal(extractFinancials("IREN", "1", payload, now, undefined, undefined, undefined, "6199").sectorKind, undefined);
  assert.equal(extractFinancials("UPST", "1", { cik: 1, facts: { "us-gaap": { Assets: usd([at("2026-09-30", 100)]) } } }, now, undefined, undefined, undefined, "6199").sectorKind, "lender");
});

test("a company's own plain capital-spending line, a utility's including nuclear fuel; never one that adds investments", () => {
  for (const name of ["PaymentsToAcquirePropertyAndEquipmentNet", "PaymentsToAcquirePropertyPlantAndEquipment", "PaymentsToAcquirePropertyPlantAndEquipmentIncludingNuclearFuel"])
    assert.ok(EXTENSION_CAPEX_NAME.test(name), name);
  for (const name of ["PaymentToAcquireProductiveAssetsAndInvestments", "PaymentsToAcquirePropertyPlantAndEquipmentAndBusinesses", "CapitalExpendituresIncurredButNotYetPaid"])
    assert.ok(!EXTENSION_CAPEX_NAME.test(name), name);
});

test("the patrol's rotation: about 300 pickable companies, the 50 tech names included, ten comparisons a day, every company within two weeks", () => {
  const all = new Set(PRO_CHECK_ROTATION.flat());
  assert.ok(all.size >= 300, String(all.size));
  for (const p of providers) if (p.scope !== "notes") assert.ok(all.has(p.ticker), p.ticker);  // Dec 18: Research Note-only companies are not in it
  for (const t of ["JPM", "BRK-B", "BRK-A", "BF-B", "O", "NEE", "TM", "HSBC", "RDDT", "ASTS", "IREN"]) assert.ok(all.has(t), t);
  assert.ok(PRO_CHECK_ROTATION.every(c => c.length >= 2 && c.length <= 3 && new Set(c).size === c.length));
  assert.equal(PRO_CHECK_ROTATION_PER_DAY, 10);
  const day = 86_400_000, start = Date.parse("2026-11-29T00:00:00Z");
  assert.deepEqual(rotationForDay(start), rotationForDay(start + day - 1), "the same comparisons all day");
  assert.notDeepEqual(rotationForDay(start), rotationForDay(start + day));
  const seen = new Set();
  for (let d = 0; d < 14; d++) for (const c of rotationForDay(start + d * day)) for (const t of c) seen.add(t);
  assert.equal(seen.size, all.size, "every company within 14 days");
  assert.deepEqual(rotationForDay(start, 0), []);
  assert.deepEqual(rotationForDay(start, 5, [["A", "B"]]), [["A", "B"]]);
});

test("the valuation's own wording is unchanged where it is shown (the snapshot line)", () => {
  assert.equal(valueFigureText(figure(61), "ja"), "5年平均より61%安い");
  assert.equal(valueFigureText(figure(-45), "en"), "45% above its 5-year average");
});

test("HQ, Nov 29: a line filed twice in one report, once rounded (Citigroup's total assets), is one figure; the segment note's capital spending is the last capex line (Valero)", () => {
  const now = Date.parse("2026-11-29T12:00:00Z");
  const usd = rows => ({ units: { USD: rows } });
  const at = (end, val, start, accn = "0000831001-26-000056", filed = "2026-11-05") => ({ ...(start ? { start } : {}), end, val, accn, filed, form: "10-Q" });
  const q = val => usd([at("2026-09-30", val, "2026-07-01"), at("2025-09-30", val * 0.9, "2025-07-01", "0000831001-25-000154", "2025-11-06")]);
  const facts = { Revenues: q(20e9), OperatingIncomeLoss: q(5e9), NetCashProvidedByUsedInOperatingActivities: q(4e9), CashAndCashEquivalentsAtCarryingValue: usd([at("2026-09-30", 300e9)]),
    StockholdersEquity: usd([at("2026-09-30", 209409e6)]), Assets: usd([at("2026-09-30", 2941271e6), at("2026-09-30", 2941e9)]), LongTermDebt: usd([at("2026-09-30", 300e9)]) };
  const citi = extractFinancials("C", "831001", { cik: 831001, facts: { "us-gaap": facts } }, now, undefined, undefined, undefined, "6021");
  assert.equal(citi.balance.assets.value, 2941271e6);
  const clash = extractFinancials("C", "831001", { cik: 831001, facts: { "us-gaap": { ...facts, Assets: usd([at("2026-09-30", 2941271e6), at("2026-09-30", 2500000e6)]) } } }, now, undefined, undefined, undefined, "6021");
  assert.equal(clash.balance.assets, null, "two different figures stay unreadable");
  const valero = extractFinancials("VLO", "1035002", { cik: 1035002, facts: { "us-gaap": { ...facts, SegmentExpenditureAdditionToLongLivedAssets: q(432e6) } } }, now);
  assert.equal(valero.quarterFcfMargin.toFixed(2), "17.84", "operating cash flow less the segment note's capital spending, over revenue");
});
