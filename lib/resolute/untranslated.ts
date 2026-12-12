/** External audit A2 (Dec 12): on an English page a RIZEL line still in Japanese (a story whose English line was not made) is left
 * out, as OwnerLineSay does for an edition line with no English. Japanese pages show their line as before. */
export const untranslatedLine = (text: string | undefined, locale: "ja" | "en") => locale === "en" && /[぀-ヿ㐀-鿿]/.test(text ?? "");
/** The quote is shown on this page: its title and reasons are all in the page's language. */
export const quoteShown = (quote: { title: string; reasons: string[] } | undefined, locale: "ja" | "en") =>
  !!quote && !!quote.title.trim() && !untranslatedLine(quote.title, locale) && !quote.reasons.some(text => untranslatedLine(text, locale));
type Copy = { title: string; content: string };
type Feedish<A extends { en: Copy }> = { articles: A[]; ownerLine?: { ja: string; en: string } };
/** The Shock Gauge feed for the English page (owner, Dec 12: never Japanese on an English page): a story whose English headline or
 * text is missing or still Japanese is left out there, and an edition line with no English is not shown. Japanese pages are unchanged. */
export function englishFeed<A extends { en: Copy }, F extends Feedish<A>>(feed: F): F {
  const articles = feed.articles.filter(a => a.en.title.trim() && !untranslatedLine(a.en.title, "en") && !untranslatedLine(a.en.content, "en"));
  const ownerLine = feed.ownerLine && untranslatedLine(feed.ownerLine.en, "en") ? { ...feed.ownerLine, en: "" } : feed.ownerLine;
  if (articles.length !== feed.articles.length && typeof console !== "undefined") console.warn(`[english] ${feed.articles.length - articles.length} Shock Gauge stories have no English and are not shown`);
  return { ...feed, articles, ...(ownerLine ? { ownerLine } : {}) };
}
