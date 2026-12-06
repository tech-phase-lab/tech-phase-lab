import type { ResearchEvent } from "./data";
import { researchNoteArticle } from "./research-note-article.ts";
// The agreed evaluation sample remains public. New notes default to PRO analysis.
export function isPublicSample(id: string) { return id === "mu-q3-2026"; }
export function publicEvent(event: ResearchEvent): ResearchEvent {
  // The Research Note is FREE (owner, Dec 2): its article (what was announced, the key numbers, why it matters) is public.
  // Only that note leaves; the company pages' interpretation and analysis fields stay behind membership.
  const note = researchNoteArticle(event);
  if (isPublicSample(event.id)) return { ...event, note, locked: false };
  // Explicit allowlist: new analysis fields must never leak through object spread.
  return {
    id: event.id, ticker: event.ticker, company: event.company, category: event.category,
    kind: event.kind, ...(event.dateBasis ? { dateBasis: event.dateBasis } : {}), publishedOn: event.publishedOn, reviewedOn: event.reviewedOn,
    title: event.title, summary: event.summary, change: event.change, facts: event.facts,
    sources: event.sources, metrics: event.metrics, previous: event.previous,
    ...(event.noteRelevance ? { noteRelevance: event.noteRelevance } : {}), ...(event.noteCategory ? { noteCategory: event.noteCategory } : {}),
    note, ...(event.noteArticle ? { noteArticle: event.noteArticle } : {}),
    interpretation: { ja: "", en: "" }, unknown: { ja: "", en: "" }, next: { ja: "", en: "" }, locked: true,
  };
}
