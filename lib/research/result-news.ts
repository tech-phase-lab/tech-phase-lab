import type { OfficialUpdate } from "./general-news";
import type { ResultBrief, ResultFact } from "./market-results";
import { normalizedEarningsPeriod } from "./deduplicate-events.ts";
import { parseAmount, parsePerShare } from "./company-earnings-live.ts";
import { fixedHalfUp, type DiveCurrency } from "./dive-money.ts";

type ResultSource = { id: string; url: string; publisher: string; publishedAt: string; observedAt: string };
type MergedResultUpdate = OfficialUpdate & { sources?: ResultSource[] };

export function resultFactText(fact: ResultFact, lang: "ja" | "en"): string {
  const ja = lang === "ja", comparisons = fact.comparisons;
  const detail = [];
  if (comparisons?.forecast) detail.push(`${ja ? "予想" : "Forecast"} ${comparisons.forecast}`);
  if (comparisons?.yearAgo) detail.push(`${ja ? "前年同期" : "Year ago"} ${comparisons.yearAgo}`);
  if (comparisons?.previous) detail.push(`${ja ? "前回" : "Previous"} ${comparisons.previous}${comparisons.previousRevisedFrom
    ? ja ? `［${comparisons.previousRevisedFrom}から改定］` : ` [revised from ${comparisons.previousRevisedFrom}]` : ""}`);
  return `${fact[lang]}${ja ? "：" : ": "}${fact.value}${detail.length ? ja ? `（${detail.join("／")}）` : ` (${detail.join("; ")})` : ""}`;
}

const JA_UNIT: Record<DiveCurrency, string> = { USD: "ドル", EUR: "ユーロ", TWD: "台湾ドル", KRW: "ウォン" };
const EN_PREFIX: Record<DiveCurrency, string> = { USD: "$", EUR: "€", TWD: "NT$", KRW: "₩" };
const trimmed = (value: number, places: number) => { const text = fixedHalfUp(value, places); return text.includes(".") ? text.replace(/0+$/, "").replace(/\.$/, "") : text; };
const grouped = (text: string) => { const [whole, fraction] = text.split("."); return whole.replace(/\B(?=(\d{3})+(?!\d))/g, ",") + (fraction ? `.${fraction}` : ""); };
/** A result's figure for a headline: "$1.735375B" → 17.35億ドル / $1.735B, "$-0.65" → −0.65ドル / -$0.65; anything else as printed. */
function headlineValue(value: string, lang: "ja" | "en"): string {
  const amount = parseAmount(value);
  if (amount) {
    const { currency } = amount, abs = Math.abs(amount.millions), sign = amount.millions < 0 ? (lang === "ja" ? "−" : "-") : "";
    if (lang === "ja") {
      const [size, unit] = currency === "KRW" && abs >= 1_000_000 ? [1_000_000, "兆"] : abs >= 100 ? [100, "億"] : [0.01, "万"];
      return `${sign}${grouped(trimmed(abs / size, size === 0.01 ? 0 : 2))}${unit}${JA_UNIT[currency]}`;
    }
    const [size, unit] = currency === "KRW" ? (abs >= 1_000_000 ? [1_000_000, "T"] : [1_000, "B"]) : abs >= 1000 ? [1000, "B"] : [1, "M"];
    return `${sign}${EN_PREFIX[currency]}${grouped(trimmed(abs / size, unit === "M" ? 1 : 3))}${unit}`;
  }
  const share = parsePerShare(value);
  if (share) {
    const sign = share.value < 0 ? (lang === "ja" ? "−" : "-") : "", text = grouped(fixedHalfUp(Math.abs(share.value), share.currency === "KRW" ? 0 : 2));
    return lang === "ja" ? `${sign}${text}${JA_UNIT[share.currency]}` : `${sign}${EN_PREFIX[share.currency]}${text}`;
  }
  return value;
}
const HEADLINE_LABEL_JA: Record<string, string> = { revenue: "売上", eps: "EPS", "adjusted-eps": "調整後EPS" };
/** An earnings flash's headline (member audit P18, Dec 8): the ticker and quarter once, then its first two figures in the site's units
 * ("SNOW Q3 FY2027：売上17.35億ドル・EPS −0.65ドル" / "SNOW Q3 FY2027: Revenue $1.735B · Diluted EPS -$0.65"). The figures keep their
 * full precision in the details below the headline. null: not an earnings flash with figures (the stored headline stays). */
export function earningsHeadline(result: ResultBrief): { ja: string; en: string } | null {
  if (result.kind !== "earnings" || !result.facts.length || result.researchId.startsWith("ir-monthly-")) return null;
  const first = result.facts.slice(0, 2);
  const ja = first.map(f => { const label = HEADLINE_LABEL_JA[f.key] ?? f.ja; return `${label}${/[A-Za-z)]$/.test(label) ? " " : ""}${headlineValue(f.value, "ja")}`; });
  const en = first.map(f => `${f.en} ${headlineValue(f.value, "en")}`);
  return { ja: `${result.ticker} ${result.period}：${ja.join("・")}`, en: `${result.ticker} ${result.period}: ${en.join(" · ")}` };
}

export function resultNewsUpdate(result: ResultBrief): OfficialUpdate {
  // An "announced" line has no figures: it says so, and links the company's own page.
  const announced = result.facts.length === 0;
  const headline = earningsHeadline(result);
  return {id:result.id,title:headline?.en ?? result.titleEn,translationJa:headline?.ja ?? result.titleJa,
    bodyJa:announced ? "決算が発表されました。詳しい数字は、会社の発表から読み取り次第、掲載します。" : result.facts.map(f => resultFactText(f, "ja")).join("\n"),
    bodyEn:announced ? "The company has published its results. Figures will follow once they are read from the release." : result.facts.map(f => resultFactText(f, "en")).join("\n"),
    url:result.url,publisher:result.publisher,tickers:[result.ticker],observedAt:result.observedAt,publishedAt:result.publishedAt,
    ...(result.kind === "earnings" ? {researchId:result.researchId} : {})};
}

export function resultNewsReleaseKey(result: ResultBrief): string {
  const period = result.kind === "earnings" ? normalizedEarningsPeriod(result.period)
    : result.period.trim().toUpperCase().replace(/\s+/g, " ");
  if (!period) return result.researchId;
  const revision = /\b(?:restated|restatement|revised|correction|corrected)\b|訂正|修正/.test(
    `${result.titleEn.toLowerCase()} ${result.titleJa}`) ? "revision" : "release";
  return JSON.stringify([result.kind, result.ticker, period, new Date(result.publishedAt).toISOString().slice(0, 10), revision]);
}

/** Merge only validated result-backed posts, never arbitrary same-ticker news. */
export function mergeResultNews(updates: OfficialUpdate[], briefs: ResultBrief[] = []): MergedResultUpdate[] {
  const groups = new Map<string, { update: OfficialUpdate; brief: ResultBrief }[]>();
  const unrelated: OfficialUpdate[] = [];
  for (const update of updates) {
    const brief = briefs.find(result => result.id === update.id && result.url === update.url);
    if (!brief) { unrelated.push(update); continue; }
    const key = resultNewsReleaseKey(brief);
    const group = groups.get(key) ?? [];
    // Repeated mappings of the same post must not create duplicate evidence.
    if (!group.some(item => item.brief.url === brief.url)) group.push({ update, brief });
    groups.set(key, group);
  }
  const merged: MergedResultUpdate[] = [];
  for (const group of groups.values()) {
    group.sort((a, b) => Date.parse(b.brief.publishedAt) - Date.parse(a.brief.publishedAt)
      || b.brief.researchId.localeCompare(a.brief.researchId));
    if (group.length === 1) { merged.push(group[0].update); continue; }
    const sources = group.map(({ brief }) => ({ id: brief.id, url: brief.url, publisher: brief.publisher,
      publishedAt: brief.publishedAt, observedAt: brief.observedAt }));
    const facts = new Map<string, { fact: ResultBrief["facts"][number]; publishers: Set<string> }>();
    const valuesByMetric = new Map<string, Set<string>>();
    for (const { brief } of group) for (const fact of brief.facts) {
      // The displayed basis/period labels matter: adjusted and GAAP EPS, actuals
      // and guidance must never become an invented combined consensus number.
      const metricKey = JSON.stringify([fact.key, fact.ja, fact.en]);
      const valueSet = valuesByMetric.get(metricKey) ?? new Set<string>();
      valueSet.add(fact.value); valuesByMetric.set(metricKey, valueSet);
      const key = JSON.stringify([metricKey, fact.value, fact.comparisons ?? null]);
      const entry = facts.get(key) ?? { fact, publishers: new Set<string>() };
      entry.publishers.add(brief.publisher); facts.set(key, entry);
    }
    const conflict = [...valuesByMetric.values()].some(values => values.size > 1);
    const primary = group[0], period = primary.brief.period, ticker = primary.brief.ticker;
    const titles = conflict ? primary.brief.kind === "earnings"
      ? { title: `${ticker} ${period} earnings: source figures differ`, translationJa: `${ticker} ${period}決算：情報源による数値の相違` }
      : { title: `${period}: source figures differ`, translationJa: "経済指標：情報源による数値の相違" }
      : {};
    const body = (lang: "ja" | "en") => [...facts.values()].map(({ fact, publishers }) => {
      // Source names are shown only where sources disagree about a figure (different values or different forecasts);
      // otherwise nobody needs to know where it came from (owner, Oct 15).
      const sameMetric = [...facts.values()].filter(other => other.fact.key === fact.key && other.fact.ja === fact.ja && other.fact.en === fact.en);
      if (!conflict && sameMetric.length < 2) return resultFactText(fact, lang);
      const attribution = [...publishers].join(" / ");
      return resultFactText(fact, lang) + (lang === "ja" ? `（${attribution}）` : ` (${attribution})`);
    }).join("\n");
    merged.push({ ...primary.update, ...titles, ...(conflict ? { shortTitleJa: undefined, shortTitleEn: undefined, pulseTitleJa: undefined, pulseTitleEn: undefined } : {}),
      bodyJa: body("ja"), bodyEn: body("en"), sources });
  }
  return [...merged, ...unrelated];
}
