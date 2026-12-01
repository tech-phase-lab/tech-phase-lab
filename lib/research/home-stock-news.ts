import type { Language } from "./data";
import type { CompanyWireItem } from "./company-wire.ts";
import { wireStories, type WireStory } from "./wire-stories.ts";
import { topicNoise } from "./topic-noise.ts";
import releaseTickers from "./home-release-tickers.json" with { type: "json" };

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

/** The companies whose own press releases stay on the home (owner, Dec 1): the 22 watched and the 28 tracked companies
 * (providers.json), the megatech names, and (owner, Dec 1: 「シスコ、スーパーマイクロ、データドッグなどは普通に残すでしょ」) every large
 * U.S.-listed company the site already lists: the S&P 500 constituents plus the Nasdaq-100 and S&P 500 technology and semiconductor
 * members (value-check-universe.json `all`). Nothing is fetched for this; small caps stay out. The home loads only this compact ticker
 * list (about 3 KB; the 72 KB universe file stays off the page, owner: load speed): home-release-tickers.json, regenerated with
 * `node scripts/research/build-home-release-tickers.mjs` whenever those files change (a test checks it matches). */
export const HOME_RELEASE_TICKERS: ReadonlySet<string> = new Set(releaseTickers as string[]);

/** Press-release wires (owner, Dec 1: Business Wire, PR Newswire, GlobeNewswire, Accesswire and similar). */
export const PRESS_RELEASE_WIRE = /business ?wire|pr ?newswire|globe ?news ?wire|access ?(?:news)?wire|newsfile|thenewswire|einpresswire|ein presswire|newswire\.ca|cision|prweb|marketwired/i;

export type HomeStockNoise = ReturnType<typeof topicNoise> | "press-release";
/** Why a Stock News API row stays off the home's top LIVE band and its news list (owner, Dec 1, option 2: 「ホーム上部のニュースいらん記事
 * ばっかり」, Tradeweb's Indian bonds, IQM's Turkish quantum computer, a Nigerian refinery IPO and a Bloomberg TV clip about Jensen Huang):
 * - 注目トピック's own exclusions (topicNoise: TV shows and talk, small-cap wires, mining notices, conferences, promotions ...);
 * - a press-release wire's release that names none of HOME_RELEASE_TICKERS (an NVDA or Cisco release on Business Wire stays).
 * Everything else from the Stock News API stays, newest first. ``tickers``: every company the row is filed under. */
export function homeStockNoise(titleEn: string, publisher: string, tickers: readonly string[]): HomeStockNoise | null {
  const noise = topicNoise(titleEn, publisher, tickers);
  if (noise) return noise;
  if (PRESS_RELEASE_WIRE.test(publisher ?? "") && !tickers.some(ticker => HOME_RELEASE_TICKERS.has(ticker))) return "press-release";
  return null;
}

const homeMemo = new WeakMap<object, Record<string, CompanyWireItem[]>>();
/** The Stock News API rows the home shows (band and list): stockNewsWire without homeStockNoise. A story filed under several companies
 * is judged with all of them, so an NVDA release also filed under a small company stays (under both). */
export function homeStockWire(wire: Record<string, CompanyWireItem[]>): Record<string, CompanyWireItem[]> {
  const cached = homeMemo.get(wire);
  if (cached) return cached;
  const stock = stockNewsWire(wire);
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
