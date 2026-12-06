/** Every ticker the site shows on its fixed lists (owner, Dec 6: a logo for every stock shown anywhere on the site), with where it appears.
 * Used by fetch_logos.mts and by the coverage report (`node --experimental-strip-types scripts/logos/site_tickers.mts [out.json]`).
 *
 * Lists: 監視22銘柄 and the earnings-only tracked companies (providers.json), Theme Ranking, the stock search's theme rows, Treasure Hunt
 * (value-check universe), Whale Tracks (its tech list), Share Board and its leveraged ETFs, the earnings calendar, 速報 tickers, Capital Map
 * holdings and the PRO samples. A Capital Map holding listed outside the U.S. (an ACWI row whose securityId names a foreign exchange) is
 * reported apart: its local ticker ("2330", "7203", "BA" in London) is not the U.S. symbol the logo sources are keyed by. The search can open
 * any U.S.-listed stock; one opened without a logo is made by the daily batch (daily_logos.mts). */
import { readFileSync, readdirSync, writeFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import providers from "../../lib/research/providers.json" with { type: "json" };
import themeNames from "../../lib/research/theme-stock-names.json" with { type: "json" };
import universe from "../../lib/research/value-check-universe.json" with { type: "json" };
import watchEarnings from "../../lib/research/watch-earnings.json" with { type: "json" };
import coverage from "../../lib/research/calendar-coverage.json" with { type: "json" };
import reported from "../../lib/research/reported-news-tickers.json" with { type: "json" };
import { THEME_TICKERS } from "../../lib/research/theme-definitions.ts";
import { SEARCH_THEMES } from "../../lib/research/search-themes.ts";
import { BOARD_SYMBOLS } from "../../lib/research/share-board.ts";
import { LEVERAGED_SYMBOLS } from "../../lib/research/leveraged-etfs.ts";
import { calendarEvents, dateOnlyEvents } from "../../lib/research/calendar.ts";

const LIB = fileURLToPath(new URL("../../lib/research/", import.meta.url));
const CAPITAL = ["capital-map-acwi", "capital-map-additional-corporate", "capital-map-additional-managers", "capital-map-corporate", "capital-map-disclosures", "capital-map-history"];
/** Names the PRO samples use for private companies, not tickers. */
const NOT_TICKERS = new Set(["ANTHROPIC", "OPENAI", "SAMSUNG"]);
const US_EXCHANGES = new Set(["NYSE", "NASDAQ", "Cboe BZX"]);
const TICKER = /^[A-Z0-9][A-Z0-9.-]{0,11}$/;

export type SiteTicker = { ticker: string; places: string[]; foreign: boolean };

export function siteTickers(): SiteTicker[] {
  const places = new Map<string, Set<string>>(), foreign = new Set<string>(), domestic = new Set<string>();
  const add = (place: string, value: unknown) => {
    if (typeof value !== "string") return;
    const ticker = value.trim().toUpperCase();
    if (!TICKER.test(ticker) || NOT_TICKERS.has(ticker)) return;
    if (!places.has(ticker)) places.set(ticker, new Set());
    places.get(ticker)!.add(place);
    if (place !== "資本マップ") domestic.add(ticker);
  };
  for (const p of providers as { ticker: string; scope?: string }[]) add(p.scope === "earnings" ? "追跡銘柄" : "監視22銘柄", p.ticker);
  for (const t of THEME_TICKERS) add("テーマランキング", t);
  for (const t of Object.keys(themeNames)) add("テーマランキング", t);
  for (const theme of SEARCH_THEMES) for (const [t] of theme.stocks) add("銘柄検索", t);
  for (const t of universe.all) add("トレジャーハント", t);
  for (const t of universe.tech) add("クジラの足あと", t);
  for (const t of BOARD_SYMBOLS) if (!t.includes("/") && t !== "HG1") add("シェアボード", t);
  for (const t of LEVERAGED_SYMBOLS) add("シェアボード", t);
  for (const e of [...calendarEvents, ...dateOnlyEvents]) add("決算カレンダー", e.ticker);
  for (const e of [...watchEarnings, ...coverage] as { ticker: string }[]) add("決算カレンダー", e.ticker);
  for (const t of reported) add("速報", t);
  for (const name of readdirSync(`${LIB}pro-experience-samples`)) {
    for (const m of readFileSync(`${LIB}pro-experience-samples/${name}`, "utf8").matchAll(/"ticker"\s*:\s*"([^"]*)"/g)) add("PRO体験サンプル", m[1]);
  }
  for (const name of CAPITAL) {
    const text = readFileSync(`${LIB}${name}.json`, "utf8");
    for (const m of text.matchAll(/"securityId"\s*:\s*"([^"]*)"\s*,\s*"ticker"\s*:\s*"([^"]*)"/g)) {
      add("資本マップ", m[2]);
      const exchange = m[1].startsWith("acwi:") ? m[1].split(":")[1] : null;
      if (exchange && !US_EXCHANGES.has(exchange)) foreign.add(m[2].trim().toUpperCase()); else domestic.add(m[2].trim().toUpperCase());
    }
  }
  return [...places].sort(([a], [b]) => a.localeCompare(b)).map(([ticker, set]) => ({ ticker, places: [...set], foreign: foreign.has(ticker) && !domestic.has(ticker) }));
}

if (process.argv[1] && fileURLToPath(import.meta.url) === process.argv[1]) {
  const all = siteTickers();
  if (process.argv[2]) writeFileSync(process.argv[2], JSON.stringify(all, null, 1));
  console.log(`${all.length} tickers, ${all.filter(t => t.foreign).length} listed only outside the U.S.`);
}
