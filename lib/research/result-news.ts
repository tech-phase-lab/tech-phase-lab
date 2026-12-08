import type { OfficialUpdate } from "./general-news";
import type { ResultBrief, ResultFact } from "./market-results";
import { normalizedEarningsPeriod } from "./deduplicate-events.ts";
import { parseAmount, parsePerShare } from "./company-earnings-live.ts";
import { fixedHalfUp, type DiveCurrency } from "./dive-money.ts";
import { orderedFacts } from "./earnings-results.ts";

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
/** A result's figure as an earnings flash shows it, in its headline and in its table (earnings-flash-1208 §2): "$1.735375B" → 17.35億ドル /
 * $1.735B, "$-228.789M" → −2.29億ドル / -$228.8M, "$-0.65" → −$0.65 / -$0.65, "$1.719B-$1.724B" → 17.19〜17.24億ドル / $1.719B–$1.724B.
 * Amounts in another currency (台湾ドル・ウォン・ユーロ) keep these units; a percentage or any other text stays as printed. */
export function headlineValue(raw: string, lang: "ja" | "en"): string {
  const value = raw.trim();
  // A range ("$1.719B-$1.724B", "€14.2B-€15.2B"): each end in the same form; in Japanese one unit word after both ends when they share it.
  const range = /^((?:NT\$|\$|€|₩)\d+(?:\.\d+)?[KMBT]?)-((?:NT\$|\$|€|₩)\d+(?:\.\d+)?[KMBT]?)$/.exec(value);
  if (range) {
    const low = headlineValue(range[1], lang), high = headlineValue(range[2], lang);
    if (lang === "en") return `${low}–${high}`;
    const unit = /[万億兆]?(?:台湾ドル|ドル|ウォン|ユーロ)$/.exec(high)?.[0];
    return unit && low.endsWith(unit) && /\d$/.test(low.slice(0, -unit.length)) ? `${low.slice(0, -unit.length)}〜${high}` : `${low}〜${high}`;
  }
  // A band ("$130.0B ± 3%"): each side in the same form.
  const band = /^(\S+) ± (\S+)$/.exec(value);
  if (band) return `${headlineValue(band[1], lang)} ± ${headlineValue(band[2], lang)}`;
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
    // Per share in dollars reads $0.57 / −$0.65 in Japanese too (U+2212 before the $); other currencies keep their unit word.
    return lang === "ja" && share.currency !== "USD" ? `${sign}${text}${JA_UNIT[share.currency]}` : `${sign}${EN_PREFIX[share.currency]}${text}`;
  }
  return value;
}
const HEADLINE_LABEL: Record<"ja" | "en", Record<string, string>> = { ja: { revenue: "売上", eps: "EPS", "adjusted-eps": "調整後EPS" }, en: { revenue: "Revenue", eps: "EPS" } };
const headlineFigure = (fact: ResultFact, lang: "ja" | "en") => {
  const label = HEADLINE_LABEL[lang][fact.key] ?? fact[lang];
  return `${label}${lang === "en" || /[A-Za-z)]$/.test(label) ? " " : ""}${headlineValue(fact.value, lang)}`;
};
/** An earnings flash's headline (earnings-flash-1208 §1, replacing member-audit-1208 P18): two lines under the 「SNOW 決算」 line, never
 * the ticker again: the quarter (「Q3 FY2027決算」 / "Q3 FY2027 earnings"), then its first two figures joined by 「・」 / " · "
 * (「売上17.35億ドル・EPS −$0.65」 / "Revenue $1.735B · EPS -$0.65"). `lines.*.figures` keeps each figure whole, so a narrow screen breaks
 * only after the 「・」. ja / en: the same headline on one line. null: not an earnings flash with figures (the stored headline stays). */
export function earningsHeadline(result: ResultBrief): { ja: string; en: string; lines: Record<"ja" | "en", { period: string; figures: string[] }> } | null {
  if (result.kind !== "earnings" || !result.facts.length || result.researchId.startsWith("ir-monthly-")) return null;
  const first = orderedFacts(result.facts).slice(0, 2);
  const lines = {
    ja: { period: `${result.period}決算`, figures: first.map(fact => headlineFigure(fact, "ja")) },
    en: { period: `${result.period} earnings`, figures: first.map(fact => headlineFigure(fact, "en")) },
  };
  return { ja: `${lines.ja.period}：${lines.ja.figures.join("・")}`, en: `${lines.en.period}: ${lines.en.figures.join(" · ")}`, lines };
}

/** One line of an opened earnings flash (earnings-flash-1208 §3): the figure's own name, its value in the flash's units, and the comparisons
 * the release gives (予想／前年同期／前回) as one small line. `sources`: the sources' names, only where they disagree (as mergeResultNews names them). */
export type EarningsFlashRow = { key: string; label: string; value: string; negative: boolean; note: string | null; sources: string | null };
function comparisonNote(fact: ResultFact, lang: "ja" | "en"): string | null {
  const ja = lang === "ja", c = fact.comparisons;
  if (!c) return null;
  const parts: string[] = [];
  // 予想: an indicator's forecast, or the market's expectation of an earnings figure (its source is never named).
  const forecast = c.forecast ?? c.consensus;
  if (forecast) parts.push(`${ja ? "予想" : "Forecast"} ${headlineValue(forecast, lang)}`);
  if (c.yearAgo) parts.push(`${ja ? "前年同期" : "Year ago"} ${headlineValue(c.yearAgo, lang)}`);
  // 前回: the previous figure, or an outlook's previous figure for the same period.
  const previous = c.previous ?? c.priorGuidance;
  if (previous) parts.push(`${ja ? "前回" : "Previous"} ${headlineValue(previous, lang)}${c.previous && c.previousRevisedFrom
    ? ja ? `［${headlineValue(c.previousRevisedFrom, lang)}から改定］` : ` [revised from ${headlineValue(c.previousRevisedFrom, lang)}]` : ""}`);
  return parts.length ? parts.join(ja ? "／" : " · ") : null;
}
/** The opened earnings flash's table, from the result posts behind one row: every figure once, in the site's order (FACT_ORDER), the
 * issuer's figures first. Where the posts disagree, the figures name their sources exactly where mergeResultNews names them in the text. */
export function earningsFlashTable(briefs: ResultBrief[], lang: "ja" | "en"): EarningsFlashRow[] {
  const sorted = briefs.filter(brief => brief.kind === "earnings")
    .toSorted((a, b) => Number(!a.researchId.startsWith("ir-")) - Number(!b.researchId.startsWith("ir-")));
  const facts = new Map<string, { fact: ResultFact; publishers: Set<string> }>();
  const valuesByMetric = new Map<string, Set<string>>();
  for (const brief of sorted) for (const fact of brief.facts) {
    const metricKey = JSON.stringify([fact.key, fact.ja, fact.en]);
    const values = valuesByMetric.get(metricKey) ?? new Set<string>();
    values.add(fact.value); valuesByMetric.set(metricKey, values);
    const key = JSON.stringify([metricKey, fact.value, fact.comparisons ?? null]);
    const entry = facts.get(key) ?? { fact, publishers: new Set<string>() };
    entry.publishers.add(brief.publisher); facts.set(key, entry);
  }
  const conflict = [...valuesByMetric.values()].some(values => values.size > 1);
  const entries = [...facts.values()];
  return orderedFacts(entries.map(entry => ({ ...entry, key: entry.fact.key }))).map(({ fact, publishers }) => {
    const sameMetric = entries.filter(other => other.fact.key === fact.key && other.fact.ja === fact.ja && other.fact.en === fact.en);
    const value = headlineValue(fact.value, lang);
    return { key: fact.key, label: fact[lang], value, negative: /^[−-]/.test(value), note: comparisonNote(fact, lang),
      sources: !conflict && sameMetric.length < 2 ? null : [...publishers].join(" / ") };
  });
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
