import type { Copy, ResearchEvent, ResearchNote } from "./data";

/**
 * The Research Note articles the monitor wrote from each announcement's full text (scripts/research/research_note_article.py,
 * owner Dec 6), as the news feed's `researchNotes`. Checked again here; a malformed entry is dropped, never shown.
 */
const ID = /^(?:ir-(?:result|flash|monthly)-\d{1,20}|[a-z0-9]+(?:-[a-z0-9]+){1,6})$/;

function copy(value: unknown, max: number): Copy | null {
  if (!value || typeof value !== "object") return null;
  const { ja, en } = value as Record<string, unknown>;
  if (typeof ja !== "string" || typeof en !== "string" || !ja.trim() || !en.trim() || ja.length > max || en.length > max * 3
    || /https?:\/\//i.test(ja + en) || (ja + en).includes("\0")) return null;
  return { ja, en };
}

export function parseResearchNotes(value: unknown): Record<string, ResearchNote> {
  const found: Record<string, ResearchNote> = {};
  if (!Array.isArray(value)) return found;
  for (const raw of value.slice(0, 80)) {
    if (!raw || typeof raw !== "object") continue;
    const { id, article } = raw as Record<string, unknown>;
    if (typeof id !== "string" || !ID.test(id) || !article || typeof article !== "object") continue;
    const a = article as Record<string, unknown>;
    const announced = copy(a.announced, 600), why = copy(a.why, 900);
    if (!announced || !why || !Array.isArray(a.numbers) || a.numbers.length < 1 || a.numbers.length > 4) continue;
    const numbers = a.numbers.map(item => {
      const n = item && typeof item === "object" ? item as Record<string, unknown> : {};
      const label = copy(n.label, 24), figure = copy(n.value, 40);
      return label && figure ? { label, value: figure } : null;
    });
    if (numbers.some(n => !n)) continue;
    found[id] = { announced, numbers: numbers as ResearchNote["numbers"], why };
  }
  return found;
}

/** Each event with its written article (also as its `note`), when the monitor has one. */
export function withNoteArticles<T extends ResearchEvent>(events: T[], articles: Record<string, ResearchNote>): T[] {
  return events.map(event => Object.hasOwn(articles, event.id) ? { ...event, noteArticle: articles[event.id], note: articles[event.id] } : event);
}
