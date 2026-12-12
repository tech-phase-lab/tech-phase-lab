import { historyRange } from "./earnings-results-history.ts";
import type { ResultBrief } from "./market-results.ts";

/** The 速報 page's stored earnings results (owner, Dec 9: 「決算」 showed only the last seven days, the live feed's window). The same
 * stored results the calendar reads (/api/research/earnings-results?month=recent: the monitor's stored results and the SEC backfill, from
 * the first day of the month two months back), kept for two minutes per instance like that route's cache, so the news polls do not read
 * the monitor each time. The calendar and earnings figures are FREE (policy of Oct 25); FREE still sees the newest five rows (free-flash.ts). */
const FRESH_MS = 120_000;
/** A read that could not reach the monitor (the backfill only) is tried again sooner. */
const RETRY_MS = 15_000;

let kept: { at: number; complete: boolean; briefs: ResultBrief[] } | null = null;
let pending: Promise<ResultBrief[]> | null = null;

function refresh(now: number): Promise<ResultBrief[]> {
  pending ??= (async () => {
    try {
      const range = historyRange("recent", now);
      if (!range) return kept?.briefs ?? [];
      // Loaded on first use: the server-only monitor reader stays out of the route's other answers (and of its tests).
      const { loadEarningsHistory } = await import("./earnings-history-server");
      // The monthly sales reports too: 速報 lists them as its own 「月次売上」 rows (never under 「決算」).
      const { resultBriefs, complete } = await loadEarningsHistory(range, 5_000, { monthlySales: true });
      // A monitor outage never replaces a complete earlier answer with the backfill alone.
      if (complete || !kept?.complete) kept = { at: Date.now(), complete, briefs: resultBriefs.filter(brief => brief.kind === "earnings") };
      else kept = { ...kept, at: Date.now() - FRESH_MS + RETRY_MS };
      return kept.briefs;
    } catch {
      return kept?.briefs ?? [];
    } finally {
      pending = null;
    }
  })();
  return pending;
}

/** The stored results: the kept copy at once (refreshed in the background once it is older than two minutes); on the first call, the read
 * itself, waited for at most `waitMs` (null when it has not answered by then, so the news answer is never held up for long). */
export async function flashEarningsHistory(waitMs = 2_500, now = Date.now()): Promise<ResultBrief[] | null> {
  if (kept) {
    if (now - kept.at >= (kept.complete ? FRESH_MS : RETRY_MS)) void refresh(now);
    return kept.briefs;
  }
  let timer: ReturnType<typeof setTimeout> | undefined;
  const late = new Promise<null>(resolve => { timer = setTimeout(() => resolve(null), waitMs); });
  try {
    return await Promise.race([refresh(now), late]);
  } finally {
    clearTimeout(timer);
  }
}

/** Only the stored results the live feed does not carry already (it keeps the last seven days), so the poll stays small. */
export function historyBeyond(live: readonly ResultBrief[] | undefined, history: readonly ResultBrief[]): ResultBrief[] {
  const liveKeys = new Set((live ?? []).map(brief => `${brief.researchId}|${brief.url}`));
  return history.filter(brief => !liveKeys.has(`${brief.researchId}|${brief.url}`));
}
