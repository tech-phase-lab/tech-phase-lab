import assert from "node:assert/strict";
import test from "node:test";
import { radarFacts } from "../lib/research/radar-facts.ts";

let filed = 0;
const row = (end, val, start, form = "10-Q") => ({ ...(start ? { start } : {}), end, val, form, filed: `2027-01-${String(10 + (filed++ % 15)).padStart(2, "0")}` });
const facts = tags => ({ facts: { "us-gaap": Object.fromEntries(Object.entries(tags).map(([tag, rows]) => [tag, { units: { USD: rows } }])) } });
const NOW = Date.parse("2027-02-01T00:00:00Z");

/** A fiscal-year company: FY2025 (calendar), Q1/H1 2026 and the same periods of 2025. */
const yearEnd = () => facts({
  RevenueFromContractWithCustomerExcludingAssessedTax: [row("2025-12-31", 100, "2025-01-01", "10-K"), row("2024-12-31", 80, "2024-01-01", "10-K")],
  NetCashProvidedByUsedInOperatingActivities: [row("2025-12-31", 30, "2025-01-01", "10-K"), row("2024-12-31", 20, "2024-01-01", "10-K")],
  PaymentsToAcquirePropertyPlantAndEquipment: [row("2025-12-31", 10, "2025-01-01", "10-K"), row("2024-12-31", 8, "2024-01-01", "10-K")],
  CashAndCashEquivalentsAtCarryingValue: [row("2025-12-31", 50, undefined, "10-K"), row("2024-12-31", 30, undefined, "10-K")],
  ShortTermInvestments: [row("2025-12-31", 10, undefined, "10-K"), row("2024-12-31", 10, undefined, "10-K")],
  LongTermDebtNoncurrent: [row("2025-12-31", 20, undefined, "10-K"), row("2024-12-31", 20, undefined, "10-K")],
  DebtCurrent: [row("2025-12-31", 5, undefined, "10-K"), row("2024-12-31", 5, undefined, "10-K")],
  OperatingLeaseLiability: [row("2025-12-31", 5, undefined, "10-K"), row("2024-12-31", 5, undefined, "10-K")],
});

test("a fiscal year end uses the whole year: free cash flow = operating cash flow - capex, cover = cash + short-term investments over borrowings + leases", () => {
  const result = radarFacts(yearEnd(), NOW);
  assert.equal(result.latest?.end, "2025-12-31");
  assert.equal(result.latest?.basis, "annual");
  assert.equal(result.latest?.fcfMargin, 20);
  assert.equal(result.latest?.ocfMargin, 30);       // operating cash flow 30 on revenue 100
  assert.equal(result.latest?.cover, 2);            // (50 + 10) / (20 + 5 + 5)
  assert.equal(result.latest?.revenueGrowth, 25);   // 100 / 80
  assert.equal(result.previous?.end, "2024-12-31"); assert.equal(result.previous?.fcfMargin, 15);
  assert.equal(result.previous?.revenueGrowth, null); // no 2023 revenue
});

test("between year ends the trailing four quarters are used, and the basis says so", () => {
  const data = yearEnd(), t = data.facts["us-gaap"];
  t.RevenueFromContractWithCustomerExcludingAssessedTax.units.USD.push(row("2026-06-30", 60, "2026-01-01"), row("2025-06-30", 45, "2025-01-01"), row("2025-06-30", 90, "2024-07-01", "10-K"));
  t.NetCashProvidedByUsedInOperatingActivities.units.USD.push(row("2026-06-30", 18, "2026-01-01"), row("2025-06-30", 12, "2025-01-01"));
  t.PaymentsToAcquirePropertyPlantAndEquipment.units.USD.push(row("2026-06-30", 6, "2026-01-01"), row("2025-06-30", 4, "2025-01-01"));
  for (const tag of ["CashAndCashEquivalentsAtCarryingValue", "ShortTermInvestments", "LongTermDebtNoncurrent", "DebtCurrent", "OperatingLeaseLiability"]) t[tag].units.USD.push(row("2026-06-30", t[tag].units.USD[0].val, undefined));
  const result = radarFacts(data, NOW);
  assert.equal(result.latest?.end, "2026-06-30"); assert.equal(result.latest?.basis, "ttm");
  assert.equal(result.latest?.revenue, 115);                      // 100 + 60 - 45
  assert.equal(Math.round(result.latest.fcfMargin * 100) / 100, 20.87); // (30 + 18 - 12) - (10 + 6 - 4) = 24 / 115
  assert.equal(result.previous?.end, "2025-12-31");               // the previous earnings
});

test("LongTermDebt stands for the non-current part when no explicit non-current line exists", () => {
  const data = yearEnd(), t = data.facts["us-gaap"];
  delete t.LongTermDebtNoncurrent;
  t.LongTermDebt = { units: { USD: [row("2025-12-31", 20, undefined, "10-K"), row("2024-12-31", 20, undefined, "10-K")] } };
  assert.equal(radarFacts(data, NOW).latest?.cover, 2);
});

test("a company that has borrowed nothing for a year has unlimited cover", () => {
  const data = yearEnd(), t = data.facts["us-gaap"];
  for (const tag of ["LongTermDebtNoncurrent", "DebtCurrent", "OperatingLeaseLiability"]) delete t[tag];
  assert.equal(radarFacts(data, NOW).latest?.cover, Number.POSITIVE_INFINITY);
});

test("a company whose debt lines vanish is not called debt-free while it still reports borrowings", () => {
  const data = yearEnd(), t = data.facts["us-gaap"];
  for (const tag of ["LongTermDebtNoncurrent", "DebtCurrent", "OperatingLeaseLiability"]) delete t[tag];
  t.RepaymentsOfDebt = { units: { USD: [row("2025-12-31", 3, "2025-01-01", "10-K")] } };
  assert.notEqual(radarFacts(data, NOW).latest?.end, "2025-12-31");
});

test("without capital spending or operating cash flow nothing is made up", () => {
  const data = yearEnd(); delete data.facts["us-gaap"].PaymentsToAcquirePropertyPlantAndEquipment;
  const result = radarFacts(data, NOW);
  assert.equal(result.latest, null); assert.equal(result.reason, "not-derivable");
  assert.equal(radarFacts({}, NOW).latest, null);
});

test("an amended restatement replaces the original figure", () => {
  const data = yearEnd(), t = data.facts["us-gaap"];
  t.NetCashProvidedByUsedInOperatingActivities.units.USD.push({ ...row("2025-12-31", 40, "2025-01-01", "10-K/A"), filed: "2027-01-30" });
  assert.equal(radarFacts(data, NOW).latest?.fcfMargin, 30);
});

test("revenue, operating cash flow and capex must cover the same twelve months", () => {
  // Operating cash flow is only known as a fiscal year while revenue has a newer year-to-date: no mixing of periods.
  const data = yearEnd(), t = data.facts["us-gaap"];
  t.RevenueFromContractWithCustomerExcludingAssessedTax.units.USD.push(row("2026-06-30", 60, "2026-01-01"), row("2025-06-30", 45, "2025-01-01"), row("2025-06-30", 90, "2024-07-01", "10-K"));
  for (const tag of ["CashAndCashEquivalentsAtCarryingValue", "ShortTermInvestments", "LongTermDebtNoncurrent", "DebtCurrent", "OperatingLeaseLiability"]) t[tag].units.USD.push(row("2026-06-30", t[tag].units.USD[0].val, undefined));
  const result = radarFacts(data, NOW);
  assert.equal(result.latest?.end, "2025-12-31");   // 2026-06-30 has revenue to date but no matching cash flow
  assert.equal(result.latest?.basis, "annual");
});

test("a company with no revenue at all is shown with a stand-in, not left out and not given a made-up margin", () => {
  const data = yearEnd();
  delete data.facts["us-gaap"].RevenueFromContractWithCustomerExcludingAssessedTax;
  const result = radarFacts(data, NOW);
  assert.equal(result.latest?.noRevenue, true);
  assert.equal(result.latest?.revenue, 0);
  assert.equal(result.latest?.ocfMargin, -1000);
  assert.equal(result.latest?.cover, 2);
  assert.equal(result.latest?.revenueGrowth, null);
});

test("revenue that cannot be added up to twelve months counts as none, but a mismatch of periods is not that", () => {
  const data = yearEnd(), t = data.facts["us-gaap"];
  t.Revenues = { units: { USD: [row("2025-09-30", 25, "2025-07-01")] } }; // a lone quarter: no twelve months to be had
  delete t.RevenueFromContractWithCustomerExcludingAssessedTax;
  assert.equal(radarFacts(data, NOW).latest?.noRevenue, true);
  // revenue of a full year that does not match the cash-flow period stays "not derivable", never "no revenue"
  const mixed = yearEnd();
  mixed.facts["us-gaap"].RevenueFromContractWithCustomerExcludingAssessedTax.units.USD.push(row("2026-06-30", 60, "2026-01-01"), row("2025-06-30", 45, "2025-01-01"), row("2025-06-30", 90, "2024-07-01", "10-K"));
  for (const tag of ["CashAndCashEquivalentsAtCarryingValue", "ShortTermInvestments", "LongTermDebtNoncurrent", "DebtCurrent", "OperatingLeaseLiability"]) mixed.facts["us-gaap"][tag].units.USD.push(row("2026-06-30", mixed.facts["us-gaap"][tag].units.USD[0].val, undefined));
  assert.equal(radarFacts(mixed, NOW).latest?.noRevenue, undefined);
});

// Nov 24 (owner: "財務レーダーの順位外もできればどうにかしてほしい"): IREN showed 稼ぐ力 276% and Nebius 231%, both in a 要確認 block.
test("prepayments of more than a year of revenue are taken out of the operating cash flow; ordinary subscription billing is not", () => {
  const data = yearEnd(), t = data.facts["us-gaap"];
  t.IncreaseDecreaseInContractWithCustomerLiability = { units: { USD: [row("2025-12-31", 99, "2025-01-01", "10-K")] } };
  let latest = radarFacts(data, NOW).latest;
  assert.equal(latest.ocfMargin, 30); assert.equal(latest.prepaid, undefined, "99 on revenue 100 is not more than a year");
  t.NetCashProvidedByUsedInOperatingActivities.units.USD.push({ ...row("2025-12-31", 280, "2025-01-01", "10-K/A"), filed: "2027-01-30" });
  t.IncreaseDecreaseInContractWithCustomerLiability.units.USD.push({ ...row("2025-12-31", 260, "2025-01-01", "10-K/A"), filed: "2027-01-30" });
  latest = radarFacts(data, NOW).latest;
  assert.equal(latest.prepaid, true);
  assert.equal(latest.ocfMargin, 20);           // (280 - 260) / 100
  assert.equal(latest.fcfMargin, 10);           // minus capex 10
  t.IncreaseDecreaseInAccountsReceivable = { units: { USD: [row("2025-12-31", 60, "2025-01-01", "10-K")] } };
  assert.equal(radarFacts(data, NOW).latest.ocfMargin, 80, "billed and not yet paid is not taken out a second time: 280 - (260 - 60)");
});

test("a revenue name restated narrower than the total uses the total (IREN: contract revenue without bitcoin mining)", () => {
  const data = yearEnd(), t = data.facts["us-gaap"];
  // FY to June 2026 707 (mining included), the September quarter 200 of contract revenue, and last year's quarter restated to 7 (mining moved out).
  t.RevenueFromContractWithCustomerExcludingAssessedTax.units.USD.push(row("2026-06-30", 707, "2025-07-01", "10-K"), row("2026-09-30", 200, "2026-07-01"), { ...row("2025-09-30", 7, "2025-07-01"), filed: "2027-01-31" });
  t.Revenues = { units: { USD: [row("2026-06-30", 707, "2025-07-01", "10-K"), row("2026-09-30", 228, "2026-07-01"), row("2025-09-30", 240, "2025-07-01"), row("2025-06-30", 501, "2024-07-01", "10-K")] } };
  t.NetCashProvidedByUsedInOperatingActivities.units.USD.push(row("2026-06-30", 210, "2025-07-01", "10-K"), row("2026-09-30", 53, "2026-07-01"), row("2025-09-30", 14, "2025-07-01"));
  t.PaymentsToAcquirePropertyPlantAndEquipment.units.USD.push(row("2026-06-30", 100, "2025-07-01", "10-K"), row("2026-09-30", 30, "2026-07-01"), row("2025-09-30", 20, "2025-07-01"));
  for (const tag of ["CashAndCashEquivalentsAtCarryingValue", "ShortTermInvestments", "LongTermDebtNoncurrent", "DebtCurrent", "OperatingLeaseLiability"]) t[tag].units.USD.push(row("2026-09-30", t[tag].units.USD[0].val, undefined));
  const latest = radarFacts(data, NOW).latest;
  assert.equal(latest.end, "2026-09-30");
  assert.equal(latest.revenue, 695, "707 + 228 - 240, not 707 + 200 - 7 = 900");
  assert.equal(latest.ocfMargin, (210 + 53 - 14) / 695 * 100);
  assert.equal(Math.round(latest.revenueGrowth), -5, "no trailing year a year ago: the quarter against the same quarter, 228 / 240");
});

// Dec 6: SentinelOne (S) stayed on 2026-07-31 though its 10-Q for 2026-10-31 was filed. Its new convertible notes are only in
// ConvertibleLongTermNotesPayable, and ProceedsFromConvertibleDebt said it had borrowed, so the latest balance date was dropped.
// Figures from its SEC company facts (thousands of dollars; fiscal year ends January 31).
test("non-current convertible notes filed as ConvertibleLongTermNotesPayable count as debt (SentinelOne, 2026-10-31)", () => {
  const filedFor = (end, form) => form === "10-K" ? "2026-03-19" : end < "2026-08-01" ? "2026-08-28" : "2026-12-04";
  const at = (end, val, form = "10-Q") => ({ end, val: val * 1000, form, filed: filedFor(end, form) });
  const flow = (start, end, val, form = "10-Q") => ({ ...at(end, val, form), start });
  const data = facts({
    RevenueFromContractWithCustomerExcludingAssessedTax: [flow("2024-02-01", "2025-01-31", 821461, "10-K"), flow("2025-02-01", "2026-01-31", 1001278, "10-K"), flow("2025-02-01", "2025-07-31", 471212), flow("2026-02-01", "2026-07-31", 568638), flow("2025-02-01", "2025-10-31", 730125), flow("2026-02-01", "2026-10-31", 883314)],
    NetCashProvidedByUsedInOperatingActivities: [flow("2025-02-01", "2026-01-31", 76616, "10-K"), flow("2025-02-01", "2025-07-31", 51231), flow("2026-02-01", "2026-07-31", 31948), flow("2025-02-01", "2025-10-31", 72245), flow("2026-02-01", "2026-10-31", 65256)],
    PaymentsToAcquirePropertyPlantAndEquipment: [flow("2025-02-01", "2026-01-31", 713, "10-K"), flow("2025-02-01", "2025-07-31", 410), flow("2026-02-01", "2026-07-31", 494), flow("2025-02-01", "2025-10-31", 519), flow("2026-02-01", "2026-10-31", 828)],
    CashAndCashEquivalentsAtCarryingValue: [at("2026-07-31", 200951), at("2026-10-31", 1266014)],
    ShortTermInvestments: [at("2026-07-31", 454297), at("2026-10-31", 371219)],
    ConvertibleLongTermNotesPayable: [at("2026-10-31", 1408230)],
    ProceedsFromConvertibleDebt: [flow("2025-02-01", "2025-10-31", 0), flow("2026-02-01", "2026-10-31", 1437500)],
  });
  const result = radarFacts(data, Date.parse("2026-12-06T00:00:00Z"));
  assert.equal(result.latest?.end, "2026-10-31");
  assert.equal(result.latest.basis, "ttm");
  assert.equal(Math.round(result.latest.cover * 100) / 100, 1.16);   // (1,266,014 + 371,219) / 1,408,230
  assert.equal(Math.round(result.latest.fcfMargin * 10) / 10, 5.9); // (76,616 + 65,256 - 72,245) - (713 + 828 - 519) = 68,605 / 1,154,467
  assert.equal(result.previous?.end, "2026-07-31");
  assert.equal(result.previous.cover, Number.POSITIVE_INFINITY, "the notes were issued after July 31");
});
