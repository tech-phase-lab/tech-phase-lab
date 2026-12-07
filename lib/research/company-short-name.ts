/** Company names as the price screens show them, never cut with 「…」 (owner, Nov 25: 「Alphabet / Goo…」): the first of two names written
 * "A / B" ("Alphabet / Google" → "Alphabet"), and no legal suffix ("Micron Technology Inc" → "Micron Technology"). A name still too long for its
 * place wraps to a second line. */
export function shortCompanyName(name: string, ticker?: string): string {
  const known = ticker ? SHORT_NAMES[ticker.toUpperCase()] : undefined;
  if (known) return known;
  const first = name.split(" / ")[0].trim() || name;
  // 「JPMorgan Chase & Co.」 loses 「Co.」 and the 「&」 left before it (HQ, Nov 29: 「JPMorgan Chase &」); a depositary-share mark and stacked suffixes go
  // too, so 「Taiwan Semiconductor Manufacturing Company Ltd. ADR」 no longer takes four lines of the card.
  // Dec 6: the quote provider names the listed security, not the company (「Dell Technologies Inc. Class C Common Stock」 took three lines of the
  // stock search's row, 「Snowflake Inc. Common Stock」, 「ASML Holding N.V. NY Registered Shares」): everything from the share class on goes.
  // A unit, warrant, right or preferred share keeps its word: its ticker is a different security from the common stock's.
  let short = first.replace(SECURITY, "").replace(/\s*\/[A-Z]{2,3}\/?$/, "");
  for (let pass = 0; pass < 2; pass++)
    short = short.replace(/[,.]?\s+(Inc|Incorporated|Corp|Corporation|Co|Company|Ltd|Limited|PLC|Plc|N\.?V|S\.A|SE|AG|LLC|L\.?P|Holdings?)\.?(\s+Class [A-C])?$/i, "").replace(/\s*[&,]$/, "");
  return short.replace(/\s+/g, " ").trim() || first;
}

/** The share class and kind of a listed security, from where it starts to the end of the name: "Class C Common Stock", "Common Stock",
 * "Ordinary Shares", "American Depositary Shares (each representing …)", "Sponsored ADR", "NY Registered Shares", "Class B". */
const SECURITY = new RegExp("[,.]?\\s+(?:" + [
  "Class [A-Z](?=$|\\s+(?:Common|Ordinary|Capital|Subordinate|Voting|Shares|Stock))",
  "(?:Common|Ordinary|Capital) (?:Stock|Shares)", "(?:Subordinate )?Voting Shares",
  "(?:Sponsored )?American Depositary (?:Shares|Receipts)", "(?:Sponsored )?(?:ADR|ADS)s?\\b", "(?:NY|New York) Registered Shares", "Registered Shares",
].join("|") + ").*$", "i");

/** The short name a company is commonly called by, for a name that takes two lines or more on the price card (owner, Dec 6: 「Taiwan Semiconductor
 * Manufacturing」 took three lines of TSM's card). Keyed by ticker and the same on the price card, the stock page, the watchlist and the stock
 * search's rows, in Japanese and in English. A long name with no common short form stays as it is (Applied Materials). */
export const SHORT_NAMES: Readonly<Record<string, string>> = {
  // ASML: the quote provider's 「ASML HOLDING NV」 took two lines of the stock page (display audit, Dec 7).
  ASML: "ASML", TSM: "TSMC", AMD: "AMD", SMCI: "Supermicro", IBM: "IBM", MU: "Micron", PLTR: "Palantir", CRDO: "Credo", GOOGL: "Alphabet", GOOG: "Alphabet",
  AAOI: "Applied Opto", AAL: "American Airlines", ADM: "ADM", ADP: "ADP", AEP: "AEP", AIG: "AIG", AKAM: "Akamai", ALGM: "Allegro", AMKR: "Amkor",
  APD: "Air Products", APO: "Apollo", ARE: "Alexandria", ASX: "ASE", AWK: "American Water", BNY: "BNY Mellon", BR: "Broadridge", CASY: "Casey's",
  CDNS: "Cadence", CFG: "Citizens", CHKP: "Check Point", CHRW: "C.H. Robinson", CHTR: "Charter", CMG: "Chipotle", COF: "Capital One",
  CORZ: "Core Scientific", CRL: "Charles River", CTSH: "Cognizant", DIS: "Disney", DOC: "Healthpeak", EL: "Estée Lauder", EXPD: "Expeditors",
  FANG: "Diamondback", FCNCA: "First Citizens", FDS: "FactSet", FERG: "Ferguson", FIS: "FIS", FIX: "Comfort Systems", FOX: "Fox", FOXA: "Fox",
  FRT: "Federal Realty", GEHC: "GE HealthCare", GS: "Goldman Sachs", HIG: "The Hartford", HII: "HII", HMY: "Harmony Gold", HON: "Honeywell",
  HPE: "HPE", HST: "Host Hotels", HSY: "Hershey", IBKR: "Interactive Brokers", ICE: "ICE", IFF: "IFF", IRDM: "Iridium", JBHT: "J.B. Hunt",
  JCI: "Johnson Controls", JEF: "Jefferies", JKHY: "Jack Henry", KEYS: "Keysight", KTOS: "Kratos", LHX: "L3Harris", LSCC: "Lattice",
  LYB: "LyondellBasell", LYV: "Live Nation", MAA: "MAA", MCHP: "Microchip", MDLZ: "Mondelez", MGM: "MGM Resorts", MLM: "Martin Marietta",
  MOS: "Mosaic", MPWR: "Monolithic Power", MRSH: "Marsh McLennan", MTD: "Mettler Toledo", MTSI: "MACOM", NCLH: "Norwegian Cruise",
  NLY: "Annaly", ODFL: "Old Dominion", OXY: "Occidental", PEG: "PSEG", PFG: "Principal", PKG: "PCA", PM: "Philip Morris", PNC: "PNC",
  PNW: "Pinnacle West", RCL: "Royal Caribbean", REGN: "Regeneron", RJF: "Raymond James", SBAC: "SBA", SCCO: "Southern Copper",
  SEDG: "SolarEdge", SIMO: "Silicon Motion", SJM: "Smucker", SPCX: "SpaceX", SPG: "Simon Property", SWKS: "Skyworks", TDY: "Teledyne",
  TEVA: "Teva", TME: "Tencent Music", TMO: "Thermo Fisher", TRV: "Travelers", TTWO: "Take-Two", UMC: "UMC", UPS: "UPS", VRTX: "Vertex",
  VZ: "Verizon", WAB: "Wabtec", WMB: "Williams", WPM: "Wheaton", ZM: "Zoom",
};
