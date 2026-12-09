/** The watchlist's first showing (startup-followup, Dec 9: on a phone the page opened in several steps — outlines, then names with 「—」,
 * then prices and day charts, then logos). Once this device's lists are read, the rows keep their outlines until the first price answer
 * arrives (it usually left with the first HTML, lib/research/quote-startup.ts), at most ROW_HOLD_MS, so names, prices and charts come in
 * as one change. A failed answer counts as an answer: the rows then show 「—」 as before. */
export const ROW_HOLD_MS = 1_200;
export function rowsWaitForQuotes({ listsRead, count, quotesLoaded, holdOver }: { listsRead: boolean; count: number; quotesLoaded: boolean; holdOver: boolean }): boolean {
  return listsRead && count > 0 && !quotesLoaded && !holdOver;
}
