import portfolioFile from "./pro-experience-samples/portfolio.json" with { type: "json" };

/** English names of the PRO feature tour's sample holdings (Dec 1 English review: the English tour showed ブロードコム and seven more
 * Japanese names). The holdings list shows them in English only for the sample; a member's own holdings keep the names they saved.
 * A file of its own, so the real portfolio page loads only this small sample file and none of the other samples. */
export const SAMPLE_HOLDING_NAMES_EN: Readonly<Record<string, string>> = Object.fromEntries(
  (portfolioFile as { holdings: { ticker: string; nameEn?: string }[] }).holdings.flatMap(h => h.nameEn ? [[h.ticker, h.nameEn]] : []),
);
