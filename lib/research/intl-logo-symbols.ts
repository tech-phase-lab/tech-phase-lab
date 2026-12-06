/** Logos for Capital Map holdings listed outside the U.S. (owner, Dec 6: 「間違ってるなら全て訂正で」 — no other company's logo, and the
 * correct one wherever the company can be identified). An ACWI row names its exchange and its local ticker
 * ("acwi:Taiwan Stock Exchange:2330:…", scripts/capital-map/import-acwi.py). The exchange plus the local code identifies one listing, so the
 * logo is keyed by that exchange-qualified symbol ("2330.TW", "7203.T", "TSCO.L") — the symbol the logo source uses for that listing — and is
 * kept apart from the U.S. tiles: public/logos/intl/<SYMBOL>.png, listed in INTL_LOGOS (lib/research/intl-logos.ts, written by
 * scripts/logos/normalize_logos.py through scripts/logos/intl_logos.mts). London "TSCO" can therefore never show Tractor Supply's tile.
 * An exchange missing here, or a listing with no tile (no source image, or one rejected by eye: NOT_LOGOS in normalize_logos.py), keeps its
 * letters. Every tile was checked by eye against the holding's name (Dec 6). */
const SUFFIX: Record<string, string> = {
  "Tokyo Stock Exchange": "T",
  "Hong Kong Exchanges And Clearing Ltd": "HK",
  "National Stock Exchange Of India": "NS",
  "Bse Ltd": "BO",
  "Shanghai Stock Exchange": "SS",
  "Shenzhen Stock Exchange": "SZ",
  "Toronto Stock Exchange": "TO",
  "Korea Exchange (Stock Market)": "KS",
  "Korea Exchange (Kosdaq)": "KQ",
  "Taiwan Stock Exchange": "TW",
  "Gretai Securities Market": "TWO",
  "London Stock Exchange": "L",
  "Nyse Euronext - Euronext Paris": "PA",
  "Euronext Amsterdam": "AS",
  "Nyse Euronext - Euronext Brussels": "BR",
  "Nyse Euronext - Euronext Lisbon": "LS",
  "Xetra": "DE",
  "Deutsche Boerse Xetra": "DE",
  "Asx - All Markets": "AX",
  "SIX Swiss Exchange": "SW",
  "Nasdaq Omx Nordic": "ST",
  "Omx Nordic Exchange Copenhagen A/S": "CO",
  "Nasdaq Omx Helsinki Ltd.": "HE",
  "Oslo Bors Asa": "OL",
  "XBSP": "SA",
  "Saudi Stock Exchange": "SR",
  "Johannesburg Stock Exchange": "JO",
  "Borsa Italiana": "MI",
  "Bolsa De Madrid": "MC",
  "Bolsa Mexicana De Valores": "MX",
  "Bursa Malaysia": "KL",
  "Warsaw Stock Exchange/Equities/Main Market": "WA",
  "Singapore Exchange": "SI",
  "Tel Aviv Stock Exchange": "TA",
  "Stock Exchange Of Thailand": "BK",
  "Istanbul Stock Exchange": "IS",
  "Athens Exchange S.A. Cash Market": "AT",
  "Qatar Exchange": "QA",
  "Indonesia Stock Exchange": "JK",
  "Santiago Stock Exchange": "SN",
  "Philippine Stock Exchange Inc.": "PS",
  "Kuwait Stock Exchange": "KW",
  "Wiener Boerse Ag": "VI",
  "Irish Stock Exchange - All Market": "IR",
  "New Zealand Exchange Ltd": "NZ",
  "Budapest Stock Exchange": "BD",
  "Bolsa De Valores De Colombia": "CL",
  "Prague Stock Exchange": "PR",
  "Egyptian Exchange": "CA",
};

/** The local code in the form the logo source uses: Hong Kong pads to four digits ("700" → "0700"); a share class written with a space or a
 * dot becomes a hyphen ("NOVO B" → "NOVO-B", "BBD.B" → "BBD-B"); the index provider's market marks are dropped ("RR." London, "DELTA.R"
 * Thai NVDR, "BIMAS.E" Istanbul, "WALMEX*" Mexico). */
function localCode(suffix: string, ticker: string): string | null {
  let code = ticker.trim().toUpperCase();
  if (suffix === "BK") code = code.replace(/\.R$/, "");
  if (suffix === "IS") code = code.replace(/\.E$/, "");
  code = code.replace(/\*$/, "").replace(/\.$/, "").replace(/[ .]+/g, "-");
  if (suffix === "HK" && /^\d{1,4}$/.test(code)) code = code.padStart(4, "0");
  return /^[A-Z0-9][A-Z0-9&\-]{0,19}$/.test(code) ? code : null;
}

/** "acwi:<exchange>:<ticker>:<name>" → the exchange-qualified symbol ("2330.TW"), or null (a U.S. listing, or an exchange not mapped). */
export function intlLogoSymbol(securityId: string): string | null {
  if (!securityId.startsWith("acwi:")) return null;
  const [, exchange, ticker] = securityId.split(":");
  const suffix = SUFFIX[exchange ?? ""];
  if (!suffix || !ticker) return null;
  const code = localCode(suffix, ticker);
  return code ? `${code}.${suffix}` : null;
}

export const intlLogoSrc = (symbol: string) => `/logos/intl/${encodeURIComponent(symbol)}.png`;
