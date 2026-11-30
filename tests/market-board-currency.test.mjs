import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { boardCurrency, boardCurrencyOk } from "../lib/research/market-board-currency.ts";

test("XCU/USD: a non-USD copper quote is never shown (owner, Nov 30: production showed 418.5 INR)", () => {
  assert.equal(boardCurrency("XCU/USD"), "USD");
  assert.equal(boardCurrencyOk("XCU/USD", { currency: "INR", price: 418.5 }), false);
  assert.equal(boardCurrencyOk("XCU/USD", { currency: "EUR" }), false);
  assert.equal(boardCurrencyOk("XCU/USD", { currency: undefined }), false);
  assert.equal(boardCurrencyOk("XCU/USD", null), false);
  assert.equal(boardCurrencyOk("XCU/USD", { currency: "USD", price: 5.1 }), true);
  // Other board symbols are not checked: a forex quote names no currency (parseQuote reads it as USD), and USD/JPY must stay on the board.
  assert.equal(boardCurrencyOk("SPY", { currency: "USD" }), true);
  assert.equal(boardCurrencyOk("USD/JPY", { currency: "USD" }), true);
  assert.equal(boardCurrencyOk("XAU/USD", { currency: "USD" }), true);
});

test("XCU/USD asks for HG1 first and every board path applies the currency check", () => {
  const src = readFileSync(new URL("../lib/research/market-data.ts", import.meta.url), "utf8");
  // HG1 alone is Homag Group (Frankfurt, EUR); with type Commodity it is the provider's "Copper Spot".
  assert.match(src, /"XCU\/USD": \{ variants: \[\{ symbol: "HG1", type: "Commodity" \}/);
  // A fresh answer (including the symbol-search fallback, which goes through the same attempt), a stored copy, the minute job and the snapshot.
  assert.match(src, /if \(!boardCurrencyOk\(id, quote\)\) throw new Error/);
  assert.match(src, /if \(got && !boardCurrencyOk\(id, got\.value\.quote\)\)/);
  assert.match(src, /!got\?\.fresh \|\| !boardCurrencyOk\(job\.id, got\.value\.quote\)/);
  assert.match(src, /entry\.quote && boardCurrencyOk\(entry\.quote\.id, entry\.quote\)/);
});
