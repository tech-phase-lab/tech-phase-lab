// Owner, Dec 10 23:34 / 23:38 JST (U.S. open): シェアボード's tiles showed empty charts with a high / low (AMZN, NVDA, TSLA, QCOM …), a
// straight line from edge to edge, and a high / low that did not contain the price (AVGO 318.05 / 306.69 at 330.46; MU 739.76 / 664.01 at
// 750.54). The image is shared on SNS: the line, its high / low and the price must come from the same window, the line must end at the
// price, and a tile without a current line must show no chart rather than a wrong one. Fixture: production data at 9:43 New York.
import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import {
  BOARD_SETS, BOARD_SYMBOLS, BOARD_TICKERS, SHARE_OPEN_PER_RUN, SHARE_PER_RUN, SHARE_RETRY_MS, alignedTile, aroundTheClock, megaAverage, shareBoardDue, storedTileBars, tileBehind, tileBars, tileWindow,
} from "../lib/research/share-board.ts";

const read = path => readFileSync(new URL(`../${path}`, import.meta.url), "utf8");
const fixture = JSON.parse(read("tests/fixtures/share-board-1210.json"));
const NOW = Date.parse(fixture.fetchedAt);
const barsOf = id => fixture.symbols[id].bars.map(([at, open, high, low, close]) => ({ at, open, high, low, close, volume: null }));
const near = (a, b) => Math.abs(a - b) <= Math.abs(b) * 1e-12 + 1e-12;
const TODAY = "2026-12-10", YESTERDAY = "2026-12-09";

function assertConsistent(id, tile, now = NOW) {
  assert.ok(tile.points.length >= 2, `${id}: a line`);
  assert.equal(tile.xs.length, tile.points.length, `${id}: every point has its place`);
  assert.ok(near(tile.points.at(-1), tile.price), `${id}: the line ends at the price shown (${tile.points.at(-1)} vs ${tile.price})`);
  assert.ok(tile.high >= tile.price && tile.low <= tile.price, `${id}: high ${tile.high} / low ${tile.low} contain the price ${tile.price}`);
  assert.ok(tile.high >= Math.max(...tile.points) && tile.low <= Math.min(...tile.points), `${id}: high / low contain the line`);
  assert.ok(tile.xs.every((x, i) => x >= 0 && x <= 1 && (!i || x >= tile.xs[i - 1])), `${id}: points in time order inside the window`);
  const w = tileWindow(id, now, tile.points.length);
  assert.ok(near(tile.xs.at(-1), Math.min(1, (Math.min(now, w.end) - w.start) / (w.end - w.start))), `${id}: the price sits at now (or the window's end)`);
}

test("production 9:43 ET: every tile on every board ends at its price, with the high / low of the same window", () => {
  for (const set of BOARD_SETS) for (const id of BOARD_TICKERS[set]) {
    const tile = alignedTile(id, fixture.symbols[id].quote, barsOf(id), NOW);
    assertConsistent(id, tile);
    if (!aroundTheClock(id)) {
      assert.ok(tileBars(id, barsOf(id), NOW).every(bar => bar.at.startsWith(TODAY)), `${id}: today's session only`);
      // 9:43 ET, two bars and more: 9:30 to now, the line ends at the right edge (owner, Dec 11).
      assert.equal(tile.xs.at(-1), 1, `${id}: at the right edge`);
      const n = tileBars(id, barsOf(id), NOW).length;
      assert.ok(tile.points.length === n || tile.points.length === n + 1, `${id}: every bar is drawn (each close, then the price)`);
      assert.equal(tile.xs[0], 0, `${id}: starts at 9:30`);
    }
  }
});

test("a copy taken before the open (yesterday's session) is not drawn under today's price: no line, no high / low", () => {
  // AVGO at 23:34 JST: the copy still held Dec 9's session (318.05 / 306.69) and the price was today's 330.46.
  const yesterday = barsOf("AVGO").filter(bar => bar.at.startsWith(YESTERDAY));
  assert.ok(yesterday.length >= 70);
  const tile = alignedTile("AVGO", fixture.symbols.AVGO.quote, yesterday, NOW);
  assert.deepEqual([tile.points, tile.high, tile.low], [[], null, null]);
  assert.equal(tile.price, fixture.symbols.AVGO.quote.price, "the price and change are still shown");
  assert.ok(tileBehind("AVGO", yesterday, NOW), "the minute job reads it again");
  // After the close the same copy is the window: drawn, ending at the close.
  const evening = Date.parse(`${YESTERDAY}T21:30:00Z`), last = yesterday.at(-1);
  const closed = alignedTile("AVGO", { price: last.close + 0.07, percentChange: 1, previousClose: 300 }, yesterday, evening);
  assertConsistent("AVGO", closed, evening);
  assert.equal(closed.xs.at(-1), 1, "the close sits at the right edge");
  assert.ok(closed.points.length === yesterday.length || closed.points.length === yesterday.length + 1, "every close, then the closing price");
});

test("the first minutes: one bar draws its open to the price (share-chart-open-1215); from two bars 9:30 to now", () => {
  const today = barsOf("NVDA").filter(bar => bar.at.startsWith(TODAY));
  assert.deepEqual(alignedTile("NVDA", fixture.symbols.NVDA.quote, today.slice(0, 1), Date.parse(`${TODAY}T14:35:20Z`)).points, [today[0].open, fixture.symbols.NVDA.quote.price], "one bar: its open, then the price");
  const now = Date.parse(`${TODAY}T14:40:20Z`);
  const tile = alignedTile("NVDA", fixture.symbols.NVDA.quote, today.slice(0, 2), now);
  assertConsistent("NVDA", tile, now);
  assert.equal(tile.points[0], today[0].close, "the 9:30 bar's close, as the watchlist row draws it");
  assert.ok(tile.points.length >= 3);
  assert.equal(tile.xs.at(-1), 1, "two bars at 9:40: 9:30 to now, the right edge");
  // Owner, Dec 16 23:36 JST: a one-bar line stopped part-way (9:30–9:45); one bar now spans 9:30 to now, the full width, too.
  assert.equal(tileWindow("NVDA", now, 1).end - tileWindow("NVDA", now, 1).start, now - Date.parse(`${TODAY}T14:30:00Z`), "one bar: 9:30 to now");
  const single = alignedTile("NVDA", fixture.symbols.NVDA.quote, today.slice(0, 1), now);
  assert.deepEqual(single.xs, [0, 1], "one bar: from the left edge to the right edge");
  // A copy with no bar of today yet: nothing drawn, read again after a minute.
  const none = alignedTile("NVDA", fixture.symbols.NVDA.quote, barsOf("NVDA").filter(bar => !bar.at.startsWith(TODAY)), Date.parse(`${TODAY}T14:30:40Z`));
  assert.equal(none.points.length, 0);
});

test("a price from an earlier session is not drawn on today's line", () => {
  const tile = alignedTile("MU", { ...fixture.symbols.MU.quote, asOf: `${YESTERDAY}T14:30:00.000Z` }, barsOf("MU"), NOW);
  assert.equal(tile.points.length, 0);
  assertConsistent("MU", alignedTile("MU", { ...fixture.symbols.MU.quote, asOf: `${TODAY}T14:30:00.000Z` }, barsOf("MU"), NOW));
});

test("24-hour tiles: the last 24 hours ending at the price; a copy hours old is not drawn", () => {
  for (const id of BOARD_SYMBOLS.filter(aroundTheClock)) assertConsistent(id, alignedTile(id, fixture.symbols[id].quote, barsOf(id), NOW));
  const old = barsOf("BTC/USD").filter(bar => Date.parse(`${bar.at.replace(" ", "T")}-05:00`) < NOW - 3 * 3600_000);
  assert.equal(alignedTile("BTC/USD", fixture.symbols["BTC/USD"].quote, old, NOW).points.length, 0);
});

test("メガテック平均: its line and its number come from the same stocks and end together", () => {
  const tiles = Object.fromEntries(BOARD_TICKERS.mega.map(id => [id, alignedTile(id, fixture.symbols[id].quote, barsOf(id), NOW)]));
  const avg = megaAverage(tiles);
  assert.equal(avg.members, 7);
  assert.ok(near(avg.points.at(-1), avg.percentChange), "the line ends at the average shown");
  assert.ok(avg.high >= avg.percentChange && avg.low <= avg.percentChange);
  const expected = BOARD_TICKERS.mega.reduce((sum, id) => sum + fixture.symbols[id].quote.percentChange, 0) / 7;
  assert.ok(near(avg.percentChange, expected));
  tiles.AMZN = alignedTile("AMZN", fixture.symbols.AMZN.quote, [], NOW);
  assert.equal(megaAverage(tiles).points.length, 0, "a stock without a line: no average line rather than one of six stocks under the average of seven");
});

test("the minute job: a copy behind its window is read again after a minute, within SHARE_PER_RUN; stored copies stay small", () => {
  // After 10:00 New York time (NOW is 9:43, inside the 1-minute window: see the next test).
  const LATER = NOW + 30 * 60_000;
  const taken = Object.fromEntries(BOARD_SYMBOLS.map(id => [`chart:${id}`, LATER - SHARE_RETRY_MS]));
  assert.deepEqual(shareBoardDue(taken, [], LATER), [], "current copies a minute old are not read");
  const due = shareBoardDue(taken, [], LATER, SHARE_PER_RUN, new Set(["AVGO", "MU"]));
  assert.deepEqual(due.map(job => job.id).sort(), ["AVGO", "MU"]);
  const all = shareBoardDue(taken, [], LATER, SHARE_PER_RUN, new Set(BOARD_SYMBOLS));
  assert.equal(all.length, SHARE_PER_RUN, "never more than SHARE_PER_RUN credits a minute");
  const stored = storedTileBars("NVDA", barsOf("NVDA"));
  assert.ok(new Set(stored.map(bar => bar.at.slice(0, 10))).size <= 2 && stored.every(bar => bar.at.slice(11) >= "09:30" && bar.at.slice(11) < "16:00"));
  const server = read("lib/research/share-board-server.ts");
  assert.match(server, /const bars = storedTileBars\(job\.id, got\.value\);/);
  assert.match(server, /shareBoardDue\(taken, \[\.\.\.extra, \.\.\.BOARD_READ_QUOTES\], now, SHARE_PER_RUN, behind\)/);
  assert.match(server, /tiles\[id\] = alignedTile\(id, quote\(id\), snapshot\?\.charts\[id\]\?\.bars \?\? \[\], now\);/);
  assert.match(server, /asOf: q\.asOf/, "the quote's own session travels with it");
});

test("owner, Dec 16 23:36 JST: from 9:30 to 10:00 every stock and ETF tile is read each minute, all of them in one minute", () => {
  const stocks = BOARD_SYMBOLS.filter(id => !aroundTheClock(id));
  const minuteOld = Object.fromEntries(BOARD_SYMBOLS.map(id => [`chart:${id}`, NOW - SHARE_RETRY_MS]));
  const due = shareBoardDue(minuteOld, [], NOW);
  assert.deepEqual(due.map(job => job.id).sort(), [...stocks].sort(), "every stock and ETF chart a minute old, none of the 24-hour ones");
  assert.ok(stocks.length > SHARE_PER_RUN && due.length === stocks.length, "more than SHARE_PER_RUN in one minute");
  assert.ok(shareBoardDue(minuteOld, [], NOW).length <= SHARE_OPEN_PER_RUN);
  const fresh = Object.fromEntries(BOARD_SYMBOLS.map(id => [`chart:${id}`, NOW - 30_000]));
  assert.deepEqual(shareBoardDue(fresh, [], NOW), [], "a copy half a minute old is current");
});

test("the tile: no grid and no high / low without a line; points placed by time", () => {
  const screen = read("app/research/share-board/screen.tsx");
  assert.match(screen, /if \(points\.length < 2\) return <div className=\{styles\.tileChart\} data-chart="none">/);
  assert.match(screen, /ja \? "チャート更新中" : "Chart updating"/);
  assert.match(screen, /const x = \(i: number\) => xs\[i\] \* 100;/);
  assert.match(screen, /const line = points\.map\(\(v, i\) => `\$\{i \? "L" : "M"\}/, "straight segments through every point, never smoothed");
  assert.doesNotMatch(screen, /points\.length > 1 \? i \/ \(points\.length - 1\) \* 100 : 50/, "no longer stretched over the whole width");
});

test("owner, Dec 11: in the session the chart spans 9:30 to now (the full width); after the close 9:30 to 16:00; 24 hours to now", () => {
  const day = barsOf("NVDA").filter(bar => bar.at.startsWith(TODAY));
  // Mid-session: the bars to 9:40 drawn at 9:43:09 fill the whole width, from 9:30 (x 0) to the price at now (x 1).
  const mid = alignedTile("NVDA", fixture.symbols.NVDA.quote, day, Date.parse(`${TODAY}T14:50:00Z`));
  assert.equal(mid.xs[0], 0);
  assert.equal(mid.xs.at(-1), 1);
  assert.ok(mid.xs.every((x, i) => !i || x > mid.xs[i - 1]), "every bar has its own place");
  const w = tileWindow("NVDA", Date.parse(`${TODAY}T14:50:00Z`), 4);
  assert.equal(w.end - w.start, 20 * 60_000, "9:30 to 9:50");
  const after = tileWindow("NVDA", Date.parse(`${TODAY}T22:00:00Z`));
  assert.equal(after.end - after.start, 390 * 60_000, "after the close: 9:30 to 16:00");
  const fx = alignedTile("USD/JPY", fixture.symbols["USD/JPY"].quote, barsOf("USD/JPY"), NOW);
  assert.ok(fx.xs[0] < 0.01 && fx.xs.at(-1) === 1, "24-hour tiles: the last 24 hours to now, the full width");
  const n = tileBars("USD/JPY", barsOf("USD/JPY"), NOW).length;
  assert.ok(fx.points.length === n || fx.points.length === n + 1, "every bar");
});

test("owner, Dec 11 (訂正版): every stock tile's line is the watchlist row's line for the same stock (same closes, same price at the end)", async () => {
  const { watchlistSessionChart } = await import("../lib/research/watchlist-chart.ts");
  const { toFavoriteQuote } = await import("../lib/research/market-quote.ts");
  for (const id of BOARD_SYMBOLS.filter(s => !aroundTheClock(s))) {
    const q = fixture.symbols[id].quote, bars = barsOf(id);
    const market = { ticker: id, name: id, exchange: "", currency: "USD", price: q.price, change: q.price - q.previousClose, percentChange: q.percentChange, previousClose: q.previousClose,
      open: null, high: null, low: null, volume: null, week52Low: null, week52High: null, asOf: new Date(NOW).toISOString(), marketOpen: true, extended: null, session: TODAY };
    const row = watchlistSessionChart({ ...toFavoriteQuote(market, bars, NOW), session: "regular" }, true);
    const tile = alignedTile(id, q, bars, NOW);
    assert.ok(row, `${id}: the watchlist draws a line`);
    assert.deepEqual(tile.points, row.values, `${id}: the same points as the watchlist row`);
    assert.ok(near(row.reference, q.previousClose), `${id}: the same dotted line`);
  }
});
