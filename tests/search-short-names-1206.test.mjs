import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { shortCompanyName } from "../lib/research/company-short-name.ts";
import { searchStocks } from "../lib/research/stock-search.ts";

const read = path => readFileSync(new URL(`../${path}`, import.meta.url), "utf8");

// Dec 6 (production after release #1204): the stock search's rows showed the quote provider's security names, 「Dell Technologies Inc. Class C
// Common Stock」 on three lines and 「Snowflake Inc. Common Stock」. The provider names the listed security; the screens show the company.
test("the share class and kind of security never reach a name on screen; legal suffixes go too", () => {
  for (const [name, shown] of [
    ["Dell Technologies Inc. Class C Common Stock", "Dell Technologies"], ["Snowflake Inc. Common Stock", "Snowflake"],
    ["Alphabet Inc. Class A Common Stock", "Alphabet"], ["Berkshire Hathaway Inc. Class B", "Berkshire Hathaway"],
    ["ASML Holding N.V. NY Registered Shares", "ASML"], ["Nebius Group N.V. Class A Ordinary Shares", "Nebius Group"],
    ["Arm Holdings plc American Depositary Shares", "Arm"], ["SAP SE ADS", "SAP"], ["Shopify Inc. Class A Subordinate Voting Shares", "Shopify"],
    ["ASE Technology Holding Co., Ltd. American Depositary Shares (each representing Two Common Shares)", "ASE Technology Holding"],
    ["Garmin Ltd.", "Garmin"], ["QUALCOMM INC/DE", "QUALCOMM"], ["LyondellBasell Industries N.V.", "LyondellBasell Industries"],
    // unchanged: names that are the company's own, and a security that is not the common stock
    ["Johnson & Johnson", "Johnson & Johnson"], ["AT&T Inc.", "AT&T"], ["World Class Inc.", "World Class"],
    ["Snow Rothschild Acquisition Corp. Units", "Snow Rothschild Acquisition Corp. Units"],
  ]) assert.equal(shortCompanyName(name), shown, name);
  // the common short name still wins where there is one
  assert.equal(shortCompanyName("Alphabet Inc. Class C Capital Stock", "GOOG"), "Alphabet");
  assert.equal(shortCompanyName("Taiwan Semiconductor Manufacturing Company Ltd. ADR", "TSM"), "TSMC");
});

test("every place that shows a searched name shortens it, the watchlist's search choices included", () => {
  assert.match(read("app/research/stocks/search-rows.tsx"), /shortName\(\(quote \? data\?\.\[entry\.ticker\]\?\.name : undefined\) \?\? entry\.name, entry\.ticker\)/);
  assert.match(read("app/research/watchlist/watchlist.tsx"), /<small>\{shortCompanyName\(item\.name, item\.ticker\)\}<\/small>/);
});

// Dec 6: 「DELL」 also listed LYB, because "dell" is inside the word LyondellBasell. A name is matched from the start of one of its words.
test("a name matches from the start of a word, never from inside one", () => {
  const entries = [
    { ticker: "DELL", name: "Dell Technologies Inc.", cik: 1571996, tracked: true },
    { ticker: "LYB", name: "LyondellBasell Industries N.V.", cik: 1489393, tracked: false },
    { ticker: "KO", name: "Coca-Cola Co", cik: 21344, tracked: false },
    { ticker: "MSFT", name: "MICROSOFT CORP", cik: 789019, tracked: true },
  ];
  assert.deepEqual(searchStocks(entries, "DELL").map(entry => entry.ticker), ["DELL"]);
  assert.deepEqual(searchStocks(entries, "lyondell").map(entry => entry.ticker), ["LYB"]);
  assert.deepEqual(searchStocks(entries, "cola").map(entry => entry.ticker), ["KO"], "after a hyphen is a word start");
  assert.deepEqual(searchStocks(entries, "dell tech").map(entry => entry.ticker), ["DELL"]);
  assert.deepEqual(searchStocks(entries, "マイクロ").map(entry => entry.ticker), ["MSFT"], "a Japanese name still matches anywhere");
});
