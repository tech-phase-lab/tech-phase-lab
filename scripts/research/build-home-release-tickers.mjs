// Writes lib/research/home-release-tickers.json: the tickers whose own press releases stay on the home's LIVE band and news list
// (lib/research/home-stock-news.ts). The 22 watched and 28 tracked companies (providers.json), the megatech names, and the large
// U.S.-listed companies of value-check-universe.json `all`. Run after either file changes; tests/home-stock-news.test.mjs checks it.
import { readFileSync, writeFileSync } from "node:fs";

const MEGATECH = ["AAPL", "MSFT", "GOOGL", "GOOG", "AMZN", "META", "NVDA", "TSLA", "AVGO"];
const read = path => JSON.parse(readFileSync(new URL(path, import.meta.url), "utf8"));
export function homeReleaseTickers() {
  const providers = read("../../lib/research/providers.json").map(provider => provider.ticker);
  const universe = read("../../lib/research/value-check-universe.json").all;
  return [...new Set([...universe, ...providers, ...MEGATECH])].sort();
}
if (import.meta.url === `file://${process.argv[1]}`) {
  writeFileSync(new URL("../../lib/research/home-release-tickers.json", import.meta.url), `${JSON.stringify(homeReleaseTickers())}\n`);
}
