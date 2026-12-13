import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { createRequire } from "node:module";
import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import ts from "typescript";
import { quoteStartupScript, takeQuoteStartup } from "../lib/research/quote-startup.ts";
import { takeWarmFavorites, FAVORITES_WARM_MS } from "../lib/research/watchlist-warm.ts";
import { parseWatchlistSnapshot, serializeWatchlistSnapshot, watchlistSnapshotKey, withLists } from "../lib/research/watchlist-snapshot.ts";
import { fastRefreshUseful } from "../lib/research/twelve-budget.ts";

// Watchlist-speed-1213 (owner: 「お気に入りを開くのが遅い」, iPhone, production).
const read = path => readFileSync(new URL(`../${path}`, import.meta.url), "utf8");
const pageUrl = tickers => `/api/research/market/quotes?tickers=${encodeURIComponent(tickers.join(","))}&history=1&fast=1`;
const token = expSeconds => `h.${Buffer.from(JSON.stringify({ exp: expSeconds, sub: "user_x" })).toString("base64url")}.s`;
const nowSeconds = () => Math.floor(Date.now() / 1000);

function run({ cookie, local = {}, favorites = { ok: true, document: { lists: [{ id: "default", name: "", tickers: ["AMD", "MU"] }] } } }) {
  const window = {}, asked = [];
  const storage = values => ({ getItem: key => values[key] ?? null });
  new Function("window", "document", "location", "localStorage", "sessionStorage", "fetch", quoteStartupScript)(
    window, { cookie, visibilityState: "visible", head: { appendChild() {} }, createElement: () => ({}) }, { pathname: "/research/watchlist" }, storage(local), storage({}),
    async url => { asked.push(url); return { ok: true, status: 200, json: async () => url.includes("favorites") ? favorites : { ok: true, quotes: {} } }; });
  return { window, asked };
}
const owner = "uat:1733000000";
const snapshot = tickers => serializeWatchlistSnapshot(withLists(parseWatchlistSnapshot(null), owner, { lists: [{ id: "default", name: "", tickers }], names: {} }));

test("outside U.S. stock hours the 15-second refresh is skipped (the close cannot change); around-the-clock symbols keep it", () => {
  const saturday = Date.parse("2026-12-12T15:00:00Z"), weekdayNight = Date.parse("2026-12-10T03:00:00Z"), trading = Date.parse("2026-12-10T15:00:00Z");
  assert.equal(fastRefreshUseful(["NVDA", "MU"], saturday), false);
  assert.equal(fastRefreshUseful(["NVDA"], weekdayNight), false);
  assert.equal(fastRefreshUseful(["NVDA"], trading), true);
  assert.equal(fastRefreshUseful(["NVDA", "BTC/USD"], saturday), true);
  const data = read("lib/research/market-data.ts");
  assert.match(data, /if \(fast && !fastRefreshUseful\(tickers, Date\.now\(\)\)\) granted = false;\n  else if \(fast\) \{/);
});

test("the account's lists need only the session check, not the membership and billing reads", () => {
  const route = read("app/api/research/favorites/route.ts");
  assert.doesNotMatch(route, /await getMembership\(|import \{ getMembership/);
  assert.match(route, /const \{ userId \} = await auth\(\);/);
  assert.match(route, /if \(member\.status !== "signed-in"\) return reply\(member\.status === "signed-out" \? 401 : 503/);
  // Same storage key for the account's lists.
  assert.match(route, /createHmac\("sha256", token\)\.update\(`favorites:\$\{member\.userId\}`\)/);
});

test("signed in with an unexpired session token: the first HTML asks for the account's lists beside the quotes, adopted once", async () => {
  const cookie = `__client_uat=1733000000; __session=${token(nowSeconds() + 50)}`;
  const { window, asked } = run({ cookie, local: { [watchlistSnapshotKey]: snapshot(["GOOGL", "META"]) } });
  assert.deepEqual(asked, [pageUrl(["GOOGL", "META"]), "/api/research/favorites"]);
  globalThis.window = window;
  try {
    const reply = await takeWarmFavorites();
    assert.equal(reply.status, 200);
    assert.deepEqual(reply.body.document.lists[0].tickers, ["AMD", "MU"]);
    assert.equal(takeWarmFavorites(), null, "used once");
    window.__techPhaseFavoritesStartup = { startedAt: Date.now() - FAVORITES_WARM_MS - 1, reply: Promise.resolve(null) };
    assert.equal(takeWarmFavorites(), null, "an old read is not used");
  } finally { delete globalThis.window; }
});

test("no copy of this sign-in's lists: the quotes start when the account's lists arrive; an expired token or a guest asks nothing extra", async () => {
  const fresh = `__client_uat=1733000000; __session=${token(nowSeconds() + 50)}`;
  const { window, asked } = run({ cookie: fresh });
  assert.deepEqual(asked, ["/api/research/favorites"]);
  await window.__techPhaseFavoritesStartup.reply; await new Promise(resolve => setTimeout(resolve, 0));
  assert.deepEqual(asked, ["/api/research/favorites", pageUrl(["AMD", "MU"])]);
  globalThis.window = window;
  try { assert.ok(takeQuoteStartup(pageUrl(["AMD", "MU"]))); } finally { delete globalThis.window; }
  assert.deepEqual(run({ cookie: `__client_uat=1733000000; __session=${token(nowSeconds() - 10)}` }).asked, []);
  assert.deepEqual(run({ cookie: "__client_uat=1733000000; __session=broken" }).asked, []);
  assert.deepEqual(run({ cookie: "__client_uat=1733000000" }).asked, []);
  const refused = run({ cookie: fresh, favorites: { ok: false } });
  await refused.window.__techPhaseFavoritesStartup.reply; await new Promise(resolve => setTimeout(resolve, 0));
  assert.deepEqual(refused.asked, ["/api/research/favorites"]);
  const guest = run({ cookie: `__client_uat=0; __session=${token(nowSeconds() + 50)}`, local: { "tech-phase:favorite-stocks:v1": '["NVDA"]' } });
  assert.deepEqual(guest.asked, [pageUrl(["NVDA"])]);
});

test("the お気に入り tab prefetches its whole route; a page drawn after a menu touch takes this device's time, the first HTML the server's", () => {
  const nav = read("app/research/bottom-nav.tsx");
  assert.match(nav, /prefetch=\{tab\.key === "watchlist" \? true : undefined\}/);
  assert.match(nav, /onPointerDown=\{tab\.key === "watchlist" \? warmWatchlist : undefined\}/);
  assert.match(read("app/research/watchlist/watchlist.tsx"), /const minute = useMinute\(initialNow, \{ freshOnClient: true \}\);/);
  const hook = read("app/research/price/use-minute.ts");
  assert.match(hook, /const clientRender = useSyncExternalStore\(noSubscribe, \(\) => true, \(\) => false\);/);
  assert.match(hook, /useState<number \| null>\(\(\) => freshOnClient && clientRender \? Date\.now\(\) : initial\);/);
});

test("the first HTML keeps the server's time with freshOnClient (hydration agrees)", () => {
  const out = ts.transpileModule(read("app/research/price/use-minute.ts"), { compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022 } }).outputText;
  const mod = { exports: {} };
  new Function("require", "module", "exports", out)(createRequire(import.meta.url), mod, mod.exports);
  const Probe = ({ at }) => `${mod.exports.useMinute(at, { freshOnClient: true })}|${mod.exports.useMinute(at)}`;
  assert.equal(renderToStaticMarkup(createElement(Probe, { at: 1765000000000 })), "1765000000000|1765000000000");
});
