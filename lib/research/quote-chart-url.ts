/** The stock page's chart read for one ticker and period (app/research/price/quote-detail.tsx); the page's first HTML may start the same read
 * (lib/research/early-read.ts), so both build the address here. */
export const quoteChartUrl = (ticker: string, range: string) => `/api/research/market/chart?ticker=${encodeURIComponent(ticker)}&${range === "ytd" ? "range=ytd" : `period=${range}`}`;
