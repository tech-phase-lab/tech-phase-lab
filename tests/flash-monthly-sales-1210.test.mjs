// Owner, Dec 10 (iPhone, ハイテク速報 with 「決算」 chosen): a TSMC monthly revenue report was tagged 「決算」 and read
// 「TSMC 月次売上（2026年11月）｜TSMC 2026年11月の月次売上：NT$561.907B」 over spaced raw lines — 「月次売上を決算と勘違いしてる？載せるにしても
// この載せ方じゃダメでしょ」. A monthly sales report has its own tag 「月次売上」, stays out of the 「決算」 filter, and is laid out like the AVGO card.
import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { readFileSync } from "node:fs";
import { createRequire } from "node:module";
import test from "node:test";
import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import ts from "typescript";
import { flashRows } from "../lib/research/flash-rows.ts";
import { monthlySalesFlash } from "../lib/research/monthly-sales.ts";
import { parseResultBriefs } from "../lib/research/market-results.ts";
import { buildNotebook } from "../lib/research/stock-notebook.ts";
import { buildPublicNews } from "../lib/research/public-news-response.ts";

const root = new URL("..", import.meta.url).pathname;
const require = createRequire(import.meta.url);
function load(path) {
  const out = ts.transpileModule(readFileSync(new URL(path, import.meta.url), "utf8"), { compilerOptions: { module: ts.ModuleKind.CommonJS, jsx: ts.JsxEmit.ReactJSX, target: ts.ScriptTarget.ES2022 } }).outputText;
  const mod = { exports: {} };
  new Function("require", "module", "exports", out)(id => id.endsWith(".module.css") ? { default: new Proxy({}, { get: (_, key) => String(key) }) } : require(id.startsWith("@/") ? `../${id.slice(2)}.ts` : id), mod, mod.exports);
  return mod.exports;
}
const EarningsFlash = load("../app/research/news/earnings-flash.tsx").default;

const meta = at => ({ publishedAt: at, observedAt: at, publicAt: at, processingMs: 0, sourceToDetectionMs: null, detectionToPublicMs: null });
// The stored card of the owner's screen (Dec 10, 20:27 JST), as monthly_revenue.build writes it (the year-ago figures are this test's own).
const november = { id: "4242", researchId: "ir-monthly-4242", kind: "earnings", ticker: "TSM", period: "2026-11", publisher: "TSMC IR (monthly revenue)",
  url: "https://pr.tsmc.com/english/news/9999", ...meta("2026-12-10T11:27:00+00:00"), method: "monthly-revenue-v1",
  titleJa: "TSM 2026年11月の月次売上：NT$561.907B", titleEn: "TSM November 2026 revenue: NT$561.907B",
  facts: [
    { key: "revenue", ja: "売上高（11月）", en: "Revenue (November)", value: "NT$561.907B", comparisons: { yearAgo: "NT$343.614B", growth: "+63.5%" } },
    { key: "revenue-mom", ja: "前月比", en: "From last month", value: "-4.3%" },
    { key: "revenue-ytd", ja: "年初来（1〜11月）", en: "Year to date (Jan–Nov)", value: "NT$5047.524B", comparisons: { yearAgo: "NT$3473.384B", growth: "+45.3%" } },
  ] };
const avgo = { id: "7001", researchId: "ir-flash-7001", kind: "earnings", ticker: "AVGO", period: "Q4 FY2026", publisher: "Broadcom IR (SEC 8-K)",
  url: "https://www.sec.gov/Archives/edgar/data/1730168/000173016826000101/avgo-q4fy26.htm", ...meta("2026-12-10T21:15:00+00:00"),
  titleJa: "AVGO Q4 FY2026決算：売上高$35.442B、EPS（希薄化後）$3.22", titleEn: "AVGO Q4 FY2026 earnings: Revenue $35.442B, Diluted EPS $3.22",
  facts: [{ key: "revenue", ja: "売上高", en: "Revenue", value: "$35.442B", comparisons: { yearAgo: "$18.015B" } }, { key: "eps", ja: "EPS（希薄化後）", en: "Diluted EPS", value: "$3.22", comparisons: { yearAgo: "$1.80" } }] };
const feed = briefs => ({ officialUpdates: [], items: [], analystUpdates: [], resultBriefs: parseResultBriefs(briefs) });

test("a monthly sales report is its own kind 「月次売上」, never 決算; the AVGO results row is unchanged", () => {
  const rows = flashRows(feed([november, avgo]), {}, "ja");
  const tsm = rows.find(row => row.tickers[0] === "TSM"), broadcom = rows.find(row => row.tickers[0] === "AVGO");
  assert.equal(tsm.kind, "monthly");
  assert.equal(broadcom.kind, "earnings");
  assert.equal(tsm.title, "11月の月次売上：売上 NT$5,619億・前月比 −4.3%");
  assert.doesNotMatch(tsm.title, /｜|TSMC|TSM |決算/, "no 「TSMC 月次売上…｜TSMC …」 title");
  assert.deepEqual(tsm.flash.table.map(row => [row.label, row.value, row.change?.text ?? null, row.valueTone ?? null]), [
    ["売上高（11月）", "NT$5,619億", null, null],
    ["前月比", "−4.3%", null, "down"],
    ["前年同月比", "+63.5%", null, "up"],
    ["年初来（1〜11月）", "NT$5.05兆", "+45.3%", null],
  ]);
  assert.equal(tsm.flash.footnote, "色つきの数字は増減（年初来の横は前年1〜11月と比べた変化）");
  // AVGO keeps the earnings layout and its default footnote
  assert.deepEqual([broadcom.flash.period, broadcom.flash.figures], ["Q4 FY2026決算", ["売上354.42億ドル", "EPS $3.22"]]);
  assert.equal(broadcom.flash.footnote, undefined);
  assert.equal(broadcom.flash.table[0].valueTone, undefined);
});

test("the 「決算」 filter shows earnings only; 「すべて」 shows the monthly report and no earnings card (flash-page.tsx; owner, Dec 10)", () => {
  const source = readFileSync(new URL("../app/research/news/flash-page.tsx", import.meta.url), "utf8");
  assert.match(source, /key === "earnings" \? row\.kind === "earnings" : row\.kind !== "earnings"/, "決算: earnings only; すべて: no earnings (owner, Dec 10)");
  assert.match(source, /row\.kind !== "news" \|\| row\.tickers\.some/, "every non-news row (monthly too) is listed under すべて");
  assert.match(source, /monthly: ja \? "月次売上" : "Monthly sales"/);
  const rows = flashRows(feed([november, avgo]), {}, "ja");
  const filtered = view => rows.filter(row => view === "earnings" ? row.kind === "earnings" : row.kind !== "earnings").map(row => row.tickers[0]);
  assert.deepEqual(filtered("earnings"), ["AVGO"]);
  assert.deepEqual(filtered("all"), ["TSM"], "「決算は決算」: AVGO is not under すべて, the monthly card is");
});

test("English: the same card, Monthly sales", () => {
  const tsm = flashRows(feed([november]), {}, "en")[0];
  assert.equal(tsm.kind, "monthly");
  assert.equal(tsm.title, "November monthly sales: Rev NT$561.907B · -4.3% MoM");
  assert.deepEqual(tsm.flash.table.map(row => [row.label, row.value, row.change?.text ?? null]), [
    ["Revenue (Nov)", "NT$561.907B", null], ["vs. last month", "-4.3%", null], ["vs. a year ago", "+63.5%", null], ["Year to date (Jan–Nov)", "NT$5.048T", "+45.3%"],
  ]);
  assert.equal(tsm.flash.footnote, "Colored figures: changes (beside year to date: vs. Jan–Nov a year earlier)");
});

test("the opened card: one line per figure, coloured changes and its own footnote, no raw values and no blank lines", () => {
  const tsm = flashRows(feed([november]), {}, "ja")[0];
  const html = renderToStaticMarkup(createElement(EarningsFlash, { flash: tsm.flash, lang: "ja", open: true }));
  assert.match(html, /11月の月次売上/);
  assert.match(html, /<span class="value down">−4\.3%<\/span>/);
  assert.match(html, /<span class="value up">\+63\.5%<\/span>/);
  assert.match(html, /<span class="change up">\+45\.3%<\/span>/);
  // the white value colour must not win over the tone on a value (same specificity, declared later)
  const css = readFileSync(new URL("../app/research/news/earnings-flash.module.css", import.meta.url), "utf8");
  assert.match(css, /\.value\.up\{color:#5fe0aa\}/);
  assert.match(css, /\.value\.down\{color:#ff7a7a\}/);
  assert.match(html, /色つきの数字は増減（年初来の横は前年1〜11月と比べた変化）/);
  assert.doesNotMatch(html, /NT\$561\.907B|NT\$5047\.524B|class="prose"/);
  // the AVGO card renders as before
  const broadcom = flashRows(feed([avgo]), {}, "ja")[0];
  const card = renderToStaticMarkup(createElement(EarningsFlash, { flash: broadcom.flash, lang: "ja", open: true }));
  assert.match(card, /色つきの数字は前年同期と比べた変化/);
  assert.match(card, /<span class="value">354\.42億ドル<\/span>/);
});

test("the stored payload from the monitor's own parser (October fixture) re-renders as the monthly card", () => {
  const payload = JSON.parse(execFileSync("python3", ["-c", `
import json, sys
sys.path.insert(0, ${JSON.stringify(root + "scripts/research")})
import monthly_revenue as m
p = m.parse(open(${JSON.stringify(root + "tests/fixtures/tsmc-revenue-2026-10.txt")}).read())
_k, payload = m.build('TSM', 'https://www.sec.gov/Archives/edgar/data/1046179/000104617926000796/tsm-revenue20261110.htm', p, '2026-11-10T08:31:00+00:00')
payload.update(publicAt=payload['publishedAt'], processingMs=0, sourceToDetectionMs=None, detectionToPublicMs=None)
print(json.dumps(payload))`]).toString());
  const [brief] = parseResultBriefs([payload]);
  const flash = monthlySalesFlash(brief, "ja");
  assert.equal(flash.period, "10月の月次売上");
  assert.deepEqual(flash.figures, ["売上 NT$5,869億", "前月比 +14.7%"]);
  assert.deepEqual(flash.table.map(row => [row.label, row.value, row.change?.text ?? null, row.valueTone ?? null]), [
    ["売上高（10月）", "NT$5,869億", null, null], ["前月比", "+14.7%", null, "up"], ["前年同月比", "+59.7%", null, "up"], ["年初来（1〜10月）", "NT$4.49兆", "+43.3%", null],
  ]);
  assert.equal(flashRows(feed([payload]), {}, "ja")[0].kind, "monthly");
});

test("the weekly notebook does not count a monthly report as the week's results", () => {
  const now = Date.parse("2026-12-11T00:00:00Z");
  const notebook = buildNotebook({ tickers: ["TSM"], now, clock: now, lang: "ja", rows: flashRows(feed([november]), {}, "ja"), targets: [], events: [] });
  assert.equal(notebook.earnings.length, 0);
});

test("through the public feed (resultNewsUpdate copies the card into officialUpdates): one 月次売上 row, no second ニュース row", () => {
  const rows = flashRows(buildPublicNews({ ok: true, enabled: true, items: [], resultBriefs: [november, avgo], officialUpdates: [] }), {}, "ja");
  assert.deepEqual(rows.filter(row => row.tickers.includes("TSM")).map(row => [row.kind, row.id]), [["monthly", "earnings:flash-4242"]]);
  assert.ok(rows.some(row => row.kind === "earnings" && row.tickers[0] === "AVGO"));
});

test("a new earnings result puts a dot on the 「決算」 tab until that tab is viewed (owner, Dec 10), with the NEW dot's read state", () => {
  const source = readFileSync(new URL("../app/research/news/flash-page.tsx", import.meta.url), "utf8");
  // the rows the 決算 tab would list (FREE: its own five, 30 minutes behind), marked new exactly as their NEW dot is
  assert.match(source, /const earningsRows = full \? picked\("earnings"\) : freeFlashRows\(picked\("earnings"\), checkedAt \|\| Date\.now\(\)\);/);
  assert.match(source, /const newEarnings = earningsRows\.filter\(marked\)\.map\(row => row\.id\);/);
  assert.match(source, /const earningsDot = view !== "earnings" && newEarnings\.some\(id => !earningsViewed\.has\(id\)\);/);
  // viewing 決算 records those rows as seen, so the dot does not come back for them
  assert.match(source, /const viewedKey = view === "earnings" \? newEarnings\.join\(" "\) : "";/);
  assert.match(source, /setEarningsViewed\(previous => /);
  assert.match(source, /key === "earnings" && earningsDot && <><i className=\{tabStyles\.tabDot\} aria-hidden="true" \/>/);
  const css = readFileSync(new URL("../app/research/news/news-feed.module.css", import.meta.url), "utf8");
  assert.match(css, /\.tabDot\{[^}]*background:#5dffb4/);
});

test("「決算の結果」 (calendar) never lists a monthly sales report, nor the earnings history (owner pack fix-1213 §6); 速報 still does", async () => {
  const { earningsResults } = await import("../lib/research/earnings-results.ts");
  const { mergeHistory, withResultHistory } = await import("../lib/research/earnings-results-history.ts");
  const briefs = parseResultBriefs([november, avgo]);
  // the owner's screen (Dec 12): 「12/10 20:27 TSMC 月次売上（2026年11月）」 above 「AVGO 決算速報（Q4 FY2026）」
  const rows = earningsResults([], briefs);
  assert.deepEqual(rows.map(row => row.ticker), ["AVGO"]);
  assert.ok(rows.every(row => !/月次売上|monthly/i.test(`${row.title.ja} ${row.title.en}`)));
  // the stored earnings history the calendar reads leaves it out; the 速報 page's own read keeps it for its 「月次売上」 row
  const range = { from: "2026-12-01", to: "2026-12-31" };
  assert.deepEqual(mergeHistory(range, briefs).map(brief => brief.ticker), ["AVGO"]);
  assert.deepEqual(mergeHistory(range, briefs, { monthlySales: true }).map(brief => brief.ticker).sort(), ["AVGO", "TSM"]);
  // 速報: a stored monthly report beyond the live seven days is still its own 「月次売上」 row
  const flash = flashRows({ officialUpdates: [], items: [], analystUpdates: [], resultBriefs: parseResultBriefs([avgo]), resultHistory: withResultHistory([], parseResultBriefs([november])) }, {}, "ja");
  assert.deepEqual(flash.map(row => [row.tickers[0], row.kind]).sort(), [["AVGO", "earnings"], ["TSM", "monthly"]]);
});
