import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { themeMarketStatus } from "../lib/research/theme-basis.ts";
import { macroSources } from "../lib/research/macro-sources.ts";

const read = path => readFileSync(new URL(path, import.meta.url), "utf8");
const at = iso => Date.parse(iso);

test("Theme Ranking: the market state comes from the clock now, with the マーケット page's words and countdown (owner, Dec 14)", () => {
  // Mon Dec 14 2026, 10:00 New York: the regular session.
  assert.equal(themeMarketStatus(at("2026-12-15T00:00:00+09:00"), "ja"), "米国市場 取引中");
  assert.equal(themeMarketStatus(at("2026-12-15T00:00:00+09:00"), "en"), "U.S. market open");
  // Pre-market and after-hours are not 「休場中」.
  assert.equal(themeMarketStatus(at("2026-12-14T19:00:00+09:00"), "ja"), "米国市場 プレ取引中");
  assert.equal(themeMarketStatus(at("2026-12-15T07:00:00+09:00"), "ja"), "米国市場 アフター取引中");
  // A trading day before the pre-market: the countdown to 04:00 New York (18:00 JST).
  assert.equal(themeMarketStatus(at("2026-12-15T13:00:00+09:00"), "ja"), "プレ開始まで 5:00:00");
  assert.equal(themeMarketStatus(at("2026-12-15T13:00:00+09:00"), "en"), "Pre-market in 5:00:00");
  // A weekend, more than 24 hours away: the day and time it opens, as on the マーケット page.
  assert.equal(themeMarketStatus(at("2026-12-19T13:00:00+09:00"), "ja"), "プレ開始 12/21(月) 18:00");
  // Christmas (NYSE holiday): never 取引中.
  assert.doesNotMatch(themeMarketStatus(at("2026-12-26T00:30:00+09:00"), "ja"), /取引中/);
});

test("Theme Ranking footer: the update line and 提供：Twelve Data only; no 「強い順から上に並びます」 and no 休場中", () => {
  const screen = read("../app/research/themes/screen.tsx"), parts = read("../app/research/themes/parts.tsx");
  assert.doesNotMatch(screen, /強い順に、上から並びます/);
  assert.doesNotMatch(parts, /休場中/);
  assert.match(screen, /<UpdateLine data=\{shown\} ja=\{ja\} \/>\}\s*<p className=\{styles\.provider\}>\{t\("提供：Twelve Data", "Data: Twelve Data"\)\}<\/p>/);
});

test("Market 原油・米国債: one source line naming the sources of the values shown; 米財務省 and FRED link to their data", () => {
  const market = read("../app/research/market/screen.tsx");
  assert.match(market, /\{ja \? "出典：" : "Source: "\}\{macroSources\(quotes\)\.map\(/);
  assert.match(market, /<a href=\{TREASURY_PAGE\}[^>]*>\{ja \? "米財務省" : "U\.S\. Treasury"\}<\/a>/);
  assert.match(market, /<a href=\{FRED_PAGE\}[^>]*>FRED<\/a>/);
  assert.doesNotMatch(market, /掲載日付時点の値です|米財務省の公式データ|Values as of the dates shown/);
});

test("Market 原油・米国債 sources: FRED is named whenever a FRED value is shown (follow-up to #1444)", () => {
  const q = (id, source, value = 1) => ({ id, value, source });
  assert.deepEqual(macroSources(null), ["treasury", "board"]);
  assert.deepEqual(macroSources([]), ["treasury", "board"]);
  assert.deepEqual(macroSources([q("DCOILWTICO", "board"), q("DGS10", "treasury"), q("DGS30", "treasury")]), ["treasury", "board"]);
  // Yields from the Treasury, WTI from the FRED fallback: 「出典：米財務省・FRED」.
  assert.deepEqual(macroSources([q("DCOILWTICO", "fred"), q("DGS10", "treasury"), q("DGS30", "treasury")]), ["treasury", "fred"]);
  assert.deepEqual(macroSources([q("DCOILWTICO", "board"), q("DGS10", "fred"), q("DGS30", "fred")]), ["board", "fred"]);
  // A quote with no source is a FRED value (the older shape); a card with no value names no source.
  assert.deepEqual(macroSources([{ id: "DGS10", value: 4.1 }, { id: "DCOILWTICO", source: "board" }]), ["fred"]);
});

test("Capital map 前期からの変化: 「変化のみ表示」 on the dates line", () => {
  const screen = read("../app/research/capital-map/screen.tsx");
  assert.match(screen, /<div className=\{styles\.changeLine\}><small>.*<\/small><label>.*\{t\("変化のみ表示", "Changes only"\)\}<\/label><\/div>/);
  assert.doesNotMatch(screen, /株数が変わった銘柄のみ|保有数量が変わった銘柄のみ/);
});

test("Holder lookup (holders-1214): grouped by stock, new column heading, no 検索結果 line", () => {
  const screen = read("../app/research/capital-map/screen.tsx"), css = read("../app/research/capital-map/capital-map.module.css");
  assert.match(screen, /holderGroups\(holders\.slice\(0, rowLimit\)\)/);
  assert.match(screen, /運用資産に<br \/>占める割合/);
  assert.match(screen, /"Share of portfolio"/);
  assert.match(screen, /ウォッチリストの銘柄ごとに表示しています/);
  assert.doesNotMatch(screen, /styles\.resultCount|保有内の割合|Portfolio weight"\)\}<\/span><span>\{t\("保有評価額/);
  assert.match(screen, /<Phrases text=\{`\$\{portfolioLabel\(row\.portfolio\)\}\\u00a0→`\} \/>/);
  assert.doesNotMatch(css, /\.holderRow \.holderLink \{[^}]*overflow-wrap:anywhere/);
});

test("Home 公式発表: a headline without ＋ keeps the same text width as one with it", () => {
  assert.match(read("../app/research/news/general-news.module.css"), /\.tlBody \.shortStory\{padding-right:30px\}/);
});
