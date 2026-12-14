import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { parseFavoriteStocks, toggleFavoriteStock } from "../lib/research/favorites.ts";
import { calendarEvents, economicResults, dateOnlyEvents, selectDateOnlyEarnings, selectDateOnlyEvents, calendarDateKey, selectCalendarEvents } from "../lib/research/calendar.ts";

const coverage = JSON.parse(readFileSync(new URL("../lib/research/calendar-coverage.json", import.meta.url), "utf8"));
const eventCalendarSource = readFileSync(new URL("../app/research/calendar/event-calendar.tsx", import.meta.url), "utf8");
const calendarHandoffBytes = readFileSync(new URL("../docs/CALENDAR-HANDOFF.md", import.meta.url));

test("favorite storage tolerates invalid JSON and rejects non-ticker values", () => {
  for (const raw of [null, "{", "null", "{}", '"MU"']) assert.deepEqual(parseFavoriteStocks(raw), []);
  assert.deepEqual(parseFavoriteStocks(JSON.stringify(["MU", "MU", "NVDA", 1, null, "<script>", "mu", "BRK.B"])), ["MU", "NVDA", "BRK.B"]);
  assert.deepEqual(parseFavoriteStocks(" ".repeat(10001)), []);
});

test("favorite toggles preserve other choices and survive serialization", () => {
  const initial = ["MU", "NBIS"];
  const added = toggleFavoriteStock(initial, "BE");
  assert.deepEqual(initial, ["MU", "NBIS"]);
  assert.deepEqual(parseFavoriteStocks(JSON.stringify(added)), ["MU", "NBIS", "BE"]);
  assert.deepEqual(toggleFavoriteStock(added, "NBIS"), ["MU", "BE"]);
  assert.deepEqual(toggleFavoriteStock(added, "../invalid"), added);
});

test("Japan calendar dates account for midnight and US daylight saving", () => {
  const call = calendarEvents.find((event) => event.id === "mu-fq4-2026-call");
  assert.equal(calendarDateKey(call.startsAt), "2026-10-01");
  const time = (date) => new Intl.DateTimeFormat("en-GB", { timeZone: "Asia/Tokyo", hour: "2-digit", minute: "2-digit" }).format(new Date(date));
  assert.equal(time(call.startsAt), "05:30");
  assert.equal(time("2026-10-02T08:30:00-04:00"), "21:30");
  assert.equal(time("2026-11-06T08:30:00-05:00"), "22:30");
  assert.equal(calendarDateKey("2026-12-09T14:00:00-05:00"), "2026-12-10");
});

test("calendar filters use Japan months and exclude past events from upcoming", () => {
  const now = Date.parse("2026-10-01T00:00:00Z");
  const muEvents = calendarEvents.filter((event) => event.ticker === "MU");
  assert.equal(selectCalendarEvents(muEvents, "earnings", "2026-10", now).length, 1);
  assert.equal(selectCalendarEvents(muEvents, "earnings", "2026-09", now).length, 0);
  // The Sep 30 call has passed; only the next one (Dec 17, added 11/26) is upcoming.
  assert.deepEqual(selectCalendarEvents(muEvents, "earnings", "upcoming", now).map((event) => event.id), ["mu-fq1-2027-call"]);
  assert.ok(selectCalendarEvents(calendarEvents, "economic", "upcoming", now).every((event) => Date.parse(event.startsAt) >= now && event.kind === "economic"));
});

test("today and upcoming keeps the employment release after its scheduled time", () => {
  const now = Date.parse("2026-10-02T12:39:00Z");
  const events = selectCalendarEvents(calendarEvents, "economic", "today-upcoming", now);
  assert.ok(events.some(event => event.id === "jobs-2026-10-02"));
  assert.ok(!selectCalendarEvents(calendarEvents, "economic", "today-upcoming", Date.parse("2026-10-02T15:00:00Z")).some(event => event.id === "jobs-2026-10-02"));
  assert.ok(selectCalendarEvents(calendarEvents, "economic", "today-upcoming", Date.parse("2026-10-02T15:00:00Z"), "America/New_York").some(event => event.id === "jobs-2026-10-02"));
});

test("registered schedules are ordered, unique and linked to official sources", () => {
  assert.equal(new Set(calendarEvents.map((event) => event.id)).size, calendarEvents.length);
  // ADP's employment report (Wednesday, 8:15 a.m. ET, two days before the BLS jobs report) is on the calendar (owner, Nov 4).
  const adp = calendarEvents.filter((event) => event.id.startsWith("adp-"));
  assert.deepEqual(adp.map((event) => event.startsAt), ["2026-11-04T08:15:00-05:00", "2026-12-02T08:15:00-05:00", "2027-01-06T08:15:00-05:00", "2027-02-03T08:15:00-05:00", "2027-03-03T08:15:00-05:00", "2027-03-31T08:15:00-04:00"]);
  for (const event of adp) {
    assert.equal(event.kind, "economic");
    const jobs = calendarEvents.find((row) => row.id.startsWith("jobs-") && Date.parse(row.startsAt) > Date.parse(event.startsAt));
    // March 31, 2027 comes two days before BLS's April 2 report, past the calendar's horizon (the end of March).
    if (!jobs && event.startsAt === "2027-03-31T08:15:00-04:00") continue;
    assert.equal(Math.round((Date.parse(jobs.startsAt) - Date.parse(event.startsAt)) / 86400000), 2, "two days before the BLS jobs report (08:30 vs 08:15 rounds to 2 days)");
  }
  let previous = 0;
  for (const event of calendarEvents) {
    const timestamp = Date.parse(event.startsAt);
    assert.ok(Number.isFinite(timestamp) && timestamp >= previous);
    previous = timestamp;
    assert.ok(event.title.ja && event.title.en);
    assert.ok(["www.bls.gov", "www.bea.gov", "mediacenter.adp.com", "investors.micron.com", "ir.netflix.net", "investor.asml.com", "investor.sandisk.com", "investor.tsmc.com", "investor.lamresearch.com", "ir.kla.com", "www.gevernova.com", "www.adobe.com", "news.microsoft.com", "www.bloomenergy.com", "www.sec.gov", "ir.amd.com", "www.arista.com", "newsroom.arm.com", "investor.lumentum.com", "investor.vistracorp.com", "newsroom.ibm.com", "s21.q4cdn.com", "s205.q4cdn.com", "www.seagate.com", "www.intc.com", "www.aboutamazon.com", "abc.xyz", "investor.apple.com", "investors.palantir.com", "ir.asteralabs.com", "investor.qualcomm.com", "ir.coherent.com", "investors.ionq.com", "investors.ao-inc.com", "iren.com", "investors.constellationenergy.com", "investors.coreweave.com", "ir.appliedmaterials.com", "nvidianews.nvidia.com", "nebius.com", "www.federalreserve.gov", "www.paloaltonetworks.com", "investor.marvell.com", "ir.crowdstrike.com", "www.snowflake.com", "investors.delltechnologies.com", "investors.credosemi.com", "investors.broadcom.com", "investor.oracle.com"].includes(new URL(event.sourceUrl).hostname));
    if (event.sourceName === "BLS") {
      assert.equal(new Intl.DateTimeFormat("en-GB", { timeZone: event.sourceTimezone, hour: "2-digit", minute: "2-digit" }).format(new Date(event.startsAt)), "08:30");
    }
  }
});

test("PCE schedules and actuals preserve official periods, Eastern DST and price measures", () => {
  const pce = calendarEvents.filter(event => event.id.startsWith("pce-"));
  assert.deepEqual(pce.map(event => event.id), ["pce-2026-08", "pce-2026-09", "pce-2026-10", "pce-2026-11", "pce-2026-12", "pce-2027-01", "pce-2027-02"]);
  const time = date => new Intl.DateTimeFormat("en-GB", { timeZone: "Asia/Tokyo", hour: "2-digit", minute: "2-digit" }).format(new Date(date));
  assert.deepEqual(pce.map(event => time(event.startsAt)), ["21:30", "21:30", "22:30", "22:30", "22:30", "22:30", "21:30"]);
  assert.equal(selectCalendarEvents(pce, "economic", "upcoming", Date.parse("2026-09-30T14:00Z")).length, 6);
  const result = economicResults.find(event => event.id === "pce-2026-08");
  assert.equal(result.sourceName, "BEA");
  assert.equal(result.releasedAt, pce[0].startsAt);
  assert.match(result.result.ja, /前月比\+0\.3%・前年比\+3\.4%/);
  assert.match(result.detail.ja, /前月比\+0\.2%・前年比\+3\.0%/);
  assert.equal(new Set(economicResults.map(event => event.id)).size, economicResults.length);
  const adpResult = economicResults.find(event => event.id === "adp-2026-10");
  assert.ok(adpResult && /\+86,000人/.test(adpResult.result.ja) && adpResult.sourceUrl.startsWith("https://www.prnewswire.com/") && adpResult.verifiedOn === "2026-11-04", "tonight's ADP result is on the list");
  // The midterms (Nov 3): a result row exists, it says who called it, names its source, and says certification comes later, and it carries no seat count.
  const midterm = economicResults.find(event => event.id === "us-midterm-2026-11-03");
  assert.ok(midterm && midterm.sourceUrl.startsWith("https://") && midterm.verifiedOn === "2026-11-04");
  assert.match(midterm.result.ja, /民主党が下院・上院とも多数を獲得.*当確/); assert.match(midterm.detail.ja, /認定は数週間/); assert.match(midterm.title.ja, /日本時間4日/);
  assert.doesNotMatch(midterm.result.ja + midterm.detail.ja, /\d+\s*議席|\d+\s*seats/);
});

test("Eastern month filters follow the displayed date across the Japan midnight boundary", () => {
  const events = calendarEvents.filter((event) => event.ticker === "MU");
  assert.equal(calendarDateKey(events[0].startsAt, "America/New_York"), "2026-09-30");
  assert.equal(selectCalendarEvents(events, "earnings", "2026-09", 0, "America/New_York").length, 1);
  assert.equal(selectCalendarEvents(events, "earnings", "2026-10", 0, "America/New_York").length, 0);
});
test("Taiwan and Pacific timestamps convert to the right Eastern and Japan dates", () => {
  const tsm = calendarEvents.find((event) => event.id === "tsm-q3-2026-call");
  const netflix = calendarEvents.find((event) => event.ticker === "NFLX");
  const time = (date, zone) => new Intl.DateTimeFormat("en-GB", { timeZone: zone, hour: "2-digit", minute: "2-digit" }).format(new Date(date));
  assert.equal(time(tsm.startsAt, "America/New_York"), "02:00");
  assert.equal(time(tsm.startsAt, "Asia/Tokyo"), "15:00");
  assert.equal(calendarDateKey(tsm.startsAt, "Asia/Taipei"), "2026-10-15");
  assert.match(tsm.note.en, /conference start.*not the publication time/i);
  assert.equal(time(netflix.startsAt, "America/New_York"), "16:01");
  assert.equal(calendarDateKey(netflix.startsAt), "2026-10-21");
});

test("Sandisk call keeps the official Eastern time and release/call distinction", () => {
  const sandisk = calendarEvents.find((event) => event.id === "sndk-fq1-2027-call");
  const time = (date, zone) => new Intl.DateTimeFormat("en-GB", { timeZone: zone, hour: "2-digit", minute: "2-digit" }).format(new Date(date));
  assert.equal(sandisk.sourceTimezone, "America/New_York");
  assert.equal(time(sandisk.startsAt, "America/New_York"), "16:30");
  assert.equal(time(sandisk.startsAt, "Asia/Tokyo"), "05:30");
  assert.equal(calendarDateKey(sandisk.startsAt), "2026-10-30");
  assert.match(sandisk.note.en, /call start, not the publication time/i);
});

test("date-only earnings keep the official date without fabricating a time", () => {
  const now = Date.parse("2026-09-22T12:00:00Z");
  assert.equal(selectDateOnlyEarnings("2026-09", now).length, 0);
  assert.deepEqual(selectDateOnlyEarnings("2026-10", now).map((event) => event.date), ["2026-10-28"]);
  assert.equal(selectDateOnlyEarnings("upcoming", Date.parse("2026-10-14T21:59:00Z")).length, 1);
  assert.equal(selectDateOnlyEarnings("upcoming", Date.parse("2026-10-28T07:00:00Z")).length, 1);
  // META and STX are timed calls now (official release dates and times, Oct 20): not date-only any more.
  assert.deepEqual(dateOnlyEvents.filter((event) => ["META", "STX"].includes(event.ticker)), []);
  assert.deepEqual(calendarEvents.filter((event) => ["META", "STX", "INTC", "AMZN", "NOW"].includes(event.ticker)).map((event) => [event.ticker, event.startsAt]),
    [["META", "2026-10-21T13:30:00-07:00"], ["STX", "2026-10-27T14:00:00-07:00"], ["NOW", "2026-10-28T14:00:00-07:00"], ["INTC", "2026-10-29T14:00:00-07:00"], ["AMZN", "2026-10-29T14:00:00-07:00"]]);
});

test("an economic release leaves the upcoming list once its result is posted", () => {
  // The rule is shared (lib/research/calendar.ts resultPosted, Nov 29) and the calendar applies it to its upcoming rows.
  assert.match(readFileSync(new URL("../lib/research/calendar.ts", import.meta.url), "utf8"), /econ:\$\{/);
  assert.match(eventCalendarSource, /resultPosted\(event, reported\)/);
  assert.match(readFileSync(new URL("../app/research/calendar/economic-results-panel.tsx", import.meta.url), "utf8"), /ticker: `econ:/);
});

test("ASML keeps exact Amsterdam release and call times as separate events", () => {
  const release = calendarEvents.find((event) => event.id === "asml-q3-2026-release");
  const call = calendarEvents.find((event) => event.id === "asml-q3-2026-call");
  const time = (date, zone) => new Intl.DateTimeFormat("en-GB", { timeZone: zone, hour: "2-digit", minute: "2-digit" }).format(new Date(date));
  assert.equal(release.startsAt, "2026-10-14T07:00:00+02:00");
  assert.equal(call.startsAt, "2026-10-14T15:00:00+02:00");
  assert.equal(release.sourceTimezone, "Europe/Amsterdam");
  assert.equal(call.sourceTimezone, "Europe/Amsterdam");
  assert.equal(time(release.startsAt, "Europe/Amsterdam"), "07:00");
  assert.equal(time(call.startsAt, "Europe/Amsterdam"), "15:00");
  assert.equal(time(release.startsAt, "America/New_York"), "01:00");
  assert.equal(time(call.startsAt, "America/New_York"), "09:00");
  assert.equal(time(release.startsAt, "Asia/Tokyo"), "14:00");
  assert.equal(time(call.startsAt, "Asia/Tokyo"), "22:00");
  assert.match(release.note.en, /results release time/i);
  assert.match(call.note.en, /separate from the results release time/i);
  assert.equal(dateOnlyEvents.some((event) => event.ticker === "ASML"), false);
});

test("Adobe call keeps the official Pacific time and release/call distinction", () => {
  const adobe = calendarEvents.find((event) => event.id === "adbe-fq4-2026-call");
  assert.equal(adobe.startsAt, "2026-12-09T14:00:00-08:00");
  assert.equal(adobe.sourceTimezone, "America/Los_Angeles");
  assert.match(adobe.note.en, /call start, not the publication time/i);
  assert.equal(calendarDateKey(adobe.startsAt, "America/New_York"), "2026-12-09");
  assert.equal(calendarDateKey(adobe.startsAt, "Asia/Tokyo"), "2026-12-10");
});

test("GE Vernova webcast keeps the official Eastern time and release/call distinction", () => {
  const gev = calendarEvents.find((event) => event.id === "gev-q3-2026-webcast");
  assert.equal(gev.startsAt, "2026-10-28T07:30:00-04:00");
  assert.equal(gev.sourceTimezone, "America/New_York");
  assert.match(gev.note.en, /webcast start, not the publication time/i);
  assert.equal(calendarDateKey(gev.startsAt, "America/New_York"), "2026-10-28");
  assert.equal(calendarDateKey(gev.startsAt, "Asia/Tokyo"), "2026-10-28");
});

test("Lam Research call keeps the official Pacific time and release/call distinction", () => {
  const lam = calendarEvents.find((event) => event.id === "lrcx-september-2026-call");
  const time = (date, zone) => new Intl.DateTimeFormat("en-GB", { timeZone: zone, hour: "2-digit", minute: "2-digit" }).format(new Date(date));
  assert.equal(lam.startsAt, "2026-10-21T14:00:00-07:00");
  assert.equal(lam.sourceTimezone, "America/Los_Angeles");
  assert.equal(time(lam.startsAt, "America/New_York"), "17:00");
  assert.equal(time(lam.startsAt, "Asia/Tokyo"), "06:00");
  assert.equal(calendarDateKey(lam.startsAt, "Asia/Tokyo"), "2026-10-22");
  assert.match(lam.note.en, /call start, not the publication time/i);
});

test("KLA keeps its date-only results release separate from the exact Pacific webcast time", () => {
  const call = calendarEvents.find((event) => event.id === "klac-fq1-2027-call");
  const release = dateOnlyEvents.find((event) => event.id === "klac-fq1-2027-results");
  const time = (date, zone) => new Intl.DateTimeFormat("en-GB", { timeZone: zone, hour: "2-digit", minute: "2-digit" }).format(new Date(date));
  assert.equal(call.startsAt, "2026-10-28T14:00:00-07:00");
  assert.equal(call.sourceTimezone, "America/Los_Angeles");
  assert.equal(time(call.startsAt, "America/New_York"), "17:00");
  assert.equal(time(call.startsAt, "Asia/Tokyo"), "06:00");
  assert.equal(calendarDateKey(call.startsAt, "Asia/Tokyo"), "2026-10-29");
  assert.match(call.note.en, /no exact publication time/i);
  assert.equal(release.date, "2026-10-28");
  assert.equal(release.sourceTimezone, "America/Los_Angeles");
  assert.equal(release.startsAt, undefined);
  assert.match(release.note.en, /only the date is shown/i);
});

test("FOMC: the October meeting has its clock time; the December meeting stays date-only until the Federal Reserve publishes it", () => {
  const timed = calendarEvents.find((event) => event.id === "fomc-2026-10-28");
  assert.equal(timed.startsAt, "2026-10-28T14:00:00-04:00");
  assert.equal(timed.kind, "economic");
  const fomc = dateOnlyEvents.filter((event) => event.id.startsWith("fomc-"));
  assert.deepEqual(fomc.map((event) => event.date), ["2026-12-09", "2027-01-27", "2027-03-17"], "the Fed's calendar, read 2026-12-02");
  // The U.S. midterm elections (Nov 3, 2026) are an economic-calendar date, shown by date only, until the New York day ends.
  const midterm = dateOnlyEvents.find((event) => event.id === "us-midterm-2026-11-03");
  assert.ok(midterm && midterm.kind === "economic" && midterm.date === "2026-11-03" && !("startsAt" in midterm));
  assert.equal(new Date(`${midterm.date}T12:00:00Z`).getUTCDay(), 2, "Election Day is a Tuesday");
  assert.equal(selectDateOnlyEvents(dateOnlyEvents, "economic", "upcoming", Date.parse("2026-11-04T00:42:00Z")).some((event) => event.id === midterm.id), true, "still shown on the evening of Nov 3 in New York (the morning of Nov 4 in Japan)");
  assert.equal(selectDateOnlyEvents(dateOnlyEvents, "economic", "upcoming", Date.parse("2026-11-04T06:00:00Z")).some((event) => event.id === midterm.id), false, "gone once Nov 4 begins in New York");
  assert.ok(fomc.every((event) => event.kind === "economic" && !("startsAt" in event)));
  assert.equal(selectDateOnlyEvents(dateOnlyEvents, "economic", "upcoming", Date.parse("2026-09-23T00:00:00Z")).length, 4);
  assert.equal(selectDateOnlyEvents(dateOnlyEvents, "earnings", "2026-10", 0).length, 1);
});

test("calendar coverage tracks 50 unique companies (all 38 roster stocks included) and only conclusive checks advance", async () => {
  const { providers, earningsOnlyProviders } = await import("../lib/research/intake.ts");
  assert.equal(coverage.length, 50);
  assert.equal(new Set(coverage.map((company) => company.ticker)).size, 50);
  // Owner, Oct 15: every roster stock (22 watched + 28 earnings-only) is always listed.
  const listed = new Set(coverage.map((company) => company.ticker));
  assert.deepEqual([...providers, ...earningsOnlyProviders].map(provider => provider.ticker).filter(ticker => !listed.has(ticker)), []);
  const byTicker = Object.fromEntries(coverage.map((company) => [company.ticker, company]));
  const checked = Object.fromEntries(coverage.map((company) => [company.ticker, company.lastCheckedOn]));
  assert.ok(coverage.every((company) => /^2026-(?:09-(?:2[3-9]|30)|10-0[12]|10-15|10-18)$/.test(company.lastAttemptedOn)));
  for (const ticker of ["ADBE", "ASML", "COHR", "CRM", "CRWD", "DELL", "GEV", "INTC", "KLAC", "LRCX", "MU", "NBIS", "NFLX", "ORCL", "PANW", "PLTR", "QCOM", "SNDK", "SNOW", "TSM", "VRT"]) assert.equal(checked[ticker], "2026-10-02");
  // Oct 15: dates read from the company's own release or SEC filing.
  for (const ticker of ["AMD", "ANET", "ARM", "BE", "LITE", "MSFT", "SKHY", "TSLA", "VST", "META", "STX"]) assert.equal(checked[ticker], "2026-10-15");
  assert.equal(checked.AMAT, "2026-09-25");
  assert.equal(checked.IBM, "2026-10-18");
  for (const ticker of ["AAPL", "AMZN", "AVGO", "CRDO", "CRWV", "GOOGL", "MRVL", "NOW", "NVDA", "ALAB", "AAOI", "IREN", "APH", "SOFI", "IONQ", "CEG"]) assert.equal(checked[ticker], null);
  assert.equal(coverage.filter((company) => company.lastAttemptedOn === "2026-09-30").length, 0);
  const attemptedOn = (day) => coverage.filter((company) => company.lastAttemptedOn === day).map((company) => company.ticker).sort();
  assert.deepEqual(attemptedOn("2026-10-01"), []);
  assert.deepEqual(attemptedOn("2026-10-15"), ["AAOI", "ALAB", "AMD", "ANET", "APH", "ARM", "BE", "CEG", "IONQ", "IREN", "LITE", "META", "MSFT", "SKHY", "SOFI", "STX", "TSLA", "VST"]);
  assert.deepEqual(attemptedOn("2026-10-02"), [
    "AAPL", "ADBE", "AMAT", "AMZN", "ASML", "AVGO",
    "COHR", "CRDO", "CRM", "CRWD", "CRWV", "DELL", "GEV", "GOOGL", "INTC", "KLAC",
    "LRCX", "MRVL", "MU", "NBIS", "NFLX", "NOW", "NVDA",
    "ORCL", "PANW", "PLTR", "QCOM", "SNDK", "SNOW", "TSM", "VRT",
  ]);
  assert.equal(coverage.filter((company) => company.lastAttemptedOn === "2026-09-29").length, 0);
  assert.equal(coverage.filter((company) => company.lastCheckedOn !== null).length, 34);
  assert.equal(coverage.filter((company) => company.lastCheckedOn === null).length, 16);
  for (const ticker of ["MRVL", "NBIS", "NOW", "NVDA", "ORCL", "PANW", "PLTR", "SNOW", "VRT"]) {
    assert.match(byTicker[ticker].sourceUrl, /(?:events|investor-hub|category\/ir)/i);
  }
  assert.equal(byTicker.AMZN.sourceUrl, "https://ir.aboutamazon.com/events/default.aspx");
  assert.equal(byTicker.ANET.sourceUrl, "https://investors.arista.com/events-and-presentations/default.aspx");
  assert.equal(byTicker.ARM.sourceUrl, "https://investors.arm.com/");
  assert.equal(byTicker.COHR.sourceUrl, "https://ir.coherent.com/news-events/events");
  assert.equal(byTicker.MSFT.sourceUrl, "https://www.microsoft.com/en-us/investor/default");
  assert.equal(byTicker.TSM.lastCheckedOn, "2026-10-02");
  assert.equal(calendarEvents.some((event) => event.ticker === "TSM"), true);
  assert.equal(calendarEvents.some((event) => event.ticker === "SNDK"), true);
  // Each company with an announced date has its call in the calendar.
  for (const ticker of ["AMD", "ANET", "ARM", "BE", "LITE", "MSFT", "SKHY", "TSLA", "VST"]) assert.equal(calendarEvents.some((event) => event.ticker === ticker), true, ticker);
});

test("calendar handoff remains reviewable UTF-8 markdown", () => {
  const handoff = new TextDecoder("utf-8", { fatal: true }).decode(calendarHandoffBytes);
  assert.match(handoff, /^# /);
  assert.match(handoff, /company batch reviewed on 2026-09-27/);
  assert.doesNotMatch(handoff, /[\u0000-\u0008\u000B\u000C\u000E-\u001F]/);
});

test("calendar coverage shows company names and sources without internal review statuses", () => {
  assert.match(eventCalendarSource, /href=\{company\.sourceUrl\}/);
  assert.match(eventCalendarSource, /\{company\.name\}/);
  assert.doesNotMatch(eventCalendarSource, /予定掲載済み|日付のみ確認|公式確認済み・確定日なし|公式確認試行済み・確認継続/);
  assert.doesNotMatch(eventCalendarSource, /company\.lastCheckedOn|company\.lastAttemptedOn/);
});

test("favorite calendar includes only followed earnings while retaining economic releases", async () => {
  const { filterFavoriteEvents } = await import("../lib/research/favorites.ts");
  const sample = [{ kind: "earnings", ticker: "MU" }, { kind: "earnings", ticker: "NVDA" }, { kind: "economic" }, { kind: "earnings" }];
  assert.deepEqual(filterFavoriteEvents(sample, ["MU"]), [sample[0], sample[2]]);
  assert.deepEqual(filterFavoriteEvents(sample, []), [sample[2]]);
  assert.deepEqual(filterFavoriteEvents(sample, ["MU"], false), [sample[0]]);
  assert.deepEqual(filterFavoriteEvents(sample, [], false), []);
});

test("favorite schedules drop expired calls and preserve exact ASML times", async () => {
  const { filterFavoriteEvents } = await import("../lib/research/favorites.ts");
  const now = Date.parse("2026-10-01T00:00:00Z");
  assert.deepEqual(selectCalendarEvents(filterFavoriteEvents(calendarEvents, ["MU"], false), "earnings", "upcoming", now).map((event) => event.id), ["mu-fq1-2027-call"]);
  const asml = filterFavoriteEvents(calendarEvents, ["ASML"], false);
  assert.equal(selectCalendarEvents(asml, "earnings", "upcoming", now).length, 2);
  assert.equal(selectCalendarEvents(asml, "earnings", "upcoming", Date.parse("2026-10-14T13:00:01Z")).length, 0);
  assert.equal(selectDateOnlyEvents(filterFavoriteEvents(dateOnlyEvents, ["ASML"], false), "earnings", "upcoming", now).length, 0);
});

test("IBM call uses the official Eastern time without inventing a release time", () => {
  const ibm = calendarEvents.find(event => event.id === "ibm-q3-2026-call");
  assert.equal(ibm.ticker, "IBM");
  assert.equal(ibm.startsAt, "2026-10-21T17:00:00-04:00");
  assert.equal(calendarDateKey(ibm.startsAt, "Asia/Tokyo"), "2026-10-22");
  assert.equal(new Intl.DateTimeFormat("en-GB", {timeZone:"Asia/Tokyo",hour:"2-digit",minute:"2-digit"}).format(new Date(ibm.startsAt)), "06:00");
  assert.equal(ibm.afterClose, undefined);
  assert.equal(calendarEvents.filter(event => event.ticker === "IBM").length, 1);
});

test("the FOMC decision of Oct 28 is in the results and takes the place of its upcoming row (owner, Oct 29)", () => {
  const result = economicResults.find(event => event.id === "fomc-2026-10");
  assert.ok(result && /据え置き/.test(result.result.ja) && /3\.75/.test(result.result.en));
  const upcoming = calendarEvents.find(event => event.id === "fomc-2026-10-28");
  // The calendar hides a row whose result is posted: same indicator key and within 36 hours.
  assert.equal(/^[a-z]+/.exec(result.id)[0], /^[a-z]+/.exec(upcoming.id)[0]);
  assert.ok(Math.abs(Date.parse(result.releasedAt) - Date.parse(upcoming.startsAt)) <= 36 * 3_600_000);
});
