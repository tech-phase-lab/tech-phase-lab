import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { quoteStartupScript, takeQuoteStartup } from "../lib/research/quote-startup.ts";
import { favoriteListsKey, parseFavoriteLists, watchlistSlots } from "../lib/research/favorite-lists.ts";
import { favoriteStocksKey } from "../lib/research/favorites.ts";
import { parseWatchlistSnapshot, serializeWatchlistSnapshot, watchlistSnapshotKey, withLists } from "../lib/research/watchlist-snapshot.ts";
import { FAST_REFRESH_WAIT_MS, withinWait } from "../lib/research/twelve-budget.ts";

// Speed audit, Dec 8 (owner: 「ウォッチリストの株価が出るまで数秒」).

/** The address the watchlist's first poll asks (app/research/price/use-market.ts useQuotes with history and fast). */
const pageUrl = tickers => `/api/research/market/quotes?tickers=${encodeURIComponent(tickers.slice(0, 100).join(","))}&history=1&fast=1`;
const read = path => readFileSync(new URL(`../${path}`, import.meta.url), "utf8");

function run({ cookie = "__client_uat=0", local = {}, session = {}, pathname = "/research/watchlist" } = {}) {
  const window = {}, asked = [];
  const storage = values => ({ getItem: key => values[key] ?? null });
  new Function("window", "document", "location", "localStorage", "sessionStorage", "fetch", quoteStartupScript)(
    window, { cookie, visibilityState: "visible" }, { pathname }, storage(local), storage(session),
    async url => { asked.push(url); return { ok: true, json: async () => ({ ok: true, quotes: { NVDA: { price: 1 } } }) }; });
  return { window, asked };
}

test("a signed-out device starts its watchlist quotes with the first HTML, at exactly the page's own first address", async () => {
  const legacy = JSON.stringify(["NVDA", "MU", "nvda", "MU", "AMD"]);
  const lists = JSON.stringify({ lists: [{ id: "default", name: "", tickers: [] }, { id: "my-2", name: "半導体", tickers: ["AVGO", "TSM"] }], names: {} });
  const { window, asked } = run({ local: { [favoriteStocksKey]: legacy, [favoriteListsKey]: lists } });
  const expected = pageUrl(watchlistSlots(parseFavoriteLists(lists, legacy).lists)[0].tickers);
  assert.deepEqual(asked, [expected]);
  // The tab's chosen list.
  const second = run({ local: { [favoriteStocksKey]: legacy, [favoriteListsKey]: lists }, session: { "tech-phase:watchlist-selection:v1": "my-2" } });
  assert.deepEqual(second.asked, [pageUrl(["AVGO", "TSM"])]);
  // Adopted once, and only by the same address.
  globalThis.window = window;
  try {
    assert.equal(takeQuoteStartup(pageUrl(["MU"])), null);
    assert.deepEqual(await takeQuoteStartup(expected), { ok: true, body: { ok: true, quotes: { NVDA: { price: 1 } } } });
    assert.equal(takeQuoteStartup(expected), null);
  } finally { delete globalThis.window; }
});

test("signed in: only the lists this device last showed for the same sign-in; nothing when the sign-in is unknown or the list empty", () => {
  const owner = "uat:1733000000";
  const snapshot = serializeWatchlistSnapshot(withLists(parseWatchlistSnapshot(null), owner, { lists: [{ id: "default", name: "", tickers: ["GOOGL", "META"] }], names: {} }));
  assert.deepEqual(run({ cookie: "__client_uat=1733000000", local: { [watchlistSnapshotKey]: snapshot } }).asked, [pageUrl(["GOOGL", "META"])]);
  assert.deepEqual(run({ cookie: "__client_uat=1799999999", local: { [watchlistSnapshotKey]: snapshot } }).asked, []);
  assert.deepEqual(run({ cookie: "", local: { [favoriteStocksKey]: '["NVDA"]' } }).asked, []); // before the identity SDK has set anything
  assert.deepEqual(run({ local: {} }).asked, []);
  assert.deepEqual(run({ pathname: "/research/market", local: { [favoriteStocksKey]: '["NVDA"]' } }).asked, []);
});

test("the watchlist page carries the script and the quotes hook adopts it before asking itself", () => {
  assert.match(read("app/research/watchlist/page.tsx"), /<script dangerouslySetInnerHTML=\{\{ __html: quoteStartupScript \}\} \/>/);
  assert.match(read("app/research/price/use-market.ts"), /const early = takeQuoteStartup\(url\);/);
});

test("the 15-second refresh is waited for at most a second; a slower one finishes after the answer", async () => {
  assert.equal(FAST_REFRESH_WAIT_MS, 1_000);
  const handed = [];
  assert.equal(await withinWait(Promise.resolve(7), 50, work => handed.push(work)), 7);
  assert.equal(handed.length, 0);
  let finish;
  const slow = new Promise(resolve => { finish = resolve; });
  assert.equal(await withinWait(slow, 20, work => handed.push(work)), null);
  assert.equal(handed.length, 1);
  finish("done");
  assert.equal(await handed[0], "done");
  const data = read("lib/research/market-data.ts");
  assert.match(data, /await withinWait\(refresh, FAST_REFRESH_WAIT_MS, keepRunning\)/);
  const route = read("app/api/research/market/quotes/route.ts");
  // An answer whose refresh is still running is kept by the shared cache one second only; the sparklines are read beside the quotes.
  assert.match(route, /stale \|\| pending \? staleHeaders : fast \? fastHeaders : headers/);
  assert.match(route, /loadIntradayAlong\(readable\.slice\(0, 30\), loading\.then\(answer => answer\.quotes\)\)/);
});
