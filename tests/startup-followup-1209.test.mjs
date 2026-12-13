// Startup follow-up, Dec 9 (after release #1286): マーケット, the watchlist, the stock page a 監視22銘柄 link opens for a visitor and
// クジラの足あと still opened in several visible steps on a phone. Each page now reaches its final screen in fewer steps; the final look is unchanged.
import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { firstCharts, DEFAULT_PERIOD } from "../lib/research/market-board-periods.ts";
import { flashScope, nextFlash, startFlash } from "../lib/research/value-flash.ts";
import { navModeBoot } from "../lib/research/nav-mode-boot.ts";
import { ROW_HOLD_MS, rowsWaitForQuotes } from "../lib/research/watchlist-first-paint.ts";
import { quoteStartupScript, STARTUP_LOGOS } from "../lib/research/quote-startup.ts";
import { favoriteStocksKey } from "../lib/research/favorites.ts";
import { EARLY_READ_MS, earlyReadScript, takeEarlyRead } from "../lib/research/early-read.ts";
import { quoteChartUrl } from "../lib/research/quote-chart-url.ts";
import { STOCK_LOGOS } from "../lib/research/stock-logos.ts";

const read = path => readFileSync(new URL(`../${path}`, import.meta.url), "utf8");
const bars = n => Array.from({ length: n }, (_, i) => ({ at: `2026-12-08T10:${String(i).padStart(2, "0")}:00`, open: 1, high: 1, low: 1, close: 1, volume: 1 }));

test("マーケット: the snapshot's first charts are in the chart store from the first render, keyed as the store keys them", () => {
  assert.equal(firstCharts(null), null);
  assert.equal(firstCharts({ charts: {} }), null);
  const charts = firstCharts({ charts: { "USD/JPY": { bars: bars(3), before: bars(1) }, "BTC/USD": { bars: bars(1), before: [] } } });
  // A series too short to draw is left to the page's own read.
  assert.deepEqual(Object.keys(charts), [`USD/JPY:${DEFAULT_PERIOD}`]);
  assert.equal(charts[`USD/JPY:${DEFAULT_PERIOD}`].bars.length, 3);
  const board = read("app/research/price/market-board.tsx");
  // Speed, Dec 10: plus the reader's own symbol and period when the server read it (its cookie; app/research/market/page.tsx).
  assert.match(board, /const store = useChartStore\(key, withInitialChart\(firstCharts\(initialSnapshot\), initialChart \? `\$\{opening\.selected\}:\$\{opening\.period\}` : null, initialChart\)\);/);
});

test("マーケット: the first live answer replacing the server's copy, or another read taking over, does not glow; later changes still do", () => {
  let flash = startFlash(flashScope("USD/JPY", "copy"), 160.9);
  flash = nextFlash(flash, flashScope("USD/JPY", "rows"), 160.88);
  assert.equal(flash.dir, null);
  // The page's 15-second read for the chosen symbol taking over from the minute read of the row: no glow either.
  flash = nextFlash(flash, flashScope("USD/JPY", "watched"), 160.86);
  assert.equal(flash.dir, null);
  flash = nextFlash(flash, flashScope("USD/JPY", "watched"), 160.87);
  assert.equal(flash.dir, "up");
  const board = read("app/research/price/market-board.tsx");
  assert.match(board, /<BigPrice scope=\{flashScope\(selected, priceSource\)\} value/);
  assert.match(board, /const priceSource = board\.items\?\.\[selected\] \? "index" : !indexQuotes\?\.\[selected\] && watched\.items\?\.\[selected\] \? "watched" : !indexQuotes\?\.\[selected\] && rows\.items\?\.\[selected\] \? "rows" : "copy";/);
  assert.match(board, /<ExtLine id=\{flashScope\(item\.id, board\.items\?\.\[item\.id\] \? "index" : "copy"\)\}/);
});

test("every research page: 注目トピック's screen is not part of the shared loading fallback's script", () => {
  const loading = read("app/research/loading.tsx");
  assert.doesNotMatch(loading, /^import GeneralNewsScreen/m);
  assert.match(loading, /const GeneralNewsScreen = dynamic\(\(\) => import\("\.\/general-news\/screen"\)\);/);
});

test("bottom menu: the browser / home-screen-app form is marked before the first paint, on every page but the home screen", () => {
  const run = (standalone, legacy) => {
    const attrs = {};
    new Function("window", "navigator", "document", navModeBoot)({ matchMedia: () => ({ matches: standalone }) }, { standalone: legacy }, { documentElement: { setAttribute: (k, v) => { attrs[k] = v; } } });
    return attrs["data-nav-app"];
  };
  assert.equal(run(false, undefined), "0");
  assert.equal(run(true, undefined), "1");
  assert.equal(run(false, true), "1");
  assert.match(read("app/research/layout.tsx"), /__html: memberHintBoot \+ navModeBoot/);
  const nav = read("app/research/bottom-nav.tsx");
  assert.match(nav, /const auto = pathname !== "\/research";/);
  assert.match(nav, /\(browser \|\| auto\) && <div className=\{styles\.spacer\}/);
  const css = read("app/research/bottom-nav.module.css");
  assert.match(css, /\.browser, :global\(html\[data-nav-app="0"\]\) \.auto \{ left:0; right:0; bottom:0; \}/);
  assert.match(css, /:global\(html\[data-nav-app="1"\]\) \.spacer \{ display:none; \}/);
  // The glow is placed from the stylesheet until measured: one 1fr column per step, the 84px search column skipped after the second.
  assert.match(nav, /translateX\(calc\(var\(--nav-pad-l\) \+ \$\{\(index >= 3 \? index - 1 : index\) \* 100\}%\$\{index >= 3 \? " \+ 84px" : ""\}\)\)/);
});

test("watchlist: signed-out note from the first HTML, the toolbar in the loading state, rows wait for the first prices", () => {
  assert.match(read("app/research/identity-provider.tsx"), /const \[knownVisitor\] = useState\(\(\) => visitor && pathname !== "\/research"\);/);
  const page = read("app/research/watchlist/page.tsx");
  // Synchronous: an awaiting page would stream the full-screen loading mark first.
  assert.match(page, /export const dynamic = "force-dynamic";/);
  assert.match(page, /export default function WatchlistPage\(\)/);
  assert.match(page, /initialNow=\{requestTime\(\)\}/);
  const list = read("app/research/watchlist/watchlist.tsx");
  assert.match(list, /const minute = useMinute\(initialNow, \{ freshOnClient: true \}\);/);
  assert.match(list, /const listsRead = !\(!ready && \(status === "loading" \|\| status === "guest"\)\);/);
  assert.equal(list.match(/\{toolbar\}/g)?.length, 2);
  assert.equal(ROW_HOLD_MS, 4_000); // speed-1209: long enough for a phone's first price answer (tests/speed-startup-1209.test.mjs)
  assert.equal(rowsWaitForQuotes({ listsRead: false, count: 8, quotesLoaded: false, holdOver: false }), false);
  assert.equal(rowsWaitForQuotes({ listsRead: true, count: 8, quotesLoaded: false, holdOver: false }), true);
  assert.equal(rowsWaitForQuotes({ listsRead: true, count: 8, quotesLoaded: true, holdOver: false }), false);
  assert.equal(rowsWaitForQuotes({ listsRead: true, count: 8, quotesLoaded: false, holdOver: true }), false);
  // An empty list shows its empty state at once.
  assert.equal(rowsWaitForQuotes({ listsRead: true, count: 0, quotesLoaded: false, holdOver: false }), false);
});

test("watchlist: the first rows' logo tiles are asked for with the quotes, only for tickers that have one", () => {
  const head = [], window = {};
  const document = { cookie: "__client_uat=0", visibilityState: "visible", head: { appendChild: link => head.push(link.href) }, createElement: () => ({}) };
  const withLogo = [...STOCK_LOGOS].slice(0, 14);
  const tickers = ["ZZZZ", ...withLogo];
  assert.ok(!STOCK_LOGOS.has("ZZZZ"));
  new Function("window", "document", "location", "localStorage", "sessionStorage", "fetch", quoteStartupScript)(
    window, document, { pathname: "/research/watchlist" }, { getItem: key => key === favoriteStocksKey ? JSON.stringify(tickers) : null }, { getItem: () => null },
    async () => ({ ok: true, json: async () => ({ ok: true }) }));
  assert.equal(STARTUP_LOGOS, 12);
  assert.deepEqual(head, withLogo.slice(0, STARTUP_LOGOS - 1).map(ticker => `/logos/${encodeURIComponent(ticker)}.png`));
});

test("early reads: started by the first HTML, adopted once by the same address, never kept past their time", async () => {
  assert.throws(() => earlyReadScript("https://example.com/x"));
  assert.doesNotMatch(earlyReadScript("/api/research/x?q=</script>"), /<\/script>/);
  const window = {}, asked = [];
  new Function("window", "fetch", earlyReadScript("/api/research/whales"))(window, async url => { asked.push(url); return { ok: false, status: 403, json: async () => ({ ok: false, error: "pro-required" }) }; });
  assert.deepEqual(asked, ["/api/research/whales"]);
  globalThis.window = window;
  try {
    assert.equal(takeEarlyRead("/api/research/other"), null);
    assert.deepEqual(await takeEarlyRead("/api/research/whales"), { ok: false, status: 403, body: { ok: false, error: "pro-required" } });
    assert.equal(takeEarlyRead("/api/research/whales"), null);
    window.__techPhaseEarly = { "/api/research/whales": { at: Date.now() - EARLY_READ_MS - 1, answer: Promise.resolve(null) } };
    assert.equal(takeEarlyRead("/api/research/whales"), null);
  } finally { delete globalThis.window; }
});

test("stock page: logo preloaded, market state from the server's time, the chart read started with the HTML when no copy was ready", () => {
  const page = read("app/research/quote/[ticker]/page.tsx");
  assert.match(page, /if \(STOCK_LOGOS\.has\(ticker\)\) preload\(`\/logos\/\$\{encodeURIComponent\(ticker\)\}\.png`, \{ as: "image", fetchPriority: "high" \}\);/);
  assert.match(page, /if \(initial\?\.chart\) return detail;\n\s+return <><script dangerouslySetInnerHTML=\{\{ __html: earlyReadScript\(quoteChartUrl\(ticker, "15m"\)\) \}\} \/>\{detail\}<\/>;/);
  assert.equal(quoteChartUrl("BRK.B", "15m"), "/api/research/market/chart?ticker=BRK.B&period=15m");
  assert.equal(quoteChartUrl("MU", "ytd"), "/api/research/market/chart?ticker=MU&range=ytd");
  const detail = read("app/research/price/quote-detail.tsx");
  assert.match(detail, /const url = quoteChartUrl\(ticker, range\), early = takeEarlyRead\(url\);/);
  assert.equal(detail.match(/<Status quote=\{quote\} ja=\{ja\} update updatedAt=\{receivedAt\} initialNow=\{initialNow\} \/>/g)?.length, 2);
  assert.match(read("app/research/price/quote-card.tsx"), /const minute = useMinute\(initialNow\);/);
});

test("クジラの足あと: the PRO loading form while membership is checked; the data read starts with the HTML for a reader with a session", () => {
  const screen = read("app/research/whales/screen.tsx");
  assert.match(screen, /\{plan === null && <><WhaleTabBar tab=\{tab\} onChange=\{setTab\} ja=\{ja\} \/><p role="status" className=\{styles\.note\}>\{t\("データを読み込み中…", "Loading data…"\)\}<\/p><\/>\}/);
  assert.doesNotMatch(screen, /t\("会員情報を確認中…"/);
  // FREE readers still get the PRO notice and no data; the owner's accounts are PRO here (owner, Nov 13).
  assert.match(screen, /const plan = owner \|\| initial \? "pro" : memberPlan \?\? \(settled \? "free" : null\);/);
  assert.match(screen, /\{plan === "free" && <div className=\{styles\.lock\}>/);
  assert.match(screen, /const early = takeEarlyRead\(WHALES_URL\);/);
  const page = read("app/research/whales/page.tsx");
  // No server-side cookie await (it would stream the loading mark first); the script itself skips a signed-out visitor.
  assert.doesNotMatch(page, /cookies\(\)/);
  assert.match(page, /earlyReadScript\(WHALES_URL, \{ session: true \}\)/);
  const asked = cookie => { const urls = []; new Function("window", "document", "fetch", earlyReadScript("/api/research/whales", { session: true }))({}, { cookie }, async url => { urls.push(url); return { ok: true, status: 200, json: async () => ({}) }; }); return urls.length; };
  assert.equal(asked(""), 0);
  assert.equal(asked("__client_uat=0; tp-lang=ja"), 0);
  assert.equal(asked("__client_uat=1765000000"), 1);
  assert.equal(asked("__client_uat_AbC=1765000000"), 1);
  assert.equal(asked("tp-member-hint=pro.0.0.0.1799999999999"), 1);
});
