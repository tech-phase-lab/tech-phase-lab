import type { ResearchEvent } from "./data";
import { curatedNotes } from "./research-note-article.ts";
import { isMarketWideSource } from "./market-wide-sources.ts";

/**
 * Which official announcements the Research Note offers (owner, Dec 2).
 * Only announcements that bear on the share price or results: earnings and guidance, M&A, large contracts and partnerships,
 * buybacks and dividends, management changes, capital investment, regulation and lawsuits, and revenue-bearing products.
 * Consumer features, events, anniversaries, awards and rankings, research and developer blogs and community stories are left out.
 * The same rules run in scripts/research/research_note_selection.py, which asks the model only about the items no rule decides
 * (tests/fixtures/research-note-selection.json is shared by both test suites).
 */
export const noteCategories = ["earnings", "acquisition", "partnership", "buyback", "dividend", "management", "capex", "regulation", "product",
  "monetary", "fiscal", "economic-data"] as const;
/** Dec 19: the categories of the market-wide official sources (FRB, Treasury, jobs report and CPI; lib/research/market-wide-sources.ts). */
export const marketWideCategories: readonly NoteCategory[] = ["monetary", "fiscal", "economic-data"];
export type NoteCategory = typeof noteCategories[number];
export type NoteVerdict = NoteCategory | "exclude" | null;

/** Lower comes first when a company has more than two announcements on one day (the order of the owner's list). */
const priority: Record<NoteCategory, number> = { earnings: 0, acquisition: 1, partnership: 2, buyback: 3, dividend: 3, management: 4, capex: 5, regulation: 6, product: 7,
  monetary: 0, fiscal: 0, "economic-data": 0 };
export const noteCategoryLabel: Record<NoteCategory, { ja: string; en: string }> = {
  earnings: { ja: "決算", en: "Earnings" }, acquisition: { ja: "買収", en: "M&A" }, partnership: { ja: "提携", en: "Partnership" },
  buyback: { ja: "自社株買い", en: "Buyback" }, dividend: { ja: "配当", en: "Dividend" }, management: { ja: "経営陣", en: "Leadership" },
  capex: { ja: "設備投資", en: "Capex" }, regulation: { ja: "規制", en: "Regulation" }, product: { ja: "製品", en: "Product" },
  monetary: { ja: "金融政策", en: "Monetary policy" }, fiscal: { ja: "財政・国債", en: "Treasury & debt" }, "economic-data": { ja: "経済指標", en: "Economic data" },
};
export const MAX_NOTES_PER_COMPANY_DAY = 2;

const RULES: [NoteCategory, RegExp][] = [
  ["earnings", /\b(?:financial results|quarterly results|(?:first|second|third|fourth)[- ]quarter(?: and (?:full[- ])?(?:fiscal )?year)?(?: fiscal (?:year )?\d{4})? results|q[1-4] (?:fy)?\d{0,4} ?results|results for the (?:first|second|third|fourth) quarter|reports? (?:record )?(?:first|second|third|fourth)?[- ]?(?:quarter|fiscal|annual)|earnings (?:release|results|report)|(?:raises|lowers|updates|reaffirms|cuts) (?:its )?(?:full[- ]year |annual |fiscal )?(?:guidance|outlook|forecast)|preliminary (?:revenue|results))\b/i],
  ["acquisition", /\b(?:acquir(?:e|es|ed|ing)|acquisition|merger|merge with|to merge|divest(?:s|ed|iture)?|spin[- ]?off|tender offer|sale of (?:its|the) [a-z ]*business|to sell (?:its|the) [a-z ]*(?:business|unit|division))\b/i],
  ["buyback", /\b(?:repurchase|buy[- ]?back)\b/i],
  ["dividend", /\bdividends?\b/i],
  ["management", /\b(?:chief executive|ceo|cfo|chief financial officer|chief operating officer|coo|president and ceo|appoints?|appointed|names? (?:new )?(?:chief|president|ceo|cfo)|board of directors|steps? down|to retire|retirement of|succession|leadership transition)\b/i],
  ["regulation", /\b(?:lawsuit|litigation|antitrust|subpoena|investigation|probe|ftc|department of justice|doj|sec charges|european commission|regulators?|regulatory approval|court|ruling|verdict|settle(?:s|d|ment)|export (?:control|license|restriction)s?|tariffs?|fine[ds]?(?![- ]?tun))\b/i],
  ["partnership", /\b(?:(?:multi[- ]year|multibillion|definitive|strategic|supply|purchase|licensing|commercial|master) (?:agreement|contract|deal|partnership)|signs? (?:an? )?(?:agreement|contract|deal)|awarded (?:an? )?(?:\$[\d.,]+ ?(?:million|billion)? )?contract|(?:agreement|contract|deal|partnership|order)s? (?:worth|valued at|of) (?:up to |approximately |about )?\$[\d.,]+|\$[\d.,]+ ?(?:million|billion) (?:agreement|contract|deal|order|partnership))\b/i],
  ["product", /\b(?:launch(?:es|ed)?|unveil(?:s|ed)?|introduc(?:es|ed)|announc(?:es|ed)|debut(?:s|ed)?|ships?|shipping|begins? (?:volume )?production|now available|generally available|availability)\b.{0,80}\b(?:chips?|gpus?|cpus?|processors?|accelerators?|superchips?|servers?|supercomputers?|systems? on|rack(?:-scale)?|hbm\d*e?|dram|nand|ssds?|memory|switch(?:es)?|optical (?:module|interconnect|transceiver)s?|transceivers?|silicon|wafers?|xpus?|asics?|networking platform|ai factory)\b/i],
  ["capex", /\b(?:data cent(?:er|re)s?|factory|factories|fab|fabs|plant|manufacturing (?:facility|site|capacity)|new campus|capacity expansion|expand(?:s|ing)? (?:its )?(?:capacity|manufacturing|production)|gigawatts?|\d+(?:\.\d+)? ?gw|megawatts?|\d+ ?mw|capital (?:expenditure|investment)|invest(?:s|ing|ment of)? (?:\$|us\$|approximately \$|up to \$)[\d.,]+ ?(?:million|billion|trillion|bn|b|m)?)\b/i],
];

const EXCLUDE = new RegExp([
  // Consumer features and app updates
  String.raw`\b(?:google photos|youtube|gmail|chrome|android|pixel|family link|google maps|fitbit|nest|waze|gemini app|google search|search features?|new features?|feature drop|app updates?|tips|how to|shopping|holiday|gift guide|creators?|families|kids|parents|students|consumers?|for everyone|everyday)\b`,
  // Events, exhibitions, anniversaries, awards and rankings
  String.raw`\b(?:events?|conference|summit|webinar|expo|booth|keynote|hackathon|meetup|livestream|gtc|ces|computex|museum|exhibit(?:ion)?|showcase|festival|celebrat(?:es|ing|ion)|anniversary|\d+(?:th)? years? of|birthday|awards?|award[- ]winning|recogni[sz](?:ed|es|ion)|named (?:a|the) leader|leader in the|ranking|rankings|ranked|year in review|year-end (?:list|ranking)|top \d+|best of|wrapped|most (?:searched|watched|popular)|platinum|gold medal|clustermax|gartner|forrester|idc marketscape)\b`,
  // Research, technical and developer blogs; community and social-good stories
  String.raw`\b(?:research(?:ers)?|paper|study|studies|blog|developers?|tutorial|technique|benchmark(?:s|ing)?|dataset|open[- ]source|sdk|toolkit|cookbook|fine[- ]?tun(?:e|es|ed|ing)|best practices|case study|deep dive|explainer|kubernetes|cellgemma|foundation|google\.org|philanthrop\w*|non-?profit|charity|donat(?:es|ion)|scholarships?|stem|education|teachers|community|sustainability|volunteer)\b`,
  // Dec 18 (owner: Meta's 「豪州の未成年禁止措置で153万件超のアカウント削除」 is no investor news): platform policy, safety and moderation
  String.raw`\b(?:accounts? (?:removed|deleted|banned|suspended|taken down)|(?:remov|delet|suspend|ban)(?:es|ed|ing)? (?:over |more than |nearly |about )?[\d.,]+ ?(?:million |m )?(?:accounts|profiles|pages|posts)|content moderation|moderation|community standards|community notes|transparency report|integrity report|threat report|adversarial threat|enforcement report|minimum age|under[- ]1[3-8]s?|age (?:verification|assurance|limits?)|teens?|teen accounts|youth safety|online safety|scams?|scam centers?|fraudsters?|misinformation|disinformation|propaganda|influence operations?|election integrity|privacy (?:update|policy|center))\b`,
].join("|"), "i");

/** The words that decide: the source's English title, then the note's English title and summary. */
export function classifyAnnouncement(sourceTitle: string, title = "", summary = ""): NoteVerdict {
  const head = sourceTitle || title;
  // A results release or an M&A, buyback/dividend or management announcement is decided by its own title, even when it mentions an event.
  for (const [category, rule] of RULES.slice(0, 5)) if (rule.test(head)) return category;
  if (EXCLUDE.test(`${head} ${title}`)) return "exclude";
  const text = `${head} ${title} ${summary}`;
  for (const [category, rule] of RULES.slice(5)) if (rule.test(text)) return category;
  return null;
}

const fromKind: Partial<Record<ResearchEvent["kind"], NoteCategory>> = { earnings: "earnings", acquisition: "acquisition", partnership: "partnership", capacity: "capex", product: "product" };

/** The note's category, or null when the Research Note does not offer it. */
export function noteCategory(event: ResearchEvent): NoteCategory | null {
  // Only the company's own announcements: third-party posts (x-result-) and outside research are not offered.
  if (event.kind === "external-research" || event.id.startsWith("x-result-")) return null;
  if (event.noteRelevance === "not-relevant") return null;
  // Dec 19: a market-wide official release (FRB, Treasury, jobs report and CPI) carries the category the monitor gave its source, and
  // only such a category; the company rules never apply to it.
  if (isMarketWideSource(event.ticker)) {
    return (event.id.startsWith("ir-release-") || event.id.startsWith("macro-bls-")) && event.noteRelevance === "relevant"
      && event.noteCategory && marketWideCategories.includes(event.noteCategory) ? event.noteCategory : null;
  }
  if (event.id.startsWith("ir-result-")) {
    const verdict = classifyAnnouncement(event.sources[0]?.title ?? "", event.title.en, event.summary.en);
    if (verdict === "exclude") return null;
    if (verdict) return verdict;
    // Undecided by the rules: shown only after the model judged it relevant to the share price or results.
    return event.noteRelevance === "relevant" && event.noteCategory && noteCategories.includes(event.noteCategory) ? event.noteCategory : null;
  }
  // Dec 19: a release of a company with no issuer note carries the category its selection rule gave it.
  if (event.id.startsWith("ir-release-")) {
    // Dec 18: a release written before a rule that now excludes it (Meta's moderation statistics) is no longer offered.
    if (event.sources[0]?.title && classifyAnnouncement(event.sources[0].title) === "exclude") return null;
    return event.noteRelevance === "relevant" && event.noteCategory && noteCategories.includes(event.noteCategory)
      && !marketWideCategories.includes(event.noteCategory) ? event.noteCategory : null;
  }
  // Issuer results tables are earnings; a hand-checked record is offered only with its written note.
  if (event.id.startsWith("ir-flash-") || event.id.startsWith("ir-monthly-")) return "earnings";
  return curatedNotes[event.id] ? fromKind[event.kind] ?? null : null;
}

/**
 * Dec 19 (owner: 「決算は要らない」): an earnings note is never offered for picking: an issuer results table or monthly revenue
 * (ir-flash-, ir-monthly-), a release whose kind or category is earnings (results and guidance), or a hand-checked earnings record.
 * One a member saved before stays in their saved list and opens as before.
 */
export function isEarningsNote(event: ResearchEvent): boolean {
  return event.kind === "earnings" || noteCategory(event) === "earnings";
}

/** The article list: offered announcements only, at most two per company per day, chosen by the category order above. */
export function selectResearchNotes<T extends ResearchEvent>(events: T[]): (T & { noteCategory: NoteCategory })[] {
  // Dec 6 (owner): only an announcement whose article was written from its full text and passed the checks is offered. One whose text
  // was too thin, could not be read or failed the checks has none (scripts/research/research_note_article.py).
  const offered = events.flatMap(event => {
    const category = event.noteArticle && !isEarningsNote(event) ? noteCategory(event) : null;
    return category ? [{ ...event, noteCategory: category }] : [];
  });
  const kept = new Set<string>();
  const groups = new Map<string, typeof offered>();
  for (const event of offered) {
    const key = `${event.ticker}:${event.publishedOn}`;
    groups.set(key, [...(groups.get(key) ?? []), event]);
  }
  for (const group of groups.values()) {
    group.toSorted((a, b) => priority[a.noteCategory] - priority[b.noteCategory]).slice(0, MAX_NOTES_PER_COMPANY_DAY).forEach(event => kept.add(event.id));
  }
  return offered.filter(event => kept.has(event.id));
}
