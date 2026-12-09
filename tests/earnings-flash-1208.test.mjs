// earnings-flash-1208 (owner, Dec 8): the earnings rows of ハイテク速報. Collapsed: 「SNOW 決算」, then 「Q3 FY2027決算」 and
// 「売上17.35億ドル・EPS −$0.65」 (no ticker in the headline). Opened: a table of every figure in the same units. Never a raw value.
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { createRequire } from "node:module";
import test from "node:test";
import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import ts from "typescript";
import { earningsFlashTable, earningsHeadline, headlineValue, yearChange } from "../lib/research/result-news.ts";
import { flashRows } from "../lib/research/flash-rows.ts";
import { buildPublicNews } from "../lib/research/public-news-response.ts";

const require = createRequire(import.meta.url);
function load(path) {
  const out = ts.transpileModule(readFileSync(new URL(path, import.meta.url), "utf8"), { compilerOptions: { module: ts.ModuleKind.CommonJS, jsx: ts.JsxEmit.ReactJSX, target: ts.ScriptTarget.ES2022 } }).outputText;
  const mod = { exports: {} };
  new Function("require", "module", "exports", out)(id => id.endsWith(".module.css") ? { default: new Proxy({}, { get: (_, key) => String(key) }) } : require(id.startsWith("@/") ? `../${id.slice(2)}.ts` : id), mod, mod.exports);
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
  // other currencies: their symbol, in 兆 / T from a trillion; 1,000億 and more without decimals (owner, Dec 9)
  assert.equal(headlineValue("NT$1494.243B", "ja"), "NT$1.49兆");
  assert.equal(headlineValue("NT$1494.243B", "en"), "NT$1.494T");
  assert.equal(headlineValue("NT$876.445B", "ja"), "NT$8,764億");
  assert.equal(headlineValue("$201.944B", "ja"), "2,019億ドル", "dollars stay in 億, no decimals from 1,000億");
  assert.equal(headlineValue("NT$29.43", "ja"), "NT$29.43");
  assert.equal(headlineValue("₩39.775593T", "ja"), "₩39.78兆");
  assert.equal(headlineValue("€12.95", "ja"), "€12.95");
  assert.equal(headlineValue("€14.2B-€15.2B", "ja"), "€142〜152億");
  assert.equal(headlineValue("$115.8B", "ja"), "1,158億ドル");
  assert.equal(headlineValue("€11.662B", "ja"), "€116.62億");
  assert.equal(headlineValue("₩83.334T", "ja"), "₩83.33兆");
  assert.equal(headlineValue("NT$876.445B", "en"), "NT$876.445B", "English unchanged");
});

test("§1: two headline lines, the quarter and the first two figures, with no ticker", () => {
  assert.deepEqual(earningsHeadline(snow).lines, {
    ja: { period: "Q3 FY2027決算", figures: ["売上17.35億ドル", "EPS −$0.65"] },
    en: { period: "Q3 FY2027 earnings", figures: ["Rev $1.7B", "EPS -$0.65"] } });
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
  assert.deepEqual(ja.map(row => [row.label, row.value]), [
    ["売上高", "17.35億ドル"], ["EPS（希薄化後）", "−$0.65"], ["調整後EPS", "$0.57"], ["純損益", "−2.29億ドル"],
    ["粗利益率", "65.9%"], ["次期売上見通し", "17.19〜17.24億ドル"]]);
  assert.deepEqual(Object.keys(ja[0]).sort(), ["change", "key", "label", "value"], "nothing under the value");
  assert.equal(earningsFlashTable([snow], "en").at(-1).label, "Next-qtr guide");
  assert.equal(earningsFlashTable([{ ...snow, facts: [{ key: "operating-income", ja: "営業損益", en: "Operating income / (loss)", value: "$-225.1M" }] }], "en")[0].label, "Operating income");
  // 調整後EPS（希薄化後） / Adjusted diluted EPS read 調整後EPS / Adj. EPS (owner, Dec 9)
  const adjusted = { ...snow, facts: [{ key: "adjusted-eps", ja: "調整後EPS（希薄化後）", en: "Adjusted diluted EPS", value: "$2.68" }] };
  assert.equal(earningsFlashTable([adjusted], "ja")[0].label, "調整後EPS");
  assert.equal(earningsFlashTable([adjusted], "en")[0].label, "Adj. EPS");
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
  assert.deepEqual(tsmJa.figures, ["売上NT$1.49兆", "EPS NT$29.43"]);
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
  assert.doesNotMatch(pro, /予想|前回/);
  const page = readFileSync(new URL("../app/research/news/flash-page.tsx", import.meta.url), "utf8");
  assert.match(page, /row\.flash \? <EarningsFlash flash=\{row\.flash\} lang=\{lang\} open=\{full\} \/>/);
  const css = readFileSync(new URL("../app/research/news/earnings-flash.module.css", import.meta.url), "utf8");
  assert.match(css, /padding:7px 0/);
  assert.match(css, /@media \(max-width:400px\)\{\.label,\.value\{font-size:12\.5px\}\}/);
  assert.doesNotMatch(css, /letter-spacing/, "never squeezed");
  assert.match(css, /\.label\{min-width:0;font-size:13px;/);
  assert.match(css, /\.up\{color:#5fe0aa\}/);
  assert.match(css, /\.down\{color:#ff7a7a\}/);
  assert.match(css, /\.change\{flex:none;white-space:nowrap;font-size:11px;font-weight:700;/);
  assert.doesNotMatch(css, /\.trend|#ff7b7b/, "no dots, no red value");
});

const fact = (key, value, yearAgo) => ({ key, ja: key, en: key, value, ...(yearAgo ? { comparisons: { yearAgo } } : {}) });
const change = (key, value, yearAgo, lang = "ja") => yearChange(fact(key, value, yearAgo), lang);
test("earnings-yoy-1209 §3: the change against a year earlier, every case of the table", () => {
  assert.deepEqual(change("revenue", "$1.735375B", "$1.350B"), { text: "+28.5%", tone: "up" }, "both above zero: the rate");
  assert.deepEqual(change("adjusted-eps", "$0.57", "$0.34"), { text: "+67.6%", tone: "up" });
  assert.deepEqual(change("revenue", "$9.68B", "$10.0B"), { text: "−3.2%", tone: "down" });
  assert.deepEqual(change("revenue", "$9.68B", "$10.0B", "en"), { text: "-3.2%", tone: "down" });
  assert.deepEqual(change("gross-margin", "65.9%", "66.5%"), { text: "−0.6pt", tone: "down" }, "a rate: points");
  assert.deepEqual(change("operating-margin", "31.2%", "30.0%", "en"), { text: "+1.2pt", tone: "up" });
  assert.deepEqual(change("eps", "$-0.65", "$-0.98"), { text: "改善", tone: "up" }, "a smaller loss");
  assert.deepEqual(change("net-income", "$-228.789M", "$-200.0M"), { text: "悪化", tone: "down" }, "a larger loss");
  assert.deepEqual(change("eps", "$-0.65", "$-0.98", "en"), { text: "Better", tone: "up" });
  assert.deepEqual(change("net-income", "$-228.789M", "$-200.0M", "en"), { text: "Worse", tone: "down" });
  assert.deepEqual(change("net-income", "$12.0M", "$-30.0M"), { text: "黒字化", tone: "up" });
  assert.deepEqual(change("net-income", "$-12.0M", "$30.0M"), { text: "赤字化", tone: "down" });
  assert.deepEqual(change("net-income", "$12.0M", "$-30.0M", "en"), { text: "Turned profit", tone: "up" });
  assert.deepEqual(change("net-income", "$-12.0M", "$30.0M", "en"), { text: "Turned loss", tone: "down" });
  assert.deepEqual(change("revenue", "$2.0B", "$2.0B"), { text: "0.0%", tone: "flat" }, "the same value");
  assert.equal(change("revenue", "$2.0B", null), null, "no year-ago value");
  assert.equal(change("guidance-revenue", "$1.719B-$1.724B", "$1.4B"), null, "the outlook row");
  assert.equal(change("operating-expenses", "$2.0B", "$1.0B"), null, "a cost");
  assert.equal(change("revenue", "NT$2.0B", "$1.0B"), null, "another currency: not compared");
});

test("earnings-yoy-1209 §1/§2/§4: no dots, white values, the change right of the name, the grey footnote only when a change is shown", () => {
  const withYear = { ...snow, facts: [fact("revenue", "$1.735375B", "$1.350B"), fact("eps", "$-0.65", "$-0.98"), fact("guidance-revenue", "$1.719B-$1.724B")] };
  const flash = flashRows({ resultBriefs: [withYear] }, {}, "ja").find(row => row.kind === "earnings").flash;
  assert.deepEqual(flash.table.map(row => row.change), [{ text: "+28.5%", tone: "up" }, { text: "改善", tone: "up" }, null]);
  const html = renderToStaticMarkup(createElement(EarningsFlash, { flash, lang: "ja", open: true }));
  assert.match(html, /<span class="name"><span class="label">売上高<\/span><span class="change up">\+28\.5%<\/span><\/span><span class="value">17\.35億ドル<\/span>/);
  assert.match(html, /<span class="change up">改善<\/span><\/span><span class="value">−\$0\.65<\/span>/, "a negative value is white");
  assert.match(html, /<p class="footnote">色つきの数字は前年同期と比べた変化<\/p>/);
  assert.doesNotMatch(html, /trend|前の四半期/);
  const en = renderToStaticMarkup(createElement(EarningsFlash, { flash: flashRows({ resultBriefs: [withYear] }, {}, "en").find(row => row.kind === "earnings").flash, lang: "en", open: true }));
  assert.match(en, /Colored figures: change vs\. a year ago/);
  // no year-ago value anywhere: no change and no footnote
  const none = flashRows({ resultBriefs: [crm] }, {}, "ja").find(row => row.kind === "earnings").flash;
  const plain = renderToStaticMarkup(createElement(EarningsFlash, { flash: none, lang: "ja", open: true }));
  assert.doesNotMatch(plain, /class="change|footnote|前年同期/);
});

test("Dec 9 fixes: standard names whatever the filing calls them, one period form, short English headline", async () => {
  const history = JSON.parse(readFileSync(new URL("../lib/research/earnings-results-history.json", import.meta.url), "utf8")).resultBriefs;
  const of = ticker => history.find(brief => brief.ticker === ticker);
  // SK hynix: 「当期利益（暫定・兆ウォン）」 is 純損益; the unit comes from the value
  assert.deepEqual(earningsHeadline(of("SKHY")).lines.ja.figures, ["売上₩104.62兆", "純損益₩39.78兆"]);
  assert.deepEqual(earningsFlashTable([of("SKHY")], "ja").map(row => row.label), ["売上高", "純損益", "営業損益"]);
  assert.deepEqual(earningsFlashTable([of("SKHY")], "en").map(row => row.label), ["Revenue", "Net income", "Operating income"]);
  // a full-year outlook is not called the next quarter's
  assert.equal(earningsFlashTable([of("CRWV")], "ja").at(-1).label, "通期売上見通し");
  assert.equal(earningsFlashTable([of("CRWV")], "en").at(-1).label, "FY revenue guide");
  assert.equal(earningsFlashTable([of("NBIS")], "en").find(row => row.key === "adjusted-net-income").label, "Adj. net income");
  // periods
  assert.equal(earningsHeadline(of("LRCX")).lines.ja.period, "Q1 FY2027決算", "Lam Research's 「Sep 2026 quarter」");
  assert.equal(earningsHeadline(of("ARM")).lines.ja.period, "Q2 FY2027決算", "Arm's 「Q2 FYE27」");
  assert.equal(earningsHeadline(of("TSM")).lines.ja.period, "Q3 2026決算");
  for (const brief of history) {
    const headline = earningsHeadline(brief);
    if (!headline) continue;
    assert.match(headline.lines.ja.period, /^Q[1-4] (?:FY)?20\d\d決算$/, `${brief.ticker}: ${headline.lines.ja.period}`);
    assert.doesNotMatch(headline.lines.ja.period, /quarter|Jan|Feb|Mar|Apr|May|Jun|Jul|Aug|Sep|Oct|Nov|Dec|FYE/i);
    assert.doesNotMatch(headline.lines.en.figures.join(" "), /\d\.\d{2,}B|Revenue|\/ \(loss\)/, `${brief.ticker}: ${headline.lines.en.figures}`);
  }
  // English headline: Rev, one decimal in B, T for trillions
  assert.deepEqual(earningsHeadline(of("AMZN")).lines.en.figures, ["Rev $201.9B", "EPS $1.89"]);
  assert.deepEqual(earningsHeadline(of("TSM")).lines.en.figures, ["Rev NT$1.49T", "EPS NT$29.43"]);
  assert.deepEqual(earningsHeadline(of("NBIS")).lines.en.figures, ["Rev $980.8M", "Net income -$37.5M"]);
});

test("choice A (pending, off): a second figure that is the net income reads 黒字 / 赤字 only when switched on", async () => {
  const { flashHeadlineOptions } = await import("../lib/research/result-news.ts");
  const history = JSON.parse(readFileSync(new URL("../lib/research/earnings-results-history.json", import.meta.url), "utf8")).resultBriefs;
  const of = ticker => history.find(brief => brief.ticker === ticker);
  assert.equal(flashHeadlineOptions.profitWords, false, "off until the owner decides");
  assert.deepEqual(earningsHeadline(of("NBIS")).lines.ja.figures, ["売上9.81億ドル", "純損益−3,750万ドル"]);
  flashHeadlineOptions.profitWords = true;
  try {
    assert.deepEqual(earningsHeadline(of("NBIS")).lines.ja.figures, ["売上9.81億ドル", "赤字3,750万ドル"]);
    assert.deepEqual(earningsHeadline(of("IONQ")).lines.ja.figures, ["売上1.74億ドル", "黒字5.64億ドル"]);
    assert.deepEqual(earningsHeadline(of("NBIS")).lines.en.figures, ["Rev $980.8M", "Loss $37.5M"]);
    assert.deepEqual(earningsHeadline(of("IONQ")).lines.en.figures, ["Rev $173.8M", "Profit $564M"]);
    assert.deepEqual(earningsHeadline(of("NVDA")).lines.ja.figures.length, 2);
    assert.match(earningsHeadline(of("NVDA")).lines.ja.figures[1], /^EPS /, "EPS second: unchanged");
  } finally { flashHeadlineOptions.profitWords = false; }
});
