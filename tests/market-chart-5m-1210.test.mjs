// Owner, Dec 10 (QQQ ローソク足 5分, production): 「また壊れている」. The provider's real 5-minute bars of Dec 9 04:00 – Dec 10 05:50 New York time
// (12/9 18:00 – 12/10 19:50 JST) as the chart API returned them (tests/fixtures/qqq-5m-2026-12-10.json).
import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { createRequire } from "node:module";
import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import ts from "typescript";
import { clampStrayPrints, clampWick, drawnSeries, liveBand, sessionTickPeriod, sessionTicks, spacedTicks } from "../lib/research/market-board-periods.ts";
import { easternToIso } from "../lib/research/market-quote.ts";

const require = createRequire(import.meta.url);
const read = path => readFileSync(new URL(path, import.meta.url), "utf8");
const qqq = JSON.parse(read("./fixtures/qqq-5m-2026-12-10.json"));
const at = (bars, time) => bars.findIndex(b => b.at === time);
const bar = (time, open, high, low, close) => ({ at: time, open, high, low, close, volume: 100 });

test("the after-hours stray print of Dec 9 16:40 ET (06:40 JST: open 646.14, low 642.525 between 653.01 and 657.07) is cut back; nothing else moves", () => {
  const raw = qqq.bars[at(qqq.bars, "2026-12-09 16:40:00")];
  assert.deepEqual([raw.open, raw.high, raw.low, raw.close], [646.14, 657.11, 642.525, 657.11]);
  assert.equal(clampWick(raw), raw, "the 3% rule alone let it through (the regression)");
  const drawn = drawnSeries("5m", qqq);
  assert.equal(drawn.bars.length, qqq.bars.length, "no bar is left out");
  const fixed = drawn.bars[at(drawn.bars, "2026-12-09 16:40:00")];
  assert.deepEqual([fixed.open, fixed.high, fixed.low, fixed.close, fixed.volume], [657.11, 657.11, 657.11, 657.11, 745]);
  assert.deepEqual(drawn.bars.filter((b, k) => b !== qqq.bars[k]).map(b => b.at), ["2026-12-09 16:40:00"]);
  // The closing minutes of the session (15:55 ET, 649.88–654.04 on 2.3 million shares) are real trading and stay as they are.
  assert.equal(drawn.bars[at(drawn.bars, "2026-12-09 15:55:00")], qqq.bars[at(qqq.bars, "2026-12-09 15:55:00")]);
  // The single-price pre-market / after-hours bars (open = high = low = close, a few hundred shares) are drawn as they came: real one-trade bars.
  assert.ok(drawn.bars.filter(b => b.high === b.low).length >= 25);
  // FX, crypto and metals (sessions = false): untouched apart from the old 3% rule.
  assert.equal(drawnSeries("5m", qqq, false).bars[at(qqq.bars, "2026-12-09 16:40:00")], raw);
});

test("a real move in the extended hours survives the stray-print rule (TSLA Dec 7 pre-market fall, CPI-style jump)", () => {
  const tsla = [bar("2026-12-07 05:00:00", 409.36, 409.36, 409.36, 409.36), bar("2026-12-07 06:45:00", 405, 405, 373, 375.95), bar("2026-12-07 07:00:00", 376.02, 379.04, 374.9, 374.79)];
  assert.deepEqual(clampStrayPrints(tsla), tsla);
  const jump = [bar("2026-12-09 08:25:00", 640, 640.2, 639.9, 640), bar("2026-12-09 08:30:00", 640.1, 650, 640, 649), bar("2026-12-09 08:35:00", 649, 649.5, 648.5, 649.2)];
  assert.deepEqual(clampStrayPrints(jump), jump);
  // A first bar of the day has no previous neighbour (the overnight gap is real): its open is kept.
  const gap = [bar("2026-12-09 19:55:00", 653.66, 653.66, 653.66, 653.66), bar("2026-12-10 04:00:00", 646.83, 646.83, 646.83, 646.83)];
  assert.deepEqual(clampStrayPrints(gap), gap);
  // The regular session keeps the 3% rule alone.
  const session = [bar("2026-12-09 10:00:00", 650, 650, 650, 650), bar("2026-12-09 10:05:00", 650, 655, 640, 651), bar("2026-12-09 10:10:00", 651, 651, 651, 651)];
  assert.deepEqual(clampStrayPrints(session), session);
});

test("the 5-minute chart marks where each part begins (JST 18:00 / 23:30 / 06:00 / 18:00), so the プレ band on the right reads as 12/10 18:00 JST", () => {
  assert.ok(sessionTickPeriod("5m") && sessionTickPeriod("15m") && !sessionTickPeriod("1h") && !sessionTickPeriod("1d"));
  const { bars, before } = drawnSeries("5m", qqq);
  const ja = sessionTicks(bars, before.at(-1), "ja"), en = sessionTicks(bars, before.at(-1), "en");
  assert.deepEqual(ja.map(t => t.label), ["18:00", "23:30", "06:00", "18:00"]);
  assert.deepEqual(en.map(t => t.label), ["04:00", "09:30", "16:00", "04:00"]);
  assert.deepEqual(ja.map(t => bars[t.index].at), ["2026-12-09 04:00:00", "2026-12-09 09:30:00", "2026-12-09 16:00:00", "2026-12-10 04:00:00"]);
  // At the owner's screenshot (12/10 ~19:50 JST = 05:50 ET, pre-market) the band covers the new day's pre-market bars only: the word プレ is right.
  const pre = liveBand(bars, "pre", true);
  assert.deepEqual(pre, { from: at(bars, "2026-12-10 04:00:00"), label: "プレ" });
  assert.equal(new Date(easternToIso(bars[pre.from].at)).toISOString(), "2026-12-10T09:00:00.000Z", "12/10 18:00 JST");
  assert.equal(pre.from, ja[3].index, "the band starts at the 18:00 tick");
  // A short after-hours run: when 06:00 and 18:00 are too close to both fit, the new day's 18:00 (the band's start) is the one kept.
  assert.deepEqual(spacedTicks(ja, 2).map(t => t.label), ["18:00", "23:30", "18:00"]);
  assert.deepEqual(spacedTicks(ja, 3).map(t => t.label), ["18:00", "23:30", "06:00", "18:00"]);
  // The evening before (12/9, after-hours, bars up to 19:50 ET): アフター from 16:00 ET (06:00 JST).
  const evening = bars.slice(0, at(bars, "2026-12-10 04:00:00"));
  assert.deepEqual(liveBand(evening, "post", true), { from: at(bars, "2026-12-09 16:00:00"), label: "アフター" });
});

function chart() {
  const out = ts.transpileModule(read("../app/research/price/price-chart.tsx"), { compilerOptions: { module: ts.ModuleKind.CommonJS, jsx: ts.JsxEmit.ReactJSX, target: ts.ScriptTarget.ES2022 } }).outputText;
  const mod = { exports: {} };
  const stubs = { "@/lib/research/market-quote": require("../lib/research/market-quote.ts"), "@/lib/research/market-board-periods": require("../lib/research/market-board-periods.ts"), "@/lib/research/display-time": require("../lib/research/display-time.ts") };
  new Function("require", "module", "exports", out)(id => id.endsWith(".module.css") ? { default: new Proxy({}, { get: (_, key) => String(key) }) } : stubs[id] ?? require(id), mod, mod.exports);
  return mod.exports.default;
}

test("drawn: the board's QQQ 5-minute chart (JA and EN) has the session times under it, the プレ band, and no 642–657 candle at 06:40 JST", () => {
  const PriceChart = chart(), drawn = drawnSeries("5m", qqq);
  const props = { bars: drawn.bars, before: drawn.before, mode: "candles", interval: "intraday", variant: "board", maPeriods: [25, 75], live: { phase: "pre" }, sessionTicks: true, tag: { price: 653.69, tone: "up" } };
  const ja = renderToStaticMarkup(createElement(PriceChart, { ...props, ja: true, jst: true }));
  const en = renderToStaticMarkup(createElement(PriceChart, { ...props, ja: false, jst: false }));
  const labels = html => [...html.matchAll(/class="sessionLabel"[^>]*>([^<]+)</g)].map(m => m[1]);
  // The chart opens on its newest 66 bars (owner, Dec 10 follow-up: zoomed in), which start in the afternoon session: after-hours and the new pre-market.
  assert.deepEqual(labels(ja), ["06:00", "18:00"]);
  assert.deepEqual(labels(en), ["16:00", "04:00"]);
  assert.doesNotMatch(ja, /class="dateLabel"/, "no evenly spaced 「12/10 06:50」 that hid the overnight gap");
  assert.match(ja, /data-testid="live-label"[^>]*>プレ</);
  assert.match(en, /data-testid="live-label"[^>]*>Pre</);
  // No wick reaches 642.5 any more: the lowest drawn low is the session's 641.40-area low, not an after-hours print.
  const lows = drawn.bars.filter(b => b.at >= "2026-12-09 16:00:00").map(b => b.low);
  assert.ok(Math.min(...lows) > 645, `after-hours / pre-market lows ${Math.min(...lows)}`);
});

test("board wiring: only ETFs get the U.S.-session band, ticks and stray-print cut; the stock page puts session times on 5 and 15 minutes", () => {
  const board = read("../app/research/price/market-board.tsx"), detail = read("../app/research/price/quote-detail.tsx");
  assert.match(board, /live=\{shownIntraday && phase && entry\.kind === "etf" \? \{ phase, at: now \?\? undefined, barMinutes: bandBarMinutes\(shownPeriod\) \} : undefined\}/);
  assert.match(board, /sessionTicks=\{entry\.kind === "etf" && sessionTickPeriod\(shownPeriod\)\}/);
  assert.match(board, /drawnSeries\(shownPeriod, store\.shown \?\? \{ bars: \[\], before: \[\] \}, entry\.kind === "etf"\)/);
  assert.match(detail, /sessionTicks=\{sessionTickPeriod\(shownRange\)\}/);
});
