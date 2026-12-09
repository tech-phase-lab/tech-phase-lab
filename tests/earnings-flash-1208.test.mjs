// earnings-flash-1208 (owner, Dec 8): the earnings rows of ハイテク速報. Collapsed: 「SNOW 決算」, then 「Q3 FY2027決算」 and
// 「売上17.35億ドル・EPS −$0.65」 (no ticker in the headline). Opened: a table of every figure in the same units. Never a raw value.
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { createRequire } from "node:module";
import test from "node:test";
import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import ts from "typescript";
import { earningsFlashTable, earningsHeadline, headlineValue, quarterTrend } from "../lib/research/result-news.ts";
import { flashRows } from "../lib/research/flash-rows.ts";
import { buildPublicNews } from "../lib/research/public-news-response.ts";

const require = createRequire(import.meta.url);
function load(path) {
  const out = ts.transpileModule(readFileSync(new URL(path, import.meta.url), "utf8"), { compilerOptions: { module: ts.ModuleKind.CommonJS, jsx: ts.JsxEmit.ReactJSX, target: ts.ScriptTarget.ES2022 } }).outputText;
  const mod = { exports: {} };
  new Function("require", "module", "exports", out)(id => id.endsWith(".module.css") ? new Proxy({}, { get: (_, key) => key === "__esModule" ? false : String(key) }) : require(id.startsWith("@/") ? `../${id.slice(2)}.ts` : id), mod, mod.exports);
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
  // other currencies keep their units (台湾ドル・ウォン・ユーロ), in 兆 / T from a trillion (owner, Dec 9)
  assert.equal(headlineValue("NT$1494.243B", "ja"), "1.49兆台湾ドル");
  assert.equal(headlineValue("NT$1494.243B", "en"), "NT$1.494T");
  assert.equal(headlineValue("NT$876.445B", "ja"), "8,764.45億台湾ドル");
  assert.equal(headlineValue("$201.944B", "ja"), "2,019.44億ドル", "dollars stay in 億");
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

test("§3 (owner, Dec 9): one line per figure in the 見本's order, one guidance name, no comparisons and no source names", () => {
  const ja = earningsFlashTable([snow], "ja");
  assert.deepEqual(ja.map(row => [row.label, row.value, row.negative]), [
    ["売上高", "17.35億ドル", false], ["EPS（希薄化後）", "−$0.65", true], ["調整後EPS", "$0.57", false], ["純損益", "−2.29億ドル", true],
    ["粗利益率", "65.9%", false], ["次期売上見通し", "17.19〜17.24億ドル", false]]);
  assert.deepEqual(Object.keys(ja[0]).sort(), ["fact", "key", "label", "negative", "value"], "nothing under the value");
  assert.equal(earningsFlashTable([snow], "en").at(-1).label, "Next-qtr revenue guide");
  assert.equal(earningsFlashTable([tsm], "ja").at(-1).label, "次期売上見通し", "TSM's 「次四半期見通し 売上高」 too");
  // the order of the 見本, whatever order the release gave
  const shuffled = { ...snow, facts: [
    { key: "guidance-revenue", ja: "次期の売上見通し", en: "Next-quarter revenue outlook", value: "$1.719B-$1.724B" },
    { key: "gross-margin", ja: "粗利益率", en: "Gross margin", value: "65.9%" },
    { key: "adjusted-net-income", ja: "調整後純利益", en: "Adjusted net income", value: "$221.0M" },
    { key: "operating-income", ja: "営業損益", en: "Operating income / (loss)", value: "$-225.1M" },
    { key: "net-income", ja: "純損益", en: "Net income / (loss)", value: "$-228.789M" },
    { key: "adjusted-eps", ja: "調整後EPS", en: "Adjusted EPS", value: "$0.57" },
    { key: "eps", ja: "EPS（希薄化後）", en: "Diluted EPS", value: "$-0.65" },
    { key: "revenue", ja: "売上高", en: "Revenue", value: "$1.735375B" }] };
  assert.deepEqual(earningsFlashTable([shuffled], "ja").map(row => row.label),
    ["売上高", "EPS（希薄化後）", "調整後EPS", "純損益", "営業損益", "調整後純利益", "粗利益率", "次期売上見通し"]);
  assert.deepEqual(earningsHeadline(shuffled).lines.ja.figures, ["売上17.35億ドル", "EPS −$0.65"]);
  // posts that differ: one line per figure, the issuer's first, no source name
  const post = { ...crm, id: "9003", researchId: "x-result-9003", publisher: "Wall St Engine", url: "https://x.com/wallstengine/status/9003",
    facts: [{ key: "revenue", ja: "売上高", en: "Revenue", value: "$11.6B" }] };
  assert.deepEqual(earningsFlashTable([post, crm], "ja").map(row => [row.label, row.value]), [["売上高", "116.3億ドル"], ["EPS（希薄化後）", "$2.47"]]);
});

test("ハイテク速報 rows: SNOW / CRM / TSM carry the new headline and table, no raw value anywhere; a numberless row keeps its text", () => {
  const feed = buildPublicNews({ ok: true, enabled: true, items: [], officialUpdates: [], resultBriefs: [snow, crm, tsm, announced] });
  for (const lang of ["ja", "en"]) {
    const rows = flashRows(feed, {}, lang).filter(row => row.kind === "earnings");
    const by = ticker => rows.find(row => row.tickers[0] === ticker);
    for (const ticker of ["SNOW", "CRM", "TSM"]) {
      const { flash } = by(ticker);
      assert.ok(flash, ticker);
      // what is shown (each line keeps the release's own figure only to compare it with the previous quarter)
      assert.doesNotMatch(JSON.stringify({ ...flash, table: flash.table.map(row => [row.label, row.value]) }), RAW, ticker);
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
  assert.deepEqual(tsmJa.figures, ["売上1.49兆台湾ドル", "EPS 29.43台湾ドル"]);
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
  assert.doesNotMatch(pro, /予想|前年同期|前回/);
  const page = readFileSync(new URL("../app/research/news/flash-page.tsx", import.meta.url), "utf8");
  assert.match(page, /row\.flash \? <EarningsFlash flash=\{row\.flash\} lang=\{lang\} open=\{full\} prior=\{priors\[row\.id\] \?\? null\} \/>/);
  assert.match(page, /const priors = usePriorQuarters\(shown, full\);/);
  const css = readFileSync(new URL("../app/research/news/earnings-flash.module.css", import.meta.url), "utf8");
  assert.match(css, /padding:7px 0/);
  assert.match(css, /@media \(max-width:400px\)\{\.label,\.value\{font-size:12\.5px\}\}/);
  assert.doesNotMatch(css, /letter-spacing|font-size:(?:[0-9]|1[01]|12(?:\.[0-4])?)px/, "never below 12.5px, never squeezed");
  assert.match(css, /\.trend\{position:absolute;/, "the dot takes no width of its own");
});

test("dots against the previous quarter (owner, Dec 9): from the stored previous release only; a smaller loss is up; none without it", () => {
  const prior = { facts: [
    { key: "revenue", ja: "売上高", en: "Revenue", value: "$1.6B" }, { key: "eps", ja: "EPS", en: "EPS", value: "$-0.88" },
    { key: "net-income", ja: "純損益", en: "Net income", value: "$-200.0M" }, { key: "gross-margin", ja: "粗利益率", en: "Gross margin", value: "65.9%" },
    { key: "guidance-revenue", ja: "次期", en: "Next", value: "$1.6B-$1.65B" }, { key: "adjusted-eps", ja: "調整後EPS", en: "Adj. EPS", value: "NT$0.50" }] };
  const trend = key => quarterTrend(snow.facts.find(fact => fact.key === key), prior);
  assert.equal(trend("revenue"), "up");
  assert.equal(trend("eps"), "up", "−$0.65 after −$0.88: a smaller loss");
  assert.equal(trend("net-income"), "down", "−2.29億 after −2.00億: a larger loss");
  assert.equal(trend("gross-margin"), null, "the same: no dot");
  assert.equal(trend("guidance-revenue"), "up", "against the previous release's outlook, by the middle");
  assert.equal(trend("adjusted-eps"), null, "another currency: not compared");
  assert.equal(quarterTrend(snow.facts[0], null), null, "no stored previous release: no dot");
  assert.equal(quarterTrend({ key: "operating-expenses", ja: "", en: "", value: "$2B" }, { facts: [{ key: "operating-expenses", ja: "", en: "", value: "$1B" }] }), null, "costs get no dot");
  const flash = flashRows({ resultBriefs: [snow] }, {}, "ja").find(row => row.kind === "earnings").flash;
  const html = renderToStaticMarkup(createElement(EarningsFlash, { flash, lang: "ja", open: true, prior }));
  assert.equal((html.match(/aria-label="前の四半期より増加"/g) ?? []).length, 3);
  assert.equal((html.match(/aria-label="前の四半期より減少"/g) ?? []).length, 1);
  assert.doesNotMatch(renderToStaticMarkup(createElement(EarningsFlash, { flash, lang: "ja", open: true })), /前の四半期/);
  assert.deepEqual(flash.basis, { ticker: "SNOW", period: "Q3 FY2027", publishedAt: "2026-12-02T21:08:00Z" });
});
