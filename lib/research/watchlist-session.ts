import { usableFavoriteQuote, type FavoriteQuote } from "./favorite-lists.ts";
import { shownExtended } from "./market-quote.ts";
export type WatchlistSession = "auto" | "regular" | "pre" | "closed";

// Selecting a session must not relabel another session's prices or history.
export function quoteForSession(quote: FavoriteQuote | undefined, ticker: string, session: WatchlistSession): FavoriteQuote | null {
  if (!usableFavoriteQuote(quote, ticker)) return null;
  // While a pre-market / after-hours price is current, the row shows it: its move from the regular close, and that session's own path.
  // Not for a move that rounds to ±0.00%, nor a print from inside the regular session (owner, Nov 28–29): the row keeps the close. `live` already
  // says the print belongs to the session under way.
  if (session === "auto" && quote.session === "closed" && quote.extended?.live === true) {
    const ext = shownExtended(quote.extended);
    if (ext && Number.isFinite(Date.parse(ext.asOf)))
      return { ...quote, price: ext.price, change: ext.price - quote.price, percentChange: ext.percentChange, asOf: ext.asOf, session: ext.session, extended: undefined };
  }
  if (session === "auto" || quote.session === session) return quote;
  if (session === "pre" && quote.extended?.session === "pre") {
    const ext = quote.extended;
    if (!Number.isFinite(ext.price) || ext.price <= 0 || !Number.isFinite(ext.percentChange) || !Number.isFinite(Date.parse(ext.asOf))) return null;
    // No pre-market path or dollar change is present in this legacy snapshot.
    return { ...quote, price: ext.price, percentChange: ext.percentChange, change: null, asOf: ext.asOf, session: "pre", history: undefined, extended: undefined };
  }
  return null;
}
