import test from "node:test";
import assert from "node:assert/strict";
import { existsSync, readFileSync } from "node:fs";
import {
  ALL_TECH, ALL_TECH_GROUPS, ALL_TECH_LABEL, HEAT_MIN_FONT, HEAT_PAD, showsChange, tickerEm, changeEm, SHARE_CARD_TITLE, ABOVE_CARD, BOARD_SETS, BOARD_SYMBOLS, BOARD_TICKERS, CARD_HEIGHT, CARD_WIDTH, HEAT_CELL_GAP, HEAT_THEMES, HEAT_TICKERS, MIN_SHARE,
  SHARE_CHART_AGE_MS, SHARE_PER_RUN, SHARE_QR_URL, SHARE_TABS, SHARE_TAB_KEY, SHARE_TAB_LABEL, closedSince, extraQuoteSymbols, frameHeights, heatChangeText,
  heatColor, heatGroupsOf, heatLayout, heatLogo, heatSummary, isShareTab, lastRegularClose, placeHeat, readRememberedTab, rememberTab, shareBoardCreditsPerMinute,
  shareBoardDue, sharePercent, BOARD_SET_LABEL, BOARD_COMPANY_NAMES_JA, COPPER, MEGA_AVERAGE, megaAverage, tileLabel, tileName, sharePrice, shareScale, squarify, stampLine, tileBars, tileSeries,
} from "../lib/research/share-board.ts";
import { THEMES } from "../lib/research/theme-definitions.ts";
import { japaneseNamesOf, searchNamesOf } from "../lib/research/stock-search.ts";
import { STOCK_LOGOS } from "../lib/research/stock-logos.ts";
import { LEVERAGED_SYMBOLS } from "../lib/research/leveraged-etfs.ts";
import { BOARD_SNAPSHOT_QUOTES } from "../lib/research/market-snapshot.ts";

const read = path => readFileSync(new URL(`../${path}`, import.meta.url), "utf8");

// ---- routes ----
test("シェアボード has its page and a public API that only reads the shared snapshots", () => {
  assert.ok(existsSync(new URL("../app/research/share-board/page.tsx", import.meta.url)));
  const route = read("app/api/research/market/share-board/route.ts");
  assert.match(route, /loadShareBoardView\(\)/);
  assert.doesNotMatch(route, /twelveCall|refreshShareBoardSnapshot|loadSnapshotQuotes|loadSnapshotIntraday/, "a visitor's request never asks the provider");
  assert.match(route, /s-maxage=30/, "the answer is shared by the CDN");
  assert.match(read("tests/api-access-guard.test.mjs"), /'research\/market\/share-board':/, "listed as a public route with its reason");
  assert.match(read("proxy.ts"), /stocks\|market\|share-board\|calendar/, "public page outside the identity middleware, like マーケット");
  assert.match(read("lib/research/english-titles.ts"), /"\/research\/share-board": "Share Board"/);
  assert.match(read("app/research/share-board/layout.tsx"), /シェアボード \| Tech Phase Research/);
});
test("the page shows no site header, no bottom menu and no left menu (owner packs 1201 §1, 2-1201 §1)", () => {
  const screen = read("app/research/share-board/screen.tsx");
  assert.doesNotMatch(screen, /ResearchToolShell|SiteHeader|HomeSidebar/);
  assert.match(read("app/research/bottom-nav.tsx"), /pathname === "\/research\/share-board"\) return null/);
});
test("FREE for everyone, owners included: no membership check, no PRO mark", () => {
  for (const file of ["app/research/share-board/screen.tsx", "app/research/share-board/page.tsx", "lib/research/share-board-server.ts", "app/api/research/market/share-board/route.ts"]) {
    assert.doesNotMatch(read(file), /getMembership|useMemberDisplay|ownerAccount|ProBadge|"PRO"/, file);
  }
});

// ---- tabs ----
test("three cards with the pack's names, and their small tabs", () => {
  assert.deepEqual(SHARE_TABS, ["board", "heatmap", "leveraged"]);
  assert.deepEqual(SHARE_TABS.map(t => SHARE_TAB_LABEL[t].ja), ["株価ボード", "ヒートマップ", "レバETF"]);
  assert.deepEqual(SHARE_TABS.map(t => SHARE_TAB_LABEL[t].en), ["Board", "Heatmap", "Leveraged ETFs"]);
  assert.ok(isShareTab("heatmap") && !isShareTab("compare"));
  assert.deepEqual(BOARD_SETS, ["mega", "semis", "trend", "major"]);
  const screen = read("app/research/share-board/screen.tsx");
  for (const text of ["メガテック", "半導体", "トレンド", "主要"]) assert.match(read("lib/research/share-board.ts"), new RegExp(`ja: "${text}"`));
  for (const text of ["上昇率", "下落率", "出来高", "画像で保存", "Save image", "米国株の変化を、先読みする。", "See where US stocks are heading.", "提供：Twelve Data"]) assert.ok(screen.includes(text), text);
  assert.doesNotMatch(screen, /watermark/, "no watermark (2-1201 §4)");
  assert.deepEqual(ALL_TECH_LABEL, { ja: "主要", en: "Major" }, "the heatmap's first tab is 主要 (3-1201 §2)");
});
test("titles (3-1201 §1): the small English heading over the title, English in the title's place in the English view", () => {
  assert.deepEqual(SHARE_CARD_TITLE, {
    board: { eyebrow: "MARKET BOARD", ja: "株価ボード", en: "Market Board" },
    heatmap: { eyebrow: "HEATMAP", ja: "ヒートマップ", en: "Heatmap" },
    leveraged: { eyebrow: "LEVERAGED ETF", ja: "レバレッジETF", en: "Leveraged ETFs" },
  });
  const screen = read("app/research/share-board/screen.tsx");
  for (const old of ["ハイテク株ヒートマップ", "今日の米国株", "レバETF ${", "Tech stock heatmap", "Today's US stocks"]) assert.ok(!screen.includes(old), old);
});
test("the cards' own tabs are outside the card in a sideways-scrolling row; the card shows one chip with the selected tab (3-1201 §2)", () => {
  const screen = read("app/research/share-board/screen.tsx");
  const card = screen.slice(screen.indexOf("function Card("), screen.indexOf("function Stamp("));
  assert.doesNotMatch(card, /SubTabs|role="tablist"/, "no tabs inside the card");
  assert.match(card, /<span className=\{styles\.chip\}>\{chip\}<\/span>/);
  assert.match(screen, /<div className=\{styles\.subBar\}>\{sub\}<\/div>\n      <main className=\{styles\.stage\}>/, "the row sits between the top row and the card");
  const css = read("app/research/share-board/share-board.module.css");
  assert.match(css, /\.sub \{[^}]*overflow-x:auto/);
  assert.match(css, /\.chip \{[^}]*border:1px solid #2b8e6c;[^}]*border-radius:999px/);
  assert.equal(ABOVE_CARD, 46 + 38 + 8);
});
test("text in the card (3-1201 §3, §5): no spacing added to tickers and figures, true glyph widths, the catchphrase on one line", () => {
  const css = read("app/research/share-board/share-board.module.css");
  assert.match(css, /\.card \{[^}]*text-rendering:geometricPrecision/, "no hinted whole-pixel advances");
  assert.match(css, /\.squareText b \{[^}]*letter-spacing:0; font-variant-numeric:tabular-nums/);
  assert.match(css, /\.squareText small \{[^}]*letter-spacing:0;[^}]*tabular-nums/);
  assert.match(css, /\.levName b \{[^}]*letter-spacing:0; font-variant-numeric:tabular-nums/);
  assert.match(css, /\.tileName b \{[^}]*letter-spacing:0; font-variant-numeric:tabular-nums/);
  assert.doesNotMatch(css, /letter-spacing:\.01em/);
  assert.match(css, /\.tagline \{[^}]*white-space:nowrap/);
  assert.doesNotMatch(read("app/research/share-board/screen.tsx"), /<wbr/);
});

// ---- ticker lists ----
test("株価ボード (5-1201): メガテック first, then 半導体, トレンド and 主要, each in the pack's order", () => {
  assert.deepEqual(BOARD_SET_LABEL, { mega: { ja: "メガテック", en: "Mega Tech" }, semis: { ja: "半導体", en: "Semis" }, trend: { ja: "トレンド", en: "Trending" }, major: { ja: "主要", en: "Major" } });
  assert.deepEqual(BOARD_TICKERS.mega, ["AAPL", "MSFT", "GOOGL", "AMZN", "META", "NVDA", "TSLA"]);
  assert.deepEqual(BOARD_TICKERS.semis, ["NVDA", "AVGO", "TSM", "AMD", "MU", "ASML", "ARM", "MRVL", "QCOM", "AMAT", "LRCX", "INTC"]);
  assert.deepEqual(BOARD_TICKERS.trend, ["NBIS", "CRWV", "LITE", "CRDO", "ALAB", "COHR", "SNDK", "RKLB", "PLTR", "BE", "SPCX", "ANT"]);
  assert.deepEqual(BOARD_TICKERS.major, ["SPY", "QQQ", "DIA", "SOXX", "IWM", "USD/JPY", "EUR/JPY", "BTC/USD", "ETH/USD", "XAU/USD", "XAG/USD", "HG1"]);
  assert.equal(BOARD_SYMBOLS.length, 42);
  // 主要: no single stock; the currency pairs, crypto and metals are the マーケット page's own symbols; copper is COMEX copper in USD.
  for (const id of ["SPY", "QQQ", "DIA", "SOXX", "USD/JPY", "EUR/JPY", "BTC/USD", "ETH/USD", "XAU/USD", "XAG/USD"]) assert.ok(BOARD_SNAPSHOT_QUOTES.includes(id), `${id}: the マーケット page's own symbol`);
  assert.ok(!BOARD_TICKERS.major.includes("XCU/USD"), "not the マーケット card's copper (it resolves to an INR-quoted stock)");
  assert.equal(COPPER, "HG1");
  assert.match(read("lib/research/market-data.ts"), /HG1: \{ variants: \[\{ exchange: "COMMODITY" \}, \{ mic_code: "COMMODITY" \}\] \}/, "asked on its own exchange only (HG1 alone also names a German stock in EUR)");
  assert.match(read("lib/research/market-data.ts"), /symbol !== "HG1" \? \{ prepost: "true" \}/, "copper's 5-minute bars are asked without pre/post");
  const names = { SPY: "S&P500", QQQ: "NASDAQ100", DIA: "NYダウ", SOXX: "半導体", IWM: "ラッセル2000", "USD/JPY": "USD/JPY", "EUR/JPY": "EUR/JPY", "BTC/USD": "ビットコイン", "ETH/USD": "イーサリアム", "XAU/USD": "GOLD", "XAG/USD": "SILVER", HG1: "COPPER" };
  for (const [id, name] of Object.entries(names)) assert.equal(tileName(id, true), name, id);
  assert.deepEqual(["USD/JPY", "EUR/JPY", "BTC/USD", "ETH/USD", "XAU/USD", "XAG/USD", "HG1"].map(id => tileLabel(id, true)), ["ドル円", "ユーロ円", "BTC", "ETH", "金", "銀", "銅"]);
});
test("株価ボード: every company's Japanese name is one that stock search matches", () => {
  // SEC issuer IDs of the companies whose Japanese name comes from the Wikidata list stock search uses.
  const cik = { TSLA: 1318605, META: 1326801, INTC: 50863, QCOM: 804328, LRCX: 707549, TSM: 1046179 };
  for (const [ticker, name] of Object.entries(BOARD_COMPANY_NAMES_JA)) {
    assert.ok(name, `${ticker} has a Japanese name`);
    assert.ok(searchNamesOf(ticker, cik[ticker]).includes(name), `${ticker}: 「${name}」 is a stock-search name (${searchNamesOf(ticker, cik[ticker]).join(" / ")})`);
  }
  for (const ticker of ["AAPL", "AMZN", "RKLB", "COHR", "SPCX"]) assert.equal(japaneseNamesOf(ticker).length, 0, `${ticker}: search-only, never used to match headlines`);
});
test("メガテック: 2 × 4 with メガテック平均, the plain average of the seven changes and of their day lines (% from each previous close)", () => {
  const tiles = Object.fromEntries(BOARD_TICKERS.mega.map((t, i) => [t, { price: 100, percentChange: i - 3, previousClose: 100, points: [100, 100 + i, 100 + 2 * i], high: null, low: null }]));
  tiles.TSLA = { ...tiles.TSLA, points: [100, 101, 102, 103, 104] };
  const avg = megaAverage(tiles);
  assert.equal(avg.percentChange, 0, "(−3 −2 −1 0 1 2 3) / 7");
  assert.equal(avg.members, 7);
  assert.equal(avg.points.length, 5, "stretched to the longest line");
  assert.ok(near(avg.points[0], 0) && near(avg.points.at(-1), (0 + 2 + 4 + 6 + 8 + 10 + 4) / 7), "first and last points averaged in %");
  assert.equal(avg.previousClose, 0);
  assert.equal(avg.price, null);
  const missing = megaAverage({ AAPL: tiles.AAPL });
  assert.equal(missing.members, 1, "a stock without data is left out");
  const screen = read("app/research/share-board/screen.tsx"), css = read("app/research/share-board/share-board.module.css");
  assert.match(screen, /mega && <Tile id=\{MEGA_AVERAGE\}/);
  assert.match(screen, /ja \? "7銘柄の平均" : "Average of 7 stocks"/);
  assert.match(css, /\.gridMega \{ grid-template-columns:repeat\(2,minmax\(0,1fr\)\); \}/);
  assert.equal(tileLabel(MEGA_AVERAGE, true), "メガテック平均");
  assert.equal(tileLabel(MEGA_AVERAGE, false), "Mega Tech avg");
  assert.match(screen, /useState<BoardSet>\("mega"\)/, "opens on メガテック");
});
test("ヒートマップ: 主要's three groups, and テーマランキング's own high-tech themes", () => {
  assert.deepEqual(ALL_TECH_GROUPS.map(g => [g.ja, g.tickers]), [
    ["半導体", ["NVDA", "AVGO", "TSM", "AMD", "MU", "ASML", "ARM", "MRVL"]],
    ["ビッグテック・ソフト", ["MSFT", "GOOGL", "META", "PLTR"]],
    ["AIインフラ・光通信・メモリ", ["ANET", "NBIS", "COHR", "SNDK", "LITE", "CRDO"]],
  ]);
  assert.deepEqual(HEAT_THEMES.map(t => t.id), THEMES.filter(t => t.group === "tech").map(t => t.id));
  assert.deepEqual(heatGroupsOf(ALL_TECH), ALL_TECH_GROUPS);
  assert.deepEqual(heatGroupsOf("ai-chips")[0].tickers, THEMES.find(t => t.id === "ai-chips").tickers);
  for (const t of ALL_TECH_GROUPS.flatMap(g => g.tickers)) assert.ok(HEAT_TICKERS.includes(t));
});
test("only the quotes no other snapshot carries are read for the card", () => {
  const extra = extraQuoteSymbols(new Set([...BOARD_SNAPSHOT_QUOTES, ...LEVERAGED_SYMBOLS]));
  assert.deepEqual(extra.sort(), ["AAPL", "AMAT", "AMZN", "ANT", "INTC", "IWM", "LRCX", "META", "QCOM", "SPCX"]);
  assert.ok(!extra.includes("HG1"), "copper is read the マーケット board's way, on its own exchange");
});
test("summary, colours and formats", () => {
  assert.deepEqual(heatSummary(["A", "B", "C", "D"], { A: { percentChange: 2, cap: 1 }, B: { percentChange: -1, cap: 1 }, C: { percentChange: 5, cap: 1 }, D: { percentChange: null, cap: 1 } }), { up: 2, down: 1, average: 2 });
  assert.equal(heatColor(6), heatColor(12), "±6% is the deepest");
  assert.notEqual(heatColor(1), heatColor(5));
  assert.equal(sharePrice(96420.4), "96,420");
  assert.equal(sharePrice(612.4), "612.40");
  assert.equal(sharePercent(-1.2), "−1.20");
  assert.equal(heatChangeText(4.44), "+4.4%");
});

// ---- the treemap ----
const near = (a, b, eps = 1e-6) => Math.abs(a - b) < eps;
function assertTiles(rects, box) {
  const area = rects.reduce((s, r) => s + r.w * r.h, 0);
  assert.ok(near(area, box.w * box.h, 1e-6 * box.w * box.h), `covers the frame: ${area} vs ${box.w * box.h}`);
  for (const r of rects) {
    assert.ok(r.w > 0 && r.h > 0);
    assert.ok(r.x >= box.x - 1e-9 && r.y >= box.y - 1e-9 && r.x + r.w <= box.x + box.w + 1e-6 && r.y + r.h <= box.y + box.h + 1e-6, "inside the frame");
  }
  for (let i = 0; i < rects.length; i++) for (let j = i + 1; j < rects.length; j++) {
    const a = rects[i], b = rects[j];
    const overlap = Math.max(0, Math.min(a.x + a.w, b.x + b.w) - Math.max(a.x, b.x)) * Math.max(0, Math.min(a.y + a.h, b.y + b.h) - Math.max(a.y, b.y));
    assert.ok(overlap < 1e-6, `${a.item} and ${b.item} do not overlap`);
  }
}
test("squarified treemap: proportional to market cap, no gap, no overlap, nothing outside", () => {
  const caps = { NVDA: 4.4e12, AVGO: 1.55e12, TSM: 1.5e12, AMD: 3.5e11, MU: 7.6e11, ASML: 3.9e11, ARM: 1.45e11, MRVL: 7.6e10 };
  const box = { x: 3, y: 16, w: 338, h: 150 };
  const rects = squarify(Object.keys(caps), t => caps[t], box);
  assertTiles(rects, box);
  const nvda = rects.find(r => r.item === "NVDA"), avgo = rects.find(r => r.item === "AVGO");
  assert.ok(near((nvda.w * nvda.h) / (avgo.w * avgo.h), 4.4 / 1.55, 1e-6), "areas follow market cap");
  // Missing caps and odd shapes still tile the whole frame.
  for (const shape of [{ x: 0, y: 0, w: 40, h: 300 }, { x: 0, y: 0, w: 300, h: 40 }, { x: 0, y: 0, w: 1, h: 1 }]) assertTiles(squarify(["A", "B", "C", "D", "E"], t => ({ A: 5, B: null, C: 0, D: 2 })[t], shape), shape);
  assert.deepEqual(squarify([], () => 1, box), []);
  assert.ok(MIN_SHARE > 0 && MIN_SHARE < 0.1);
});
test("frames: squarified by market cap with no gap, and the frames fill the height", () => {
  const cells = Object.fromEntries(Object.entries({ MSFT: 3.7e12, GOOGL: 3.5e12, META: 1.6e12, PLTR: 4.2e11, ANET: 1.65e11, NBIS: 2.5e10, COHR: 2.8e10, SNDK: 3.4e10, LITE: 2.0e10, CRDO: 2.8e10 }).map(([t, cap]) => [t, { percentChange: 1.2, cap }]));
  for (const [tickers, body] of [[["MSFT", "GOOGL", "META", "PLTR"], { x: 3, y: 16, w: 318, h: 62 }], [["ANET", "NBIS", "COHR", "SNDK", "LITE", "CRDO"], { x: 3, y: 16, w: 318, h: 92 }]]) {
    const placed = placeHeat(tickers, cells, body);
    assertTiles(placed, body);
    const msft = placed.find(c => c.item === "MSFT"), meta = placed.find(c => c.item === "META");
    if (msft && meta) assert.ok(near(msft.w * msft.h / (meta.w * meta.h), 3.7 / 1.6, 1e-6), "market-cap proportions kept");
  }
  const heights = frameHeights(ALL_TECH_GROUPS, 300);
  assert.equal(heights.reduce((a, b) => a + b, 0), 300);
  assert.ok(heights[0] > heights[2] && heights[2] > heights[1], "8 / 4 / 6 stocks");
});
test("square layouts: logo above in a large square, logo left in a wide low one, sizes that fit", () => {
  assert.equal(heatLayout(180, 180, "NVDA", "−1.2%").mode, "stack");
  assert.equal(heatLayout(220, 60, "GOOGL", "+4.4%").mode, "row");
  const big = heatLayout(200, 200, "NVDA", "−1.2%"), mid = heatLayout(110, 110, "NVDA", "−1.2%");
  assert.ok(big.logo > mid.logo && big.ticker > mid.ticker, "a larger square has a larger logo and text");
});
const fitsInside = (l, w, h, ticker, change) => {
  const iw = w - 2 * l.pad + 0.01, ih = h - 2 * l.pad + 0.01, t = tickerEm(ticker) * l.ticker, c = changeEm(change) * l.change;
  if (l.mode === "ticker") return t <= iw && l.ticker * 1.05 <= ih;
  if (l.mode === "line") return t + 0.4 * l.ticker + c <= iw && l.ticker * 1.05 <= ih;
  if (l.mode === "text") return Math.max(t, c) <= iw && (l.ticker + l.change) * 1.05 <= ih;
  return true;
};
test("small squares (4-1201): the change is kept before the ticker's size, down to 8px on screen and 22px in the image, 4px from the edges", () => {
  assert.ok(HEAT_MIN_FONT * 344 / 368 >= 8, "at least 8px on a 360-wide phone");
  assert.ok(HEAT_MIN_FONT * 1080 / 368 >= 22, "at least 22px in the saved image");
  assert.ok(HEAT_PAD * 344 / 368 >= 4, "at least 4px of padding on a 360-wide phone");
  // 1. the logo goes first, 2. both texts shrink together, 3. one line in a wide low square, 4. stacked in a tall narrow one.
  assert.equal(heatLayout(44, 44, "ASML", "+0.9%").mode, "text", "no room for the logo: ticker and change only");
  assert.equal(heatLayout(110, 24, "MRVL", "+2.4%").mode, "line", "「MRVL +2.4%」 on one line");
  assert.equal(heatLayout(40, 110, "NBIS", "+6.4%").mode, "text", "the change under the ticker");
  const shrunk = heatLayout(44, 44, "ASML", "+0.9%");
  assert.equal(shrunk.change, Math.floor(shrunk.ticker * 0.8 * 4 + 1e-6) / 4, "both texts smaller together");
  assert.equal(heatLayout(26, 26, "MU", "+15.6%").mode, "ticker", "only when 8px cannot hold both does the change go");
  assert.equal(heatLayout(14, 14, "GOOGL", "+15.6%").mode, "none", "colour only when not even the ticker fits");
  for (const [ticker, change] of [["GOOGL", "+15.6%"], ["MU", "−0.9%"], ["MRVL", "+2.4%"]]) for (let w = 8; w <= 260; w += 5) for (let h = 8; h <= 200; h += 5) {
    const l = heatLayout(w, h, ticker, change);
    if (l.mode === "none") continue;
    assert.ok(l.pad >= HEAT_PAD, `padding in ${w}×${h}`);
    assert.ok(l.ticker >= HEAT_MIN_FONT, `${ticker} ${l.ticker}px in ${w}×${h}`);
    if (l.mode !== "ticker") assert.ok(l.change >= HEAT_MIN_FONT - 1e-9, `${change} ${l.change}px in ${w}×${h}`);
    assert.ok(fitsInside(l, w, h, ticker, change), `${ticker} ${l.mode} fits ${w}×${h}`);
    // The change is never left out where both fit at the minimum (stacked or on one line).
    const m = HEAT_MIN_FONT, iw = w - 2 * HEAT_PAD, ih = h - 2 * HEAT_PAD;
    const both = (Math.max(tickerEm(ticker), changeEm(change)) * m <= iw - 0.3 && 2 * m * 1.05 <= ih - 0.3)
      || ((tickerEm(ticker) + 0.4 + changeEm(change)) * m <= iw - 0.3 && m * 1.05 <= ih - 0.3);
    if (both && l.pad === HEAT_PAD) assert.ok(showsChange(l), `${ticker} keeps its change in ${w}×${h}`);
  }
});
test("the card's heatmap (fixture caps): MU, AMD, ARM, MRVL, PLTR, SNDK, COHR, CRDO and LITE all show their change (4-1201)", () => {
  const caps = { NVDA: 4.4e12, AVGO: 1.55e12, TSM: 1.5e12, AMD: 3.5e11, MU: 7.6e11, ASML: 3.9e11, ARM: 1.45e11, MRVL: 7.6e10,
    MSFT: 3.7e12, GOOGL: 3.5e12, META: 1.6e12, PLTR: 4.2e11, ANET: 1.65e11, NBIS: 2.5e10, COHR: 2.8e10, SNDK: 3.4e10, LITE: 2.0e10, CRDO: 2.8e10 };
  const moves = { NVDA: -1.2, AVGO: 3.7, TSM: 1.0, AMD: -0.9, MU: 6.0, ASML: 0.9, ARM: -2.1, MRVL: 2.4, MSFT: 0.4, GOOGL: 4.4, META: 0.1, PLTR: 0.1,
    ANET: 1.6, NBIS: 6.4, COHR: 14.1, SNDK: 15.6, LITE: 8.0, CRDO: 8.2 };
  const cells = Object.fromEntries(Object.entries(caps).map(([t, cap]) => [t, { percentChange: moves[t], cap }]));
  const MUST_SHOW = ["MU", "AMD", "ARM", "MRVL", "PLTR", "SNDK", "COHR", "CRDO", "LITE"];
  // The card's heat area (368px card): 342 wide and about 300 tall; three frames with a 16px label row and 3px padding.
  for (const height of [290, 300, 310]) {
    const heights = frameHeights(ALL_TECH_GROUPS, height - 12);
    ALL_TECH_GROUPS.forEach((group, i) => {
      const body = { x: 3, y: 16, w: 336, h: heights[i] - 19 };
      for (const cell of placeHeat(group.tickers, cells, body)) {
        const layout = heatLayout(cell.w - HEAT_CELL_GAP, cell.h - HEAT_CELL_GAP, cell.item, heatChangeText(moves[cell.item]));
        if (MUST_SHOW.includes(cell.item)) assert.ok(showsChange(layout), `${cell.item} shows its change (${cell.w.toFixed(0)}×${cell.h.toFixed(0)}, ${layout.mode})`);
      }
    });
  }
});

// ---- logos ----
test("logos from public/logos; TSM and LITE show their first two letters in the white disc", () => {
  assert.deepEqual(heatLogo("TSM"), { letters: "TS" });
  assert.deepEqual(heatLogo("LITE"), { letters: "LI" });
  assert.deepEqual(heatLogo("NVDA"), { src: "/logos/NVDA.png" });
  for (const t of [...HEAT_TICKERS, ...BOARD_SYMBOLS]) {
    if (STOCK_LOGOS.has(t)) assert.ok(existsSync(new URL(`../public/logos/${t}.png`, import.meta.url)), `${t}.png exists`);
  }
  const css = read("app/research/share-board/share-board.module.css");
  assert.match(css, /\.disc \{[^}]*padding:3px[^}]*overflow:hidden/, "the logo stays inside its disc with a margin");
  assert.match(css, /\.disc img \{[^}]*object-fit:contain/);
});

// ---- the remembered tab ----
test("the last card opened is remembered on the device; broken storage still opens the board", () => {
  const store = new Map();
  const storage = { getItem: k => store.get(k) ?? null, setItem: (k, v) => store.set(k, v) };
  assert.equal(readRememberedTab(storage), "board");
  rememberTab(storage, "leveraged");
  assert.equal(store.get(SHARE_TAB_KEY), "leveraged");
  assert.equal(readRememberedTab(storage), "leveraged");
  store.set(SHARE_TAB_KEY, "nonsense");
  assert.equal(readRememberedTab(storage), "board");
  const broken = { getItem: () => { throw new Error("blocked"); }, setItem: () => { throw new Error("blocked"); } };
  assert.equal(readRememberedTab(broken), "board");
  assert.doesNotThrow(() => rememberTab(broken, "heatmap"));
  assert.equal(readRememberedTab(null), "board");
});

// ---- menu entries and the マーケット button ----
test("menu: シェアボード right under マーケット in the phone menu (FREE and PRO share the リサーチ group) and in the computer's left menu", () => {
  const header = read("app/research/site-header.tsx");
  const market = header.indexOf('item("/research/market", "market"'), share = header.indexOf('item("/research/share-board", "share", ja ? "シェアボード" : "Share Board")');
  assert.ok(market > 0 && share > market && share - market < 300, "the row right after マーケット");
  assert.ok(!header.slice(market + 5, share).includes("item("), "nothing between them");
  assert.match(header, /share: <path d="M12 3v12M8 7l4-4 4 4M5 12v7/);
  // One line only: no note (second line) on the row.
  assert.doesNotMatch(header.slice(share, header.indexOf("\n", share)), /, ja \? "[^"]+" : "[^"]+", /);
  const group = header.slice(header.lastIndexOf('heading(ja ? "リサーチ"', share), share);
  assert.ok(!/member \?|member &&/.test(group), "the same group for FREE and PRO");
  const sidebar = read("app/research/home-sidebar.tsx");
  const m = sidebar.indexOf('{ key: "market"'), s = sidebar.indexOf('{ key: "share-board", icon: icons.share, label: t("シェアボード", "Share Board"), href: "/research/share-board" }');
  assert.ok(m > 0 && s > m && !sidebar.slice(m + 10, s).includes("{ key:"), "left menu: right under マーケット");
});
test("マーケット: only the シェアボード button is added next to its heading", () => {
  const screen = read("app/research/market/screen.tsx");
  assert.match(screen, /<Link className=\{styles\.shareBoard\} href="\/research\/share-board">/);
  assert.match(screen, /ja \? "シェアボード" : "Share Board"/);
  assert.match(screen, /headingAction=\{share\} freshness>/);
  assert.match(screen, /<MarketBoard initialSnapshot=\{initialSnapshot\} \/>\n    <MacroCards ja=\{ja\} initial=\{initialMacro\} \/>/, "the page's content is unchanged");
});

// ---- the card's frame (2-1201) ----
test("fixed card shape, scaled down a little on a 360 phone and never up on a phone", () => {
  assert.equal(CARD_WIDTH, 368); assert.equal(CARD_HEIGHT, 556);
  assert.equal(shareScale(390, 844), 1);
  assert.equal(shareScale(430, 932), 1, "a taller phone keeps the card's size");
  assert.ok(near(shareScale(360, 780), 344 / 368));
  assert.ok(shareScale(1280, 800) > 1 && shareScale(1280, 800) <= 460 / 368);
  assert.match(read("app/research/share-board/page.tsx"), /460\/\$\{CARD_WIDTH\}/, "the boot script uses the same rule");
});
test("the time line: state then Japan time, in the pack's forms", () => {
  const at = Date.parse("2026-11-30T21:00:00Z"); // 12/1 06:00 JST, 16:00 ET
  assert.equal(stampLine(at, true, "closed"), "11/30(月) 引け・12/1 06:00 JST");
  assert.equal(stampLine(at, false, "closed"), "Nov 30 close · Dec 1 06:00 JST");
  assert.equal(stampLine(Date.parse("2026-12-01T14:41:00Z"), true, "regular"), "取引中・12/1 23:41 JST");
  assert.equal(stampLine(at, true, "pre"), "プレ・12/1 06:00 JST");
  assert.equal(stampLine(at, true, "post"), "時間外・12/1 06:00 JST");
});
test("QR code to techphase.app, drawn in the browser with the library the site already uses", () => {
  assert.equal(SHARE_QR_URL, "https://techphase.app");
  const qr = read("app/research/share-board/share-qr.tsx");
  assert.match(qr, /from "qrcode-generator"/);
  assert.match(read("package.json"), /"qrcode-generator": "2\.0\.4"/);
  assert.match(read("app/research/share-board/share-board.module.css"), /\.qr \{[^}]*width:56px; height:56px;[^}]*background:#fff/);
  assert.ok(56 / CARD_WIDTH * 1080 >= 160, "at least 160px in the saved image");
});
test("画像で保存: a 1080px PNG of the card only, shared when the browser can share files, downloaded otherwise", () => {
  const paint = read("app/research/share-board/paint-card.ts");
  assert.match(paint, /IMAGE_WIDTH/);
  assert.match(paint, /canShare\?\.\(\{ files: \[file\] \}\)/);
  assert.match(paint, /link\.download = name/);
  assert.doesNotMatch(paint, /foreignObject"?\)|fetch\(/, "no outside renderer, no upload");
  const screen = read("app/research/share-board/screen.tsx");
  assert.match(screen, /paintCard\(card\.current\)/);
  assert.match(screen, /<section ref=\{cardRef\} className=\{styles\.card\} data-card=\{tab\}>/, "the card element itself, not the tab row");
});

// ---- the minute job ----
test("5-minute series refreshed every 5 minutes while the market trades; nothing re-read while it is closed", () => {
  const open = Date.parse("2026-12-01T16:00:00Z"); // Tue 11:00 ET, regular session
  const fresh = Object.fromEntries(BOARD_SYMBOLS.map(id => [`chart:${id}`, open - 60_000]));
  assert.deepEqual(shareBoardDue(fresh, [], open), [], "copies a minute old are current");
  const old = Object.fromEntries(BOARD_SYMBOLS.map(id => [`chart:${id}`, open - SHARE_CHART_AGE_MS]));
  assert.equal(shareBoardDue(old, [], open).length, SHARE_PER_RUN, "never more than SHARE_PER_RUN credits a minute");
  const saturday = Date.parse("2026-12-05T17:00:00Z");
  const afterClose = Date.parse("2026-12-04T22:10:00Z"); // Friday 17:10 ET: after the stock close and the FX close
  const taken = Object.fromEntries(BOARD_SYMBOLS.map(id => [`chart:${id}`, afterClose]));
  assert.deepEqual(shareBoardDue(taken, ["QCOM"].map(String), saturday).filter(job => job.kind === "chart").map(job => job.id), saturday - afterClose >= SHARE_CHART_AGE_MS ? ["BTC/USD", "ETH/USD"] : [], "Saturday: only Bitcoin and Ethereum trade");
  assert.equal(closedSince("NVDA", saturday), Date.parse("2026-12-04T21:00:00Z"), "Friday's 16:00 ET close");
  assert.equal(closedSince("USD/JPY", saturday), Date.parse("2026-12-04T22:00:00Z"), "FX stops Friday 17:00 ET");
  assert.equal(closedSince("BTC/USD", saturday), null);
  assert.equal(lastRegularClose(Date.parse("2026-11-27T20:00:00Z")), Date.parse("2026-11-27T18:00:00Z"), "13:00 ET on the early-close day after Thanksgiving");
  // A copy taken before the close settled is read once more after it.
  const before = Object.fromEntries(BOARD_SYMBOLS.map(id => [`chart:${id}`, Date.parse("2026-12-04T20:58:00Z")]));
  assert.ok(shareBoardDue(before, [], Date.parse("2026-12-04T21:05:00Z")).some(job => job.id === "NVDA"));
});
test("credits a minute this card adds", () => {
  const credits = shareBoardCreditsPerMinute(11);
  assert.ok(near(credits.regular, 35 / 5 + 7 / 5 + 11 / 2), "35 stocks/ETFs and 7 around-the-clock series every 5 minutes, 11 quotes every 2");
  assert.ok(near(credits.weekday, 7 / 5) && near(credits.weekend, 2 / 5), "outside the session the around-the-clock series; on a weekend Bitcoin and Ethereum");
  assert.ok(credits.regular < credits.peak && credits.peak === 16, "the per-run cap leaves room for the average");
  assert.equal(closedSince("ETH/USD", Date.parse("2026-12-05T17:00:00Z")), null, "crypto never closes");
  assert.equal(closedSince("HG1", Date.parse("2026-12-05T17:00:00Z")), Date.parse("2026-12-04T22:00:00Z"), "copper stops with FX and metals on Friday 17:00 ET");
});
test("the minute job wires the card in, and the comparison yields its credits", () => {
  const warm = read("app/api/research/compare/warm/route.ts");
  assert.ok(warm.indexOf("await refreshShareBoardSnapshot()") > 0 && warm.indexOf("await refreshShareBoardSnapshot()") < warm.indexOf("await warmMinute("));
  assert.match(warm, /themes\.spent \+ share\.spent\)/);
  const server = read("lib/research/share-board-server.ts");
  assert.match(server, /loadSnapshotIntraday\(job\.id/, "the stock pages' shared 5-minute copy");
  assert.match(server, /peekLeveragedSnapshot\(\)/, "レバETF and stock quotes from the マーケット snapshot");
  assert.match(server, /peekBoardSnapshot\(\)/, "SPY, QQQ, SOXX, USD/JPY, BTC and gold from the マーケット board snapshot");
  assert.match(server, /peekThemeGroup\("tech"\)/, "テーマランキング's own day change");
  assert.match(read("lib/research/market-data.ts"), /barsEntry\(ticker, spec\.interval, spec\.size, \{ fetch: \(\) => \{ spend\(\); return true; \}, tier: "warm" \}\)/);
});
test("tile bars: the regular session of the latest trading day; 24 hours for currencies, Bitcoin and gold", () => {
  const bars = [];
  for (const day of ["2026-11-27", "2026-11-30"]) for (let m = 4 * 60; m < 20 * 60; m += 5) bars.push({ at: `${day} ${String(Math.floor(m / 60)).padStart(2, "0")}:${String(m % 60).padStart(2, "0")}:00`, open: 1, high: 1.01, low: 0.99, close: 1, volume: 1 });
  const stock = tileBars("NVDA", bars);
  assert.equal(stock[0].at, "2026-11-30 09:30:00");
  assert.equal(stock.at(-1).at, "2026-11-30 15:55:00");
  const fx = tileBars("USD/JPY", bars);
  assert.ok(fx.length > 0 && fx.every(bar => bar.at > "2026-11-29 19:55:00"), "only the last 24 hours");
  const series = tileSeries("NVDA", bars);
  assert.ok(series.points.length <= 96 && series.high === 1.01 && series.low === 0.99);
});
