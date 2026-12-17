// Owner, Dec 18 06:30 JST (MU card at 390px): 「決算終わったんだからすぐに次回決算に今日の日付を消すこと」. Micron reported on Dec 17 after the
// close and its results card was published at 2026-12-17T21:08:53Z, yet 次回決算 still read 「12月17日」. A date now goes as soon as the
// site has published that company's results on it, and in any case once the day is past in New York time.
import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { calendarEvents, dateOnlyEarnings } from "../lib/research/calendar.ts";
import { nextEarningsFacts, nextEarningsFromSite, nextEarningsSoon, nextEarningsText, newYorkDate, parseNextEarnings, reportedDays, earningsDateOver } from "../lib/research/market-quote.ts";

const read = path => readFileSync(new URL(`../${path}`, import.meta.url), "utf8");
const events = [...calendarEvents, ...dateOnlyEarnings];
// The results feed's own entry for MU (https://techphase.app/api/research/earnings-results?month=2026-12), with the fields the rule reads.
const MU_RESULT = { id: "481086341133", kind: "earnings", ticker: "MU", period: "Q1 FY2027", publishedAt: "2026-12-17T21:06:35.842+00:00", publicAt: "2026-12-17T21:08:53.901+00:00" };
const OTHER = { kind: "earnings", ticker: "ORCL", publicAt: "2026-12-14T21:23:37.690+00:00" };

/** The 次回決算 cell of the MU card at `iso`, given what the results feed holds then and the provider's kept date (undefined: no copy). */
function cell(iso, briefs, stored) {
  const now = Date.parse(iso), today = newYorkDate(now);
  const listed = nextEarningsFromSite("MU", events, today);
  // loadMarketFacts consults the feed only around a date (today or tomorrow in New York).
  const reported = nextEarningsSoon(listed, now) || nextEarningsSoon(stored, now) ? reportedDays("MU", briefs) : new Set();
  return nextEarningsText(nextEarningsFacts("MU", events, today, reported, stored), "ja");
}

test("次回決算 (MU, Dec 17): the date shows before the results, goes the moment they are published, and stays gone the next day", () => {
  // Before: Dec 17 16:00 ET, results not yet out.
  assert.equal(newYorkDate(Date.parse("2026-12-17T21:00:00Z")), "2026-12-17");
  assert.equal(cell("2026-12-17T21:00:00Z", [OTHER]), "12月17日");
  assert.equal(cell("2026-12-17T21:08:52Z", [OTHER]), "12月17日");
  // After: the results card is public (21:08:53Z): no later date in the calendar, so the existing "no date" state, 未発表.
  assert.equal(cell("2026-12-17T21:09:00Z", [OTHER, MU_RESULT]), "未発表");
  assert.equal(cell("2026-12-17T21:09:00Z", [OTHER, MU_RESULT], "2026-12-17"), "未発表", "the provider's kept Dec 17 goes too");
  // The provider lists a later date: that one is shown.
  assert.equal(cell("2026-12-17T21:09:00Z", [MU_RESULT], "2027-03-18"), "3月18日");
  // The next day (New York): gone even if the results feed cannot answer. The provider's list (read by the minute job once the results
  // were out) has no later date: 未発表; with no copy at all it stays the existing "could not be read" state, never 12月17日.
  assert.equal(cell("2026-12-18T15:00:00Z", null, null), "未発表");
  assert.equal(cell("2026-12-18T15:00:00Z", null, "2026-12-17"), "未発表");
  assert.equal(cell("2026-12-18T15:00:00Z", null), "—");
});

test("次回決算: the day is New York's, not UTC's (00:00–05:00 UTC is still the evening before in New York)", () => {
  // Dec 18 02:00 UTC = Dec 17 21:00 ET: without a published result the date is still today's.
  assert.equal(cell("2026-12-18T02:00:00Z", []), "12月17日");
  assert.equal(cell("2026-12-18T02:00:00Z", [MU_RESULT]), "未発表");
  assert.equal(cell("2026-12-18T05:00:00Z", [], null), "未発表");
});

test("次回決算: a result counts on its own New York date or the day before (a release the evening before), never for a later quarter", () => {
  assert.deepEqual([...reportedDays("MU", [MU_RESULT, OTHER])], ["2026-12-17"]);
  assert.deepEqual([...reportedDays("MU", [{ ...MU_RESULT, kind: "monthly-sales" }])], []);
  assert.deepEqual([...reportedDays("MU", null)], []);
  assert.deepEqual([...reportedDays("TSM", [{ kind: "earnings", ticker: "TSM", researchId: "ir-monthly-tsm-2026-11", publicAt: "2027-01-15T06:00:00Z" }])], [], "a monthly sales report is not 決算");
  const reported = reportedDays("MU", [MU_RESULT]);
  assert.equal(earningsDateOver("2026-12-17", "2026-12-17", reported), true);
  assert.equal(earningsDateOver("2026-12-18", "2026-12-17", reported), true, "published the evening before the listed day");
  assert.equal(earningsDateOver("2027-03-18", "2026-12-17", reported), false, "the next quarter's date stays");
  assert.equal(earningsDateOver("2026-12-16", "2026-12-17"), true, "past in New York");
  // The provider's list read after the results: the reported date is skipped, the next one kept.
  assert.equal(parseNextEarnings({ earnings: [{ date: "2027-03-18" }, { date: "2026-12-17" }] }, "2026-12-17", reported), "2027-03-18");
  assert.equal(parseNextEarnings({ earnings: [{ date: "2026-12-17" }] }, "2026-12-17", reported), null);
  // A company with nothing published keeps its date.
  assert.equal(nextEarningsFromSite("MU", events, "2026-12-17", reportedDays("MU", [OTHER])), "2026-12-17");
});

test("次回決算: every place reads the rule at its source (the facts), the CDN and the page ask again within a minute around a date", () => {
  assert.equal(nextEarningsSoon("2026-12-17", Date.parse("2026-12-17T15:00:00Z")), true);
  assert.equal(nextEarningsSoon("2026-12-18", Date.parse("2026-12-17T15:00:00Z")), true);
  assert.equal(nextEarningsSoon("2027-03-18", Date.parse("2026-12-17T15:00:00Z")), false);
  assert.equal(nextEarningsSoon(null, Date.parse("2026-12-17T15:00:00Z")), false);
  const data = read("lib/research/market-data.ts");
  const facts = data.slice(data.indexOf("export async function loadMarketFacts"), data.indexOf("let monitoredRun"));
  assert.match(facts, /today = newYorkDate\(now\)/);
  assert.match(facts, /const reported = await reportedNear\(ticker, \[listed\], now\)/);
  assert.match(facts, /nextEarningsFacts\(ticker, events, today, await reportedNear\(ticker, \[listed, stored \?\? null\], now\), stored\)/);
  assert.match(data, /reportedDays\(ticker, await recentBriefs\(now\)/, "the results feed's shared read (one a minute)");
  assert.match(data, /readNextEarnings\(t, today, "warm", reported\.get\(t\)\)/, "the minute job reads the next date for a reported company");
  assert.doesNotMatch(facts, /toISOString\(\)\.slice\(0, 10\)/, "no UTC day");
  const route = read("app/api/research/market/facts/route.ts");
  assert.match(route, /nextEarningsSoon\(facts\.nextEarnings, Date\.now\(\)\) \? "public, s-maxage=60"/);
  const hook = read("app/research/price/use-market.ts");
  assert.match(hook, /read\.nextEarnings < newYorkDate\(Date\.now\(\)\) \? \{ \.\.\.read, nextEarnings: null, nextEarningsKnown: true \}/);
  assert.match(hook, /body\.complete === false \|\| nextEarningsSoon\(/);
  // EPS, 時価総額 and 配当利回り are untouched.
  assert.match(facts, /eps: value\?\.eps \?\? null, marketCap: value\?\.marketCap \?\? null, dividendYield: value\?\.dividendYield \?\? null, \.\.\.next/);
});
