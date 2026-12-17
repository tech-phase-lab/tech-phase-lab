// Owner, Dec 18 06:34 JST (「株価の取得も遅くない？」), the stock search's MU card during after hours:
//   header 「アフター取引中 ・ 05:59 JST」 — the quote's own time (Twelve Data last_quote_at = the 15:59 ET minute), 35 minutes old;
//   credit 「06:28 時点」 — the company profile's read time, fixed when the stock was opened, beside a 06:33 after-hours price;
//   the card itself was asked once a minute while a stock's page is asked every 15 seconds.
import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { createRequire } from "node:module";
import ts from "typescript";

const require = createRequire(import.meta.url);
const read = path => readFileSync(new URL(`../${path}`, import.meta.url), "utf8");

const compiled = ts.transpileModule(read("app/research/price/quote-card.tsx"), { compilerOptions: { module: ts.ModuleKind.CommonJS, jsx: ts.JsxEmit.ReactJSX } }).outputText;
const load = now => {
  const mod = { exports: {} };
  new Function("require", "module", "exports", compiled)(id => {
    if (id === "react" || id === "react/jsx-runtime") return require(id);
    if (id === "./use-minute") return { useMinute: () => now };
    if (id === "@/lib/research/us-market-session") return require("../lib/research/us-market-session.ts");
    if (id === "@/lib/research/display-time") return require("../lib/research/display-time.ts");
    if (id === "@/lib/research/market-quote") return require("../lib/research/market-quote.ts");
    if (id === "@/lib/research/watchlist-close-view") return require("../lib/research/watchlist-close-view.ts");
    if (id === "@/lib/research/search-result-card") return require("../lib/research/search-result-card.ts");
    if (id.endsWith(".css")) return { default: new Proxy({}, { get: (_, key) => String(key) }) };
    return { default: id };
  }, mod, mod.exports);
  return mod.exports;
};
const text = node => node == null || typeof node === "boolean" ? "" : typeof node === "string" || typeof node === "number" ? String(node) : Array.isArray(node) ? node.map(text).join("") : text(node.props?.children);

// Production /api/research/market/quotes?tickers=MU, Dec 17 21:36Z: the official close (Twelve Data close = eod = the 15:59 bar's close, 862.47498),
// its own time 20:59Z (15:59 ET), and the after-hours price under way.
const mu = { ticker: "MU", price: 862.47498, change: 60.685, percentChange: 7.56869, currency: "USD", asOf: "2026-12-17T20:59:00.000Z", session: "closed",
  extended: { price: 819.81, percentChange: -4.95, asOf: "2026-12-17T21:33:00.000Z", session: "post", live: true } };
const screenshot = Date.parse("2026-12-17T21:34:00Z"); // 06:34 JST Dec 18, 16:34 ET

test("after hours: the card's state line reads the time of the after-hours price, not the regular session's last minute", () => {
  const mod = load(screenshot);
  assert.equal(mod.latestQuoteTime(mu, "post", screenshot), mu.extended.asOf);
  assert.equal(text(mod.Status({ quote: mu, ja: true })), "アフター取引中 ・ 06:33 JST");
});

test("the quote's own time stays when there is no after-hours price under way", () => {
  const mod = load(screenshot);
  // No after-hours price (ASML and others the provider has none for).
  assert.equal(mod.latestQuoteTime({ ...mu, extended: null }, "post", screenshot), mu.asOf);
  // Yesterday's after-hours price is not today's.
  assert.equal(mod.latestQuoteTime({ ...mu, extended: { ...mu.extended, asOf: "2026-12-16T22:00:00.000Z" } }, "post", screenshot), mu.asOf);
  // During the regular session the quote's last trade is the time.
  const open = Date.parse("2026-12-17T18:00:00Z");
  assert.equal(mod.latestQuoteTime({ ...mu, asOf: "2026-12-17T17:59:00.000Z" }, "regular", open), "2026-12-17T17:59:00.000Z");
  // An after-hours print older than the quote's own time never moves it back.
  assert.equal(mod.latestQuoteTime({ ...mu, asOf: "2026-12-17T21:34:00.000Z" }, "post", screenshot), "2026-12-17T21:34:00.000Z");
});

test("the stock page keeps its own 「更新」 time (the time the page received the price)", () => {
  const mod = load(screenshot);
  assert.equal(text(mod.Status({ quote: mu, ja: true, update: true, updatedAt: Date.parse("2026-12-17T21:33:45Z") })), "アフター取引中 ・ 06:33 JST 更新");
});

test("stock search card: asked every 15 seconds, and its 「時点」 is when the card last received the price", () => {
  const card = read("app/research/price/quote-card.tsx");
  const polled = card.slice(card.indexOf("function PolledQuoteCard"), card.indexOf("export function QuoteCardView"));
  assert.match(polled, /const \{ data, failed, loaded, at \} = useQuotes\(\[ticker\], false, true, false, seed/);
  assert.match(polled, /const received = asOf && at \? new Date\(at\)\.toISOString\(\) : null;/);
  assert.match(polled, /<time dateTime=\{received\}>\{asOfLabel\(displayClock\(received, lang\), lang\)\}<\/time>/);
  assert.match(polled, /asOf=\{shownAsOf\} \/>/);
  // The touch's early read is the same address the card asks, so the card takes it instead of asking again.
  assert.match(read("app/research/stocks/stock-directory.tsx"), /prewarm\(quotesUrl\(\[entry\.ticker\], false, true\)\)/);
  // The wording of the credit row is unchanged.
  assert.match(card, /\{ja \? "提供：Twelve Data" : "Data: Twelve Data"\}<\/p><p className=\{styles\.creditTime\}>\{asOf\}<\/p>/);
});

test("the 15-second reads stay inside the fast tier's budget: one credit per symbol and slot, only while stocks trade", async () => {
  const budget = await import("../lib/research/twelve-budget.ts");
  assert.equal(budget.FAST_SLOT_MS, 15_000);
  assert.equal(budget.FAST_PER_MINUTE, 160);
  assert.equal(budget.fastRefreshUseful(["MU"], Date.parse("2026-12-19T15:00:00Z")), false, "Saturday: no refresh");
  assert.equal(budget.fastRefreshUseful(["MU"], screenshot), true);
});
