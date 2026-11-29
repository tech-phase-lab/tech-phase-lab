import { displayClock, displayDayKey, zoneLabel, type DisplayLang } from "./display-time.ts";
import { marketPhase } from "./us-market-session.ts";

/**
 * Whether the Theme Ranking numbers are live prices rather than closes (owner, Nov 29: "11/30(月) の終値時点" was shown during trading).
 * They are live when they were read during the regular U.S. session (NYSE calendar, holidays and early closes included) and the newest
 * bar is that same New York day. A read before the open, after the close, on a weekend or on a holiday keeps the close wording.
 */
export function isLiveBasis(asOf: string, fetchedAt: number): boolean {
  if (!Number.isFinite(fetchedAt) || fetchedAt <= 0) return false;
  return marketPhase(new Date(fetchedAt)) === "regular" && asOf.slice(0, 10) === displayDayKey(fetchedAt, "en");
}

/** "10:45 JST" / "10:45 ET": when the live numbers were read, in the language's display zone, as the market board and stock pages write it. */
export function liveBasisClock(fetchedAt: number, lang: DisplayLang): string {
  return `${displayClock(fetchedAt, lang)} ${zoneLabel(lang)}`;
}
