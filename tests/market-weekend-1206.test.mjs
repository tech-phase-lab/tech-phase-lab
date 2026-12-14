import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { createRequire } from "node:module";
import ts from "typescript";
import { inWeekendClosure, seriesTimezone, sessionBars, sessionDate, sessionWeeks, twoHourPages, weekendClosedNow, weekendQuote, weekendReopen, withoutWeekendBars } from "../lib/research/market-weekend.ts";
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
  for (const id of ["SPY", "NVDA"]) assert.deepEqual(seriesTimezone(id, "15min"), {}, id);
  // COMEX copper ("HG1") comes in Sydney time too (its 15-minute bar of Fri Dec 4 19:15 New York came as "2026-12-05 11:15:00").
  assert.deepEqual(seriesTimezone("HG1", "15min"), { timezone: "America/New_York" });
  const source = read("lib/research/market-data.ts");
  // The bar loader asks with it, keeps those copies under a key of their own (a copy in the provider's Sydney / UTC stamps is never read again)
  // and drops the closed weekend hours before the copy is shared.
  assert.match(source, /const zone = seriesTimezone\(ticker, interval\);/);
  assert.match(source, /`\$\{ticker\}\|\$\{interval\}\|\$\{size\}\$\{zone\.timezone \? "\|ny" : ""\}\$\{bySession \? "\|session" : ""\}`/);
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
      if (id === "@/lib/research/watchlist-first-paint") return { ...require("../lib/research/watchlist-first-paint.ts"), heldLogoTickers: () => [] };
      if (id === "./use-watchlist-snapshot") return { useWatchlistSnapshot: () => ({ quotes: { MU: stored }, owner: null, lists: null }), saveWatchlistQuotes: () => {} };
      if (id === "@/lib/research/favorite-lists") return { watchlistSlots: l => l, sortFavorites: f => f, addFavoriteToList: c => c, favoriteListLimit: 100, isDefaultListName: () => false, listDisplayName: (name, index, ja) => name || (ja ? `マイリスト${index + 1}` : `My list ${index + 1}`) };
      if (id === "@/lib/research/watchlist-session") return { quoteForSession: q => q ?? null };
      if (id === "@/lib/research/watchlist-freshness") return { quoteFreshness: () => "recent", freshnessLabel: () => "" };
      if (id === "@/lib/research/watchlist-chart") return { favoriteIntradayChart: () => null, watchlistSessionChart: () => null };
      if (id === "@/lib/research/watchlist-close-view") return require("../lib/research/watchlist-close-view.ts");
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
    const all = nodes(mod.exports.default({ companies: [{ ticker: "MU", name: "Micron" }] }));
    const flash = all.find(n => n.type === "flash");
    return { props: flash?.props, texts: all.flatMap(n => [].concat(n.props?.children ?? [])).filter(c => typeof c === "string" || typeof c === "number").map(String) };
  };
  // Before the server answers: never the stored 690.46 (Nov 30's close). The rows wait as outlines for the first answer (startup-followup,
  // Dec 9; after ROW_HOLD_MS they show the empty price 「—」, lib/research/watchlist-first-paint.ts).
  const waiting = render(null);
  assert.equal(waiting.props, undefined);
  assert.ok(!waiting.texts.some(text => text.includes("690.46")));
  // The answer: its price at once.
  const answered = render({ MU: { ...stored, price: 727.08, percentChange: -4.47, asOf: "2026-12-04T21:00:00.000Z" } });
  assert.equal(answered.props.value, 727.08);
  assert.equal(answered.props.children, "727.08");
  assert.match(read("app/research/watchlist/watchlist.tsx"), /: quotes\[ticker\];\n/);
});

// Owner, Dec 6: 「土日は金曜の値動きを出してください。株価カードと同じく、最後に取引があった日の終値と、その前の取引日の終値を比べる形で」
// and 「ユーロドル、ポンドドル、銀、銅、プラチナとかも全部やってください」.
test("every FX pair and commodity on the site has its weekend window; crypto none", () => {
  for (const id of ["USD/JPY", "EUR/JPY", "EUR/USD", "GBP/USD"]) assert.equal(weekendReopen(id), 17 * 60, id);
  for (const id of ["XAU/USD", "XAG/USD", "XPT/USD", "XCU/USD", "WTI/USD", "HG1"]) assert.equal(weekendReopen(id), 18 * 60, id);
  for (const id of ["BTC/USD", "ETH/USD", "SOL/USD", "XRP/USD"]) assert.equal(weekendReopen(id), null, id);
  // Every non-crypto symbol the board, its snapshot and シェアボード read is covered.
  const source = read("lib/research/market-data.ts");
  const ids = [...source.slice(source.indexOf("export const MARKET_SYMBOLS"), source.indexOf("export const isMarketChartSymbol")).matchAll(/"?([A-Z0-9/]+)"?: \{ variants/g)].map(m => m[1]);
  assert.ok(ids.length >= 15, ids.join(","));
  for (const id of ids) if (id.includes("/") || id === "HG1") assert.equal(weekendReopen(id) === null, /^(BTC|ETH|SOL|XRP)\//.test(id), id);
  // 銅 reads COMEX copper, never the symbol search (it answered Jiangxi Copper's Shanghai share, 28.96 CNY).
  assert.match(source, /"XCU\/USD": \{ variants: \[\{ symbol: "HG1", exchange: "COMMODITY" \}, \{ symbol: "HG1", mic_code: "COMMODITY" \}\] \},/);
  // The closed window is ours, never the provider's is_market_open (true on Sunday, Dec 6).
  const sundayMorning = Date.parse("2026-12-06T05:47:00Z"), sundayFxOpen = Date.parse("2026-12-06T22:30:00Z"), monday = Date.parse("2026-12-07T15:00:00Z");
  assert.equal(weekendClosedNow("USD/JPY", sundayMorning), true);
  assert.equal(weekendClosedNow("USD/JPY", sundayFxOpen), false, "FX is open again at 17:30 Sunday New York time");
  assert.equal(weekendClosedNow("XAU/USD", sundayFxOpen), true, "gold opens at 18:00");
  assert.equal(weekendClosedNow("XAU/USD", monday), false);
  assert.equal(weekendClosedNow("BTC/USD", sundayMorning), false);
  assert.equal(weekendClosedNow("USD/JPY", Date.parse("2026-12-04T21:59:00Z")), false, "Friday 16:59");
  assert.equal(weekendClosedNow("USD/JPY", Date.parse("2026-12-04T22:00:00Z")), true, "Friday 17:00");
});

const hour = (at, open, high, low, close) => ({ at, open, high, low, close, volume: null });
/** Hourly bars, New York time, Wednesday evening to Sunday: Thursday's session ends at `thu`, Friday's at `fri`; the weekend carries noise at `noise`. */
function hours({ thu, fri, noise, high, low }) {
  const out = [];
  for (let h = 17; h < 24; h++) out.push(hour(`2026-12-02 ${clock(h * 60)}`, thu - 1, thu - 0.5, thu - 1.5, thu - 1));
  for (let h = 0; h < 17; h++) out.push(hour(`2026-12-03 ${clock(h * 60)}`, thu, thu, thu, h === 16 ? thu : thu - 1));
  for (let h = 17; h < 24; h++) out.push(hour(`2026-12-03 ${clock(h * 60)}`, thu, thu, thu, thu));
  for (let h = 0; h < 17; h++) out.push(hour(`2026-12-04 ${clock(h * 60)}`, fri, h === 10 ? high : fri, h === 12 ? low : fri, fri));
  for (const day of ["2026-12-04", "2026-12-05", "2026-12-06"]) for (let h = day === "2026-12-04" ? 17 : 0; h < 24; h++) out.push(hour(`${day} ${clock(h * 60)}`, noise, noise + 0.01, noise - 0.01, noise));
  return out.filter(bar => bar.at < "2026-12-06 01:00:00");
}
const provider = (price, extra = {}) => ({ ticker: "x", name: "x", exchange: "Forex", currency: "USD", price, change: 0.0045, percentChange: 0.0028, previousClose: price, open: price, high: price, low: price, volume: null, week52Low: null, week52High: null, asOf: "2026-12-06T04:50:00.000Z", marketOpen: true, extended: null, session: "2026-12-06", lastTradeAt: null, ...extra });

test("over the weekend the card shows Friday's close and its change from Thursday's close (Twelve Data hourly closes, Dec 3 / Dec 4)", () => {
  const now = Date.parse("2026-12-06T05:47:00Z");
  // USD/JPY: Thursday 16:00–17:00 bar closed 160.88835, Friday's 160.71725 (the provider's quote said 160.69861, +0.00%).
  const yen = weekendQuote(provider(160.69861), "USD/JPY", hours({ thu: 160.88835, fri: 160.71725, noise: 160.695, high: 161.2, low: 160.5 }), now);
  assert.equal(yen.price, 160.71725);
  assert.equal(yen.previousClose, 160.88835);
  assert.ok(Math.abs(yen.change - (160.71725 - 160.88835)) < 1e-9);
  assert.equal(yen.percentChange.toFixed(3), "-0.106");
  assert.equal(yen.high, 161.2); assert.equal(yen.low, 160.5);
  assert.equal(yen.marketOpen, false);
  assert.equal(yen.asOf, "2026-12-04T22:00:00.000Z");
  // XAU/USD: 3733.6651 → 3792.38851, +1.57% (the provider's quote said 3790.53, −0.00%).
  const gold = weekendQuote(provider(3790.53506), "XAU/USD", hours({ thu: 3733.6651, fri: 3792.38851, noise: 3790.47, high: 3793.3, low: 3704.5 }), now);
  assert.equal(gold.price, 3792.38851);
  assert.equal(gold.percentChange.toFixed(2), "1.57");
  // On a weekday, for crypto, or without both closes, nothing changes (the provider's quote is kept).
  assert.equal(weekendQuote(provider(160.7), "USD/JPY", hours({ thu: 1, fri: 2, noise: 2, high: 3, low: 1 }), Date.parse("2026-12-03T15:00:00Z")), null);
  assert.equal(weekendQuote(provider(44000), "BTC/USD", hours({ thu: 1, fri: 2, noise: 2, high: 3, low: 1 }), now), null);
  assert.equal(weekendQuote(provider(160.7), "USD/JPY", hours({ thu: 1, fri: 2, noise: 2, high: 3, low: 1 }).filter(bar => !bar.at.startsWith("2026-12-03")), now), null);
  // Saturday and Sunday before the reopen read the same Friday.
  assert.equal(weekendQuote(provider(160.7), "EUR/USD", hours({ thu: 1.0841, fri: 1.08275, noise: 1.083, high: 1.09, low: 1.08 }), Date.parse("2026-12-05T18:00:00Z")).price, 1.08275);
  const source = read("lib/research/market-data.ts");
  assert.match(source, /return \{ variant, quote: await weekendBoardQuote\(id, symbol, extra, quote, tier\) \};/);
  assert.match(source, /interval: "1h", outputsize: "120", order: "desc", timezone: "America\/New_York"/);
});

test("the daily chart loses the Sunday-dated bar of FX and metals (closed hours only); weekly bars and crypto keep theirs", () => {
  const daily = ["2026-12-03", "2026-12-04", "2026-12-05", "2026-12-06"].map(at => bar(at, 1, 1, 1, 1));
  assert.deepEqual(withoutWeekendBars("XAU/USD", daily, "1day").map(b => b.at), ["2026-12-03", "2026-12-04", "2026-12-05"]);
  assert.deepEqual(withoutWeekendBars("EUR/USD", daily, "1day").length, 3);
  assert.equal(withoutWeekendBars("XAU/USD", daily, "1week").length, 4);
  assert.equal(withoutWeekendBars("BTC/USD", daily, "1day").length, 4);
  assert.equal(withoutWeekendBars("SPY", daily, "1day").length, 4);
  assert.match(read("lib/research/market-data.ts"), /tier\)\), interval\);/);
});

// Owner via coordinator, Dec 6: the 1日 panel closed at 3,791 while the header said $3,792 (the provider's Saturday-dated daily bar). Daily and
// weekly bars of FX and metals follow the New York session: Thursday 17:00 to Friday 17:00 is Friday's bar.
/** 2-hour bars (New York time, starting on odd hours) from Monday Nov 30 01:00 to Sunday Dec 6 03:00; each session's last bar closes at `close(day)`. */
function twoHours(close, weekend) {
  const out = [];
  for (let t = Date.UTC(2026, 10, 30, 1); t <= Date.UTC(2026, 11, 6, 3); t += 2 * 3600_000) {
    const at = new Date(t).toISOString().replace("T", " ").slice(0, 19), day = sessionDate(at), hourOf = Number(at.slice(11, 13));
    const closing = hourOf === 15, value = at >= "2026-12-04 17:00:00" ? weekend : closing ? close(day) : close(day) - 1;
    out.push(hour(at, value, value + (hourOf === 9 ? 5 : 0.01), value - (hourOf === 11 ? 5 : 0.01), value));
  }
  return out;
}
test("daily bars of FX and metals are New York sessions: Friday's bar runs Thursday 17:00 to Friday 17:00 and closes at Friday's close", () => {
  assert.equal(sessionDate("2026-12-03 17:00:00"), "2026-12-04");
  assert.equal(sessionDate("2026-12-04 15:00:00"), "2026-12-04");
  assert.equal(sessionDate("2026-12-06 17:00:00"), "2026-12-07");
  const closes = { "2026-11-30": 3630.8, "2026-12-01": 3606.78, "2026-12-02": 3660.29, "2026-12-03": 3733.6651, "2026-12-04": 3792.38851 };
  const days = sessionBars("XAU/USD", twoHours(day => closes[day] ?? 3600, 3790.47));
  // No Saturday or Sunday bar; Friday's closes at Friday's close (Twelve Data, Dec 4 15:00–17:00 bar: 3792.38851), not the weekend's 3790.47.
  assert.deepEqual(days.map(b => b.at), ["2026-11-30", "2026-12-01", "2026-12-02", "2026-12-03", "2026-12-04"]);
  const friday = days.at(-1);
  assert.equal(friday.close, 3792.38851);
  assert.equal(friday.open, 3792.38851 - 1, "opens with Thursday 17:00's bar (the fixture's bars of a session sit one below its close)");
  // The header's weekend quote (built from the same session) and the panel's last daily bar agree.
  const now = Date.parse("2026-12-06T05:47:00Z");
  const header = weekendQuote(provider(3790.53), "XAU/USD", twoHours(day => closes[day] ?? 3600, 3790.47), now);
  assert.equal(header.price, friday.close);
  assert.deepEqual([header.open, header.high, header.low], [friday.open, friday.high, friday.low]);
  // A metal's Sunday 17:00–19:00 bar (it opens at 18:00) starts Monday's session; FX's Sunday 15:00 bar is closed and dropped.
  const sunday = [hour("2026-12-06 15:00:00", 1, 1, 1, 1), hour("2026-12-06 17:00:00", 2, 3, 1.5, 2.5), hour("2026-12-06 19:00:00", 2.5, 2.6, 2.4, 2.45)];
  assert.deepEqual(sessionBars("XAU/USD", sunday).map(b => [b.at, b.open, b.close]), [["2026-12-07", 2, 2.45]]);
  assert.deepEqual(sessionBars("USD/JPY", sunday).map(b => [b.at, b.open]), [["2026-12-07", 2]]);
});

test("weekly bars close at Friday's close where the sessions reach; older weeks keep the provider's bar; no monthly series exists", () => {
  // Twelve Data's weekly bar of Nov 30 closed at 3790.43657 (a Sunday value); Friday's close was 3792.38851.
  const sessions = [["2026-11-23", 3532.8, 3560], ["2026-11-27", 3560, 3654.4141], ["2026-11-30", 3654.66, 3630.8], ["2026-12-04", 3733.5, 3792.38851]].map(([at, open, close]) => bar(at, open, Math.max(open, close) + 1, Math.min(open, close) - 1, close));
  const provider = [bar("2026-11-16", 3880, 3901, 3503, 3532.82841), bar("2026-11-23", 3532, 3689, 3426, 3654.55725), bar("2026-11-30", 3654, 3793.3, 3571, 3790.43657)];
  const weeks = sessionWeeks(sessions, provider);
  assert.deepEqual(weeks.map(b => [b.at, b.close]), [["2026-11-16", 3532.82841], ["2026-11-23", 3654.4141], ["2026-11-30", 3792.38851]]);
  assert.equal(weeks[2].open, 3654.66);
  // A week the sessions only partly reach keeps the provider's bar.
  assert.strictEqual(sessionWeeks(sessions.slice(1), provider)[1], provider[1]);
  assert.strictEqual(sessionWeeks([], provider), provider);
  // Pages of 5,000 2-hour bars: the 1年 chart's 326 sessions take 2. Weekly bars reuse that daily copy (no 2-hour read of their own).
  assert.equal(twoHourPages(326), 2);
  assert.equal(twoHourPages(66), 1);
  const source = read("lib/research/market-data.ts");
  assert.match(source, /const bySession = \(interval === "1day" \|\| interval === "1week"\) && weekendReopen\(ticker\) !== null;/);
  assert.match(source, /\$\{bySession \? "\|session" : ""\}/);
  assert.match(source, /const sessions = await bars\(ticker, "1day", daily, /);
  assert.match(source, /interval: "2h", outputsize: "5000", order: "desc", timezone: "America\/New_York"/);
  // A refused or failed later page fails the read (the last good copy stays); only "no data" (400 / 404) ends the history early.
  assert.match(source, /if \(page === 0 \|\| isBudgetError\(error\) \|\| !\/ \(400\|404\) \/\.test\(/);
  // The board has no monthly series (1ヶ月 / 6ヶ月 / 1年 are daily bars, 1週間 / 5年 weekly).
  assert.doesNotMatch(read("lib/research/market-board-periods.ts"), /1month/);
});
