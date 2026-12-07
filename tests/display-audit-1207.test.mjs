// Display audit of Dec 7 (production, 360/390/430/1280px, JA/EN): labels that broke inside a word or a number, ran into their neighbours or
// past their frame. Owner decisions of Dec 7 are noted on each test.
import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { chainBoxName, chainNodeLabel } from "../lib/research/chain-map-core.ts";
import { shortCompanyName } from "../lib/research/company-short-name.ts";
import { sectorChipText } from "../lib/research/watchlist-sector.ts";

const read = path => readFileSync(new URL(`../${path}`, import.meta.url), "utf8");

test("Financial Radar: beside 体力ランキング only 「決算ごとに自動更新」, and the heading keeps one line (owner, Dec 7)", () => {
  const screen = read("app/research/radar/screen.tsx"), css = read("app/research/radar/radar.module.css");
  assert.equal((screen.match(/<small>\{t\("決算ごとに自動更新", "Updated with each report"\)\}<\/small>/g) ?? []).length, 2);
  assert.doesNotMatch(screen, /最新の決算|Latest results/);
  assert.match(css, /\.ranking h2 \{[^}]*white-space: nowrap;/);
});

test("earnings tiles: a range breaks only after 〜 / –, and the numbers shrink together to fit a phone column", () => {
  const dive = read("app/research/companies/earnings-dive.tsx"), css = read("app/research/companies/earnings-dive.module.css");
  assert.match(dive, /const RANGE = \/\^\(\.\*\?\[\\d\.,\]\)\(\[〜–\]\)\(\.\+\)\$\/;/);
  assert.match(dive, /<b>\{range\[1\]\}\{range\[2\]\}<\/b><wbr \/><b>\{range\[3\]\}<\/b>/);
  assert.equal((dive.match(/<strong><TileValue value=\{tile\.value\} \/><\/strong>/g) ?? []).length, 2);
  assert.match(dive, /"--fit-chars": Math\.max\(\.\.\.tiles\.map\(tile => tileChars\(tile\.value\)\)\)/);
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
  assert.match(map, /label = chainNodeLabel\(company, lang\)/);
  assert.match(css, /b\[data-name\] \{ margin-top: 5px; font-size: 10\.5px; line-height: 1\.4;/);
});

test("capital map: \"Share change\" without (QoQ) (owner, Dec 7); the top-5 label fits one line", () => {
  const screen = read("app/research/capital-map/screen.tsx");
  assert.doesNotMatch(screen, /QoQ|COMBINED WEIGHT/);
  assert.match(screen, /t\("前期比", "Share change"\)/);
  assert.match(screen, /t\("上位5銘柄の構成比", "TOP 5 WEIGHT"\)/);
});

test("calendar: the English heading on one line, the eyebrow already says CALENDAR (owner, Dec 7)", () => {
  assert.match(read("app/research/calendar/event-calendar.tsx"), /eyebrow="CALENDAR" title=\{t\("決算・経済指標カレンダー", "Earnings & macro"\)\}/);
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
  assert.match(css("app/research/themes/themes.module.css"), /\.who strong \{[^}]*overflow-wrap:anywhere; line-break:strict; \}\n\.who strong > span \{ display:inline-block; max-width:100%; \}/);
  assert.match(read("app/research/themes/parts.tsx"), /\{mono \? row\.name : <NameParts name=\{row\.name\} \/>\}/);
  assert.match(read("app/research/themes/parts.tsx"), /name\.split\(\/\(\?<=・\)\/\)/);
  assert.match(css("app/research/stocks/stock-theme-discovery.module.css"), /\.themes button \[data-tight="more"\]\{font-size:11px/);
  assert.match(read("app/research/stocks/stock-theme-discovery.tsx"), /label\.setAttribute\("data-tight", "more"\)/);
  assert.match(css("app/research/pro-experience/styles.module.css"), /\.summary\{[^}]*word-break:keep-all\}/);
  assert.match(css("app/research/pro-experience/styles.module.css"), /\.row\{gap:0 12px\}\.summary\{font-size:12px\}/);
  assert.match(css("app/research/qa/styles.module.css"), /\.askBar b\{flex:1;min-width:0;font-size:19px;font-weight:500;white-space:nowrap\}/);
  assert.match(css("app/research/account/account.module.css"), /\.page \.resSub:lang\(ja\)\{white-space:normal;line-height:1\.5;word-break:keep-all;overflow-wrap:anywhere\}/);
  assert.match(css("app/research/whales/whales.module.css"), /\.company \{[^}]*word-break:keep-all; line-break:strict; \}/);
  assert.match(css("app/research/stocks/map-lock.module.css"), /@media \(max-width:430px\) \{ \.sample \{ padding-inline:16px; font-size:15px; letter-spacing:0; \} \}/);
  assert.match(css("app/research/price/price.module.css"), /\.gaugeHead\{display:flex;flex-wrap:wrap;[^}]*\}\.gaugeHead span\{white-space:nowrap\}/);
  assert.match(css("app/research/deep-analysis-panel.module.css"), /\.stats dt \{[^}]*word-break: keep-all; line-break: strict; \}/);
  assert.match(css("app/research/weekly/issues.module.css"), /\.card\{display:grid;grid-row:span 6;grid-template-rows:subgrid;/);
  assert.match(css("app/research/compare/styles.module.css"), /\.overlayHead h2,\.scoreHeading h2\{[^}]*white-space:nowrap\}/);
  assert.match(css("app/resolute/pc.module.css"), /\.item span \{ flex: 1; min-width: 0; white-space: nowrap; \}/);
  assert.match(css("app/research/research-tools.module.css"), /\.main h1:global\(\.cl-headerTitle\) \{ font-size: 20px; \}/);
  assert.match(read("lib/clerk-appearance.ts"), /profileSectionItem__profile: \{ flexWrap: "wrap"/);
  assert.match(css("app/research/learn/styles.module.css"), /\.flow strong\{font-size:11px;white-space:nowrap\}/);
});

test("none of these fixes brings back balance/pretty wrapping or auto-phrase (owner pack pc-home-wrap-1204)", () => {
  for (const file of ["app/research/themes/themes.module.css", "app/research/pro-experience/styles.module.css", "app/research/account/account.module.css",
    "app/research/whales/whales.module.css", "app/research/deep-analysis-panel.module.css", "app/research/weekly/issues.module.css", "app/research/qa/styles.module.css",
    "app/research/faq/styles.module.css", "app/research/notification-page.module.css", "app/resolute/lp/lp.module.css", "app/research/calendar/event-calendar.module.css"])
    assert.doesNotMatch(read(file), /auto-phrase|text-wrap:\s*(balance|pretty)/, file);
});
