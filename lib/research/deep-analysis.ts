/** PRO deep analysis (owner, Oct 11): written by a higher-tier model, every
 * figure checked against its source on the monitor before it is stored.
 * Since Nov 18 it reads like a research note: the headline is the question the release raises, then what changed, sections with headings,
 * conditional scenarios, what the release does not tell (わからないこと) and what to check next (次に見ること). Analyses stored earlier carry
 * only points and a watch line; both shapes are accepted. */
import { parseMarketReaction, type MarketReaction } from "./market-reaction.ts";
import { withJapaneseMoney } from "./money-ja.ts";

export type DeepCopy = { ja: string; en: string };
export type DeepSection = DeepCopy & { heading: DeepCopy | null };
export type DeepScenario = DeepCopy & { case: "base" | "upside" | "reassessment" };
export type DeepAnalysis = {
  id: string; kind: "earnings" | "indicator"; subject: string; sourceUrl: string; sourceTitle: string;
  publishedAt: string; releasedAt: string | null; headline: DeepCopy; summary: DeepCopy | null; sections: DeepSection[];
  scenarios: DeepScenario[]; unknowns: DeepCopy[]; next: DeepCopy[];
  points: DeepCopy[]; watch: DeepCopy | null;
  /** 「翌日の市場の反応」, added by the web server from daily prices (never by the monitor or a model). */
  reaction?: MarketReaction | null;
};

function copy(value: unknown, max = 600): DeepCopy {
  const v = value as Record<string, unknown> | null;
  if (!v || typeof v.ja !== "string" || typeof v.en !== "string" || !v.ja.trim() || !v.en.trim()
    || v.ja.length > max || v.en.length > max || `${v.ja}${v.en}`.includes("\0")) throw Error("Invalid analysis copy");
  return { ja: v.ja, en: v.en };
}
const list = (value: unknown, max: number): unknown[] => {
  if (value == null) return [];
  if (!Array.isArray(value) || value.length > max) throw Error("Invalid analysis list");
  return value;
};
/** Literal Japanese headings of stored analyses, in the site's earnings terms (member audit P07, Dec 8, MRVL). Headings only: a body
 * sentence keeps its own wording. */
const HEADING_TERMS: [string, string][] = [["利益率の橋渡し", "GAAPと調整後の差"], ["営業キャッシュの記録", "営業CFが過去最高"], ["全株式取引", "全額株式交換による買収"]];
export function headingTerms(heading: DeepCopy): DeepCopy {
  return { ...heading, ja: HEADING_TERMS.reduce((text, [from, to]) => text.split(from).join(to), heading.ja) };
}
const CASES = ["base", "upside", "reassessment"] as const;
/** A body part (summary, section, point): the monitor writes at most 500 characters, and since Dec 15 (#1462) a stored long headline's
 * sentence is put in front of the summary or the first section, up to about 800. A longer part dropped the whole analysis (owner, Dec 15:
 * 「MUとか決算の深掘りの文章なくないか」). */
const BODY_MAX = 1000;
const FALLBACK_HEADLINE: DeepCopy = { ja: "この決算の要点", en: "Key points of this release" };

export function parseDeepAnalyses(value: unknown): DeepAnalysis[] {
  const items = (value as { items?: unknown } | null)?.items;
  if (!Array.isArray(items) || items.length > 30) throw Error("Invalid analyses");
  return items.flatMap(raw => {
    try {
      const r = raw as Record<string, unknown>;
      const url = new URL(String(r.sourceUrl));
      if (typeof r.id !== "string" || !/^[0-9a-f]{16}$/.test(r.id) || (r.kind !== "earnings" && r.kind !== "indicator")
        || typeof r.subject !== "string" || !r.subject || r.subject.length > 40 || url.protocol !== "https:"
        || typeof r.sourceTitle !== "string" || r.sourceTitle.length > 300
        || typeof r.publishedAt !== "string" || !Number.isFinite(Date.parse(r.publishedAt))) throw Error("Invalid analysis");
      // Money units (owner, Nov 18): Japanese amounts in 億ドル / 万ドル; a part whose dollar amount lost its scale is not shown.
      const money = <T extends DeepCopy>(part: T): T[] => { const fixed = withJapaneseMoney(part); return fixed ? [fixed] : []; };
      const points = list(r.points, 5).map(point => copy(point, BODY_MAX)).flatMap(money);
      // A research note's sections; an earlier analysis shows its points as sections without headings.
      const sections: DeepSection[] = r.sections == null ? points.map(point => ({ ...point, heading: null }))
        : list(r.sections, 5).map(raw => {
          const s = raw as Record<string, unknown>;
          return { ...copy(s, BODY_MAX), heading: s?.heading == null ? null : withJapaneseMoney(headingTerms(copy(s.heading, 80))) };
        }).flatMap(money);
      if (!sections.length) throw Error("Invalid analysis");
      const scenarios = list(r.scenarios, 3).map(raw => {
        const s = raw as Record<string, unknown>;
        if (!CASES.includes(s?.case as DeepScenario["case"])) throw Error("Invalid scenario");
        return { ...copy(s), case: s.case as DeepScenario["case"] };
      }).flatMap(money);
      const next = list(r.next, 4).map(item => copy(item)).flatMap(money);
      const watch = r.watch == null ? null : withJapaneseMoney(copy(r.watch));
      const releasedAt = typeof r.releasedAt === "string" && Number.isFinite(Date.parse(r.releasedAt)) ? r.releasedAt : null;
      return [{ id: r.id, kind: r.kind, subject: r.subject, sourceUrl: url.href, sourceTitle: r.sourceTitle,
        publishedAt: r.publishedAt, releasedAt, headline: withJapaneseMoney(copy(r.headline, 300)) ?? { ...FALLBACK_HEADLINE },
        summary: r.summary == null ? null : withJapaneseMoney(copy(r.summary, BODY_MAX)),
        sections, scenarios, unknowns: list(r.unknowns, 3).map(item => copy(item, 300)).flatMap(money),
        next: next.length ? next : watch ? [watch] : [], points: points.length ? points : sections.map(({ ja, en }) => ({ ja, en })), watch,
        ...(r.reaction !== undefined ? { reaction: parseMarketReaction(r.reaction) } : {}) }];
    } catch { return []; }
  });
}

/** The panel's question to /api/research/deep-analysis, checked and in a fixed order (it is also the shared copy's key): `kind`
 * (earnings | indicator), `subject` (a ticker) and `limit` (1-30). An unknown parameter or value is refused (null). */
export function deepAnalysisQuery(params: URLSearchParams): URLSearchParams | null {
  const kind = params.get("kind"), subject = params.get("subject"), limit = params.get("limit");
  if ([...params.keys()].some(key => !["kind", "subject", "limit"].includes(key))) return null;
  if (kind !== null && kind !== "earnings" && kind !== "indicator") return null;
  if (subject !== null && !/^[A-Z]{1,5}(?:[.-][A-Z]{1,2})?$/.test(subject)) return null;
  if (limit !== null && !(/^[1-9][0-9]?$/.test(limit) && Number(limit) <= 30)) return null;
  const query = new URLSearchParams();
  if (kind) query.set("kind", kind);
  if (subject) query.set("subject", subject);
  if (limit) query.set("limit", limit);
  return query;
}
