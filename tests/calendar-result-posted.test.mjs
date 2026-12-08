import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { calendarEvents, calendarPeriodKey, dateOnlyEvents, earningsPeriodKey, resultPosted, selectCalendarEvents } from "../lib/research/calendar.ts";
import { releaseSchedule } from "../lib/research/release-schedule.ts";

const read = path => readFileSync(new URL(`../${path}`, import.meta.url), "utf8");
const DAY = 86_400_000;

test("a stored quarter is matched whichever way it is written", () => {
  assert.equal(earningsPeriodKey("Q3 FY2027"), "Q3-2027");
  assert.equal(earningsPeriodKey("Q3 FY27"), "Q3-2027");
  assert.equal(earningsPeriodKey("Q2 FYE27"), "Q2-2027");
  assert.equal(earningsPeriodKey("q4 fy2026"), "Q4-2026");
  assert.equal(earningsPeriodKey("Q3 2026"), "Q3-2026");
  assert.equal(earningsPeriodKey("September 2026"), null);
  assert.equal(calendarPeriodKey({ id: "crwd-fq3-2027-call", kind: "earnings" }), "Q3-2027");
  assert.equal(calendarPeriodKey({ id: "nvda-q3-fy2027-call", kind: "earnings" }), "Q3-2027");
  assert.equal(calendarPeriodKey({ id: "ibm-q3-2026-call", kind: "earnings" }), "Q3-2026");
  assert.equal(calendarPeriodKey({ id: "klac-fq1-2027-results", kind: "earnings" }), "Q1-2027");
  assert.equal(calendarPeriodKey({ id: "pce-2026-11", kind: "economic" }), null);
  // Every upcoming earnings row names its quarter in its id, so the guard below can reach it.
  const now = Date.parse("2026-11-29T00:00:00Z");
  for (const event of selectCalendarEvents(calendarEvents, "earnings", "upcoming", now)) assert.ok(calendarPeriodKey(event), event.id);
});

test("an upcoming row is not upcoming once a result of the same company and quarter is stored, on any day (Nov 29: CRWD)", () => {
  // The row as it stood before the fix: Dec 1, while the result was stored on Nov 23 (eight days apart, past the 36-hour rule).
  const stale = { id: "crwd-fq3-2027-call", kind: "earnings", ticker: "CRWD", startsAt: "2026-12-01T14:00:00-08:00" };
  const stored = { ticker: "CRWD", at: Date.parse("2026-11-23T11:07:06.962Z"), period: "Q3 FY2027" };
  assert.equal(resultPosted(stale, [stored]), true);
  // Not for another quarter, another company, or a row without a stored period (that one keeps the 36-hour rule only).
  assert.equal(resultPosted(stale, [{ ...stored, period: "Q2 FY2027" }]), false);
  assert.equal(resultPosted(stale, [{ ...stored, ticker: "SNOW" }]), false);
  assert.equal(resultPosted(stale, [{ ...stored, period: null }]), false);
  assert.equal(resultPosted({ ...stale, id: "crwd-fq4-2027-call" }, [stored]), false);
  // The 36-hour rule is unchanged: same company near the row's time, and economic releases by indicator key.
  assert.equal(resultPosted(stale, [{ ticker: "CRWD", at: Date.parse("2026-12-01T21:10:00Z") }]), true);
  assert.equal(resultPosted({ id: "cpi-2026-12-10", kind: "economic", startsAt: "2026-12-10T08:30:00-05:00" }, [{ ticker: "econ:cpi", at: Date.parse("2026-12-10T13:30:00Z") }]), true);
  assert.equal(resultPosted({ id: "cpi-2026-12-10", kind: "economic", startsAt: "2026-12-10T08:30:00-05:00" }, [{ ticker: "econ:cpi", at: Date.parse("2026-11-10T13:30:00Z"), period: "Q3 2026" }]), false);
  // A date-only earnings row (no time) is matched by its quarter as well; a date-only economic row is left as it was.
  const klac = dateOnlyEvents.find(event => event.id === "klac-fq1-2027-results");
  assert.equal(resultPosted(klac, [{ ticker: "KLAC", at: Date.parse("2026-10-20T20:05:00Z"), period: "Q1 FY2027" }]), true);
  const fomc = dateOnlyEvents.find(event => event.kind === "economic" && event.id.startsWith("fomc-"));
  assert.equal(resultPosted(fomc, [{ ticker: "econ:fomc", at: Date.parse("2026-10-28T18:00:00Z") }]), false);
});

test("CrowdStrike's Q3 FY2027 call is on Nov 23 before the open, from its own release, and no longer watched on Dec 1", () => {
  const crwd = calendarEvents.find(event => event.id === "crwd-fq3-2027-call");
  assert.equal(crwd.startsAt, "2026-11-23T05:00:00-08:00");
  assert.equal(crwd.afterClose, undefined);
  assert.equal(crwd.sourceUrl, "https://www.sec.gov/Archives/edgar/data/1535527/000153552726000035/crwd-20261123xex991.htm");
  assert.equal(selectCalendarEvents(calendarEvents, "earnings", "upcoming", Date.parse("2026-11-29T00:00:00Z")).some(event => event.ticker === "CRWD"), false);
  const watched = releaseSchedule().filter(event => event.ticker === "CRWD");
  assert.deepEqual(watched.map(event => [event.id, event.at]), [["crwd-fq3-2027-call", "2026-11-23T13:00:00.000Z"]]);
  assert.ok(watched.every(event => Math.abs(Date.parse(event.at) - Date.parse("2026-12-01T22:00:00Z")) > DAY));
});

test("the calendar hides upcoming rows (timed and date-only) through the shared guard, with each result's stored quarter", () => {
  const calendar = read("app/research/calendar/event-calendar.tsx");
  assert.match(calendar, /resultPosted\(event, reported\)/);
  // audit-fixes-1208 B2: the lists with the FOMC statements as timed rows (calendarShownEvents / dateOnlyShownEvents).
  assert.match(calendar, /selectCalendarEvents\(calendarShownEvents, kind, "today-upcoming", now, zone\)[^\n]*\.filter\(event => !posted\(event\)\)/);
  assert.match(calendar, /selectDateOnlyEvents\(dateOnlyShownEvents, kind, "today-upcoming", now\)[^\n]*\.filter\(event => !posted\(event\)\)/);
  assert.doesNotMatch(calendar, /36 \* 3_600_000/, "the rule lives in lib/research/calendar.ts only");
  const panel = read("app/research/calendar/economic-results-panel.tsx");
  assert.match(panel, /export function reportedRows\([^)]*\): ReportedRow\[\]/);
  assert.match(panel, /period: periodOf\(row\.ticker, at\)/);
});
