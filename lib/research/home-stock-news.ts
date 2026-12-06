import type { Language } from "./data";
import { withoutTopicOnly, type CompanyWireItem } from "./company-wire.ts";
import { wireStories, type WireStory } from "./wire-stories.ts";
import { topicNoise, RELEASE_TICKERS, PRESS_RELEASE_WIRE, type TopicNoise } from "./topic-noise.ts";

/** Owner, Nov 15: the home's top band and its news list show the Stock News API stories (high-tech companies, and market news under
 * MKT), not the Tech Alerts (ハイテク速報) items. The monitor marks those rows with source "stocknews". */
export const STOCK_NEWS_SOURCE = "stocknews";

const JAPANESE = /[぀-ヿ㐀-鿿]/;

// The same feed object gives the same filtered object, so wireStories() keeps its per-feed answer.
const memo = new WeakMap<object, Record<string, CompanyWireItem[]>>();
/** Only the Stock News API rows of the company headline feed. */
export function stockNewsWire(wire: Record<string, CompanyWireItem[]>): Record<string, CompanyWireItem[]> {
  const cached = memo.get(wire);
  if (cached) return cached;
  const out: Record<string, CompanyWireItem[]> = {};
  for (const [ticker, list] of Object.entries(wire)) {
    const kept = list.filter(item => item.source === STOCK_NEWS_SOURCE);
    if (kept.length) out[ticker] = kept;
  }
  memo.set(wire, out);
  return out;
}

/** Owner, Dec 2 (「プレスリリースもほぼ取得しなくていい」): the press-release rule now lives in topicNoise, shared by 注目トピック and the
 * home. These names are kept for the home's callers. */
export { RELEASE_TICKERS as HOME_RELEASE_TICKERS, PRESS_RELEASE_WIRE };

export type HomeStockNoise = TopicNoise;
/** Why a Stock News API row stays off the home's top LIVE band and its news list: the same rules as 注目トピック (topicNoise), among them
 * TV shows and talk, and every press-release wire item except the megatech names' and the 22 watched stocks' own releases (owner,
 * Dec 2). ``tickers``: every company the row is filed under. */
export function homeStockNoise(titleEn: string, publisher: string, tickers: readonly string[]): HomeStockNoise | null {
  return topicNoise(titleEn, publisher, tickers);
}

const homeMemo = new WeakMap<object, Record<string, CompanyWireItem[]>>();
/** The Stock News API rows the home shows (band and list): stockNewsWire without homeStockNoise. A story filed under several companies
 * is judged with all of them, so an NVDA release also filed under a small company stays (under both). */
export function homeStockWire(wire: Record<string, CompanyWireItem[]>): Record<string, CompanyWireItem[]> {
  const cached = homeMemo.get(wire);
  if (cached) return cached;
  // Owner, Dec 6: the home keeps its 24 hours and ten rows per company; the rows only 注目トピック shows are left out.
  const stock = stockNewsWire(withoutTopicOnly(wire));
  const filedUnder = new Map<string, string[]>();
  for (const [ticker, list] of Object.entries(stock)) for (const item of list) filedUnder.set(item.url, [...(filedUnder.get(item.url) ?? []), ticker]);
  const out: Record<string, CompanyWireItem[]> = {};
  for (const [ticker, list] of Object.entries(stock)) {
    const kept = list.filter(item => !homeStockNoise(item.titleEn, item.publisher, filedUnder.get(item.url) ?? [ticker]));
    if (kept.length) out[ticker] = kept;
  }
  homeMemo.set(wire, out);
  return out;
}

/** The Stock News API stories for the home list, newest first, without homeStockNoise. The Japanese page lists Japanese headlines only. */
export function homeStockStories(wire: Record<string, CompanyWireItem[]>, lang: Language): WireStory[] {
  const stories = wireStories(homeStockWire(wire), lang);
  return lang === "ja" ? stories.filter(story => JAPANESE.test(story.title)) : stories;
}
