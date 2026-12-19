import type { Copy, Language } from "./data";

/**
 * Market-wide official sources of the Research Note (owner, Dec 19: 「絶対に入れたほうがいい」): the Federal Reserve, the Treasury and
 * the jobs report / CPI. The monitor files their articles under these ids (scripts/research/research_note_selection.py MACRO_CATEGORIES),
 * which no listed ticker can be (a hyphenated MACRO- prefix). They are shown by the agency's name, never as a stock: no stock page link,
 * no price, no comparison.
 */
export const marketWideSources: Record<string, { short: Copy; name: Copy }> = {
  "MACRO-FED": { short: { ja: "FRB", en: "Fed" }, name: { ja: "米連邦準備制度理事会（FRB）", en: "Federal Reserve" } },
  "MACRO-UST": { short: { ja: "米財務省", en: "U.S. Treasury" }, name: { ja: "米財務省", en: "U.S. Department of the Treasury" } },
  "MACRO-BLS": { short: { ja: "米労働省", en: "U.S. Labor Dept." }, name: { ja: "米労働省 労働統計局（BLS）", en: "U.S. Bureau of Labor Statistics" } },
};

export const isMarketWideSource = (ticker: string) => Object.hasOwn(marketWideSources, ticker);

/** The short label a list card or filter chip shows: the agency for a market-wide source, else the ticker itself. */
export const noteSourceLabel = (ticker: string, lang: Language) => isMarketWideSource(ticker) ? marketWideSources[ticker].short[lang] : ticker;
