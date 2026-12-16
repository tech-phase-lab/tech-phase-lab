import type { Language } from "./data";
import type { OfficialUpdate } from "./general-news.ts";
import { isEarningsRelated } from "./earnings-results.ts";
import { informativeOfficial, shownInLanguage } from "./news-presentation.ts";
import { officialTime } from "./news-time.ts";

/** Whether the home list shows this official story in `lang`: a story with no time stated by its source is not listed (owner,
 * Oct 10), earnings results live on the calendar (owner, Oct 14), and a story without a checked Japanese headline is not listed in
 * Japanese. One rule for the list (lib/research/home-today.ts) and for the FREE 公式発表 choice (lib/research/tech-news-access.ts),
 * so the five FREE headlines are five the tab really shows. */
export function listableOfficial(item: OfficialUpdate, lang: Language): boolean {
  return informativeOfficial(item) && !isEarningsRelated(item) && officialTime(item).kind !== "observed" && shownInLanguage(item, lang);
}
