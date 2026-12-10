import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { MARKET_CHOICE_COOKIE, marketChoiceCookie, parseMarketChoice } from "../lib/research/market-board-choice.ts";
import { NOTIFICATION_VIEW_COOKIE, deviceViewCookie, parseDeviceView } from "../lib/research/notification-device-view.ts";

const read = path => readFileSync(new URL(`../${path}`, import.meta.url), "utf8");

// Owner, Dec 10: 「マーケットの読み込みは全く変わってない かなり遅い」. A returning reader's own symbol (QQQ 5分) came only after the page's
// script had run: 読み込み中 → ドル円 → QQQ 読み込み中 → QQQ. The choices now also travel in a cookie the server reads.
test("マーケット: the board's choices round-trip through the page's cookie, and nothing malformed gets through", () => {
  const line = marketChoiceCookie({ category: "fx", selected: "QQQ", period: "5m", mode: "candles" });
  assert.match(line, new RegExp(`^${MARKET_CHOICE_COOKIE}=`));
  assert.match(line, /; Path=\/research\/market; Max-Age=31536000; SameSite=Lax$/);
  const value = line.slice(line.indexOf("=") + 1, line.indexOf(";"));
  assert.deepEqual(parseMarketChoice(value), { category: "fx", selected: "QQQ", period: "5m", mode: "candles" });
  assert.deepEqual(parseMarketChoice(JSON.stringify({ category: "metal", selected: "XAU/USD", period: "1d", mode: "line" })), { category: "metal", selected: "XAU/USD", period: "1d", mode: "line" });
  assert.deepEqual(parseMarketChoice(JSON.stringify({ selected: "<script>", period: "2m", mode: "bars", category: "FX!" })), null);
  assert.deepEqual(parseMarketChoice(JSON.stringify({ selected: "SPY", period: "9y" })), { selected: "SPY" });
  for (const bad of [null, "", "not json", "[1,2]", "x".repeat(401)]) assert.equal(parseMarketChoice(bad), null, String(bad).slice(0, 10));
});

test("マーケット: the server draws the reader's own tab, symbol and period (and its chart from the shared copy, never the provider)", () => {
  const page = read("app/research/market/page.tsx");
  assert.match(page, /parseMarketChoice\(\(await cookies\(\)\)\.get\(MARKET_CHOICE_COOKIE\)\?\.value\)/);
  assert.match(page, /isMarketChartSymbol\(choice\.selected\)/);
  assert.match(page, /within\(peekPeriodSet\(own\.ticker, own\.period\)\)/);
  assert.doesNotMatch(page, /loadPeriodSet|loadBoardSnapshot|refreshBoardSnapshot/);
  assert.match(page, /initialChoice=\{choice\} initialChart=\{chart\}/);
  // The loading form stands on the same choice, so the board never switches from ドル円 to it.
  assert.match(read("app/research/market/loading.tsx"), /<MarketScreen initialChoice=\{parseMarketChoice\(\(await cookies\(\)\)\.get\(MARKET_CHOICE_COOKIE\)\?\.value\)\} \/>/);
  const board = read("app/research/price/market-board.tsx");
  assert.match(board, /const \[opening\] = useState\(\(\) => boardChoice\(initialChoice\)\);/);
  assert.match(board, /if \(initialChoice\) return;/);
  assert.match(board, /document\.cookie = marketChoiceCookie\(choice\);/);
});

// Owner, Dec 10: 「スマホ通知立ち上げ余計に遅くなったな」. #1304 hid the settings until the browser had read this device's last view.
test("スマホ通知: the device's last view round-trips through the page's cookie; only known fields and shapes are kept", () => {
  const prefs = { targets: true, earnings: false, news: true, newsTickers: ["NVDA", "BRK.B"], economic: true, economicKinds: ["jobs", "cpi"], weeklyIssue: true, rizelAnswer: true,
    quiet: { on: true, start: 23, end: 7, zone: "Asia/Tokyo" }, rizelNote: false, priceAlerts: true, extra: "<b>x</b>" };
  const line = deviceViewCookie({ state: "on", prefs, access: { pro: true, resolute: false } });
  assert.match(line, new RegExp(`^${NOTIFICATION_VIEW_COOKIE}=`));
  assert.match(line, /; Path=\/research\/notifications; Max-Age=31536000; SameSite=Lax$/);
  const view = parseDeviceView(line.slice(line.indexOf("=") + 1, line.indexOf(";")));
  assert.equal(view.state, "on");
  assert.deepEqual(view.access, { pro: true, resolute: false });
  assert.equal(view.prefs.extra, undefined);
  assert.deepEqual(view.prefs.newsTickers, ["NVDA", "BRK.B"]);
  assert.deepEqual(view.prefs.quiet, { on: true, start: 23, end: 7, zone: "Asia/Tokyo" });
  assert.deepEqual(parseDeviceView(encodeURIComponent(JSON.stringify({ state: "off" }))), { state: "off" });
  assert.equal(parseDeviceView(encodeURIComponent(JSON.stringify({ state: "maybe" }))), null);
  assert.equal(parseDeviceView(encodeURIComponent(JSON.stringify({ state: "on", prefs: { ...prefs, newsTickers: ["<script>"] } }))).prefs, undefined, "a bad field drops the settings, not the page");
  for (const bad of [null, "", "%E0%A4%A", "x".repeat(3_501)]) assert.equal(parseDeviceView(bad), null);
});

test("スマホ通知: with the cookie the server's HTML is the final view; without it the settings wait for the browser as before", () => {
  const page = read("app/research/notifications/page.tsx");
  assert.match(page, /parseDeviceView\(\(await cookies\(\)\)\.get\(NOTIFICATION_VIEW_COOKIE\)\?\.value\)/);
  // The membership decision still comes first; a FREE member without RESOLUTE is still sent back before anything is drawn.
  assert.ok(page.indexOf('if (access === "account") redirect') < page.indexOf("parseDeviceView("));
  const settings = read("app/research/notification-settings.tsx");
  assert.match(settings, /const pending = \(!inBrowser && !serverDevice\) \|\| \(!settledView && !waited\);/);
  assert.match(settings, /const serverDevice = page \? initialDevice : null;/);
  assert.match(settings, /document\.cookie = deviceViewCookie\(\{ state: "on", prefs, access \}\);/);
});

// Owner, Dec 10: 「目標株価 新着を自動表示 が出てくるの遅い」, and Nov 27: the footer keeps only ● 新着を自動表示.
test("目標株価: ● 新着を自動表示 is in the first HTML; 「再接続中…」 only after the stream failed; no 「接続中…」", () => {
  const panel = read("app/research/price-targets-panel.tsx");
  assert.match(panel, /\{delivery === "polling" \? t\("再接続中…", "Reconnecting…"\) : t\("新着を自動表示", "Live updates"\)\}/);
  assert.match(panel, /\{delivery !== "polling" && <i aria-hidden="true" key=\{flash\} className=\{styles\.liveDot\} \/>\}/);
  assert.doesNotMatch(panel, /t\("接続中…"/);
});

// Owner, Dec 10: 「…注目トピックじゃないの？」. Then (correcting #1322): keep the 「すべて / 公式発表」 tab and its wording; in the 公式発表 view
// only, no line over the headline naming where an item came from (「企業ニュース · GOOGL」).
test("home: the lower news list is titled 注目トピック; the 公式発表 tab stays and its rows carry no source line", () => {
  const feed = read("app/research/news/news-feed.tsx").replace(/\{\/\*[\s\S]*?\*\/\}/g, "");
  assert.match(feed, /<h2>\{ja \? "注目トピック" : "Top Topics"\}<\/h2>/);
  assert.match(feed, /\{key === "all" \? \(ja \? "すべて" : "All"\) : \(ja \? "公式発表" : "Official releases"\)\}/);
  assert.doesNotMatch(feed, /ニュース・企業の動き/);
  // The same English name as the menu item (site-header.tsx).
  assert.match(read("app/research/site-header.tsx"), /ja \? "注目トピック" : "Top Topics"/);
  assert.match(read("app/research/research-dashboard.tsx"), /公式発表が入ると、ここに並びます。/);
  const panel = read("app/research/news/general-news-panel.tsx");
  assert.match(panel, /const label = officialOnly \? \(display\.pendingTranslation \? "翻訳準備中（原文）" : ""\) : display\.label;/);
  assert.match(panel, /<NewsStory label=\{label\} title=\{display\.title\}/);
  // Every other list keeps its labels: the wire and market rows still pass their own.
  assert.match(panel, /<NewsStory label=\{story\.tickers\.map\(ticker => tickerLabel\(ticker, lang === "ja"\)\)\.join\(" · "\)\}/);
  assert.match(panel, /<NewsStory label=\{display\.label\} title=\{display\.title\} body=\{marketNewsBody\(item, lang\)\}/);
});
