import { test } from "node:test";
import assert from "node:assert/strict";
import { parseQuote, EXTENDED_MAX_MOVE } from "../lib/research/market-quote.ts";

const base = { symbol: "APLX", name: "APLX", exchange: "CBOE", datetime: "2026-12-01", timestamp: 1796135400, close: "1.95", previous_close: "1.63", change: "0.32", percent_change: "19.63", is_market_open: false };

test("an extended price more than half away from the close is dropped (owner, Dec 2: APLX 22.22 vs 1.95)", () => {
  assert.equal(EXTENDED_MAX_MOVE, 0.5);
  const q = parseQuote({ ...base, extended_price: "22.22", extended_change: "20.27", extended_percent_change: "1039.48", extended_timestamp: 1796220120 }, "APLX");
  assert.ok(q);
  assert.equal(q.extended, null);
});

test("a normal extended move is kept", () => {
  const q = parseQuote({ ...base, extended_price: "1.85", extended_change: "-0.10", extended_percent_change: "-5.1", extended_timestamp: 1796220120 }, "APLX");
  assert.ok(q?.extended);
  assert.equal(q.extended.price, 1.85);
});
