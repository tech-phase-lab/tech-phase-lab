// Owner, Dec 10 on #1321: 「こんな点じゃだめ、ローソク足だよ？ そもそも最初細かすぎる、もう少しズームしていい」 (QQQ 5分, production data in the fixture).
import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { createRequire } from "node:module";
import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import ts from "typescript";
import { INITIAL_INTRADAY_BARS, MIN_BODY, drawnSeries, initialWindow } from "../lib/research/market-board-periods.ts";

const require = createRequire(import.meta.url);
const read = path => readFileSync(new URL(path, import.meta.url), "utf8");
const qqq = JSON.parse(read("./fixtures/qqq-5m-2026-12-10.json"));
function chart() {
  const out = ts.transpileModule(read("../app/research/price/price-chart.tsx"), { compilerOptions: { module: ts.ModuleKind.CommonJS, jsx: ts.JsxEmit.ReactJSX, target: ts.ScriptTarget.ES2022 } }).outputText;
  const mod = { exports: {} };
  const stubs = { "@/lib/research/market-quote": require("../lib/research/market-quote.ts"), "@/lib/research/market-board-periods": require("../lib/research/market-board-periods.ts"), "@/lib/research/display-time": require("../lib/research/display-time.ts") };
  new Function("require", "module", "exports", out)(id => id.endsWith(".module.css") ? { default: new Proxy({}, { get: (_, key) => String(key) }) } : stubs[id] ?? require(id), mod, mod.exports);
  return mod.exports.default;
}
const candles = html => [...html.matchAll(/<g><path d="M([\d.]+) [\d.]+ V[\d.]+"[^>]*><\/path><rect x="[\d.]+" y="([\d.]+)" width="([\d.]+)" height="([\d.]+)"/g)].map(m => ({ x: Number(m[1]), width: Number(m[3]), height: Number(m[4]) }));

test("an intraday chart opens on its newest ~5.5 hours (66 bars); daily and weekly charts open on every bar", () => {
  assert.equal(INITIAL_INTRADAY_BARS, 66);
  assert.deepEqual(initialWindow(148, "intraday"), { start: 82, len: 66 });
  assert.deepEqual(initialWindow(40, "intraday"), { start: 0, len: 40 });
  assert.deepEqual(initialWindow(66, "daily"), { start: 0, len: 66 });
  assert.deepEqual(initialWindow(104, "weekly"), { start: 0, len: 104 });
});

test("drawn: QQQ 5分 opens zoomed (66 candles, the newest at the right edge, 「全体」 to see all); one-trade bars are candles, not dots", () => {
  const PriceChart = chart(), drawn = drawnSeries("5m", qqq);
  const html = renderToStaticMarkup(createElement(PriceChart, { bars: drawn.bars, before: drawn.before, mode: "candles", interval: "intraday", variant: "board", ja: true, jst: true, maPeriods: [25, 75], live: { phase: "pre" }, sessionTicks: true, tag: { price: 653.69, tone: "up" } }));
  const drawnCandles = candles(html);
  assert.equal(drawnCandles.length, 66);
  assert.ok(drawnCandles.every(c => c.width >= 3.5), "every candle is as wide as the others (several px on a phone)");
  assert.ok(drawnCandles.every(c => c.height >= MIN_BODY - 1e-9), "a flat open = high = low = close bar still has a visible body");
  assert.ok(Math.max(...drawnCandles.map(c => c.x)) > 330, "the newest bar is at the right edge");
  assert.match(html, />全体</);
  assert.match(html, /data-testid="live-label"[^>]*>プレ</);
  // Daily charts keep every bar.
  const daily = renderToStaticMarkup(createElement(PriceChart, { bars: drawn.bars.map((b, k) => ({ ...b, at: `2026-${String(1 + Math.floor(k / 28)).padStart(2, "0")}-${String(1 + k % 28).padStart(2, "0")}` })), mode: "candles", interval: "daily", ja: true }));
  assert.equal(candles(daily).length, drawn.bars.length);
  assert.doesNotMatch(daily, />全体</);
});
