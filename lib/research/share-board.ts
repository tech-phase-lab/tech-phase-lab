import { THEMES } from "./theme-definitions.ts";
import { STOCK_LOGOS } from "./stock-logos.ts";
import { lastCloseDay, marketPhase, regularCloseMinutes, usMarketSession, type MarketPhase } from "./us-market-session.ts";
import { easternToIso, isExtendedBar, type Bar } from "./market-quote.ts";
import { clampWicks } from "./market-board-periods.ts";
import { displayParts, zoneLabel } from "./display-time.ts";

/** シェアボード (owner pack share-board-1201): one card a screenshot, with the Tech Phase mark and techphase.app on every one. FREE, signed-out
 * visitors included, no PRO mark. Three cards: 株価ボード (12 tiles with the day's 5-minute line), ヒートマップ (squarified by market cap) and
 * レバETF (the マーケット「レバETF」 list's own rows, top 8). The data is one shared snapshot kept by the site's minute job
 * (lib/research/share-board-server.ts), so the number of visitors never changes the provider credits spent. */

export type ShareTab = "board" | "heatmap" | "leveraged";
export const SHARE_TABS: readonly ShareTab[] = ["board", "heatmap", "leveraged"];
export const isShareTab = (value: unknown): value is ShareTab => typeof value === "string" && (SHARE_TABS as readonly string[]).includes(value);
export const SHARE_TAB_LABEL: Record<ShareTab, { ja: string; en: string }> = {
  board: { ja: "株価ボード", en: "Board" }, heatmap: { ja: "ヒートマップ", en: "Heatmap" }, leveraged: { ja: "レバETF", en: "Leveraged ETFs" },
};
/** Each card's small English heading and title (share-board-3-1201 §1); the English view shows English in the title's place too. */
export const SHARE_CARD_TITLE: Record<ShareTab, { eyebrow: string; ja: string; en: string }> = {
  board: { eyebrow: "MARKET BOARD", ja: "株価ボード", en: "Market Board" },
  heatmap: { eyebrow: "HEATMAP", ja: "ヒートマップ", en: "Heatmap" },
  leveraged: { eyebrow: "LEVERAGED ETF", ja: "レバレッジETF", en: "Leveraged ETFs" },
};
/** The last card opened is remembered on the device (owner pack §1). */
export const SHARE_TAB_KEY = "tech-phase:share-board:tab:v1";
export function readRememberedTab(storage: Pick<Storage, "getItem"> | null): ShareTab {
  try { const saved = storage?.getItem(SHARE_TAB_KEY); return isShareTab(saved) ? saved : "board"; } catch { return "board"; }
}
export function rememberTab(storage: Pick<Storage, "setItem"> | null, tab: ShareTab) {
  try { storage?.setItem(SHARE_TAB_KEY, tab); } catch { /* storage can be unavailable: the card still opens */ }
}

// ---- A 株価ボード ----
export type BoardSet = "major" | "semis" | "ai";
export const BOARD_SETS: readonly BoardSet[] = ["major", "semis", "ai"];
export const BOARD_SET_LABEL: Record<BoardSet, { ja: string; en: string }> = {
  major: { ja: "主要", en: "Major" }, semis: { ja: "半導体", en: "Semis" }, ai: { ja: "AIインフラ", en: "AI Infra" },
};
/** Tech Phase's own lists (readers cannot choose). Board ids: "USD/JPY", "BTC/USD", "XAU/USD" are the マーケット page's own symbols. */
export const BOARD_TICKERS: Record<BoardSet, readonly string[]> = {
  major: ["SPY", "QQQ", "SOXX", "USD/JPY", "BTC/USD", "XAU/USD", "NVDA", "MU", "AVGO", "GOOGL", "MSFT", "NBIS"],
  semis: ["NVDA", "AVGO", "TSM", "AMD", "MU", "ASML", "ARM", "MRVL", "QCOM", "AMAT", "LRCX", "SNDK"],
  ai: ["NBIS", "CRWV", "VRT", "ANET", "CRDO", "ALAB", "COHR", "LITE", "GEV", "ORCL", "DELL", "SMCI"],
};
/** Every symbol with a tile, once each (32). */
export const BOARD_SYMBOLS: readonly string[] = [...new Set(BOARD_SETS.flatMap(set => BOARD_TICKERS[set]))];
/** The tile's big label and the small line under it. */
const NAMES: Record<string, { label?: { ja: string; en: string }; ja: string; en: string }> = {
  SPY: { ja: "S&P500", en: "S&P 500" }, QQQ: { ja: "NASDAQ100", en: "Nasdaq-100" }, SOXX: { ja: "半導体", en: "Semiconductors" },
  "USD/JPY": { label: { ja: "ドル円", en: "USD/JPY" }, ja: "USD/JPY", en: "Dollar-yen" },
  "BTC/USD": { label: { ja: "BTC", en: "BTC" }, ja: "ビットコイン", en: "Bitcoin" },
  "XAU/USD": { label: { ja: "金", en: "Gold" }, ja: "GOLD", en: "XAU/USD" },
  NVDA: { ja: "エヌビディア", en: "NVIDIA" }, MU: { ja: "マイクロン", en: "Micron" }, AVGO: { ja: "ブロードコム", en: "Broadcom" },
  GOOGL: { ja: "グーグル", en: "Alphabet" }, MSFT: { ja: "マイクロソフト", en: "Microsoft" }, NBIS: { ja: "ネビウス", en: "Nebius" },
  TSM: { ja: "TSMC", en: "TSMC" }, AMD: { ja: "AMD", en: "AMD" }, ASML: { ja: "ASML", en: "ASML" }, ARM: { ja: "アーム", en: "Arm" },
  MRVL: { ja: "マーベル", en: "Marvell" }, QCOM: { ja: "クアルコム", en: "Qualcomm" }, AMAT: { ja: "アプライド", en: "Applied Materials" },
  LRCX: { ja: "ラムリサーチ", en: "Lam Research" }, SNDK: { ja: "サンディスク", en: "SanDisk" },
  CRWV: { ja: "コアウィーブ", en: "CoreWeave" }, VRT: { ja: "バーティブ", en: "Vertiv" }, ANET: { ja: "アリスタ", en: "Arista" },
  CRDO: { ja: "クレド", en: "Credo" }, ALAB: { ja: "アステラ・ラボ", en: "Astera Labs" }, COHR: { ja: "コヒレント", en: "Coherent" },
  LITE: { ja: "ルメンタム", en: "Lumentum" }, GEV: { ja: "GEベルノバ", en: "GE Vernova" }, ORCL: { ja: "オラクル", en: "Oracle" },
  DELL: { ja: "デル", en: "Dell" }, SMCI: { ja: "スーパーマイクロ", en: "Supermicro" },
};
export const tileLabel = (id: string, ja: boolean) => NAMES[id]?.label?.[ja ? "ja" : "en"] ?? id;
export const tileName = (id: string, ja: boolean) => NAMES[id]?.[ja ? "ja" : "en"] ?? "";

/** One tile as the page draws it. `points`: the day's 5-minute closes (at most TILE_POINTS); high / low of the drawn bars. */
export type BoardTile = { price: number | null; percentChange: number | null; previousClose: number | null; points: number[]; high: number | null; low: number | null };
export const TILE_POINTS = 96;
/** The bars a tile draws: for a U.S. stock or ETF the regular session (9:30 to the close) of the latest day that has one — while the market is
 * closed or before the open, the last trading day's; for a currency pair, Bitcoin or gold (traded around the clock) the last 24 hours. */
export function tileBars(id: string, bars: readonly Bar[]): Bar[] {
  if (!bars.length) return [];
  if (id.includes("/")) {
    const last = Date.parse(easternToIso(bars[bars.length - 1].at));
    return Number.isFinite(last) ? bars.filter(bar => Date.parse(easternToIso(bar.at)) > last - 86_400_000) : [];
  }
  const regular = bars.filter(bar => bar.at.length >= 16 && !isExtendedBar(bar));
  const day = regular.at(-1)?.at.slice(0, 10);
  return day ? regular.filter(bar => bar.at.slice(0, 10) === day) : [];
}
/** A tile's line, high and low from its bars (bad prints cut back to the bar's body, as the マーケット charts do). */
export function tileSeries(id: string, bars: readonly Bar[]): { points: number[]; high: number | null; low: number | null } {
  const drawn = clampWicks(tileBars(id, bars));
  if (!drawn.length) return { points: [], high: null, low: null };
  const step = Math.max(1, Math.ceil(drawn.length / TILE_POINTS));
  const points = drawn.filter((_, i) => i % step === 0 || i === drawn.length - 1).map(bar => bar.close);
  return { points, high: Math.max(...drawn.map(bar => bar.high)), low: Math.min(...drawn.map(bar => bar.low)) };
}

// ---- B ヒートマップ ----
export type HeatGroup = { id: string; ja: string; en: string; tickers: readonly string[] };
/** ハイテク全体: three framed groups (owner pack §4). */
export const ALL_TECH_GROUPS: readonly HeatGroup[] = [
  { id: "semis", ja: "半導体", en: "Semiconductors", tickers: ["NVDA", "AVGO", "TSM", "AMD", "MU", "ASML", "ARM", "MRVL"] },
  { id: "bigtech", ja: "ビッグテック・ソフト", en: "Big Tech & Software", tickers: ["MSFT", "GOOGL", "META", "PLTR"] },
  { id: "ai", ja: "AIインフラ・光通信・メモリ", en: "AI Infra, Optical & Memory", tickers: ["ANET", "NBIS", "COHR", "SNDK", "LITE", "CRDO"] },
];
export const ALL_TECH = "all";
/** The heatmap's first tab (share-board-3-1201 §2: 「ハイテク全体」 is now 「主要」). */
export const ALL_TECH_LABEL = { ja: "主要", en: "Major" };
/** The other tabs: テーマランキング's own themes (lib/research/theme-definitions.ts, the high-tech genre this card is about), one frame each. */
export const HEAT_THEMES: readonly HeatGroup[] = THEMES.filter(theme => theme.group === "tech").map(theme => ({ id: theme.id, ja: theme.ja, en: theme.en, tickers: theme.tickers }));
export const heatGroupsOf = (tab: string): readonly HeatGroup[] => tab === ALL_TECH ? ALL_TECH_GROUPS : HEAT_THEMES.filter(theme => theme.id === tab);
export const HEAT_TICKERS: readonly string[] = [...new Set([...ALL_TECH_GROUPS, ...HEAT_THEMES].flatMap(group => group.tickers))];
export type HeatCell = { percentChange: number | null; cap: number | null };
/** 「上昇 15 下落 3 平均 +4.2%」 of the stocks on the tab (a stock without a change is not counted). */
export function heatSummary(tickers: readonly string[], cells: Record<string, HeatCell | undefined>): { up: number; down: number; average: number | null } {
  const values = [...new Set(tickers)].map(t => cells[t]?.percentChange).filter((v): v is number => typeof v === "number" && Number.isFinite(v));
  return { up: values.filter(v => v > 0).length, down: values.filter(v => v < 0).length, average: values.length ? values.reduce((a, b) => a + b, 0) / values.length : null };
}

/** Each square's weight: its market cap; a stock whose cap is not stored yet takes the median of the others on the card (never a guessed
 * figure, and never a sliver that would hide it). */
export function heatWeights(tickers: readonly string[], cells: Record<string, HeatCell | undefined>): Map<string, number> {
  const known = tickers.map(t => cells[t]?.cap).filter((v): v is number => typeof v === "number" && Number.isFinite(v) && v > 0).sort((a, b) => a - b);
  const median = known.length ? known[Math.floor(known.length / 2)] : 1;
  return new Map(tickers.map(t => { const cap = cells[t]?.cap; return [t, typeof cap === "number" && Number.isFinite(cap) && cap > 0 ? cap : median]; }));
}

export type Rect = { x: number; y: number; w: number; h: number };
/** A squarified treemap (Bruls, Huizing, van Wijk): every rectangle's area is proportional to its weight and together they cover `rect`
 * exactly — no gap and no empty corner (owner pack §4). A missing or non-positive weight counts as MIN_SHARE of the total. */
export const MIN_SHARE = 0.012;
export function squarify<T>(items: readonly T[], weightOf: (item: T) => number | null | undefined, rect: Rect): (Rect & { item: T })[] {
  if (!items.length || !(rect.w > 0) || !(rect.h > 0)) return [];
  const raw = items.map(item => { const w = weightOf(item); return typeof w === "number" && Number.isFinite(w) && w > 0 ? w : 0; });
  const known = raw.reduce((a, b) => a + b, 0);
  const floor = (known || items.length) * MIN_SHARE;
  const weights = raw.map(w => known ? Math.max(w, floor) : 1);
  const total = weights.reduce((a, b) => a + b, 0), scale = rect.w * rect.h / total;
  const queue = items.map((item, i) => ({ item, area: weights[i] * scale })).sort((a, b) => b.area - a.area);
  const out: (Rect & { item: T })[] = [];
  let free = { ...rect };
  const worst = (row: { area: number }[], side: number) => {
    const sum = row.reduce((a, b) => a + b.area, 0), max = Math.max(...row.map(r => r.area)), min = Math.min(...row.map(r => r.area));
    return Math.max(side * side * max / (sum * sum), sum * sum / (side * side * min));
  };
  const place = (row: { item: T; area: number }[], last: boolean) => {
    const sum = row.reduce((a, b) => a + b.area, 0);
    if (free.w >= free.h) {
      // A column on the left; the last row takes the whole remaining width, the last cell of a row the rest of its length.
      const width = last ? free.w : Math.min(free.w, sum / free.h);
      let y = free.y;
      row.forEach((cell, i) => { const h = i === row.length - 1 ? free.y + free.h - y : cell.area / width; out.push({ item: cell.item, x: free.x, y, w: width, h }); y += h; });
      free = { x: free.x + width, y: free.y, w: free.w - width, h: free.h };
    } else {
      const height = last ? free.h : Math.min(free.h, sum / free.w);
      let x = free.x;
      row.forEach((cell, i) => { const w = i === row.length - 1 ? free.x + free.w - x : cell.area / height; out.push({ item: cell.item, x, y: free.y, w, h: height }); x += w; });
      free = { x: free.x, y: free.y + height, w: free.w, h: free.h - height };
    }
  };
  let row: { item: T; area: number }[] = [];
  while (queue.length) {
    const side = Math.min(free.w, free.h), next = queue[0];
    if (!row.length || worst([...row, next], side) <= worst(row, side)) { row.push(next); queue.shift(); }
    else { place(row, false); row = []; }
  }
  if (row.length) place(row, true);
  return out;
}
/** ハイテク全体's frames stacked top to bottom, each as tall as its share of the stocks (8 / 4 / 6 in the pack), so the small AI-infrastructure
 * names are never squeezed to slivers by the two giants' market caps; inside each frame the squares follow market cap. */
export function frameHeights(groups: readonly HeatGroup[], total: number): number[] {
  const counts = groups.map(group => group.tickers.length), sum = counts.reduce((a, b) => a + b, 0);
  let used = 0;
  return counts.map((count, i) => { const h = i === counts.length - 1 ? total - used : Math.round(total * count / sum); used += h; return h; });
}

/** Up is green, down is red, deeper with the move; ±HEAT_FULL% is the deepest (owner pack §4). */
export const HEAT_FULL = 6;
const NEUTRAL = [0x1a, 0x2b, 0x2f], GREEN = [0x1f, 0xa8, 0x78], RED = [0xb9, 0x33, 0x45];
export function heatColor(percent: number | null | undefined): string {
  if (typeof percent !== "number" || !Number.isFinite(percent) || percent === 0) return rgb(NEUTRAL);
  const t = Math.min(1, Math.abs(percent) / HEAT_FULL), strength = 0.22 + 0.78 * t, to = percent > 0 ? GREEN : RED;
  return rgb(NEUTRAL.map((c, i) => Math.round(c + (to[i] - c) * strength)));
}
const rgb = (c: number[]) => `rgb(${c[0]},${c[1]},${c[2]})`;
export const HEAT_LEGEND = `linear-gradient(90deg,${heatColor(-HEAT_FULL)},${heatColor(-0.0001)} 49%,${heatColor(0.0001)} 51%,${heatColor(HEAT_FULL)})`;

/** Logos (owner pack §4, sample 03): the company's logo from public/logos in a white disc; TSM and LITE have none and show their first two
 * letters in the disc. */
export const heatLogo = (ticker: string): { src: string } | { letters: string } => STOCK_LOGOS.has(ticker) ? { src: `/logos/${encodeURIComponent(ticker)}.png` } : { letters: ticker.slice(0, 2) };

/** How a square is filled, from its size in card pixels (owner pack share-board-4-1201, replacing -3-1201 §4). The change is kept before the
 * ticker's size: every square shows both while they fit at HEAT_MIN_FONT, adjusted in this order —
 * 1. "stack" / "row": with the logo (above, or left in a wide square) while the text is still at least HEAT_LOGO_FONT;
 * 2. "text": the logo left out, ticker over change, both made smaller together (the change stays CHANGE_SHARE of the ticker);
 * 3. "line": a wide, low square puts them side by side on one line (「MRVL +2.4%」);
 * 4. "text" again covers a tall, narrow square: the change under the ticker.
 * Only when not even HEAT_MIN_FONT fits both is the change left out ("ticker"); "none" (colour only) when the ticker alone cannot fit.
 * Never spaced out to fit (letter-spacing 0): only the size changes. HEAT_MIN_FONT is 8px on a 360-wide phone (the card is drawn there at
 * 344 / 368 of its size) and 25px in the saved 1080px image (≥ 22px); the text keeps HEAT_PAD (≥ 4px on screen) from the square's edges.
 * Widths come from Geist's own advances (measured at 100px: weight 800 capitals for the ticker, weight 700 tabular figures and signs for the
 * change), with WIDTH_MARGIN on top. */
export type HeatLayout = { mode: "stack" | "row" | "text" | "line" | "ticker" | "none"; logo: number; ticker: number; change: number; pad: number };
export const HEAT_MIN_FONT = 8.6, HEAT_PAD = 4.3, HEAT_LOGO_FONT = 11;
const CHANGE_SHARE = 0.8, LOGO_CHANGE_SHARE = 0.62, WIDTH_MARGIN = 1.05;
/** Line height of the small layouts (CSS .text / .line) and the space between ticker and change on one line, in em of the ticker. */
export const SMALL_LINE = 1.05, LINE_GAP = 0.4;
const TICKER_EM: Record<string, number> = { A: 0.75, B: 0.71, C: 0.745, D: 0.723, E: 0.628, F: 0.609, G: 0.751, H: 0.724, I: 0.31, J: 0.637, K: 0.705, L: 0.592,
  M: 0.927, N: 0.753, O: 0.788, P: 0.679, Q: 0.781, R: 0.706, S: 0.695, T: 0.615, U: 0.708, V: 0.751, W: 1.038, X: 0.715, Y: 0.65, Z: 0.61, ".": 0.248 };
const CHANGE_EM: Record<string, number> = { ".": 0.236, "+": 0.57, "−": 0.544, "-": 0.544, "%": 0.825 };
/** A ticker's width in em (weight 800); an unknown character counts as a wide capital. */
export const tickerEm = (ticker: string) => [...ticker].reduce((sum, ch) => sum + (TICKER_EM[ch] ?? (/\d/.test(ch) ? 0.648 : 0.8)), 0) * WIDTH_MARGIN;
/** A change text's width in em (weight 700, tabular figures); a number stands for that many figures. */
export const changeEm = (change: string | number) => (typeof change === "number" ? change * 0.636 : [...change].reduce((sum, ch) => sum + (CHANGE_EM[ch] ?? (/\d/.test(ch) ? 0.636 : 0.9)), 0)) * WIDTH_MARGIN;
export function heatLayout(w: number, h: number, ticker: string, change: string | number = 6): HeatLayout {
  const pad = Math.max(HEAT_PAD, Math.min(6, Math.min(w, h) * 0.08));
  return { ...fitSquare(w - pad * 2, h - pad * 2, ticker, change), pad };
}
function fitSquare(iw: number, ih: number, ticker: string, change: string | number): Omit<HeatLayout, "pad"> {
  const tEm = Math.max(1, tickerEm(ticker)), cEm = changeEm(change);
  /** Ticker over change; the change at `share` of the ticker; the largest ticker size (up to `max`) that fits, or null under the minimum. */
  const twoLines = (width: number, height: number, max: number, share: number) => {
    const font = Math.min(max, width / tEm, width / (cEm * share), height / (1.15 + share * 1.2));
    const sized = { ticker: round(font), change: round(font * share) };
    return sized.change >= HEAT_MIN_FONT - 1e-9 ? sized : null;
  };
  // 1. With the logo, while the text stays comfortably large.
  let best: Omit<HeatLayout, "pad"> | null = null;
  const logo = Math.min(68, Math.max(18, Math.min(iw, ih) * 0.34));
  const stack = logo <= iw ? twoLines(iw, ih - logo - 4, 40, LOGO_CHANGE_SHARE) : null;
  if (stack && stack.ticker >= HEAT_LOGO_FONT) best = { mode: "stack", logo: Math.round(logo), ...stack };
  if (iw >= ih * 1.5) {
    const rowLogo = Math.min(56, Math.max(18, ih * 0.62));
    const row = rowLogo <= ih ? twoLines(iw - rowLogo - 8, ih, 34, LOGO_CHANGE_SHARE) : null;
    if (row && row.ticker >= HEAT_LOGO_FONT && (!best || row.ticker > best.ticker)) best = { mode: "row", logo: Math.round(rowLogo), ...row };
  }
  if (best) return best;
  // 2–4. Without the logo, both texts smaller together (the change CHANGE_SHARE of the ticker; once the change is at the minimum the ticker
  // keeps shrinking down to it too), on tighter lines (SMALL_LINE): two lines, ticker over change, or in a wide low square one line —
  // whichever gives the larger text.
  const small = (fits: (f: number, c: number) => boolean, maxByRoom: number) => {
    const f = Math.min(22, maxByRoom);
    if (f * CHANGE_SHARE >= HEAT_MIN_FONT - 1e-9 && fits(f, f * CHANGE_SHARE)) return { ticker: atLeastMin(f), change: atLeastMin(f * CHANGE_SHARE) };
    // The change at the minimum; the largest ticker from there down to the minimum that still fits.
    for (let t = Math.min(f, HEAT_MIN_FONT / CHANGE_SHARE); t >= HEAT_MIN_FONT - 1e-9; t -= 0.25) if (fits(t, HEAT_MIN_FONT)) return { ticker: atLeastMin(t), change: HEAT_MIN_FONT };
    return null;
  };
  const stacked = (f: number, c: number) => tEm * f <= iw && cEm * c <= iw && (f + c) * SMALL_LINE <= ih;
  const inLine = (f: number, c: number) => tEm * f + LINE_GAP * f + cEm * c <= iw && f * SMALL_LINE <= ih;
  const two = small(stacked, Math.min(iw / tEm, iw / (cEm * CHANGE_SHARE), ih / ((1 + CHANGE_SHARE) * SMALL_LINE)));
  const line = small(inLine, Math.min(16, ih / SMALL_LINE, iw / (tEm + LINE_GAP + cEm * CHANGE_SHARE)));
  if (two && (!line || two.ticker >= line.ticker)) return { mode: "text", logo: 0, ...two };
  if (line) return { mode: "line", logo: 0, ...line };
  // Only now the change goes; the ticker alone, or colour only.
  const alone = Math.min(16, iw / tEm, ih / SMALL_LINE);
  return alone >= HEAT_MIN_FONT ? { mode: "ticker", logo: 0, ticker: atLeastMin(alone), change: 0 } : { mode: "none", logo: 0, ticker: 0, change: 0 };
}
/** Sizes are rounded down to a quarter pixel (never up, so they still fit). */
const round = (value: number) => Math.floor(value * 4 + 1e-6) / 4;
/** A size already known to fit and to be at least the minimum, rounded down but never under the minimum. */
const atLeastMin = (value: number) => Math.max(HEAT_MIN_FONT, round(value));
/** The space between squares (each square is inset by half of it). */
export const HEAT_CELL_GAP = 3;
/** A frame's squares, squarified by market cap (a stock whose cap is not stored takes the card's median; see heatWeights). A square that
 * cannot show its change at HEAT_MIN_FONT ("ticker" or "none") is given a little more weight and the frame laid out again, up to
 * HEAT_GROW_PASSES times; the layout with the fewest such squares is kept (the first one on a tie). The rest keep their market-cap proportions. */
export const HEAT_GROW_PASSES = 16;
export function placeHeat(tickers: readonly string[], cells: Record<string, HeatCell | undefined>, body: Rect): (Rect & { item: string })[] {
  const weights = heatWeights(tickers, cells);
  const shortOf = (placed: (Rect & { item: string })[]) => placed.filter(cell => !showsChange(heatLayout(cell.w - HEAT_CELL_GAP, cell.h - HEAT_CELL_GAP, cell.item, heatChangeText(cells[cell.item]?.percentChange))));
  let placed = squarify(tickers, t => weights.get(t), body), short = shortOf(placed), best = { placed, count: short.length };
  for (let pass = 0; pass < HEAT_GROW_PASSES && short.length; pass++) {
    for (const cell of short) weights.set(cell.item, (weights.get(cell.item) ?? 1) * 1.2);
    placed = squarify(tickers, t => weights.get(t), body);
    short = shortOf(placed);
    if (short.length < best.count) best = { placed, count: short.length };
  }
  return best.placed;
}
export const showsChange = (layout: HeatLayout) => layout.mode !== "ticker" && layout.mode !== "none";

// ---- the card's top line and formats ----
const WEEK_JA = "日月火水木金土", MONTH_EN = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"];
/** The card's time (owner pack share-board-2-1201 §4), at the right end of the row under the title: the U.S. state, then the time in Japan.
 * 「11/30(月) 引け・12/1 06:00 JST」「取引中・12/1 23:41 JST」「プレ・…」「時間外・…」; English "Nov 30 close · Dec 1 06:00 JST" (the pack's form). */
export function stampParts(now: number, ja: boolean, phase: MarketPhase = marketPhase(new Date(now))): [string, string] {
  const parts = Object.fromEntries(displayParts(now, "ja", { month: "numeric", day: "numeric", hour: "2-digit", minute: "2-digit", hourCycle: "h23" }, "en-US").map(p => [p.type, p.value]));
  const month = Number(parts.month), clock = `${ja ? `${month}/${parts.day}` : `${MONTH_EN[month - 1]} ${parts.day}`} ${parts.hour === "24" ? "00" : parts.hour}:${parts.minute} ${zoneLabel("ja")}`;
  let state: string;
  if (phase === "regular") state = ja ? "取引中" : "Open";
  else if (phase === "pre") state = ja ? "プレ" : "Pre-market";
  else if (phase === "post") state = ja ? "時間外" : "After-hours";
  else { const close = lastCloseDay(new Date(now)); state = ja ? `${close.month}/${close.day}(${WEEK_JA[close.weekday]}) 引け` : `${MONTH_EN[close.month - 1]} ${close.day} close`; }
  return [`${state}${ja ? "・" : " · "}`, clock];
}
export const stampLine = (now: number, ja: boolean, phase?: MarketPhase) => stampParts(now, ja, phase).join("");
/** The QR code on every card opens the site (owner pack share-board-2-1201 §4). */
export const SHARE_QR_URL = "https://techphase.app";
/** The card's own size (owner pack share-board-2-1201 §2: about 2:3, 368 × 556 at 368 wide) and the saved image's width. */
export const CARD_WIDTH = 368, CARD_HEIGHT = 556, TOP_ROW = 46, SUB_ROW = 38, IMAGE_WIDTH = 1080;
/** The rows above the card: the three cards' tabs and 画像で保存, then the selected card's own tabs (share-board-3-1201 §2), and the gap. */
export const ABOVE_CARD = TOP_ROW + SUB_ROW + 8;
/** How much the top row and card are scaled on a screen: down on a phone narrower than the card plus its gutters (360 → ~0.935), never up
 * on a phone; on a computer up to the earlier ~460px width while the whole card stays on the screen. */
export function shareScale(width: number, height: number): number {
  const fit = Math.min((width - 16) / CARD_WIDTH, (height - 16) / (CARD_HEIGHT + ABOVE_CARD));
  return Math.max(0.5, width >= 700 ? Math.min(460 / CARD_WIDTH, fit) : Math.min(1, (width - 16) / CARD_WIDTH));
}
/** Prices: whole numbers with separators from 1,000 (96,420 / 2,684), two decimals under it (612.40 / 151.29). */
export function sharePrice(value: number | null | undefined): string {
  if (typeof value !== "number" || !Number.isFinite(value)) return "—";
  return Math.abs(value) >= 1000 ? Math.round(value).toLocaleString("en-US") : value.toFixed(2);
}
/** "+0.84" / "−1.20" (the % sign is drawn separately, smaller). A true minus sign, as in the pack. */
export function sharePercent(value: number | null | undefined, digits = 2): string {
  if (typeof value !== "number" || !Number.isFinite(value)) return "—";
  const fixed = Math.abs(value).toFixed(digits);
  return `${Number(fixed) === 0 ? "" : value > 0 ? "+" : "−"}${fixed}`;
}
/** 出来高: 12.3M / 845K / 1.2B. */
export function shareVolume(value: number | null | undefined): string {
  if (typeof value !== "number" || !Number.isFinite(value) || value < 0) return "—";
  if (value >= 1e9) return `${(value / 1e9).toFixed(1)}B`;
  if (value >= 1e6) return `${(value / 1e6).toFixed(1)}M`;
  if (value >= 1e3) return `${Math.round(value / 1e3)}K`;
  return String(Math.round(value));
}
/** The share of the largest value each bar gets (the largest row is 100%). */
export const barShare = (value: number | null | undefined, max: number) => typeof value === "number" && Number.isFinite(value) && max > 0 ? Math.max(0, Math.min(1, Math.abs(value) / max)) : 0;
export const LEVERAGED_TOP = 8;

// ---- the minute job's schedule (lib/research/share-board-server.ts) ----
/** Credits are one a symbol (a 5-minute series or a quote). A chart is read again every SHARE_CHART_AGE_MS while its market trades and a quote
 * every SHARE_QUOTE_AGE_MS during the regular session; never-read first, then the oldest; at most SHARE_PER_RUN credits a minute. While a
 * market is closed nothing is read again: the copy taken after its close (the last trading day's) is served as it is. */
export const SHARE_CHART_AGE_MS = 5 * 60_000, SHARE_QUOTE_AGE_MS = 2 * 60_000, SHARE_PER_RUN = 12, SETTLE_MS = 3 * 60_000;
/** Quotes the other snapshots do not carry (マーケット's board snapshot has SPY, QQQ, SOXX, USD/JPY, BTC and gold; the レバETF snapshot has every
 * stock under a leveraged fund): read by this job through the shared one-minute quote copy. */
export function extraQuoteSymbols(covered: ReadonlySet<string>): string[] {
  return [...new Set([...BOARD_SYMBOLS, ...ALL_TECH_GROUPS.flatMap(group => group.tickers)])].filter(id => !id.includes("/") && !covered.has(id));
}
const NY_PARTS = new Intl.DateTimeFormat("en-US", { timeZone: "America/New_York", year: "numeric", month: "2-digit", day: "2-digit", weekday: "short", hour: "2-digit", minute: "2-digit", hourCycle: "h23" });
const nyParts = (at: number) => Object.fromEntries(NY_PARTS.formatToParts(new Date(at)).map(p => [p.type, p.value]));
const nyDate = (at: number) => { const p = nyParts(at); return `${p.year}-${p.month}-${p.day}`; };
const at = (date: string, minutes: number) => Date.parse(easternToIso(`${date} ${String(Math.floor(minutes / 60)).padStart(2, "0")}:${String(minutes % 60).padStart(2, "0")}:00`));
/** The latest regular-session close at or before `now` (16:00 New York, 13:00 on an early-close day; weekends and NYSE holidays skipped). */
export function lastRegularClose(now: number): number {
  for (let back = 0; back < 10; back++) {
    const date = nyDate(now - back * 86_400_000), noon = at(date, 12 * 60);
    if (usMarketSession(new Date(noon)) !== "regular" && usMarketSession(new Date(noon)) !== null) continue;
    const weekday = new Date(`${date}T12:00:00Z`).getUTCDay();
    if (weekday === 0 || weekday === 6) continue;
    const close = at(date, regularCloseMinutes(date));
    if (close <= now) return close;
  }
  return now;
}
/** Currency pairs and gold stop from Friday 17:00 to Sunday 17:00 New York time; Bitcoin never does. */
function fxClosedSince(now: number): number | null {
  const p = nyParts(now), minutes = Number(p.hour) * 60 + Number(p.minute);
  const closed = (p.weekday === "Fri" && minutes >= 17 * 60) || p.weekday === "Sat" || (p.weekday === "Sun" && minutes < 17 * 60);
  if (!closed) return null;
  const back = p.weekday === "Fri" ? 0 : p.weekday === "Sat" ? 1 : 2;
  return at(nyDate(now - back * 86_400_000), 17 * 60);
}
/** null while the symbol's market trades now; otherwise the time it closed (stocks and ETFs: the regular session's close, as their tiles draw
 * the regular session only). */
export function closedSince(id: string, now: number): number | null {
  if (id === "BTC/USD") return null;
  if (id.includes("/")) return fxClosedSince(now);
  return marketPhase(new Date(now)) === "regular" ? null : lastRegularClose(now);
}
export type ShareJob = { kind: "chart" | "quote"; id: string };
/** What the minute job reads now. `ages`: when each copy was taken ("chart:NVDA", "quote:QCOM"), absent when there is none. */
export function shareBoardDue(taken: Record<string, number | undefined>, quoteIds: readonly string[], now: number, limit = SHARE_PER_RUN): ShareJob[] {
  const jobs: ShareJob[] = [...BOARD_SYMBOLS.map(id => ({ kind: "chart" as const, id })), ...quoteIds.map(id => ({ kind: "quote" as const, id }))];
  const due = jobs.filter(job => {
    const copy = taken[`${job.kind}:${job.id}`];
    if (copy === undefined) return true;
    const closed = closedSince(job.id, now);
    // Closed: read once more only if the copy was taken before the close had settled (its last bars), then never until the market opens.
    if (closed !== null) return copy < closed + SETTLE_MS && now >= closed + SETTLE_MS;
    return now - copy >= (job.kind === "chart" ? SHARE_CHART_AGE_MS : SHARE_QUOTE_AGE_MS);
  });
  return due.sort((a, b) => (taken[`${a.kind}:${a.id}`] ?? -Infinity) - (taken[`${b.kind}:${b.id}`] ?? -Infinity)).slice(0, limit);
}
/** Credits a minute this job adds on average (one a read): during the U.S. regular session, outside it on a weekday, and on a weekend. */
export function shareBoardCreditsPerMinute(quoteCount: number) {
  const around = BOARD_SYMBOLS.filter(id => id.includes("/")).length, stocks = BOARD_SYMBOLS.length - around;
  const minutes = SHARE_CHART_AGE_MS / 60_000, quoteMinutes = SHARE_QUOTE_AGE_MS / 60_000;
  return { regular: stocks / minutes + around / minutes + quoteCount / quoteMinutes, weekday: around / minutes, weekend: 1 / minutes, peak: SHARE_PER_RUN };
}
/** A square's change text: 「+4.4%」, or 「—」 without one. */
export function heatChangeText(change: number | null | undefined): string { return typeof change === "number" && Number.isFinite(change) ? `${sharePercent(change, 1)}%` : "—"; }
