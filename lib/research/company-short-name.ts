/** Company names as the price screens show them, never cut with 「…」 (owner, Nov 25: 「Alphabet / Goo…」): the first of two names written
 * "A / B" ("Alphabet / Google" → "Alphabet"), and no legal suffix ("Micron Technology Inc" → "Micron Technology"). A name still too long for its
 * place wraps to a second line. */
export function shortCompanyName(name: string): string {
  const first = name.split(" / ")[0].trim() || name;
  // 「JPMorgan Chase & Co.」 loses 「Co.」 and the 「&」 left before it (HQ, Nov 29: 「JPMorgan Chase &」); a depositary-share mark and stacked suffixes go
  // too, so 「Taiwan Semiconductor Manufacturing Company Ltd. ADR」 no longer takes four lines of the card.
  let short = first.replace(/\s+(?:Sponsored\s+)?(?:ADR|ADS)$/i, "");
  for (let pass = 0; pass < 2; pass++)
    short = short.replace(/[,.]?\s+(Inc|Incorporated|Corp|Corporation|Co|Company|Ltd|Limited|PLC|Plc|N\.V|S\.A|Holdings?)\.?(\s+Class [A-C])?$/i, "").replace(/\s*[&,]$/, "");
  return short.replace(/\s+/g, " ").trim() || first;
}
