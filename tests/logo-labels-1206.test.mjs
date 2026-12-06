// Owner pack logo-labels-1206: a logo for every stock the site shows, short company names, 「1日の値幅」 and 「注目の銘柄」.
import assert from "node:assert/strict";
import { existsSync, readFileSync } from "node:fs";
import test from "node:test";
import { STOCK_LOGOS } from "../lib/research/stock-logos.ts";
import { LOGO_DOMAINS } from "../lib/research/stock-logo-domains.ts";
import { SHORT_NAMES, shortCompanyName } from "../lib/research/company-short-name.ts";
import { listedOutsideUs } from "../lib/research/capital-map.ts";
import { capitalHoldingName } from "../lib/research/capital-holding-names.ts";
import { readWantedLogos, requestMissingLogo } from "../lib/research/logo-requests.ts";
import { INTL_LOGOS } from "../lib/research/intl-logos.ts";
import { intlLogoSrc, intlLogoSymbol } from "../lib/research/intl-logo-symbols.ts";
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
  const noTile = new Set(["GLW", "IRDM", "JBL", "LITE", "ONDS", "SPCX", "TER", "APTV", "BAX", "BLK", "CB", "EXR", "HON", "KHC", "OMC", "REGN", "TDG", "TXT", "UMC", "WSO", "COO", "HEI", "LCID", "MSTR"]);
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

test("§1 logos: a Capital Map holding listed outside the U.S. never shows a U.S. ticker's tile (its local ticker can be another company's U.S. symbol)", () => {
  assert.equal(listedOutsideUs("acwi:London Stock Exchange:TSCO:TESCO PLC"), true);
  assert.equal(listedOutsideUs("acwi:Xetra:DTE:DEUTSCHE TELEKOM N AG"), true);
  assert.equal(listedOutsideUs("acwi:NYSE:BRK.B:BERKSHIRE HATHAWAY INC CLASS B"), false);
  assert.equal(listedOutsideUs("037833100"), false);
  assert.match(read("app/research/capital-map/screen.tsx"), /<StockLogo ticker=\{row\.ticker\} noLogo=\{listedOutsideUs\(row\.securityId\)\} src=\{foreignLogo\(row\.securityId\)\} \/>/);
  assert.match(read("app/research/watchlist/stock-logo.tsx"), /const image = noLogo \? src \?\? null : hasLogo\(ticker\) \? logoSrc\(ticker\) : null;/);
});

test("§1 logos (Dec 6, 「間違ってるなら全て訂正で」): a foreign holding shows its own listing's logo, keyed by exchange and local code", () => {
  // The exchange-qualified symbol the logo source keys its image by; a U.S. listing or an unmapped exchange has none.
  const cases = {
    "acwi:Taiwan Stock Exchange:2330:TAIWAN SEMICONDUCTOR MANUFACTURING": "2330.TW", "acwi:Tokyo Stock Exchange:7203:TOYOTA MOTOR": "7203.T",
    "acwi:Korea Exchange (Stock Market):005930:SAMSUNG ELECTRONICS LTD": "005930.KS", "acwi:Euronext Amsterdam:ASML:ASML HOLDING": "ASML.AS",
    "acwi:SIX Swiss Exchange:NESN:NESTLE SA": "NESN.SW", "acwi:Omx Nordic Exchange Copenhagen A/S:NOVO B:NOVO NORDISK CLASS B": "NOVO-B.CO",
    "acwi:Xetra:SAP:SAP": "SAP.DE", "acwi:London Stock Exchange:SHEL:SHELL": "SHEL.L", "acwi:London Stock Exchange:RR.:ROLLS-ROYCE HOLDINGS PLC": "RR.L",
    "acwi:Hong Kong Exchanges And Clearing Ltd:700:TENCENT HOLDINGS LTD": "0700.HK", "acwi:Stock Exchange Of Thailand:DELTA.R:DELTA": "DELTA.BK",
    "acwi:London Stock Exchange:TSCO:TESCO PLC": "TSCO.L", "acwi:NYSE:NET:CLOUDFLARE": null, "037833100": null, "acwi:Standard-Classica-Forts:ROSN:ROSNEFT": null,
  };
  for (const [id, symbol] of Object.entries(cases)) assert.equal(intlLogoSymbol(id), symbol, id);
  // The well-known ones the owner named all have their tile, apart from the U.S. tiles.
  for (const s of ["2330.TW", "7203.T", "005930.KS", "000660.KS", "ASML.AS", "NESN.SW", "NOVO-B.CO", "SAP.DE", "SHEL.L", "0700.HK", "TSCO.L", "MC.PA", "AZN.L", "6758.T"]) {
    assert.ok(INTL_LOGOS.has(s), `${s} in INTL_LOGOS`);
  }
  for (const s of INTL_LOGOS) assert.ok(existsSync(new URL(`../public/logos/intl/${s}.png`, import.meta.url)), `${s}.png exists`);
  assert.ok(INTL_LOGOS.size >= 1300, `${INTL_LOGOS.size} foreign tiles`);
  assert.equal(intlLogoSrc("TSCO.L"), "/logos/intl/TSCO.L.png", "never /logos/TSCO.png (Tractor Supply)");
  assert.notDeepEqual(readFileSync(new URL("../public/logos/intl/TSCO.L.png", import.meta.url)), readFileSync(new URL("../public/logos/TSCO.png", import.meta.url)));
  // Rejected by eye (photos, the source's placeholder, another company's mark, a former name's mark) and with no other source: letters.
  for (const s of ["688396.SS", "TLX.DE", "2618.TW", "9626.HK", "8136.T", "AVOL.SW"]) assert.ok(!INTL_LOGOS.has(s), `${s} keeps its letters`);
  const py = read("scripts/logos/normalize_logos.py");
  assert.match(py, /NOT_LOGOS\["fmp"\] \|= NOT_INTL/);
  assert.match(py, /"intl-logos\.ts" if INTL else "stock-logos\.ts"/);
});

test("§1 (Dec 6): a foreign holding is named by its own issuer name, never by the U.S. company with the same ticker", () => {
  // As capital-map-data.ts names the rows (the JSON files are read here because Node cannot import them without an attribute).
  assert.match(read("lib/research/capital-map-data.ts"), /name: capitalHoldingName\(row\.name, listedOutsideUs\(row\.securityId\) \? null : row\.ticker\)/);
  const shown = row => capitalHoldingName(row.name, listedOutsideUs(row.securityId) ? null : row.ticker);
  const holdings = JSON.parse(read("lib/research/capital-map-acwi.json")).current.holdings;
  const byId = id => shown(holdings.find(h => h.securityId.startsWith(id)));
  assert.equal(byId("acwi:London Stock Exchange:TSCO:"), "Tesco");
  assert.equal(byId("acwi:Nyse Euronext - Euronext Paris:DG:"), "Vinci");
  assert.equal(byId("acwi:Toronto Stock Exchange:T:"), "Telus");
  assert.equal(byId("acwi:Xetra:DTE:"), "Deutsche Telekom N");
  assert.equal(shown(holdings.find(h => h.ticker === "TSCO" && !listedOutsideUs(h.securityId))), "Tractor Supply", "the U.S. listing keeps its display name");
});

test("§1 logos (Dec 6 audit of the U.S. tiles): renamed companies and a picture that is not the mark are corrected", () => {
  const py = read("scripts/logos/normalize_logos.py");
  assert.match(py, /NOT_LOGOS = \{"fmp": \{"BVN", "TSEM", "IREN", "XYZ", "MSTR"\}, "td": \{"COO", "HEI", "LCID", "MSTR"\}\}/);
  assert.ok(STOCK_LOGOS.has("IREN") && STOCK_LOGOS.has("XYZ"), "IREN and Block from their own domains");
  assert.equal(LOGO_DOMAINS.XYZ, "block.xyz");
  assert.ok(!STOCK_LOGOS.has("MSTR") && !tile("MSTR"), "Strategy: letters, not MicroStrategy's old mark");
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

test("§1 daily batch runs with no secret: GitHub Actions reads the list from the site's public route, which reads the monitor", async () => {
  // The job reads https://techphase.app/api/research/logos/wanted (no token).
  const site = { LOGOS_WANTED_URL: "https://techphase.app/api/research/logos/wanted" };
  const seen = [];
  const listed = await wantedTickers(site, async (url, init) => { seen.push([String(url), init.headers.Authorization]); return Response.json({ ok: true, available: true, tickers: ["ZZZQ", 3] }); });
  assert.deepEqual(listed, ["ZZZQ"]);
  assert.deepEqual(seen, [["https://techphase.app/api/research/logos/wanted", undefined]]);
  await assert.rejects(wantedTickers({ LOGOS_WANTED_URL: "http://techphase.app/x" }, async () => Response.json({})));
  await assert.rejects(wantedTickers(site, async () => new Response("<html>", { status: 404 })), "a broken site fails the run");
  // The site's read: tickers only, valid, without a tile, at most MAX_WANTED; anything wrong (no monitor, the monitor without the route yet:
  // the site deploys from main before the monitor) is an empty list, never an error.
  const env = { RESEARCH_MONITOR_URL: "https://monitor.example", RESEARCH_MONITOR_TOKEN: "t" };
  const calls = [];
  const good = await readWantedLogos(env, async (url, init) => { calls.push([String(url), init.method, init.headers.Authorization]); return Response.json({ ok: true, tickers: ["zzzq", "NVDA", "bad ticker", "ZZZQ", "ZZZR"] }); });
  assert.deepEqual(good, { tickers: ["ZZZQ", "ZZZR"], available: true });
  assert.deepEqual(calls, [["https://monitor.example/logos/wanted/list", "POST", "Bearer t"]]);
  assert.deepEqual(await readWantedLogos(env, async () => new Response("Not found", { status: 404 })), { tickers: [], available: false });
  assert.deepEqual(await readWantedLogos(env, async () => { throw new Error("down"); }), { tickers: [], available: false });
  assert.deepEqual(await readWantedLogos({}, async () => { throw new Error("never called"); }), { tickers: [], available: false });
  assert.deepEqual(await readWantedLogos({ ...env, RESEARCH_MONITOR_URL: "http://monitor.example" }, async () => Response.json({ ok: true, tickers: ["ZZZQ"] })), { tickers: [], available: false });
  const route = read("app/api/research/logos/wanted/route.ts");
  assert.match(route, /readWantedLogos\(\)/);
  assert.match(route, /createSharedRead/);
  assert.match(route, /s-maxage=\$\{wanted\.available \? 3600 : 600\}/);
  const workflow = read(".github/workflows/daily-logos.yml");
  assert.match(workflow, /LOGOS_WANTED_URL: https:\/\/techphase\.app\/api\/research\/logos\/wanted/);
  assert.match(workflow, /scripts\/logos\/daily_logos\.mts/);
  assert.match(workflow, /-f base="codex\/research-preview"/);
  assert.match(workflow, /if: steps\.logos\.outputs\.changed == 'true'/, "a pull request only when tiles were added");
  assert.doesNotMatch(workflow, /secrets\./, "no repository secret");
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
