// External audit packs of Dec 11–12 (FREE / PRO / RESOLUTE): the copy and display fixes verified in code and on techphase.app.
import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { ABOUT, asOfLine } from "../lib/research/whale-moves.ts";
import { ALTERNATIVE_LABELS } from "../lib/research/comparison-labels.ts";
import { GROUPS } from "../lib/research/theme-definitions.ts";
import { snsLinks } from "../lib/research/sns-links.ts";

const read = path => readFileSync(new URL(path, import.meta.url), "utf8");
const json = path => JSON.parse(read(path));

test("F07/P37: the Form 4 line says the deadline counts from the trade, in both languages", () => {
  const data = {}; // the insiders line does not read the snapshot
  assert.equal(asOfLine("insiders", data, true), "Form 4・取引から2営業日以内に提出");
  assert.equal(asOfLine("insiders", data, false), "Form 4 · filed within 2 business days of the trade");
});

test("P04: the insider note no longer says foreign companies are left out (TSM's officers file Form 4 and are listed)", () => {
  assert.ok(!ABOUT.insiders.ja.includes("外国企業は対象外"));
  assert.ok(!/Foreign companies are not covered/.test(ABOUT.insiders.en));
  assert.match(ABOUT.insiders.ja, /Form 4/);
});

test("F08: the insiders' すべて／買いだけ／売りだけ group is a filter, the other tabs keep 並び替え", () => {
  assert.match(read("../app/research/whales/screen.tsx"), /aria-label=\{tab === "insiders" \? \(ja \? "絞り込み" : "Filter"\) : ja \? "並び替え" : "Sort"\}/);
});

test("F05/P07: the stability label names operating profit, never a bare 'Profitable'", () => {
  assert.equal(ALTERNATIVE_LABELS.annualStability(4).en, "Operating profit 4/4 fiscal years");
  assert.equal(ALTERNATIVE_LABELS.annualStability(3, true).en, "Pre-tax profit 3/4 fiscal years");
  assert.match(read("../lib/research/twelve-data-factors.ts"), /"Pre-tax profit":"Operating profit"\)\} \$\{e\.margins/);
  assert.ok(!read("../lib/research/pro-experience-samples/compare.json").includes("Profitable 4/4"));
});

test("F06, P08, P09, P05, A3-2, A3-3, A3-4: comparison wording and slots", () => {
  const scorecard = read("../lib/research/comparison-scorecard.ts");
  assert.match(scorecard, /scores higher on \$\{phrase\(next,counter\)\}/);
  assert.ok(!scorecard.includes("is stronger in"));
  // A3-3: a negative FCF / operating margin is not what a company "is ahead in".
  assert.match(scorecard, /const business=\(r:typeof best\)=>r\.scores\.filter\(s=>FUNDAMENTAL_IDS\.includes\(s\.id\) && s\.value!==null && !negativeFigure\(r\.c,s\.id\)\);/);
  const screen = read("../app/research/compare/screen.tsx");
  assert.match(screen, /Annual revenue \$\{annualChangeEn\(c\.revenueGrowth\)\}/);
  assert.ok(!screen.includes("`Annual revenue changed"));
  // P05 / A3-1: the operating-loss warning names its fiscal year (the table beside it is quarterly).
  assert.match(screen, /までの年度は営業赤字です。/);
  assert.match(screen, /Operating loss for the fiscal year ended \$\{shownDay\(c\.operatingIncome\.end, "en"\)\}/);
  assert.match(screen, /revenue change \(YoY\)/);
  // A3-4: any two filled slots can be compared (slots 1 and 3 used to leave the button disabled).
  assert.match(screen, /disabled=\{busy \|\| selection\.filter\(Boolean\)\.length < 2\}/);
  assert.match(screen, /if \(\(!trial && tickers\.length < 2\)/);
  const visuals = read("../app/research/compare/comparison-visuals.tsx");
  assert.equal(visuals.split('ja ? "この条件では該当なし" : "None under these criteria"').length - 1, 2);
  const analysis = read("../lib/research/comparison-analysis.ts");
  assert.ok(!analysis.includes("There is no revenue a year earlier"));
  assert.match(analysis, /Year-over-year growth is unavailable\. Revenue \$\{growth>0\?"rose":"fell"\}/);
  assert.match(analysis, /前年同期の売上データがないため/);
});

test("annualChangeEn says rose / fell / was flat", async () => {
  const source = read("../app/research/compare/screen.tsx").match(/const annualChangeEn = (.+);/)[1];
  const annualChangeEn = new Function(`return ${source.replace(": number", "")}`)();
  assert.equal(annualChangeEn(65.5), "rose 65.5%");
  assert.equal(annualChangeEn(-0.5), "fell 0.5%");
  assert.equal(annualChangeEn(0.01), "was flat (0.0%)");
});

test("F04, F09: the tour's 22-stock card and its sample monitor are called samples in Japanese too", () => {
  const tour = json("../lib/research/pro-experience.json");
  assert.ok(JSON.stringify(tour).includes('"summaryEn":"Price moves & earnings"'));
  const activity = read("../app/research/companies/company-activity.tsx");
  assert.match(activity, /sample \? \(ja \? "サンプル表示" : "Sample updates"\)/);
  assert.match(activity, /sample \? \(ja \? 'サンプルニュース' : 'Demo news'\)/);
});

test("P30: an unknown origin with a link names the site, not 「発信元不明」", () => {
  const activity = read("../app/research/companies/company-activity.tsx");
  assert.match(activity, /if \(item\.origin === "unknown" && site\) return `\$\{ja \? "掲載サイト" : "Site"\} · \$\{site\}`;/);
  const host = new Function(`return ${activity.match(/export function linkHost\(url: string\): string \{\n  (try \{[^\n]+\})\n\}/)[1].replace(/^/, "(url) => { ").replace(/$/, " }")}`)();
  assert.equal(host("https://www.trefis.com/stock/amd"), "trefis.com");
  assert.equal(host("not a url"), "");
});

test("F01: the relationship-map note sits in the footer only when a stock is open", () => {
  assert.match(read("../app/research/stocks/stock-directory.tsx"), /\{profile && <p>\{t\(SOURCES_NOTE\.ja, SOURCES_NOTE\.en\)\}<\/p>\}<\/footer>/);
});

test("F12: the FREE card shows $0 in English, beside the USD prices", () => {
  assert.match(read("../app/research/plan-cards.tsx"), /\{t\("0円", "\$0"\)\}/);
});

test("F15, F16, P26, P35, P36: English copy", () => {
  const guide = read("../app/research/learn/guide.tsx");
  assert.match(guide, /"Open an account"/);
  assert.match(guide, /"Place an order"/);
  assert.match(read("../app/research/saved-empty.tsx"), /"Sample annotations"/);
  assert.match(read("../app/research/notebook/screen.tsx"), /"Price moves are available for the current week only\."/);
  assert.match(read("../app/research/qa/questions.tsx"), /Deleting a question won’t reset your daily limit\./);
  assert.match(read("../app/research/account/account-view.tsx"), /"Preview mode\. Amounts and dates are examples\. Actions here won’t affect subscriptions or access\."/);
});

test("F17: the error-report answer links to RIZEL's X for the page's language", () => {
  const faq = read("../app/research/faq/faq.tsx");
  assert.match(faq, /<a href=\{SNS_URLS\.ja\.x\}[^>]*>Xアカウント<\/a>/);
  assert.match(faq, /<a href=\{SNS_URLS\.en\.x\}[^>]*>X<\/a>/);
  assert.ok(faq.includes('"私のXアカウントから連絡してください。",'), "the answer the link replaces is still the one in the list");
  assert.equal(snsLinks("ja")[0].key, "x");
});

test("F23: the WTI card from the market board does not link to FRED's series", () => {
  assert.match(read("../app/research/market/screen.tsx"), /quote\?\.source === "board" \? <span className=\{styles\.macroName\}>/);
});

test("P31: the Japanese quiet-hours sheet always says the hours are Japan time", () => {
  assert.match(read("../app/research/notification-page-view.tsx"), /: `日本時間で設定します。\$\{quiet\.zone === "America\/New_York"/);
});

test("P13: 高配当 is 'High dividend' in English", () => {
  assert.ok(GROUPS.some(group => group.ja === "高配当" && group.en === "High dividend"));
});

test("P40: the next-quarter outlook label names revenue", () => {
  assert.match(read("../lib/research/result-news.ts"), /"guidance-revenue": "Next-qtr rev\. guide"/);
});
