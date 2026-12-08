import test from "node:test";
import assert from "node:assert/strict";
import { indexedEvents, officerDeparture, reportFindings, customerConcentration, readRiskEvents, riskEventText, riskEventClause, WINDOW_MONTHS } from "../lib/research/comparison-events.ts";
import { nextQuarterEnd, releaseBrief, releaseOverlay } from "../lib/research/comparison-release.ts";
import { listedTraits, overallComparison, comparisonScores, detailTraits } from "../lib/research/comparison-scorecard.ts";
import { mentionsSharePrice } from "../lib/research/comparison-price-talk.ts";
import { emptyFinancials } from "../lib/research/comparison.ts";

// Owner, Nov 29: weaknesses are the company's own risk facts from official filings (with the filing, its date and a link) and factual
// financial trends; never a relative "weakest factor in this comparison", never padding, never anything about the share price.
const NOW = Date.parse("2026-11-29T12:00:00Z");
const submissions = rows => ({ filings: { recent: {
  form: rows.map(r => r[0]), filingDate: rows.map(r => r[1]), reportDate: rows.map(r => r[1]), items: rows.map(r => r[2] ?? ""),
  accessionNumber: rows.map((_, i) => `0000731766-2${i % 10}-0000${String(10 + i).padStart(2, "0")}`), primaryDocument: rows.map((_, i) => `doc${i}.htm`),
} } });

test("the filing index: a cybersecurity incident, a restatement, an auditor change and a late filing, within three years, the first disclosure kept", () => {
  const subs = submissions([
    ["8-K/A", "2024-04-24", "1.05,9.01"], ["8-K/A", "2024-03-08", "1.05,9.01"], ["8-K", "2024-02-22", "1.05"],
    ["8-K", "2025-03-18", "4.02"], ["8-K", "2024-11-18", "4.01"], ["NT 10-Q", "2025-02-11"], ["8-K", "2026-01-05", "2.02,9.01"],
    ["8-K", "2023-10-01", "4.02"], // older than WINDOW_MONTHS
    ["8-K", "2026-12-31", "1.05"], // a date after "now" is never claimed
  ]);
  const events = indexedEvents(subs, "731766", NOW);
  const by = Object.fromEntries(events.map(e => [e.kind, e]));
  assert.equal(WINDOW_MONTHS, 36);
  assert.deepEqual(Object.keys(by).sort(), ["auditor", "cyber", "late-filing", "restatement"]);
  assert.equal(by.cyber.filed, "2024-02-22", "the original report, not its amendment");
  assert.equal(by.cyber.form, "8-K");
  assert.match(by.cyber.url, /^https:\/\/www\.sec\.gov\/Archives\/edgar\/data\/731766\/\d{18}\/doc2\.htm$/);
  assert.equal(by.restatement.filed, "2025-03-18");
  assert.equal(by["late-filing"].form, "NT 10-Q");
  assert.deepEqual(riskEventText(by["late-filing"]), { ja: "10-Qの提出遅延を届出（NT 10-Q 2025年2月11日）", en: "Late 10-Q filing notice (NT 10-Q, Feb 11, 2025)" });
  assert.deepEqual(riskEventText(by.cyber), { ja: "重大なサイバー事案を開示（8-K 2024年2月22日）", en: "Material cybersecurity incident (8-K, Feb 22, 2024)" });
});

const item502 = body => `<html><body><p>Item 5.02 Departure of Directors or Certain Officers; Election of Directors.</p><p>${body}</p></body></html>`;
test("Item 5.02: a CEO or CFO leaving at once or within a month counts; a planned succession, an appointment, an interim role or a director does not", () => {
  // UNH, May 2025 (as filed): effective the same day.
  assert.equal(officerDeparture(item502("On May 12, 2025, Andrew Witty, Chief Executive Officer of UnitedHealth Group Incorporated (the “Company”), notified the Company of his decision to step down from his position, effective May 12, 2025 (the “Effective Date”)."), "2025-05-14"), "CEO");
  // INTC, Dec 2024: a heading names the resignation before the role.
  assert.equal(officerDeparture(item502("Resignation of Chief Executive Officer On December 1, 2024, Patrick Gelsinger, Chief Executive Officer and director of Intel Corporation, resigned from the Company and the Board, effective immediately."), "2024-12-03"), "CEO");
  // MRVL, Jun 2026: a CFO resigning four days later.
  assert.equal(officerDeparture(item502("On June 11, 2026, the Company announced that Willem Meintjes, the Company's Chief Financial Officer, notified the Company on June 10, 2026 of his decision to resign from his position effective as of June 15, 2026."), "2026-06-11"), "CFO");
  // BA, Mar 2024: a CEO stepping down at the end of the year is a planned succession.
  assert.equal(officerDeparture(item502("First, David L. Calhoun decided to step down as President and Chief Executive Officer at the end of 2024."), "2024-03-25"), null);
  // A retirement months ahead, a new CEO appointed, an interim CEO leaving, a director resigning, another officer.
  assert.equal(officerDeparture(item502("John Donahoe, President and Chief Executive Officer, will retire effective October 13, 2024."), "2024-09-19"), null);
  assert.equal(officerDeparture(item502("The Board appointed Elliott Hill as President and Chief Executive Officer, effective as of October 14, 2024, succeeding Mr. Donahoe who will retire."), "2024-09-19"), null);
  assert.equal(officerDeparture(item502("Jane Roe, interim Chief Executive Officer, resigned effective immediately upon the appointment."), "2026-01-05"), null);
  assert.equal(officerDeparture(item502("John Smith resigned from the Board of Directors, effective immediately."), "2026-01-05"), null);
  assert.equal(officerDeparture(item502("Shawn Henry, the Company's Chief Security Officer, will retire from his current role, effective as of March 31, 2025."), "2025-02-20"), null);
});

test("the latest report: controls concluded not effective and stated going-concern doubt count; a risk factor's hypothesis or a borrower's doubt never does", () => {
  const doc = text => `<html><body><p>${text}</p></body></html>`;
  assert.deepEqual(reportFindings(doc("Based on such evaluation, our Chief Executive Officer and Chief Financial Officer have concluded that, as of September 30, 2026, our disclosure controls and procedures were not effective due to the material weakness described below.")), { controls: true, goingConcern: false });
  // PANW's risk factor (a false positive before Nov 29).
  assert.deepEqual(reportFindings(doc("If, in the future, our chief executive officer, chief financial officer, or independent registered public accounting firm determines that our internal control over financial reporting is not effective as defined under Section 404, we could be subject to investigations.")), { controls: false, goingConcern: false });
  assert.deepEqual(reportFindings(doc("These conditions raise substantial doubt about the Company's ability to continue as a going concern within one year after the date that the financial statements are issued.")).goingConcern, true);
  // ZION's loan policy (a false positive before Nov 29), a hypothesis and an alleviated doubt.
  for (const text of ["Indicators include actual or probable payment default; bankruptcy or the likelihood thereof; substantial doubt about the borrower's ability to continue as a going concern; insufficient expected cash flows.",
    "If we cannot raise capital, there could be substantial doubt about our ability to continue as a going concern.",
    "Management's plans alleviated the substantial doubt about the Company's ability to continue as a going concern."])
    assert.equal(reportFindings(doc(text)).goingConcern, false, text);
});

const ctx = (id, members, start = "2025-01-27", end = "2026-01-25") => `<xbrli:context id="${id}"><xbrli:entity><xbrli:identifier scheme="http://www.sec.gov/CIK">0001</xbrli:identifier><xbrli:segment>${
  members.map(([d, v]) => `<xbrldi:explicitMember dimension="${d}">${v}</xbrldi:explicitMember>`).join("")}</xbrli:segment></xbrli:entity><xbrli:period><xbrli:startDate>${start}</xbrli:startDate><xbrli:endDate>${end}</xbrli:endDate></xbrli:period></xbrli:context>`;
const pct = (id, value) => `<ix:nonFraction name="us-gaap:ConcentrationRiskPercentage1" contextRef="${id}" unitRef="number" scale="-2" decimals="2">${value}</ix:nonFraction>`;
const revenue = [["us-gaap:ConcentrationRiskByBenchmarkAxis", "us-gaap:SalesRevenueNetMember"], ["us-gaap:ConcentrationRiskByTypeAxis", "us-gaap:CustomerConcentrationRiskMember"]];
test("customer concentration: one customer's share of the latest year's revenue, never a group, receivables or a region", () => {
  const html = [
    ctx("a", [["srt:MajorCustomersAxis", "nvda:CustomerOneMember"], ...revenue, ["us-gaap:StatementBusinessSegmentsAxis", "nvda:ComputeAndNetworkingSegmentMember"]]), pct("a", "22"),
    ctx("r", [["srt:MajorCustomersAxis", "nvda:CustomerOneMember"], ["us-gaap:ConcentrationRiskByBenchmarkAxis", "us-gaap:AccountsReceivableMember"]]), pct("r", "25"),
    ctx("g", [["srt:StatementGeographicalAxis", "country:TW"], ["srt:MajorCustomersAxis", "nvda:UnitedStatesAndEuropeBasedEndCustomersMember"], ...revenue]), pct("g", "76"),
    ctx("t", [["srt:MajorCustomersAxis", "intc:ThreeLargestCustomersMember"], ...revenue]), pct("t", "43"),
    ctx("old", [["srt:MajorCustomersAxis", "nvda:CustomerOneMember"], ...revenue], "2024-01-29", "2025-01-26"), pct("old", "30"),
  ].join("");
  assert.deepEqual(customerConcentration(html, "2026-01-25"), { pct: 22, name: null });
  const named = ctx("d", [["srt:MajorCustomersAxis", "intc:DellIncMember"], ...revenue], "2024-12-29", "2025-12-27") + pct("d", "19")
    + ctx("hp", [["srt:MajorCustomersAxis", "intc:TotalAsPercentageOfTotalRevenueMember"], ...revenue], "2024-12-29", "2025-12-27") + pct("hp", "55");
  assert.deepEqual(customerConcentration(named, "2025-12-27"), { pct: 19, name: "Dell Inc" });
  assert.equal(customerConcentration(ctx("s", [["srt:MajorCustomersAxis", "x:CustomerAMember"], ...revenue]) + pct("s", "8"), "2026-01-25"), null, "under 10%");
});

test("reading a company: the index, its Item 5.02 reports (newest first, the first departure kept) and its latest reports; an unreadable document claims nothing", async () => {
  const subs = submissions([["8-K", "2026-06-11", "5.02"], ["8-K", "2025-05-14", "5.02"], ["10-Q", "2026-11-06"], ["10-K", "2026-02-25"]]);
  const filings = [{ accession: "0000731766-20-000012", form: "10-Q", filed: "2026-11-06", end: "2026-09-30", url: "https://www.sec.gov/q.htm", inline: true },
    { accession: "0000731766-21-000013", form: "10-K", filed: "2026-02-25", end: "2025-12-31", url: "https://www.sec.gov/k.htm", inline: true }];
  const docs = {
    "doc0.htm": item502("Mary Major, the Company's Chief Financial Officer, resigned effective immediately."),
    "doc1.htm": item502("Andrew Witty, Chief Executive Officer, decided to step down, effective May 12, 2025."),
  };
  const fetched = [];
  const fetchText = async url => { fetched.push(url); const doc = url.split("/").at(-1); if (docs[doc]) return docs[doc]; if (url.endsWith("q.htm")) throw new Error("unreachable"); return "<html>Item 9A. Our disclosure controls and procedures were effective as of December 31, 2025.</html>"; };
  const events = await readRiskEvents("731766", subs, filings, fetchText, NOW);
  assert.deepEqual(events.map(e => [e.kind, e.role, e.filed]), [["officer", "CFO", "2026-06-11"]]);
  assert.ok(fetched.some(u => u.endsWith("q.htm")), "the latest report is the 10-Q (newer than the 10-K)");
});

const company = (ticker, extra = {}) => ({ ...emptyFinancials(ticker, "unavailable", new Date(NOW).toISOString()), ticker, status: "ready", quarterSourceUrl: "https://www.sec.gov/x.htm",
  quarterRevenue: { value: 100e9, unit: "USD", start: "2026-07-01", end: "2026-09-30", filed: "2026-11-05", accession: null, tag: "Revenues", basis: "us-gaap" },
  previousQuarterRevenue: { value: 80e9, unit: "USD", start: "2025-07-01", end: "2025-09-30", filed: null, accession: null, tag: "Revenues", basis: "us-gaap" },
  quarterRevenueGrowth: 25, quarterOperatingMargin: 30, quarterFcfMargin: 20, quarterMargins: [{ periodEnd: "2026-09-30", value: 30 }, { periodEnd: "2026-06-30", value: 31 }, { periodEnd: "2026-03-31", value: 29 }, { periodEnd: "2025-12-31", value: 28 }], ...extra });
test("the card: filing events are the first weaknesses, each linked to the SEC filing; no relative or padded point; the summary cautions with its date", () => {
  const unh = company("UNH", { riskEvents: [{ kind: "cyber", form: "8-K", filed: "2024-02-22", url: "https://www.sec.gov/Archives/edgar/data/731766/000073176624000040/unh-20240221.htm" },
    { kind: "officer", form: "8-K", filed: "2025-05-14", url: "https://www.sec.gov/Archives/edgar/data/731766/000073176625000134/unh-20250512.htm", role: "CEO" }] });
  const items = listedTraits(unh, [{ id: "revenue-growth", kind: "strength", short: { ja: "売上成長 +25.0%", en: "Revenue growth +25.0%" }, detail: { ja: "", en: "" } }], NOW);
  const weak = items.filter(i => i.kind === "weakness");
  assert.deepEqual(weak.map(i => i.short.ja), ["重大なサイバー事案を開示（8-K 2024年2月22日）", "CEOが退任（1か月以内）（8-K 2025年5月14日）"]);
  assert.ok(weak.every(i => /^https:\/\/www\.sec\.gov\//.test(i.source.url)));
  // A filing event is not a prepared point: the detail panel leaves it out.
  assert.ok(!detailTraits({ ...unh, preparedAnalysis: { items: [] } }, NOW).some(i => i.id.startsWith("risk-")));
  // A link that is not the SEC's is never shown.
  assert.equal(listedTraits(company("X", { riskEvents: [{ kind: "cyber", form: "8-K", filed: "2024-02-22", url: "https://example.com/x" }] }), [], NOW).filter(i => i.id.startsWith("risk-")).length, 0);
  // No event, no prepared weakness, margin steady, every factor sound: no weakness at all (never "relatively weakest" or "below X").
  const sound = company("SND", { quarterMargins: [{ periodEnd: "2026-09-30", value: 31 }, { periodEnd: "2026-06-30", value: 30 }, { periodEnd: "2026-03-31", value: 29 }, { periodEnd: "2025-12-31", value: 28 }] });
  const plain = listedTraits(sound, [], NOW);
  assert.ok(!plain.some(i => i.kind === "weakness"), JSON.stringify(plain));
  assert.ok(!plain.some(i => /相対的|より低い|より高い|Relatively|below|above/.test(i.short.ja + i.short.en)));
  // A margin down from the quarter before is a factual trend point.
  const down = listedTraits(company("DWN", { quarterMargins: [{ periodEnd: "2026-09-30", value: 28 }, { periodEnd: "2026-06-30", value: 31 }, { periodEnd: "2026-03-31", value: 29 }, { periodEnd: "2025-12-31", value: 28 }], quarterOperatingMargin: 28 }), [], NOW);
  assert.deepEqual(down.filter(i => i.kind === "weakness").map(i => i.short.ja), ["営業利益率 前四半期 31.0→28.0%"]);
  // The summary's caution: the event as a clause with its date.
  const peer = company("PEER", { quarterRevenueGrowth: 5, quarterOperatingMargin: 10, quarterFcfMargin: 5 });
  const ja = overallComparison([unh, peer], "ja", NOW).description, en = overallComparison([unh, peer], "en", NOW).description;
  assert.match(ja, /ただし、UNHは2024年2月22日の8-Kで重大なサイバー事案を開示しています。$/);
  assert.match(en, /However, UNH's 8-K \(Feb 22, 2024\) discloses a material cybersecurity incident\.$/);
  for (const text of [ja, en]) assert.ok(!mentionsSharePrice(text), text);
  assert.deepEqual(riskEventClause({ kind: "customer", form: "10-K", filed: "2026-01-23", url: "u", pct: 19, customer: "Dell Inc" }).ja, "最大顧客（Dell Inc）が売上の19%を占めます（10-K 2026年1月23日）");
});

// NVIDIA's Q3 FY2027 release as the monitor read it (issuer_result_flash.parse_nvidia on the Nov 17 Exhibit 99.1).
const NVDA_FLASH = { researchId: "ir-flash-143875704296938", kind: "earnings", ticker: "NVDA", period: "Q3 FY2027", method: null, publisher: "NVIDIA IR",
  url: "https://www.sec.gov/Archives/edgar/data/1045810/000104581026000088/nvda-20261117.htm", publishedAt: "2026-11-17T21:22:03.895+00:00",
  facts: [{ key: "revenue", ja: "売上高", en: "Revenue", value: "$115.8B", comparisons: { yearAgo: "$57B" } }, { key: "gross-margin", ja: "粗利益率", en: "Gross margin", value: "74.8%", comparisons: { yearAgo: "73.4%" } },
    { key: "net-income", ja: "純損益", en: "Net income / (loss)", value: "$65.3B", comparisons: { yearAgo: "$31.9B" } }, { key: "operating-income", ja: "営業利益", en: "Operating income", value: "$77.5B", comparisons: { yearAgo: "$36B" } }] };
const nvdaFiling = () => company("NVDA", { quarterRevenue: { value: 96221e6, unit: "USD", start: "2026-04-27", end: "2026-07-26", filed: "2026-08-26", accession: "0001045810-26-000075", tag: "Revenues", basis: "us-gaap" },
  quarterSourceUrl: "https://www.sec.gov/Archives/edgar/data/1045810/000104581026000075/nvda-20260726.htm", quarterOperatingMargin: 66.2, quarterRevenueGrowth: 105.9, quarterFcfMargin: 22.2,
  quarterMargins: [{ periodEnd: "2026-07-26", value: 66.2 }, { periodEnd: "2026-04-26", value: 65.6 }, { periodEnd: "2026-01-25", value: 65.0 }, { periodEnd: "2025-10-26", value: 63.2 }],
  balance: { end: "2026-07-26", sourceUrl: "", filed: "2026-08-26", cash: { value: 22e9, unit: "USD", start: null, end: "2026-07-26", filed: null, accession: null, tag: "c", basis: "us-gaap" }, currentAssets: null, currentLiabilities: null, currentRatio: 4.59, debtCurrent: null, debtNoncurrent: null, shortBorrowings: null, leaseCurrent: null, leaseNoncurrent: null, debtTotal: { value: 8e9, source: "total" } } });
test("a release not yet in a 10-Q (NVDA, Nov 29): revenue and operating income from the monitor's checked reading of the 8-K, the rest from the previous quarter, said so", () => {
  assert.equal(nextQuarterEnd("2026-07-26"), "2026-10-25"); assert.equal(nextQuarterEnd("2026-06-30"), "2026-09-30"); assert.equal(nextQuarterEnd("2026-09-30"), "2026-12-31");
  const brief = releaseBrief([NVDA_FLASH], "NVDA", "2026-11-17", "1045810");
  assert.equal(brief, NVDA_FLASH);
  assert.equal(releaseBrief([{ ...NVDA_FLASH, method: "llm" }], "NVDA", "2026-11-17", "1045810"), null, "only the deterministic table reading");
  assert.equal(releaseBrief([{ ...NVDA_FLASH, url: "https://example.com/x.htm" }], "NVDA", "2026-11-17", "1045810"), null, "only the company's own filing or host");
  assert.equal(releaseBrief([NVDA_FLASH], "NVDA", "2026-11-25", "1045810"), null, "another release");
  const c = releaseOverlay(nvdaFiling(), brief, "2026-11-17");
  assert.equal(c.quarterRevenue.end, "2026-10-25"); assert.equal(c.quarterRevenue.value, 115.8e9); assert.equal(c.quarterRevenue.tag, "EarningsRelease");
  assert.equal(c.quarterRevenueGrowth.toFixed(1), "103.2"); assert.equal(c.quarterOperatingMargin.toFixed(1), "66.9");
  assert.deepEqual(c.quarterMargins.map(m => m.periodEnd), ["2026-10-25", "2026-07-26", "2026-04-26", "2026-01-25"]);
  assert.equal(c.balanceFromQuarter, "2026-07-26"); assert.equal(c.quarterFcfMargin, 22.2, "cash flow stays the filing's previous quarter");
  assert.deepEqual(c.release, { period: "Q3 FY2027", day: "2026-11-17", url: NVDA_FLASH.url, publisher: "NVIDIA IR", fromQuarter: "2026-07-26" });
  const scores = Object.fromEntries(comparisonScores(c, NOW).map(s => [s.id, s.value]));
  for (const id of ["growth", "profitability", "cash", "financial"]) assert.notEqual(scores[id], null, id);
  // Without operating income with its year-ago value, or in another currency, nothing is laid over.
  assert.equal(releaseOverlay(nvdaFiling(), { ...brief, facts: brief.facts.filter(f => f.key !== "operating-income") }, "2026-11-17"), null);
  assert.equal(releaseOverlay(nvdaFiling(), { ...brief, facts: brief.facts.map(f => ({ ...f, value: f.value.replace("$", "€") })) }, "2026-11-17"), null);
  assert.equal(releaseOverlay(nvdaFiling(), brief, "2027-03-01"), null, "a release too long after the quarter is not this one");
});
