// earnings-flash-1208 (owner, Dec 8): the earnings rows of ハイテク速報. Collapsed: 「SNOW 決算」, then 「Q3 FY2027決算」 and
// 「売上17.35億ドル・EPS −$0.65」 (no ticker in the headline). Opened: a table of every figure in the same units. Never a raw value.
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { createRequire } from "node:module";
import test from "node:test";
import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import ts from "typescript";
import { earningsFlashTable, earningsHeadline, headlineValue } from "../lib/research/result-news.ts";
import { flashRows } from "../lib/research/flash-rows.ts";
import { buildPublicNews } from "../lib/research/public-news-response.ts";

const require = createRequire(import.meta.url);
function load(path) {
  const out = ts.transpileModule(readFileSync(new URL(path, import.meta.url), "utf8"), { compilerOptions: { module: ts.ModuleKind.CommonJS, jsx: ts.JsxEmit.ReactJSX, target: ts.ScriptTarget.ES2022 } }).outputText;
  const mod = { exports: {} };
  new Function("require", "module", "exports", out)(id => id.endsWith(".module.css") ? new Proxy({}, { get: (_, key) => key === "__esModule" ? false : String(key) }) : require(id), mod, mod.exports);
  return mod.exports;
}
const EarningsFlash = load("../app/research/news/earnings-flash.tsx").default;

const meta = at => ({ publishedAt: at, observedAt: at, publicAt: at, processingMs: 1, sourceToDetectionMs: null, detectionToPublicMs: null });
const snow = { id: "9001", researchId: "ir-flash-9001", kind: "earnings", ticker: "SNOW", period: "Q3 FY2027", publisher: "Snowflake IR (SEC 8-K)",
  url: "https://www.sec.gov/Archives/edgar/data/1640147/000164014726000101/snow-q3fy27.htm", ...meta("2026-12-02T21:08:00Z"),
  titleJa: "SNOW Q3 FY2027決算：売上高$1.735375B、EPS（希薄化後）$-0.65", titleEn: "SNOW Q3 FY2027 earnings: Revenue $1.735375B, Diluted EPS $-0.65",
  facts: [
    { key: "revenue", ja: "売上高", en: "Revenue", value: "$1.735375B", comparisons: { consensus: "$1.72B", yearAgo: "$1.442B" } },
    { key: "eps", ja: "EPS（希薄化後）", en: "Diluted EPS", value: "$-0.65" },
    { key: "adjusted-eps", ja: "調整後EPS", en: "Adjusted EPS", value: "$0.57" },
    { key: "net-income", ja: "純損益", en: "Net income / (loss)", value: "$-228.789M" },
    { key: "gross-margin", ja: "粗利益率", en: "Gross margin", value: "65.9%" },
    { key: "guidance-revenue", ja: "次期の売上見通し", en: "Next-quarter revenue outlook", value: "$1.719B-$1.724B" },
  ] };
const crm = { ...snow, id: "9002", researchId: "ir-flash-9002", ticker: "CRM", publisher: "Salesforce IR (SEC 8-K)",
  url: "https://www.sec.gov/Archives/edgar/data/1108524/000110852426000101/crm-q3fy27.htm", ...meta("2026-12-02T21:07:00Z"),
  titleJa: "CRM Q3 FY2027決算：売上高$11.63B、EPS（希薄化後）$2.47", titleEn: "CRM Q3 FY2027 earnings: Revenue $11.63B, Diluted EPS $2.47",
  facts: [{ key: "revenue", ja: "売上高", en: "Revenue", value: "$11.63B" }, { key: "eps", ja: "EPS（希薄化後）", en: "Diluted EPS", value: "$2.47" }] };
const tsmRaw = JSON.parse(readFileSync(new URL("../lib/research/earnings-results-history.json", import.meta.url), "utf8")).resultBriefs.find(b => b.ticker === "TSM");
const tsm = { ...meta(tsmRaw.publishedAt), ...tsmRaw };
const announced = { id: "9004", researchId: "ir-announce-9004", kind: "earnings", ticker: "NVDA", period: "Q3 FY2027", publisher: "NVIDIA IR",
  url: "https://nvidianews.nvidia.com/news/nvidia-announces-financial-results-for-third-quarter-fiscal-2027", ...meta("2026-12-02T20:20:00Z"),
  titleJa: "NVIDIA Q3 FY2027 決算発表", titleEn: "NVIDIA Q3 FY2027 results announced", facts: [] };
const RAW = /\$-|\d\.\d{4,}B|\$1\.735375B|\$-228\.789M/;

test("§2: the seven conversions of the instruction pack, in Japanese and English", () => {
  const table = [
    ["$1.735375B", "17.35億ドル", "$1.735B"],
    ["$11.63B", "116.3億ドル", "$11.63B"],
    ["$-228.789M", "−2.29億ドル", "-$228.8M"],
    ["$-0.65", "−$0.65", "-$0.65"],
    ["$0.57", "$0.57", "$0.57"],
    ["65.9%", "65.9%", "65.9%"],
    ["$1.719B-$1.724B", "17.19〜17.24億ドル", "$1.719B–$1.724B"],
  ];
  for (const [raw, ja, en] of table) {
    assert.equal(headlineValue(raw, "ja"), ja, raw);
    assert.equal(headlineValue(raw, "en"), en, raw);
  }
  assert.equal(headlineValue("$-0.65", "ja").codePointAt(0), 0x2212, "the minus is U+2212, before the $");
  assert.equal(headlineValue("$50.1M", "ja"), "5,010万ドル", "under 1億ドル: 万ドル");
  // other currencies keep their units (台湾ドル・ウォン・ユーロ)
  assert.equal(headlineValue("NT$1494.243B", "ja"), "14,942.43億台湾ドル");
  assert.equal(headlineValue("NT$29.43", "ja"), "29.43台湾ドル");
  assert.equal(headlineValue("₩39.775593T", "ja"), "39.78兆ウォン");
  assert.equal(headlineValue("€12.95", "ja"), "12.95ユーロ");
  assert.equal(headlineValue("€14.2B-€15.2B", "ja"), "142〜152億ユーロ");
});

test("§1: two headline lines, the quarter and the first two figures, with no ticker", () => {
  assert.deepEqual(earningsHeadline(snow).lines, {
    ja: { period: "Q3 FY2027決算", figures: ["売上17.35億ドル", "EPS −$0.65"] },
    en: { period: "Q3 FY2027 earnings", figures: ["Revenue $1.735B", "EPS -$0.65"] } });
  assert.deepEqual(earningsHeadline(crm).lines.ja, { period: "Q3 FY2027決算", figures: ["売上116.3億ドル", "EPS $2.47"] });
  for (const brief of [snow, crm, tsm]) {
    const { ja, en, lines } = earningsHeadline(brief);
    for (const text of [ja, en, ...Object.values(lines).flatMap(line => [line.period, ...line.figures])]) {
      assert.doesNotMatch(text, new RegExp(`\\b${brief.ticker}\\b`), `${brief.ticker}: ${text}`);
      assert.doesNotMatch(text, RAW, text);
    }
  }
});

test("§3: the table: every figure once, in the same units, negatives marked, comparisons in one line", () => {
  const ja = earningsFlashTable([snow], "ja");
  assert.deepEqual(ja.map(row => [row.label, row.value, row.negative]), [
    ["売上高", "17.35億ドル", false], ["EPS（希薄化後）", "−$0.65", true], ["調整後EPS", "$0.57", false], ["純損益", "−2.29億ドル", true],
    ["粗利益率", "65.9%", false], ["次期の売上見通し", "17.19〜17.24億ドル", false]]);
  assert.equal(ja[0].note, "予想 17.2億ドル／前年同期 14.42億ドル");
  assert.equal(ja[1].note, null);
  assert.equal(earningsFlashTable([snow], "en")[0].note, "Forecast $1.72B · Year ago $1.442B");
  // sources that disagree are named, as mergeResultNews names them
  const post = { ...crm, id: "9003", researchId: "x-result-9003", publisher: "Wall St Engine", url: "https://x.com/wallstengine/status/9003",
    facts: [{ key: "revenue", ja: "売上高", en: "Revenue", value: "$11.6B" }] };
  const both = earningsFlashTable([post, crm], "ja");
  assert.deepEqual(both.filter(row => row.key === "revenue").map(row => [row.value, row.sources]), [["116.3億ドル", "Salesforce IR (SEC 8-K)"], ["116億ドル", "Wall St Engine"]]);
  assert.equal(earningsFlashTable([crm], "ja").every(row => row.sources === null), true);
});

test("ハイテク速報 rows: SNOW / CRM / TSM carry the new headline and table, no raw value anywhere; a numberless row keeps its text", () => {
  const feed = buildPublicNews({ ok: true, enabled: true, items: [], officialUpdates: [], resultBriefs: [snow, crm, tsm, announced] });
  for (const lang of ["ja", "en"]) {
    const rows = flashRows(feed, {}, lang).filter(row => row.kind === "earnings");
    const by = ticker => rows.find(row => row.tickers[0] === ticker);
    for (const ticker of ["SNOW", "CRM", "TSM"]) {
      const { flash } = by(ticker);
      assert.ok(flash, ticker);
      assert.doesNotMatch(JSON.stringify(flash), RAW, ticker);
      assert.doesNotMatch(flash.period + flash.figures.join(""), new RegExp(ticker));
      const html = renderToStaticMarkup(createElement(EarningsFlash, { flash, lang, open: true }));
      assert.doesNotMatch(html, RAW, ticker);
      assert.match(html, /＋/);
    }
    assert.equal(by("NVDA").flash, undefined);
    if (lang === "ja") assert.match(by("NVDA").body, /^決算が発表されました。詳しい数字は、会社の発表から読み取り次第、掲載します。$/m);
    // the old fields the notebook and search read are unchanged
    assert.match(by("SNOW").facts.join("\n"), /\$1\.735375B/);
  }
  // TSM keeps the currency it reported in
  const tsmJa = flashRows(feed, {}, "ja").find(row => row.tickers[0] === "TSM").flash;
  assert.deepEqual(tsmJa.figures, ["売上14,942.43億台湾ドル", "EPS 29.43台湾ドル"]);
});

test("the collapsed and FREE rows: the headline alone; the opened row: the table; the page uses it for earnings rows", () => {
  const flash = flashRows({ resultBriefs: [snow] }, {}, "ja").find(row => row.kind === "earnings").flash;
  const free = renderToStaticMarkup(createElement(EarningsFlash, { flash, lang: "ja", open: false }));
  assert.doesNotMatch(free, /<details|＋|17\.19/);
  assert.match(free, /Q3 FY2027決算/);
  assert.match(free, /売上17\.35億ドル・/);
  const pro = renderToStaticMarkup(createElement(EarningsFlash, { flash, lang: "ja", open: true }));
  assert.match(pro, /<details/);
  assert.match(pro, /17\.19〜17\.24億ドル/);
  assert.match(pro, /予想 17\.2億ドル／/);
  const page = readFileSync(new URL("../app/research/news/flash-page.tsx", import.meta.url), "utf8");
  assert.match(page, /row\.flash \? <EarningsFlash flash=\{row\.flash\} lang=\{lang\} open=\{full\} \/>/);
  const css = readFileSync(new URL("../app/research/news/earnings-flash.module.css", import.meta.url), "utf8");
  assert.match(css, /padding:7px 0/);
  assert.match(css, /@media \(max-width:400px\)\{\.value\{font-size:12\.5px\}\}/);
});
