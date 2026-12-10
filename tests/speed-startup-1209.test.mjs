// Speed-1209 (owner, production on a phone): ハイテク速報 switched to newer news after opening; 監視22銘柄's 「新着 N」 tags came late and its
// company page's price board was slow; the watchlist opened blank → names → charts and prices; a stock search result gave no feedback
// until the stock opened. Each page now shows its final content in its first paint (or keeps its loading form until it can); looks unchanged.
import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { sessionTokenFresh } from "../lib/research/session-token-fresh.ts";
import { FEED_MEMORY_MS, forgetFeeds, recentFeeds, rememberFeeds } from "../lib/research/feed-memory.ts";
import { firstListTickers, startupQuotesUrl } from "../lib/research/watchlist-warm.ts";
import { HELD_LOGOS, heldLogoTickers, rowsWaitForQuotes } from "../lib/research/watchlist-first-paint.ts";
import { quoteStartupScript } from "../lib/research/quote-startup.ts";
import { favoriteStocksKey } from "../lib/research/favorites.ts";

const read = path => readFileSync(new URL(`../${path}`, import.meta.url), "utf8");
const jwt = payload => `eyJhbGciOiJSUzI1NiJ9.${Buffer.from(JSON.stringify(payload)).toString("base64url")}.sig`;

test("ハイテク速報: a lapsed sign-in token is renewed before the first read; a FREE answer is never drawn for a full viewer", () => {
  const now = 1_800_000_000_000;
  assert.equal(sessionTokenFresh(`__session=${jwt({ exp: now / 1000 + 60 })}`, now), true);
  assert.equal(sessionTokenFresh(`a=1; __session=${jwt({ exp: now / 1000 + 3 })}`, now), false, "within the margin");
  assert.equal(sessionTokenFresh(`__session=${jwt({ exp: now / 1000 - 10 })}`, now), false);
  assert.equal(sessionTokenFresh(`__session=${jwt({ exp: now / 1000 + 60 })}; __session_6WP4b3wS=${jwt({ exp: now / 1000 - 1 })}`, now), false, "every copy must be valid");
  assert.equal(sessionTokenFresh("__client_uat=123", now), false, "no token");
  assert.equal(sessionTokenFresh("__session=garbage", now), false);
  const page = read("app/research/news/flash-page.tsx");
  assert.match(page, /if \(!fullNow\.current \|\| browserSessionTokenFresh\(\)\) return;/);
  assert.match(page, /load: async signal => \{\n\s+await renewFirst\(\);/);
  assert.match(page, /if \(access === "free" && fullNow\.current && !drawnFree\) \{ held\.current\.news = payload;/);
  assert.match(page, /if \(access === "free" && fullNow\.current && !drawnFree\) \{ held\.current\.wire = items; heldBack = true;/);
  assert.match(page, /finally \{ if \(alive && !heldBack\) setWireSettled\(true\); \}/);
  // A held FREE answer is shown when the check ends not full, or after the re-reads still answer FREE; FREE / PRO rules are unchanged.
  assert.match(page, /if \(memberSettled && \(!full \|\| \(served\[kind\] === "free" && rereads\.current\[kind\] >= FULL_REREAD_LIMIT\)\)\)/);
  assert.match(page, /const full = memberPlan === "pro" \|\| ownerAccount \|\| ownerRole;/);
  assert.match(page, /const rows = full \? allRows : freeFlashRows\(allRows/);
});

test("監視22銘柄: the 「新着 N」 tags start from the tab's last full feeds; without them the tiles wait hidden for the first read", () => {
  forgetFeeds();
  assert.equal(recentFeeds(), null);
  rememberFeeds({ ok: true, items: [] }, { ok: true, items: {} }, 1_000);
  assert.deepEqual(recentFeeds(1_000 + FEED_MEMORY_MS - 1)?.at, 1_000);
  assert.equal(recentFeeds(1_000 + FEED_MEMORY_MS), null);
  rememberFeeds(null, { ok: true }, 2_000);
  assert.equal(recentFeeds(2_000)?.at, 1_000, "an unusable answer is not kept");
  forgetFeeds();
  const unread = read("app/research/use-alerts-unread.ts");
  assert.match(unread, /if \(!free\) rememberFeeds\(feed, rawWire\);/);
  assert.match(unread, /function forgetShared\(\) \{ shared = null; forgetFeeds\(\); \}/);
  const hook = read("app/research/companies/use-fresh-companies.ts");
  assert.match(hook, /const \[first\] = useState\(\(\) => enabled && typeof window !== "undefined" \? recentFeeds\(\) : null\);/);
  assert.match(hook, /if \(!free && news\.status === "fulfilled" && wired\.status === "fulfilled"\) rememberFeeds\(news\.value, wired\.value\);/);
  const directory = read("app/research/companies/company-directory.tsx");
  assert.match(directory, /style=\{ready\?undefined:\{visibility:'hidden'\}\}/);
});

test("監視22銘柄 company page: the price card's quote and figures come from the shared copies, past the PRO check, with the server's time", () => {
  const page = read("app/research/companies/[ticker]/page.tsx");
  assert.match(page, /const card = providers\.some\(provider => provider\.ticker === ticker\) \? firstCardWithin\(ticker\) : Promise\.resolve\(null\);/);
  assert.ok(page.indexOf("await requireProPage(") < page.indexOf("firstCardWithin(ticker)"), "read only past the gate (removals-1125)");
  assert.equal(page.match(/initialCard=\{initialCard\} initialNow=\{initialNow\}/g)?.length, 2);
  const server = read("lib/research/card-first-paint.ts");
  // Never the provider: the quote's shared copy, and figures only for the companies whose copies the minute job keeps.
  assert.match(server, /isMonitoredFactsTicker\(ticker\) \? loadMarketFacts\(ticker\)\.catch\(\(\) => null\) : Promise\.resolve\(null\)/);
  const card = read("app/research/price/quote-card.tsx");
  assert.match(card, /const \{ quote, failed, loaded \} = useLiveQuote\(ticker, initial\);/);
  assert.match(card, /<Status quote=\{quote\} ja=\{ja\} at=\{at\} initialNow=\{initialNow\} \/>/);
});

test("watchlist: touching a watchlist link starts the lists, the prices (same address as the page's first poll) and the logos", () => {
  const lists = [{ id: "default", tickers: ["NVDA", "AMD", "nvda", "NVDA"] }, { id: "l2", name: "Two", tickers: ["MU"] }, { id: "l3", tickers: ["TSM"] }];
  assert.deepEqual(firstListTickers(lists, null), ["NVDA", "AMD"]);
  assert.deepEqual(firstListTickers(lists, "l2"), ["MU"]);
  assert.deepEqual(firstListTickers(lists, "l3"), [], "a list without a name is not a saved list");
  assert.deepEqual(firstListTickers(lists, "bad id!"), ["NVDA", "AMD"]);
  // The same address as the HTML's own request (lib/research/quote-startup.ts), so takeQuoteStartup adopts it.
  let started = null;
  const window = {};
  new Function("window", "document", "location", "localStorage", "sessionStorage", "fetch", quoteStartupScript)(
    window, { cookie: "__client_uat=0", visibilityState: "visible", head: { appendChild() {} }, createElement: () => ({}) }, { pathname: "/research/watchlist" },
    { getItem: key => key === favoriteStocksKey ? JSON.stringify(["NVDA", "AMD"]) : null }, { getItem: () => null },
    async url => { started = url; return { ok: true, json: async () => ({ ok: true }) }; });
  assert.equal(started, startupQuotesUrl(["NVDA", "AMD"]));
  const nav = read("app/research/bottom-nav.tsx");
  assert.match(nav, /onPointerDown=\{tab\.key === "watchlist" \? warmWatchlist : undefined\}/);
  assert.equal(read("app/research/site-header.tsx").match(/onPointerDown=\{href === "\/research\/watchlist" \? warmWatchlist : undefined\}/g)?.length, 2);
  const lists2 = read("app/research/watchlist/use-favorite-lists.ts");
  assert.match(lists2, /const warm = early && !init \? takeWarmFavorites\(\) : null;/);
  assert.match(lists2, /if \(reply\.status !== 401\) return/);
});

test("watchlist: the rows wait for the first prices and the first rows' logos (one change), with a longer safety limit", () => {
  assert.equal(HELD_LOGOS, 12);
  const has = ticker => ticker !== "ZZZ";
  assert.deepEqual(heldLogoTickers(["A", "ZZZ", ...Array.from({ length: 20 }, (_, i) => `T${i}`)], has), ["A", ...Array.from({ length: 10 }, (_, i) => `T${i}`)]);
  const base = { listsRead: true, count: 3, quotesLoaded: true, holdOver: false };
  assert.equal(rowsWaitForQuotes({ ...base, logosReady: false }), true);
  assert.equal(rowsWaitForQuotes({ ...base, logosReady: true }), false);
  assert.equal(rowsWaitForQuotes({ ...base, logosReady: false, holdOver: true }), false);
  const list = read("app/research/watchlist/watchlist.tsx");
  assert.match(list, /logosReady: logoKey === "" \|\| logosDone === logoKey/);
});

test("stock search: the touched result is marked pressed at once; the card waits in its final shape for the figures too", () => {
  const rows = read("app/research/stocks/search-rows.tsx");
  assert.match(rows, /onPointerDown=\{event => \{ press\(event\.currentTarget\.closest\("li"\)\); onPrefetch\?\.\(entry\); \}\}/);
  assert.match(rows, /afterPaint\(\(\) => onSelect\(entry, data\?\.\[entry\.ticker\]\)\)/);
  assert.match(rows, /row\.addEventListener\("pointercancel", release, \{ once: true \}\);/);
  assert.match(read("app/research/stocks/search-redesign.module.css"), /\.row\[data-pressed\]\{border-color:rgba\(127,227,192,\.62\);/);
  const card = read("app/research/price/quote-card.tsx");
  // Speed, Dec 10: the price no longer waits for the figures; their places hold placeholders until they come (tests/search-board-1210.test.mjs).
  assert.match(card, /const factsPending = variant === "dial" && !factsState\.loaded && waitOver !== ticker;/);
  // The figures start with the tap (the click), never with a touch that may only scroll.
  assert.match(rows, /warmFigures\(entry\.ticker\); afterPaint/);
  assert.doesNotMatch(rows.slice(rows.indexOf("onPointerDown="), rows.indexOf("onClick=")), /warmFigures|factsUrl/);
});
