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

test("badge rule, prices (PCE, CPI, PPI): lower a tailwind, higher a headwind, the same on screen neutral", () => {
  for (const key of ["pce", "cpi", "ppi"]) {
    assert.equal(caseOf(key, v(0.3), v(0.5)), "tailwind");
    assert.equal(caseOf(key, v(0.6), v(0.4)), "headwind");
    assert.equal(caseOf(key, v(0.3), v(0.3)), "neutral");
    assert.equal(caseOf(key, v(0.3, 2), v(0.3, 1)), "neutral", "0.30 against 0.3 is the same number on screen");
    assert.equal(caseOf(key, v(-0.1), v(0.1)), "tailwind");
  }
  const ja = impact("pce", v(0.3), v(0.5));
  assert.deepEqual([ja.label, ja.badge, ja.badgeText], ["ハイテク株にとって", "tailwind", "追い風"]);
  const en = impact("pce", v(0.3), v(0.5), [], "en");
  assert.deepEqual([en.label, en.badgeText], ["For tech stocks", "Tailwind"]);
});

test("badge rule, jobless claims: 250,000 or more, or 10% above the previous week, a headwind; else neutral; never a tailwind", () => {
  assert.equal(caseOf("claims", n(189_000), n(202_000)), "neutral");
  assert.equal(caseOf("claims", n(250_000), n(249_000)), "headwind", "250,000 itself");
  assert.equal(caseOf("claims", n(249_000), n(248_000)), "neutral");
  assert.equal(caseOf("claims", n(220_000), n(200_000)), "headwind", "exactly 10% more");
  assert.equal(caseOf("claims", n(219_000), n(200_000)), "neutral", "9.5% more");
  assert.equal(caseOf("claims", n(180_000), n(240_000)), "neutral", "a fall is neutral, not a tailwind");
  assert.equal(MEANING.claims.tailwind, undefined);
});

test("badge rule, jobs and ADP: a fall a headwind; more than last time a tailwind unless at least twice the previous gain", () => {
  for (const key of ["jobs", "adp"]) {
    assert.equal(caseOf(key, n(-32_000), n(50_000)), "headwind");
    assert.equal(caseOf(key, n(80_000), n(60_000)), "tailwind");
    assert.equal(caseOf(key, n(165_000), n(60_000)), "neutral-surge", "2.75 times the previous gain");
    assert.equal(caseOf(key, n(120_000), n(60_000)), "neutral-surge", "exactly twice");
    assert.equal(caseOf(key, n(119_000), n(60_000)), "tailwind");
    assert.equal(caseOf(key, n(86_000), n(86_000)), "neutral", "the same");
    assert.equal(caseOf(key, n(86_400), n(86_000)), "neutral", "the same at the shown precision (8.6万 / 86K)");
    assert.equal(caseOf(key, n(29_000), n(133_000)), "neutral", "a smaller gain");
    assert.equal(caseOf(key, n(0), n(10_000)), "neutral", "zero is not a fall");
    assert.equal(caseOf(key, n(40_000), n(-20_000)), "tailwind", "after a fall the 2× test does not apply");
  }
  const surge = impact("jobs", n(165_000), n(60_000));
  assert.deepEqual([surge.badge, surge.badgeText], ["neutral", "中立"], "the surge is shown as 中立");
});

test("badge rule, retail sales and GDP: below zero a headwind, above the previous a tailwind, else neutral", () => {
  for (const key of ["retail", "gdp"]) {
    assert.equal(caseOf(key, v(-0.3), v(0.5)), "headwind");
    assert.equal(caseOf(key, v(-0.3), v(-0.5)), "headwind", "below zero even when up");
    assert.equal(caseOf(key, v(0.8), v(0.5)), "tailwind");
    assert.equal(caseOf(key, v(0.2), v(0.8)), "neutral");
    assert.equal(caseOf(key, v(0.5), v(0.5)), "neutral");
    assert.equal(caseOf(key, v(0), v(-0.4)), "tailwind", "zero is not below zero");
  }
});

test("badge rule, ISM: 50 or above and up a tailwind, below 50 and down a headwind, else neutral", () => {
  assert.equal(caseOf("ism", v(55.5), v(54.5)), "tailwind");
  assert.equal(caseOf("ism", v(50.0), v(49.2)), "tailwind", "50 itself counts as 50 or above");
  assert.equal(caseOf("ism", v(48.1), v(49.0)), "headwind");
  assert.equal(caseOf("ism", v(49.5), v(48.0)), "neutral", "below 50 but up");
  assert.equal(caseOf("ism", v(52.0), v(53.0)), "neutral", "above 50 but down");
  assert.equal(caseOf("ism", v(52.0), v(52.0)), "neutral");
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

test("no box: an indicator outside the table (an event), a missing number or a missing previous figure", () => {
  assert.equal(impact("election", v(1), v(2)), null);
  assert.equal(impact("pce", null, v(0.5)), null);
  for (const key of ["pce", "cpi", "claims", "jobs", "adp", "retail", "gdp", "ism"]) assert.equal(impact(key, v(1), null), null, key);
});

test("the first half states this release's and the previous release's own numbers, as the opened view shows them", () => {
  assert.equal(impact("pce", v(0.3), v(0.5)).text, "物価の伸びが0.5%→0.3%に鈍化。利下げに一歩近づく結果。");
  assert.equal(impact("cpi", v(0.6), v(0.4)).text, "物価の伸びが0.4%→0.6%に加速。利下げの時期が遠のく内容。");
  assert.equal(impact("cpi", v(0.3), v(0.3)).text, "物価の伸びは0.3%で前回と同じ。利下げの見通しに変化なし。");
  assert.equal(impact("pce", v(-0.1), v(0.1)).text, "物価の伸びが0.1%→−0.1%に鈍化。利下げに一歩近づく結果。");
  assert.equal(impact("claims", n(189_000), n(202_000)).text, "申請は18.9万件と前週から1.3万件減少。景気には安心材料だが、利下げは遠のく展開。");
  assert.equal(impact("claims", n(203_000), n(202_000)).text, "申請は20.3万件と前週から1,000件増加。景気には安心材料だが、利下げは遠のく展開。");
  assert.equal(impact("claims", n(260_000), n(240_000)).text, "申請は26万件と前週から2万件増加。雇用の冷え込みで、消費の先行きに不安。");
  assert.equal(impact("gdp", v(4.3), v(2.2)).text, "GDPは2.2%→4.3%に加速。企業のIT投資が広がりやすい環境。");
  assert.equal(impact("gdp", v(-0.5), v(1.2)).text, "GDPは−0.5%とマイナス成長。企業のIT投資や消費に縮小の動き。");
  assert.equal(impact("jobs", n(80_000), n(60_000)).text, "雇用の伸びが6万人→8万人に加速。所得の増加でIT需要にも支え。");
  assert.equal(impact("jobs", n(-32_000), n(50_000)).text, "働く人の数が3.2万人減少。消費やIT投資に冷え込みの兆し。");
  assert.equal(impact("adp", n(86_000), n(86_000)).text, "民間雇用の伸びは8.6万人で前回と同じ。景気の見方を変えるほどではない伸び。");
  assert.equal(impact("retail", v(-0.3), v(0.5)).text, "売上が前月比0.3%減少。家計の財布のひもが締まった兆候。");
  assert.equal(impact("ism", v(48.1), v(49.0)).text, "景況指数は49.0→48.1に悪化。半導体など製造業の需要が細る局面。");
  // PPI, worded for producer prices (owner, Nov 29)
  assert.equal(impact("ppi", v(0.3), v(1.4)).text, "企業の仕入れ価格の伸びが1.4%→0.3%に鈍化。利下げに一歩近づく結果。");
  assert.equal(impact("ppi", v(1.3), v(0.5)).text, "企業の仕入れ価格の伸びが0.5%→1.3%に加速。利下げの時期が遠のく内容。");
  assert.equal(impact("ppi", v(0.3), v(0.3)).text, "企業の仕入れ価格の伸びは0.3%で前回と同じ。利下げの見通しに変化なし。");
  assert.equal(impact("ppi", v(0.3), v(1.4), [], "en").text, "Producer price growth slowed from 1.4% to 0.3%. A step closer to rate cuts.");
  // a PPI high that does not fit gives way to the streak
  assert.equal(impact("ppi", v(1.3), v(0.5), bars(1.1, 0.5, -0.1, 0.1, 0.5, 1.3)).text, "企業の仕入れ価格の伸びが0.5%→1.3%に加速、3カ月連続。利下げ観測が後退する流れ。");
  assert.equal(impact("pce", v(0.3), v(0.5), [], "en").text, "Price growth slowed from 0.5% to 0.3%. A step closer to rate cuts.");
  assert.equal(impact("claims", n(189_000), n(202_000), [], "en").text, "Claims at 189K, down 13K from the prior week. Reassuring for growth, but rate cuts move further off.");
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
  assert.equal(impact("claims", n(189_000), n(202_000), bars(195_000, 195_000, 191_000, 202_000, 202_000, 189_000)).text, "申請は18.9万件と前週から1.3万件減少、直近6週で最少。雇用の底堅さが際立つ水準。");
  assert.equal(impact("claims", n(189_000), n(202_000), bars(195_000, 195_000, 191_000, 202_000, 202_000, 189_000), "en").text, "Claims at 189K, down 13K from the prior week, fewest of the last 6 weeks. A level that shows sturdy hiring.");
  assert.equal(impact("retail", v(0.2), v(0.8), bars(1.0, 0.2, -0.4, 1.5, 0.8, 0.2)).text, "売上の伸びが0.8%→0.2%に鈍化、3カ月ぶりの低さ。個人消費の勢いが一服した水準。");
  assert.equal(impact("gdp", v(3.4), v(2.2), bars(4.0, 3.9, 0.2, 2.5, 2.2, 3.4), "en").text, "GDP growth sped up from 2.2% to 3.4%, highest in 4 quarters. An economy strong enough for wider IT investment.");
  // a claims high under a neutral badge does not read 「底堅さが際立つ」
  assert.equal(impact("claims", n(203_000), n(202_000), bars(200_000, 195_000, 195_000, 191_000, 202_000, 203_000)).text, "申請は20.3万件と前週から1,000件増加、直近6週で最多。なお低水準で底堅さは維持。");
});

test("fact 2, a streak: two or more moves the same way, shown when the high or low does not fit; fact 3, nothing", () => {
  // a streak of two always makes a three-period high or low too, listed first
  assert.deepEqual(historyFacts("ism", v(52.0), v(51.0), bars(50.0, 51.0, 52.0)), [{ kind: "high", n: 3, since: false }, { kind: "streak", n: 2, direction: "up" }]);
  assert.deepEqual(historyFacts("ism", v(52.0), v(51.0), bars(53.0, 50.0, 51.0, 52.0)).map(fact => fact.kind), ["high", "streak"]);
  assert.deepEqual(historyFacts("ism", v(52.0), v(51.0), bars(52.5, 51.0, 52.0)), [], "one move up, below the bar before: nothing");
  assert.deepEqual(historyFacts("pce", v(0.3), v(0.3), bars(0.5, 0.4, 0.3, 0.3)), [], "unchanged: neither a low nor a streak");
  // the high does not fit in 45 characters (47), the streak does
  const viaStreak = impact("adp", n(145_000), n(123_000), bars(50_000, 80_000, 100_000, 123_000, 145_000));
  assert.deepEqual(viaStreak.fact, { kind: "streak", n: 4, direction: "up" });
  assert.equal(viaStreak.text, "民間雇用の伸びが12.3万人→14.5万人に加速、4カ月連続。所得の伸びが続く流れ。");
  assert.equal(impact("adp", n(145_000), n(123_000), bars(50_000, 80_000, 100_000, 123_000, 145_000), "en").text,
    "Private job growth picked up from 123K to 145K, 4 months in a row. Income gains keep coming.");
  // the high fits for the jobs report (two characters shorter)
  assert.equal(impact("jobs", n(145_000), n(123_000), bars(50_000, 80_000, 100_000, 123_000, 145_000)).text, "雇用の伸びが12.3万人→14.5万人に加速、直近5カ月で最高。雇用の強さが際立つ局面。");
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
  assert.equal(impact("pce", v(0.3), v(0.5), []).fact, null);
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

test("every November 2026 indicator: its reason fits in 45 Japanese characters and reads as the owner asked", () => {
  const texts = NOVEMBER.map(item => techImpact(item, "ja")?.text ?? null);
  assert.deepEqual(texts, [
    "GDPは2.2%→4.3%に加速、直近6四半期で最高。IT投資の広がりを支える力強い景気。",
    "申請は18.9万件と前週から1.3万件減少、直近6週で最少。雇用の底堅さが際立つ水準。",
    "物価の伸びが0.5%→0.3%に鈍化。利下げに一歩近づく結果。",
    "申請は20.3万件と前週から1,000件増加、直近6週で最多。なお低水準で底堅さは維持。",
    "売上の伸びが0.8%→0.2%に鈍化、3カ月ぶりの低さ。個人消費の勢いが一服した水準。",
    "企業の仕入れ価格の伸びが1.4%→0.3%に鈍化。利下げに一歩近づく結果。",
    "物価の伸びが0.6%→0.4%に鈍化。利下げに一歩近づく結果。",
    "雇用の伸びが6万人→16.5万人に加速。景気は強い一方、利下げ期待には重し。",
    "民間雇用の伸びは8.6万人で前回と同じ。景気の見方を変えるほどではない伸び。",
    "景況指数は54.5→55.5に改善、3カ月ぶりの高さ。製造業の景況感が際立つ水準。",
  ]);
  for (const text of texts) assert.ok(text.length <= MAX_JA, `${text}: ${text.length}`);
  for (const item of NOVEMBER) {
    const ja = techImpact(item, "ja"), en = techImpact(item, "en");
    assert.equal(!!ja, !!en);
    if (ja) assert.deepEqual(ja.fact, en.fact, "the same fact in both languages");
  }
});

test("every phrase: closed by 「。」 / a period, without 「です」, never forecasting a price or recommending; a plain phrase in every cell", () => {
  const cells = { prices: ["tailwind", "headwind", "neutral"], claims: ["headwind", "neutral"], jobs: ["tailwind", "headwind", "neutral", "neutral-surge"],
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
  assert.equal(techImpact({ key: view.key, value: view.value, previous: view.previous.value, history: view.history }, "ja").text, "物価の伸びが0.5%→0.3%に鈍化。利下げに一歩近づく結果。");
  const item = readFileSync(new URL("../app/research/calendar/economic-release-item.tsx", import.meta.url), "utf8");
  assert.match(item, /const impact = view\.display \? techImpact\(\{ key: view\.key, value: view\.value, previous: view\.previous\?\.value \?\? null, history: view\.history \}, lang\) : null;/);
  const head = item.indexOf("calendarStyles.releaseHead"), box = item.indexOf("calendarStyles.techImpact"), barsAt = item.indexOf("calendarStyles.releaseBars}");
  assert.ok(head < box && box < barsAt, "between the number and the bars");
  const summary = item.slice(item.indexOf("<summary>"), item.indexOf("</summary>"));
  assert.doesNotMatch(summary, /impact/);
  const css = readFileSync(new URL("../app/research/calendar/event-calendar.module.css", import.meta.url), "utf8");
  const rules = css.split("\n").filter(line => line.includes(".techImpact")).join("\n");
  assert.match(rules, /border-radius/);
  assert.doesNotMatch(rules, /gold|#d4af37|#c9a227|#e0b84f|var\(--gold/i, "FREE screen: no gold");
});
