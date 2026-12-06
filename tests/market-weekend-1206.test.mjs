import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { createRequire } from "node:module";
import ts from "typescript";
import { inWeekendClosure, seriesTimezone, weekendReopen, withoutWeekendBars } from "../lib/research/market-weekend.ts";
import { axisFormatter, drawnSeries, shapePeriod } from "../lib/research/market-board-periods.ts";

const require = createRequire(import.meta.url);
const read = path => readFileSync(new URL(`../${path}`, import.meta.url), "utf8");
const bar = (at, open, high, low, close) => ({ at, open, high, low, close, volume: null });
const clock = minutes => `${String(Math.floor(minutes / 60)).padStart(2, "0")}:${String(minutes % 60).padStart(2, "0")}:00`;
/** 5-minute bars of one New York day between two clock times (minutes), all at `price`. */
const run = (date, from, to, price) => Array.from({ length: (to - from) / 5 }, (_, k) => bar(`${date} ${clock(from + k * 5)}`, price, price + 0.1, price - 0.1, price));

// Owner, Dec 6 (production, iPhone, PRO): ドル円 15分 long wicks and 「161」 on every axis label; ユーロ円 5分 「174」 and 「12/6 15:3512/6 18:45…」;
// 金 5分 a solid block of red / green candles at 3790–3791 from 12/6 15:35 to 12/7 04:10 with ±0.00% (「銀も全部」).
test("currency pairs, metals and crypto are asked in New York time on intraday intervals; stocks and daily bars as before", () => {
  for (const id of ["USD/JPY", "EUR/JPY", "XAU/USD", "XAG/USD", "BTC/USD"]) {
    for (const interval of ["5min", "15min", "30min"]) assert.deepEqual(seriesTimezone(id, interval), { timezone: "America/New_York" }, `${id} ${interval}`);
    for (const interval of ["1day", "1week"]) assert.deepEqual(seriesTimezone(id, interval), {}, `${id} ${interval}`);
  }
  for (const id of ["SPY", "NVDA", "HG1"]) assert.deepEqual(seriesTimezone(id, "15min"), {}, id);
  const source = read("lib/research/market-data.ts");
  // The bar loader asks with it, keeps those copies under a key of their own (a copy in the provider's Sydney / UTC stamps is never read again)
  // and drops the closed weekend hours before the copy is shared.
  assert.match(source, /const zone = seriesTimezone\(ticker, interval\);/);
  assert.match(source, /`\$\{ticker\}\|\$\{interval\}\|\$\{size\}\$\{zone\.timezone \? "\|ny" : ""\}`/);
  assert.match(source, /const base = \{ interval, outputsize: String\(size\), order: "desc", \.\.\.zone \};/);
  assert.match(source, /return withoutWeekendBars\(ticker, parseBars\(/);
});

test("the weekend closure: FX from Friday 17:00 to Sunday 17:00, metals to Sunday 18:00, crypto never (New York time)", () => {
  assert.equal(weekendReopen("USD/JPY"), 17 * 60);
  assert.equal(weekendReopen("EUR/JPY"), 17 * 60);
  assert.equal(weekendReopen("XAU/USD"), 18 * 60);
  assert.equal(weekendReopen("XAG/USD"), 18 * 60);
  for (const id of ["BTC/USD", "ETH/USD", "SOL/USD", "XRP/USD", "SPY", "NVDA"]) assert.equal(weekendReopen(id), null, id);
  // Dec 4, 2026 is a Friday, Dec 5 a Saturday, Dec 6 a Sunday.
  assert.equal(inWeekendClosure("2026-12-04 16:55:00", 1080), false);
  assert.equal(inWeekendClosure("2026-12-04 17:00:00", 1080), true);
  assert.equal(inWeekendClosure("2026-12-05 12:00:00", 1080), true);
  assert.equal(inWeekendClosure("2026-12-06 17:55:00", 1080), true);
  assert.equal(inWeekendClosure("2026-12-06 18:00:00", 1080), false);
  assert.equal(inWeekendClosure("2026-12-06 17:00:00", 1020), false);
  assert.equal(inWeekendClosure("2026-12-07 03:00:00", 1020), false);
  assert.equal(inWeekendClosure("2026-12-05", 1020), false, "a daily bar is never dropped");
});

test("gold's closed weekend is not drawn: the 5- and 15-minute charts show Friday's session, with its real moves (Twelve Data, Dec 4–6)", () => {
  // The provider's XAU/USD 5-minute bars, New York time: Friday's session moved 3728 → 3792; from Friday 17:00 to Sunday the bars stayed within
  // 3790.39–3790.62 (the solid block the owner saw).
  const friday = [...run("2026-12-04", 0, 16 * 60 + 55, 3760), bar("2026-12-04 16:55:00", 3791.2348, 3793.18544, 3791.2348, 3792.38851)];
  const weekend = [...run("2026-12-04", 17 * 60, 24 * 60, 3790.45), ...run("2026-12-05", 0, 24 * 60, 3790.47), ...run("2026-12-06", 0, 5 * 60, 3790.5)];
  const raw = [...run("2026-12-03", 0, 24 * 60, 3700), ...friday, ...weekend];
  const kept = withoutWeekendBars("XAU/USD", raw);
  assert.equal(kept.length, raw.length - weekend.length);
  assert.equal(kept.at(-1).at, "2026-12-04 16:55:00");
  assert.equal(kept.at(-1).close, 3792.38851);
  for (const period of ["5m", "15m"]) {
    const drawn = drawnSeries(period, shapePeriod(period, kept));
    assert.ok(drawn.bars.every(b => b.at.startsWith("2026-12-04")), `${period}: Friday only`);
    assert.equal(drawn.bars.at(-1).at, "2026-12-04 16:55:00");
  }
  // Silver and the currency pairs the same; Bitcoin keeps its weekend (it trades).
  assert.equal(withoutWeekendBars("XAG/USD", weekend).length, 0);
  assert.equal(withoutWeekendBars("USD/JPY", weekend).length, 0);
  assert.strictEqual(withoutWeekendBars("BTC/USD", weekend), weekend);
  assert.strictEqual(withoutWeekendBars("SPY", raw), raw);
  // Sunday evening: FX is back at 17:00, metals at 18:00.
  const sunday = run("2026-12-06", 16 * 60, 19 * 60, 160.7);
  assert.equal(withoutWeekendBars("USD/JPY", sunday)[0].at, "2026-12-06 17:00:00");
  assert.equal(withoutWeekendBars("XAU/USD", sunday)[0].at, "2026-12-06 18:00:00");
});

test("the right axis prints enough decimals for neighbouring lines to differ; wide spans print as before", () => {
  const lines = (lo, hi) => { const format = axisFormatter(hi - lo); return [0, 1, 2, 3].map(i => format(hi - (hi - lo) * (i + 0.5) / 4)); };
  const distinct = values => new Set(values).size === values.length;
  // ドル円 on the weekend (160.65–160.72) printed 161 four times; ユーロ円 174; gold 3790 / 3791.
  for (const [lo, hi] of [[160.65, 160.72], [173.95, 174.11], [3790.39, 3790.62], [46.228, 46.244], [160.19, 161.48]]) {
    const values = lines(lo, hi);
    assert.ok(distinct(values), `${lo}–${hi}: ${values.join(", ")}`);
  }
  assert.ok(!lines(160.65, 160.72).includes("161"));
  // Spans wide enough for the old rule are unchanged: SPY 680–700, gold 3570–3800, BTC 40K–48K, EUR/USD 1.16, a $5 stock.
  assert.deepEqual(lines(680, 700), ["698", "693", "688", "683"]);
  assert.deepEqual(lines(3570, 3800), ["3771", "3714", "3656", "3599"]);
  assert.deepEqual(lines(40000, 48000), ["47.0K", "45.0K", "43.0K", "41.0K"]);
  assert.deepEqual(lines(1.15, 1.17), ["1.1675", "1.1625", "1.1575", "1.1525"]);
  assert.deepEqual(lines(4, 6), ["5.7500", "5.2500", "4.7500", "4.2500"]);
  // A narrow Bitcoin span falls back to whole dollars instead of 「44.3K」 four times.
  assert.ok(distinct(lines(44200, 44350)));
  const chart = read("app/research/price/price-chart.tsx");
  assert.match(chart, /const axis = axisFormatter\(hi - lo\);/);
  assert.doesNotMatch(chart, /Math\.abs\(value\) >= 100 \? value\.toFixed\(0\)/);
});

test("intraday date labels: four places whenever the labels shown carry two dates (Japan time), not five", () => {
  const chart = read("app/research/price/price-chart.tsx");
  assert.match(chart, /const twoDays = interval === "intraday" && local\(bars\[0\]\.at\)\.slice\(0, 10\) !== local\(bars\[n - 1\]\.at\)\.slice\(0, 10\);/);
  assert.match(chart, /\(twoDays \? \[0\.12, 0\.37, 0\.62, 0\.87\] : \[0\.1, 0\.3, 0\.5, 0\.7, 0\.9\]\)/);
  // `label` writes the date whenever the first and last bars' shown dates differ: the same test.
  assert.match(chart, /local\(bars\[0\]\.at\)\.slice\(0, 10\) === local\(bars\[n - 1\]\.at\)\.slice\(0, 10\) \? at\.slice\(11, 16\)/);
});

// Owner, Dec 6: 「前回の株価が一瞬表示される。直して」
test("the watchlist never draws this device's stored price as the row's price; the live answer is drawn as soon as it comes", () => {
  const compiled = ts.transpileModule(read("app/research/watchlist/watchlist.tsx"), { compilerOptions: { module: ts.ModuleKind.CommonJS, jsx: ts.JsxEmit.ReactJSX } }).outputText;
  const stored = { ticker: "MU", price: 690.46, change: 43.51, percentChange: 6.73, currency: "USD", asOf: "2026-11-30T21:00:00.000Z", session: "closed", delayed: false, source: "twelve-data" };
  const render = live => {
    let index = 0; const slots = [];
    const mod = { exports: {} };
    new Function("require", "module", "exports", compiled)(id => {
      if (id === "react") return { useEffect: () => {}, useRef: () => ({ current: null }), useState: initial => { const key = index++; if (!(key in slots)) slots[key] = initial; return [slots[key], () => {}]; } };
      if (id === "react/jsx-runtime") return require(id);
      if (id === "./use-favorite-lists") return { useFavoriteLists: () => ({ lists: [{ id: "default", name: "", tickers: ["MU"] }], names: { MU: "Micron" }, editable: true, ready: true, status: "synced", update: () => true }) };
      if (id === "../price/use-market") return { useQuotes: () => ({ data: live, failed: false, loaded: live !== null }) };
      if (id === "./use-watchlist-snapshot") return { useWatchlistSnapshot: () => ({ quotes: { MU: stored }, owner: null, lists: null }), saveWatchlistQuotes: () => {} };
      if (id === "@/lib/research/favorite-lists") return { watchlistSlots: l => l, sortFavorites: f => f, addFavoriteToList: c => c, favoriteListLimit: 100 };
      if (id === "@/lib/research/watchlist-session") return { quoteForSession: q => q ?? null };
      if (id === "@/lib/research/watchlist-freshness") return { quoteFreshness: () => "recent", freshnessLabel: () => "" };
      if (id === "@/lib/research/watchlist-chart") return { favoriteIntradayChart: () => null };
      if (id === "./use-watchlist-selection") return { useWatchlistSelection: () => ["default", () => {}] };
      if (id === "../use-research-language") return { useResearchLanguage: () => ["ja", () => {}] };
      if (id === "./use-quote-clock") return { useQuoteClock: () => Date.now() };
      if (id === "../price/use-minute") return { useMinute: () => null };
      if (id === "../identity-provider") return { useIdentitySignedIn: () => true };
      if (id === "./desktop-table") return { useDesktopTable: () => false, CapCell: "cap" };
      if (id === "@/lib/research/market-quote") return { shownExtended: () => null };
      if (id === "@/lib/research/us-market-session") return { marketPhase: () => "regular", lastCloseDay: () => null, closeOfDayLabel: () => "" };
      if (id === "./use-watchlist-sectors") return { useWatchlistSectors: () => ({}) };
      if (id === "@/lib/research/watchlist-sector") return { watchlistSector: () => null };
      if (id === "../price/flash-value") return { default: "flash" };
      if (id === "../price/quote-card") return { detailHref: t => `/research/quote/${t}` };
      if (id === "next/navigation") return { useRouter: () => ({ push: () => {} }) };
      if (id === "@/lib/research/display-time") return require("../lib/research/display-time.ts");
      if (id === "@/lib/research/company-short-name") return require("../lib/research/company-short-name.ts");
      if (id.endsWith(".css")) return { default: new Proxy({}, { get: (_, key) => String(key) }) };
      return { default: id };
    }, mod, mod.exports);
    const nodes = n => n && typeof n === "object" ? [n, ...[].concat(n.props?.children ?? []).flat(Infinity).filter(c => c != null).flatMap(nodes)] : [];
    return nodes(mod.exports.default({ companies: [{ ticker: "MU", name: "Micron" }] })).find(n => n.type === "flash");
  };
  // Before the server answers: the empty price, not the stored 690.46 (Nov 30's close).
  const waiting = render(null);
  assert.equal(waiting.props.value, null);
  assert.equal(waiting.props.children, "—");
  // The answer: its price at once.
  const answered = render({ MU: { ...stored, price: 727.08, percentChange: -4.47, asOf: "2026-12-04T21:00:00.000Z" } });
  assert.equal(answered.props.value, 727.08);
  assert.equal(answered.props.children, "727.08");
  assert.match(read("app/research/watchlist/watchlist.tsx"), /: quotes\[ticker\];\n/);
});
