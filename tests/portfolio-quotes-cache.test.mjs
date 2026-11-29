import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { stripTypeScriptTypes } from "node:module";
import { createBatcher } from "../lib/portfolio/quote-batcher.ts";
import { createReader } from "../lib/research/twelve-budget.ts";
import { memoryStore } from "./support/twelve-load-sim.mjs";
const freshReader = () => { globalThis.__reader = createReader(memoryStore(), () => Date.now()); };

const load = async (path, replacements) => {
  let source = readFileSync(new URL(path, import.meta.url), "utf8").replace('import "server-only";', "")
    .replace(/import \{ providerLimited, reserveCredits, sharedReader \}[^;]*;/, "const reserveCredits = async () => {}, providerLimited = () => {}; const sharedReader = globalThis.__reader;")
    .replace(/import \{ providerLimited, reserveCredits \}[^;]*;/, "const reserveCredits = async () => {}, providerLimited = () => {};")
    .replace(/import type \{ ReadSpec \}[^;]*;/, "");
  for (const [from, to] of replacements) source = source.replace(from, to);
  return import("data:text/javascript;base64," + Buffer.from(stripTypeScriptTypes(source)).toString("base64"));
};
const memoryCache = `const __store = globalThis.__cacheStore ??= new Map();
const unstable_cache = (fn, keys) => async () => { const k = JSON.stringify(keys); if (!__store.has(k)) __store.set(k, await fn()); return __store.get(k); };`;
const parse = (payload, wanted) => wanted.flatMap(t => payload[t]?.status === "ok" ? [{ ticker: t, closes: payload[t].values.map(v => Number(v.close)), asOf: payload[t].values[0].datetime }] : []);

function fakeProvider(failFor = []) {
  const calls = [];
  globalThis.fetch = async url => {
    const symbols = new URL(url).searchParams.get("symbol").split(",");
    calls.push(symbols);
    if (symbols.some(s => failFor.includes(s))) return new Response("{}", { status: 500 });
    const body = Object.fromEntries(symbols.map(s => [s, s === "NOPE" ? { status: "error" } : { status: "ok", values: [{ datetime: "2026-11-12", close: s === "USD/JPY" ? "155" : "10" }] }]));
    return Response.json(symbols.length === 1 ? body[symbols[0]].status === "ok" ? body[symbols[0]] : body[symbols[0]] : body);
  };
  return calls;
}

test("batcher: keys asked together go out as one request, a missing key is null, a failed request rejects only its chunk", async () => {
  const calls = [];
  const get = createBatcher(async keys => { calls.push(keys); if (keys.includes("BAD")) throw new Error("boom"); return new Map(keys.filter(k => k !== "NONE").map(k => [k, k + "!"])); }, 2, 5);
  assert.deepEqual(await Promise.all([get("A"), get("B"), get("NONE")]), ["A!", "B!", null]);
  assert.deepEqual(calls, [["A", "B"], ["NONE"]]);
  await assert.rejects(get("BAD"), /boom/);
});

test("portfolio quotes: a different mix of holdings never re-reads a ticker another reader already loaded", async () => {
  globalThis.__cacheStore = new Map(); freshReader();
  process.env.TWELVE_DATA_API_KEY = "test";
  const calls = fakeProvider();
  const { loadQuotes } = await load("../lib/portfolio/quotes.ts", [
    ['import { unstable_cache } from "next/cache";', memoryCache],
    [/import \{ parseTimeSeries \}[^;]*;/, "const parseTimeSeries = globalThis.__parse;"],
    [/import \{ createBatcher \}[^;]*;/, "const createBatcher = globalThis.__createBatcher;"],
  ].map(([a, b]) => [a, b]));
  const a = await loadQuotes(["NVDA", "MU", "AVGO"]);
  assert.deepEqual(Object.keys(a.quotes).sort(), ["AVGO", "MU", "NVDA"]);
  assert.equal(a.usdJpy, 155); assert.equal(a.asOf, "2026-11-12");
  const before = calls.length;
  const b = await loadQuotes(["MU", "NVDA"]);              // a subset, other order
  const c = await loadQuotes(["NVDA", "AVGO", "MU", "TSM"]); // a superset: only TSM is new
  assert.equal(calls.length, before + 1);
  assert.deepEqual(calls.at(-1), ["TSM"]);
  assert.deepEqual(Object.keys(b.quotes).sort(), ["MU", "NVDA"]);
  assert.deepEqual(Object.keys(c.quotes).sort(), ["AVGO", "MU", "NVDA", "TSM"]);
  const fetched = calls.flat().filter(s => s !== "USD/JPY");
  assert.equal(new Set(fetched).size, fetched.length, "no ticker is fetched twice");
  assert.equal(calls.flat().filter(s => s === "USD/JPY").length, 1, "the yen rate is shared too");
});

test("portfolio quotes: unknown symbols are omitted; a failed read fails the answer and is not cached", async () => {
  globalThis.__cacheStore = new Map(); freshReader();
  process.env.TWELVE_DATA_API_KEY = "test";
  let calls = fakeProvider();
  const { loadQuotes } = await load("../lib/portfolio/quotes.ts", [
    ['import { unstable_cache } from "next/cache";', memoryCache],
    [/import \{ parseTimeSeries \}[^;]*;/, "const parseTimeSeries = globalThis.__parse;"],
    [/import \{ createBatcher \}[^;]*;/, "const createBatcher = globalThis.__createBatcher;"],
  ]);
  const ok = await loadQuotes(["MU", "NOPE"]);
  assert.deepEqual(Object.keys(ok.quotes), ["MU"]);
  calls = fakeProvider(["BROKE"]);
  await assert.rejects(loadQuotes(["BROKE"]));
  calls = fakeProvider();
  assert.deepEqual(Object.keys((await loadQuotes(["BROKE"])).quotes), ["BROKE"]);
});

globalThis.__createBatcher = createBatcher;
globalThis.__parse = parse;

test("watchlist weekly returns: different lists share each ticker's reading", async () => {
  globalThis.__cacheStore = new Map(); freshReader();
  process.env.TWELVE_DATA_API_KEY = "test";
  const calls = fakeProvider();
  const { loadReturnsFor } = await load("../lib/research/theme-prices.ts", [
    ['import { unstable_cache } from "next/cache";', memoryCache],
    [/import \{ GROUPS[^;]*;/, "const GROUPS = [], tickersOf = () => [];"],
    [/import \{ createBatcher[^;]*;/, "const createBatcher = globalThis.__createBatcher;"],
    [/import \{ stockReturns[^;]*;/, "const stockReturns = x => ({ ticker: x.ticker, returns: {} });"],
    [/import \{ marketPhase[^;]*;/, "const marketPhase = () => \"closed\";"],
  ]);
  const a = await loadReturnsFor(["MU", "NVDA"]);
  assert.deepEqual(a.stocks.map(s => s.ticker).sort(), ["MU", "NVDA"]);
  await loadReturnsFor(["NVDA"]);
  const c = await loadReturnsFor(["NVDA", "AVGO", "MU"]);
  assert.deepEqual(c.stocks.map(s => s.ticker).sort(), ["AVGO", "MU", "NVDA"]);
  const fetched = calls.flat();
  assert.deepEqual(fetched.sort(), ["AVGO", "MU", "NVDA"]);
  assert.equal(c.asOf, "2026-11-12");
  // The dated closes travel with each ticker, so the 銘柄手帳 measures the Monday-to-Friday week it shows (lib/research/watchlist-week.ts).
  assert.deepEqual(c.bars.NVDA, [{ date: "2026-11-12", close: 10 }]);
});

test("portfolio quotes: a read that is refused or fails shows the last good close with its own date instead of an error", async () => {
  globalThis.__cacheStore = new Map(); freshReader();
  process.env.TWELVE_DATA_API_KEY = "test";
  fakeProvider();
  const { loadQuotes } = await load("../lib/portfolio/quotes.ts", [
    [/import \{ parseTimeSeries \}[^;]*;/, "const parseTimeSeries = globalThis.__parse;"],
    [/import \{ createBatcher \}[^;]*;/, "const createBatcher = globalThis.__createBatcher;"],
  ]);
  const first = await loadQuotes(["MU"]);
  assert.deepEqual(first.stale, []);
  const realNow = Date.now;
  try {
    Date.now = () => realNow() + 20 * 60_000; // the ten-minute copy has expired
    fakeProvider(["MU"]);                     // and the provider refuses
    const later = await loadQuotes(["MU"]);
    assert.equal(later.quotes.MU.close, 10); assert.equal(later.quotes.MU.asOf, "2026-11-12");
    assert.deepEqual(later.stale, ["MU"]);
  } finally { Date.now = realNow; }
});

// Nov 29 audit: the screen says 「○月○日の終値」, but during the session the provider's newest daily bar is today's, still moving.
test("portfolio quotes: during the session the close shown is the last finished session's, with its own date", async () => {
  const { completedClose } = await load("../lib/portfolio/quotes.ts", [
    [/import \{ parseTimeSeries \}[^;]*;/, "const parseTimeSeries = globalThis.__parse;"],
    [/import \{ createBatcher \}[^;]*;/, "const createBatcher = globalThis.__createBatcher;"],
  ]);
  const series = { ticker: "NVDA", closes: [151.2, 150.49, 149.3], dates: ["2026-11-30", "2026-11-27", "2026-11-25"], asOf: "2026-11-30" };
  // Monday 11/30, 11:00 Eastern (EST): today's bar is still moving, so Friday's close is shown.
  assert.deepEqual(completedClose(series, Date.parse("2026-11-30T16:00:00Z")), { close: 150.49, asOf: "2026-11-27" });
  // 15:59 Eastern: still Friday's. 16:00 Eastern: today's bar is the close.
  assert.deepEqual(completedClose(series, Date.parse("2026-11-30T20:59:00Z")), { close: 150.49, asOf: "2026-11-27" });
  assert.deepEqual(completedClose(series, Date.parse("2026-11-30T21:00:00Z")), { close: 151.2, asOf: "2026-11-30" });
  // The next morning: the newest bar is a finished session.
  assert.deepEqual(completedClose(series, Date.parse("2026-12-01T13:00:00Z")), { close: 151.2, asOf: "2026-11-30" });
  // Summer time (EDT, UTC-4): 15:30 Eastern is 19:30 UTC.
  const july = { closes: [10, 9], dates: ["2026-07-15", "2026-07-14"], asOf: "2026-07-15" };
  assert.deepEqual(completedClose(july, Date.parse("2026-07-15T19:30:00Z")), { close: 9, asOf: "2026-07-14" });
  assert.deepEqual(completedClose(july, Date.parse("2026-07-15T20:00:00Z")), { close: 10, asOf: "2026-07-15" });
  // Only today's bar and nothing before it: no close rather than a moving price.
  assert.equal(completedClose({ closes: [10], dates: ["2026-11-30"], asOf: "2026-11-30" }, Date.parse("2026-11-30T16:00:00Z")), null);
});

test("theme ranking: a reading with a failed chunk is shown but not cached, so the next open reads the rest (owner, Nov 29)", async () => {
  globalThis.__cacheStore = new Map(); freshReader();
  process.env.TWELVE_DATA_API_KEY = "test";
  const tickers = ["A1", "A2", "A3", "A4", "A5", "A6", "A7", "A8", "A9", "A10", "A11", "A12", "LNG", "DVN"];
  const { loadThemeReturns } = await load("../lib/research/theme-prices.ts", [
    ['import { unstable_cache } from "next/cache";', memoryCache],
    [/import \{ GROUPS[^;]*;/, `const GROUPS = [{ id: "resources" }], tickersOf = () => ${JSON.stringify(tickers)};`],
    [/import \{ createBatcher[^;]*;/, "const createBatcher = globalThis.__createBatcher;"],
    [/import \{ stockReturns[^;]*;/, "const stockReturns = x => ({ ticker: x.ticker, returns: {} });"],
    [/import \{ parseTimeSeries[^;]*;/, ""],
    [/import \{ marketPhase[^;]*;/, "const marketPhase = () => \"closed\";"],
  ]);
  let calls = fakeProvider(["DVN"]);
  const first = await loadThemeReturns("resources");
  assert.equal(first.stocks.length, 12, "the chunks that came back are shown");
  calls = fakeProvider();
  const second = await loadThemeReturns("resources");
  assert.deepEqual(second.stocks.map(s => s.ticker).sort(), [...tickers].sort(), "the partial reading was not kept");
  assert.ok(calls.length > 0);
  calls = fakeProvider();
  const third = await loadThemeReturns("all");
  assert.equal(third.stocks.length, tickers.length);
  assert.equal(calls.length, 0, "a complete reading is cached as before");
});
