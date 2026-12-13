import type { Language } from "./data";
import type { CompanyWireItem } from "./company-wire.ts";
import type { GeneralNewsFeed, GeneralNewsItem } from "./general-news.ts";
import { homeMarketNoise, stockNewsWire, STOCK_NEWS_SOURCE } from "./home-stock-news.ts";
import { topicNoise } from "./topic-noise.ts";
import { flashRows } from "./flash-rows.ts";
import { providers as watchedProviders } from "./intake.ts";
import { cleanTitle, lawFirmSolicitation, otcName, otcTicker, primaryTickers, similarStory, STORY_WINDOW_MS, storyCandidates, storyKey, storyWords, tickerLabel } from "./wire-stories.ts";

/** プラス / マイナス / 中立 (owner, Nov 15): mixed, neutral and uncertain all read as 中立. */
export type TopicImpact = "positive" | "negative" | "neutral";
export type TopicCard = { id: string; tickers: string; impact: TopicImpact; at: string; title: string; summary?: string; publisher: string; url: string;
  /** The one-line headline for the home's LIVE band, in the page's language, when one was made (not shown on the cards). */ short?: string };

const JAPANESE = /[぀-ヿ㐀-鿿]/;

export function topicImpact(impact: TopicImpact, ja: boolean) {
  if (impact === "positive") return ja ? "▲ プラス" : "▲ Positive";
  if (impact === "negative") return ja ? "▼ マイナス" : "▼ Negative";
  return ja ? "● 中立" : "● Neutral";
}

/** A reviewed article's impactLabel comes first; a story without one uses the Stock News API's sentiment; anything else is 中立. */
export function impactOf(label?: GeneralNewsItem["impactLabel"], sentiment?: CompanyWireItem["sentiment"]): TopicImpact {
  const value = label ?? sentiment;
  return value === "positive" || value === "negative" ? value : "neutral";
}

/** The line under the topics list (owner, Nov 15): the cards come from the Stock News API. */
export const topicCredit = (ja: boolean) => ja ? "提供：Stock News API" : "Source: Stock News API";

/** The summary is behind 「＋」 (owner, Nov 26): a card shows its headline only, and 「＋」 opens the summary under it (「−」 closes it).
 * A card without a summary has no 「＋」. The Japanese summary is at most SUMMARY_JA_MAX characters (the 80 to 100 characters agreed on
 * Nov 16), in whole sentences: a longer one keeps its leading sentences that fit, and one whose first sentence alone is too long is not
 * shown. */
export const SUMMARY_JA_MAX = 100;
export function fitSummary(summary: string, ja: boolean): string | undefined {
  const text = summary.trim();
  if (!text) return undefined;
  if (!ja || text.length <= SUMMARY_JA_MAX) return text;
  let kept = "";
  for (const sentence of text.match(/[^。！？]+[。！？]+[」』）)]*/g) ?? []) {
    if ((kept + sentence).length > SUMMARY_JA_MAX) break;
    kept += sentence;
  }
  return kept.trim() || undefined;
}
export const summaryToggle = (open: boolean, ja: boolean) => ({ text: open ? "−" : "＋",
  label: open ? (ja ? "要約を閉じる" : "Show less") : (ja ? "要約をすべて表示" : "Show the full summary") });

/** How reputable a publisher is, lower first (owner, Nov 15: of the same story from several publishers, the most reputable one's card
 * is kept). The international wire services and financial papers, then the company's own release, then the other national outlets,
 * then the technology and trade press, then everyone else. */
const PUBLISHER_TIERS = [
  /\breuters\b|\bbloomberg\b|associated press|^ap(?: news)?$|wall street journal|\bwsj\b|financial times/i,
  /business ?wire|pr ?newswire|globe ?news ?wire|access ?(?:news)?wire|newsfile/i,
  /\bcnbc\b|barron|market ?watch|new york times|\bcnn\b|fox business|business insider|guardian|sky ?news|nikkei|the information|new york post/i,
  /techcrunch|the verge|engadget|\bcnet\b|venturebeat|geekwire|fast company|digital trends|techxplore|pymnts|freightwaves|kitco|deadline|cheddar/i,
];
const PRESS_RELEASE_TIER = 1;
export function publisherRank(publisher: string) {
  const tier = PUBLISHER_TIERS.findIndex(pattern => pattern.test(publisher.trim()));
  return tier < 0 ? PUBLISHER_TIERS.length : tier;
}

// Words of an English headline for the same-story test: case, "$" and commas ignored, numbers kept whole, units and small words left
// out, other words cut to their first four letters so "fined" / "fines" and "Italy" / "Italian" count as the same word.
const SMALL = new Set("the and for with from that this its are was has have will into over after than more new how why what stock stocks shares share inc corp says say said amid about could would just now out up down by on in of to at as be is it".split(" "));
const UNITS = new Set("million billion trillion mln bln bn usd dollars dollar euros euro eur percent pct".split(" "));
function stems(title: string) {
  return new Set((title.normalize("NFKC").toLowerCase().replace(/[$€£¥,]/g, "").match(/\d+(?:\.\d+)?|[a-z]+/g) ?? [])
    .filter(word => /\d/.test(word) ? word.length > 1 : word.length > 2 && !SMALL.has(word) && !UNITS.has(word))
    .map(word => /\d/.test(word) ? word : word.slice(0, 4)));
}
/** Owner, Nov 15 (Meta's fine in Italy shown twice): two English headlines about the same company tell the same story when at least
 * three of their words match and those cover 60% of the shorter headline. Owner, Nov 26 (IQM's order from QAI shown twice, as a
 * partnership and as an order): five or more matching words that cover half of the shorter headline also tell the same story. */
export function sameTopic(a: string, b: string) {
  const x = stems(a), y = stems(b);
  let shared = 0;
  for (const word of x) if (y.has(word)) shared++;
  const share = shared / Math.min(x.size, y.size);
  return (shared >= 3 && share >= 0.6) || (shared >= 5 && share >= 0.5);
}

/** Owner, Dec 6: ハイテク速報 covers the 22 watched stocks; 注目トピック covers market news and every other large-cap tech stock. A story
 * filed under a watched company (GOOG counts as the watched GOOGL) is therefore not a topic card, even when it is also filed under
 * another company; the market stream's stories (MKT) stay. */
export const TOPIC_EXCLUDED: ReadonlySet<string> = new Set([...watchedProviders.map(provider => provider.ticker), "GOOG"]);
export const watchedTopic = (tickers: readonly string[]) => tickers.some(ticker => TOPIC_EXCLUDED.has(ticker));
/** Owner, Dec 13: 注目トピック, the home's LIVE band and the home's news list are one list (topicCards), and it carries the watched
 * companies' Stock News API stories too, except a story that is already in ハイテク速報 (alertsStory). Set to false to leave every
 * watched company's story out of all three (the Dec 6 rule). */
export const TOPICS_WITH_WATCHED = true;
/** The kinds of homeMarketNoise the one list leaves out (owner, Dec 13): columns and uncovered companies, not subject-less headlines. */
const LIST_MARKET_NOISE: ReadonlySet<string> = new Set(["column", "off-coverage"]);

type Entry = { card: TopicCard; tickers: string[]; titleEn: string; /** For homeMarketNoise. */ titleJa?: string | null; summaryEn?: string | null; key: string; words: Set<string>; time: number; rank: number; reviewed: boolean; /** Dec 5: the monitor's same-event key (CompanyWireItem.eventKey). */ event?: string;
  /** Audit Dec 8: the article has an English summary, the same on both pages (see better). */ summarized: boolean;
  /** Owner, Dec 13: the story is already in ハイテク速報 (CompanyWireItem.inAlerts, or a reviewed article about a watched company). */ inAlerts?: boolean;
  /** A row of the home's earlier window (not topicOnly): the home band and list showed it before Dec 13, so it stays (owner, Dec 13). */ onHome?: boolean };

/** The report that stands for a card of several. Audit Dec 8 (Tesla-SpaceX): it must be the same article on the Japanese and the English
 * page. It was chosen by whether the card had a summary in the page's language, and a Japanese summary is missing whenever it failed its
 * checks, so the Japanese page showed "Tesla-SpaceX Merger Collapses, Nvidia Crisis Deepens" (with its summary) where the English page
 * showed "Tesla-SpaceX Merger May Not Be Dead Yet: William Blair": the Japanese headline and summary of another article. The article's
 * English summary decides now, the same on both pages. */
function better(a: Entry, b: Entry) {
  return a.rank - b.rank || Number(b.reviewed) - Number(a.reviewed) || Number(b.summarized) - Number(a.summarized) || a.time - b.time;
}

/** Owner, Nov 26 (seven companies' quarterly results shown as one card): stories filed under different companies are two stories,
 * however alike their headlines read ("BuildDirect Reports Third Quarter 2026 Results" / "LICT Corporation Reports Third Quarter 2026
 * Results"). The market stream (MKT) names no company, so it is not counted. */
const companies = (entry: Pick<Entry, "tickers">) => entry.tickers.filter(ticker => ticker !== "MKT");

type Story = Pick<Entry, "tickers" | "titleEn" | "key" | "words" | "event">;
function sameStory(a: Story, b: Story) {
  const x = companies(a), y = companies(b);
  if (x.length && y.length && !x.some(ticker => y.includes(ticker))) return false;
  if (a.event && a.event === b.event) return true;
  if (a.key === b.key || similarStory(a.words, b.words)) return true;
  const shared = a.tickers.length ? a.tickers.some(ticker => b.tickers.includes(ticker)) : !b.tickers.length;
  return shared && sameTopic(a.titleEn, b.titleEn);
}

const summaryOf = (summary: string | null | undefined, ja: boolean) => summary ? fitSummary(summary, ja) : undefined;

/** A card's companies: an OTC line is shown by the company's name when known and otherwise left out (owner, Nov 26), each name once. */
const tickersOf = (tickers: readonly string[], ja: boolean) =>
  [...new Set(primaryTickers(tickers).filter(ticker => !otcTicker(ticker) || otcName(ticker, ja)).map(ticker => tickerLabel(ticker, ja)))].join(" · ");

/** The one news list (owner, Dec 13): 注目トピック's cards, and in the same order the home's news list and its LIVE band. Newest first (a
 * card of several reports at its newest report's time), without the watched companies' stories that ハイテク速報 already shows: the reviewed Stock News API articles (with their checked summaries) and the
 * Stock News API stories of the company headline feed (with the article's own summary when one was given and, on the Japanese page,
 * checked). The same article (same link) appears once, the reviewed one winning; the same story from several publishers (within 24
 * hours: the same headline, half the words shared, or for the same company the rule of sameTopic) appears once, as the most reputable
 * publisher's card (publisherRank), listing every company it names. The Japanese page shows Japanese headlines only; nothing is shown
 * without a publisher and an article link. */
export function topicCards(data: GeneralNewsFeed | null, wire: Record<string, CompanyWireItem[]>, lang: Language): TopicCard[] {
  return topicClusters(data, wire, lang).map(cluster => cluster.card);
}
/** topicCards with every article link each card stands for (its own and those of the reports joined into it). */
export function topicClusters(data: GeneralNewsFeed | null, wire: Record<string, CompanyWireItem[]>, lang: Language): { card: TopicCard; urls: string[] }[] {
  const ja = lang === "ja";
  const entries: Entry[] = [];
  const seen = new Set<string>();
  const add = (card: TopicCard, tickers: string[], titleEn: string, reviewed: boolean, summarized: boolean, extra: Pick<Entry, "event" | "inAlerts" | "onHome" | "titleJa" | "summaryEn">) => {
    const time = Date.parse(card.at);
    if (!Number.isFinite(time)) return;
    entries.push({ card, tickers, titleEn, key: storyKey(card.title), words: storyWords(titleEn), time, rank: publisherRank(card.publisher), reviewed, summarized,
      ...(extra.event ? { event: extra.event } : {}), ...(extra.inAlerts ? { inAlerts: true } : {}), ...(extra.onHome ? { onHome: true } : {}), titleJa: extra.titleJa, summaryEn: extra.summaryEn });
  };
  for (const item of data?.enabled ? data.items : []) {
    const title = ja ? item.shortTitleJa ?? item.summaryJa : item.shortTitleEn ?? item.title;
    const summary = summaryOf(ja ? item.summaryJa : item.summaryEn, ja);
    if (!title?.trim() || (ja && !JAPANESE.test(title)) || !item.url || !item.publisher.trim() || seen.has(item.url)
      // A law firm's shareholder solicitation is never a topic, from either feed (owner, Nov 15).
      || lawFirmSolicitation(item.title) || lawFirmSolicitation(title)) continue;
    seen.add(item.url);
    const short = ja ? item.pulseTitleJa ?? item.shortTitleJa : item.pulseTitleEn ?? item.shortTitleEn;
    // A reviewed article about a watched company is a ハイテク速報 row too (flashRows lists every one of them).
    add({ id: `news-${item.id}`, tickers: "", impact: impactOf(item.impactLabel), at: item.publishedAt, title,
      ...(summary && summary !== title ? { summary } : {}), publisher: item.publisher.trim(), url: item.url, ...(short ? { short } : {}) }, [...item.tickers], item.title, true, !!item.summaryEn,
      { inAlerts: watchedTopic(item.tickers), titleJa: item.shortTitleJa ?? item.summaryJa, summaryEn: item.summaryEn });
  }
  for (const { ticker, item, title } of storyCandidates(stockNewsWire(wire), lang)) {
    if ((ja && !JAPANESE.test(title)) || !item.url || !item.publisher.trim()) continue;
    const already = entries.find(entry => entry.card.url === item.url);
    if (already) { if (!already.tickers.includes(ticker)) already.tickers.push(ticker); if (item.inAlerts) already.inAlerts = true; if (!item.topicOnly) already.onHome = true; continue; }
    const summary = summaryOf(ja ? item.summaryJa : item.summaryEn, ja);
    const short = ja ? item.shortJa : item.shortEn;
    add({ id: `wire-${item.id}`, tickers: "", impact: impactOf(undefined, item.sentiment), at: item.publishedAt, title,
      ...(summary && summary !== title ? { summary } : {}), publisher: item.publisher.trim(), url: item.url, ...(short ? { short } : {}) }, [ticker], cleanTitle(item.titleEn), false, !!item.summaryEn,
      { event: item.eventKey, inAlerts: item.inAlerts, onHome: !item.topicOnly, titleJa: item.titleJa, summaryEn: item.summaryEn });
  }
  // Owner, Nov 26: routine notices, talk and promotions are not topics (topicNoise), judged with every company an article is filed under;
  // nor (owner, Dec 12, for all three places since Dec 13) a market row that is a column or about an uncovered company (homeMarketNoise).
  // Its third rule, a headline without a subject, is not applied: those are real market news (owner, Dec 13), now on the home too.
  // Owner, Dec 13: a watched company's story is kept unless ハイテク速報 already shows it (inAlerts; TOPICS_WITH_WATCHED); one the home
  // showed before Dec 13 (onHome) always stays, so nothing the three places showed is lost.
  const kept = entries.filter(entry => !(watchedTopic(entry.tickers) && !(TOPICS_WITH_WATCHED && (!entry.inAlerts || entry.onHome)))
    && !topicNoise(entry.titleEn, entry.card.publisher, entry.tickers) && !LIST_MARKET_NOISE.has(homeMarketNoise(entry.titleEn, entry.tickers, entry.titleJa, entry.summaryEn) ?? ""));
  kept.sort((a, b) => a.time - b.time);
  const clusters: { first: number; members: Entry[] }[] = [];
  for (const entry of kept) {
    const cluster = clusters.find(c => entry.time - c.first <= STORY_WINDOW_MS && c.members.some(member => sameStory(member, entry)));
    if (cluster) cluster.members.push(entry);
    else clusters.push({ first: entry.time, members: [entry] });
  }
  return clusters.map(({ members }) => {
    const best = [...members].sort(better)[0];
    // A company's own press release is not market news (owner, Nov 26: Freedom Gold's offering showed 「市場」): its card drops the
    // market stream's MKT label.
    const tickers = [...new Set([best, ...members].flatMap(member => member.tickers))].sort()
      .filter(ticker => ticker !== "MKT" || publisherRank(best.card.publisher) !== PRESS_RELEASE_TIER);
    // Owner, Dec 6 (follow-ups): a card that joins several reports of one story carries the newest report's time, so a story with a
    // newer report rises to the top. Before, it kept the earliest report's time and a follow-up never moved it.
    const newest = Math.max(...members.map(member => member.time));
    return { card: { ...best.card, tickers: tickersOf(tickers, ja), at: members.length > 1 ? new Date(newest).toISOString() : best.card.at },
      urls: members.map(member => member.card.url) };
  }).sort((a, b) => Date.parse(b.card.at) - Date.parse(a.card.at));
}

/** Owner, Dec 13: marks (inAlerts) every Stock News API row of a watched company whose story ハイテク速報 already shows from another source:
 * the full ハイテク速報 list (every viewer gets the same marks, so 注目トピック and the home are the same for FREE and PRO), that is the
 * watched companies' Yahoo Finance and Google News headlines and the news feed's rows (official updates, reviewed articles, analyst
 * actions). Same story: the rules of sameStory (the monitor's same-event key, the same headline, shared words), within 24 hours, or
 * the same link. Every row of a marked article is marked, whatever company it is filed under. Only the mark is added: no ハイテク速報
 * content travels with it. */
export function markAlertsDuplicates(wire: Record<string, CompanyWireItem[]>, feed: Partial<GeneralNewsFeed> | null): Record<string, CompanyWireItem[]> {
  const alerts: (Story & { time: number; url?: string })[] = [];
  const other: Record<string, CompanyWireItem[]> = {};
  for (const [ticker, list] of Object.entries(wire)) {
    if (!TOPIC_EXCLUDED.has(ticker)) continue;
    const kept = list.filter(item => item.source !== STOCK_NEWS_SOURCE && !item.topicOnly);
    if (kept.length) other[ticker] = kept;
  }
  const story = (tickers: readonly string[], titleEn: string, time: number, url?: string, event?: string) => ({ tickers: tickers.map(ticker => ticker === "GOOG" ? "GOOGL" : ticker),
    titleEn, key: storyKey(titleEn), words: storyWords(titleEn), time, ...(url ? { url } : {}), ...(event ? { event } : {}) });
  for (const { ticker, item } of storyCandidates(other, "en")) alerts.push(story([ticker], cleanTitle(item.titleEn), Date.parse(item.publishedAt), item.url, item.eventKey));
  for (const row of flashRows(feed, {}, "en")) {
    if (row.kind !== "news") continue;
    const time = Date.parse(row.timeKind === "date" ? `${row.at}T12:00:00Z` : row.at);
    if (Number.isFinite(time)) alerts.push(story(row.tickers, row.title, time, row.url));
  }
  for (const item of feed?.items ?? []) if (watchedTopic(item.tickers)) alerts.push(story(item.tickers, item.title, Date.parse(item.publishedAt), item.url));
  for (const item of feed?.officialUpdates ?? []) if (watchedTopic(item.tickers)) alerts.push(story(item.tickers, item.title, Date.parse(item.publishedAt ?? item.observedAt), item.url));
  const filedUnder = new Map<string, string[]>();
  for (const [ticker, list] of Object.entries(wire)) for (const item of list) filedUnder.set(item.url, [...(filedUnder.get(item.url) ?? []), ticker]);
  const marked = new Set<string>();
  for (const list of Object.values(wire)) for (const item of list) {
    const tickers = filedUnder.get(item.url) ?? [];
    if (item.source !== STOCK_NEWS_SOURCE || marked.has(item.url) || !watchedTopic(tickers)) continue;
    const time = Date.parse(item.publishedAt);
    const own = story(tickers, cleanTitle(item.titleEn), time, item.url, item.eventKey);
    if (alerts.some(alert => alert.url === item.url || (Math.abs(alert.time - time) <= STORY_WINDOW_MS && sameStory(own, alert)))) marked.add(item.url);
  }
  if (!marked.size) return wire;
  return Object.fromEntries(Object.entries(wire).map(([ticker, list]) => [ticker, list.map(item => marked.has(item.url) && item.source === STOCK_NEWS_SOURCE ? { ...item, inAlerts: true as const } : item)]));
}
