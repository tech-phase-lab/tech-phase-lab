import test from "node:test";
import assert from "node:assert/strict";
import { BOARD_STALE_MS, bannerLine, closedBandClose, closedDayClose, freshnessNote, nextPreMarketOpen, nextSessionOpen, overnightCountdownLead, overnightPause, overnightSession, preMarketCountdown, closedDayCloseLabel, marketBanner, marketPhase, quietPhase, usMarketSession } from "../lib/research/us-market-session.ts";

const at = iso => usMarketSession(new Date(iso));

test("regular hours follow New York time across daylight saving", () => {
  assert.equal(at("2026-10-14T14:00:00Z"), "regular"); // 10:00 EDT
  assert.equal(at("2026-10-14T13:29:00Z"), "pre");     // 09:29 EDT
  assert.equal(at("2026-10-14T20:00:00Z"), "post");    // 16:00 EDT
  assert.equal(at("2026-12-02T15:00:00Z"), "regular"); // 10:00 EST
  assert.equal(at("2026-10-15T01:00:00Z"), "closed");
});

test("weekends and listed holidays are not trading days; early closes end at 13:00", () => {
  assert.equal(at("2026-10-17T15:00:00Z"), "closed");
  assert.equal(at("2026-11-26T15:00:00Z"), "holiday"); // Thanksgiving
  assert.equal(at("2027-06-18T15:00:00Z"), "holiday"); // Juneteenth observed
  assert.equal(at("2026-11-27T17:30:00Z"), "regular"); // 12:30 EST, early-close day
  assert.equal(at("2026-11-27T18:30:00Z"), "post");    // 13:30 EST, after the early close
});

test("years outside the calendar are unknown, never guessed", () => {
  assert.equal(at("2025-10-14T14:00:00Z"), null);
  assert.equal(at("2028-10-13T14:00:00Z"), null);
});

const phase = iso => marketPhase(new Date(iso));

test("banner phase: pre 4:00, regular 9:30, after-hours 16:00, pause 20:00 New York time, in summer time", () => {
  assert.equal(phase("2026-10-14T07:59:00Z"), "overnight"); // Wed 03:59 EDT: the overnight session (owner, overnight-1207)
  assert.equal(phase("2026-10-14T08:00:00Z"), "pre");    // 04:00 EDT = 17:00 JST
  assert.equal(phase("2026-10-14T13:29:00Z"), "pre");
  assert.equal(phase("2026-10-14T13:30:00Z"), "regular"); // 09:30 EDT = 22:30 JST
  assert.equal(phase("2026-10-14T19:59:00Z"), "regular");
  assert.equal(phase("2026-10-14T20:00:00Z"), "post");    // 16:00 EDT = 05:00 JST
  assert.equal(phase("2026-10-14T23:59:00Z"), "post");
  assert.equal(phase("2026-10-15T00:00:00Z"), "pause");   // 20:00 EDT: the hour before the overnight session
  assert.equal(phase("2026-10-15T01:00:00Z"), "overnight"); // 21:00 EDT = 10:00 JST
});

test("banner phase: the same New York hours in winter time shift by one hour in Tokyo", () => {
  assert.equal(phase("2026-12-02T08:59:00Z"), "overnight"); // 03:59 EST = 17:59 JST
  assert.equal(phase("2026-12-02T09:00:00Z"), "pre");    // 04:00 EST = 18:00 JST
  assert.equal(phase("2026-12-02T14:29:00Z"), "pre");
  assert.equal(phase("2026-12-02T14:30:00Z"), "regular"); // 09:30 EST = 23:30 JST
  assert.equal(phase("2026-12-02T20:59:00Z"), "regular");
  assert.equal(phase("2026-12-02T21:00:00Z"), "post");    // 16:00 EST = 06:00 JST
  assert.equal(phase("2026-11-12T21:20:00Z"), "post");    // 06:20 JST on Nov 13
  assert.equal(phase("2026-12-03T01:00:00Z"), "pause");   // 20:00 EST = 10:00 JST
  assert.equal(phase("2026-12-03T02:00:00Z"), "overnight"); // 21:00 EST = 11:00 JST
});

test("banner phase: weekends and market holidays read as closed all day", () => {
  assert.equal(phase("2026-10-17T15:00:00Z"), "closed"); // Saturday midday
  assert.equal(phase("2026-10-18T09:00:00Z"), "closed"); // Sunday pre-market hour
  assert.equal(phase("2026-11-26T15:00:00Z"), "closed"); // Thanksgiving
  assert.equal(phase("2026-11-26T22:00:00Z"), "closed");
  assert.equal(phase("2026-12-25T15:00:00Z"), "closed"); // Christmas
});

test("banner phase: outside the holiday calendar the weekday and the clock still decide", () => {
  assert.equal(phase("2028-10-13T14:00:00Z"), "regular"); // Friday 10:00 EDT
  assert.equal(phase("2028-10-14T14:00:00Z"), "closed");  // Saturday
});

test("banner words and the point: lit for pre, regular and after-hours only", () => {
  assert.deepEqual(marketBanner("pre"), { ja: "プレ取引中", en: "Pre-market", lit: true });
  assert.deepEqual(marketBanner("regular"), { ja: "取引中", en: "Open", lit: true });
  assert.deepEqual(marketBanner("post"), { ja: "アフター取引中", en: "After-hours", lit: true });
  assert.deepEqual(marketBanner("closed"), { ja: "取引終了", en: "Closed", lit: false });
});

test("banner line: the state word and the running clock, to the second, in Japan time (U.S. Eastern in English)", () => {
  const at = Date.parse("2026-11-12T21:20:35Z"); // 06:20:35 on Nov 13 in Tokyo
  assert.equal(bannerLine("post", true, at), "アフター取引中 ・ 06:20:35 JST");
  assert.equal(bannerLine("pre", true, at), "プレ取引中 ・ 06:20:35 JST");
  assert.equal(bannerLine("regular", true, at), "取引中 ・ 06:20:35 JST");
  assert.equal(bannerLine("closed", true, at), "取引終了 ・ 06:20:35 JST");
  assert.equal(bannerLine("closed", false, at), "Closed · 16:20:35 ET", "16:20:35 EST on Nov 12 in New York (owner, Nov 17)");
  assert.equal(bannerLine("regular", false, Date.parse("2026-07-10T14:05:09Z")), "Open · 10:05:09 ET", "EDT in July");
  assert.equal(bannerLine("regular", true, Date.parse("2026-07-10T14:05:09Z")), "取引中 ・ 23:05:09 JST");
  assert.equal(bannerLine("regular", true, null), "取引中");
});

const closed = iso => closedDayClose(new Date(iso));

test("closed day: Saturday and Sunday show Friday's close, until Monday's pre-market starts", () => {
  const friday = { month: 11, day: 13, weekday: 5 };
  assert.deepEqual(closed("2026-11-14T05:00:00Z"), friday);   // Sat 00:00 EST = Sat 14:00 JST
  assert.deepEqual(closed("2026-11-14T15:00:00Z"), friday);   // Saturday midday
  assert.deepEqual(closed("2026-11-15T23:00:00Z"), friday);   // Sunday evening
  assert.deepEqual(closed("2026-11-16T01:59:00Z"), friday);   // Sun 20:59 EST
  assert.equal(closed("2026-11-16T02:00:00Z"), null);         // Sun 21:00 EST: the overnight session (owner, overnight-1207)
  assert.equal(closed("2026-11-16T08:59:00Z"), null);         // Mon 03:59 EST, still the overnight session
  assert.equal(closed("2026-11-16T09:00:00Z"), null);         // Mon 04:00 EST: pre-market, the usual banner again
  assert.equal(closed("2026-11-16T15:00:00Z"), null);         // Monday regular hours
});

test("closed day: a weekday evening after the after-hours session keeps the usual banner", () => {
  assert.equal(closed("2026-11-14T01:30:00Z"), null); // Fri 20:30 EST, after the after-hours session
  assert.equal(closed("2026-11-14T04:59:00Z"), null); // Fri 23:59 EST
  assert.equal(closed("2026-11-18T07:00:00Z"), null); // Wed 02:00 EST, before the pre-market
  assert.equal(closed("2026-11-19T02:00:00Z"), null); // Wed 21:00 EST
});

test("closed day: an NYSE holiday shows the previous trading day's close, the day after until 04:00 too", () => {
  const wednesday = { month: 11, day: 25, weekday: 3 };
  assert.deepEqual(closed("2026-11-26T05:00:00Z"), wednesday); // Thanksgiving 00:00 EST
  assert.deepEqual(closed("2026-11-26T15:00:00Z"), wednesday); // Thanksgiving midday
  assert.deepEqual(closed("2026-11-27T08:30:00Z"), wednesday); // Fri 03:30 EST
  assert.equal(closed("2026-11-27T09:00:00Z"), null);          // Fri 04:00 EST: pre-market of the early-close day
  assert.deepEqual(closed("2026-11-28T15:00:00Z"), { month: 11, day: 27, weekday: 5 }); // the Saturday after: the early-close Friday
  assert.deepEqual(closed("2027-01-18T15:00:00Z"), { month: 1, day: 15, weekday: 5 });  // MLK Day after a weekend
  assert.deepEqual(closed("2027-01-02T15:00:00Z"), { month: 12, day: 31, weekday: 4 }); // across the year end
  assert.deepEqual(closed("2026-04-05T15:00:00Z"), { month: 4, day: 2, weekday: 4 });   // Sunday after Good Friday
});

test("closed day: outside the holiday calendar only weekends count", () => {
  assert.deepEqual(closed("2028-10-14T14:00:00Z"), { month: 10, day: 13, weekday: 5 });
  assert.equal(closed("2028-10-13T14:00:00Z"), null);
});

test("closed-day band: the trading day of the close shown, in Japanese and English, with no read time", () => {
  assert.equal(closedDayCloseLabel({ month: 11, day: 13, weekday: 5 }, true), "11/13(金)終値");
  assert.equal(closedDayCloseLabel({ month: 11, day: 13, weekday: 5 }, false), "Nov 13 (Fri) close");
  assert.equal(closedDayCloseLabel({ month: 11, day: 25, weekday: 3 }, true), "11/25(水)終値");
});

test("the status clock ticks every second, and stale prices are said separately (owner, Nov 24: プレ取引中 ・ 22:23:50 JST stood still)", async () => {
  const { readFileSync } = await import("node:fs");
  // 08:23:50 ET on Tue Nov 24 = 22:23:50 JST: pre-market. Each second gives the next second.
  const start = Date.parse("2026-11-24T13:23:50Z");
  assert.equal(marketPhase(new Date(start)), "pre");
  assert.equal(bannerLine("pre", true, start), "プレ取引中 ・ 22:23:50 JST");
  assert.equal(bannerLine("pre", true, start + 1000), "プレ取引中 ・ 22:23:51 JST");
  assert.equal(bannerLine("pre", false, start + 10_000), "Pre-market · 08:24:00 ET");
  // Prices read 15 seconds ago are current: nothing beside the clock.
  assert.equal(freshnessNote(true, start - 15_000, start), null);
  assert.equal(freshnessNote(true, null, start), null);
  assert.equal(freshnessNote(true, start, null), null);
  // Reads stopped for a minute or more: the clock keeps running and the note gives the prices' own time.
  assert.equal(freshnessNote(true, start - BOARD_STALE_MS, start), "株価は 22:22:50 時点（更新が止まっています）");
  assert.equal(freshnessNote(false, start - 5 * 60_000, start), "prices as of 08:18:50 (updates paused)");
  // The board's status line uses the per-second clock, not the time of the last read, and is not a live region that would read the clock aloud.
  const board = readFileSync(new URL("../app/research/price/market-board.tsx", import.meta.url), "utf8");
  assert.match(board, /function StatusClock[\s\S]*?const now = useSecond\(\);[\s\S]*?, ja, now\)\}<\/span>/);
  assert.doesNotMatch(board, /bannerLine\(phase, ja, board\.at\)/);
  assert.doesNotMatch(board, /className=\{styles\.state\} role="status"/);
  const hook = readFileSync(new URL("../app/research/price/use-minute.ts", import.meta.url), "utf8");
  assert.match(hook, /export function useSecond\(\)[\s\S]*?1000 - \(at % 1000\)/);
});

test("closed band on weekday nights: the 20:00–21:00 pause only, with the previous trading day's close (fixes-1204, overnight-1207)", () => {
  const band = iso => closedBandClose(new Date(iso));
  // Winter: Fri Dec 4, 17:54 JST = 03:54 EST is the overnight session now: no band (owner, overnight-1207 §3).
  assert.equal(band("2026-12-04T08:54:00Z"), null);
  assert.equal(band("2026-12-04T09:00:00Z"), null);  // 04:00 EST: pre-market, the usual banner
  assert.equal(band("2026-12-03T00:59:00Z"), null);  // Wed 19:59 EST: still after-hours
  assert.deepEqual(band("2026-12-03T01:00:00Z"), { month: 12, day: 2, weekday: 3 }); // Wed 20:00 EST: the pause, Wednesday's own close
  assert.equal(band("2026-12-03T02:00:00Z"), null);  // Wed 21:00 EST: the overnight session
  assert.equal(band("2026-12-03T08:00:00Z"), null);  // Thu 03:00 EST
  assert.equal(band("2026-12-03T15:00:00Z"), null);  // Thu regular hours
  // Summer (EDT): Wed Jul 15 20:00 EDT = Thu 09:00 JST, 21:00 EDT = 10:00 JST.
  assert.deepEqual(band("2026-07-16T00:00:00Z"), { month: 7, day: 15, weekday: 3 });
  assert.equal(band("2026-07-15T23:59:00Z"), null);
  assert.equal(band("2026-07-16T01:00:00Z"), null);
  // Weekends and holidays are unchanged until Sunday 21:00.
  assert.deepEqual(band("2026-11-14T15:00:00Z"), { month: 11, day: 13, weekday: 5 });
  assert.equal(band("2026-11-16T08:59:00Z"), null);
  // Friday night after 20:00 is Friday's close; closedDayClose (which hides the after-hours line) still ignores weekday nights.
  assert.deepEqual(band("2026-11-14T01:30:00Z"), { month: 11, day: 13, weekday: 5 });
  assert.equal(closedDayClose(new Date("2026-12-03T01:30:00Z")), null);
});

// Owner, overnight-1207: Nasdaq / NYSE Arca overnight trading from Sun Dec 6, 2026 (21:00–04:00 New York, Sunday 21:00 to Friday 04:00).
const jst = text => new Date(`${text}+09:00`);
test("overnight: 11:00–18:00 JST Monday to Friday in winter, 10:00–17:00 in summer; the pause 10:00–11:00 Tuesday to Friday", () => {
  assert.equal(marketPhase(jst("2026-12-07T12:00:00")), "overnight");  // Mon 12:00 JST = Sun 22:00 EST
  assert.equal(marketPhase(jst("2026-12-07T11:00:00")), "overnight");
  assert.equal(marketPhase(jst("2026-12-07T10:59:00")), "closed");     // Sunday 20:59 EST is still the weekend
  assert.equal(marketPhase(jst("2026-12-08T10:30:00")), "pause");      // Tue 10:30 JST = Mon 20:30 EST
  assert.equal(marketPhase(jst("2026-12-07T17:59:00")), "overnight");
  assert.equal(marketPhase(jst("2026-12-07T18:00:00")), "pre");        // 04:00 EST
  assert.equal(marketPhase(jst("2026-12-11T17:59:00")), "overnight");  // Fri 03:59 EST: the last overnight of the week
  assert.equal(marketPhase(jst("2026-12-12T10:30:00")), "closed");     // Fri 20:30 EST: the weekend, no pause
  assert.equal(marketPhase(jst("2026-12-12T12:00:00")), "closed");     // Fri 22:00 EST: no overnight session into Saturday
  assert.equal(marketPhase(jst("2026-07-15T10:00:00")), "overnight");  // Tue 21:00 EDT
  assert.equal(marketPhase(jst("2026-07-15T09:30:00")), "pause");
  assert.equal(overnightPause(jst("2026-12-07T10:30:00")), false);
  assert.equal(overnightSession(new Date(NaN)), false);
});

test("overnight around NYSE holidays and outside the calendar: none (分からないときは夜間取引なし)", () => {
  assert.equal(marketPhase(jst("2026-11-26T12:00:00")), "closed");    // Wed Nov 25 22:00 EST, the night before Thanksgiving
  assert.equal(marketPhase(jst("2026-11-26T10:30:00")), "closed");    // no pause before it either
  assert.equal(marketPhase(jst("2026-11-27T12:00:00")), "closed");    // Thanksgiving night
  assert.equal(marketPhase(jst("2026-12-25T12:00:00")), "closed");    // Dec 24 22:00 EST, the night before Christmas
  assert.equal(marketPhase(jst("2026-12-24T12:00:00")), "overnight"); // Dec 23 22:00 EST into the Dec 24 half day
  assert.equal(marketPhase(jst("2027-01-18T12:00:00")), "closed");    // Sun Jan 17 22:00 EST before MLK Day
  assert.equal(marketPhase(jst("2027-01-19T12:00:00")), "closed");    // MLK Day night
  assert.equal(marketPhase(jst("2027-01-20T12:00:00")), "overnight"); // Tue night as usual
  assert.equal(marketPhase(jst("2026-04-06T12:00:00")), "overnight"); // Sun Apr 5 23:00 EDT after Good Friday: the usual Sunday
  assert.equal(marketPhase(new Date("2028-10-12T03:00:00Z")), "closed"); // outside the calendar: no overnight session
  assert.equal(marketPhase(new Date("2027-12-31T03:00:00Z")), "overnight"); // Dec 30 22:00 EST into Fri Dec 31 2027: still in the calendar
  assert.equal(marketPhase(new Date("2028-01-04T03:00:00Z")), "closed");    // Jan 3 22:00 EST, 2028: outside it
});

test("overnight banner: 「夜間取引中」 with the running clock and no lit point; the pause reads as closed", () => {
  assert.deepEqual(marketBanner("overnight"), { ja: "夜間取引中", en: "Overnight", lit: false });
  assert.deepEqual(marketBanner("pause"), { ja: "取引終了", en: "Closed", lit: false });
  const at = Date.parse("2026-12-07T03:00:00Z"); // Mon 12:00:00 JST
  assert.equal(bannerLine(marketPhase(new Date(at)), true, at), "夜間取引中 ・ 12:00:00 JST");
  assert.equal(bannerLine(marketPhase(new Date(at)), false, at), "Overnight · 22:00:00 ET");
  for (const p of ["closed", "pause", "overnight"]) assert.equal(quietPhase(p), true, p);
  for (const p of ["pre", "regular", "post"]) assert.equal(quietPhase(p), false, p);
});

test("countdown band: to the overnight session (21:00 New York) in the pause and on weekends, to the pre-market around holidays", () => {
  const next = text => { const at = jst(text), n = nextSessionOpen(at); return [new Date(n.at + 9 * 3_600_000).toISOString().slice(0, 16), n.overnight, preMarketCountdown(n.at - at.getTime(), true)]; };
  assert.deepEqual(next("2026-12-08T10:30:00"), ["2026-12-08T11:00", true, "0:30:00"]);         // the pause
  assert.deepEqual(next("2026-12-05T15:00:00"), ["2026-12-07T11:00", true, "1日 20:00:00"]);    // Saturday: Monday 11:00 JST
  assert.deepEqual(next("2026-12-07T10:30:00"), ["2026-12-07T11:00", true, "0:30:00"]);         // Monday morning in Japan
  assert.deepEqual(next("2026-12-12T10:00:00"), ["2026-12-14T11:00", true, "2日 1:00:00"]);     // Friday 20:00 EST
  assert.deepEqual(next("2026-11-26T12:00:00"), ["2026-11-27T18:00", false, "1日 6:00:00"]);    // before Thanksgiving: pre-market
  assert.deepEqual(next("2027-01-16T12:00:00"), ["2027-01-19T18:00", false, "3日 6:00:00"]);    // MLK weekend: Tuesday's pre-market
  assert.deepEqual(next("2026-07-11T12:00:00"), ["2026-07-13T10:00", true, "1日 22:00:00"]);    // summer: Monday 10:00 JST
  assert.deepEqual(next("2026-10-31T12:00:00"), ["2026-11-02T11:00", true, "1日 23:00:00"]);    // clocks go back on Sunday
  assert.equal(overnightCountdownLead(true), "夜間取引開始まで");
  assert.equal(overnightCountdownLead(false), "Overnight in");
  // The band itself during the pause: Wednesday's close.
  assert.deepEqual(closedBandClose(jst("2026-12-03T10:18:00")), { month: 12, day: 2, weekday: 3 });
  assert.equal(nextPreMarketOpen(jst("2026-12-03T10:18:00")), Date.parse("2026-12-03T09:00:00Z"));
});
