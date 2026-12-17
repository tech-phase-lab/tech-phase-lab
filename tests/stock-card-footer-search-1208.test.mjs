import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";

const read = path => readFileSync(new URL(path, import.meta.url), "utf8");
const card = read("../app/research/price/quote-card.tsx");
const price = read("../app/research/price/price.module.css");
const market = read("../app/research/price/use-market.ts");
const workspace = read("../app/research/stocks/market-workspace.tsx");
const workspaceStyles = read("../app/research/stocks/market-workspace.module.css");
const directory = read("../app/research/stocks/stock-directory.tsx");
const rows = read("../app/research/stocks/search-rows.tsx");

test("stock search card: 「提供：Twelve Data」 and 「23:07 時点」 share one row, one baseline, with no extra gap below (owner, Dec 8)", () => {
  // The time goes into the card's credit row instead of a paragraph of its own under it.
  assert.match(workspace, /<QuoteCard ticker=\{ticker\} variant="dial" from="search" name=\{name\} star asOf=\{asOf\} seed=\{seed\} \/>/);
  assert.doesNotMatch(workspace, /className=\{styles\.asOf\}/);
  assert.doesNotMatch(workspaceStyles, /\.asOf\s*\{/);
  assert.match(card, /const credit = asOf \? <div className=\{styles\.creditRow\}><p className=\{styles\.credit\}>\{ja \? "提供：Twelve Data" : "Data: Twelve Data"\}<\/p><p className=\{styles\.creditTime\}>\{asOf\}<\/p><\/div>/);
  // Every state of the card ends with the same credit (loading, unavailable, hidden numbers, the card itself).
  assert.equal((card.match(/\{credit\}<\/>/g) ?? []).length, 4);
  assert.doesNotMatch(card, /<\/section><p className=\{styles\.credit\}>/);
  assert.match(price, /\.creditRow\{display:flex;justify-content:space-between;align-items:baseline;gap:12px;margin:0 2px 0 0\}/);
  assert.match(price, /\.creditRow \.credit\{margin:0\}/);
  // No cramming: the credit keeps its 11.5px and the time keeps the 11px it had under the card; the time never wraps.
  assert.match(price, /\.credit\{margin:0 0 18px;font-size:11\.5px;line-height:1\.6;color:#8c98ab\}/);
  assert.match(price, /\.creditTime\{margin:0;flex:none;color:#7d8a9a;font-size:11px;font-variant-numeric:tabular-nums;white-space:nowrap\}/);
  assert.doesNotMatch(price, /\.creditTime\{[^}]*letter-spacing/);
});

test("the dial card waits for its first price in its final shape, so the answer fills it in instead of growing it", () => {
  assert.match(card, /if \(!quote && !loaded && variant === "dial"\) return <><section className=\{`\$\{styles\.card\} \$\{frame\}`\} aria-busy="true"/);
  const skeleton = card.slice(card.indexOf('if (!quote && !loaded && variant === "dial")'), card.indexOf("if (!quote) return"));
  for (const part of ["styles.priceRow", "styles.dialLeft", "styles.priceLine", "styles.both", "<Dial position={null}", "styles.facts", "styles.ext"]) assert.ok(skeleton.includes(part), part);
  assert.match(skeleton, /role="status">\{ja \? "株価を読み込み中…" : "Loading the price…"\}/);
  // Pre-market / after hours: the extended line's place is kept too.
  assert.match(card, /const waiting = phase === "pre" \|\| phase === "post" \? phase : null;/);
  assert.match(price, /\.skeleton\{color:transparent!important;/);
  assert.match(price, /@media \(prefers-reduced-motion:reduce\)\{\.skeleton\{animation:none\}\}/);
});

test("choosing a result draws its card at once and reads the price alongside the profile, not after it", () => {
  // One card for the chosen result and, once read, its profile: the same key, so it is never drawn twice.
  assert.match(directory, /const stock = profile \?\? chosen;/);
  assert.match(directory, /<MarketWorkspace key=\{`stock:\$\{stock\.ticker\}`\} ticker=\{stock\.ticker\} exchange=\{stock\.exchange\} name=\{stock\.name\} lang=\{lang\} introduction=\{profile\?\.introduction\} network=\{profile\?\.network\} asOf=\{asOfNote\} seed=\{chosenQuote\?\.ticker === stock\.ticker \? chosenQuote : null\} \/>/);
  assert.match(directory, /setChosen\(entry\);/);
  // The loading box only when there is nothing to draw yet.
  assert.match(directory, /\{profileLoading && !stock && !directQuote && <div className=\{polish\.profileLoading\}/);
  // The profile read a touch started is taken by the click (kept 10 seconds, used once).
  assert.match(directory, /const \{ ok, data \} = await readProfile\(entry\.ticker\);\n      profileReads\.delete\(entry\.ticker\);/);
  assert.match(directory, /if \(held && Date\.now\(\) - held\.at < 10_000\) return held\.answer;/);
  // Leaving the stock or typing a new search forgets the chosen result.
  assert.equal((directory.match(/setChosen\(null\);/g) ?? []).length, 2);
});

test("a pressed result starts its profile and its light price read before the click, never the heavier figures", () => {
  // Speed-1209: the pointer-down also marks the card pressed; the click draws the stock on the next frame (tests/speed-startup-1209.test.mjs).
  assert.match(rows, /onPointerDown=\{event => \{ press\(event\.currentTarget\.closest\("li"\)\); onPrefetch\?\.\(entry\); \}\}/);
  assert.match(rows, /afterPaint\(\(\) => onSelect\(entry, data\?\.\[entry\.ticker\]\)\)/);
  assert.doesNotMatch(rows, /onPointerEnter|onMouseEnter/, "hovering over the list reads nothing");
  assert.match(directory, /onPrefetch=\{prefetchStock\}/);
  const prefetch = directory.slice(directory.indexOf("function prefetchStock"), directory.indexOf("function exchangeLabel"));
  assert.match(prefetch, /readProfile\(entry\.ticker\)/);
  assert.match(prefetch, /if \(!window\.matchMedia\("\(min-width:1024px\)"\)\.matches\) prewarm\(quotesUrl\(\[entry\.ticker\], false, true\)\);/);
  assert.doesNotMatch(prefetch, /factsUrl|facts\?/, "the figures cost the provider's heavier reads");
  // The card's first read takes a warm answer (10 seconds, used once); later reads ask again as before.
  assert.match(market, /const WARM_MS = 10_000;/);
  assert.match(market, /const warmed = !early && first \? takeWarm\(url\) : null;\n        first = false;/);
  assert.match(market, /warm\.delete\(url\);/);
  assert.match(market, /fetch\(url, \{ signal, cache: "no-store" \}\)/);
  assert.match(market, /export const quotesUrl = /);
  assert.match(market, /tickers\.length \? quotesUrl\(tickers, history, fast\) : null/);
});
