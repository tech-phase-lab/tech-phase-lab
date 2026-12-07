// Owner / HQ, Nov 29 (BJRI stock page as a PRO member): the after-hours line, the section numbers and the relationship-map tags.
import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { createRequire } from "node:module";
import ts from "typescript";
import { EXTENDED_MIN_PERCENT, extendedSessionAt, isExtendedBar, parseQuote, shownExtended, toFavoriteQuote } from "../lib/research/market-quote.ts";
import { quoteForSession } from "../lib/research/watchlist-session.ts";
import { searchExtendedLine } from "../lib/research/search-result-card.ts";
import { leveragedRows } from "../lib/research/leveraged-etfs.ts";
import { reactionLines } from "../lib/research/earnings-reaction.ts";
import * as chain from "../lib/research/chain-map-data.ts";
import { isUsListedTicker } from "../lib/research/us-listed-tickers.ts";
import * as sourceLabel from '../lib/research/source-label.ts';

const read = path => readFileSync(new URL(`../${path}`, import.meta.url), "utf8");
const ext = (asOf, percentChange, session = "post", price = 63.25) => ({ price, percentChange, asOf, session });

test("an extended line that rounds to ±0.00% is never shown", () => {
  assert.equal(EXTENDED_MIN_PERCENT, 0.005);
  const at = "2026-11-25T22:30:00Z"; // 17:30 ET, after-hours
  for (const p of [0, 0.004, -0.004, null]) assert.equal(shownExtended(ext(at, p)), null, String(p));
  for (const p of [0.005, -0.005, 0.5]) assert.equal(shownExtended(ext(at, p))?.percentChange, p);
});

test("a print stamped inside the regular session is not after-hours, including the 13:00 half day (BJRI 「After 12:59:00」)", () => {
  // Fri Nov 27 2026 closed at 13:00 ET: 12:59 ET is the regular session's last trade.
  assert.equal(extendedSessionAt("2026-11-27T17:59:00Z"), null);
  assert.equal(shownExtended(ext("2026-11-27T17:59:00Z", 0)), null);
  assert.equal(shownExtended(ext("2026-11-27T17:59:00Z", 0.8)), null);
  // 13:30 ET on the half day is after-hours; 13:30 ET on a full day is not.
  assert.equal(extendedSessionAt("2026-11-27T18:30:00Z"), "post");
  assert.equal(extendedSessionAt("2026-11-25T18:30:00Z"), null);
  // A print labelled "pre" by an older copy but stamped after the close is read again from its time.
  assert.equal(shownExtended(ext("2026-11-25T22:30:00Z", 1, "pre"))?.session, "post");
  // Weekend and holiday stamps are no session; a late-evening print on a trading day is still after the close.
  assert.equal(extendedSessionAt("2026-11-28T15:00:00Z"), null);
  assert.equal(extendedSessionAt("2026-11-26T22:00:00Z"), null);
  assert.equal(extendedSessionAt("2026-11-25T00:30:00Z"), "post"); // Tue 19:30 ET
  // Owner, overnight-1207: 23:30 ET falls in the overnight session (21:00–04:00): never 「時間外」 / 「プレ」.
  assert.equal(extendedSessionAt("2026-11-25T04:30:00Z"), null);
  assert.equal(extendedSessionAt("2026-11-25T08:30:00Z"), null); // Wed 03:30 ET
  assert.equal(extendedSessionAt("2026-11-25T12:00:00Z"), "pre");
  // The provider's quote: the 12:59 print is dropped at the source, a 13:30 print on the half day is kept as "post".
  const raw = { symbol: "BJRI", close: "63.25", change: "1.89", percent_change: "3.08", datetime: "2026-11-27", last_quote_at: Date.parse("2026-11-27T17:59:00Z") / 1000, is_market_open: false };
  assert.equal(parseQuote({ ...raw, extended_price: "63.25", extended_percent_change: "0", extended_timestamp: Date.parse("2026-11-27T17:59:00Z") / 1000 }, "BJRI").extended, null);
  assert.equal(parseQuote({ ...raw, extended_price: "63.40", extended_percent_change: "0.24", extended_timestamp: Date.parse("2026-11-27T18:30:00Z") / 1000 }, "BJRI").extended.session, "post");
});

test("a stale extended print never shows: an earlier day's after-hours, or a pre-market price once the regular session has traded", () => {
  // Wednesday's after-hours under Friday's close.
  assert.equal(shownExtended(ext("2026-11-25T22:30:00Z", 1), "2026-11-27T17:59:00Z"), null);
  // Same day's after-hours under that day's close: shown.
  assert.equal(shownExtended(ext("2026-11-25T22:30:00Z", 1), "2026-11-25T21:00:00Z")?.session, "post");
  // Pre-market at 08:00 ET while the regular session traded at 10:00 ET: gone.
  assert.equal(shownExtended(ext("2026-11-25T13:00:00Z", 1, "pre"), "2026-11-25T15:00:00Z"), null);
  // Pre-market before the open, the quote still at yesterday's close: shown.
  assert.equal(shownExtended(ext("2026-11-25T13:00:00Z", 1, "pre"), "2026-11-24T21:00:00Z")?.session, "pre");
});

test("after-hours bars start at 13:00 on an early-close day", () => {
  assert.equal(isExtendedBar({ at: "2026-11-27 13:30:00", open: 1, high: 1, low: 1, close: 1, volume: 1 }), true);
  assert.equal(isExtendedBar({ at: "2026-11-25 13:30:00", open: 1, high: 1, low: 1, close: 1, volume: 1 }), false);
  assert.equal(isExtendedBar({ at: "2026-11-25 16:00:00", open: 1, high: 1, low: 1, close: 1, volume: 1 }), true);
});

test("every list leaves out a ±0.00% or regular-session 時間外: watchlist, search rows, leveraged ETFs, earnings reaction", () => {
  const now = Date.parse("2026-11-25T22:31:00Z"); // 17:31 ET, after-hours
  const flat = { ticker: "BJRI", price: 63.25, change: 1.89, percentChange: 3.08, currency: "USD", asOf: "2026-11-25T21:00:00Z", session: "closed", delayed: false, source: "twelve-data",
    extended: { price: 63.25, percentChange: 0, asOf: "2026-11-25T22:30:00Z", session: "post", live: true } };
  assert.equal(quoteForSession(flat, "BJRI", "auto").price, 63.25);
  assert.equal(quoteForSession(flat, "BJRI", "auto").session, "closed");
  const moved = { ...flat, extended: { ...flat.extended, price: 63.5, percentChange: 0.4 } };
  assert.equal(quoteForSession(moved, "BJRI", "auto").session, "post");
  assert.equal(searchExtendedLine(flat, now), null);
  assert.equal(searchExtendedLine(moved, now)?.session, "post");
  const rows = leveragedRows({ NVDL: { price: 80, percentChange: 2, volume: 1e7, extended: { price: 80, percentChange: 0.001, session: "post", live: true } }, NVDA: { price: 180, percentChange: 1, volume: 1e8 } }, now);
  const nvdl = rows.find(row => row.etf === "NVDL");
  if (nvdl) assert.equal(nvdl.extended, null);
  assert.deepEqual(reactionLines({ price: 63.25, percentChange: null, asOf: "2026-11-27T17:59:00Z", session: "closed", extended: { price: 63.4, percentChange: 0.3, asOf: "2026-11-27T17:59:00Z", session: "post" } }, "2026-11-26T21:00:00Z"), []);
  // A copy of a quote stored with a regular-session print loses it on the way to the page.
  const q = parseQuote({ symbol: "BJRI", close: "63.25", datetime: "2026-11-27", last_quote_at: Date.parse("2026-11-27T17:59:00Z") / 1000, is_market_open: false }, "BJRI");
  assert.equal(toFavoriteQuote({ ...q, extended: { price: 63.25, change: 0, percentChange: 0.2, asOf: "2026-11-27T17:59:00Z", session: "post" } }, [], now).extended, undefined);
});

test("the quote card, the market board and the watchlist all go through shownExtended", () => {
  assert.match(read("app/research/price/quote-card.tsx"), /const ext = shownExtended\(quote\.extended, quote\.asOf\);/);
  assert.match(read("app/research/price/market-board.tsx"), /shownExtended\(q\?\.extended, q\?\.asOf\)/);
  assert.match(read("lib/research/watchlist-session.ts"), /shownExtended\(quote\.extended\)/);
});

test("the profile's section numbers have no gap when 「競合は？」 is absent", () => {
  const map = read("app/research/stocks/stock-chain-map.tsx");
  assert.match(map, /<span>\{rivalsShown \? "06" : "05"\}<\/span>/);
  assert.doesNotMatch(map, /sample \? "05" : "06"/);
  assert.match(read("app/research/stocks/company-introduction.tsx"), /String\(headings\.length \+ index \+ 1\)\.padStart\(2, "0"\)/);
});

// The BJRI map HQ saw on Nov 29 (lenders and investors only). The live map now shows its business relationships
// (#1003), so the tag and rendering checks below use that map as a frozen fixture.
const BJRI_FINANCING = JSON.parse(readFileSync(new URL("./fixtures/chain-bjri-financing-1129.json", import.meta.url), "utf8"));

test("lenders, underwriters and shareholders get their own tags and groups; suppliers, customers, partners and rivals keep theirs", () => {
  const bjri = BJRI_FINANCING;
  const tag = id => { const company = bjri.companies.find(c => c.id === id); return chain.chainTag(bjri, company, company.relations[0]); };
  assert.equal(tag("BAC"), "finance");
  assert.equal(tag("JPM"), "finance");
  assert.equal(tag("TROW"), "investor");
  assert.equal(tag("ACTIII"), "investor");
  assert.deepEqual(chain.chainTagGroup(bjri, "up"), []);
  const rows = { rows: [{ ja: "供給元", en: "Suppliers" }, { ja: "顧客", en: "Customers" }, { ja: "融資先(相手の資料に記載)", en: "Borrowers (named in their filings)" }, { ja: "提携", en: "Partners" }] };
  assert.equal(chain.chainTag(rows, { row: 0 }, { type: "up", text_en: "Supplies its GPUs" }), "up");
  assert.equal(chain.chainTag(rows, { row: 0 }, { type: "up", text_en: "Lead underwriter of its 2021 IPO" }), "finance");
  assert.equal(chain.chainTag(rows, { row: 1 }, { type: "down", text_en: "Buys its chips" }), "down");
  assert.equal(chain.chainTag(rows, { row: 2 }, { type: "down", text_en: "Lists it as administrative agent on its credit agreement" }), "borrower");
  assert.equal(chain.chainTag(rows, { row: 3 }, { type: "tie", text_en: "Joint development of AI servers" }), "tie");
  assert.equal(chain.chainTag(rows, { row: 3 }, { type: "tie", text_en: "Largest shareholder: 21% of shares" }), "investor");
  assert.equal(chain.chainTag(rows, { row: 3 }, { type: "tie", text_en: "An investor in Safe Pro that introduced it to vendors" }), "tie");
  assert.equal(chain.chainTag(rows, { row: 3 }, { type: "rival", text_en: "Competes with it; a lender under its credit agreement" }), "rival");
  // NVDA keeps its suppliers, customers, partners and rivals.
  const nvda = chain.chainDataFor("NVDA");
  assert.deepEqual(chain.CHAIN_KINDS.map(kind => chain.chainTagGroup(nvda, kind).length), [4, 7, 6, 5]);
  assert.equal(chain.chainText("finance", "tag", "ja"), "融資・資金調達");
  assert.equal(chain.chainText("investor", "group", "ja"), "出資者");
  assert.equal(chain.chainText("finance", "tag", "en"), "Financing");
});

test("a company without a U.S. ticker is shown by name, not by the map's own id", () => {
  assert.ok(isUsListedTicker("BAC") && isUsListedTicker("BRK.B") && isUsListedTicker("brk-b"));
  assert.ok(!isUsListedTicker("ACTIII"));
  const bjri = chain.chainWithListing(BJRI_FINANCING, isUsListedTicker);
  const by = id => bjri.companies.find(c => c.id === id);
  assert.equal(by("ACTIII").listed, false);
  assert.equal(by("BAC").listed, true);
  assert.equal(chain.chainLabel(by("ACTIII"), "en"), "Act III Holdings");
  assert.equal(chain.chainLabel(by("ACTIII"), "ja"), "アクトIIIホールディングス");
  assert.equal(chain.chainLabel(by("BAC"), "en"), "BAC");
  // A foreign market code is a real symbol.
  const foreign = chain.chainWithListing({ ...bjri, companies: [{ ...by("BAC"), id: "7205", ticker: "7205" }, { ...by("BAC"), id: "MAP.MC", ticker: "MAP.MC" }] }, isUsListedTicker);
  assert.deepEqual(foreign.companies.map(c => c.listed), [true, true]);
  // The route marks every company.
  assert.match(read("app/api/research/chain-map/route.ts"), /chainWithListing\(chain, isUsListedTicker\)/);
});

const require = createRequire(import.meta.url);
function compile(file, extra) {
  const compiled = ts.transpileModule(read(`app/research/stocks/${file}.tsx`), { compilerOptions: { target: ts.ScriptTarget.ES2022, module: ts.ModuleKind.CommonJS, jsx: ts.JsxEmit.ReactJSX } }).outputText;
  const mod = { exports: {} };
  new Function("require", "module", "exports", compiled)(name => name.endsWith(".css") ? { default: {} } : extra[name] ?? require(name), mod, mod.exports);
  return mod.exports;
}
const SOURCE_LIST_DEPS = { '@/lib/research/map-access': { FREE_SAMPLE_TICKER: 'NVDA' }, '@/lib/research/source-label': sourceLabel, '../member-display-provider': { useMemberDisplay: () => 'pro', useOwnerAccount: () => false, useResearchOwner: () => false } };
const sourceList = compile("source-list", SOURCE_LIST_DEPS);
const { StockChainMap } = compile("stock-chain-map", { "@/lib/research/chain-map-core": chain, "./source-list": sourceList });
const { renderToStaticMarkup } = require("react-dom/server");
const { createElement } = require("react");

test("the BJRI map: Financing and Investors in place of Supplier and Partner, Act III by name, the heading numbered 05", () => {
  const data = chain.chainWithListing(BJRI_FINANCING, isUsListedTicker);
  const en = renderToStaticMarkup(createElement(StockChainMap, { data, lang: "en" }));
  assert.ok(!/>Supplier</.test(en) && !en.includes("Suppliers (upstream)") && !en.includes("Suppliers / sources"), "no supplier wording");
  assert.ok(!/>Partner</.test(en));
  assert.ok(en.includes(">Financing<") && en.includes(">Investor<") && en.includes(">Investors<"));
  assert.ok(!en.includes(">ACTIII<"), "no made-up ticker");
  assert.ok(en.includes("Act III Holdings</b>"));
  assert.match(en, /<span>05<\/span>Who does it work with\?/);
  const ja = renderToStaticMarkup(createElement(StockChainMap, { data, lang: "ja" }));
  assert.ok(ja.includes(">融資・資金調達<") && ja.includes(">出資者<"));
  assert.ok(!ja.includes(">供給<") && !ja.includes("供給元(上流)"));
  assert.ok(ja.includes("アクトIIIホールディングス</b>"));
  // NVDA (rivals shown) keeps 05 for 「競合は？」 and 06 for the map.
  const nvda = renderToStaticMarkup(createElement(StockChainMap, { data: chain.chainDataFor("NVDA"), lang: "ja" }));
  assert.match(nvda, /<span>05<\/span>競合は？/);
  assert.match(nvda, /<span>06<\/span>どこと繋がる？/);
});

test("names and share classes on the stock page: 「JPMorgan Chase &」 and a four-line TSMC name are gone; BRK.B finds BRK-B", async () => {
  const { shortCompanyName } = await import("../lib/research/company-short-name.ts");
  assert.equal(shortCompanyName("JPMorgan Chase & Co."), "JPMorgan Chase");
  assert.equal(shortCompanyName("Taiwan Semiconductor Manufacturing Company Ltd. ADR"), "Taiwan Semiconductor Manufacturing");
  assert.equal(shortCompanyName("Johnson & Johnson"), "Johnson & Johnson");
  assert.equal(shortCompanyName("AT&T Inc."), "AT&T");
  assert.equal(shortCompanyName("Micron Technology Inc"), "Micron Technology");
  const { searchStocks } = await import("../lib/research/stock-search.ts");
  const entries = [{ ticker: "BRK-B", name: "BERKSHIRE HATHAWAY INC" }, { ticker: "BRK-A", name: "BERKSHIRE HATHAWAY INC" }, { ticker: "AMZN", name: "AMAZON COM INC" }];
  assert.equal(searchStocks(entries, "BRK.B")[0]?.ticker, "BRK-B");
  assert.equal(searchStocks(entries, "brk-b")[0]?.ticker, "BRK-B");
  assert.deepEqual(searchStocks(entries, "Berkshire").map(e => e.ticker), ["BRK-A", "BRK-B"]);
  // BRK-B's page had no price: quotes, bars, statistics and earnings ask the provider for BRK.B and keep the answer under BRK-B.
  const data = read("lib/research/market-data.ts");
  assert.match(data, /const asked = group\.map\(providerSymbol\);/);
  assert.match(data, /return \[t, q \? \{ \.\.\.q, ticker: t \} : null\]/);
  assert.match(data, /call\("time_series", \{ symbol: providerSymbol\(ticker\)/);
  assert.match(data, /call\("earnings", \{ symbol: providerSymbol\(ticker\) \}/);
  // A card whose quote did not come back says so instead of standing empty.
  assert.match(read("app/research/price/quote-card.tsx"), /"この銘柄の株価は表示できません。" : "No price is available for this stock\."/);
});

test("BRK-B's business view: a 10-K heading split across touching spans (「Busines」+「s Description」) is still found", async () => {
  const { extractBusinessSection, extractRiskSection } = await import("../lib/research/stock-directory.ts");
  const style = ' style="font-weight:bold"';
  const body = "Berkshire Hathaway Inc. is a holding company owning subsidiaries engaged in numerous diverse business activities. ".repeat(12);
  const risks = "Berkshire and its subsidiaries are subject to certain risks and uncertainties in its business operations. ".repeat(12);
  const html = `<html><body><p>Table of Contents Item 1. Business Description K- 1 Item 1A. Risk Factors K- 24</p>`
    + `<p><span${style}>Item 1. Busines</span><span${style}>s Description</span></p><p>${body}</p>`
    + `<p><span${style}>Item 1A. Ris</span><span${style}>k Factors</span></p><p>${risks}</p>`
    + `<p><span${style}>Item 1B. Unresolved Staff Comments</span></p><p>None.</p></body></html>`;
  const business = extractBusinessSection(html, "10-K");
  assert.ok(business);
  assert.match(business.excerpt, /^Berkshire Hathaway Inc\. is a holding company/);
  assert.ok(extractRiskSection(html, "10-K"));
  // Words in separate spans with a space between them stay apart.
  const spaced = extractBusinessSection(html.replace(`<span${style}>Item 1. Busines</span><span${style}>s Description</span>`, `<span>Item 1.</span> <span>Business</span>`), "10-K");
  assert.match(spaced.excerpt, /^Berkshire Hathaway/);
});
