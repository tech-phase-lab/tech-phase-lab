// Owner, Dec 7: scripts/prod-health.mjs judges each production feed against the U.S. market calendar. Pure parts only; no network.
import assert from "node:assert/strict";
import test from "node:test";
import { fxOpen, judgeEarnings, judgeEconomic, judgeFx, judgeMonitor, judgeNewest, judgeQuotes, lastRegularClose, regularOpen } from "../scripts/prod-health.mjs";

const MIN = 60_000;
const quotes = asOf => ({ quotes: Object.fromEntries(["NVDA", "AAPL", "MSFT", "SPY"].map(t => [t, { asOf: new Date(asOf).toISOString(), price: 1 }])) });

test("the regular session and the last close follow the NYSE calendar", () => {
  assert.equal(new Date(regularOpen(Date.parse("2026-12-07T16:00:00Z"))).toISOString(), "2026-12-07T14:30:00.000Z"); // Monday 11:00 ET
  assert.equal(regularOpen(Date.parse("2026-12-07T12:00:00Z")), null);                                                // pre-market
  assert.equal(new Date(lastRegularClose(Date.parse("2026-12-07T05:00:00Z"))).toISOString(), "2026-12-04T21:00:00.000Z"); // Monday night JST: Friday's close
  assert.equal(new Date(lastRegularClose(Date.parse("2026-12-26T12:00:00Z"))).toISOString(), "2026-12-24T18:00:00.000Z"); // Christmas, early close on the 24th
});

test("quotes: minutes old in the session, the last close outside it (no overnight session)", () => {
  const inSession = Date.parse("2026-12-07T16:00:00Z");
  assert.equal(judgeQuotes(quotes(inSession - 5 * MIN), inSession)[0], "PASS");
  assert.equal(judgeQuotes(quotes(inSession - 30 * MIN), inSession)[0], "WARN");
  assert.equal(judgeQuotes(quotes(inSession - 3 * 60 * MIN), inSession)[0], "FAIL");
  const night = Date.parse("2026-12-07T05:00:00Z");
  assert.equal(judgeQuotes(quotes(Date.parse("2026-12-04T20:59:00Z")), night)[0], "PASS");
  assert.equal(judgeQuotes(quotes(Date.parse("2026-12-03T20:59:00Z")), night)[0], "FAIL");
  assert.equal(judgeQuotes({ quotes: {} }, night)[0], "FAIL");
  // Owner, overnight-1207: the overnight session (Tue 01:00 ET = Tue 15:00 JST) is judged against the last close too, never as a live session.
  const overnight = Date.parse("2026-12-08T06:00:00Z");
  assert.equal(judgeQuotes(quotes(Date.parse("2026-12-07T20:59:00Z")), overnight)[0], "PASS");
  assert.equal(judgeQuotes(quotes(Date.parse("2026-12-07T21:30:00Z")), overnight)[0], "PASS");
});

test("dollar-yen: stale only while FX trades", () => {
  assert.equal(fxOpen(Date.parse("2026-12-05T17:00:00Z")), false); // Saturday
  assert.equal(fxOpen(Date.parse("2026-12-07T05:00:00Z")), true);
  const now = Date.parse("2026-12-07T05:00:00Z");
  assert.equal(judgeFx({ quotes: { "USD/JPY": { asOf: new Date(now - 5 * MIN).toISOString() } } }, now)[0], "PASS");
  assert.equal(judgeFx({ quotes: { "USD/JPY": { asOf: new Date(now - 300 * MIN).toISOString() } } }, now)[0], "FAIL");
  const saturday = Date.parse("2026-12-05T17:00:00Z");
  assert.equal(judgeFx({ quotes: { "USD/JPY": { asOf: "2026-12-04T21:59:00Z" } } }, saturday)[0], "PASS");
});

test("news ages count trading days only, and numbers or strings both work", () => {
  const monday = Date.parse("2026-12-07T05:00:00Z");
  assert.equal(judgeNewest("x", ["2026-12-05T00:00:00Z"], monday, { warnHours: 6, failHours: 12 })[0], "PASS"); // the weekend does not count
  assert.match(judgeNewest("x", ["2026-12-07T04:00:00Z"], monday, { warnHours: 6, failHours: 12 })[1], /60分前/);
  assert.equal(judgeNewest("x", [], monday, { warnHours: 6, failHours: 12 })[0], "FAIL");
});

const schedule = [
  { id: "cpi-2026-12-10", kind: "economic", indicator: "cpi", phase: "release", at: "2026-12-10T13:30:00.000Z", titleJa: "米国CPI" },
  { id: "avgo-fq4-2026-call-close", kind: "earnings", ticker: "AVGO", phase: "release", at: "2026-12-09T21:00:00.000Z" },
  { id: "avgo-fq4-2026-call", kind: "earnings", ticker: "AVGO", phase: "call", at: "2026-12-09T22:00:00.000Z" },
];

test("an economic indicator must be on the site 15 minutes after its time", () => {
  const after = Date.parse("2026-12-10T13:50:00Z");
  assert.equal(judgeEconomic(schedule, [], after)[0], "FAIL");
  assert.equal(judgeEconomic(schedule, [{ id: "cpi-2026-11", releasedAt: "2026-12-10T13:30:00+00:00" }], after)[0], "PASS");
  assert.equal(judgeEconomic(schedule, [], Date.parse("2026-12-10T13:40:00Z"))[0], "PASS"); // not due yet
});

test("an earnings release published around the close: 30 minutes WARN, 60 minutes FAIL", () => {
  const brief = { ticker: "AVGO", observedAt: "2026-12-09T21:12:00Z" };
  assert.equal(judgeEarnings(schedule, [], Date.parse("2026-12-09T21:20:00Z"))[0], "PASS");
  assert.equal(judgeEarnings(schedule, [], Date.parse("2026-12-09T21:40:00Z"))[0], "WARN");
  assert.equal(judgeEarnings(schedule, [], Date.parse("2026-12-09T22:10:00Z"))[0], "FAIL");
  assert.equal(judgeEarnings(schedule, [brief], Date.parse("2026-12-09T22:10:00Z"))[0], "PASS");
});

test("the monitor's /health lanes", () => {
  const now = Date.parse("2026-12-07T05:00:00Z");
  const ok = {
    ready: true, lastCycleAgeSeconds: 3, health: { issues: [] }, workerThreads: { total: 2, running: 2, dead: [], failed: [], failing: [] },
    backup: { status: "ok", overdue: false, lastSuccessAgeSeconds: 600 }, incidentWatch: { healthy: true },
    webPush: { status: "ready", pollOverdue: false, consecutiveFailures: 0 }, notification: { enabled: true, lastError: null },
    priceTargetStream: { healthy: true }, newsStream: { healthy: true },
    radarRefresh: { status: "ok", checkedAt: "2026-12-06T23:00:00Z", failures: [], stale: [] },
    earningsPatrol: { status: "running", lastRun: { at: "2026-12-07T03:00:00Z", problems: {} }, reconcile: { differs: [] } },
    stockNewsIntake: { status: "ok", checkedAt: "2026-12-07T04:59:00Z" }, companyWireTranslation: {}, comparisonWarm: { status: "ok", checkedAt: "2026-12-07T04:59:00Z" },
    secAccess: { paused: false, consecutiveFailures: 0 }, incidents: { open: 1 },
  };
  assert.deepEqual(judgeMonitor(ok, now).filter(([, r]) => r !== "PASS"), []);
  const broken = judgeMonitor({ ...ok, workerThreads: { ...ok.workerThreads, dead: ["web-push"] }, backup: { status: "failed" } }, now);
  assert.deepEqual(broken.filter(([, r]) => r === "FAIL").map(([n]) => n), ["監視サーバーの処理(スレッド)", "監視データのバックアップ"]);
});
