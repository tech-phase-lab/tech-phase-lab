import { usableFavoriteQuote, type FavoriteQuote } from "./favorite-lists.ts";
import { regularCloseMinutes } from "./us-market-session.ts";

const marketDate = new Intl.DateTimeFormat("en-CA", { timeZone: "America/New_York", year: "numeric", month: "2-digit", day: "2-digit" });

// Use only observed points from the quote's market date. Never synthesize a
// curve, join separate trading days, or extend it past the quote timestamp.
export function favoriteIntradayChart(quote: FavoriteQuote) {
  if (!usableFavoriteQuote(quote, quote.ticker) || quote.change === null || !quote.history?.length) return null;
  const reference = quote.price - quote.change;
  if (!Number.isFinite(reference) || reference <= 0) return null;
  const asOf = Date.parse(quote.asOf);
  const day = marketDate.format(asOf);
  const points = quote.history;
  if (points.some((point, index) => !Number.isFinite(point.price) || point.price <= 0 ||
    !Number.isFinite(Date.parse(point.at)) || (index > 0 && Date.parse(point.at) <= Date.parse(points[index - 1].at)))) return null;
  const intraday = points.filter(point => Date.parse(point.at) <= asOf && marketDate.format(Date.parse(point.at)) === day);
  if (intraday.length < 2) return null;
  return { reference, values: intraday.map(point => point.price), start: intraday[0].at, end: intraday[intraday.length - 1].at };
}

const easternClock = new Intl.DateTimeFormat("en-US", { timeZone: "America/New_York", hour: "2-digit", minute: "2-digit", hourCycle: "h23" });
/** True for a point inside the regular session (09:30 to 16:00 New York time, 13:00 on an early-close day). */
function regularPoint(at: number): boolean {
  const parts = Object.fromEntries(easternClock.formatToParts(at).map(part => [part.type, part.value]));
  const minutes = Number(parts.hour) * 60 + Number(parts.minute);
  return minutes >= 9 * 60 + 30 && minutes < regularCloseMinutes(marketDate.format(at));
}
/** The watchlist row's chart (owner, watchlist-header-1209 §3), the same on phones and PCs whichever view is chosen. `quote` is the stock's own
 * regular / closing quote, never one turned into a pre-market / after-hours price.
 * - The dotted line is the previous close: the quote's price minus its change (it was the shown price minus its change, so in the after-hours
 *   session it became that day's close and the colour meant "above / below the close").
 * - Only the regular session's points (09:30–16:00 New York time) of one day are drawn; pre-market and after-hours points never are, so the
 *   high / low figures are the regular session's too.
 * - `regularNow` (the regular session is under way): the latest price ends the line when it is newer than the last point, as before. Outside it,
 *   the line ends on the close (the quote's price). */
export function watchlistSessionChart(quote: FavoriteQuote, regularNow: boolean) {
  if (!usableFavoriteQuote(quote, quote.ticker) || quote.change === null || !quote.history?.length) return null;
  const reference = quote.price - quote.change;
  if (!Number.isFinite(reference) || reference <= 0) return null;
  const asOf = Date.parse(quote.asOf);
  const points = quote.history;
  if (points.some((point, index) => !Number.isFinite(point.price) || point.price <= 0 ||
    !Number.isFinite(Date.parse(point.at)) || (index > 0 && Date.parse(point.at) <= Date.parse(points[index - 1].at)))) return null;
  const regular = points.filter(point => Date.parse(point.at) <= asOf && regularPoint(Date.parse(point.at)));
  if (!regular.length) return null;
  // The quote's own day while it trades; otherwise the last day whose regular session is in the history (the pre-market's quote is the day
  // before's close, and its time can fall on the new day).
  const day = quote.session === "regular" ? marketDate.format(asOf) : marketDate.format(Date.parse(regular[regular.length - 1].at));
  const session = regular.filter(point => marketDate.format(Date.parse(point.at)) === day);
  if (session.length < 2) return null;
  const values = session.map(point => point.price), last = values[values.length - 1], end = session[session.length - 1].at;
  const tail = regularNow ? asOf > Date.parse(end) && quote.price !== last : quote.price !== last;
  return { reference, values: tail ? [...values, quote.price] : values, start: session[0].at, end };
}
