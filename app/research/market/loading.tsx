"use client";
import MarketScreen from "./screen";

/** While the server reads the shared snapshot for the first HTML (page.tsx, at most 0.7 s), the page itself in its loading state — the cards,
 * tabs and chart frame in their final places — instead of the full-screen mark (startup-followup, Dec 9: マーケット opened mark → page). */
export default function MarketLoading() {
  return <MarketScreen />;
}
