import 'server-only';
import { buildPublicNews } from './public-news-response';
import type { InitialNewsSnapshot } from './general-news';
import { parseResultBriefs, resultEvents } from './market-results';
import { officialResultEvents } from './official-result-events';
import { readMonitorFeed } from './monitor-read';
import { memoByInput } from './shared-read';
import { parseResearchNotes, researchNoteEvents, withNoteArticles } from './research-note-articles';

/** The monitor's /research-notes answer: its newest 60 articles, about 6 kB each. */
const RESEARCH_NOTES_MAX_BYTES = 1_500_000;

// One derivation per shared monitor copy (it is never modified here): the home page renders it for every visitor.
const derive = memoByInput((payload: Record<string, unknown>) => {
  let issuerEvents: ReturnType<typeof officialResultEvents> = [];
  let numericalEvents: ReturnType<typeof resultEvents> = [];
  try { issuerEvents=officialResultEvents(payload.officialResearch); } catch { /* Hold invalid issuer notes only. */ }
  try { numericalEvents=resultEvents(parseResultBriefs(payload.resultBriefs)); } catch { /* Hold invalid flashes only. */ }
  let data: InitialNewsSnapshot['data'] | null = null;
  try { data = buildPublicNews(payload, { allowOriginalPreview: process.env.VERCEL_ENV === "preview" }); } catch { /* Client refresh reports/retries unavailable news. */ }
  return { issuerEvents, numericalEvents, data };
});

// Research Note articles written from each announcement's full text (owner, Dec 6). Dec 8: read from /research-notes, each with its
// announcement's details, so an article stays offered after its announcement leaves the news feed (the /news copy holds only the newest
// that fit that response). An announcement the news feed lists keeps its own details; the others are built from the article's.
// Dec 19: `savedOnly` holds the earnings articles written before earnings left the Research Note; they are read only so a member's saved
// copy still opens (selectResearchNotes never offers them).
const notesOf = memoByInput((feed: { notes?: unknown; savedOnly?: unknown }) => ({
  articles: { ...parseResearchNotes(feed.savedOnly), ...parseResearchNotes(feed.notes) },
  events: [...researchNoteEvents(feed.notes), ...researchNoteEvents(feed.savedOnly)],
}));

export async function loadLiveHomeNews() {
  const empty = { events: [] as ReturnType<typeof resultEvents>, news: null as InitialNewsSnapshot | null, articles: {} as ReturnType<typeof parseResearchNotes> };
  try {
    // Shared by every request this instance serves, with the last good copy when the monitor does not answer (lib/research/monitor-read.ts).
    const notesRead = readMonitorFeed('research-notes', RESEARCH_NOTES_MAX_BYTES, 5_000).then(raw => notesOf(raw as { notes?: unknown; savedOnly?: unknown })).catch(() => null);
    const payload = await readMonitorFeed('news', 500_000, 5_000) as Record<string, unknown>;
    const { issuerEvents, numericalEvents, data } = derive(payload);
    const notes = await notesRead;
    const articles = { ...parseResearchNotes(payload.researchNotes), ...notes?.articles };
    const listed = new Set([...issuerEvents, ...numericalEvents].map(event => event.id));
    const noteEvents = (notes?.events ?? []).filter(event => !listed.has(event.id));
    return { events: withNoteArticles([...issuerEvents, ...numericalEvents, ...noteEvents], articles), news: data ? { data, checkedAt: Date.now() } : null, articles };
  }catch{return empty;}
}

export async function loadLiveResultEvents() { return (await loadLiveHomeNews()).events; }
