import type { Metadata } from "next";
import { providers, sectorNames, sectorNamesEn } from "@/lib/research/intake";
import { quoteStartupScript } from "@/lib/research/quote-startup";
import Watchlist from "./watchlist";

export const metadata: Metadata = { title: "ウォッチリスト | Tech Phase Research", robots: { index: false, follow: false } };
export default function WatchlistPage() {
  // The quotes request starts with the first HTML, not after the page's script has loaded (lib/research/quote-startup.ts).
  return <><script dangerouslySetInnerHTML={{ __html: quoteStartupScript }} /><Watchlist companies={providers.map(({ ticker, name, sector }) => ({ ticker, name, sector: { ja: sectorNames[sector], en: sectorNamesEn[sector] } }))} /></>;
}
