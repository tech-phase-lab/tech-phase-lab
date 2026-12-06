import assert from "node:assert/strict";
import test from "node:test";
import { readFile } from "node:fs/promises";
import { indicatorAlertSchedule, releaseSchedule } from "../lib/research/release-schedule.ts";

test("the monitor release watch mirrors every timed calendar event", async () => {
  const shipped = JSON.parse(await readFile(new URL("../scripts/research/release_schedule.json", import.meta.url), "utf8"));
  // Regenerate with: node --experimental-strip-types scripts/export_release_schedule.mjs
  assert.deepEqual(shipped, { version: 1, events: releaseSchedule(), alertOnly: indicatorAlertSchedule() });
  const cpi = shipped.events.find(event => event.id === "cpi-2026-10-14");
  assert.deepEqual(cpi, { id: "cpi-2026-10-14", kind: "economic", indicator: "cpi", phase: "release",
    at: "2026-10-14T12:30:00.000Z", titleJa: "米国CPI（消費者物価指数）" });
  assert.equal(shipped.events.find(event => event.id === "asml-q3-2026-call").phase, "call");
});

test("the indicators that are not timed calendar rows are shipped for the missing-result alert through March 2027", () => {
  const alerts = indicatorAlertSchedule();
  const at = id => alerts.find(event => event.id === id)?.at;
  // FOMC statements at 2:00 p.m. ET (EST in December, EDT after March 14)
  assert.equal(at("fomc-2026-12-09-statement"), "2026-12-09T19:00:00.000Z");
  assert.equal(at("fomc-2027-03-17-statement"), "2027-03-17T18:00:00.000Z");
  assert.equal(at("claims-release-2027-03-11"), "2027-03-11T13:30:00.000Z");
  assert.equal(at("claims-release-2027-03-18"), "2027-03-18T12:30:00.000Z");
  assert.equal(at("retail-release-2027-03-16"), "2027-03-16T12:30:00.000Z");
  assert.equal(at("ism-release-2027-03-01"), "2027-03-01T15:00:00.000Z");
  assert.ok(alerts.every(event => event.kind === "economic" && event.phase === "release" && event.titleJa && event.indicator));
  // Kept apart from the calendar rows, which the weekly issue lists as next week's agenda.
  assert.equal(at("ismsvc-release-2027-03-03"), "2027-03-03T15:00:00.000Z");
  assert.equal(alerts.find(event => event.id === "ismsvc-release-2027-01-07")?.titleJa, "ISM非製造業景況指数");
  assert.ok(!releaseSchedule().some(event => /^(?:claims|gdp|retail|ism|ismsvc)-release-/.test(event.id)));
  const adp = releaseSchedule().filter(event => event.indicator === "adp").map(event => event.at);
  assert.deepEqual(adp.slice(-3), ["2027-02-03T13:15:00.000Z", "2027-03-03T13:15:00.000Z", "2027-03-31T12:15:00.000Z"]);
});
