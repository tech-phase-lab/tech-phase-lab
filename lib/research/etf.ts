import { LEVERAGED_ETFS } from "./leveraged-etfs.ts";

/** ETFs (owner, Nov 30): a fund has no company profile, no relationship map, no earnings date and no EPS, so its stock page never shows
 * 「企業情報は準備中」, 「連関マップは準備中」, 次回決算 「未発表」 or an EPS row. Everything else (price, chart, ranges, volume, market cap,
 * dividend yield, the alert) stays as it is.
 * Detected from the data the site already has, no extra request:
 * - the マーケット board's ETF cards (kind "etf" in app/research/price/market-board.tsx: SPY / QQQ / DIA, the bond and semiconductor ETFs);
 * - the 資本マップ ETF portfolios (kind "etf" in lib/research/capital-map-disclosures.json and capital-map-acwi.json);
 * - the long 2x / 3x funds of the 「レバETF」 tab (lib/research/leveraged-etfs.ts);
 * - otherwise the fund's own name as the provider or the SEC gives it (「SPDR S&P 500 ETF Trust」, "… 2X Long … ETF").
 * tests/etf-pages.test.mjs keeps the first two lists in step with their sources. */
export const MARKET_BOARD_ETFS = ["SPY", "QQQ", "DIA", "SHY", "IEF", "TLT", "SMH", "SOXX"] as const;
export const CAPITAL_MAP_ETFS = ["SPY", "QQQ", "SMH", "SOXX", "XLK", "XLF", "ACWI"] as const;
const KNOWN = new Set<string>([...MARKET_BOARD_ETFS, ...CAPITAL_MAP_ETFS, ...LEVERAGED_ETFS.map(item => item.etf)]);
/** "ETF" / "ETN" as a word in the fund's name. Never "Trust" alone: banks (Northern Trust) and REITs carry it too. */
const ETF_NAME = /\bET[FN]s?\b/i;

export function isEtf(ticker: string, ...names: (string | null | undefined)[]): boolean {
  if (KNOWN.has(ticker.trim().toUpperCase())) return true;
  return names.some(name => typeof name === "string" && ETF_NAME.test(name));
}
