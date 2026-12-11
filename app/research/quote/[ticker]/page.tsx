import { publicPageRobots } from "@/lib/site-indexing";
import type { Metadata } from "next";
import { notFound } from "next/navigation";
import QuoteDetail from "../../price/quote-detail";
import { TICKER_RE } from "@/lib/research/market-quote";
import type { DetailOrigin } from "../../price/quote-card";
import { firstQuoteWithin } from "@/lib/research/quote-first-paint";
import { companyIntroductions } from "@/lib/research/company-introductions";
import { companyNetworkPlaceholderFor } from "@/lib/research/chain-network.server";
import { preload } from "react-dom";
import { STOCK_LOGOS } from "@/lib/research/stock-logos";
import { earlyReadScript } from "@/lib/research/early-read";
import { quoteChartUrl } from "@/lib/research/quote-chart-url";

export const metadata: Metadata = { title: "銘柄の詳細 | Tech Phase Research", robots: publicPageRobots() };
const ORIGINS: DetailOrigin[] = ["watchlist", "watch", "search"];
/** Whether the profile (/api/research/stocks?ticker=) will carry the relationship map inside the company introduction: the same two registries the
 * route reads, looked up by ticker here, so the first paint has the page's final tabs. */
function mapInCompanyFor(ticker: string): boolean {
  const introduction = companyIntroductions.find(item => item.tickers.includes(ticker));
  return !!introduction && !!companyNetworkPlaceholderFor({ cik: introduction.cik, ticker });
}
const requestTime = () => Date.now();
export default async function QuotePage({ params, searchParams }: { params: Promise<{ ticker: string }>; searchParams: Promise<{ from?: string }> }) {
  const { ticker: raw } = await params, { from } = await searchParams;
  const ticker = decodeURIComponent(raw).toUpperCase();
  if (!TICKER_RE.test(ticker)) notFound();
  // Speed, Nov 26: the quote and the first chart from the shared copies (lib/research/quote-first-paint.ts); the page refreshes them as before.
  // "15m": the page's default period (DETAIL_DEFAULT_PERIOD in period-buttons.tsx, a client module; a test keeps them equal).
  // The logo tile is asked for with the page (startup-followup, Dec 9: it filled in about 0.8 s after the first paint).
  if (STOCK_LOGOS.has(ticker)) preload(`/logos/${encodeURIComponent(ticker)}.png`, { as: "image", fetchPriority: "high" });
  const initial = await firstQuoteWithin(ticker, "15m");
  const detail = <QuoteDetail ticker={ticker} from={ORIGINS.find(origin => origin === from) ?? "search"} initial={initial} mapInCompany={mapInCompanyFor(ticker)} initialNow={requestTime()} />;
  // No shared copy of the first chart: its read starts with the first HTML instead of after hydration (lib/research/early-read.ts).
  if (initial?.chart) return detail;
  return <><script dangerouslySetInnerHTML={{ __html: earlyReadScript(quoteChartUrl(ticker, "15m")) }} />{detail}</>;
}
