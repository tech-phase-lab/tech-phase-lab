import 'server-only';
import { buildPublicNews } from './public-news-response';
import type { InitialNewsSnapshot } from './general-news';
import { parseResultBriefs, resultEvents } from './market-results';
import { officialResultEvents } from './official-result-events';
import { readMonitorFeed } from './monitor-read';
import { memoByInput } from './shared-read';
import { parseResearchNotes, withNoteArticles } from './research-note-articles';

// One derivation per shared monitor copy (it is never modified here): the home page renders it for every visitor.
const derive = memoByInput((payload: Record<string, unknown>) => {
  let issuerEvents: ReturnType<typeof officialResultEvents> = [];
  let numericalEvents: ReturnType<typeof resultEvents> = [];
  try { issuerEvents=officialResultEvents(payload.officialResearch); } catch { /* Hold invalid issuer notes only. */ }
  try { numericalEvents=resultEvents(parseResultBriefs(payload.resultBriefs)); } catch { /* Hold invalid flashes only. */ }
  let data: InitialNewsSnapshot['data'] | null = null;
  try { data = buildPublicNews(payload, { allowOriginalPreview: process.env.VERCEL_ENV === "preview" }); } catch { /* Client refresh reports/retries unavailable news. */ }
  // Research Note articles written from each announcement's full text (owner, Dec 6), for these events and the hand-checked ones.
  const articles = parseResearchNotes(payload.researchNotes);
  return { events: withNoteArticles([...issuerEvents, ...numericalEvents], articles), data, articles };
});

export async function loadLiveHomeNews() {
  const empty = { events: [] as ReturnType<typeof resultEvents>, news: null as InitialNewsSnapshot | null, articles: {} as ReturnType<typeof parseResearchNotes> };
  try {
    // Shared by every request this instance serves, with the last good copy when the monitor does not answer (lib/research/monitor-read.ts).
    const payload = await readMonitorFeed('news', 500_000, 5_000) as Record<string, unknown>;
    const { events, data, articles } = derive(payload);
    return { events, news: data ? { data, checkedAt: Date.now() } : null, articles };
  }catch{return empty;}
}

export async function loadLiveResultEvents() { return (await loadLiveHomeNews()).events; }
