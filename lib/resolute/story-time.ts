import { displayParts, formatDisplay, zoneLabel, type DisplayLang } from '../research/display-time.ts';
/** When a Shock Gauge story was published (owner, Dec 1: 「いつ発表されたニュースなのか書いてほしい。発表の時間は大事」): the article's
 * own publishedAt, in the site's zone (lib/research/display-time.ts): 「12/1(月) 05:42 JST」 in Japanese, "Dec 1, 3:42 PM ET" in
 * English. Null (nothing is shown) when the time is missing, not an exact instant (a date only), or not the news's own time: a story
 * the owner added carries the time it was added (addedArticle), never shown as the publication time. Pure, browser-safe. */
const EXACT = /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}/;
export function storyTime(publishedAt: unknown, lang: DisplayLang): string | null {
  if (typeof publishedAt !== 'string' || !EXACT.test(publishedAt) || !Number.isFinite(Date.parse(publishedAt))) return null;
  if (lang === 'en') return `${formatDisplay(publishedAt, 'en', { month: 'short', day: 'numeric', hour: 'numeric', minute: '2-digit', hour12: true })} ${zoneLabel('en')}`;
  const p = Object.fromEntries(displayParts(publishedAt, 'ja', { month: 'numeric', day: 'numeric', weekday: 'short', hour: '2-digit', minute: '2-digit', hourCycle: 'h23' }).map(x => [x.type, x.value]));
  return `${p.month}/${p.day}(${p.weekday}) ${p.hour}:${p.minute} ${zoneLabel('ja')}`;
}
/** The publication time of a published story, or null when it has none of its own (a story the owner added: picked by the owner
 * with no AI or rule judgement, see shock-candidates.mjs addedArticle). */
export function articleTime(article: { publishedAt?: unknown; pick?: { source: string } | null; judge?: unknown }, lang: DisplayLang): string | null {
  if (article.pick?.source === 'owner' && !article.judge) return null;
  return storyTime(article.publishedAt, lang);
}
