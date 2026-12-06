import { isGroupFilter, type GroupFilter } from "./theme-definitions.ts";

/**
 * The way back from a stock to Theme Ranking (owner, Dec 6: a stock opened from Theme Ranking had no way back).
 * The genre picked on the ranking travels in the links (?group=) so the back link opens the ranking with the same genre.
 * "all" (the ranking's default) is left out of the address.
 */
const withGroup = (path: string, group: GroupFilter, separator: "?" | "&") => group === "all" ? path : `${path}${separator}group=${encodeURIComponent(group)}`;

/** The genre in an address's query (`?group=tech`); anything unknown reads as "all". */
export function themeGroupParam(search: string): GroupFilter {
  const value = new URLSearchParams(search).get("group");
  return value && isGroupFilter(value) ? value : "all";
}
/** Theme Ranking with the genre selected. */
export const themeRankingHref = (group: GroupFilter) => withGroup("/research/themes", group, "?");
/** A theme's page, opened from the ranking with this genre picked. */
export const themeDetailHref = (id: string, group: GroupFilter) => withGroup(`/research/themes/${encodeURIComponent(id)}`, group, "?");
/** A stock in a theme: the stock's page as before (/research/stocks?q=), marked as opened from Theme Ranking. */
export const themeStockHref = (ticker: string, group: GroupFilter) => withGroup(`/research/stocks?q=${encodeURIComponent(ticker)}&from=themes`, group, "&");
/** The back link's address on the stock's page, only when the visitor came from Theme Ranking (from=themes); otherwise null. */
export function themeReturnHref(search: string): string | null {
  return new URLSearchParams(search).get("from") === "themes" ? themeRankingHref(themeGroupParam(search)) : null;
}
