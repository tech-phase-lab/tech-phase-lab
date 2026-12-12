// Owner, Dec 12 (SPY ローソク足 5分, production): long lower wicks to ~704–705 under after-hours candles near 707–708.
// The chart API's bars (tests/fixtures/spy-5m-2026-12-11.json) match Twelve Data's 5-minute SPY bars bar for bar: the wicks are late-reported trades at the
// closing price (official close 705.29), not an aggregation or drawing fault. They are drawn cut back to the body.
import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { clampStrayPrints, drawnSeries } from "../lib/research/market-board-periods.ts";

const spy = JSON.parse(readFileSync(new URL("./fixtures/spy-5m-2026-12-11.json", import.meta.url), "utf8"));
const at = (bars, time) => bars.findIndex(b => b.at === time);
const bar = (time, open, high, low, close) => ({ at: time, open, high, low, close, volume: 100 });

test("SPY Dec 11 after-hours: the late prints at 705.29 / 703.6517 are cut back; the regular session and every close stay", () => {
  const drawn = drawnSeries("5m", spy);
  assert.equal(drawn.bars.length, spy.bars.length, "no bar is left out");
  const changed = drawn.bars.filter((b, k) => b !== spy.bars[k]).map(b => b.at.slice(11, 16));
  assert.deepEqual(changed, ["16:00", "16:20", "16:50", "16:55", "17:05", "17:10", "17:35", "17:45", "18:20"]);
  for (const time of changed) {
    const raw = spy.bars[at(spy.bars, `2026-12-11 ${time}:00`)], fixed = drawn.bars[at(drawn.bars, `2026-12-11 ${time}:00`)];
    assert.equal(fixed.low, Math.min(raw.open, raw.close), time);
    assert.deepEqual([fixed.open, fixed.high, fixed.close], [raw.open, raw.high, raw.close], time);
  }
  const after = drawn.bars.filter(b => b.at >= "2026-12-11 16:00:00");
  assert.ok(Math.min(...after.map(b => b.low)) > 705, "no after-hours wick down to the closing price");
  // The session (09:30–15:55) keeps its real range: low 701.80, high 711.43.
  const session = drawn.bars.filter(b => b.at >= "2026-12-11 09:30:00" && b.at < "2026-12-11 16:00:00");
  assert.ok(session.every(b => b === spy.bars[at(spy.bars, b.at)]));
  assert.deepEqual([Math.min(...session.map(b => b.low)), Math.max(...session.map(b => b.high))], [701.79999, 711.42999]);
  // FX, crypto and metals (sessions = false) are untouched by the rule.
  assert.equal(drawnSeries("5m", spy, false).bars[at(spy.bars, "2026-12-11 17:05:00")].low, 705.29);
});

test("the late-print rule keeps real extended-hours wicks of a moving market and needs four neighbours", () => {
  const busy = [0, 1, 2, 3, 4, 5].map(k => bar(`2026-12-11 17:${String(k * 5).padStart(2, "0")}:00`, 100 + k * 0.5, 100.6 + k * 0.5, 99.6 + k * 0.5, 100.4 + k * 0.5));
  assert.deepEqual(clampStrayPrints(busy), busy, "wicks of the size the bars around it move are real");
  const few = [bar("2026-12-11 17:00:00", 707, 707.1, 706.9, 707), bar("2026-12-11 17:05:00", 707, 707.1, 705.29, 707), bar("2026-12-11 17:10:00", 707, 707.1, 706.9, 707)];
  assert.deepEqual(clampStrayPrints(few), few, "too few neighbours: only the 1% rule");
});
