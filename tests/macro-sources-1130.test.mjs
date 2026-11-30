import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { loadMacro, parseTreasuryCsv, wtiFromBoard, WTI_MAX_AGE_MS } from "../lib/research/macro.ts";

// Production audit, Nov 30: on 11/30 the cards showed yields of 11/25 and WTI of 11/24 — FRED's latest. The Treasury had 11/27 and
// EIA publishes its spot price weekly; the yields now come from the Treasury's own daily curve and WTI from the board's quote.
const TREASURY = `Date,"1 Mo","1.5 Month","2 Mo","3 Mo","4 Mo","6 Mo","1 Yr","2 Yr","3 Yr","5 Yr","7 Yr","10 Yr","20 Yr","30 Yr"
11/27/2026,4.27,4.28,4.30,4.35,4.38,4.46,4.61,4.69,4.72,4.74,4.82,4.94,5.36,5.33
11/25/2026,4.27,4.27,4.30,4.34,4.37,4.44,4.56,4.61,4.64,4.65,4.74,4.85,5.28,5.24
`;
const FRED = "observation_date,X\n2026-11-24,82.24\n2026-11-25,\n";
const NOW = Date.parse("2026-11-30T09:30:00Z");

test("the Treasury's daily curve is read by column, newest observations first in the file", () => {
  assert.deepEqual(parseTreasuryCsv(TREASURY, "10 Yr"), [{ date: "2026-11-27", value: 4.94 }, { date: "2026-11-25", value: 4.85 }]);
  assert.deepEqual(parseTreasuryCsv(TREASURY, "30 Yr").map(row => row.value), [5.33, 5.24]);
  assert.deepEqual(parseTreasuryCsv("<html>", "10 Yr"), []);
});

test("WTI comes from the board's recent quote; an old or broken quote is not shown as current", () => {
  const quote = { price: 58.912, change: -0.4, asOf: "2026-11-30T09:20:00.000Z" };
  assert.deepEqual(wtiFromBoard(quote, NOW), { id: "DCOILWTICO", date: "2026-11-30", value: 58.91, previous: 59.31, source: "board" });
  assert.equal(wtiFromBoard({ ...quote, asOf: new Date(NOW - WTI_MAX_AGE_MS - 1).toISOString() }, NOW), null);
  assert.equal(wtiFromBoard({ ...quote, change: null }, NOW), null);
  assert.equal(wtiFromBoard(null, NOW), null);
});

test("loadMacro: Treasury yields and the board's WTI; FRED only when they fail", async () => {
  const original = globalThis.fetch;
  const asked = [];
  try {
    globalThis.fetch = async url => { asked.push(String(url)); return new Response(String(url).includes("treasury.gov") ? TREASURY : FRED); };
    const items = await loadMacro(async () => ({ price: 58.9, change: 0.5, asOf: "2026-11-30T09:20:00Z" }), NOW);
    assert.deepEqual(items.map(item => [item.id, item.date, item.value, item.source]),
      [["DCOILWTICO", "2026-11-30", 58.9, "board"], ["DGS10", "2026-11-27", 4.94, "treasury"], ["DGS30", "2026-11-27", 5.33, "treasury"]]);
    assert.ok(!asked.some(url => url.includes("fred")), "no FRED read when the newer sources answer");
    globalThis.fetch = async url => String(url).includes("treasury.gov") ? new Response("", { status: 503 }) : new Response("observation_date,X\n2026-11-24,4.91\n2026-11-25,4.85\n");
    const fallback = await loadMacro(undefined, NOW);
    assert.deepEqual(fallback.map(item => [item.id, item.date, item.source]),
      [["DCOILWTICO", "2026-11-25", "fred"], ["DGS10", "2026-11-25", "fred"], ["DGS30", "2026-11-25", "fred"]]);
  } finally {
    globalThis.fetch = original;
  }
});

test("the page and the API take WTI from the shared board snapshot (no provider call), which the minute job keeps", () => {
  const read = path => readFileSync(new URL(`../${path}`, import.meta.url), "utf8");
  assert.match(read("app/api/research/macro/route.ts"), /peekBoardSnapshot\(\)\)\?\.quotes\["WTI\/USD"\]/);
  assert.match(read("app/research/market/page.tsx"), /quotes\["WTI\/USD"\]/);
  assert.match(read("lib/research/market-snapshot.ts"), /"WTI\/USD",\n\];/);
  assert.match(read("app/api/research/macro/route.ts"), /s-maxage=600/);
});
