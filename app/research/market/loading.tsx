import { cookies } from "next/headers";
import { MARKET_CHOICE_COOKIE, parseMarketChoice } from "@/lib/research/market-board-choice";
import MarketScreen from "./screen";

/** While the server reads the shared snapshot for the first HTML (page.tsx, at most 0.7 s), the page itself in its loading state — the cards,
 * tabs and chart frame in their final places — instead of the full-screen mark (startup-followup, Dec 9: マーケット opened mark → page).
 * It already stands on the reader's own tab and symbol (the page's cookie, Dec 10), so the board never switches from ドル円 to it. */
export default async function MarketLoading() {
  return <MarketScreen initialChoice={parseMarketChoice((await cookies()).get(MARKET_CHOICE_COOKIE)?.value)} />;
}
