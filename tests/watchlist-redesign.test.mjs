import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { createRequire } from "node:module";
import ts from "typescript";

const require = createRequire(import.meta.url);
const read = path => readFileSync(new URL(`../${path}`, import.meta.url), "utf8");
// Pack pc-login-1129 (Nov 29): the PC table, the signed-out note and the stopped clock read these; the tests here render a signed-in phone screen.
const PC_DEFAULTS = { "../price/use-minute": { useMinute: () => null }, "../identity-provider": { useIdentitySignedIn: () => true }, "./desktop-table": { useDesktopTable: () => false, CapCell: "cap" },
  "@/lib/research/market-quote": { shownExtended: () => null }, "@/lib/research/us-market-session": { marketPhase: () => "regular", lastCloseDay: () => null, closeOfDayLabel: () => "" },
  "@/lib/research/watchlist-close-view": require("../lib/research/watchlist-close-view.ts") };
function load(path, given) {
  const mocks = { ...PC_DEFAULTS, ...given };
  const compiled = ts.transpileModule(read(path), { compilerOptions: { module: ts.ModuleKind.CommonJS, jsx: ts.JsxEmit.ReactJSX } }).outputText;
  const mod = { exports: {} };
  new Function("require", "module", "exports", compiled)(id => id in mocks ? mocks[id] : id === "@/lib/research/display-time" ? require("../lib/research/display-time.ts") : id === "@/lib/research/company-short-name" ? require("../lib/research/company-short-name.ts") : id.endsWith(".css") ? { default: new Proxy({}, { get: (_, key) => String(key) }) } : /^(\.|@\/)/.test(id) ? { default: id } : require(id), mod, mod.exports);
  return mod.exports;
}
const nodes = tree => tree && typeof tree === "object" ? [tree, ...[].concat(tree.props?.children ?? []).flat(Infinity).flatMap(nodes)] : [];

test("the row chart: 84×40 (compact, Nov 25), dotted previous close, mint above / red below, fade from the left, dot with halo and ring, high and low", () => {
  const { default: AreaChart } = load("app/research/watchlist/area-chart.tsx", { react: { useId: () => ":r1:" } });
  const tree = AreaChart({ values: [100, 101.5, 99.2, 102.25], reference: 100.5, label: "MU" });
  const all = nodes(tree);
  assert.equal(tree.props.width, 84); assert.equal(tree.props.height, 40);
  const dotted = all.find(n => n.type === "line");
  assert.equal(dotted.props.strokeDasharray, "1.5 3");
  const fills = all.filter(n => n.type === "path" && n.props.fillOpacity === "0.16").map(n => n.props.fill);
  assert.deepEqual(fills, ["#5fe0aa", "#ff7a7a"]);
  const strokes = all.filter(n => n.type === "path" && n.props.fill === "none").map(n => n.props.stroke);
  assert.deepEqual(strokes, ["#5fe0aa", "#ff7a7a"]);
  const stops = all.filter(n => n.type === "stop").map(n => n.props.stopOpacity);
  assert.equal(stops[0], "0.12"); assert.equal(stops.at(-1), "1");
  const circles = all.filter(n => n.type === "circle");
  assert.deepEqual(circles.map(n => n.props.r), ["5", "2.2", "2.2"]);
  assert.equal(circles[0].props.fillOpacity, "0.18");
  assert.equal(circles[0].props.fill, "#5fe0aa"); // the last value is above the previous close
  assert.deepEqual(all.filter(n => n.type === "text").map(n => n.props.children), ["102.25", "99.20"]);
  assert.equal(all.filter(n => n.type === "line").length, 1, "no vertical drop line from the dot");
  assert.doesNotMatch(read("app/research/watchlist/area-chart.tsx"), /scale/);
  const below = AreaChart({ values: [100, 98], reference: 100, label: "x" });
  assert.equal(nodes(below).find(n => n.type === "circle").props.fill, "#ff7a7a");
  assert.equal(AreaChart({ values: [100], reference: 100, label: "x" }), null);
});

test("the ring and the price glow stop under reduced motion; a changed price fades back in about 1.3 seconds", () => {
  assert.match(read("app/research/watchlist/area-chart.module.css"), /animation:pulse 2s ease-out infinite/);
  assert.match(read("app/research/watchlist/area-chart.module.css"), /prefers-reduced-motion: reduce\) \{ \.ring \{ animation:none/);
  const flash = read("app/research/price/flash-value.module.css");
  assert.match(flash, /1\.3s/); assert.match(flash, /#5fe0aa/); assert.match(flash, /#ff7a7a/);
  assert.match(flash, /prefers-reduced-motion: reduce\) \{ \.up, \.down \{ animation: none/);
});

test("the watchlist screen follows the Nov 13 design", () => {
  const source = read("app/research/watchlist/watchlist.tsx");
  assert.match(source, /<p className=\{styles\.eyebrow\}>WATCHLIST<\/p>/);
  assert.match(source, /const LIST_NAME_LIMIT = 9;/);
  assert.match(source, /maxLength=\{LIST_NAME_LIMIT\}/);
  assert.match(source, /\{nameLength\}\/\{LIST_NAME_LIMIT\}/);
  // The phone rows keep this design; a table header exists only for the PC (pack pc-login-1129, tests/desktop-layouts.test.mjs).
  assert.doesNotMatch(source, /ListWheel|<select|quoteTimeText|signed\(quote\.change\)/);
  for (const label of ["追加した順", "ティッカー順", "上昇率順", "下落率順", "自動", "取引中", "プレ", "前日比", "時間外", "現在"]) assert.match(source, new RegExp(label));
  assert.match(source, /<CurrentTime lang=\{lang\} \/> \{zoneLabel\(lang\)\}/);
  assert.match(source, /<FlashValue scope=/);
  const css = read("app/research/watchlist/watchlist.module.css");
  assert.match(css, /\.eyebrow \{ margin:0;font-size:11px;font-weight:600;letter-spacing:\.16em;[^}]*color:#8e9aaa;/);
  assert.match(css, /\.heading h1 \{ margin:0;font-size:26px;font-weight:700;/);
  assert.match(css, /\.listButton \{[^}]*height:32px;[^}]*border:1px solid #2a3646;[^}]*background:#121a24;[^}]*font-size:12px;font-weight:700;/);
  // Owner, Nov 25: the same row, about 62% as tall; fixed columns so every chart has the same width and place; the session mark never wraps.
  assert.match(css, /\.rowMain \{[^}]*grid-template-columns:24px minmax\(0,1fr\) 84px 104px;[^}]*height:46px;/);
  assert.match(css, /\.rowLogo \{ width:24px;height:24px;/);
  assert.match(source, /<StockLogo ticker=\{ticker\} className=\{styles\.rowLogo\} \/>/);
  assert.match(css, /\.priceValue \{ font-size:17px;font-weight:700;/);
  assert.match(css, /\.rate \{[^}]*flex-wrap:nowrap;[^}]*font-size:11\.5px;[^}]*white-space:nowrap;/);
  assert.match(css, /\.sessionTag \{ flex:none;[^}]*white-space:nowrap;/);
  assert.match(read("app/research/watchlist/area-chart.module.css"), /\.chart \{ display:block;flex:none;width:84px;height:40px;/);
  assert.doesNotMatch(css.match(/\.rate[^{]*\{[^}]*\}/g).join(""), /background/);
  assert.match(css, /\.sessionTag \{[^}]*border:1px solid #3f6b5d;[^}]*font-size:9px;/);
});

test("a list name saved longer than nine characters shows its first nine, with no ellipsis; editing shows it all", () => {
  const lists = { lists: [{ id: "default", name: "十文字以上の長いリスト名です", tickers: ["MU"] }, { id: "my-list-2", name: "", tickers: [] }], names: {} };
  let index = 0; const slots = [];
  const mod = load("app/research/watchlist/watchlist.tsx", {
    react: { useEffect: () => {}, useRef: () => ({ current: null }), useState: initial => { const key = index++; if (!(key in slots)) slots[key] = initial; return [slots[key], v => { slots[key] = typeof v === "function" ? v(slots[key]) : v; }]; } },
    "react/jsx-runtime": require("react/jsx-runtime"),
    "./use-favorite-lists": { useFavoriteLists: () => ({ ...lists, editable: true, ready: true, status: "guest", update: () => true }) },
    "../price/use-market": { useQuotes: () => ({ data: null, failed: false, loaded: false }) },
    "@/lib/research/watchlist-first-paint": { ...require("../lib/research/watchlist-first-paint.ts"), heldLogoTickers: () => [] },
    "../price/quote-card": { detailHref: t => `/research/quote/${t}` },
    "next/navigation": { useRouter: () => ({ push: () => {} }) },
    "./use-watchlist-selection": { useWatchlistSelection: () => ["default", () => {}] },
    "../use-research-language": { useResearchLanguage: () => ["ja", () => {}] },
    "@/lib/research/favorite-lists": { watchlistSlots: l => l, sortFavorites: f => f, addFavoriteToList: c => c, favoriteListLimit: 100, isDefaultListName: () => false, listDisplayName: (name, index, ja) => name || (ja ? `マイリスト${index + 1}` : `My list ${index + 1}`) },
    "@/lib/research/watchlist-freshness": { quoteFreshness: () => "recent", freshnessLabel: () => "" },
    "@/lib/research/watchlist-session": { quoteForSession: () => null },
    "@/lib/research/watchlist-chart": { favoriteIntradayChart: () => null, watchlistSessionChart: () => null },
    "./use-quote-clock": { useQuoteClock: () => Date.now() },
    "./use-watchlist-snapshot": { useWatchlistSnapshot: () => ({ quotes: {}, owner: null, lists: null }), saveWatchlistQuotes: () => {} },
    "./use-watchlist-sectors": { useWatchlistSectors: () => ({}) },
    "@/lib/research/watchlist-sector": { watchlistSector: () => null },
    "./watch-menu": { default: "watch-menu" }, "../price/flash-value": { default: "flash" }, "./watch-menu.module.css": {},
  });
  assert.equal(mod.shownListName("十文字以上の長いリスト名です"), "十文字以上の長いリ");
  assert.equal(mod.shownListName("マイリスト1"), "マイリスト1");
  const render = () => { index = 0; return nodes(mod.default({ companies: [] })); };
  let tree = render();
  const menu = tree.find(n => n.type === "watch-menu" && n.props.value === "default");
  assert.equal(menu.props.options[0].label, "十文字以上の長いリ");
  assert.ok(tree.some(n => n.type === "span" && n.props.children === "十文字以上の長いリ"));
  assert.ok(!JSON.stringify(menu.props.options).includes("…"));
  tree.find(n => n.type === "button" && n.props["aria-label"] === "リスト名を編集").props.onClick();
  tree = render();
  const input = tree.find(n => n.type === "input" && n.props["aria-label"] === "リスト名");
  assert.equal(input.props.value, "十文字以上の長いリスト名です");
  assert.equal(tree.find(n => n.type === "button" && n.props.type === "submit").props.disabled, true);
});
