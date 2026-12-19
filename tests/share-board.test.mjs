import test from "node:test";
import assert from "node:assert/strict";
import { existsSync, readFileSync } from "node:fs";
import {
  ALL_TECH, ALL_TECH_GROUPS, ALL_TECH_LABEL, HEAT_MIN_FONT, HEAT_PAD, showsChange, tickerEm, changeEm, SHARE_CARD_TITLE, ABOVE_CARD, BOARD_SETS, BOARD_SYMBOLS, BOARD_TICKERS, CARD_HEIGHT, CARD_WIDTH, HEAT_CELL_GAP, HEAT_THEMES, HEAT_TICKERS, MIN_SHARE,
  SHARE_CHART_AGE_MS, SHARE_PER_RUN, SHARE_QR_URL, SHARE_TABS, SHARE_TAB_KEY, SHARE_TAB_LABEL, closedSince, extraQuoteSymbols, frameHeights, heatChangeText,
  heatColor, heatGroupsOf, heatLayout, heatLogo, heatSummary, isShareTab, lastRegularClose, placeHeat, readRememberedTab, rememberTab, shareBoardCreditsPerMinute,
  SHARE_SHAPES, SHARE_SHAPE_KEY, SHARE_SHAPE_LABEL, SHARE_BADGE_KEY, SQUARE_CARD, SQUARE_IMAGE, IMAGE_WIDTH, readRememberedShape, rememberShape, shareImageSize, shareBadgeAllowed,
  readBadgeOn, rememberBadge, squareHeatFrames, alignedTile,
  shareBoardDue, sharePercent, BOARD_SET_LABEL, BOARD_COMPANY_NAMES_JA, COPPER, MEGA_AVERAGE, megaAverage, tileLabel, tileName, sharePrice, shareScale, squarify, stampLine, tileBars, tileSeries,
} from "../lib/research/share-board.ts";
import { THEMES } from "../lib/research/theme-definitions.ts";
import { japaneseNamesOf, searchNamesOf } from "../lib/research/stock-search.ts";
import { STOCK_LOGOS } from "../lib/research/stock-logos.ts";
import { LEVERAGED_SYMBOLS } from "../lib/research/leveraged-etfs.ts";
import { BOARD_SNAPSHOT_QUOTES } from "../lib/research/market-snapshot.ts";
import { fiveMinuteCovers, fiveMinuteFromOpen, oneMinuteChart, tileBehind } from "../lib/research/share-board.ts";
import { toFavoriteQuote } from "../lib/research/market-quote.ts";
import { watchlistSessionChart } from "../lib/research/watchlist-chart.ts";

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
test("FREE for everyone: the page and its data never check membership (the PRO badge is the screen's display only, 6-1202 §3)", () => {
  for (const file of ["app/research/share-board/page.tsx", "lib/research/share-board-server.ts", "app/api/research/market/share-board/route.ts"]) {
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
  assert.match(screen, /<div className=\{styles\.subBar\}>\{sub\}<\/div>\n    <\/div><\/div><\/div>\n    <div className=\{styles\.fit\}><div className=\{styles\.scaled\}>\n      <main className=\{styles\.stage\}>/, "the row sits between the top row and the card");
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
  assert.match(css, /\.tagline span \{ display:inline-block; white-space:nowrap; \}/, "one line, or two only between its halves (6-1202 §3)");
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
  // Each line ends at its own price (alignedTile), so its last point in % is the stock's change.
  const tiles = Object.fromEntries(BOARD_TICKERS.mega.map((t, i) => [t, { price: 100 + 2 * (i - 3), percentChange: 2 * (i - 3), previousClose: 100, points: [100, 100 + (i - 3), 100 + 2 * (i - 3)], xs: [0, 0.25, 0.5], high: null, low: null }]));
  const avg = megaAverage(tiles);
  assert.equal(avg.percentChange, 0, "(−6 −4 −2 0 2 4 6) / 7");
  assert.equal(avg.members, 7);
  assert.ok(near(avg.points[0], 0) && near(avg.points.at(-1), avg.percentChange), "the line ends at the average shown");
  assert.ok(near(avg.xs.at(-1), 0.5), "at the same moment as its stocks' lines");
  assert.equal(avg.previousClose, 0);
  assert.equal(avg.price, null);
  const missing = megaAverage({ AAPL: tiles.AAPL });
  assert.equal(missing.members, 1, "a stock without data is left out");
  const lineless = megaAverage({ ...tiles, TSLA: { ...tiles.TSLA, points: [], xs: [] } });
  assert.equal(lineless.members, 7);
  assert.equal(lineless.points.length, 0, "no line when a counted stock has none (the number and the line from the same stocks)");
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
test("logos from public/logos; LITE (no readable logo) shows its first two letters in the white disc; TSM has its logo (owner, Dec 6)", () => {
  assert.deepEqual(heatLogo("TSM"), { src: "/logos/TSM.png" });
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
  assert.match(screen, /<MarketBoard initialSnapshot=\{initialSnapshot\} initialNow=\{initialNow\} initialChoice=\{initialChoice\} initialChart=\{initialChart\} \/>\n    <MacroCards ja=\{ja\} initial=\{initialMacro\} \/>/, "the page's content is unchanged");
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
  assert.equal(stampLine(at, true, "post"), "アフター・12/1 06:00 JST"); // owner, market-board-1207 §3
});
test("QR code to techphase.app, drawn in the browser with the library the site already uses", () => {
  assert.equal(SHARE_QR_URL, "https://techphase.app");
  const qr = read("app/research/share-board/share-qr.tsx");
  assert.match(qr, /from "qrcode-generator"/);
  assert.match(read("package.json"), /"qrcode-generator": "2\.0\.4"/);
  assert.match(read("app/research/share-board/share-board.module.css"), /\.qr \{[^}]*width:58px; height:58px;[^}]*background:#fff/);
  assert.ok(56 / CARD_WIDTH * 1080 >= 160, "at least 160px in the saved image");
});
test("画像で保存: a 1080px PNG of the card only, shared when the browser can share files, downloaded otherwise", () => {
  const paint = read("app/research/share-board/paint-card.ts");
  assert.match(paint, /IMAGE_WIDTH/);
  assert.match(paint, /canShare\?\.\(\{ files: \[file\] \}\)/);
  assert.match(paint, /link\.download = name/);
  assert.doesNotMatch(paint, /foreignObject"?\)|fetch\(/, "no outside renderer, no upload");
  const screen = read("app/research/share-board/screen.tsx");
  assert.match(screen, /const target = next === "square" \? squareCard\.current : card\.current;/);
  assert.match(screen, /paintCard\(target, shareImageSize\(next\)\.width\)/);
  assert.match(screen, /<section ref=\{cardRef\} className=\{shape === "square" \? `\$\{styles\.card\} \$\{styles\.cardSquare\}` : styles\.card\} data-card=\{tab\} data-shape=\{shape\}>/, "the card element itself, not the tab row");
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
  const now = Date.parse("2026-11-30T21:30:00Z"); // 16:30 New York, after Monday's close
  const stock = tileBars("NVDA", bars, now);
  assert.equal(stock[0].at, "2026-11-30 09:30:00");
  assert.equal(stock.at(-1).at, "2026-11-30 15:55:00");
  const fx = tileBars("USD/JPY", bars, now);
  assert.ok(fx.length > 0 && fx.every(bar => bar.at > "2026-11-29 16:25:00" && bar.at <= "2026-11-30 16:25:00"), "only the last 24 hours");
  const series = tileSeries("NVDA", bars, now);
  assert.ok(series.points.length === 78 && series.high === 1.01 && series.low === 0.99);
});

// ---- share-board-6-1202 ----
const css6 = () => read("app/research/share-board/share-board.module.css");
const screen6 = () => read("app/research/share-board/screen.tsx");
test("6-1202 §1: on a phone the top row starts 16px under the safe area and stays there with the cards' tabs, on the page's colour", () => {
  const css = css6();
  const phone = css.slice(css.indexOf("@media (max-width:699.98px)"), css.indexOf("}\n}", css.indexOf("@media (max-width:699.98px)")) + 3);
  assert.match(phone, /\.page \{ box-sizing:border-box; padding-top:env\(safe-area-inset-top,0px\); \}/);
  assert.match(phone, /\.bar \{ position:sticky; top:env\(safe-area-inset-top,0px\); z-index:20; padding-top:16px; background:#04080d; box-shadow:0 calc\(-1 \* env\(safe-area-inset-top,0px\)\) 0 #04080d; \}/);
  assert.match(css, /:global\(html\):has\(\.page\), :global\(body\):has\(\.page\) \{ overscroll-behavior:none; \}/, "no bounce when it fits");
  // A computer is unchanged: 4px above the top row, the same 84px of rows over the card, the 700px line page.tsx scales by.
  assert.match(css, /\n\.bar \{ padding-top:4px; \}/);
  assert.match(css, /\.barFit \{ width:calc\(368px \* var\(--sb-scale,1\)\); height:calc\(84px \* var\(--sb-scale,1\)\);/);
  assert.equal(84, ABOVE_CARD - 8, "the top row and the cards' tabs");
  assert.match(read("app/research/share-board/page.tsx"), /w>=700\?/);
  // The top row and the cards' tabs are one sticky block outside the card's own scaled box.
  assert.match(screen6(), /<div className=\{styles\.bar\}><div className=\{styles\.barFit\}><div className=\{styles\.scaled\}>\n      <div className=\{styles\.top\}>/);
  assert.match(read("app/research/share-board/layout.tsx"), /viewportFit: "cover"/, "the browser reports the real top inset");
});
test("6-1202 §2: 画像で保存 opens the sheet: 縦長 (LINE・ストーリー向け) / 正方形 (X・インスタ向け), the last shape remembered", () => {
  assert.deepEqual(SHARE_SHAPES, ["tall", "square"]);
  assert.deepEqual([SHARE_SHAPE_LABEL.tall.ja, SHARE_SHAPE_LABEL.tall.noteJa, SHARE_SHAPE_LABEL.square.ja, SHARE_SHAPE_LABEL.square.noteJa], ["縦長", "LINE・ストーリー向け", "正方形", "X・インスタ向け"]);
  const store = new Map(), storage = { getItem: k => store.get(k) ?? null, setItem: (k, v) => store.set(k, v) };
  assert.equal(readRememberedShape(storage), "tall", "縦長 first");
  rememberShape(storage, "square");
  assert.equal(store.get(SHARE_SHAPE_KEY), "square");
  assert.equal(readRememberedShape(storage), "square");
  store.set(SHARE_SHAPE_KEY, "wide");
  assert.equal(readRememberedShape(storage), "tall");
  const broken = { getItem: () => { throw new Error("blocked"); }, setItem: () => { throw new Error("blocked"); } };
  assert.equal(readRememberedShape(broken), "tall");
  assert.doesNotThrow(() => rememberShape(broken, "square"));
  const screen = screen6();
  assert.match(screen, /className=\{styles\.save\} onClick=\{\(\) => setSheet\(true\)\}/, "the button opens the sheet");
  assert.match(screen, /setShapePick\(next\); rememberShape\(storage\(\), next\); setSheet\(false\);/, "a tap remembers the shape and saves at once");
  assert.match(screen, /aria-pressed=\{item === shape\}/, "the last shape is marked");
  assert.match(screen, /<div className=\{styles\.scrim\} onClick=\{onClose\}/, "a tap outside closes it");
  assert.match(screen, /if \(e\.clientY - start > 60\) onClose\(\)/, "a swipe down closes it");
  assert.match(screen, /event\.key === "Escape"/);
  assert.match(screen, /<main className=\{styles\.stage\}>\{cardOf\("tall", card\)\}<\/main>/, "the card on the screen stays tall");
});
test("6-1202 §2: the square image is 1080 × 1080 from a 460 × 460 off-screen card of the same parts; the tall one stays 1080 wide", () => {
  assert.equal(SQUARE_CARD, 460); assert.equal(SQUARE_IMAGE, 1080);
  assert.deepEqual(shareImageSize("square"), { width: 1080, height: 1080 });
  assert.deepEqual(shareImageSize("tall"), { width: IMAGE_WIDTH, height: Math.round(CARD_HEIGHT * 1080 / CARD_WIDTH) });
  assert.equal(Math.round(SQUARE_CARD * (SQUARE_IMAGE / SQUARE_CARD)), 1080, "paintCard's height for a square card");
  const css = css6(), screen = screen6();
  assert.match(css, /\.cardSquare \{ width:460px; height:460px; \}/);
  assert.match(css, /\.offscreen \{ position:fixed; left:-10000px;/);
  assert.match(screen, /\{tab && \(sheet \|\| saving\) && <div className=\{styles\.offscreen\} aria-hidden="true">\{cardOf\("square", squareCard\)\}<\/div>\}/);
  assert.doesNotMatch(read("app/research/share-board/paint-card.ts"), /drawImage\(canvas|getImageData/, "never the tall image stretched or cut");
  // The QR code, the logo and the text keep the tall card's sizes: the square rules do not touch them.
  const square = css.slice(css.indexOf(".cardSquare {"));
  assert.doesNotMatch(square, /\.cardSquare \.(qr|brand|eyebrow|foot|chip|disc)\b/);
});
test("6-1202 §2: square heatmap: 半導体 on the left half, the other groups stacked on the right; one group fills it; no gap but the frame gap", () => {
  const box = { w: 434, h: 275 };
  const frames = squareHeatFrames(ALL_TECH_GROUPS, box, 6);
  assert.deepEqual(frames.map(f => f.group.ja), ["半導体", "ビッグテック・ソフト", "AIインフラ・光通信・メモリ"]);
  const [left, top, bottom] = frames;
  assert.deepEqual([left.x, left.y, left.h], [0, 0, 275]);
  assert.ok(Math.abs(left.w - top.w) <= 1, "about half each");
  assert.equal(left.w + 6 + top.w, box.w);
  assert.equal(top.x, left.w + 6); assert.equal(bottom.x, top.x);
  assert.equal(top.y + top.h + 6, bottom.y); assert.equal(bottom.y + bottom.h, box.h, "the right column fills the height");
  assert.ok(bottom.h > top.h, "6 stocks under 4");
  assert.deepEqual(squareHeatFrames(heatGroupsOf("memory"), box, 6).map(f => [f.x, f.y, f.w, f.h]), [[0, 0, 434, 275]]);
  // Inside each frame the squares are the same squarified layout with no gap (placeHeat).
  for (const f of frames) assertTiles(placeHeat(f.group.tickers, {}, { x: 3, y: 16, w: f.w - 6, h: f.h - 19 }), { x: 3, y: 16, w: f.w - 6, h: f.h - 19 });
  const screen = screen6();
  assert.match(screen, /if \(size && square\) frames = squareHeatFrames\(groups, size, FRAME_GAP\);/);
  assert.match(screen, /end=\{square \? counts : undefined\}/, "the counts and time at the right of the title row");
});
test("6-1202 §2: square board 2 × 4 (3 × 4 with twelve), info left and chart right; レバETF the same eight rows, lower", () => {
  const css = css6();
  assert.match(css, /\.cardSquare \.gridMega \.tile \{ display:grid; grid-template-columns:max-content max-content minmax\(0,1fr\) 52\.8%; grid-template-rows:auto auto 1fr;/);
  assert.match(css, /\.cardSquare \.gridMega \.tileChart \{ grid-column:4; grid-row:1 \/ 4;/, "the chart with its high and low on the right");
  assert.match(css, /\.cardSquare \.gridMega \.tilePrice \{ grid-column:1 \/ 4; grid-row:3;/);
  assert.match(css, /\.gridMega \{ grid-template-columns:repeat\(2,minmax\(0,1fr\)\); \}/, "メガテック 2 columns, the others 3, both 4 rows");
  assert.match(css, /\.grid \{[^}]*grid-template-rows:repeat\(4,minmax\(0,1fr\)\)/);
  assert.equal(BOARD_TICKERS.mega.length + 1, 8); assert.equal(BOARD_TICKERS.semis.length, 12);
  assert.match(screen6(), /\{mega && <Tile id=\{MEGA_AVERAGE\}/, "メガテック平均 as in the tall card");
  assert.equal(LEVERAGED_TOP_CHECK(), 8);
  assert.match(css, /\.levRow \{ flex:1;/, "the rows share the height");
});
const LEVERAGED_TOP_CHECK = () => Number(/LEVERAGED_TOP = (\d+)/.exec(read("lib/research/share-board.ts"))[1]);
test("6-1202 §3: the PRO badge for PRO members and the owner's accounts only; FREE gets nothing", () => {
  assert.equal(shareBadgeAllowed("pro", false), true);
  assert.equal(shareBadgeAllowed("free", false), false);
  assert.equal(shareBadgeAllowed(null, false), false, "signed out");
  assert.equal(shareBadgeAllowed("free", true), true, "the owner's accounts count as PRO (AGENTS.md operator access)");
  assert.equal(shareBadgeAllowed(null, true), true, "the owner account before its plan is known");
  assert.equal(shareBadgeAllowed("free", false, true), true, "the owner role");
  const screen = screen6();
  assert.match(screen, /const plan = useMemberDisplay\(\), ownerAccount = useOwnerAccount\(\), ownerRole = useResearchOwner\(\);\n  const pro = shareBadgeAllowed\(plan, ownerAccount, ownerRole\);/);
  assert.match(screen, /const badge = pro && badgeOn;/);
  assert.match(screen, /<b>techphase\.app<\/b>\{badge && <ProBadge \/>\}<span className=\{styles\.tagline\}>/, "right after techphase.app, on the screen and in both images");
  assert.doesNotMatch(screen, /"FREE"/);
  const badge = screen.slice(screen.indexOf("function ProBadge("), screen.indexOf("function ProBadge(") + 400);
  assert.match(badge, /<span>PRO<\/span>/); assert.doesNotMatch(badge, /MEMBER/);
});
test("6-1202 §3: the badge's look and centring", () => {
  const css = css6();
  assert.match(css, /\.proBadge \{[^}]*align-items:center; justify-content:center;[^}]*height:18px;[^}]*border:1px solid rgba\(201,165,90,\.55\); border-radius:999px; color:#e6c47a; font-size:9\.5px; font-weight:800; letter-spacing:\.12em;/);
  assert.doesNotMatch(css.slice(css.indexOf(".proBadge {"), css.indexOf("}", css.indexOf(".proBadge {"))), /background/, "no background");
  assert.match(css, /\.proBadge span \{[^}]*margin-right:-\.12em;/, "the last letter's spacing taken back");
  assert.match(css, /\.foot \{[^}]*align-items:center;[^}]*line-height:18px; \}/);
  assert.match(css, /\.foot b \{[^}]*line-height:18px; \}/);
  assert.match(css, /\.tagline \{[^}]*font-size:9\.5px;/, "the badge's size is the catchphrase's");
});
test("6-1202 §3: PRO's sheet has 「［PRO］を付ける」, on at first, remembered, gold when on; FREE's sheet has no switch", () => {
  const store = new Map(), storage = { getItem: k => store.get(k) ?? null, setItem: (k, v) => store.set(k, v) };
  assert.equal(readBadgeOn(storage), true, "on at first");
  rememberBadge(storage, false);
  assert.equal(store.get(SHARE_BADGE_KEY), "off"); assert.equal(readBadgeOn(storage), false);
  rememberBadge(storage, true); assert.equal(readBadgeOn(storage), true);
  assert.equal(readBadgeOn({ getItem: () => { throw new Error("blocked"); } }), true);
  const screen = screen6(), css = css6();
  assert.match(screen, /\{pro && <button type="button" role="switch" aria-checked=\{badgeOn\}/, "PRO (and the owner) only");
  assert.match(screen, /<ProBadge \/>\{ja \? "を付ける" : "Add to the image"\}/);
  assert.match(screen, /const toggleBadge = \(on: boolean\) => \{ setBadgePick\(on\); rememberBadge\(storage\(\), on\); \};/);
  assert.match(css, /\.badgeSwitch\[aria-checked=true\] \.toggle \{ background:#c9a55a; \}/);
});

// Owner, Dec 15 (share-chart-open-1215): right after the open every card has a line once the first 5-minute bar exists.
test("the session's first bar draws its open (at 9:30) to the price shown (at now); no bar, no line; two bars, as before", () => {
  const day = "2026-12-15", bar = (hm, open, high, low, close) => ({ at: `${day} ${hm}:00`, open, high, low, close, volume: 1 });
  const quote = { price: 101.5, percentChange: 1.5, previousClose: 100, asOf: `${day}T14:36:00.000Z` };
  const now = Date.parse(`${day}T14:36:39Z`); // 9:36:39 New York
  const one = alignedTile("NVDA", quote, [bar("09:30", 100.2, 101.8, 99.9, 101.1)], now);
  assert.deepEqual(one.points, [100.2, 101.5], "two points only: the bar's open and the price");
  assert.equal(one.xs[0], 0, "the open at the window's start (9:30)");
  assert.equal(one.xs[1], 1, "the price at now, the right edge (owner, Dec 16: a line stopping part-way looked cut off)");
  assert.equal(one.high, 101.8);
  assert.equal(one.low, 99.9);
  const above = alignedTile("NVDA", { ...quote, price: 102.4 }, [bar("09:30", 100.2, 101.8, 99.9, 101.1)], now);
  assert.equal(above.high, 102.4, "the high includes the price shown");
  assert.equal(alignedTile("NVDA", quote, [], now).points.length, 0, "no bar: no line (チャート更新中)");
  const two = alignedTile("NVDA", quote, [bar("09:30", 100.2, 101.8, 99.9, 101.1), bar("09:35", 101.1, 101.6, 100.8, 101.3)], Date.parse(`${day}T14:41:00Z`));
  assert.deepEqual(two.points, [101.1, 101.3, 101.5], "two bars: every close, then the price, as before");
  const tiles = Object.fromEntries(BOARD_TICKERS.mega.map(t => [t, alignedTile(t, quote, [bar("09:30", 100.2, 101.8, 99.9, 101.1)], now)]));
  assert.ok(megaAverage(tiles).points.length >= 2, "メガテック平均 has a line too");
});

// Owner, Dec 15 (chart-1min-open-1215): from 9:30 to 10:00 New York time a U.S. stock's or ETF's line (株価ボード and the watchlist's rows) is built
// from 1-minute bars, then from 5-minute bars as before; symbols that trade around the clock keep 5-minute bars.
const C1M_DAY = "2026-12-15", c1mAt = hm => Date.parse(`${C1M_DAY}T${hm}Z`); // EST: New York = UTC − 5
const hhmm = m => `${String(Math.floor(m / 60)).padStart(2, "0")}:${String(m % 60).padStart(2, "0")}`;
const c1mBars = (from, count, step = 1, day = C1M_DAY) => Array.from({ length: count }, (_, i) => {
  const base = 100 + i * 0.1 + (i % 3 === 1 ? 0.4 : 0);
  return { at: `${day} ${hhmm(from + i * step)}:00`, open: base - 0.05, high: base + 0.3, low: base - 0.2, close: base, volume: 1 };
});
const OPEN_MIN = 9 * 60 + 30;
test("chart-1min-open-1215: 1-minute bars only for U.S. stocks and ETFs, 9:30–10:00 New York time of a regular session", () => {
  for (const id of ["NVDA", "SPY", "IWM", "ANT"]) {
    assert.equal(oneMinuteChart(id, c1mAt("14:30:00")), true, `${id} at 9:30`);
    assert.equal(oneMinuteChart(id, c1mAt("14:35:00")), true, `${id} at 9:35`);
    assert.equal(oneMinuteChart(id, c1mAt("14:59:59")), true, `${id} at 9:59:59`);
    assert.equal(oneMinuteChart(id, c1mAt("14:29:59")), false, `${id} before the open`);
    assert.equal(oneMinuteChart(id, c1mAt("15:00:00")), false, `${id} at 10:00: 5-minute bars again`);
    assert.equal(oneMinuteChart(id, c1mAt("15:05:00")), false, `${id} at 10:05`);
  }
  for (const id of BOARD_SYMBOLS.filter(id => id.includes("/") || id === COPPER)) {
    for (const hm of ["14:30:00", "14:35:00", "14:55:00", "15:05:00"]) assert.equal(oneMinuteChart(id, c1mAt(hm)), false, `${id}: 24-hour symbols keep 5-minute bars`);
  }
  assert.equal(BOARD_SYMBOLS.filter(id => !(id.includes("/") || id === COPPER)).filter(id => oneMinuteChart(id, c1mAt("14:35:00"))).length, 35, "the 35 stocks and ETFs");
  assert.equal(oneMinuteChart("NVDA", Date.parse("2026-12-19T14:35:00Z")), false, "not on a Saturday");
});
test("chart-1min-open-1215: 9:35 (five 1-minute bars) draws a line from 9:30 to now", () => {
  const bars = c1mBars(OPEN_MIN, 5), now = c1mAt("14:35:20");
  const quote = { price: 101.23, percentChange: 1.2, previousClose: 100, asOf: `${C1M_DAY}T14:35:15.000Z` };
  const tile = alignedTile("NVDA", quote, bars, now);
  assert.deepEqual(tile.points, [...bars.map(bar => bar.close), 101.23], "every 1-minute close, then the price shown");
  assert.equal(tile.xs[0], 0, "starts at 9:30");
  assert.equal(tile.xs.at(-1), 1, "ends at now, the right edge");
  const span = now - c1mAt("14:30:00");
  bars.forEach((bar, i) => assert.ok(near(tile.xs[i], i * 60_000 / span), `bar ${bar.at} at its own minute`));
  assert.equal(tile.high, Math.max(...bars.map(bar => bar.high), 101.23));
  assert.equal(tile.low, Math.min(...bars.map(bar => bar.low), 101.23));
});
test("chart-1min-open-1215: 9:55 and 9:59 — every 1-minute bar from 9:30 to now (thirty by 9:59)", () => {
  for (const [count, hm] of [[26, "14:55:30"], [30, "14:59:40"]]) {
    const bars = c1mBars(OPEN_MIN, count), now = c1mAt(hm);
    const quote = { price: 104.5, percentChange: 4.5, previousClose: 100, asOf: new Date(now - 5_000).toISOString() };
    const tile = alignedTile("AMD", quote, bars, now);
    assert.equal(tileBars("AMD", bars, now).length, count);
    assert.equal(tile.points.length, count + 1, `${count} closes, then the price`);
    assert.equal(tile.xs[0], 0); assert.equal(tile.xs.at(-1), 1);
    assert.ok(tile.xs.every((x, i) => !i || x > tile.xs[i - 1]), "in time order, 9:30 to now");
    assert.equal(tile.points.at(-1), 104.5);
    assert.ok(tile.high >= Math.max(...tile.points) && tile.low <= Math.min(...tile.points));
  }
});
test("chart-1min-open-1215: 10:05 draws the 5-minute line; the switch waits until the 5-minute copy has the bars from 9:30", () => {
  const five = c1mBars(OPEN_MIN, 8, 5), one = c1mBars(OPEN_MIN, 30), now = c1mAt("15:05:30");
  assert.equal(oneMinuteChart("NVDA", now), false);
  const quote = { price: 101.9, percentChange: 1.9, previousClose: 100, asOf: `${C1M_DAY}T15:05:20.000Z` };
  const tile = alignedTile("NVDA", quote, five, now);
  assert.deepEqual(tile.points, [...five.map(bar => bar.close), 101.9], "every 5-minute close (9:30 … 10:05), then the price");
  assert.equal(tile.xs[0], 0); assert.equal(tile.xs.at(-1), 1);
  assert.equal(fiveMinuteCovers(five, one), true, "9:30 … 10:05 covers the 1-minute copy's 9:30 … 9:59");
  assert.equal(fiveMinuteCovers(c1mBars(OPEN_MIN, 5, 5), one), false, "a 5-minute copy that stops at 9:50: the 1-minute copy stays");
  assert.equal(fiveMinuteCovers(c1mBars(OPEN_MIN + 5, 7, 5), one), false, "one without its 9:30 bar: the 1-minute copy stays");
  assert.equal(fiveMinuteCovers([], one), false, "no 5-minute bars: the 1-minute copy stays");
  assert.equal(fiveMinuteCovers(five, []), true, "no 1-minute copy: the 5-minute copy as before");
  assert.equal(fiveMinuteCovers(c1mBars(OPEN_MIN + 10, 5, 5), c1mBars(OPEN_MIN + 12, 18)), true, "a stock that opened at 9:42: from its first bar");
  assert.equal(fiveMinuteCovers(five, c1mBars(OPEN_MIN, 30, 1, "2026-12-14")), false, "the 1-minute copy's own session counts");
  assert.equal(fiveMinuteFromOpen(five, now), true);
  assert.equal(fiveMinuteFromOpen(c1mBars(OPEN_MIN, 5, 5), now), false, "9:30 … 9:50 only");
  assert.equal(fiveMinuteFromOpen(c1mBars(OPEN_MIN, 8, 5, "2026-12-14"), now), false, "yesterday's session");
});
test("chart-1min-open-1215: no line only without a 1-minute bar; one bar draws its open to the price", () => {
  const quote = { price: 100.6, percentChange: 0.6, previousClose: 100, asOf: `${C1M_DAY}T14:30:40.000Z` };
  const now = c1mAt("14:30:45");
  assert.equal(alignedTile("NVDA", quote, [], now).points.length, 0, "no bar: チャート更新中");
  const yesterday = c1mBars(15 * 60, 60, 1, "2026-12-14");
  assert.equal(alignedTile("NVDA", quote, yesterday, now).points.length, 0, "a copy with yesterday's 1-minute bars only: no line");
  assert.equal(tileBehind("NVDA", yesterday, now), true, "and it is read again after a minute (SHARE_RETRY_MS)");
  const first = c1mBars(OPEN_MIN, 1);
  const one = alignedTile("NVDA", quote, [...yesterday, ...first], now);
  assert.deepEqual(one.points, [first[0].open, 100.6], "one bar: its open at 9:30, then the price");
  assert.equal(one.xs[0], 0);
  assert.equal(one.xs[1], 1, "the price at now, the right edge (owner, Dec 16)");
  assert.equal(alignedTile("NVDA", quote, c1mBars(OPEN_MIN, 2), c1mAt("14:31:30")).points.length, 3, "two bars: both closes, then the price");
});
test("chart-1min-open-1215: the watchlist row draws the same 1-minute bars from 9:30 to now", () => {
  const bars = c1mBars(OPEN_MIN, 5), now = c1mAt("14:35:20");
  const q = { ticker: "NVDA", name: "NVIDIA", exchange: "NASDAQ", currency: "USD", price: 101.23, change: 1.23, percentChange: 1.23, previousClose: 100, open: 100, high: null, low: null, volume: null,
    week52Low: null, week52High: null, asOf: `${C1M_DAY}T14:35:15.000Z`, marketOpen: true, extended: null };
  const chart = watchlistSessionChart(toFavoriteQuote(q, bars, now), true);
  assert.deepEqual(chart.values, [...bars.map(bar => bar.close), 101.23]);
  assert.equal(chart.start, `${C1M_DAY}T14:30:00.000Z`);
});
test("chart-1min-open-1215: wiring — the 1-minute copy (1min, 60 bars, no prepost, its own key) for the board and the watchlist; stock pages unchanged", () => {
  const data = read("lib/research/market-data.ts");
  assert.match(data, /const ONE_MINUTE_SIZE = 60;/);
  assert.match(data, /export function loadSnapshotIntraday1m\(ticker: string, spend: \(\) => void\): Promise<Result<Bar\[\]>> \{\n  return barsEntry\(ticker, "1min", ONE_MINUTE_SIZE, \{ fetch: \(\) => \{ spend\(\); return true; \}, tier: "warm" \}\);/);
  assert.match(data, /return \(interval === "5min" \|\| interval === "15min" \|\| interval === "30min"\) && !symbol\.includes\("\/"\) && symbol !== "HG1" \? \{ prepost: "true" \} : \{\};/, "1min is asked without prepost");
  assert.match(data, /`\$\{ticker\}\|\$\{interval\}\|\$\{size\}/, "the copy's key carries the interval and size: TICKER|1min|60, not TICKER|5min|474");
  assert.match(data, /oneMinuteChart\(ticker, now\) \? barsEntry\(ticker, "1min", ONE_MINUTE_SIZE, \{ slotMs: 5 \* 60_000, fetch: \(\) => allowance-- > 0, settled: true \}\)/, "the watchlist: same slot and allowance");
  assert.match(data, /\.then\(five => afterOneMinute\(ticker, five, now\)\)/);
  assert.match(data, /const one = await bars\(ticker, "1min", ONE_MINUTE_SIZE, \{ slotMs: 5 \* 60_000, fetch: false \}\)/, "after 10:00 the 1-minute copy is read from the copies only");
  assert.match(data, /export async function loadBarSet\(ticker: string, range: ChartRange\): Promise<\{ bars: Bar\[\]; before: Bar\[\] \}> \{ return splitBars\(await readAll\(ticker, range\), range\); \}/, "stock pages: 5-minute chart unchanged");
  const server = read("lib/research/share-board-server.ts");
  assert.match(server, /const oneMinute = oneMinuteChart\(job\.id, now\)/);
  assert.match(server, /oneMinute \? loadSnapshotIntraday1m\(job\.id, /);
  assert.match(server, /keepOneMinute = !oneMinute && stored\?\.interval === "1min" && !fiveMinuteCovers\(bars, stored\.bars\)/);
  assert.equal(SHARE_PER_RUN, 16);
  assert.equal(SHARE_CHART_AGE_MS, 5 * 60_000);
});

test("share-square-final-1217 §A-1: the square's twelve-stock board is 4 × 3 with the tall card's tile; the old square tile rules are gone", () => {
  const css = css6();
  assert.match(css, /\.cardSquare \.grid:not\(\.gridMega\) \{ grid-template-columns:repeat\(4,minmax\(0,1fr\)\); grid-template-rows:repeat\(3,minmax\(0,1fr\)\); \}/);
  assert.doesNotMatch(css, /\.cardSquare \.(tile|tileTop|tileName|tileChange|tileChart|tilePrice|tileAverage|tileNote|hilo)\b/, "every square tile rule is .gridMega's");
  assert.doesNotMatch(css, /\.cardSquare \.grid:not\(\.gridMega\) \./, "the twelve-stock tiles keep the tall card's own rules");
  assert.match(css, /\.grid \{[^}]*grid-template-columns:repeat\(3,minmax\(0,1fr\)\); grid-template-rows:repeat\(4,minmax\(0,1fr\)\)/, "the tall card stays 3 × 4");
});
test("share-square-final-1217 §A-2: メガテック's square tile — ticker and a round change badge, the name under them, the price at the bottom left, the chart on the right 52.8%", () => {
  const css = css6();
  const block = css.slice(css.indexOf("/* 株価ボード（12銘柄）"), css.indexOf("/* レバETF:"));
  for (const rule of [
    ".cardSquare .gridMega .tile { display:grid; grid-template-columns:max-content max-content minmax(0,1fr) 52.8%; grid-template-rows:auto auto 1fr; column-gap:0; padding:7px 8px 8px 8.5px; }",
    ".cardSquare .gridMega .tileTop { display:contents; }",
    ".cardSquare .gridMega .tileName b { grid-column:1; grid-row:1; align-self:center; font-size:12px; line-height:1.15; }",
    ".cardSquare .gridMega .tileName b.long { font-size:12px; }",
    ".cardSquare .gridMega .tileName small { grid-column:1 / 4; grid-row:2; margin-top:1px; font-size:6.4px; line-height:1.2; overflow:hidden; }",
    ".cardSquare .gridMega .tileChange { grid-column:2; grid-row:1; align-self:center; margin:0 0 0 6px; padding:0 5.5px; height:15.3px; line-height:15.3px; border-radius:999px; font-size:9px; }",
    ".cardSquare .gridMega .tileChange.up { background:rgba(47,211,155,.15); }",
    ".cardSquare .gridMega .tileChange.down { background:rgba(255,95,111,.15); }",
    ".cardSquare .gridMega .tileChange.flat { background:rgba(195,204,212,.12); }",
    ".cardSquare .gridMega .tilePrice { grid-column:1 / 4; grid-row:3; align-self:end; margin:0; text-align:left; font-size:15.3px; }",
    ".cardSquare .gridMega .tileChart { grid-column:4; grid-row:1 / 4; margin:2px 0 0; }",
    ".cardSquare .gridMega .hilo { font-size:6.4px; }",
    ".cardSquare .gridMega .tileAverage .tileName b { grid-column:1 / 4; grid-row:1; font-size:10.6px; white-space:nowrap; }",
    ".cardSquare .gridMega .tileAverage .tileName small { display:none; }",
    ".cardSquare .gridMega .tileAverage .tileNote { grid-column:1 / 4; grid-row:2; margin:1px 0 0; text-align:left; font-size:6.4px; line-height:1.2; color:#8d9eab; }",
    ".cardSquare .gridMega .tileAverage .tileChange { grid-column:1; grid-row:3; align-self:end; justify-self:start; margin:0; height:17px; line-height:17px; padding:0 7px; font-size:11px; }",
  ]) assert.ok(block.includes(rule + "\n"), rule);
  assert.match(css, /\.tileChange i \{ font-style:normal; font-size:\.62em;/, "the % stays small");
});
test("share-square-final-1217 §B1: a 3px dot with an 8px glow on the line's end in the square only (never past the chart's right edge, never without a line)", () => {
  const css = css6(), screen = screen6();
  assert.match(screen, /<TileChart tile=\{tile\} percent=\{average\} ja=\{ja\} square=\{square\} \/>/);
  assert.match(screen, /\{square \? <div className=\{styles\.tileSvg\}>\{svg\}<span className=\{styles\.tileDotGlow \+ down\} style=\{end\} \/><span className=\{styles\.tileDot \+ down\} style=\{end\} \/><\/div> : svg\}/, "the tall card keeps the bare svg");
  assert.match(screen, /const end = \{ left: `min\(\$\{x\(points\.length - 1\)\}%, calc\(100% - 4px\)\)`, top: `\$\{y\(points\[points\.length - 1\]\) \/ 60 \* 100\}%`, transform: "translate\(-50%,-50%\)" \};/);
  const chart = screen.slice(screen.indexOf("function TileChart("), screen.indexOf("// ---- B ヒートマップ ----"));
  assert.ok(chart.indexOf('data-chart="none"') < chart.indexOf("tileDot"), "no dot without a line");
  assert.match(css, /\.tileSvg \{ position:relative; min-height:0; \}/);
  assert.match(css, /\.tileSvg svg \{ width:100%; height:100%; \}/);
  assert.match(css, /\.tileDot \{ width:3px; height:3px; background:#2fd39b; \}/);
  assert.match(css, /\.tileDotGlow \{ width:8px; height:8px; background:rgba\(47,211,155,\.28\); \}/);
  assert.match(css, /\.tileDot\.tileDotDown \{ background:#ff5f6f; \}/);
  assert.match(css, /\.tileDotGlow\.tileDotDown \{ background:rgba\(255,95,111,\.28\); \}/);
  assert.match(css, /\.tileDot, \.tileDotGlow \{ position:absolute; border-radius:50%;/);
  assert.doesNotMatch(css, /\.tileDot[^{]*\{[^}]*box-shadow/, "the saved image paints no shadows");
});
test("share-square-final-1217 §B3: the square's fill slants in at its left edge (the saved image keeps no mask); the line and the previous close are untouched", () => {
  const screen = screen6();
  assert.match(screen, /<path d=\{`\$\{line\}L\$\{x\(points\.length - 1\)\.toFixed\(2\)\} 60L\$\{\(x\(0\) \+ \(square \? 16 : 0\)\)\.toFixed\(2\)\} 60Z`\} fill=\{`url\(#f\$\{id\}\)`\} \/>/);
  assert.doesNotMatch(screen, /<mask/, "no mask: paint-card redraws the chart in the image's own pixels, where a 100 × 60 mask would hide the fill");
  assert.match(screen, /<path d=\{line\} className=\{up \? styles\.lineUp : styles\.lineDown\} \/>/);
});
test("share-square-final-1217 §B2: the square's height is at least 0.8% of the previous close, widened about its middle; the high / low shown stay the data's", () => {
  const screen = screen6();
  assert.match(screen, /if \(square\) \{\n    const minSpan = percent \? 0\.8 : \(prev \?\? hi\) \* 0\.008;\n    if \(hi - lo < minSpan\) \{ const mid = \(hi \+ lo\) \/ 2; hi = mid \+ minSpan \/ 2; lo = mid - minSpan \/ 2; \}\n  \}\n  const span = hi - lo \|\| Math\.abs\(hi\) \* 0\.01 \|\| 1;\n  const top = hi \+ span \* 0\.08, bottom = lo - span \* 0\.08;/);
  assert.match(screen, /<span className=\{styles\.hilo\}><span>\{tile\?\.high != null \? label\(tile\.high\) : ""\}<\/span><span>\{tile\?\.low != null \? label\(tile\.low\) : ""\}<\/span><\/span>/);
  // The same arithmetic: a 0.12% first bar fills 0.8%, a 3.2% one keeps its own range.
  const range = (points, prev, square) => {
    let hi = Math.max(...points, prev), lo = Math.min(...points, prev);
    if (square) { const minSpan = prev * 0.008; if (hi - lo < minSpan) { const mid = (hi + lo) / 2; hi = mid + minSpan / 2; lo = mid - minSpan / 2; } }
    return [hi, lo];
  };
  const [hi, lo] = range([100, 100.12], 100, true);
  assert.ok(Math.abs(hi - lo - 0.8) < 1e-9 && Math.abs((hi + lo) / 2 - 100.06) < 1e-9);
  assert.deepEqual(range([350, 361.2], 350, true), [361.2, 350]);
  assert.deepEqual(range([100, 100.12], 100, false), [100.12, 100], "the tall card is unchanged");
});
