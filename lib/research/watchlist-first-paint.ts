import { STOCK_LOGOS } from "./stock-logos.ts";

/** The watchlist's first showing (startup-followup, Dec 9: on a phone the page opened in several steps — outlines, then names with 「—」,
 * then prices and day charts, then logos). Once this device's lists are read, the rows keep their outlines until the first price answer
 * arrives (it usually left with the first HTML, lib/research/quote-startup.ts, or with the touch on a watchlist link,
 * lib/research/watchlist-warm.ts) and the logo tiles of the first rows are loaded, at most ROW_HOLD_MS, so names, prices, day charts and
 * logos come in as one change. A failed answer counts as an answer: the rows then show 「—」 as before.
 * Speed-1209 (owner: 「空白→名前だけ→チャートと株価」): the limit was 1.2 s, shorter than a phone's first price answer for a long list, so
 * the names came first; it is now long enough for that answer, and the logos join the wait. */
export const ROW_HOLD_MS = 4_000;
/** The first rows whose logo tiles are waited for (those on a phone's first screen and a little more; the same count the HTML preloads). */
export const HELD_LOGOS = 12;
export function rowsWaitForQuotes({ listsRead, count, quotesLoaded, holdOver, logosReady = true }: { listsRead: boolean; count: number; quotesLoaded: boolean; holdOver: boolean; logosReady?: boolean }): boolean {
  return listsRead && count > 0 && (!quotesLoaded || !logosReady) && !holdOver;
}
/** The logo files the first rows wait for: only tickers that have a tile (app/research/watchlist/stock-logo.tsx draws the same files). */
export function heldLogoTickers(tickers: readonly string[], hasLogo: (ticker: string) => boolean = ticker => STOCK_LOGOS.has(ticker)): string[] {
  return tickers.slice(0, HELD_LOGOS).filter(hasLogo);
}
export const heldLogoSrc = (ticker: string) => `/logos/${encodeURIComponent(ticker)}.png`;
