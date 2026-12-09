import type { FavoriteQuote } from "./favorite-lists.ts";
import { extendedIsCurrent, shownExtended } from "./market-quote.ts";
import { marketPhase, regularCloseMinutes, type MarketPhase } from "./us-market-session.ts";

/** The phone watchlist's switch outside the regular session (owner, watchlist-header-1209): 「終値」 (the day's close and its change, the
 * default) or 「アフター」 / 「プレ」 (that session's price where the stock has one). */
export type CloseView = "close" | "extended";
export const CLOSE_VIEW_KEY = "tech-phase:watchlist-close-view:v1";
/** Anything but a saved "extended" reads as 「終値」. */
export const parseCloseView = (value: unknown): CloseView => value === "extended" ? "extended" : "close";
/** The saved choice, or 「終値」 when storage is missing or cannot be read. */
export function readCloseView(storage: Pick<Storage, "getItem"> | null | undefined): CloseView {
  try { return parseCloseView(storage?.getItem(CLOSE_VIEW_KEY)); } catch { return "close"; }
}
/** Keeps the choice for the next visit and the next close; false when storage refuses it (the choice still applies on this screen). */
export function saveCloseView(storage: Pick<Storage, "setItem"> | null | undefined, view: CloseView): boolean {
  try { if (!storage) return false; storage.setItem(CLOSE_VIEW_KEY, view); return true; } catch { return false; }
}

/** The toolbar's right side on a phone: the time to the regular close while it trades, else the switch 「終値｜アフター」 (after-hours, then until the
 * pre-market starts, weekends and holidays included) or 「終値｜プレ」 (pre-market). null before the page has its clock. */
export type ToolbarRight = { kind: "countdown" } | { kind: "toggle"; session: "pre" | "post" } | null;
export function toolbarRight(phase: MarketPhase | null): ToolbarRight {
  if (phase === null) return null;
  if (phase === "regular") return { kind: "countdown" };
  return { kind: "toggle", session: phase === "pre" ? "pre" : "post" };
}

const easternClock = new Intl.DateTimeFormat("en-US", { timeZone: "America/New_York", year: "numeric", month: "2-digit", day: "2-digit", hour: "2-digit", minute: "2-digit", second: "2-digit", hourCycle: "h23" });
/** Milliseconds until today's regular session closes (16:00 New York time, 13:00 on an early-close day), or null outside the regular session. */
export function msToRegularClose(now: number): number | null {
  if (!Number.isFinite(now) || marketPhase(new Date(now)) !== "regular") return null;
  const parts = Object.fromEntries(easternClock.formatToParts(new Date(now)).map(part => [part.type, part.value]));
  const into = ((Number(parts.hour) * 60 + Number(parts.minute)) * 60 + Number(parts.second)) * 1000 + ((now % 1000) + 1000) % 1000;
  const left = regularCloseMinutes(`${parts.year}-${parts.month}-${parts.day}`) * 60_000 - into;
  return left > 0 ? left : null;
}
/** "6:19" (hours:minutes, the minute rounded up, so the last minute reads 0:01). */
export function closeCountdown(ms: number): string {
  const total = Math.max(0, Math.ceil(ms / 60_000));
  return `${Math.floor(total / 60)}:${String(total % 60).padStart(2, "0")}`;
}

/** What a phone row shows outside the regular session. `tag`: 「プレ」/「アフター」 for that session's price, 「終値」 for a stock without one while
 * the switch is on that session, none in the 「終値」 view. */
export type RowView = { price: number; percentChange: number | null; tag: "pre" | "post" | "close" | null };
/** `base` is the stock's own regular / closing quote (never one already turned into a pre-market / after-hours price): its price is the last
 * regular-session price (the previous day's during the pre-market) and its change is measured from the close before it. */
export function closedRowView(base: FavoriteQuote, session: "pre" | "post", view: CloseView, now: number): RowView {
  const close: RowView = { price: base.price, percentChange: base.percentChange, tag: null };
  if (view === "close") return close;
  const ext = shownExtended(base.extended, base.asOf);
  // During the session itself only its own print of the same day counts; after it (evenings, weekends, holidays) the last after-hours print
  // of the day the close belongs to (shownExtended drops one older than the close).
  const usable = ext && ext.session === session && Number.isFinite(Date.parse(ext.asOf)) &&
    (marketPhase(new Date(now)) === session ? extendedIsCurrent(ext, now) : session === "post");
  return usable ? { price: ext.price, percentChange: ext.percentChange, tag: session } : { ...close, tag: "close" };
}

/** The stock page (owner, watchlist-header-1209 §5): true when the stock has a price of the pre-market / after-hours session under way now. */
export function hasCurrentExtended(extended: FavoriteQuote["extended"] | null | undefined, phase: "pre" | "post", now: number): boolean {
  return !!extended && extended.session === phase && Number.isFinite(extended.price) && extended.price > 0 && extendedIsCurrent(extended, now);
}
