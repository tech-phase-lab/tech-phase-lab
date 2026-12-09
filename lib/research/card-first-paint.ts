import "server-only";
import { loadMarketFacts, marketDataConfigured, peekQuote } from "./market-data";
import { isMonitoredFactsTicker } from "./monitored-facts";
import { quoteAnswer } from "./market-quote";

/** A 監視22銘柄 company page's price card (speed-1209, owner: the price board under the company name filled in about a second after the page):
 * the quote from the shared copy and, for the companies whose figures the minute job keeps (lib/research/monitored-facts.ts), EPS, market
 * cap, dividend yield and next earnings from their kept copies, so the card is complete in the first paint. Shared copies only: the provider
 * is never asked from here (the same reads as a stock page's first paint, lib/research/quote-first-paint.ts). The card's own reads follow. */
export type FirstCard = { quotes: Record<string, unknown>; at: number; facts: { facts: unknown; complete: boolean } | null };
async function loadCard(ticker: string): Promise<FirstCard | null> {
  if (!marketDataConfigured()) return null;
  const [quote, facts] = await Promise.all([peekQuote(ticker), isMonitoredFactsTicker(ticker) ? loadMarketFacts(ticker).catch(() => null) : Promise.resolve(null)]);
  if (!quote) return null;
  const shown = facts && { facts: { eps: facts.eps, marketCap: facts.marketCap, dividendYield: facts.dividendYield, nextEarnings: facts.nextEarnings, nextEarningsKnown: facts.nextEarningsKnown }, complete: facts.complete };
  return { quotes: quoteAnswer({ [ticker]: quote }), at: Date.now(), facts: shown };
}
/** At most this long; without an answer the card reads as before. */
export function firstCardWithin(ticker: string, wait = 600): Promise<FirstCard | null> {
  return Promise.race([loadCard(ticker).catch(() => null), new Promise<null>(resolve => setTimeout(() => resolve(null), wait))]);
}
