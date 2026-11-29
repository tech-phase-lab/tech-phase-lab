import subjects from "./company-subjects.json" with { type: "json" };

/** Owner, Nov 26 (「エヌビディア、ロンドンのキングスクロス拠点を拡大へ」 was listed under GOOGL): a company feed's search hit can be a story
 * about another company that only mentions this one in the article (the Google News query for GOOGL is "Alphabet Google"; King's Cross
 * is where Google's London offices are). PRO audit, Nov 29: the same happened with companies outside the roster and with market pieces
 * ("ON Semiconductor (ON) Receives a Rating Update" under MRVL, "Plug Power Jumps 12%…" under BE, "The Dow Jones Just Had Its Best Week…"
 * under AVGO). A search-feed headline is now kept under a company only when it names that company: one of its names in
 * lib/research/company-subjects.json, or its ticker written as a ticker ("(MRVL)", "$MRVL", "NASDAQ:MRVL"). The names are read by
 * scripts/research/company_wire.py too (off_subject), matched case-sensitively as whole words. Only rows from the search feeds (Google
 * News, Yahoo) are judged: the Stock News API files a story under the companies it is about. A ticker outside the roster is not judged. */
const SEARCH_FEEDS = new Set(["gnews", "yahoo"]);
const escape = (text: string) => text.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
const pattern = (names: readonly string[]) => new RegExp(`(?<![A-Za-z0-9])(?:${names.map(escape).join("|")})(?![A-Za-z0-9])`);
const OWN = new Map(Object.entries(subjects as Record<string, string[]>).map(([ticker, names]) => [ticker, pattern(names)]));
/** The ticker written as a ticker: "(MRVL)", "$MRVL", "NASDAQ: MRVL", "NYSE:BE". */
export const tickerNamed = (ticker: string, title: string) =>
  new RegExp(`(?:\\$|\\(\\s*|\\b(?:NASDAQ|Nasdaq|NYSE|NasdaqGS)\\s*:\\s*)${escape(ticker)}(?![A-Za-z0-9])`).test(title);
export function offSubject(ticker: string, title: string, source?: string) {
  if (!source || !SEARCH_FEEDS.has(source)) return false;
  const own = OWN.get(ticker);
  return !!own && !own.test(title) && !tickerNamed(ticker, title);
}
