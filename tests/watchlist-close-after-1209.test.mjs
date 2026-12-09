// Owner, watchlist-header-1209: after the close the phone watchlist shows the day's close (「終値」) by default, with a 「終値｜アフター」 /
// 「終値｜プレ」 switch; while the regular session trades, 「終了まで h:mm」. The chart's dotted line is the previous close and the line is the
// regular session only. The stock page says 「終値」 instead of 「アフター取引中」/「プレ取引中」 for a stock without that session's price.
import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { createRequire } from "node:module";
import ts from "typescript";
import { watchlistSessionChart } from "../lib/research/watchlist-chart.ts";
import { CLOSE_VIEW_KEY, closeCountdown, closedRowView, hasCurrentExtended, msToRegularClose, parseCloseView, readCloseView, saveCloseView, toolbarRight } from "../lib/research/watchlist-close-view.ts";
import { marketPhase } from "../lib/research/us-market-session.ts";

const require = createRequire(import.meta.url);
const read = path => readFileSync(new URL(`../${path}`, import.meta.url), "utf8");

// Tue Dec 8 2026 (New York standard time, UTC−5): regular 14:30Z–21:00Z, after-hours until 01:00Z, pre-market from 09:00Z.
const history = [
  { at: "2026-12-08T13:00:00Z", price: 690 },    // 08:00 ET pre-market
  { at: "2026-12-08T14:30:00Z", price: 676 },    // 09:30 ET
  { at: "2026-12-08T15:00:00Z", price: 680 },
  { at: "2026-12-08T18:00:00Z", price: 662 },
  { at: "2026-12-08T20:55:00Z", price: 665.5 },  // 15:55 ET, the last regular bar
  { at: "2026-12-08T21:30:00Z", price: 664.5 },  // 16:30 ET after-hours
  { at: "2026-12-09T12:00:00Z", price: 670 },    // Dec 9 07:00 ET pre-market
];
const mu = { ticker: "MU", price: 665.13, change: -12.47, percentChange: -1.84, currency: "USD", asOf: "2026-12-08T22:59:00Z", session: "closed", source: "twelve-data", delayed: false,
  history: history.slice(0, 6), extended: { price: 664.99, percentChange: -0.02, asOf: "2026-12-08T23:10:00Z", session: "post", live: true } };
const asml = { ticker: "ASML", price: 1329.57, change: -4.0, percentChange: -0.3, currency: "USD", asOf: "2026-12-08T21:00:00Z", session: "closed", source: "twelve-data", delayed: false,
  history: [{ at: "2026-12-08T14:30:00Z", price: 1335 }, { at: "2026-12-08T20:55:00Z", price: 1330 }] };
const afterHours = Date.parse("2026-12-08T23:14:37Z");   // 08:14:37 JST, 18:14 ET

test("chart: the dotted line is the previous close, the line is the regular session only, and the dot ends on the close", () => {
  const chart = watchlistSessionChart(mu, false);
  assert.ok(Math.abs(chart.reference - 677.6) < 1e-9, "previous close = close − change, not the shown after-hours price minus its change");
  assert.deepEqual(chart.values, [676, 680, 662, 665.5, 665.13], "no pre-market (690) or after-hours (664.5) point; the close ends the line");
  assert.equal(chart.start, "2026-12-08T14:30:00Z");
  assert.equal(chart.end, "2026-12-08T20:55:00Z");
  // The high / low figures (AreaChart takes them from the values) are the regular session's.
  assert.equal(Math.max(...chart.values), 680);
  assert.equal(Math.min(...chart.values), 662);
  // 「終値」 view: the second line's sign and the dot's side of the dotted line agree.
  for (const quote of [mu, asml, { ...mu, price: 690, change: 12.4, percentChange: 1.83 }]) {
    const c = watchlistSessionChart(quote, false);
    const row = closedRowView(quote, "post", "close", afterHours);
    assert.equal(c.values[c.values.length - 1] >= c.reference, row.percentChange >= 0, quote.ticker);
  }
  // The same chart whichever view the switch shows.
  assert.deepEqual(watchlistSessionChart(mu, false), chart);
});

test("chart: while the session trades the latest price ends the line only when newer; the pre-market draws the day before; half days end at 13:00", () => {
  const regular = { ...mu, session: "regular", price: 663, change: -14.6, asOf: "2026-12-08T18:02:00Z", extended: undefined };
  assert.deepEqual(watchlistSessionChart(regular, true).values, [676, 680, 662, 663]);
  assert.deepEqual(watchlistSessionChart({ ...regular, asOf: "2026-12-08T18:00:00Z", price: 662 }, true).values, [676, 680, 662]);
  // Dec 9 07:00 ET: the quote is Dec 8's close and the history holds Dec 9's first pre-market bars: Dec 8's session is drawn.
  const pre = watchlistSessionChart({ ...mu, asOf: "2026-12-09T12:05:00Z", history }, false);
  assert.deepEqual(pre.values, [676, 680, 662, 665.5, 665.13]);
  // Christmas Eve 2026 closes at 13:00 ET (18:00Z): the 13:00 bar is after-hours.
  const eve = [{ at: "2026-12-24T14:30:00Z", price: 100 }, { at: "2026-12-24T17:55:00Z", price: 101 }, { at: "2026-12-24T18:00:00Z", price: 99 }];
  assert.deepEqual(watchlistSessionChart({ ...mu, price: 101, change: 1, asOf: "2026-12-24T19:00:00Z", history: eve }, false).values, [100, 101]);
  // Nothing invented: no regular points, no chart.
  assert.equal(watchlistSessionChart({ ...mu, history: [history[0], history[5]] }, false), null);
});

test("toolbar: the countdown while the regular session trades, 「終値｜アフター」 after it (weekends included), 「終値｜プレ」 in the pre-market", () => {
  assert.deepEqual(toolbarRight(null), null);
  assert.deepEqual(toolbarRight("regular"), { kind: "countdown" });
  assert.deepEqual(toolbarRight("post"), { kind: "toggle", session: "post" });
  assert.deepEqual(toolbarRight("closed"), { kind: "toggle", session: "post" });
  assert.deepEqual(toolbarRight("pre"), { kind: "toggle", session: "pre" });
  const at = iso => toolbarRight(marketPhase(new Date(iso)));
  assert.deepEqual(at("2026-12-08T14:41:05Z"), { kind: "countdown" });
  assert.deepEqual(at("2026-12-08T23:14:37Z"), { kind: "toggle", session: "post" });       // after-hours
  assert.deepEqual(at("2026-12-09T03:00:00Z"), { kind: "toggle", session: "post" });       // after the after-hours session
  assert.deepEqual(at("2026-12-12T15:00:00Z"), { kind: "toggle", session: "post" });       // Saturday
  assert.deepEqual(at("2026-12-25T15:00:00Z"), { kind: "toggle", session: "post" });       // holiday
  assert.deepEqual(at("2026-12-09T13:00:00Z"), { kind: "toggle", session: "pre" });        // 08:00 ET
});

test("countdown: hours and minutes to the actual regular close (06:00 JST in winter, 05:00 in summer, 13:00 ET on half days)", () => {
  const at = Date.parse("2026-12-08T14:41:05Z");   // 23:41:05 JST
  assert.equal(closeCountdown(msToRegularClose(at)), "6:19");
  assert.equal(at + msToRegularClose(at), Date.parse("2026-12-08T21:00:00Z"), "06:00 JST");
  const summer = Date.parse("2027-06-01T13:30:00Z");
  assert.equal(closeCountdown(msToRegularClose(summer)), "6:30");
  assert.equal(summer + msToRegularClose(summer), Date.parse("2027-06-01T20:00:00Z"), "05:00 JST");
  assert.equal(closeCountdown(msToRegularClose(Date.parse("2026-12-24T15:00:00Z"))), "3:00", "Christmas Eve closes at 13:00 ET");
  assert.equal(closeCountdown(msToRegularClose(Date.parse("2026-12-08T20:59:30Z"))), "0:01");
  assert.equal(closeCountdown(msToRegularClose(Date.parse("2026-12-08T15:00:00.050Z"))), "6:00");
  assert.equal(msToRegularClose(afterHours), null);
  assert.equal(msToRegularClose(Date.parse("2026-12-12T15:00:00Z")), null);
});

test("rows: 「終値」 is the close and the day's change; the switch shows that session's price, or the close with a 「終値」 tag for a stock without one", () => {
  assert.deepEqual(closedRowView(mu, "post", "close", afterHours), { price: 665.13, percentChange: -1.84, tag: null });
  assert.deepEqual(closedRowView(mu, "post", "extended", afterHours), { price: 664.99, percentChange: -0.02, tag: "post" });
  assert.deepEqual(closedRowView(asml, "post", "extended", afterHours), { price: 1329.57, percentChange: -0.3, tag: "close" });
  // After the after-hours session ended, and on the weekend: that day's last after-hours price.
  assert.deepEqual(closedRowView(mu, "post", "extended", Date.parse("2026-12-09T03:00:00Z")), { price: 664.99, percentChange: -0.02, tag: "post" });
  const friday = { ...mu, asOf: "2026-12-11T21:00:00Z", extended: { ...mu.extended, asOf: "2026-12-11T23:00:00Z" } };
  assert.deepEqual(closedRowView(friday, "post", "extended", Date.parse("2026-12-12T15:00:00Z")).tag, "post");
  assert.deepEqual(closedRowView(asml, "post", "extended", Date.parse("2026-12-12T15:00:00Z")).tag, "close");
  // Pre-market Dec 9 08:00 ET: the base quote is Dec 8's close; a stock with a pre-market print shows it against that close.
  const preNow = Date.parse("2026-12-09T13:00:00Z");
  const withPre = { ...mu, extended: { price: 670.2, percentChange: 0.76, asOf: "2026-12-09T12:55:00Z", session: "pre", live: true } };
  assert.deepEqual(closedRowView(withPre, "pre", "extended", preNow), { price: 670.2, percentChange: 0.76, tag: "pre" });
  assert.deepEqual(closedRowView(withPre, "pre", "close", preNow), { price: 665.13, percentChange: -1.84, tag: null });
  // Only yesterday's after-hours print, or none at all: the previous close with 「終値」 and its change.
  assert.deepEqual(closedRowView(mu, "pre", "extended", preNow), { price: 665.13, percentChange: -1.84, tag: "close" });
  assert.deepEqual(closedRowView(asml, "pre", "extended", preNow), { price: 1329.57, percentChange: -0.3, tag: "close" });
  // A move that rounds to ±0.00% is not shown as a price of its own (shownExtended), as before.
  assert.equal(closedRowView({ ...mu, extended: { ...mu.extended, percentChange: 0.001 } }, "post", "extended", afterHours).tag, "close");
});

test("the switch's choice is kept on the device, and 「終値」 when storage is missing, blocked or holds anything else", () => {
  const store = new Map();
  const storage = { getItem: key => store.get(key) ?? null, setItem: (key, value) => { store.set(key, value); } };
  assert.equal(readCloseView(storage), "close");
  assert.equal(saveCloseView(storage, "extended"), true);
  assert.equal(store.get(CLOSE_VIEW_KEY), "extended");
  assert.equal(readCloseView(storage), "extended");
  saveCloseView(storage, "close");
  assert.equal(readCloseView(storage), "close");
  const broken = { getItem: () => { throw new Error("SecurityError"); }, setItem: () => { throw new Error("QuotaExceededError"); } };
  assert.equal(readCloseView(broken), "close");
  assert.equal(saveCloseView(broken, "extended"), false);
  assert.equal(readCloseView(null), "close");
  assert.equal(saveCloseView(null, "extended"), false);
  for (const value of [null, "", "post", "EXTENDED", 1]) assert.equal(parseCloseView(value), "close");
  const page = read("app/research/watchlist/watchlist.tsx");
  assert.match(page, /useEffect\(\(\) => \{ setCloseView\(readCloseView\(deviceStorage\(\)\)\); \}, \[\]\);/);
  assert.match(page, /function chooseCloseView\(view: CloseView\) \{ setCloseView\(view\); saveCloseView\(deviceStorage\(\), view\); \}/);
});

test("phone layout: 「⇅」 beside the search opens the sort menu; the sort and view menus leave the phone toolbar, which keeps one height; PCs unchanged", () => {
  const page = read("app/research/watchlist/watchlist.tsx"), css = read("app/research/watchlist/watchlist.module.css");
  assert.match(page, /<WatchMenu caret=\{false\} buttonClass=\{styles\.squareButton\} menuClass=\{styles\.sortMenu\} label=\{t\("並び順", "Sort order"\)\} value=\{sort\} options=\{sortOptions\} onChange=\{setSort\}>/);
  assert.match(css, /@media \(max-width:1023px\) \{\n  \.pcTools \{ display:none; \}\n  \.toolbar \{ height:26px; \}/);
  assert.match(css, /\.closeSwitch \{ display:flex;flex:none;margin-left:auto;height:26px;/);
  assert.match(css, /@media \(min-width:1024px\) \{ \.sortSquare \{ display:none; \} \}/);
  assert.match(css, /\.pcTools \{ display:contents; \}\n\.closeIn, \.closeSwitch \{ display:none; \}/);
  // PC 時間外 column: blank for a stock without a price there (was 「—」).
  assert.match(page, /<small>\{percent\(ext\.percentChange\)\}<\/small><\/> : null\}<\/span>/);
});

test("stock page: 「終値」 instead of 「アフター取引中」/「プレ取引中」 for a stock without that session's price; the cards elsewhere keep their words", () => {
  assert.equal(hasCurrentExtended(mu.extended, "post", afterHours), true);
  assert.equal(hasCurrentExtended(undefined, "post", afterHours), false);
  assert.equal(hasCurrentExtended(mu.extended, "pre", Date.parse("2026-12-09T13:00:00Z")), false, "yesterday's after-hours is no pre-market price");
  const compiled = ts.transpileModule(read("app/research/price/quote-card.tsx"), { compilerOptions: { module: ts.ModuleKind.CommonJS, jsx: ts.JsxEmit.ReactJSX } }).outputText;
  const statusAt = (now, quote, update) => {
    const mod = { exports: {} };
    new Function("require", "module", "exports", compiled)(id => {
      if (id === "react" || id === "react/jsx-runtime") return require(id);
      if (id === "./use-minute") return { useMinute: () => now };
      if (id === "@/lib/research/us-market-session") return require("../lib/research/us-market-session.ts");
      if (id === "@/lib/research/display-time") return require("../lib/research/display-time.ts");
      if (id === "@/lib/research/market-quote") return require("../lib/research/market-quote.ts");
      if (id === "@/lib/research/watchlist-close-view") return require("../lib/research/watchlist-close-view.ts");
      if (id.endsWith(".css")) return { default: new Proxy({}, { get: (_, key) => String(key) }) };
      return { default: id };
    }, mod, mod.exports);
    const tree = mod.exports.Status({ quote, ja: true, update });
    const text = node => node == null || typeof node === "boolean" ? "" : typeof node === "string" || typeof node === "number" ? String(node) : Array.isArray(node) ? node.map(text).join("") : text(node.props?.children);
    return text(tree);
  };
  assert.match(statusAt(afterHours, mu, true), /^アフター取引中 ・ /);
  assert.match(statusAt(afterHours, asml, true), /^終値 ・ /);
  assert.match(statusAt(Date.parse("2026-12-09T13:00:00Z"), asml, true), /^終値 ・ /);
  assert.match(statusAt(Date.parse("2026-12-09T13:00:00Z"), { ...mu, extended: { price: 670.2, percentChange: 0.76, asOf: "2026-12-09T12:55:00Z", session: "pre" } }, true), /^プレ取引中 ・ /);
  assert.match(statusAt(afterHours, asml, undefined), /^アフター取引中 ・ /, "cards without `update` are unchanged");
  assert.match(statusAt(Date.parse("2026-12-08T15:00:00Z"), { ...asml, session: "regular" }, true), /^取引中 ・ /);
});
