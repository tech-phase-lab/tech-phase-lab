// Member audit, Dec 8 (P01–P09, P18): the earnings deep dive's numbers and Japanese, and the earnings flash headline.
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { createRequire } from "node:module";
import test from "node:test";
import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import ts from "typescript";
import { diveMoney, diveScaled, fixedHalfUp } from "../lib/research/dive-money.ts";
import { validateCompanyDive, withOwnGuidanceNote, companyDiveForMember } from "../lib/research/company-dive.ts";
import { earningsHeadline, resultNewsUpdate } from "../lib/research/result-news.ts";
import { headingTerms, parseDeepAnalyses } from "../lib/research/deep-analysis.ts";

const require = createRequire(import.meta.url);
function load(path, stubs = {}) {
  const out = ts.transpileModule(readFileSync(new URL(path, import.meta.url), "utf8"), { compilerOptions: { module: ts.ModuleKind.CommonJS, jsx: ts.JsxEmit.ReactJSX, target: ts.ScriptTarget.ES2022 } }).outputText;
  const mod = { exports: {} };
  new Function("require", "module", "exports", out)(id => id.endsWith(".module.css") ? { default: new Proxy({}, { get: (_, key) => String(key) }) } : id in stubs ? stubs[id]
    : require(id === "@/lib/research/dive-money" ? "../lib/research/dive-money.ts" : id), mod, mod.exports);
  return mod.exports;
}
const EarningsDive = load("../app/research/companies/earnings-dive.tsx", {
  "next/link": { default: ({ children, ...props }) => createElement("a", props, children) },
  "../pro-experience/pro-tag": { default: () => createElement("span", null, "PRO") },
  "../../keep-tail": load("../app/keep-tail.tsx"),
}).default;
const text = html => html.replace(/<\/b><wbr\s*\/?><b>/g, "").replace(/<[^>]+>/g, " ").replace(/\s+/g, " ");
const file = ticker => JSON.parse(readFileSync(new URL(`../lib/research/dives/${ticker}.json`, import.meta.url), "utf8"));

test("P02: amounts round half up on their decimal digits everywhere, as the monitor's writers do", () => {
  // MRVL Q3 FY2027: $3.9B ± 5% = $3,705M–$4,095M. toFixed gave $4.09B on the chart while the card said $4.10B.
  assert.equal(diveScaled(3705, "USD", "en"), "3.71");
  assert.equal(diveScaled(4095, "USD", "en"), "4.10");
  assert.equal(diveMoney(4095, "USD", "en"), "$4.10B");
  assert.equal(diveScaled(1575, "USD", "en"), "1.58");   // LITE: 1.575 is not shown as 1.57 on one side and 1.58 on another
  assert.equal(diveScaled(4095, "USD", "ja"), "40.95");
  assert.equal(fixedHalfUp(-0.001, 2), "0.00");
  assert.equal(fixedHalfUp(-0.645, 2), "-0.65");
});

const numbers = { revenue: { current: 479, previous: 437, yearAgo: 223 }, adjustedEPS: 1.2, epsEstimate: null, grossMargin: { current: 68, previous: 67.4 },
  guidance: { low: 525, high: 535, grossMarginPercent: 68 }, segments: null };
const c = (ja, en) => ({ ja, en });
const card = headline => ({ headline, chips: [{ tone: "gold", text: c("チップ", "Chip") }], sections: [{ key: "happened", text: c("本文", "Body") }] });
const summary = { conclusion: [c("結論", "Takeaway")], cards: { growth: card(c("成長", "Growth")), change: card(c("変化", "Change")), caution: card(c("注意", "Caution")), next: card(c("次", "Next")) } };
const render = (lang, n) => text(renderToStaticMarkup(createElement(EarningsDive, { lang, name: "Credo", ticker: "CRDO", unlocked: true, history: [], failed: false, currency: "USD", periodQuarter: 1,
  live: { period: "Q1 FY2027", releasedOn: "2026-09-01", dive: { numbers: n, summary, summaryAt: null, failed: false } } })));

test("P04: an outlook midpoint shown the same as this quarter is 'in line', never above or below", () => {
  assert.match(render("ja", numbers), /見通しの中央値は、今回の実績とほぼ同じ水準です/);
  assert.doesNotMatch(render("ja", numbers), /今回の実績を(上回|下回)ります/);
  assert.match(render("en", numbers), /The midpoint is roughly in line with this quarter’s result\./);
  // a difference that shows stays above / below
  assert.match(render("ja", { ...numbers, guidance: { ...numbers.guidance, grossMarginPercent: 69 } }), /見通しは、今回の実績を上回ります/);
  assert.match(render("en", { ...numbers, guidance: { ...numbers.guidance, grossMarginPercent: 66 } }), /The outlook is below this quarter(?:'|&#x27;)s result/);
  // 68.004 and 68 both show as 68%: in line
  assert.match(render("ja", { ...numbers, guidance: { ...numbers.guidance, grossMarginPercent: 68.004 } }), /ほぼ同じ水準/);
});

test("P06: every guidance note in a dive file has a Japanese explanation; the page gets both, only for PRO", () => {
  const pro = { status: "signed-in", plan: "pro", accessExpiresAt: 200 };
  for (const ticker of ["TSM", "SKHY", "SNDK", "NBIS", "CRWV", "ANET", "CRDO", "ALAB", "LITE", "PLTR", "VRT", "GEV", "BE", "MSFT", "GOOGL", "MRVL"]) {
    const dive = validateCompanyDive(file(ticker), ticker);
    assert.ok(dive.labels.guidanceNote, ticker);
    assert.match(dive.labels.guidanceNoteJa ?? "", /[ぁ-んァ-ン一-龥]/, ticker);
    assert.doesNotMatch(dive.labels.guidanceNoteJa, /[)）][。、]/, ticker);
    assert.equal(companyDiveForMember(dive, pro, 100).labels.guidanceNoteJa, dive.labels.guidanceNoteJa);
    assert.equal(companyDiveForMember(dive, { status: "signed-out" }, 100).labels.guidanceNoteJa, null);
  }
  assert.equal(validateCompanyDive(file("TSM"), "TSM").labels.guidanceNoteJa, "会社の見通しは523〜543億ドル。ここでは会社想定の1ドル＝31.8台湾ドルで換算しています。");
});

test("P01: a newer quarter's draft that still carries the file's figure-bearing note does not show it", () => {
  const mrvl = validateCompanyDive(file("MRVL"), "MRVL");
  const draft = { ...mrvl, period: "Q3 FY2027", releasedOn: "2026-12-01", basis: { ...mrvl.basis, guidanceJa: null } };
  const shown = withOwnGuidanceNote(draft, mrvl);
  assert.equal(shown.labels.guidanceNote, null);
  assert.equal(shown.labels.margin.en, mrvl.labels.margin.en);
  // a note of its own, or a note without figures, stays
  const own = { ...draft, basis: { ...draft.basis, guidance: "Revenue of $3.900B ± 5%.", guidanceJa: "会社の見通しは39億ドル±5%。" } };
  assert.equal(withOwnGuidanceNote(own, mrvl), own);
  const lite = validateCompanyDive(file("LITE"), "LITE");
  assert.equal(withOwnGuidanceNote({ ...lite, period: "Q2 FY2027" }, lite).labels.guidanceNote, lite.labels.guidanceNote);
});

test("P05: NBIS's change-from-last-quarter chip runs from the previous quarter (Q2 2026 $236.2M), with its quote", () => {
  const nbis = file("NBIS");
  assert.deepEqual(nbis.summary.cards.change.chips[0].text, { ja: "調整後EBITDA 2.36億 → 4.66億ドル", en: "Adj. EBITDA $236.2M → $465.8M" });
  assert.ok(nbis.evidence.some(e => e.field === "summary.cards.change.chips[0]" && e.quote.includes("236.2")));
  assert.match(nbis.summary.cards.change.sections[0].text.ja, /前年同期/);   // the year-ago figure keeps its period in words
});

test("P08 and P09: BE's cash flow and VRT's outlook in plain Japanese; the English is unchanged", () => {
  const be = JSON.stringify(file("BE")), vrt = JSON.stringify(file("VRT"));
  assert.match(be, /利益は出ていますが、営業活動全体では現金の流出が流入を上回っています。/);
  assert.doesNotMatch(be, /現金はまだ入ってきていません/);
  assert.match(be, /The profit has not yet turned into cash\./);
  assert.match(vrt, /見通しどおりなら、前期比の伸びは鈍化します。/);
  assert.doesNotMatch(vrt, /小さくなる予定/);
  assert.match(vrt, /so sequential growth is set to slow\./);
});

const brief = (facts, extra = {}) => ({ id: "1", researchId: "ir-flash-1", kind: "earnings", ticker: "SNOW", period: "Q3 FY2027", url: "https://www.sec.gov/x", publisher: "SEC",
  publishedAt: "2026-12-02T21:05:00Z", observedAt: "2026-12-02T21:05:00Z", titleJa: "SNOW Q3 FY2027決算：売上高$1.735375B、EPS（希薄化後）$-0.65",
  titleEn: "SNOW Q3 FY2027 earnings: Revenue $1.735375B, Diluted EPS $-0.65", facts, ...extra });
const snow = [{ key: "revenue", ja: "売上高", en: "Revenue", value: "$1.735375B" }, { key: "eps", ja: "EPS（希薄化後）", en: "Diluted EPS", value: "$-0.65" }];

// earnings-flash-1208 replaces P18's one-line headline: the quarter, then two figures, with no ticker (tests/earnings-flash-1208.test.mjs).
test("P18 (as replaced by earnings-flash-1208): the headline is the quarter and two figures in the site's units, never the ticker", () => {
  const headline = earningsHeadline(brief(snow));
  assert.deepEqual({ ja: headline.ja, en: headline.en }, { ja: "Q3 FY2027決算：売上17.35億ドル・EPS −$0.65", en: "Q3 FY2027 earnings: Rev $1.7B · EPS -$0.65" });
  const update = resultNewsUpdate(brief(snow));
  assert.equal(update.title, "Q3 FY2027 earnings: Rev $1.7B · EPS -$0.65");
  assert.equal(update.translationJa, "Q3 FY2027決算：売上17.35億ドル・EPS −$0.65");
  assert.match(update.bodyEn, /Revenue: \$1\.735375B/);
  assert.match(update.bodyJa, /EPS（希薄化後）：\$-0\.65/);
  const small = earningsHeadline(brief([{ key: "revenue", ja: "売上高", en: "Revenue", value: "$50.1M" }, { key: "gross-margin", ja: "粗利益率", en: "Gross margin", value: "58.4%" }]));
  assert.deepEqual({ ja: small.ja, en: small.en }, { ja: "Q3 FY2027決算：売上5,010万ドル", en: "Q3 FY2027 earnings: Rev $50M" }, "no EPS: revenue alone (owner, Dec 9)");
  assert.equal(earningsHeadline(brief([])), null);                                   // an "announced" line keeps its own headline
  assert.equal(earningsHeadline(brief(snow, { researchId: "ir-monthly-1" })), null); // TSMC's monthly revenue card is not a quarter
});

test("P07: the literal headings of a stored analysis read in the site's earnings terms; bodies are untouched", () => {
  assert.equal(headingTerms({ ja: "利益率の橋渡し", en: "Margin bridge" }).ja, "GAAPと調整後の差");
  assert.equal(headingTerms({ ja: "営業キャッシュの記録", en: "Operating cash record" }).ja, "営業CFが過去最高");
  assert.equal(headingTerms({ ja: "Lumentumの全株式取引", en: "All-stock deal" }).ja, "Lumentumの全額株式交換による買収");
  const [item] = parseDeepAnalyses({ items: [{ id: "0123456789abcdef", kind: "earnings", subject: "MRVL", sourceUrl: "https://www.sec.gov/x", sourceTitle: "Marvell", publishedAt: "2026-12-01T22:00:00Z",
    headline: { ja: "見出し", en: "Headline" }, sections: [{ heading: { ja: "利益率の橋渡し", en: "Margin bridge" }, ja: "利益率の橋渡しを見ます。", en: "Body." }] }] });
  assert.equal(item.sections[0].heading.ja, "GAAPと調整後の差");
  assert.equal(item.sections[0].ja, "利益率の橋渡しを見ます。");
  assert.equal(item.sections[0].heading.en, "Margin bridge");
});
