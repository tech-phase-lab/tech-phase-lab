/** Owner, Nov 30: production showed copper (XCU/USD) at 418.5 INR, an Indian contract the provider's symbol search offered first. Copper is
 * shown only when the provider's quote is in U.S. dollars; any other listing is refused, never converted. Only the symbols listed here are
 * checked: a forex pair's quote names no currency of its own, so a general ".../USD" rule would wrongly refuse USD/JPY and the like. */
const BOARD_CURRENCY: Record<string, string> = { "XCU/USD": "USD" };
export const boardCurrency = (id: string): string | null => BOARD_CURRENCY[id] ?? null;
export function boardCurrencyOk(id: string, quote: { currency?: unknown } | null | undefined): boolean {
  if (!quote) return false;
  const want = boardCurrency(id);
  return want === null || quote.currency === want;
}
