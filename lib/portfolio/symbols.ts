import { providerSymbol } from "../research/provider-symbol.ts";

/** Tickers of the US-stock portfolio, in the one form the site and the price provider use (Dec 9 import check). */
export const TICKER = /^[A-Z][A-Z0-9.\-]{0,9}$/;

/** A ticker as a broker screen or the reader wrote it: full-width letters (ＮＶＤＡ), a market before or after it (NASDAQ:AMD, NVDA.US,
 * TSLA US) and a share class written with a slash, space or dash (BRK/B, BRK B, BRK-B) all become the plain form (NVDA, AMD, TSLA, BRK.B).
 * Null when what is left is not a ticker (a Japanese code such as 7203, a company name, empty). */
export function canonicalTicker(raw: unknown): string | null {
  if (typeof raw !== "string") return null;
  let text = raw.normalize("NFKC").trim().toUpperCase().replace(/\s+/g, " ");
  text = text.replace(/^(?:NASDAQ|NYSE ?ARCA|NYSE ?AMERICAN|NYSE|ARCA|AMEX|BATS|CBOE|US)\s*:\s*/, "");
  text = text.replace(/(?:\.US| US|\s*\((?:NASDAQ|NYSE|NYSE ?ARCA|ARCA|AMEX|BATS|US)\))$/, "");
  // A single-letter share class (not P, a preferred): the provider writes it with a dot.
  text = providerSymbol(text.replace(/^([A-Z]{1,6})[ /]([A-OQ-Z])$/, "$1-$2"));
  return TICKER.test(text) ? text : null;
}

/** A ticker list as the price provider is asked for it (BRK-B → BRK.B; a lot typed in from the stock search carries the SEC's dash), and
 * a way back to the tickers the screen asked about. */
export function providerTickers(tickers: readonly string[]): { asked: string[]; back: <T>(answer: Readonly<Record<string, T>>) => Record<string, T> } {
  const asked = [...new Set(tickers.map(providerSymbol))];
  return { asked, back: answer => Object.fromEntries(tickers.flatMap(ticker => { const value = answer[providerSymbol(ticker)]; return value === undefined ? [] : [[ticker, value]]; })) };
}
