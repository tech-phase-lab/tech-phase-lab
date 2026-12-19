import type { Copy, ResearchEvent, ResearchNote } from "./data";
import { noteCategories, type NoteCategory } from "./research-note-selection.ts";
import { isMarketWideSource, marketWideSources } from "./market-wide-sources.ts";

/**
 * The Research Note articles the monitor wrote from each announcement's full text (scripts/research/research_note_article.py,
 * owner Dec 6), as the monitor's /research-notes feed (and the news feed's `researchNotes`). Checked again here; a malformed entry is
 * dropped, never shown.
 */
const ID = /^(?:ir-(?:result|flash|monthly|release)-\d{1,20}|macro-bls-\d{1,20}|[a-z0-9]+(?:-[a-z0-9]+){1,6})$/;
/** At most this many articles (the monitor serves its newest 60). */
export const MAX_RESEARCH_NOTES = 80;

/** Characters as the monitor counts them (Python len: code points). Dec 15: String.length counts a character outside the BMP (𠮷, an
 * emoji) twice, so an article the monitor passed at its limit was dropped here without a word. */
const chars = (text: string) => Array.from(text).length;

function copy(value: unknown, max: number): Copy | null {
  if (!value || typeof value !== "object") return null;
  const { ja, en } = value as Record<string, unknown>;
  if (typeof ja !== "string" || typeof en !== "string" || !ja.trim() || !en.trim() || chars(ja) > max || chars(en) > max * 3
    || /https?:\/\//i.test(ja + en) || (ja + en).includes("\0")) return null;
  return { ja, en };
}

function article(value: unknown): ResearchNote | null {
  if (!value || typeof value !== "object") return null;
  const a = value as Record<string, unknown>;
  const announced = copy(a.announced, 600), why = copy(a.why, 900);
  if (!announced || !why || !Array.isArray(a.numbers) || a.numbers.length < 1 || a.numbers.length > 4) return null;
  const numbers = a.numbers.map(item => {
    const n = item && typeof item === "object" ? item as Record<string, unknown> : {};
    const label = copy(n.label, 24), figure = copy(n.value, 40);
    return label && figure ? { label, value: figure } : null;
  });
  if (numbers.some(n => !n)) return null;
  return { announced, numbers: numbers as ResearchNote["numbers"], why };
}

export function parseResearchNotes(value: unknown): Record<string, ResearchNote> {
  const found: Record<string, ResearchNote> = {};
  if (!Array.isArray(value)) return found;
  for (const raw of value.slice(0, MAX_RESEARCH_NOTES)) {
    if (!raw || typeof raw !== "object") continue;
    const { id, article: written } = raw as Record<string, unknown>;
    if (typeof id !== "string" || !ID.test(id)) continue;
    const parsed = article(written);
    if (parsed) found[id] = parsed;
  }
  return found;
}

const KINDS = ["earnings", "acquisition", "partnership", "product"] as const;
const MEMORY = ["MU", "SKHY", "SNDK", "NVDA", "AMD", "ARM", "TSM", "ASML", "AMAT", "INTC", "AEHR"];
const CLOUD = ["NBIS", "IREN", "CRWV", "MSFT", "AMZN", "GOOGL", "META", "ORCL", "PLTR", "APP"];
const UNKNOWN: Copy = { ja: "記事に書かれていない点は、元の発表文でご確認ください。", en: "Check the original announcement for anything this article does not cover." };
const NEXT: Copy = { ja: "次の発表や決算で、今回の内容がどう示されるかを確認します。", en: "Check how later announcements or earnings reports follow up on this." };

function text(value: unknown, max: number): string | null {
  return typeof value === "string" && value.trim() && value.length <= max && !value.includes("\0") ? value : null;
}

function validDate(value: unknown): string | null {
  if (typeof value !== "string" || !/^\d{4}-\d{2}-\d{2}$/.test(value)) return null;
  const parsed = new Date(value);
  return Number.isFinite(parsed.getTime()) && parsed.toISOString().slice(0, 10) === value ? value : null;
}

function httpsUrl(value: unknown): string | null {
  const raw = text(value, 500);
  if (!raw) return null;
  try {
    const url = new URL(raw);
    return url.protocol === "https:" && !url.username && !url.password ? url.href : null;
  } catch { return null; }
}

/**
 * Dec 8 (owner: 「いろいろな記事から選べるぐらいにして」): each article carries its announcement's details (`event`), so the Research
 * Note offers it after the announcement has left the news feed's newest twenty. One event per article the page does not already list,
 * built only from those details and the checked article itself; an entry with anything missing or malformed is left out.
 */
export function researchNoteEvents(value: unknown): ResearchEvent[] {
  if (!Array.isArray(value)) return [];
  const events: ResearchEvent[] = [];
  for (const raw of value.slice(0, MAX_RESEARCH_NOTES)) {
    if (!raw || typeof raw !== "object") continue;
    const { id, article: written, event } = raw as Record<string, unknown>;
    // Only the monitor's own announcement ids: the hand-checked records are already listed with their own details.
    // Dec 19: also ir-release- (a release of a company whose releases reach no issuer note; scripts/research/research_note_article.py).
    // Dec 19: and macro-bls- (a jobs report or CPI release, scripts/research/research_note_article.py bls_releases).
    if (typeof id !== "string" || !/^(?:ir-(?:result|flash|monthly|release)|macro-bls)-\d{1,20}$/.test(id) || !event || typeof event !== "object") continue;
    const note = article(written);
    const e = event as Record<string, unknown>;
    const ticker = typeof e.ticker === "string" && /^[A-Z][A-Z0-9.-]{0,9}$/.test(e.ticker) ? e.ticker : null;
    const kind = KINDS.find(k => k === e.kind);
    const category = noteCategories.find(c => c === e.category) as NoteCategory | undefined;
    const title = copy(e.title, 400), summary = copy(e.summary, 400);
    const url = httpsUrl(e.url), publishedOn = validDate(e.publishedOn);
    const sourceTitle = text(e.sourceTitle, 500) ?? title?.en ?? null, publisher = text(e.publisher, 80) ?? (ticker ? `${ticker} IR` : null);
    if (!note || !ticker || !kind || !category || !title || !url || !publishedOn || !sourceTitle || !publisher) continue;
    // A market-wide release only under its own source id, and a company's only under a company ticker.
    const marketWide = isMarketWideSource(ticker);
    if (marketWide !== (id.startsWith("macro-bls-") || ticker.startsWith("MACRO-")) || (id.startsWith("macro-bls-") && ticker !== "MACRO-BLS")) continue;
    const lead = summary ?? note.announced;
    events.push({
      id, ticker, company: marketWide ? marketWideSources[ticker].name.en : ticker, category: MEMORY.includes(ticker) ? "memory" : CLOUD.includes(ticker) ? "cloud" : "other",
      kind, dateBasis: e.dateBasis === "detection" ? "detection" : "publication", publishedOn, reviewedOn: publishedOn,
      title, summary: lead, change: lead, interpretation: note.why, unknown: UNKNOWN, next: NEXT,
      facts: [{ text: note.announced, sourceIds: [id] }],
      sources: [{ id, url, title: sourceTitle, publisher, publishedOn, location: marketWide ? "Official release" : id.startsWith("ir-result-") || id.startsWith("ir-release-") ? "Company announcement" : "Company results release" }],
      metrics: [], noteRelevance: "relevant", noteCategory: category,
    });
  }
  return events;
}

/** Each event with its written article (also as its `note`), when the monitor has one. */
export function withNoteArticles<T extends ResearchEvent>(events: T[], articles: Record<string, ResearchNote>): T[] {
  return events.map(event => Object.hasOwn(articles, event.id) ? { ...event, noteArticle: articles[event.id], note: articles[event.id] } : event);
}
