/**
 * 「ハイテク株にとって」 (owner, Nov 28–29, econ-tech-impact-1128): one badge and one reason under an opened release's number.
 * Everything is decided by fixed rules, never by AI, so the same numbers always give the same words:
 * - the badge (owner, Dec 4), by comparing this release with the market forecast, or, when none was found, with the average of the last
 *   3 releases (4 weeks for jobless claims): weaker than expected is a tailwind (rate cuts come closer), stronger a headwind, the same at
 *   the shown precision neutral. There are no exceptions and the previous release alone is never the yardstick. FOMC is judged by its
 *   decision. Without a forecast or an average there is no box;
 * - the reason's first half, by the difference from that yardstick (「予想5.0万人増を下回る6,000人減」) plus at most one fact read from the
 *   bars the opened view already shows, in a fixed priority: an n-period high or low, else a streak, else nothing;
 * - the reason's second half, by one of a few fixed phrases per indicator and badge, picked by which fact was found.
 * The sentences never forecast a price or recommend buying or selling: they only say what the number means. A fact that the bars do
 * not clearly support (a gap, too short a run, a bar that disagrees with 前回) is left out rather than guessed.
 * An indicator outside the table (an election or any other event) gets no box, and neither does a release with neither a forecast nor an average.
 */
import { countText, type Value } from "./economic-release-view.ts";

type Lang = "ja" | "en";
type Copy = { ja: string; en: string };
export type ImpactBadge = "tailwind" | "neutral" | "headwind";
export type ImpactCase = ImpactBadge;
export type TechImpact = { badge: ImpactBadge; case: ImpactCase; label: string; badgeText: string; text: string; fact: Fact | null };

export const IMPACT_LABEL: Copy = { ja: "ハイテク株にとって", en: "For tech stocks" };
export const BADGE_TEXT: Record<ImpactBadge, Copy> = {
  tailwind: { ja: "追い風", en: "Tailwind" },
  neutral: { ja: "中立", en: "Neutral" },
  headwind: { ja: "逆風", en: "Headwind" },
};
/** The longest reason in Japanese (owner, Nov 29: about 45 characters, two lines at 360px). */
export const MAX_JA = 45;

/** The rule table's rows. PCE, CPI and PPI share the price row (owner, Nov 29: PPI added); ADP and the jobs report share the jobs row.
 * Weaker than expected is a tailwind: lower prices, retail, GDP and ISM, fewer jobs, but MORE jobless claims. */
type Rule = "prices" | "claims" | "jobs" | "retail" | "gdp" | "ism" | "fomc";
const MORE_IS_WEAK: Rule[] = ["claims"];
export const RULE_OF: Record<string, Rule> = { pce: "prices", cpi: "prices", ppi: "prices", claims: "claims", jobs: "jobs", adp: "jobs", retail: "retail", gdp: "gdp", ism: "ism", ismsvc: "ism", fomc: "fomc" };

/** Which second half: after a streak up or down, after an n-period high or low, or plain. A variant is written only where it fits the
 * cell (a 6-week high of claims is not 「底堅さが際立つ」); any other fact keeps the plain phrase. */
export type Variant = "plain" | "streak-up" | "streak-down" | "high" | "low";
/** The second halves (owner's wording for plain, Nov 29), per indicator and badge. Claims never take 追い風. */
/** The second halves of every row but prices and FOMC (owner, Dec 4): a weaker number brings rate cuts closer, a stronger one weighs on
 * them. `more` is true where MORE of the number is the weak side (jobless claims), which turns the fact variants around. */
function weakness(more: boolean): Record<ImpactCase, Partial<Record<Variant, Copy>> & { plain: Copy }> {
  const weaker = more ? ["streak-up", "high"] as const : ["streak-down", "low"] as const;
  const stronger = more ? ["streak-down", "low"] as const : ["streak-up", "high"] as const;
  return {
    tailwind: { plain: { ja: "利下げ期待が一段と高まる結果。", en: "Rate-cut hopes rise further." },
      [weaker[0]]: { ja: "利下げ期待が高まる流れ。", en: "Rate-cut hopes keep building." },
      [weaker[1]]: { ja: "利下げ期待が一段と高まる局面。", en: "Rate-cut hopes are rising further." } },
    headwind: { plain: { ja: "利下げ期待には重しとなる結果。", en: "The result weighs on rate-cut hopes." },
      [stronger[0]]: { ja: "利下げ期待には重しが続く流れ。", en: "Rate-cut hopes remain under pressure." },
      [stronger[1]]: { ja: "利下げ期待には重しとなる局面。", en: "Conditions weigh on rate-cut hopes." } },
    neutral: { plain: { ja: "方向感は出にくい結果。", en: "The result gives little sense of direction." } },
  };
}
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
  claims: weakness(true),
  jobs: weakness(false),
  retail: weakness(false),
  gdp: weakness(false),
  ism: weakness(false),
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

/** What this release is judged against: the market forecast, else the average of the last 3 releases (4 weeks for claims). */
export type Benchmark = { kind: "forecast" | "average"; value: Value; n: number };
/** 4 weeks for jobless claims, else 3 releases (owner, Dec 4). */
const AVERAGE_OF = (rule: Rule) => rule === "claims" ? 4 : 3;
/** The average of the bars just before this release, or null when fewer than the needed periods are all there (a gap, a short history, or
 * a last bar that is not this release). */
export function averageOf(key: string, value: Value, bars: Bar[]): Benchmark | null {
  const rule = RULE_OF[key], n = rule ? AVERAGE_OF(rule) : 0;
  if (!rule || rule === "fomc" || bars.length < n + 1) return null;
  const last = bars.at(-1)!;
  if (!last.current || last.value === null || shown(rule, { value: last.value, decimals: value.decimals }) !== shown(rule, value)) return null;
  const before = bars.slice(-n - 1, -1).map(bar => bar.value);
  if (before.some(x => x === null)) return null;
  const mean = (before as number[]).reduce((sum, x) => sum + x, 0) / n;
  return { kind: "average", value: { value: mean, decimals: value.decimals }, n };
}
/** The yardstick: the forecast when there is one, else the average of the bars. */
export function benchmarkOf(key: string, value: Value, forecast: Value | null | undefined, bars: Bar[]): Benchmark | null {
  const rule = RULE_OF[key];
  if (!rule || rule === "fomc") return null;
  return forecast ? { kind: "forecast", value: forecast, n: 0 } : averageOf(key, value, bars);
}

/** The rule table (owner, Dec 4). Weaker than the benchmark a tailwind, stronger a headwind, the same at the shown precision neutral.
 * For FOMC `benchmark` is the previous meeting, used only when the text names no decision. Null when the indicator is not in the table or
 * there is nothing to compare with. */
export function techImpactCase(key: string, value: Value | null, benchmark: Value | null): ImpactCase | null {
  const rule = RULE_OF[key];
  if (!rule || !value) return null;
  // FOMC: the decision itself (cut / hike / hold); only when the text names none, the upper bound against the previous meeting's.
  if (rule === "fomc") {
    if (value.action) return value.action === "cut" ? "tailwind" : value.action === "hike" ? "headwind" : "neutral";
    if (!benchmark) return null;
    const vs = versus(rule, value, benchmark);
    return vs < 0 ? "tailwind" : vs > 0 ? "headwind" : "neutral";
  }
  if (!benchmark) return null;
  const vs = versus(rule, value, benchmark) * (MORE_IS_WEAK.includes(rule) ? -1 : 1);
  return vs < 0 ? "tailwind" : vs > 0 ? "headwind" : "neutral";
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

const signedCount = (n: number, lang: Lang) => `${n < 0 ? "−" : "+"}${countText(n, lang)}`;
/** 「6,000人減」 / 「5.0万人増」 */
const jobsCount = (n: number, lang: Lang) => lang === "ja" ? `${countText(n, lang)}人${n < 0 ? "減" : "増"}` : signedCount(n, lang);

/** The reason's first half: the difference from the forecast (「予想5.0万人増を下回る6,000人減」) or from the average of the last
 * 3 releases / 4 weeks (「直近3カ月の平均を下回る6,000人減」); FOMC states the decision. */
function firstHalf(key: string, rule: Rule, value: Value, bench: Benchmark | null, previous: Value | null, lang: Lang): string {
  const ja = lang === "ja";
  if (rule === "fomc") {
    const vs = previous ? versus(rule, value, previous) : 0;
    const dd = Math.max(2, value.decimals);
    const range = `${(value.low ?? value.value).toFixed(dd)}${ja ? "〜" : "–"}${value.value.toFixed(dd)}%`;
    const action = value.action ?? (vs < 0 ? "cut" : vs > 0 ? "hike" : "hold");
    if (action === "hold") return ja ? `政策金利は${range}で据え置き` : `Policy rate held at ${range}`;
    return ja ? `政策金利を${range}に${action === "cut" ? "引き下げ" : "引き上げ"}` : `Policy rate ${action === "cut" ? "cut" : "raised"} to ${range}`;
  }
  const d = Math.max(value.decimals, bench?.value.decimals ?? 0);
  const now = shown(rule, value), ref = bench ? shown(rule, bench.value) : now;
  const vs = bench ? versus(rule, value, bench.value) : 0;
  const unit = frequencyOf(rule) === "week" ? { ja: `${bench?.n}週`, en: `${bench?.n}-week` } : { ja: `${bench?.n}カ月`, en: `${bench?.n}-month` };
  // what the number is compared with, and how it stands
  const against = !bench ? "" : bench.kind === "forecast"
    ? (ja ? `予想${benchText(key, rule, ref, d, lang)}` : `the ${benchText(key, rule, ref, d, lang)} forecast`)
    : (ja ? `直近${unit.ja}の平均` : `the ${unit.en} average`);
  const rel = vs === 0 ? (ja ? "と同じ" : "in line with") : vs < 0 ? (ja ? "を下回る" : "below") : (ja ? "を上回る" : "above");
  const same = bench?.kind === "forecast" ? "予想どおり" : `直近${unit.ja}の平均並み`;
  switch (rule) {
    case "prices": {
      const name = key === "ppi" ? (ja ? "仕入れ価格の伸び" : "Producer price growth") : (ja ? "物価の伸び" : "Price growth");
      return ja ? (vs === 0 ? `${name}は${pct(now, d)}で${same}` : `${name}は${pct(now, d)}と${against}${rel}`)
        : (vs === 0 ? `${name} was ${pct(now, d)}, in line with ${against}` : `${name} ${pct(now, d)}, ${rel} ${against}`);
    }
    case "claims": return ja ? (vs === 0 ? `申請は${claimsText(now, lang)}で${same}` : `申請は${claimsText(now, lang)}と${against}${rel}`)
      : (vs === 0 ? `Claims were ${claimsText(now, lang)}, in line with ${against}` : `Claims were ${claimsText(now, lang)}, ${rel} ${against}`);
    case "jobs": {
      const subject = jobsCount(now, lang);
      if (ja) return vs === 0 ? `${same}の${subject}` : `${against}${rel}${subject}`;
      return `${key === "adp" ? "Private payrolls" : "Payrolls"} ${subject}, ${vs === 0 ? "in line with" : rel} ${against}`;
    }
    case "retail": return ja ? (vs === 0 ? `売上の伸びは${pct(now, d)}で${same}` : `売上の伸びは${pct(now, d)}と${against}${rel}`)
      : `Sales growth was ${pct(now, d)}, ${vs === 0 ? "in line with" : rel} ${against}`;
    case "gdp": return ja ? (vs === 0 ? `GDPは${pct(now, d)}で${same}` : `GDPは${pct(now, d)}と${against}${rel}`)
      : `GDP growth was ${pct(now, d)}, ${vs === 0 ? "in line with" : rel} ${against}`;
    case "ism": return ja ? (vs === 0 ? `景況指数は${now.toFixed(d)}で${same}` : `景況指数は${now.toFixed(d)}と${against}${rel}`)
      : `The index was ${now.toFixed(d)}, ${vs === 0 ? "in line with" : rel} ${against}`;
  }
}
/** The forecast as the screen shows it. */
function benchText(key: string, rule: Rule, n: number, d: number, lang: Lang) {
  if (rule === "jobs") return jobsCount(n, lang);
  if (rule === "claims") return claimsText(n, lang);
  if (rule === "ism") return n.toFixed(d);
  return pct(n, d);
}

/** The whole reason: 「first half[、fact]。second half。」 The fact is dropped when the Japanese would run over MAX_JA. */
function sentence(key: string, rule: Rule, found: ImpactCase, value: Value, bench: Benchmark | null, previous: Value | null, fact: Fact | null, lang: Lang) {
  const cell = MEANING[rule][found]!;
  const variant: Variant = !fact ? "plain" : fact.kind === "streak" ? `streak-${fact.direction}` : fact.kind;
  const meaning = cell[variant] ?? cell.plain;
  const head = firstHalf(key, rule, value, bench, previous, lang);
  if (lang === "ja") return `${head}${fact ? `、${factText(rule, fact, lang)}` : ""}。${meaning.ja}`;
  return `${head}${fact ? `, ${factText(rule, fact, lang)}` : ""}. ${meaning.en}`;
}

/** `forecast` is the market forecast taken from the article, when there is one; `previous` is 前回, used for the facts and for FOMC. */
export type ImpactInput = { key: string; value: Value | null; previous: Value | null; forecast?: Value | null; history?: Bar[] };
export function techImpact({ key, value, previous, forecast = null, history = [] }: ImpactInput, lang: Lang): TechImpact | null {
  const rule = RULE_OF[key];
  if (!rule || !value) return null;
  const bench = benchmarkOf(key, value, forecast, history);
  const found = techImpactCase(key, value, rule === "fomc" ? previous : bench?.value ?? null);
  if (!found || !MEANING[rule][found]) return null;
  // the first fact whose Japanese fits; the same fact in both languages
  const fact = (previous ? historyFacts(key, value, previous, history) : []).find(item => sentence(key, rule, found, value, bench, previous, item, "ja").length <= MAX_JA) ?? null;
  return { badge: found, case: found, label: IMPACT_LABEL[lang], badgeText: BADGE_TEXT[found][lang], text: sentence(key, rule, found, value, bench, previous, fact, lang), fact };
}
