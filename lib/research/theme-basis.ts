import { displayClock, displayDayKey, zoneLabel, type DisplayLang } from "./display-time.ts";
import { PRE_COUNTDOWN_MS, marketBanner, marketPhase, nextPreMarketOpen, preMarketCountdown, preMarketCountdownLead, preMarketOpensAt, preMarketOpensLead } from "./us-market-session.ts";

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

/** The U.S. market's state at the end of the update line (owner, Dec 14: 「米国市場 休場中」 was shown on a trading day, because the old flag only
 * meant "the regular session is on at the time of the read"). Decided from the clock now, with the マーケット page's own words and countdown
 * (app/research/price/market-board.tsx): 「取引中」「プレ取引中」「アフター取引中」 while a session is on; when nothing trades, 「プレ開始まで 6:12:01」
 * within 24 hours of the next pre-market, else 「プレ開始 12/14(月) 18:00」. English: "U.S. market open", "U.S. pre-market", "Pre-market in 6:12:01". */
export function themeMarketStatus(now: number, lang: DisplayLang): string {
  const ja = lang === "ja", phase = marketPhase(new Date(now));
  if (phase !== "closed") return ja ? `米国市場 ${marketBanner(phase).ja}` : phase === "regular" ? "U.S. market open" : phase === "pre" ? "U.S. pre-market" : "U.S. after-hours";
  const opensAt = nextPreMarketOpen(new Date(now)), left = opensAt - now;
  return left > PRE_COUNTDOWN_MS ? `${preMarketOpensLead(ja)} ${preMarketOpensAt(opensAt, ja)}` : `${preMarketCountdownLead(ja)} ${preMarketCountdown(left, ja)}`;
}
