// Owner, Dec 14 (iPhone, Credo quote detail): the price-alert sheet (alert-sheet-1214), the sheet opening in two steps, the プレ band of the
// intraday chart, the ローソク足 / ライン switch, and list names on the English watchlist and notebook.
import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { bandBarMinutes, bandSlots, liveBand, sessionTicks } from "../lib/research/market-board-periods.ts";
import { defaultListName, isDefaultListName, listDisplayName } from "../lib/research/favorite-lists.ts";
import { marketPhase } from "../lib/research/us-market-session.ts";

const read = path => readFileSync(new URL(`../${path}`, import.meta.url), "utf8");
const bar = at => ({ at, open: 1, high: 1, low: 1, close: 1, volume: 1 });

test("pre-market is 04:00–09:30 New York time: 18:00–23:30 JST in winter, 17:00–22:30 JST in summer", () => {
  // Winter (EST): Dec 14, 2026.
  assert.equal(marketPhase(new Date("2026-12-14T08:59:00Z")), "closed");   // 17:59 JST
  assert.equal(marketPhase(new Date("2026-12-14T09:00:00Z")), "pre");      // 18:00 JST
  assert.equal(marketPhase(new Date("2026-12-14T14:29:00Z")), "pre");      // 23:29 JST
  assert.equal(marketPhase(new Date("2026-12-14T14:30:00Z")), "regular");  // 23:30 JST
  // Summer (EDT): Jul 14, 2026.
  assert.equal(marketPhase(new Date("2026-07-14T07:59:00Z")), "closed");   // 16:59 JST
  assert.equal(marketPhase(new Date("2026-07-14T08:00:00Z")), "pre");      // 17:00 JST
  assert.equal(marketPhase(new Date("2026-07-14T13:30:00Z")), "regular");  // 22:30 JST
  // The axis names the part's start in Japan time.
  assert.deepEqual(sessionTicks([bar("2026-12-11 19:45:00"), bar("2026-12-14 04:30:00")]).map(t => t.label), ["06:00", "18:00"]);
  assert.deepEqual(sessionTicks([bar("2026-07-10 19:45:00"), bar("2026-07-13 04:30:00")]).map(t => t.label), ["05:00", "17:00"]);
});

test("the プレ band runs from 04:00 New York time to now, each bar at its own time (CRDO, Dec 14 at 08:51 ET: bars at 04:30 and 07:00 only)", () => {
  const friday = Array.from({ length: 16 }, (_, k) => { const m = 960 + k * 15; return bar(`2026-12-11 ${String(Math.floor(m / 60)).padStart(2, "0")}:${String(m % 60).padStart(2, "0")}:00`); });
  const bars = [...friday, bar("2026-12-14 04:30:00"), bar("2026-12-14 07:00:00")];
  const at = Date.parse("2026-12-14T13:51:00Z"); // 22:51 JST, 08:51 ET
  const band = liveBand(bars, "pre", true);
  assert.equal(band.from, 16);
  // 04:30 is the third 15-minute slot from 04:00, 07:00 the 13th, and 08:51 falls in the 20th (08:45).
  assert.deepEqual(bandSlots(bars, band.from, "pre", at, 15), { rel: [2, 12], now: 19 });
  // Before the first pre-market bar: the band still reaches the current time.
  assert.deepEqual(bandSlots(friday, 16, "pre", Date.parse("2026-12-14T10:05:00Z"), 15), { rel: [], now: 4 });
  // Summer: 04:00 New York time is 17:00 JST, and the slots count from it all the same.
  assert.deepEqual(bandSlots([bar("2026-07-13 04:00:00"), bar("2026-07-13 05:00:00")], 0, "pre", Date.parse("2026-07-13T09:10:00Z"), 5), { rel: [0, 12], now: 14 });
  // After-hours counts from 16:00.
  assert.deepEqual(bandSlots([bar("2026-12-14 16:00:00"), bar("2026-12-14 17:00:00")], 0, "post", Date.parse("2026-12-14T22:20:00Z"), 15), { rel: [0, 4], now: 5 });
  // Bars of another New York day than today, or no extended hours now: drawn as before.
  assert.equal(bandSlots(bars, 16, "pre", Date.parse("2026-12-15T13:51:00Z"), 15), null);
  assert.equal(bandSlots(bars, 16, "regular", at, 15), null);
  assert.equal(bandBarMinutes("15m"), 15);
  assert.equal(bandBarMinutes("5m"), 5);
  assert.equal(bandBarMinutes("1d"), null);
  // The market board's chart draws its band the same way (owner, Dec 14: fixed everywhere it appears).
  assert.match(read("app/research/price/market-board.tsx"), /live=\{shownIntraday && phase && entry\.kind === "etf" \? \{ phase, at: now \?\? undefined, barMinutes: bandBarMinutes\(shownPeriod\) \} : undefined\}/);
  assert.match(read("app/research/stocks/favorite-list-picker.tsx"), /const label = listDisplayName\(list\.name, index, lang === "ja"\);/);
});

test("ローソク足 / ライン sits at the right end of the moving-average row on a phone, smaller; PCs keep it by the period buttons", () => {
  const detail = read("app/research/price/quote-detail.tsx"), css = read("app/research/price/detail.module.css");
  assert.match(detail, /<div className=\{styles\.stateRow\}><span><Status quote=\{quote\} ja=\{ja\} update updatedAt=\{receivedAt\} initialNow=\{initialNow\} \/><\/span><\/div>/);
  assert.match(detail, /legendEnd=\{legendMode\}/);
  assert.match(detail, /t\("ローソク足", "Candles"\)/);
  assert.match(css, /\.modeLegend button\{min-height:22px;padding:0 8px;font-size:10\.5px\}/);
  assert.match(css, /\.modeLegend\{display:none\}/);
  assert.match(read("app/research/price/chart.module.css"), /\.legendEnd\{margin-left:auto;display:flex\}/);
});

test("the price-alert sheet opens complete: saved alerts and delivery are read with the page, not after the sheet opens", () => {
  const detail = read("app/research/price/quote-detail.tsx");
  const sheet = detail.slice(detail.indexOf("function AlertSheet"), detail.indexOf("export default function QuoteDetail"));
  assert.doesNotMatch(sheet, /useEffect|useFavoriteLists|fetch\(/);
  assert.match(detail, /if \(alertState === "asked" && alertReady\) setAlertState\("open"\);/);
  assert.match(detail, /\{alertState === "open" && <AlertSheet /);
});

test("alert-sheet-1214: joined 以上 / 以下 buttons, a grey 閉じる, one chevron on the currency, 「受け取りの設定 ›」", () => {
  const detail = read("app/research/price/quote-detail.tsx"), css = read("app/research/price/detail.module.css");
  assert.match(detail, /<div className=\{styles\.sheetSeg\} role="radiogroup" aria-label=\{t\("通知条件", "Alert condition"\)\}/);
  assert.match(detail, /role="radio" aria-checked=\{direction === d\} tabIndex=\{direction === d \? 0 : -1\}/);
  assert.match(detail, /event\.key !== "ArrowLeft" && event\.key !== "ArrowRight"/);
  assert.doesNotMatch(detail, /<select aria-label=\{t\("通知条件"/);
  assert.match(detail, /t\("この価格に届いたら1回お知らせします", "One alert when the price reaches this level"\)/);
  assert.match(detail, /t\("受け取りの設定 ›", "Notification settings"\)/);
  assert.match(css, /\.sheetSeg\{display:grid;grid-template-columns:1fr 1fr;padding:4px;border:1px solid #33425e;border-radius:12px;background:#0a1119\}/);
  assert.match(css, /\.sheetActions\{display:grid;grid-template-columns:1fr 1\.4fr;gap:10px;align-items:center;margin-top:4px\}/);
  assert.match(css, /\.sheetActions button\{min-height:48px;border:1px solid #33425e;border-radius:12px;background:transparent;color:#c3ccd8;font:16px/);
  assert.match(css, /\.sheet select\{appearance:none;-webkit-appearance:none;padding:0 36px 0 12px;/);
  assert.match(css, /\.sheetLink\{color:#d9b46a;font-size:14px;text-decoration:none\}/);
});

test("a list saved under its default name shows the default of the language in use; a typed name shows as typed in both", () => {
  assert.equal(defaultListName(0, true), "マイリスト1");
  assert.equal(defaultListName(2, false), "My list 3");
  assert.equal(isDefaultListName("マイリスト1", 0), true);
  assert.equal(isDefaultListName("My list 1", 0), true);
  assert.equal(isDefaultListName("マイリスト1", 1), false);
  assert.equal(listDisplayName("", 0, false), "My list 1");
  assert.equal(listDisplayName("マイリスト1", 0, false), "My list 1");
  assert.equal(listDisplayName("My list 2", 1, true), "マイリスト2");
  assert.equal(listDisplayName("私の保有銘柄", 0, false), "私の保有銘柄");
  assert.equal(listDisplayName("Core holdings", 0, true), "Core holdings");
  const watchlist = read("app/research/watchlist/watchlist.tsx"), notebook = read("app/research/notebook/screen.tsx");
  assert.match(watchlist, /listDisplayName\(slots\[index\]\?\.name \?\? "", index, lang === "ja"\)/);
  assert.match(watchlist, /name: isDefaultListName\(name, index\) \? "" : name/);
  assert.match(notebook, /label: listDisplayName\(list\.name, index, lang === "ja"\)/);
  assert.match(notebook, /listDisplayName\(firstList\.name, 0, lang === "ja"\)/);
});
