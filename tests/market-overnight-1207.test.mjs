// Owner, overnight-1207 §3: Nasdaq / NYSE Arca overnight trading (21:00–04:00 New York). Twelve Data gives no overnight prices (Dec 7), so the
// market board shows 「夜間取引中」 without a lit point and 「夜間 —」 under its three cards; an overnight print that comes in later is shown by itself.
import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { extendedSessionAt, parseQuote, shownExtended, shownOvernight, toFavoriteQuote } from "../lib/research/market-quote.ts";

const read = path => readFileSync(new URL(`../${path}`, import.meta.url), "utf8");
const MON_NOON_JST = Date.parse("2026-12-07T03:00:00Z"); // Sun 22:00 EST: the overnight session
const raw = { symbol: "QQQ", close: "672.20", change: "6", percent_change: "0.89", previous_close: "666.2", datetime: "2026-12-04",
  last_quote_at: Date.parse("2026-12-04T21:00:00Z") / 1000, is_market_open: false };

test("an overnight print is kept as 「夜間」 for the market cards, never as プレ / 時間外", () => {
  const at = Date.parse("2026-12-07T02:45:00Z") / 1000; // Sun 21:45 EST
  const q = parseQuote({ ...raw, extended_price: "673.00", extended_percent_change: "0.12", extended_timestamp: at }, "QQQ");
  assert.equal(q.extended.session, "overnight");
  assert.equal(extendedSessionAt(q.extended.asOf), null);
  assert.equal(shownExtended(q.extended, q.asOf), null);
  // The cards: the move from the previous regular close while tonight's session runs.
  assert.deepEqual(shownOvernight(q.extended, MON_NOON_JST), { ...q.extended, percentChange: 0.12 });
  // Not after the session ends (pre-market), not from an earlier night, not a ±0.00% move, not a print from the future.
  assert.equal(shownOvernight(q.extended, Date.parse("2026-12-07T09:30:00Z")), null);
  assert.equal(shownOvernight(q.extended, Date.parse("2026-12-08T03:00:00Z")), null);
  assert.equal(shownOvernight({ ...q.extended, percentChange: 0.001 }, MON_NOON_JST), null);
  assert.equal(shownOvernight({ ...q.extended, asOf: "2026-12-07T03:30:00Z" }, MON_NOON_JST), null);
  // An after-hours print is not an overnight one.
  assert.equal(shownOvernight({ ...q.extended, asOf: "2026-12-04T23:00:00Z", session: "post" }, MON_NOON_JST), null);
  assert.equal(shownOvernight(null, MON_NOON_JST), null);
  // The watchlist's contract (FavoriteQuote) carries no overnight print at all.
  assert.equal(toFavoriteQuote(q, [], MON_NOON_JST).extended, undefined);
});

test("the market board: 「夜間 —」 under the cards during the overnight session, the number when a print comes, the point lit only then", () => {
  const board = read("app/research/price/market-board.tsx");
  assert.match(board, /const overnight = phase === "overnight", overnightPriced = overnight && now !== null && INDEX_ETFS\.some\(item => shownOvernight\(indexQuotes\?\.\[item\.id\]\?\.extended, now\)\);/);
  assert.match(board, /itemExt = overnight \? now === null \? null : shownOvernight\(q\?\.extended, now\) : shownExtended\(q\?\.extended, q\?\.asOf\)/);
  assert.match(board, /const extLabel = overnight \? t\("夜間 ", "Overnight "\) : t\("時間外 ", "Ext\. "\);/);
  assert.match(board, /const lit = \(banner\?\.lit \?\? false\) \|\| overnightPriced;/);
  assert.match(board, /data-open=\{lit\} data-pulse=\{lit \? "1" : undefined\}/);
});

test("home: 「米国市場 夜間取引中」 / \"US market: Overnight\" during the overnight session", () => {
  const hero = read("app/research/home-hero.tsx");
  assert.match(hero, /const session = now \? overnightSession\(new Date\(now\)\) \? "overnight" : usMarketSession\(new Date\(now\)\) : null;/);
  assert.match(hero, /overnight: \["米国市場 夜間取引中", "US market: Overnight"\]/);
});

test("the watchlist and the stock page keep showing the close during the overnight session and the pause (no overnight prices)", () => {
  assert.match(read("app/research/watchlist/watchlist.tsx"), /const closedNow = minute !== null && quietPhase\(marketPhase\(new Date\(minute\)\)\) \? minute : null;/);
  assert.match(read("app/research/price/quote-card.tsx"), /if \(!open && now !== null && quietPhase\(marketPhase\(new Date\(now\)\)\)\) \{/);
});
