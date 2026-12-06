import assert from "node:assert/strict";
import test from "node:test";
import { readFileSync } from "node:fs";
import { techImpact, techImpactCase, historyFacts, MEANING, RULE_OF, MAX_JA } from "../lib/research/economic-tech-impact.ts";
import { releaseView } from "../lib/research/economic-release-view.ts";

const v = (value, decimals = 1, extra = {}) => ({ value, decimals, ...extra });
const n = value => ({ value, decimals: 0 });
const caseOf = (key, now, before) => techImpactCase(key, now, before);
/** Bars oldest first, the last one this release. */
const bars = (...values) => values.map((value, i) => ({ value, current: i === values.length - 1 }));
const impact = (key, value, previous, history, lang = "ja") => techImpact({ key, value, previous, history }, lang);

/** Judged against a forecast. */
const against = (key, value, forecast, previous = null, history = [], lang = "ja") => techImpact({ key, value, previous, forecast, history }, lang);

test("badge rule (owner, Dec 4): weaker than the forecast a tailwind, stronger a headwind, the same on screen neutral", () => {
  for (const key of ["pce", "cpi", "ppi"]) {
    assert.equal(caseOf(key, v(0.3), v(0.5)), "tailwind", "lower prices");
    assert.equal(caseOf(key, v(0.6), v(0.4)), "headwind", "higher prices");
    assert.equal(caseOf(key, v(0.3), v(0.3)), "neutral");
    assert.equal(caseOf(key, v(0.3, 2), v(0.3, 1)), "neutral", "0.30 against 0.3 is the same number on screen");
  }
  for (const key of ["retail", "gdp"]) {
    assert.equal(caseOf(key, v(0.2), v(0.8)), "tailwind");
    assert.equal(caseOf(key, v(-0.3), v(-0.5)), "headwind", "below zero but above the forecast: no exception");
    assert.equal(caseOf(key, v(0.5), v(0.5)), "neutral");
  }
  assert.equal(caseOf("ism", v(48.1), v(49.0)), "tailwind", "below 50 and below the forecast: no exception");
  assert.equal(caseOf("ism", v(55.5), v(54.5)), "headwind");
  assert.equal(caseOf("ism", v(52.0), v(52.0)), "neutral");
  for (const key of ["jobs", "adp"]) {
    assert.equal(caseOf(key, n(-6_000), n(50_000)), "tailwind");
    assert.equal(caseOf(key, n(165_000), n(60_000)), "headwind", "no surge exception");
    assert.equal(caseOf(key, n(86_400), n(86_000)), "neutral", "the same at the shown precision (8.6万 / 86K)");
  }
  // jobless claims run the other way: MORE claims is the weak side, a tailwind; no 250,000 rule
  assert.equal(caseOf("claims", n(260_000), n(240_000)), "tailwind", "more claims than expected");
  assert.equal(caseOf("claims", n(180_000), n(200_000)), "headwind", "fewer claims than expected");
  assert.equal(caseOf("claims", n(300_000), n(310_000)), "headwind", "300,000 is not special");
  assert.equal(caseOf("claims", n(200_000), n(200_000)), "neutral");
  for (const rule of ["prices", "claims", "jobs", "retail", "gdp", "ism"]) assert.ok(MEANING[rule].tailwind && MEANING[rule].headwind && MEANING[rule].neutral, rule);
  assert.equal(MEANING.jobs["neutral-surge"], undefined);
  const ja = against("pce", v(0.3), v(0.5));
  assert.deepEqual([ja.label, ja.badge, ja.badgeText], ["ハイテク株にとって", "tailwind", "追い風"]);
  const en = against("pce", v(0.3), v(0.5), null, [], "en");
  assert.deepEqual([en.label, en.badgeText], ["For tech stocks", "Tailwind"]);
});

test("check 1, Dec 4 jobs report: −6,000 against a forecast of +50,000 is 追い風 with a rate-cut text", () => {
  const ja = against("jobs", n(-6_000), n(50_000), n(165_000));
  assert.deepEqual([ja.badge, ja.badgeText], ["tailwind", "追い風"]);
  assert.equal(ja.text, "予想5万人増を下回る6,000人減。利下げ期待が一段と高まる結果。");
  assert.ok(ja.text.length <= MAX_JA);
  assert.equal(against("jobs", n(-6_000), n(50_000), n(165_000), [], "en").text, "Payrolls −6,000, below the +50K forecast. Rate-cut hopes rise further.");
  // with the bars: the fact keeps its place
  const history = bars(63_000, 31_000, -10_000, 186_000, 60_000, 165_000, -6_000);
  const withFact = against("jobs", n(-6_000), n(50_000), n(165_000), history);
  assert.equal(withFact.text, "予想5万人増を下回る6,000人減、4カ月ぶりの低さ。利下げ期待が一段と高まる局面。");
  assert.ok(withFact.text.length <= MAX_JA, withFact.text);
  // the old, wrong result (逆風, judged against the previous release alone) cannot come back, whatever 前回 was
  for (const previous of [n(165_000), n(-100_000), null]) assert.equal(against("jobs", n(-6_000), n(50_000), previous).badge, "tailwind");
  // stronger than the forecast: 逆風; the same: 中立
  assert.equal(against("jobs", n(165_000), n(60_000)).badge, "headwind");
  assert.equal(against("jobs", n(165_000), n(60_000)).text, "予想6万人増を上回る16.5万人増。利下げ期待には重しとなる結果。");
  assert.equal(against("adp", n(86_400), n(86_000)).text, "予想どおりの8.6万人増。方向感は出にくい結果。");
});

test("check 2, no forecast: the average of the last 3 releases (4 weeks for claims); with neither, no box", () => {
  // jobs: the last three bars before this one average (186,000 + 60,000 + 165,000) / 3 = 137,000
  const ja = impact("jobs", n(-6_000), n(165_000), bars(63_000, 31_000, -10_000, 186_000, 60_000, 165_000, -6_000));
  assert.equal(ja.badge, "tailwind");
  assert.match(ja.text, /^直近3カ月の平均を下回る6,000人減、4カ月ぶりの低さ。/);
  assert.equal(impact("jobs", n(-6_000), n(165_000), bars(186_000, 60_000, 165_000, -6_000)).text, "直近3カ月の平均を下回る6,000人減、直近4カ月で最低。利下げ期待が一段と高まる局面。");
  assert.equal(impact("jobs", n(-6_000), n(165_000), bars(186_000, 60_000, 165_000, -6_000), "en").text, "Payrolls −6,000, below the 3-month average, lowest of the last 4 months. Rate-cut hopes are rising further.");
  // never against 前回 alone: 前回 0.1 is below 0.3, which alone would read 逆風, but the average of 0.9, 0.9 and 0.1 is higher
  const cpi = impact("cpi", v(0.3), v(0.1), bars(1.0, 0.9, 0.9, 0.1, 0.3));
  assert.equal(cpi.badge, "tailwind");
  assert.equal(cpi.text, "物価の伸びは0.3%と直近3カ月の平均を下回る。利下げに一歩近づく結果。");
  // claims: the last 4 weeks; more claims than their average is 追い風
  const claims = impact("claims", n(230_000), n(200_000), bars(200_000, 200_000, 200_000, 200_000, 200_000, 230_000));
  assert.equal(claims.badge, "tailwind");
  assert.equal(claims.text, "申請は23万件と直近4週の平均を上回る、直近6週で最多。利下げ期待が一段と高まる局面。");
  assert.equal(impact("claims", n(230_000), n(200_000), bars(200_000, 200_000, 200_000, 230_000)), null, "only 3 weeks before: no average");
  // neither a forecast nor an average: no box
  assert.equal(impact("jobs", n(-6_000), n(165_000)), null);
  assert.equal(impact("jobs", n(-6_000), n(165_000), bars(60_000, 165_000, -6_000)), null, "only two releases before this one");
  assert.equal(impact("jobs", n(-6_000), n(165_000), [{ value: 1 }, { value: null }, { value: 3 }, { value: 4 }, { value: -6_000, current: true }]), null, "a gap");
});

test("check 3, jobless claims above the forecast: 追い風; below it 逆風; no 250,000 rule", () => {
  const more = against("claims", n(260_000), n(240_000), n(250_000));
  assert.deepEqual([more.badge, more.badgeText], ["tailwind", "追い風"]);
  assert.equal(more.text, "申請は26万件と予想24万件を上回る。利下げ期待が一段と高まる結果。");
  assert.equal(against("claims", n(189_000), n(202_000)).badge, "headwind", "fewer than forecast");
  assert.equal(against("claims", n(189_000), n(202_000), n(190_000), [], "en").text, "Claims were 189K, below the 202K forecast. The result weighs on rate-cut hopes.");
});

test("check 4, CPI above the forecast: 逆風", () => {
  const hot = against("cpi", v(0.6), v(0.4));
  assert.deepEqual([hot.badge, hot.badgeText], ["headwind", "逆風"]);
  assert.equal(hot.text, "物価の伸びは0.6%と予想0.4%を上回る。利下げの時期が遠のく内容。");
  assert.equal(against("cpi", v(0.3), v(0.3)).text, "物価の伸びは0.3%で予想どおり。利下げの見通しに変化なし。");
});

test("badge rule, FOMC: a cut a tailwind, a hike a headwind, a hold neutral", () => {
  assert.equal(caseOf("fomc", v(3.75, 2, { low: 3.5, action: "cut" }), null), "tailwind", "the decision needs no previous meeting");
  assert.equal(caseOf("fomc", v(4.0, 2, { low: 3.75, action: "hike" }), v(3.75, 2)), "headwind");
  assert.equal(caseOf("fomc", v(3.75, 2, { low: 3.5, action: "hold" }), v(3.75, 2)), "neutral");
  assert.equal(caseOf("fomc", v(3.75, 2), v(4.0, 2)), "tailwind", "no decision named: the upper bound against the previous meeting's");
  assert.equal(caseOf("fomc", v(4.0, 2), v(3.75, 2)), "headwind");
  assert.equal(caseOf("fomc", v(3.75, 2), v(3.75, 2)), "neutral");
  assert.equal(caseOf("fomc", v(3.75, 2), null), null);
  assert.equal(impact("fomc", v(3.75, 2, { low: 3.5, action: "hold" }), v(3.75, 2)).text, "政策金利は3.50〜3.75%で据え置き。投資の資金コストは前回のまま。");
  assert.equal(impact("fomc", v(3.75, 2, { low: 3.5, action: "cut" }), v(4.0, 2), [], "en").text, "Policy rate cut to 3.50–3.75%. Lighter borrowing costs for data-center investment.");
  assert.equal(impact("fomc", v(4.0, 2, { low: 3.75, action: "hike" }), v(3.75, 2)).text, "政策金利を3.75〜4.00%に引き上げ。データセンター投資の借入コストが重くなる決定。");
});

test("no box: an indicator outside the table (an event), a missing number, or nothing to compare with", () => {
  assert.equal(against("election", v(1), v(2)), null);
  assert.equal(against("pce", null, v(0.5)), null);
  for (const key of ["pce", "cpi", "claims", "jobs", "adp", "retail", "gdp", "ism"]) assert.equal(impact(key, v(1), v(1)), null, key);
});

test("the first half states the difference from the forecast, in each indicator's own words", () => {
  assert.equal(against("ppi", v(1.3), v(0.5)).text, "仕入れ価格の伸びは1.3%と予想0.5%を上回る。利下げの時期が遠のく内容。");
  assert.equal(against("gdp", v(-0.5), v(1.2)).text, "GDPは−0.5%と予想1.2%を下回る。利下げ期待が一段と高まる結果。");
  assert.equal(against("retail", v(0.2), v(0.8)).text, "売上の伸びは0.2%と予想0.8%を下回る。利下げ期待が一段と高まる結果。");
  assert.equal(against("ism", v(55.5), v(54.5)).text, "景況指数は55.5と予想54.5を上回る。利下げ期待には重しとなる結果。");
  assert.equal(against("ism", v(54.5), v(54.5)).text, "景況指数は54.5で予想どおり。方向感は出にくい結果。");
  // ISM services (owner, Dec 6) reads like ISM manufacturing
  assert.equal(RULE_OF.ismsvc, "ism");
  assert.equal(against("ismsvc", v(55.8), v(54.6)).text, "景況指数は55.8と予想54.6を上回る。利下げ期待には重しとなる結果。");
  assert.equal(against("adp", n(-12_000), n(30_000)).text, "予想3万人増を下回る1.2万人減。利下げ期待が一段と高まる結果。");
  assert.equal(against("cpi", v(0.6), v(0.4), null, [], "en").text, "Price growth 0.6%, above the 0.4% forecast. Rate cuts slip further away.");
});

test("fact 1, an n-period low or high: 「Nカ月ぶりの低さ」 from three periods, 「直近N…で最低」 when every bar shown is beyond", () => {
  const f = (key, now, before, history) => historyFacts(key, now, before, history)[0] ?? null;
  // lowest since three months ago (two earlier bars above, the third at or below)
  assert.deepEqual(f("retail", v(0.2), v(0.8), bars(1.0, 0.2, -0.4, 1.5, 0.8, 0.2)), { kind: "low", n: 3, since: true });
  // only two periods: no fact
  assert.equal(f("pce", v(0.3), v(0.5), bars(0.4, -0.1, 0.1, 0.3, 0.5, 0.3)), null, "0.3 three months ago equals it: 「2カ月ぶり」 is too short");
  // every bar shown is above: the window
  assert.deepEqual(f("claims", n(189_000), n(202_000), bars(195_000, 195_000, 191_000, 202_000, 202_000, 189_000)), { kind: "low", n: 6, since: false });
  assert.deepEqual(f("gdp", v(4.3), v(2.2), bars(4.0, 3.9, 0.2, 2.5, 2.2, 4.3)), { kind: "high", n: 6, since: false });
  assert.deepEqual(f("ism", v(55.5), v(54.5), bars(54.0, 53.3, 55.6, 54.6, 54.5, 55.5)), { kind: "high", n: 3, since: true });
  // a tie is not beyond: 0.5 two months ago stops the run
  assert.equal(f("cpi", v(0.6), v(0.4), bars(0.5, 0.6, 0.4, 0.6)), null);
  assert.equal(impact("claims", n(189_000), n(202_000), bars(195_000, 195_000, 191_000, 202_000, 202_000, 189_000)).text, "申請は18.9万件と直近4週の平均を下回る、直近6週で最少。利下げ期待には重しとなる局面。");
  assert.equal(impact("claims", n(189_000), n(202_000), bars(195_000, 195_000, 191_000, 202_000, 202_000, 189_000), "en").text, "Claims were 189K, below the 4-week average, fewest of the last 6 weeks. Conditions weigh on rate-cut hopes.");
  assert.equal(impact("retail", v(0.2), v(0.8), bars(1.0, 0.2, -0.4, 1.5, 0.8, 0.2)).text, "売上の伸びは0.2%と直近3カ月の平均を下回る、2カ月連続。利下げ期待が高まる流れ。");
  assert.equal(impact("gdp", v(3.4), v(2.2), bars(4.0, 3.9, 0.2, 2.5, 2.2, 3.4), "en").text, "GDP growth was 3.4%, above the 3-month average. The result weighs on rate-cut hopes.");
  // more claims than the 4-week average: 追い風, and the high reads as a standout
  assert.equal(impact("claims", n(203_000), n(202_000), bars(200_000, 195_000, 195_000, 191_000, 202_000, 203_000)).text, "申請は20.3万件と直近4週の平均を上回る、直近6週で最多。利下げ期待が一段と高まる局面。");
});

test("fact 2, a streak: two or more moves the same way, shown when the high or low does not fit; fact 3, nothing", () => {
  // a streak of two always makes a three-period high or low too, listed first
  assert.deepEqual(historyFacts("ism", v(52.0), v(51.0), bars(50.0, 51.0, 52.0)), [{ kind: "high", n: 3, since: false }, { kind: "streak", n: 2, direction: "up" }]);
  assert.deepEqual(historyFacts("ism", v(52.0), v(51.0), bars(53.0, 50.0, 51.0, 52.0)).map(fact => fact.kind), ["high", "streak"]);
  assert.deepEqual(historyFacts("ism", v(52.0), v(51.0), bars(52.5, 51.0, 52.0)), [], "one move up, below the bar before: nothing");
  assert.deepEqual(historyFacts("pce", v(0.3), v(0.3), bars(0.5, 0.4, 0.3, 0.3)), [], "unchanged: neither a low nor a streak");
  // the high fits now that the first half is shorter, so it takes the place of the streak
  const viaStreak = impact("adp", n(145_000), n(123_000), bars(50_000, 80_000, 100_000, 123_000, 145_000));
  assert.deepEqual(viaStreak.fact, { kind: "high", n: 5, since: false });
  assert.equal(viaStreak.text, "直近3カ月の平均を上回る14.5万人増、直近5カ月で最高。利下げ期待には重しとなる局面。");
  assert.equal(impact("adp", n(145_000), n(123_000), bars(50_000, 80_000, 100_000, 123_000, 145_000), "en").text,
    "Private payrolls +145K, above the 3-month average, highest of the last 5 months. Conditions weigh on rate-cut hopes.");
  assert.equal(impact("jobs", n(145_000), n(123_000), bars(50_000, 80_000, 100_000, 123_000, 145_000)).text, "直近3カ月の平均を上回る14.5万人増、直近5カ月で最高。利下げ期待には重しとなる局面。");
  // neither fits: no fact, the plain phrase
  const none = impact("claims", n(260_000), n(240_000), bars(200_000, 210_000, 220_000, 230_000, 240_000, 260_000));
  assert.ok(none.text.length <= MAX_JA, none.text);
});

test("an uncertain fact is dropped: a gap, too short a history, a bar that is not 前回, no bars, FOMC", () => {
  // a gap stops the run: three bars after it still make 「直近3カ月で最低」
  assert.deepEqual(historyFacts("pce", v(0.3), v(0.4), [{ value: 0.1 }, { value: null }, { value: 0.5 }, { value: 0.4 }, { value: 0.3, current: true }]), [{ kind: "low", n: 3, since: false }, { kind: "streak", n: 2, direction: "down" }]);
  assert.deepEqual(historyFacts("pce", v(0.3), v(0.5), [{ value: 0.1 }, { value: null }, { value: 0.5 }, { value: 0.3, current: true }]), [], "two bars after the gap");
  assert.deepEqual(historyFacts("pce", v(0.3), v(0.5), [{ value: 0.9 }, { value: 0.8 }, { value: null }, { value: 0.3, current: true }]), [], "the bar before is empty");
  assert.deepEqual(historyFacts("pce", v(0.3), v(0.5), bars(0.9, 0.8, 0.6, 0.3)), [], "the bar before shows 0.6, not 前回 0.5");
  assert.deepEqual(historyFacts("pce", v(0.3), v(0.5), [{ value: 0.9 }, { value: 0.8 }, { value: 0.5 }, { value: 0.3 }]), [], "the last bar is not this release");
  assert.deepEqual(historyFacts("pce", v(0.3), v(0.5), []), [], "no chart (fewer than four values)");
  assert.deepEqual(historyFacts("fomc", v(3.75, 2), v(4.0, 2), bars(4.5, 4.25, 4.0, 3.75)), [], "meetings, not periods");
  assert.equal(impact("pce", v(0.3), v(0.5), [], "ja"), null, "no forecast and no bars: no box");
  assert.equal(against("pce", v(0.3), v(0.5), v(0.5), []).fact, null);
});

/** Every November 2026 release the calendar shows, with its bars as production served them on Nov 29 (EN bars of the opened rows). */
const NOVEMBER = [
  { key: "gdp", value: v(4.3), previous: v(2.2), history: bars(4.0, 3.9, 0.2, 2.5, 2.2, 4.3) },
  { key: "claims", value: n(189_000), previous: n(202_000), history: bars(195_000, 195_000, 191_000, 202_000, 202_000, 189_000) },
  { key: "pce", value: v(0.3), previous: v(0.5), history: bars(0.4, -0.1, 0.1, 0.3, 0.5, 0.3) },
  { key: "claims", value: n(203_000), previous: n(202_000), history: bars(200_000, 195_000, 195_000, 191_000, 202_000, 203_000) },
  { key: "retail", value: v(0.2), previous: v(0.8), history: bars(1.0, 0.2, -0.4, 1.5, 0.8, 0.2) },
  { key: "ppi", value: v(0.3), previous: v(1.4), history: bars(0.5, -0.1, 0.1, 0.4, 1.4, 0.3) },
  { key: "cpi", value: v(0.4), previous: v(0.6), history: bars(0.5, -0.4, 0.1, 0.4, 0.6, 0.4) },
  { key: "jobs", value: n(165_000), previous: n(60_000), history: bars(63_000, 31_000, -10_000, 186_000, 60_000, 165_000) },
  { key: "adp", value: n(86_000), previous: n(86_000), history: bars(122_000, 95_000, 44_000, 36_000, 86_000, 86_000) },
  { key: "ism", value: v(55.5), previous: v(54.5), history: bars(54.0, 53.3, 55.6, 54.6, 54.5, 55.5) },
];

test("every November 2026 indicator, re-judged without forecasts (against the 3-month / 4-week average): fits in 45 Japanese characters", () => {
  const texts = NOVEMBER.map(item => techImpact(item, "ja")?.text ?? null);
  assert.deepEqual(texts, [
    "GDPは4.3%と直近3カ月の平均を上回る。利下げ期待には重しとなる結果。",
    "申請は18.9万件と直近4週の平均を下回る、直近6週で最少。利下げ期待には重しとなる局面。",
    "物価の伸びは0.3%で直近3カ月の平均並み。利下げの見通しに変化なし。",
    "申請は20.3万件と直近4週の平均を上回る、直近6週で最多。利下げ期待が一段と高まる局面。",
    "売上の伸びは0.2%と直近3カ月の平均を下回る、2カ月連続。利下げ期待が高まる流れ。",
    "仕入れ価格の伸びは0.3%と直近3カ月の平均を下回る。利下げに一歩近づく結果。",
    "物価の伸びは0.4%で直近3カ月の平均並み。利下げの見通しに変化なし。",
    "直近3カ月の平均を上回る16.5万人増。利下げ期待には重しとなる結果。",
    "直近3カ月の平均を上回る8.6万人増。利下げ期待には重しとなる結果。",
    "景況指数は55.5と直近3カ月の平均を上回る。利下げ期待には重しとなる結果。",
  ]);
  for (const text of texts) assert.ok(text.length <= MAX_JA, `${text}: ${text.length}`);
  for (const item of NOVEMBER) {
    const ja = techImpact(item, "ja"), en = techImpact(item, "en");
    assert.equal(!!ja, !!en);
    if (ja) assert.deepEqual(ja.fact, en.fact, "the same fact in both languages");
  }
});

test("every phrase: closed by 「。」 / a period, without 「です」, never forecasting a price or recommending; a plain phrase in every cell", () => {
  const cells = { prices: ["tailwind", "headwind", "neutral"], claims: ["tailwind", "headwind", "neutral"], jobs: ["tailwind", "headwind", "neutral"],
    retail: ["tailwind", "headwind", "neutral"], gdp: ["tailwind", "headwind", "neutral"], ism: ["tailwind", "headwind", "neutral"], fomc: ["tailwind", "headwind", "neutral"] };
  assert.deepEqual(new Set(Object.values(RULE_OF)), new Set(Object.keys(cells)));
  for (const [rule, cases] of Object.entries(cells)) {
    assert.deepEqual(Object.keys(MEANING[rule]).toSorted(), cases.toSorted(), rule);
    for (const found of cases) {
      assert.ok(MEANING[rule][found].plain, `${rule} ${found}`);
      for (const [variant, { ja, en }] of Object.entries(MEANING[rule][found])) {
        const where = `${rule} ${found} ${variant}`;
        assert.match(ja, /。$/, where);
        assert.doesNotMatch(ja, /です/, where);
        assert.match(en, /\.$/, where);
        assert.doesNotMatch(ja, /株価|買い|売り|上がる|下がる|上昇する|下落する|狙い目|チャンス/, where);
        assert.doesNotMatch(en, /\b(buy|sell|rally|drop|soar|plunge|stock price|shares will)\b/i, where);
        assert.ok(ja.length <= 24, `${where}: ${ja.length}`);
      }
    }
  }
});

const pce = (id, releasedAt, mom) => ({ id, releasedAt, title: { ja: "米国PCE物価指数（10月）", en: "U.S. PCE price index (October 2026)" },
  result: { ja: `前月比+${mom}%`, en: `+${mom}% from the previous month` }, detail: { ja: "", en: "" }, sourceName: "BEA", sourceUrl: "https://www.bea.gov/" });

test("the opened row: the box sits right under the number, built from the view's own number, 前回 and bars; the collapsed row has no badge", () => {
  const row = pce("pce-2026-10", "2026-11-25T13:30:00Z", "0.3");
  const view = releaseView(row, [row], [], [], Date.parse("2026-11-28T00:00:00Z"), "ja");
  assert.equal(view.previous.display, "+0.5%", "the release's own stated September");
  assert.equal(techImpact({ key: view.key, value: view.value, previous: view.previous.value, forecast: view.forecast?.value ?? null, history: view.history }, "ja"), null, "no forecast and fewer than four bars: no box");
  const item = readFileSync(new URL("../app/research/calendar/economic-release-item.tsx", import.meta.url), "utf8");
  assert.match(item, /const impact = view\.display \? techImpact\(\{ key: view\.key, value: view\.value, previous: view\.previous\?\.value \?\? null, forecast: view\.forecast\?\.value \?\? null, history: view\.history \}, lang\) : null;/);
  const head = item.indexOf("calendarStyles.releaseHead"), box = item.indexOf("calendarStyles.techImpact"), barsAt = item.indexOf("calendarStyles.releaseBars}");
  assert.ok(head < box && box < barsAt, "between the number and the bars");
  const summary = item.slice(item.indexOf("<summary>"), item.indexOf("</summary>"));
  assert.doesNotMatch(summary, /impact/);
  const css = readFileSync(new URL("../app/research/calendar/event-calendar.module.css", import.meta.url), "utf8");
  const rules = css.split("\n").filter(line => line.includes(".techImpact")).join("\n");
  assert.match(rules, /border-radius/);
  assert.doesNotMatch(rules, /gold|#d4af37|#c9a227|#e0b84f|var\(--gold/i, "FREE screen: no gold");
});
