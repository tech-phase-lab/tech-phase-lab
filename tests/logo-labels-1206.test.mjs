// Owner pack logo-labels-1206: a logo for every stock the site shows, short company names, 「1日の値幅」 and 「注目の銘柄」.
import assert from "node:assert/strict";
import { existsSync, readFileSync } from "node:fs";
import test from "node:test";
import { STOCK_LOGOS } from "../lib/research/stock-logos.ts";
import { LOGO_DOMAINS } from "../lib/research/stock-logo-domains.ts";
import { SHORT_NAMES, shortCompanyName } from "../lib/research/company-short-name.ts";
import { listedOutsideUs } from "../lib/research/capital-map.ts";
import { requestMissingLogo } from "../lib/research/logo-requests.ts";
import { siteTickers } from "../scripts/logos/site_tickers.mts";
import { dueTickers, wantedTickers } from "../scripts/logos/daily_logos.mts";

const read = path => readFileSync(new URL(`../${path}`, import.meta.url), "utf8");
const tile = t => existsSync(new URL(`../public/logos/${t}.png`, import.meta.url));

test("§1 logos: TSMC, Lam, Cisco, IBM, Dell and Supermicro (and the other famous names that showed letters) have their tile", () => {
  for (const t of ["TSM", "LRCX", "CSCO", "IBM", "DELL", "SMCI", "CDNS", "NXPI", "FSLR", "RKLB", "VST", "V"]) {
    assert.ok(STOCK_LOGOS.has(t), `${t} in STOCK_LOGOS`);
    assert.ok(tile(t), `${t}.png exists`);
  }
  for (const t of STOCK_LOGOS) assert.ok(tile(t), `${t}.png exists`);
});

test("§1 logos: almost every U.S. stock the site shows has its tile; the rest are the listed exceptions", () => {
  const shown = siteTickers().filter(t => !t.foreign).map(t => t.ticker);
  const missing = shown.filter(t => !STOCK_LOGOS.has(t));
  assert.ok(shown.length >= 800, `${shown.length} stocks`);
  assert.ok(missing.length <= 50, `still without a logo: ${missing.join(" ")}`);
  // Every ticker with a domain for the logo source (the 43 the owner named first included) has a tile, unless both sources give only a long
  // wordmark or a faint mark, or the picture is not the company's mark (COO, HEI, LCID; checked by eye, Dec 6).
  const noTile = new Set(["GLW", "IRDM", "JBL", "LITE", "ONDS", "SPCX", "TER", "APTV", "BAX", "BLK", "CB", "EXR", "HON", "KHC", "OMC", "REGN", "TDG", "TXT", "UMC", "WSO", "COO", "HEI", "LCID"]);
  for (const t of Object.keys(LOGO_DOMAINS)) if (!noTile.has(t)) assert.ok(STOCK_LOGOS.has(t), `${t} (has a domain) has its tile`);
});

test("§1 logos: the pipeline keeps a black mark visible (white tile, as Micron's) and keeps letters only for what no source can make", () => {
  const py = read("scripts/logos/normalize_logos.py");
  assert.doesNotMatch(py, /^LETTERS = /m, "no list of logos forced to letters");
  assert.match(py, /bg = LIGHT if bg == DARK else DARK/, "a mark too faint on its tile is tried on the other one");
  assert.match(py, /DARK, LIGHT = \(27, 37, 49\), \(255, 255, 255\)/);
  assert.match(py, /if t in earlier and not REDO/, "a tile already made is kept as it is");
  assert.match(read("scripts/logos/fetch_logos.mts"), /siteTickers\(\)\.filter\(t => !t\.foreign\)/);
});

test("§1 logos: a Capital Map holding listed outside the U.S. keeps its letters (its local ticker can be another company's U.S. symbol)", () => {
  assert.equal(listedOutsideUs("acwi:London Stock Exchange:TSCO:TESCO PLC"), true);
  assert.equal(listedOutsideUs("acwi:Xetra:DTE:DEUTSCHE TELEKOM N AG"), true);
  assert.equal(listedOutsideUs("acwi:NYSE:BRK.B:BERKSHIRE HATHAWAY INC CLASS B"), false);
  assert.equal(listedOutsideUs("037833100"), false);
  assert.match(read("app/research/capital-map/screen.tsx"), /<StockLogo ticker=\{row\.ticker\} noLogo=\{listedOutsideUs\(row\.securityId\)\} \/>/);
  assert.match(read("app/research/watchlist/stock-logo.tsx"), /const usable = !noLogo && hasLogo\(ticker\) && failed !== ticker;/);
});

test("§1 daily batch: a stock opened without a logo is told to the monitor once a day; the batch makes only tickers still without a tile", async () => {
  const calls = [];
  const fetcher = async (url, init) => { calls.push([String(url), init.body]); return new Response("{}"); };
  const env = { RESEARCH_MONITOR_URL: "https://monitor.example", RESEARCH_MONITOR_TOKEN: "t" };
  assert.equal(await requestMissingLogo("ZZZQ", env, fetcher, 1_000), true);
  assert.deepEqual(calls, [["https://monitor.example/logos/wanted", JSON.stringify({ tickers: ["ZZZQ"] })]]);
  assert.equal(await requestMissingLogo("ZZZQ", env, fetcher, 2_000), false, "once a day");
  assert.equal(await requestMissingLogo("NVDA", env, fetcher, 3_000), false, "a ticker with a tile is never sent");
  assert.equal(await requestMissingLogo("ZZZR", {}, fetcher, 4_000), false, "no monitor configured");
  assert.equal(calls.length, 1);
  assert.match(read("app/api/research/stocks/route.ts"), /void requestMissingLogo\(profile\.ticker\);/);
  assert.deepEqual(dueTickers(["nvda", "ZZZQ", "zzzq", "bad ticker!"]), ["ZZZQ"]);
  const listed = await wantedTickers(env, async url => { assert.equal(String(url), "https://monitor.example/logos/wanted/list"); return Response.json({ ok: true, tickers: ["ZZZQ"] }); });
  assert.deepEqual(listed, ["ZZZQ"]);
  await assert.rejects(wantedTickers({}, fetcher));
});

test("§2 short names: the owner's examples, the same on the price card, stock page, watchlist and search rows", () => {
  assert.equal(shortCompanyName("Taiwan Semiconductor Manufacturing Company Ltd. ADR", "TSM"), "TSMC");
  assert.equal(shortCompanyName("Advanced Micro Devices Inc", "AMD"), "AMD");
  assert.equal(shortCompanyName("Super Micro Computer Inc.", "SMCI"), "Supermicro");
  assert.equal(shortCompanyName("International Business Machines Corporation", "IBM"), "IBM");
  assert.equal(shortCompanyName("Applied Materials Inc", "AMAT"), "Applied Materials", "no common short form: as it is");
  assert.equal(shortCompanyName("Taiwan Semiconductor Manufacturing Company Ltd. ADR"), "Taiwan Semiconductor Manufacturing", "without a ticker, as before");
  for (const name of Object.values(SHORT_NAMES)) assert.ok(name.length <= 20, `${name} fits one line`);
  assert.match(read("app/research/price/quote-card.tsx"), /shortName\(variant === "dial" \? \(quote\?\.name \?\? name \?\? ticker\) : \(name \?\? quote\?\.name \?\? ticker\), ticker\)/);
  assert.match(read("app/research/price/quote-detail.tsx"), /shortName\(profile\?\.name \?\? quote\?\.name \?\? ticker, ticker\)/);
  assert.match(read("app/research/stocks/market-workspace.tsx"), /title=\{shortName\(name, ticker\)\}/);
  assert.match(read("app/research/watchlist/watchlist.tsx"), /shortCompanyName\(item\?\.name \?\? names\[ticker\] \?\? ticker, ticker\)/);
  assert.match(read("app/research/stocks/search-rows.tsx"), /\?\? entry\.name, entry\.ticker\), lang\)/);
  assert.match(read("lib/research/search-focus-server.ts"), /shortCompanyName\(companyDisplayName\(ticker\)\.en, ticker\)/);
});

test("§3 「1日の値幅」 / Day's range on the 22 stocks' cards whatever the day; §4 「注目の銘柄」 / In focus", () => {
  for (const path of ["app/research/price/quote-card.tsx", "app/research/price/quote-detail.tsx"]) {
    const source = read(path);
    assert.match(source, /1日の値幅/); assert.match(source, /Day's range/);
    assert.doesNotMatch(source, /本日の値幅|Today's range/);
  }
  const themes = read("app/research/stocks/stock-theme-discovery.tsx");
  assert.match(themes, /<h3>\{ja \? "注目の銘柄" : "In focus"\}<\/h3>/);
  assert.doesNotMatch(themes, /"今日の注目"|"In focus today"/);
});
