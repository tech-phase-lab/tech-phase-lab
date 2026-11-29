/**
 * 「ハイテク株にとって」 (owner, Nov 28–29, econ-tech-impact-1128): one badge and one reason under an opened release's number.
 * Everything is decided by fixed rules, never by AI, so the same numbers always give the same words:
 * - the badge, by a rule table per indicator comparing this release with the previous one;
 * - the reason's first half, by the release's own numbers (「物価の伸びが0.5%→0.3%に鈍化。」) plus at most one fact read from the
 *   bars the opened view already shows, in a fixed priority: an n-period high or low, else a streak, else nothing;
 * - the reason's second half, by one of a few fixed phrases per indicator and badge, picked by which fact was found.
 * The sentences never forecast a price or recommend buying or selling: they only say what the number means. A fact that the bars do
 * not clearly support (a gap, too short a run, a bar that disagrees with 前回) is left out rather than guessed.
 * An indicator outside the table (an election or any other event) gets no box, and neither does a release without a previous figure.
 */
import { countText, type Value } from "./economic-release-view.ts";

type Lang = "ja" | "en";
type Copy = { ja: string; en: string };
export type ImpactBadge = "tailwind" | "neutral" | "headwind";
/** `case` names the cell: the badge, or for jobs the two kinds of 中立 (a surge of at least twice the previous gain, or anything else). */
export type ImpactCase = ImpactBadge | "neutral-surge";
export type TechImpact = { badge: ImpactBadge; case: ImpactCase; label: string; badgeText: string; text: string; fact: Fact | null };

export const IMPACT_LABEL: Copy = { ja: "ハイテク株にとって", en: "For tech stocks" };
export const BADGE_TEXT: Record<ImpactBadge, Copy> = {
  tailwind: { ja: "追い風", en: "Tailwind" },
  neutral: { ja: "中立", en: "Neutral" },
  headwind: { ja: "逆風", en: "Headwind" },
};
/** The longest reason in Japanese (owner, Nov 29: about 45 characters, two lines at 360px). */
export const MAX_JA = 45;

/** The rule table's rows. PCE, CPI and PPI share the price row (owner, Nov 29: PPI added); ADP and the jobs report share the jobs row. */
type Rule = "prices" | "claims" | "jobs" | "retail" | "gdp" | "ism" | "fomc";
export const RULE_OF: Record<string, Rule> = { pce: "prices", cpi: "prices", ppi: "prices", claims: "claims", jobs: "jobs", adp: "jobs", retail: "retail", gdp: "gdp", ism: "ism", fomc: "fomc" };

/** Which second half: after a streak up or down, after an n-period high or low, or plain. A variant is written only where it fits the
 * cell (a 6-week high of claims is not 「底堅さが際立つ」); any other fact keeps the plain phrase. */
export type Variant = "plain" | "streak-up" | "streak-down" | "high" | "low";
/** The second halves (owner's wording for plain, Nov 29), per indicator and badge. Claims never take 追い風. */
export const MEANING: Record<Rule, Partial<Record<ImpactCase, Partial<Record<Variant, Copy>> & { plain: Copy }>>> = {
  prices: {
    tailwind: { plain: { ja: "利下げに一歩近づく結果。", en: "A step closer to rate cuts." },
      "streak-down": { ja: "利下げへの地ならしが進む流れ。", en: "Groundwork for rate cuts keeps building." },
      low: { ja: "利下げ論を後押しする水準。", en: "A level that strengthens the case for cuts." } },
    headwind: { plain: { ja: "利下げの時期が遠のく内容。", en: "Rate cuts slip further away." },
      "streak-up": { ja: "利下げ観測が後退する流れ。", en: "Rate-cut hopes keep fading." },
      high: { ja: "利下げのハードルが高まる水準。", en: "A level that raises the bar for cuts." } },
    neutral: { plain: { ja: "利下げの見通しに変化なし。", en: "No change to the rate-cut outlook." } },
  },
  claims: {
    headwind: { plain: { ja: "雇用の冷え込みで、消費の先行きに不安。", en: "Cooling hiring clouds the spending outlook." },
      "streak-up": { ja: "雇用の冷え込みが続く兆し。", en: "Signs of a lasting chill in hiring." },
      high: { ja: "雇用の冷え込みが目立つ水準。", en: "A level that marks cooling hiring." } },
    neutral: { plain: { ja: "景気には安心材料だが、利下げは遠のく展開。", en: "Reassuring for growth, but rate cuts move further off." },
      "streak-down": { ja: "雇用の底堅さが続く流れ。", en: "Hiring stays sturdy." },
      "streak-up": { ja: "増加は小幅で、雇用の底堅さは維持。", en: "A small rise; hiring still sturdy." },
      high: { ja: "なお低水準で底堅さは維持。", en: "Still low; hiring holds up." },
      low: { ja: "雇用の底堅さが際立つ水準。", en: "A level that shows sturdy hiring." } },
  },
  jobs: {
    tailwind: { plain: { ja: "所得の増加でIT需要にも支え。", en: "Rising incomes lend support to IT demand." },
      "streak-up": { ja: "所得の伸びが続く流れ。", en: "Income gains keep coming." },
      high: { ja: "雇用の強さが際立つ局面。", en: "Hiring at a standout strong stretch." } },
    headwind: { plain: { ja: "消費やIT投資に冷え込みの兆し。", en: "Signs of a chill in spending and IT investment." },
      "streak-down": { ja: "消費やIT投資の冷え込みが続く兆し。", en: "A chill in spending and IT investment that persists." },
      low: { ja: "雇用の弱さが際立つ局面。", en: "Hiring at a standout weak stretch." } },
    "neutral-surge": { plain: { ja: "景気は強い一方、利下げ期待には重し。", en: "A strong economy, but a weight on rate-cut hopes." },
      high: { ja: "景気の強さが際立ち、利下げ期待には重し。", en: "Standout strength, and a weight on rate-cut hopes." } },
    neutral: { plain: { ja: "景気の見方を変えるほどではない伸び。", en: "Not enough to change the economic view." },
      "streak-down": { ja: "雇用の勢いがじわり落ち着く流れ。", en: "Hiring momentum gradually easing." },
      low: { ja: "雇用の勢いが細った水準。", en: "Hiring momentum at a soft level." } },
  },
  retail: {
    tailwind: { plain: { ja: "スマホやPCを含む個人消費の強さ。", en: "Strong consumer spending, phones and PCs included." },
      "streak-up": { ja: "個人消費の勢いが続く流れ。", en: "Consumer spending keeps its momentum." },
      high: { ja: "個人消費の勢いが際立つ水準。", en: "Consumer spending at a standout pace." } },
    headwind: { plain: { ja: "家計の財布のひもが締まった兆候。", en: "A sign households are tightening their belts." },
      "streak-down": { ja: "家計の節約が続く兆候。", en: "Households keep tightening their belts." },
      low: { ja: "家計の財布のひもが特に固い局面。", en: "Households at their tightest in a while." } },
    neutral: { plain: { ja: "個人消費は落ち着いた伸び。", en: "Consumer spending growing at a steady pace." },
      "streak-down": { ja: "個人消費の勢いが一服する流れ。", en: "Consumer spending taking a breather." },
      low: { ja: "個人消費の勢いが一服した水準。", en: "Consumer spending at a softer level." } },
  },
  gdp: {
    tailwind: { plain: { ja: "企業のIT投資が広がりやすい環境。", en: "Conditions that favor wider IT investment." },
      "streak-up": { ja: "加速が続き、IT投資を後押しする環境。", en: "Continued acceleration that encourages IT investment." },
      high: { ja: "IT投資の広がりを支える力強い景気。", en: "An economy strong enough for wider IT investment." } },
    headwind: { plain: { ja: "企業のIT投資や消費に縮小の動き。", en: "IT investment and spending pulling back." },
      "streak-down": { ja: "縮小が続き、IT投資にも慎重さが広がる局面。", en: "A lasting contraction that makes IT investment cautious." } },
    neutral: { plain: { ja: "景気は巡航速度での推移。", en: "The economy at cruising speed." },
      "streak-down": { ja: "景気の勢いがゆるやかに落ち着く流れ。", en: "Growth gradually easing." },
      low: { ja: "景気の勢いが細った水準。", en: "Growth at a soft level." } },
  },
  ism: {
    tailwind: { plain: { ja: "半導体など製造業に需要拡大の勢い。", en: "Demand gaining momentum at chipmakers and other factories." },
      "streak-up": { ja: "半導体など製造業の需要拡大が続く流れ。", en: "Demand keeps growing at chipmakers and other factories." },
      high: { ja: "製造業の景況感が際立つ水準。", en: "Factory sentiment at a standout level." } },
    headwind: { plain: { ja: "半導体など製造業の需要が細る局面。", en: "Demand thinning at chipmakers and other factories." },
      "streak-down": { ja: "製造業の需要減速が続く流れ。", en: "Factory demand keeps slowing." },
      low: { ja: "製造業の弱さが際立つ水準。", en: "Factory weakness at a standout level." } },
    neutral: { plain: { ja: "製造業の先行きは見極め待ち。", en: "The factory outlook still to be seen." } },
  },
  fomc: {
    tailwind: { plain: { ja: "データセンター投資の借入コストが軽くなる一手。", en: "Lighter borrowing costs for data-center investment." } },
    headwind: { plain: { ja: "データセンター投資の借入コストが重くなる決定。", en: "Heavier borrowing costs for data-center investment." } },
    neutral: { plain: { ja: "投資の資金コストは前回のまま。", en: "Funding costs unchanged from last time." } },
  },
};

/** A value as the screen shows it: a percentage, index or rate at its own decimals; a count of jobs or claims at 1,000 from 10,000 up
 * (18.9万 / 189K), exact below. "Same as last time" means the same on screen. */
function shown(rule: Rule, v: Value) {
  if (rule === "claims" || rule === "jobs") return Math.abs(v.value) >= 10_000 ? Math.round(v.value / 1_000) * 1_000 : Math.round(v.value);
  return Number(v.value.toFixed(v.decimals));
}
/** −1, 0 or 1: this release against the previous one at the shown precision (the larger of the two decimals). */
function versus(rule: Rule, now: Value, before: Value) {
  const d = Math.max(now.decimals, before.decimals);
  const a = shown(rule, { ...now, decimals: d }), b = shown(rule, { ...before, decimals: d });
  return a > b ? 1 : a < b ? -1 : 0;
}

/** The rule table (owner, Nov 28). Null when the indicator is not in the table, or this or the previous figure is missing. */
export function techImpactCase(key: string, value: Value | null, previous: Value | null): ImpactCase | null {
  const rule = RULE_OF[key];
  if (!rule || !value) return null;
  // FOMC: the decision itself (cut / hike / hold); only when the text names none, the upper bound against the previous meeting's.
  if (rule === "fomc") {
    if (value.action) return value.action === "cut" ? "tailwind" : value.action === "hike" ? "headwind" : "neutral";
    if (!previous) return null;
    const vs = versus(rule, value, previous);
    return vs < 0 ? "tailwind" : vs > 0 ? "headwind" : "neutral";
  }
  if (!previous) return null;
  const vs = versus(rule, value, previous);
  const now = shown(rule, value), before = shown(rule, previous);
  switch (rule) {
    case "prices": return vs < 0 ? "tailwind" : vs > 0 ? "headwind" : "neutral";
    // 25万件以上, or 10% or more above the previous week
    case "claims": return now >= 250_000 || now * 10 >= before * 11 ? "headwind" : "neutral";
    case "jobs":
      if (now < 0) return "headwind";
      // a gain of at least twice the previous gain is too hot to be a tailwind; the 2× test needs a previous gain above zero
      if (vs > 0) return before > 0 && now >= before * 2 ? "neutral-surge" : "tailwind";
      return "neutral";
    case "retail":
    case "gdp": return now < 0 ? "headwind" : vs > 0 ? "tailwind" : "neutral";
    case "ism": return now >= 50 && vs > 0 ? "tailwind" : now < 50 && vs < 0 ? "headwind" : "neutral";
  }
}

/**
 * The one extra fact (owner, Nov 29), from the opened view's bars (oldest first, this release last), in a fixed priority:
 * 1. an n-period high or low: this value beyond every earlier bar back to one at least as far the other way, `since` that many periods
 *    ago (「4カ月ぶりの低さ」, n ≥ 3), or beyond all the bars back to the first or to a gap (「直近6カ月で最低」, n ≥ 3 bars);
 * 2. a streak of moves the same way ending with this one (「2カ月連続」, n ≥ 2);
 * 3. nothing.
 * A streak of two or more always makes an n-period high or low as well, so the streak is shown only when the high or low does not fit
 * in MAX_JA characters (`historyFacts` lists both, in priority order).
 * Nothing when the bars do not end with this release, when the bar before it is not 前回, or for FOMC (meetings, not periods).
 */
export type Fact = { kind: "high" | "low"; n: number; since: boolean } | { kind: "streak"; n: number; direction: "up" | "down" };
export type Bar = { value: number | null; current?: boolean };
export function historyFacts(key: string, value: Value, previous: Value, bars: Bar[]): Fact[] {
  const rule = RULE_OF[key];
  if (!rule || rule === "fomc" || bars.length < 2) return [];
  const last = bars.at(-1)!, before = bars.at(-2)!;
  const decimals = Math.max(value.decimals, previous.decimals);
  const at = (n: number) => shown(rule, { value: n, decimals });
  if (!last.current || last.value === null || before.value === null) return [];
  if (at(last.value) !== at(value.value) || at(before.value) !== at(previous.value)) return [];
  const now = at(value.value);
  const facts: Fact[] = [];
  // the earlier bars back to the first gap, nearest first
  const earlier: number[] = [];
  for (let i = bars.length - 2; i >= 0 && bars[i].value !== null; i--) earlier.push(at(bars[i].value!));
  for (const kind of ["low", "high"] as const) {
    const beyond = (other: number) => kind === "low" ? other > now : other < now;
    let k = 0;
    while (k < earlier.length && beyond(earlier[k])) k++;
    if (k + 1 >= 3) facts.push({ kind, n: k + 1, since: k < earlier.length });
  }
  const direction = Math.sign(now - earlier[0]);
  let streak = 1;
  while (direction !== 0 && streak < earlier.length && Math.sign(earlier[streak - 1] - earlier[streak]) === direction) streak++;
  if (direction !== 0 && streak >= 2) facts.push({ kind: "streak", n: streak, direction: direction > 0 ? "up" : "down" });
  return facts;
}
export const historyFact = (key: string, value: Value, previous: Value, bars: Bar[]) => historyFacts(key, value, previous, bars)[0] ?? null;

const UNIT: Record<"month" | "week" | "quarter", { ja: string; en: [string, string] }> = {
  month: { ja: "カ月", en: ["month", "months"] }, week: { ja: "週", en: ["week", "weeks"] }, quarter: { ja: "四半期", en: ["quarter", "quarters"] },
};
const frequencyOf = (rule: Rule) => rule === "claims" ? "week" as const : rule === "gdp" ? "quarter" as const : "month" as const;

function factText(rule: Rule, fact: Fact, lang: Lang) {
  const unit = UNIT[frequencyOf(rule)];
  const plural = (n: number) => `${n} ${unit.en[n === 1 ? 0 : 1]}`;
  if (fact.kind === "streak") return lang === "ja" ? `${fact.n}${unit.ja}連続` : `${plural(fact.n)} in a row`;
  const counted = rule === "claims";
  if (lang === "ja") {
    const word = fact.kind === "low" ? (counted ? "少なさ" : "低さ") : (counted ? "多さ" : "高さ");
    const most = fact.kind === "low" ? (counted ? "最少" : "最低") : (counted ? "最多" : "最高");
    return fact.since ? `${fact.n}${unit.ja}ぶりの${word}` : `直近${fact.n}${unit.ja}で${most}`;
  }
  const word = fact.kind === "low" ? (counted ? "fewest" : "lowest") : (counted ? "most" : "highest");
  return fact.since ? `${word} in ${plural(fact.n)}` : `${word} of the last ${plural(fact.n)}`;
}

// Numbers as the opened view shows them, without a plus sign: 0.3%, −0.1%, 16.5万人 / 165K, 18.9万件 / 189K, 55.5, 3.75〜4.00%.
const minus = (n: number) => n < 0 ? "−" : "";
const pct = (n: number, d: number) => `${minus(n)}${Math.abs(n).toFixed(d)}%`;
const persons = (n: number, lang: Lang) => `${minus(n)}${countText(n, lang)}${lang === "ja" ? "人" : ""}`;
const claimsText = (n: number, lang: Lang) => `${countText(n, lang)}${lang === "ja" ? "件" : ""}`;

/** The reason's first half, from this release's and the previous release's own numbers. */
function firstHalf(key: string, rule: Rule, value: Value, previous: Value | null, lang: Lang): string {
  const ja = lang === "ja";
  const vs = previous ? versus(rule, value, previous) : 0;
  const d = previous ? Math.max(value.decimals, previous.decimals) : value.decimals;
  const now = shown(rule, value), before = previous ? shown(rule, previous) : now;
  switch (rule) {
    case "prices": {
      const a = pct(before, d), b = pct(now, d);
      const name = key === "ppi" ? (ja ? "企業の仕入れ価格の伸び" : "Producer price growth") : (ja ? "物価の伸び" : "Price growth");
      if (vs === 0) return ja ? `${name}は${b}で前回と同じ` : `${name} unchanged at ${b}`;
      return ja ? `${name}が${a}→${b}に${vs < 0 ? "鈍化" : "加速"}` : `${name} ${vs < 0 ? "slowed" : "picked up"} from ${a} to ${b}`;
    }
    case "claims": {
      if (vs === 0) return ja ? `申請は${claimsText(now, lang)}で前週と同じ` : `Claims unchanged at ${claimsText(now, lang)}`;
      const diff = claimsText(now - before, lang);
      return ja ? `申請は${claimsText(now, lang)}と前週から${diff}${vs < 0 ? "減少" : "増加"}`
        : `Claims at ${claimsText(now, lang)}, ${vs < 0 ? "down" : "up"} ${diff} from the prior week`;
    }
    case "jobs": {
      const adp = key === "adp";
      if (now < 0) return ja ? `${adp ? "民間の雇用" : "働く人の数"}が${countText(now, lang)}人減少` : `${adp ? "Private payrolls" : "Payrolls"} fell by ${countText(now, lang)}`;
      const name = ja ? (adp ? "民間雇用の伸び" : "雇用の伸び") : (adp ? "Private job growth" : "Job growth");
      if (vs === 0) return ja ? `${name}は${persons(now, lang)}で前回と同じ` : `${name} unchanged at ${persons(now, lang)}`;
      return ja ? `${name}が${persons(before, lang)}→${persons(now, lang)}に${vs < 0 ? "鈍化" : "加速"}`
        : `${name} ${vs < 0 ? "slowed" : "picked up"} from ${persons(before, lang)} to ${persons(now, lang)}`;
    }
    case "retail": {
      if (now < 0) return ja ? `売上が前月比${pct(-now, d)}減少` : `Sales fell ${pct(-now, d)} from the month before`;
      if (vs === 0) return ja ? `売上の伸びは${pct(now, d)}で前回と同じ` : `Sales growth unchanged at ${pct(now, d)}`;
      return ja ? `売上の伸びが${pct(before, d)}→${pct(now, d)}に${vs < 0 ? "鈍化" : "加速"}`
        : `Sales growth ${vs < 0 ? "slowed" : "picked up"} from ${pct(before, d)} to ${pct(now, d)}`;
    }
    case "gdp": {
      if (now < 0) return ja ? `GDPは${pct(now, d)}とマイナス成長` : `GDP shrank at a ${pct(-now, d)} rate`;
      if (vs === 0) return ja ? `GDPは${pct(now, d)}で前回と同じ伸び` : `GDP growth unchanged at ${pct(now, d)}`;
      return ja ? `GDPは${pct(before, d)}→${pct(now, d)}に${vs < 0 ? "減速" : "加速"}`
        : `GDP growth ${vs < 0 ? "slowed" : "sped up"} from ${pct(before, d)} to ${pct(now, d)}`;
    }
    case "ism": {
      const a = before.toFixed(d), b = now.toFixed(d);
      if (vs === 0) return ja ? `景況指数は${b}で横ばい` : `The index held at ${b}`;
      return ja ? `景況指数は${a}→${b}に${vs < 0 ? "悪化" : "改善"}` : `The index ${vs < 0 ? "fell" : "rose"} from ${a} to ${b}`;
    }
    case "fomc": {
      const dd = Math.max(2, value.decimals);
      const range = `${(value.low ?? value.value).toFixed(dd)}${ja ? "〜" : "–"}${value.value.toFixed(dd)}%`;
      const action = value.action ?? (vs < 0 ? "cut" : vs > 0 ? "hike" : "hold");
      if (action === "hold") return ja ? `政策金利は${range}で据え置き` : `Policy rate held at ${range}`;
      return ja ? `政策金利を${range}に${action === "cut" ? "引き下げ" : "引き上げ"}` : `Policy rate ${action === "cut" ? "cut" : "raised"} to ${range}`;
    }
  }
}

/** The whole reason: 「first half[、fact]。second half。」 The fact is dropped when the Japanese would run over MAX_JA. */
function sentence(key: string, rule: Rule, found: ImpactCase, value: Value, previous: Value | null, fact: Fact | null, lang: Lang) {
  const cell = MEANING[rule][found]!;
  const variant: Variant = !fact ? "plain" : fact.kind === "streak" ? `streak-${fact.direction}` : fact.kind;
  const meaning = cell[variant] ?? cell.plain;
  const head = firstHalf(key, rule, value, previous, lang);
  if (lang === "ja") return `${head}${fact ? `、${factText(rule, fact, lang)}` : ""}。${meaning.ja}`;
  return `${head}${fact ? `, ${factText(rule, fact, lang)}` : ""}. ${meaning.en}`;
}

export type ImpactInput = { key: string; value: Value | null; previous: Value | null; history?: Bar[] };
export function techImpact({ key, value, previous, history = [] }: ImpactInput, lang: Lang): TechImpact | null {
  const found = techImpactCase(key, value, previous);
  const rule = RULE_OF[key];
  if (!found || !rule || !value || !MEANING[rule][found]) return null;
  // the first fact whose Japanese fits; the same fact in both languages
  const fact = (previous ? historyFacts(key, value, previous, history) : []).find(item => sentence(key, rule, found, value, previous, item, "ja").length <= MAX_JA) ?? null;
  const badge: ImpactBadge = found === "neutral-surge" ? "neutral" : found;
  return { badge, case: found, label: IMPACT_LABEL[lang], badgeText: BADGE_TEXT[badge][lang], text: sentence(key, rule, found, value, previous, fact, lang), fact };
}
