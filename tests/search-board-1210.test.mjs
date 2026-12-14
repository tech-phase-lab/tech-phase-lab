import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";

const read = path => readFileSync(new URL(`../${path}`, import.meta.url), "utf8");

// Owner, Dec 10: 「銘柄検索で選んだ後の株価ボードが遅い」. Production (iPhone emulation): the quote was back 0.23 s after the tap, but the card
// held it until the figures came (a slow provider read for a company nobody had opened lately: 1.4 s for ADSK), so the price showed at 1.5 s.
test("stock search: the chosen card shows its price at once from the row, and never waits for the figures", () => {
  const rows = read("app/research/stocks/search-rows.tsx");
  assert.match(rows, /afterPaint\(\(\) => onSelect\(entry, data\?\.\[entry\.ticker\]\)\)/);
  const directory = read("app/research/stocks/stock-directory.tsx");
  assert.match(directory, /setChosenQuote\(rowQuote && rowQuote\.price \? \{ ticker: entry\.ticker, quote: rowQuote, at: Date\.now\(\) \} : null\);/);
  assert.match(directory, /seed=\{chosenQuote\?\.ticker === stock\.ticker \? chosenQuote : null\}/);
  assert.match(read("app/research/stocks/market-workspace.tsx"), /<QuoteCard ticker=\{ticker\} variant="dial" from="search" name=\{name\} star asOf=\{asOf\} seed=\{seed\} \/>/);
  const card = read("app/research/price/quote-card.tsx");
  const polled = card.slice(card.indexOf("function PolledQuoteCard"), card.indexOf("export function QuoteCardView"));
  assert.match(polled, /useQuotes\(\[ticker\], false, false, false, seed \? \{ quotes: \{ \[ticker\]: seed\.quote \}, at: seed\.at \} : null\)/);
  assert.match(polled, /quote=\{data\?\.\[ticker\]\}/, "the price is passed as soon as it is known");
  assert.doesNotMatch(polled, /holding/);
  // The figures keep their places with placeholders while they are on their way, never 「—」 first.
  assert.match(card, /\{factsPending \? <dl className=\{styles\.facts\} aria-busy="true">/);
});

test("stock search: the route and a theme still open a stock without a row quote (navigate flag unchanged)", () => {
  const directory = read("app/research/stocks/stock-directory.tsx");
  assert.match(directory, /async function selectStock\(entry: StockDirectoryEntry, navigate: boolean \| CardQuote = true, searchQuery = query\)/);
  assert.match(directory, /void selectStock\(entry, false\)/);
  assert.match(directory, /const rowQuote = typeof navigate === "object" \? navigate : undefined;/);
});
