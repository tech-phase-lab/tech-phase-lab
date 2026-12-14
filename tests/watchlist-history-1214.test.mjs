import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { createReader, stocksClosedSince, stocksTrading } from "../lib/research/twelve-budget.ts";
import { clockAt, memoryStore } from "./support/twelve-load-sim.mjs";

// Watchlist-history-1214 (owner, Dec 14: 「ウォッチリストは早さはまったく変わってない」): outside stock hours a list no one had opened in
// the last half hour waited for the provider to read the same close again (quotes and the rows' 5-minute bars).
const read = path => readFileSync(new URL(`../${path}`, import.meta.url), "utf8");

test("the time trading last stopped: Friday 20:00 New York (+2 min) all weekend; that evening on a weeknight; null while stocks trade", () => {
  const fridayEnd = Date.parse("2026-12-12T01:00:00Z"); // Fri Dec 11, 20:00 EST
  assert.equal(stocksClosedSince(Date.parse("2026-12-14T03:00:00Z")), fridayEnd + 2 * 60_000); // Sun 22:00 EST
  assert.equal(stocksClosedSince(Date.parse("2026-12-12T18:00:00Z")), fridayEnd + 2 * 60_000); // Sat 13:00 EST
  assert.equal(stocksClosedSince(Date.parse("2026-12-10T04:30:00Z")), Date.parse("2026-12-10T01:02:00Z")); // Wed 23:30 → Wed 20:02 EST
  assert.equal(stocksClosedSince(Date.parse("2026-12-10T08:59:00Z")), Date.parse("2026-12-10T01:02:00Z")); // Thu 03:59 EST
  for (const t of ["2026-12-10T15:00:00Z", "2026-12-10T09:00:00Z", "2026-12-11T00:59:00Z"]) { assert.equal(stocksTrading(Date.parse(t)), true); assert.equal(stocksClosedSince(Date.parse(t)), null); }
});

test("a settled key is answered with a copy taken after it became final, without a provider read; an older copy is read again", async () => {
  const clock = clockAt(Date.parse("2026-12-14T03:00:00Z")), store = memoryStore();
  let calls = 0;
  const fetchMany = async keys => { calls++; return new Map(keys.map(k => [k, { ticker: k, at: clock.now() }])); };
  const since = Date.parse("2026-12-12T01:02:00Z");
  const spec = { name: "q", slotMs: 15 * 60_000, staleMs: 3 * 86_400_000, swr: true, settled: key => key.includes("/") ? null : since };
  const writer = createReader(store, clock.now);
  // Copies taken Sunday 20:00 EST (after the close) and BTC/USD likewise.
  clock.t = Date.parse("2026-12-14T01:00:00Z");
  await writer.readMany(spec, ["NVDA", "BTC/USD"], fetchMany);
  assert.equal(calls, 1);
  // Two hours later on another instance: past the two-slot window, yet the stock's copy is final; BTC/USD (trades around the clock) is read.
  clock.t = Date.parse("2026-12-14T03:00:00Z");
  const reader = createReader(store, clock.now);
  const asked = [];
  const got = await reader.readMany(spec, ["NVDA", "BTC/USD"], async keys => { asked.push(...keys); return fetchMany(keys); });
  assert.deepEqual(asked, ["BTC/USD"]);
  assert.equal(got.NVDA.fresh, true);
  assert.equal(got.NVDA.at, Date.parse("2026-12-14T01:00:00Z"));
  const one = await createReader(store, clock.now).read(spec, "NVDA", async () => { throw new Error("must not read"); });
  assert.equal(one.fresh, true);
  // A copy taken before trading ended (Friday 19:30 EST) is not final: read again.
  const early = memoryStore(), w2 = createReader(early, clock.now);
  clock.t = Date.parse("2026-12-12T00:30:00Z");
  await w2.readMany(spec, ["MU"], fetchMany);
  clock.t = Date.parse("2026-12-12T03:00:00Z");
  const again = [];
  await createReader(early, clock.now).readMany({ ...spec, swr: false }, ["MU"], async keys => { again.push(...keys); return fetchMany(keys); });
  assert.deepEqual(again, ["MU"]);
});

test("the watchlist's quotes and sparklines use it; crypto and copper never", () => {
  const data = read("lib/research/market-data.ts");
  assert.match(data, /const settledSince = \(now: number\) => \{ const since = stocksClosedSince\(now\); return \(key: string\) => since !== null && !key\.includes\("\/"\) && !key\.startsWith\("HG1"\) \? since : null; \};/);
  assert.match(data, /const quoteSpec = \(now: number\): ReadSpec => \(\{ name: "md-quote-v1", slotMs: quoteSlotMs\("AAPL", now\), staleMs: STALE_LIMIT_MS, swr: true, settled: settledSince\(now\) \}\);/);
  assert.match(data, /readAll\(ticker, "1d", \{ slotMs: 5 \* 60_000, fetch: \(\) => allowance-- > 0, settled: true \}\)/);
});
