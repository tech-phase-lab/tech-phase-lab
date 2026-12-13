import { NEWS_BRIEF_TITLE_SUFFIXES, type GeneralNewsFeed } from "./general-news.ts";
import type { Language } from "./data";
import { marketNewsBody, marketNewsDisplay } from "./market-news-display.ts";
import { officialPulseHeadlineJa } from "./official-news-ja.ts";
import { isEarningsRelated } from "./earnings-results.ts";
import { informativeOfficial, officialNewsDisplay, shownInLanguage } from "./news-presentation.ts";
import { NEWS_MAX_AGE_MS, clockTime, officialTime } from "./news-time.ts";
import type { CompanyWireItem } from "./company-wire.ts";
import { tickerLabel, wireStories } from "./wire-stories.ts";
import { officialPulseHeadlines, marketPulseHeadlines, generalPulseHeadlines } from "./news-pulse-headline.ts";
import { topicCards } from "./topics.ts";

const JAPANESE = /[\u3040-\u30ff\u3400-\u9fff]/;

/** The strip shows news only: an item without a confirmed publication time,
 * or one published more than three days ago, stays out (owner, Oct 8). */
export function freshPulseItems<T extends { at: string; kind: string }>(items: T[], now: number) {
  return items.filter(item => {
    const age = now - Date.parse(item.kind === "date" ? `${item.at}T23:59:59Z` : item.at);
    return item.kind !== "observed" && Number.isFinite(age) && age < NEWS_MAX_AGE_MS;
  });
}

/** Use the published feed shared with the home news list, including market updates. */
export function newsPulseItems(feed: GeneralNewsFeed | undefined, lang: Language, now?: number, wire: Record<string, CompanyWireItem[]> = {}, limit = 5) {
  const ja = lang === "ja";
  return [
    // Placeholders awaiting checked copy stay in the news list only.
    ...(feed?.officialUpdates ?? []).filter(item => informativeOfficial(item) && !isEarningsRelated(item) && !item.pendingResearch && shownInLanguage(item, lang)).map(item => {
      const display = officialNewsDisplay(item, lang);
      const compactTitle = ja ? officialPulseHeadlineJa(item.url) ?? item.pulseTitleJa ?? item.shortTitleJa : item.pulseTitleEn ?? item.shortTitleEn;
      const suffix = NEWS_BRIEF_TITLE_SUFFIXES[lang];
      const shortTitle = item.brief && compactTitle?.endsWith(suffix) ? compactTitle.slice(0, -suffix.length) : compactTitle;
      return { id: `official-${item.id}`, ticker: display.label, title: display.title, body: display.body ? `${display.title}\n\n${display.body}` : display.title,
        shortTitle, headlines: officialPulseHeadlines(item, lang, display.title, shortTitle),
        url: item.url, ...officialTime(item), observedAt: item.observedAt as string | undefined };
    }),
    ...(feed?.marketUpdates ?? []).map(item => {
      const display = marketNewsDisplay(item, lang);
      return { headlines: marketPulseHeadlines(item, lang, display.title, ja ? item.pulseTitleJa ?? item.shortTitleJa : item.pulseTitleEn ?? item.shortTitleEn), id: `market-${item.id}`, ticker: display.label, title: display.title, body: marketNewsBody(item, lang) ?? display.title, shortTitle: display.title !== (ja ? item.titleJa : item.titleEn) ? display.title : ja ? item.shortTitleJa : item.shortTitleEn, url: item.url, at: item.publishedAt, kind: "published" as const };
    }),
    // Analyst ratings and price targets stay out of the strip: a one-line
    // "upgrade" without the old and new target says nothing (owner, Oct 7).
    // Test publications that carry a checked bilingual summary.
    ...(feed?.originalPreviewItems ?? []).flatMap(item => "summary" in item && item.summary ? [{
      id: `preview-${item.id}`, ticker: item.sourceName, title: ja ? item.summary.titleJa : item.summary.titleEn,
      headlines: [...new Set([ja ? item.pulseTitleJa : item.pulseTitleEn, ja ? item.summary.titleJa : item.summary.titleEn]
        .filter((value): value is string => !!value))],
      body: ja ? item.summary.bodyJa : item.summary.bodyEn, shortTitle: ja ? item.pulseTitleJa : item.pulseTitleEn,
      url: item.sourceUrl, at: item.sourcePublishedAt ?? item.previewPublishedAt, kind: "published" as const }] : []),
    ...(feed?.items ?? []).map(item => ({ headlines: generalPulseHeadlines(item.tickers, lang, ja ? item.summaryJa : item.title, ja ? item.pulseTitleJa ?? item.shortTitleJa : item.pulseTitleEn ?? item.shortTitleEn), id: item.id, ticker: item.tickers.join(" · "), title: ja ? item.summaryJa : item.title, body: ja ? item.summaryJa : item.summaryEn, shortTitle: ja ? item.shortTitleJa : item.shortTitleEn, url: item.url, at: item.publishedAt, kind: "published" as const })),
    // Company headlines from Yahoo Finance and Google News, the same ones the Alerts page lists
    // (owner, Oct 15: the strip hardly moved). Only the 22 watched companies, in the shown language.
    ...wireStories(wire, lang).map(story => ({ id: `wire-${story.id}`, ticker: story.tickers.map(ticker => tickerLabel(ticker, lang === "ja")).join(" · "), title: story.title, body: story.title, shortTitle: story.title, headlines: [story.short, story.title].filter((value): value is string => !!value), url: story.url, at: story.at, kind: "published" as const, observedAt: undefined as string | undefined })),
  ].map(item => ({ ...item, shortTitle: item.shortTitle ?? item.title, summary: item.headlines[0] }))
    // The strip is a one-line Japanese summary; an item still awaiting its
    // reviewed translation stays in the news list below (in its original) only.
    .filter(item => !ja || JAPANESE.test(item.title))
    // Drop what the strip will not show (no confirmed publication time, older
    // than three days) BEFORE taking the newest five. Otherwise such items sat in
    // the top five by time seen, were removed afterwards, and left the strip
    // with old items or none (owner, Oct 9: the 21:44 story never reached it).
    .filter(item => now === undefined || freshPulseItems([item], now).length > 0)
    .sort((a, b) => shownAt(b) - shownAt(a)).slice(0, limit);
}

/** The home band (owner, Nov 15): the Stock News API stories only, never the Tech Alerts (ハイテク速報) items. Owner, Dec 13: the band,
 * the home's news list and 注目トピック are one list: topicCards, in its order (newest first), the band taking from the top. `feed` gives
 * the reviewed Stock News API articles, as on 注目トピック. `shows` is kept for the callers. */
export function homePulseItems(feed: GeneralNewsFeed | undefined, lang: Language, now?: number, wire: Record<string, CompanyWireItem[]> = {}, limit = 5,
  shows: (items: ReturnType<typeof newsPulseItems>) => boolean = items => items.length > 0) {
  void shows;
  const ja = lang === "ja";
  return topicCards(feed ?? null, wire, lang).map(card => {
    const headlines = [...new Set([card.short, card.title].filter((value): value is string => !!value))];
    return { id: card.id, ticker: card.tickers, title: card.title, body: card.title, shortTitle: card.short ?? card.title, headlines, url: card.url, at: card.at,
      kind: "published" as const, observedAt: undefined as string | undefined, summary: headlines[0] };
  }).filter(item => (!ja || JAPANESE.test(item.title)) && (now === undefined || freshPulseItems([item], now).length > 0)).slice(0, limit);
}

/** The instant the strip shows for an item (a date-only release seen the same
 * day shows that clock), so the strip runs newest first as displayed (owner, Oct 9). */
function shownAt(item: { at: string; kind: string; observedAt?: string }) {
  const time = clockTime(item.at, item.kind, item.observedAt);
  return Date.parse(time.kind === "date" ? `${time.at}T00:00:00Z` : time.at);
}
