import type { Metadata } from "next";
import { notFound, redirect } from "next/navigation";

export const metadata: Metadata = { title: "指数 | Tech Phase Research", robots: { index: false, follow: false } };
/** The old full-screen index pages. The index symbols (DJI / NDX / SPX) answer with other securities on this data plan (owner, Nov 11:
 * the マーケット board reads the ETFs that track them instead), and these pages still asked for them: S&P500 showed "0.06 CAD" and an
 * empty chart (site sweep, Nov 29). An old link now opens the tracking ETF's stock page, the same one the board's figures come from. */
const INDEXES: Record<string, { symbol: string }> = {
  dow: { symbol: "DIA" }, nasdaq100: { symbol: "QQQ" }, sp500: { symbol: "SPY" },
};
export default async function IndexPage({ params }: { params: Promise<{ id: string }> }) {
  const { id } = await params, index = INDEXES[id];
  if (!index) notFound();
  redirect(`/research/quote/${index.symbol}`);
}
