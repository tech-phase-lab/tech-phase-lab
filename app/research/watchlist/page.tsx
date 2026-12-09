import type { Metadata } from "next";
import { providers, sectorNames, sectorNamesEn } from "@/lib/research/intake";
import { quoteStartupScript } from "@/lib/research/quote-startup";
import Watchlist from "./watchlist";

export const metadata: Metadata = { title: "ウォッチリスト | Tech Phase Research", robots: { index: false, follow: false } };
// Rendered per request (the server's time below). Not an async page: awaiting anything here would show the research loading mark first.
export const dynamic = "force-dynamic";
const requestTime = () => Date.now();
export default function WatchlistPage() {
  // The quotes request starts with the first HTML, not after the page's script has loaded (lib/research/quote-startup.ts).
  // `initialNow`: the server's time of this request, so the toolbar (「12/8（火）の終値」 and the 「終値｜アフター」 switch) is in the first paint
  // instead of appearing after hydration (startup-followup, Dec 9), as on マーケット and the stock pages.
  return <><script dangerouslySetInnerHTML={{ __html: quoteStartupScript }} /><Watchlist companies={providers.map(({ ticker, name, sector }) => ({ ticker, name, sector: { ja: sectorNames[sector], en: sectorNamesEn[sector] } }))} initialNow={requestTime()} /></>;
}
