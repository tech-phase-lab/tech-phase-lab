import type { Language } from "./data";
import { FREE_OFFICIAL_PER_LANGUAGE, type GeneralNewsFeed, type OfficialUpdate } from "./general-news.ts";
import type { OriginalPreviewItem } from "./original-preview-news.ts";
import { listableOfficial } from "./official-listing.ts";
import { officialTime } from "./news-time.ts";
import { calendarDateKey, calendarEvents, dateOnlyEvents, selectCalendarEvents, selectDateOnlyEvents } from "./calendar.ts";
import type { PriceTarget } from "./price-targets.ts";
import { zoneFor } from "./display-time.ts";

/** The official stories the home list shows. The list and the TODAY count read
 * this one function, so the two cannot disagree. A story with no time stated
 * by its source is not listed (owner, Oct 10); earnings results live on the
 * calendar (owner, Oct 14). */
export function listedOfficialNews(data: GeneralNewsFeed | null, lang: Language): OfficialUpdate[] {
  return (data?.officialUpdates ?? []).filter(item => listableOfficial(item, lang));
}

/** The home 公式発表 tab (owner, Dec 16: 「FREEでも5件のほうがいいでしょ」): the official stories above plus, for a FREE reader, the
 * watched companies' newest official headlines the server added for this tab alone (`freeOfficial`, lib/research/tech-news-access.ts).
 * The server sends both languages' five, newest first; this language's five are the first five it lists. A story in both lists is
 * shown once. The 「すべて」 tab, the TODAY count and every other list read `listedOfficialNews` only. */
export function listedOfficialTabNews(data: GeneralNewsFeed | null, lang: Language): OfficialUpdate[] {
  if (!data?.freeOfficial?.length) return listedOfficialNews(data, lang);
  const ids = new Set<string>(), urls = new Set<string>();
  const five = data.freeOfficial.filter(item => listableOfficial(item, lang)).slice(0, FREE_OFFICIAL_PER_LANGUAGE);
  const merged = [...data.officialUpdates ?? [], ...five].filter(item => {
    if (ids.has(item.id) || urls.has(item.url)) return false;
    ids.add(item.id); urls.add(item.url); return true;
  });
  return listedOfficialNews({ ...data, officialUpdates: merged }, lang);
}

/** Test publications appear only once they carry a checked bilingual summary. */
export function listedOriginalPreviews(data: GeneralNewsFeed | null): OriginalPreviewItem[] {
  return (data?.originalPreviewItems ?? []).filter(item => "summary" in item && !!item.summary);
}

/** Today's date in the zone the screen uses for that figure. */
export function todayKey(now: number, zone: string) {
  return calendarDateKey(new Date(now).toISOString(), zone);
}

/** Stories published today (owner, Oct 14): today in Japan time on the Japanese site, in U.S. Eastern time on the
 * English site (owner, Nov 17). A story that states only a date counts when that date is today. */
export function countTodayNews(data: GeneralNewsFeed | null, lang: Language, now: number): number | null {
  if (!data) return null;
  const zone = zoneFor(lang);
  const today = todayKey(now, zone);
  const onToday = (at: string) => (/^\d{4}-\d{2}-\d{2}$/.test(at) ? at : calendarDateKey(at, zone)) === today;
  return listedOfficialNews(data, lang).filter(item => onToday(officialTime(item).at)).length
    + (data.items ?? []).filter(item => onToday(item.publishedAt)).length
    + (data.marketUpdates ?? []).filter(item => onToday(item.publishedAt)).length
    + listedOriginalPreviews(data).filter(item => onToday(item.previewPublishedAt)).length;
}

/** Today's earnings and economic events, counted from the same lists and the
 * same selectors as the calendar screen, in the zone that screen opens with. */
export function countTodayEvents(now: number, lang: Language): number {
  const zone = zoneFor(lang);
  const period = todayKey(now, zone);
  return selectCalendarEvents(calendarEvents, "all", period, now, zone).length
    + selectDateOnlyEvents(dateOnlyEvents, "all", period, now).length;
}

/** Target price changes posted today, in the zone the price target cards show. */
export function countTodayTargets(items: PriceTarget[] | null, lang: Language, now: number): number | null {
  if (!items) return null;
  const zone = zoneFor(lang);
  const today = todayKey(now, zone);
  return items.filter(item => calendarDateKey(item.publishedAt, zone) === today).length;
}
