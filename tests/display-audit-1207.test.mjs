// Display audit of Dec 7 (production, 360/390/430/1280px, JA/EN): labels that broke inside a word or a number, ran into their neighbours or
// past their frame. Owner decisions of Dec 7 are noted on each test.
import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { chainBoxName, chainNodeLabel } from "../lib/research/chain-map-core.ts";
import { shortCompanyName } from "../lib/research/company-short-name.ts";
import { sectorChipText } from "../lib/research/watchlist-sector.ts";
import { THEMES } from "../lib/research/theme-definitions.ts";
import { SEARCH_THEMES } from "../lib/research/search-themes.ts";
import { insiderLine } from "../lib/research/whale-moves.ts";

const read = path => readFileSync(new URL(`../${path}`, import.meta.url), "utf8");

test("Financial Radar: beside 体力ランキング only 「決算ごとに自動更新」, and the heading keeps one line (owner, Dec 7)", () => {
  const screen = read("app/research/radar/screen.tsx"), css = read("app/research/radar/radar.module.css");
  assert.equal((screen.match(/<small>\{t\("決算ごとに自動更新", "Updated with each report"\)\}<\/small>/g) ?? []).length, 2);
  assert.doesNotMatch(screen, /最新の決算|Latest results/);
  assert.match(css, /\.ranking h2 \{[^}]*white-space: nowrap;/);
});

test("earnings tiles: a number breaks only between its pieces, and never shrinks below 14px", () => {
  const dive = read("app/research/companies/earnings-dive.tsx"), css = read("app/research/companies/earnings-dive.module.css");
  assert.match(dive, /const RANGE = \/\^\(\.\*\?\[\\d\.,\]\)\(\[〜–\]\)\(\.\+\)\$\/;/);
  // Owner, Dec 15: the unit rides on the last piece, and a range's second half takes its own line.
  assert.match(dive, /\{index > 0 && \(range && index === pieces\.length - 1 \? <br \/> : <wbr \/>\)\}<b>\{piece\}/);
  assert.match(css, /font-size:max\(14px,min\(/);
  assert.equal((dive.match(/<strong><TileValue value=\{tile\.value\} unit=\{tile\.unit\} \/><\/strong>/g) ?? []).length, 2);
  assert.match(dive, /"--fit-chars": Math\.max\(\.\.\.tiles\.map\(tile => tileChars\(tile\.value, tile\.unit\)\)\)/);
  assert.doesNotMatch(css, /\.tiles strong\{white-space:normal;overflow-wrap:anywhere\}/);
  assert.match(css, /\.tiles strong b\{font:inherit;color:inherit;white-space:nowrap\}/);
  assert.match(css, /calc\(100cqi \/ var\(--fit-chars,1\) \/ \.62\)/);
});

test("relationship map boxes drop a former/current-name note (owner, Dec 7) and keep the label below clear", () => {
  assert.equal(chainBoxName("Pure Storage (now Everpure)"), "Pure Storage");
  assert.equal(chainBoxName("Pure Storage(現Everpure)"), "Pure Storage");
  assert.equal(chainBoxName("Revvity (formerly PerkinElmer)"), "Revvity");
  assert.equal(chainBoxName("キオクシア（旧東芝メモリ）"), "キオクシア");
  assert.equal(chainBoxName("Alphabet (Google)"), "Alphabet (Google)");
  assert.equal(chainNodeLabel({ ticker: "PSTG", name: "Pure Storage(現Everpure)", name_en: "Pure Storage (now Everpure)", listed: false }, "en"), "Pure Storage");
  assert.equal(chainNodeLabel({ ticker: "IBM", name: "IBM", listed: true }, "ja"), "IBM");
  const map = read("app/research/stocks/stock-chain-map.tsx"), css = read("app/research/stocks/stock-chain-map.module.css");
  assert.match(map, /name = chainNodeLabel\(company, lang\)/);
  assert.match(css, /b\[data-name\] \{ margin-top: 5px; font-size: 10\.5px; line-height: 1\.4;/);
});

test("capital map: \"Share change\" without (QoQ) (owner, Dec 7); the top-5 label fits one line", () => {
  const screen = read("app/research/capital-map/screen.tsx");
  assert.doesNotMatch(screen, /QoQ|COMBINED WEIGHT/);
  assert.match(screen, /t\("前期比", "Share change"\)/);
  assert.match(screen, /t\("上位5銘柄の構成比", "TOP 5 WEIGHT"\)/);
});

test("calendar: the English heading is the home and menu name, Market Calendar (owner, Dec 7)", () => {
  assert.match(read("app/research/calendar/event-calendar.tsx"), /eyebrow="CALENDAR" title=\{t\("決算・経済指標カレンダー", "Market Calendar"\)\}/);
});

test("theme names are short enough for one line, the same everywhere (owner, Dec 7)", () => {
  const byId = Object.fromEntries(THEMES.map(theme => [theme.id, theme]));
  assert.deepEqual([byId.crypto.ja, byId.crypto.en], ["暗号資産関連", "Crypto & blockchain"]); // owner, Dec 17: EN written out
  assert.deepEqual([byId.quantum.ja, byId.quantum.en], ["量子コンピュータ", "Quantum computing"]);
  assert.deepEqual([byId.cybersecurity.ja, byId["chip-equipment"].en, byId.optical.en], ["サイバーセキュリティ", "Chipmaking equipment", "Optics & photonics"]);
  assert.deepEqual([byId.silver.en, byId.copper.en, byId.nuclear.en, byId.infrastructure.en, byId.machinery.en], ["Silver & precious metals", "Copper & critical metals", "Nuclear power & uranium", "Infrastructure", "Machinery"]);
  for (const theme of [...THEMES, ...SEARCH_THEMES]) assert.doesNotMatch(theme.ja, /コンピューター/, theme.id);
  assert.equal(SEARCH_THEMES.find(theme => theme.id === "security").ja, "サイバーセキュリティ");
  assert.match(read("app/research/themes/themes.module.css"), /@media \(max-width:374px\) \{ \.row \{ column-gap:8px; padding-left:12px; padding-right:12px; \} \}/);
  assert.match(read("app/research/stocks/stock-theme-discovery.module.css"), /@media\(max-width:374px\)\{\.panel\{grid-template-columns:136px minmax\(0,1fr\)\}\.themes button\{padding-left:10px;padding-right:6px\}\}/);
  // Owner, Dec 17: written out where the full name still fits one line at 360px (measured; tests/theme-names-1217.test.mjs).
  for (const theme of THEMES) { assert.ok([...theme.ja].length <= 11, theme.ja); assert.ok(theme.en.length <= 24, theme.en); }
});

test("whale tracks: an insider's line is the senior role and 「計画」, one line (owner, Dec 7)", () => {
  assert.equal(insiderLine("President and Chief Executive Officer, Director", true, true), "CEO・計画");
  assert.equal(insiderLine("Director, 10% owner", true, true), "取締役・計画");
  assert.equal(insiderLine("Director, 10% owner", true, false), "Director · Planned");
  assert.equal(insiderLine("EVP & Chief Financial Officer", false, true), "CFO");
  assert.match(read("app/research/whales/screen.tsx"), /title=\{\[roleLabel\(row\.role, ja\)/);
});

test("Weekly PRO number cards: short one-line names (owner, Dec 7)", () => {
  const issues = read("app/research/weekly/issues.tsx");
  // Owner, Dec 13: plain words without brackets (an issue saved before shows its old label in the new words).
  assert.match(issues, /"ナスダック100連動ETF（QQQ）": "NASDAQ100に連動するQQQ", "S&P500連動ETF（SPY）": "S&P500に連動するSPY"/);
  assert.doesNotMatch(issues, /非農業部門雇用者数"/); // owner, Dec 7 round 3: the label stays, breaking after 「米雇用統計」
  assert.match(read("app/research/weekly/issues.module.css"), /\.card h4\{[^}]*word-break:keep-all;line-break:strict\}/);
  assert.match(issues, /<h4><CardLabel label=\{card\.label\} \/><\/h4>/);
  // Owner, Dec 7 round 3: consecutive cards sharing a leading word (「米雇用統計 」) show it once as a heading; no CPI rewrite.
  assert.match(issues, /\{heading && <p className=\{styles\.cardGroup\}>\{heading\}<\/p>\}/);
  assert.match(issues, /const cardPrefix = \(label: string\) => \/\^\(\\S\+\) \(\?=\[\^\\x00-\\x7F\]\)\//);
  assert.doesNotMatch(issues, /米国CPI"|非農業部門雇用者数"/);
  assert.match(read("app/research/weekly/issues.module.css"), /\.cardGroup\{grid-column:1\/-1;[^}]*color:#d8b36a\}/);
  assert.match(issues, /<span className=\{styles\.word\}>\{word\}<\/span>/);
  assert.match(read("app/research/weekly/issues.module.css"), /\.card h4 \.word\{white-space:nowrap\}/);
});

test("security screen: the profile button reads 「変更」 / Edit and stays beside the name (owner, Dec 7)", () => {
  const provider = read("app/research/identity-provider.tsx");
  assert.match(provider, /profileSection: \{\.\.\.jaJP\.userProfile\?\.start\?\.profileSection, primaryButton: "変更"\}/);
  assert.match(provider, /profileSection: \{\.\.\.enUS\.userProfile\?\.start\?\.profileSection, primaryButton: "Edit"\}/);
  assert.doesNotMatch(read("lib/clerk-appearance.ts"), /profileSectionItem__profile/);
});

test("price card (English): \"52-week\" beside \"Day's range\" (owner, Dec 7)", () => {
  assert.match(read("app/research/price/quote-card.tsx"), /label=\{ja \? "52週の値幅" : "52-week"\}/);
});

test("watchlist sector chips show a short common form, never 「Semicond…」 (owner, Dec 7: Semi)", () => {
  assert.equal(sectorChipText({ ja: "半導体", en: "Semiconductors" }, "en"), "Semi");
  assert.equal(sectorChipText({ ja: "半導体", en: "Semiconductors" }, "ja"), "半導体");
  assert.equal(sectorChipText({ ja: "半導体製造装置", en: "Chipmaking equipment" }, "en"), "Chip tools");
  assert.equal(sectorChipText({ ja: "半導体製造装置", en: "Chipmaking equipment" }, "ja"), "製造装置");
  assert.equal(sectorChipText({ ja: "AIクラウド", en: "AI cloud" }, "en"), "AI cloud");
  const list = read("app/research/watchlist/watchlist.tsx");
  assert.match(list, /const sector = sectorLabel && sectorChipText\(sectorLabel, lang\);/);
});

test("ASML is named ASML, not the provider's 「ASML HOLDING NV」", () => {
  assert.equal(shortCompanyName("ASML HOLDING NV", "ASML"), "ASML");
  assert.equal(shortCompanyName("ASML Holding N.V. NY Registered Shares", "ASML"), "ASML");
  assert.equal(shortCompanyName("Example Holding NV"), "Example");
});

test("short labels keep one line; a Japanese label breaks after 「・」/「、」, never before a small kana or ー", () => {
  const css = file => read(file);
  assert.match(css("app/research/themes/themes.module.css"), /\.who strong \{[^}]*overflow-wrap:anywhere; line-break:strict; \}/);
  assert.doesNotMatch(css("app/research/stocks/stock-theme-discovery.module.css"), /data-tight="more"/);
  assert.match(css("app/research/pro-experience/styles.module.css"), /\.summary\{[^}]*word-break:keep-all\}/);
  assert.match(read("lib/research/pro-experience.json"), /"summaryJa": "銘柄から開ける企業のつながり"/);
  assert.match(css("app/research/home-tools.module.css"), /\.grid\.proGrid \.icon\{font-size:22px;line-height:1\.3\}/);
  assert.match(css("app/research/qa/styles.module.css"), /\.askBar b\{flex:1;min-width:0;font-size:19px;font-weight:500;white-space:nowrap\}/);
  assert.match(css("app/research/account/account.module.css"), /\.page \.resSub:lang\(ja\)\{white-space:normal;line-height:1\.5;word-break:keep-all;overflow-wrap:anywhere\}/);
  assert.match(css("app/research/whales/whales.module.css"), /\.company \{[^}]*word-break:keep-all; line-break:strict; \}/);
  assert.match(css("app/research/stocks/map-lock.module.css"), /@media \(max-width:430px\) \{ \.sample \{ padding-inline:16px; \} \}/);
  assert.match(css("app/research/price/price.module.css"), /\.gaugeHead\{display:flex;flex-wrap:wrap;[^}]*\}\.gaugeHead span\{white-space:nowrap\}/);
  assert.match(css("app/research/deep-analysis-panel.module.css"), /\.stats dt \{[^}]*word-break: keep-all; line-break: strict; \}/);
  assert.match(css("app/research/weekly/issues.module.css"), /\.card\{display:grid;grid-row:span 6;grid-template-rows:subgrid;/);
  assert.match(css("app/research/compare/styles.module.css"), /\.overlayHead h2,\.scoreHeading h2\{[^}]*white-space:nowrap\}/);
  assert.match(css("app/resolute/pc.module.css"), /\.item span \{ flex: 1; min-width: 0; white-space: nowrap; \}/);
  assert.match(css("app/research/research-tools.module.css"), /\.main h1:global\(\.cl-headerTitle\) \{ font-size: 20px; \}/);
  assert.match(css("app/research/learn/styles.module.css"), /\.flow strong\{font-size:11px;white-space:nowrap\}\.flow li\+li:before/);
  assert.match(read("app/research/learn/guide.tsx"), /"Open an account"[^]*"Place an order"/);
});

test("none of these fixes brings back balance/pretty wrapping or auto-phrase (owner pack pc-home-wrap-1204)", () => {
  for (const file of ["app/research/themes/themes.module.css", "app/research/pro-experience/styles.module.css", "app/research/account/account.module.css",
    "app/research/whales/whales.module.css", "app/research/deep-analysis-panel.module.css", "app/research/weekly/issues.module.css", "app/research/qa/styles.module.css",
    "app/research/faq/styles.module.css", "app/research/notification-page.module.css", "app/resolute/lp/lp.module.css", "app/research/calendar/event-calendar.module.css"])
    assert.doesNotMatch(read(file), /auto-phrase|text-wrap:\s*(balance|pretty)/, file);
});
