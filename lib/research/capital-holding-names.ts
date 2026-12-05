/** 資本マップ: the holding names the screen shows. The 13F filings write issuers in SEC capitals and abbreviations ("AMERICAN EXPRESS CO",
 * "OCCIDENTAL PETE CORP", "NEW YORK TIMES CO MTN BE"); the reader sees the company's usual name (pre-launch QA, Dec 5). Server only, applied
 * when the portfolios are loaded; the reported data files stay as filed. A name already in mixed case is kept as it is.
 *   1. a holding with a ticker takes the site's display name for that ticker (company-display-names.ts);
 *   2. otherwise the SEC abbreviations are written out, the legal and filing tags at the end are dropped, and the words are title-cased. */
import { companyDisplayName } from "./company-display-names.ts";

/** SEC abbreviations in 13F issuer names, written out. */
const WORDS: Record<string, string> = {
  HLDGS: "Holdings", HLDG: "Holding", INTL: "International", FINL: "Financial", PETE: "Petroleum", MNG: "Mining", UTILS: "Utilities",
  ENTMT: "Entertainment", TR: "Trust", CAP: "Capital", GRP: "Group", SVCS: "Services", SYS: "Systems", TECHNOLOGIE: "Technologies",
  PHARMACEUTICA: "Pharmaceuticals", THERAPEUT: "Therapeutics", COMMUNICATIO: "Communications", BANCORPORATION: "Bancorporation",
  MGMT: "Management", INVT: "Investment", INVTS: "Investments", PPTYS: "Properties", RLTY: "Realty", RES: "Resources", AMER: "America",
  NATL: "National", MTRS: "Motors", LABS: "Labs", SOLUTIONS: "Solutions", INDS: "Industries", EQ: "Equity", FD: "Fund", DIV: "Dividend",
  NEW: "New", STR: "Street", PAC: "Pacific", GEN: "General", ELEC: "Electric", ISHARES: "iShares", SIRIUSXM: "SiriusXM", MACYS: "Macy's",
  OF: "of", AND: "and", THE: "The", FOR: "for",
};
/** Acronyms and brands that stay as they are written. */
const KEEP = new Set(["ETF", "US", "USA", "U.S.", "S&P", "MSCI", "ESG", "AI", "REIT", "SPDR", "PLC", "NV", "II", "III", "IV", "LP", "AT&T", "IBM", "HP", "3M", "UBS", "BP", "ING", "ASML", "NXP", "CSX", "AMC", "DR", "CVS", "JPMORGAN"]);
/** Legal and filing tags at the end of an issuer name (company form, note series, state of incorporation, share class). */
const TAIL = /\s+(?:CO|CORP|CORPORATION|INC|INCORPORATED|LTD|LIMITED|PLC|SPA|S\s?A|AG|SE|NV|N\s?V|LLC|L\s?P|MTN|BE|NEW|DEL|COM|IN|I|CL\s+[A-Z]|CLASS\s+[A-Z]|\/[A-Z]{2,4}\/?)\.?$/;

const titleWord = (word: string) => {
  if (word in WORDS) return WORDS[word];
  if (KEEP.has(word) || !/[A-Z]/.test(word)) return word;
  if (/^[A-Z]{1,3}$/.test(word)) return word; // short codes ("ARK", "FT", "A") stay in capitals
  return word.replace(/[A-Z][A-Z'.]*/g, part => part[0] + part.slice(1).toLowerCase());
};

/** A 13F issuer name in SEC capitals, written the usual way: "OCCIDENTAL PETE CORP" → "Occidental Petroleum". */
export function capitalIssuerName(raw: string): string {
  const name = raw.normalize("NFKC").replace(/\s+/g, " ").trim();
  if (!name || /[a-z]/.test(name)) return name;
  let core = name;
  for (let previous = ""; previous !== core;) { previous = core; core = core.replace(TAIL, "").replace(/[,.]$/, "").trim(); }
  // A name the filing cut at 28 characters ends in a stray letter of "TRUST": "… ETF T".
  core = core.replace(/\sETF T$/, " ETF TR");
  const words = (core || name).split(" ").map(titleWord);
  return words.map((word, index) => index === 0 && (word === "of" || word === "and" || word === "for") ? word[0].toUpperCase() + word.slice(1) : word).join(" ");
}

/** The name a holding row shows: the ticker's display name where the holding has one, else the written-out issuer name. */
export function capitalHoldingName(name: string, ticker?: string | null): string {
  if (/[a-z]/.test(name)) return name;
  if (ticker) {
    const shown = companyDisplayName(ticker, capitalIssuerName(name)).en;
    if (shown && shown !== ticker) return shown;
  }
  return capitalIssuerName(name);
}
