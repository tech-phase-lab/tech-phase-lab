import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { stripTypeScriptTypes } from "node:module";
import { createReader } from "../lib/research/twelve-budget.ts";
import { memoryStore } from "./support/twelve-load-sim.mjs";

// Launch load (Dec 16): テーマランキング's credits come from the minute job, never from the number of visitors.
const GROUP_TICKERS = { semis: ["S1", "S2", "S3", "S4", "S5", "S6", "S7", "S8", "S9", "S10", "S11", "S12", "S13"], power: ["P1", "P2", "P3"], resources: ["R1", "R2"] };

async function loadThemePrices() {
  const source = readFileSync(new URL("../lib/research/theme-prices.ts", import.meta.url), "utf8").replace('import "server-only";', "")
    .replace(/import \{ providerLimited, reserveCredits, sharedReader \}[^;]*;/, "const reserveCredits = async (cost, tier) => { globalThis.__theme.asked.push([cost, tier]); }, providerLimited = () => {}; const sharedReader = { read: (...a) => globalThis.__theme.reader.read(...a) };")
    .replace('import { unstable_cache } from "next/cache";', "const unstable_cache = fn => fn;")
    .replace(/import \{ GROUPS[^;]*;/, `const GROUPS = ${JSON.stringify(Object.keys(GROUP_TICKERS).map(id => ({ id })))}, tickersOf = id => (${JSON.stringify(GROUP_TICKERS)})[id];`)
    .replace(/import \{ createBatcher[^;]*;/, "const createBatcher = () => async () => null;")
    .replace(/import \{ stockReturns[^;]*;/, "const stockReturns = x => ({ ticker: x.ticker, returns: {} });")
    .replace(/import \{ marketPhase[^;]*;/, "const marketPhase = () => globalThis.__theme.phase;");
  return import("data:text/javascript;base64," + Buffer.from(stripTypeScriptTypes(source)).toString("base64"));
}

function setup(t) {
  let now = Date.parse("2026-12-16T15:00:00Z");
  const realNow = Date.now;
  Date.now = () => now;
  const calls = [];
  const realFetch = globalThis.fetch;
  globalThis.fetch = async url => {
    const symbols = new URL(url).searchParams.get("symbol").split(",");
    calls.push(symbols);
    const body = Object.fromEntries(symbols.map(s => [s, { status: "ok", values: [{ datetime: "2026-12-16", close: "10" }, { datetime: "2026-12-15", close: "9" }] }]));
    return Response.json(symbols.length === 1 ? body[symbols[0]] : body);
  };
  globalThis.__theme = { reader: createReader(memoryStore(), () => Date.now()), asked: [], phase: "regular" };
  process.env.TWELVE_DATA_API_KEY = "test";
  t.after(() => { Date.now = realNow; globalThis.fetch = realFetch; delete globalThis.__theme; });
  return { calls, advance: ms => { now += ms; } };
}

test("the minute job fills genres without a copy first, within its credit budget, on the warm tier", async t => {
  const { calls } = setup(t);
  const { refreshThemeGroups } = await loadThemePrices();
  const first = await refreshThemeGroups(16);
  assert.deepEqual(first.refreshed, ["semis", "power"], "13 + 3 credits fit in 16; resources waits for the next minute");
  assert.equal(first.spent, 16);
  assert.ok(globalThis.__theme.asked.every(([, tier]) => tier === "warm"));
  const second = await refreshThemeGroups(16);
  assert.deepEqual(second.refreshed, ["resources"]);
  const third = await refreshThemeGroups(16);
  assert.equal(third.spent, 0, "every genre is current: nothing is read");
  assert.equal(calls.flat().length, 18);
});

test("after the minute job, any number of visitors reads copies only, also once the copies are no longer current", async t => {
  const { calls, advance } = setup(t);
  const { refreshThemeGroups, loadThemeReturns } = await loadThemePrices();
  await refreshThemeGroups(100);
  const before = calls.length;
  const answers = await Promise.all(Array.from({ length: 500 }, (_, i) => loadThemeReturns(i % 2 ? "all" : "semis")));
  assert.equal(calls.length, before, "no provider read for 500 visitors");
  assert.equal(answers[1].stocks.length, 18);
  advance(30 * 60_000); // past the ten-minute copy, the job not yet run
  await Promise.all(Array.from({ length: 200 }, () => loadThemeReturns("all")));
  assert.equal(calls.length, before, "visitors see the last good copy; the minute job reads the provider");
  const again = await refreshThemeGroups(100);
  assert.deepEqual(again.refreshed.sort(), ["power", "resources", "semis"]);
});

test("with no copy at all, simultaneous visitors on an instance share one reading per genre", async t => {
  const { calls } = setup(t);
  const { loadThemeReturns } = await loadThemePrices();
  const answers = await Promise.all(Array.from({ length: 300 }, () => loadThemeReturns("power")));
  assert.equal(calls.length, 1);
  assert.ok(answers.every(answer => answer.stocks.length === 3));
  assert.ok(globalThis.__theme.asked.every(([, tier]) => tier === "user"));
});

test("the minute job runs the theme refresh and counts its credits for the comparison's share", () => {
  const route = readFileSync(new URL("../app/api/research/compare/warm/route.ts", import.meta.url), "utf8");
  assert.match(route, /refreshThemeGroups\(THEME_CREDITS_PER_MINUTE\)/);
  assert.match(route, /facts\.spent \+ themes\.spent[ )]/);
});
