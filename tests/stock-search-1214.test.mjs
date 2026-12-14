import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { searchDirectory, searchListedDirectory } from "../lib/research/stock-directory.ts";
import { watchlistSessionChart } from "../lib/research/watchlist-chart.ts";

const read = path => readFileSync(new URL(`../${path}`, import.meta.url), "utf8");

// The SEC list's own order (largest company first), cut down to the 「CR」 case the owner reported on Dec 14.
const directory = [
  [1535527, "CrowdStrike Holdings, Inc.", "CRWD", "Nasdaq", true],
  [1108524, "Salesforce, Inc.", "CRM", "NYSE", true],
  [849395, "CRH PUBLIC LTD CO", "CRH", "NYSE", false],
  [1051470, "CROWN CASTLE INC.", "CCI", "NYSE", false],
  [1807794, "Credo Technology Group Holding Ltd", "CRDO", "Nasdaq", true],
  [1889539, "Corebridge Financial, Inc.", "CRBG", "NYSE", false],
  [1944013, "Crane Co", "CR", "NYSE", false],
  [1053706, "CRA INTERNATIONAL, INC.", "CRAI", "Nasdaq", false],
  [2070887, "Crown Reserve Acquisition Corp. I", "CRAC", "Nasdaq", false],
  [1652044, "Alphabet Inc.", "GOOG", "Nasdaq", false],
  [2081358, "Crane Harbor Acquisition Corp. II", "CRAN", "Nasdaq", false],
  [1889539, "Corebridge Financial, Inc.", "CRBD", "NYSE", false],
  [2070887, "Crown Reserve Acquisition Corp. I", "CRACR", "Nasdaq", false],
  [2070887, "Crown Reserve Acquisition Corp. I", "CRACU", "Nasdaq", false],
  [2070887, "Crown Reserve Acquisition Corp. I", "CRACW", "Nasdaq", false],
  [2081358, "Crane Harbor Acquisition Corp. II", "CRANR", "Nasdaq", false],
  [2081358, "Crane Harbor Acquisition Corp. II", "CRANU", "Nasdaq", false],
].map(([cik, name, ticker, exchange, tracked]) => ({ cik, name, ticker, exchange, tracked }));
directory.splice(0, 0, { cik: 1652044, name: "Alphabet Inc.", ticker: "GOOGL", exchange: "Nasdaq", tracked: true });

test("銘柄検索 leaves out warrants, units, rights and a company's second listings, and ranks the exact ticker then the larger companies", () => {
  const tickers = searchListedDirectory(directory, "CR").map(entry => entry.ticker);
  assert.equal(tickers[0], "CR");
  for (const spam of ["CRACR", "CRACU", "CRACW", "CRANR", "CRANU", "CRBD"]) assert.ok(!tickers.includes(spam), spam);
  // The research roster first, then the SEC list's order (CRH, Crown Castle by its name, Corebridge's main share) before the small SPACs.
  assert.deepEqual(tickers, ["CR", "GOOGL", "CRWD", "CRM", "CRDO", "CRH", "CCI", "CRBG", "CRAI", "CRAC", "CRAN"].filter(ticker => tickers.includes(ticker)));
  assert.ok(tickers.indexOf("CCI") < tickers.indexOf("CRAC"));
  // The earlier order is kept for the other searches (the portfolio import, RESOLUTE).
  assert.ok(searchDirectory(directory, "CR").some(entry => entry.ticker === "CRACW"));
});

test("a ticker typed in full is still found, whatever it is", () => {
  assert.deepEqual(searchListedDirectory(directory, "CRACW").map(entry => entry.ticker), ["CRACW"]);
  assert.deepEqual(searchListedDirectory(directory, "goog").map(entry => entry.ticker), ["GOOG", "GOOGL"]);
  assert.deepEqual(searchListedDirectory(directory, "GOOGL").map(entry => entry.ticker), ["GOOGL"]);
});

test("銘柄検索 and the watchlist's add-stock search ask for the filtered search; the inputs start in capitals with autocorrect off", () => {
  const route = read("app/api/research/stocks/route.ts");
  assert.match(route, /url\.searchParams\.get\("scope"\) === "search" \? searchListedDirectory\(entries, query, limit\)/);
  const search = read("app/research/stocks/stock-directory.tsx");
  assert.match(search, /fetch\(`\/api\/research\/stocks\?scope=search&q=\$\{encodeURIComponent\(q\)\}&limit=24`\)/);
  assert.equal(search.match(/autoCapitalize="characters" autoCorrect="off"/g)?.length, 2);
  const watchlist = read("app/research/watchlist/watchlist.tsx");
  assert.match(watchlist, /fetch\(`\/api\/research\/stocks\?scope=search&q=\$\{encodeURIComponent\(q\)\}&limit=24`/);
  assert.match(watchlist, /<input ref=\{searchInput\} type="search" autoComplete="off" autoCapitalize="characters" autoCorrect="off"/);
});

test("the slim field over a chosen stock is edited in place and opens a match there, without going back to the results", () => {
  const search = read("app/research/stocks/stock-directory.tsx");
  assert.match(search, /value=\{slimValue\}/);
  assert.doesNotMatch(search, /value=\{selectedTicker\} onChange=\{\(event\) => \{ themeSelection\.current = null; changeQuery\(event\.target\.value\); \}\}/);
  assert.match(search, /onClick=\{\(\) => chooseInPlace\(entry, slimList\.results, slimQuery\)\}/);
  assert.match(search, /if \(taken && taken\.q === q\) \{ adopted\.current = null; setResults\(taken\.results\);/);
});

test("the phone's price board stands alone, outside the framed company introduction", () => {
  const workspace = read("app/research/stocks/market-workspace.tsx");
  assert.match(workspace, /<div className=\{styles\.boardAlone\}><QuoteCard ticker=\{ticker\} variant="dial"/);
  assert.match(workspace, /\{!etf && \(introduction \|\| network\) && <section className=\{styles\.workspace\}/);
});

test("a result card's sparkline is the regular session of the day its price and change belong to, never pre-market points", () => {
  const rows = read("app/research/stocks/search-rows.tsx");
  assert.match(rows, /const chart = quote \? watchlistSessionChart\(quote, regularNow\) : null;/);
  assert.doesNotMatch(rows, /favoriteIntradayChart|quoteForSession/);
  // CRDO-like (Dec 14, 09:50 ET): a pre-market bar at 04:40 ET, then the regular session; +3.0% on the day.
  const quote = { ticker: "CRDO", price: 91.64, change: 2.64, percentChange: 2.97, asOf: "2026-12-14T14:49:00.000Z", session: "regular", currency: "USD", source: "twelve-data",
    history: [{ at: "2026-12-14T09:40:00.000Z", price: 86.1 }, { at: "2026-12-14T14:35:00.000Z", price: 90.2 }, { at: "2026-12-14T14:40:00.000Z", price: 91.0 }, { at: "2026-12-14T14:45:00.000Z", price: 91.4 }] };
  const chart = watchlistSessionChart(quote, true);
  assert.deepEqual(chart.values, [90.2, 91.0, 91.4, 91.64]);
  assert.equal(chart.reference, 89);
  assert.ok(chart.values.at(-1) > chart.reference);
});
