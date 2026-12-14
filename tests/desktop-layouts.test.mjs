// PC layouts and the sign-in entry (owner's pack pc-login-1129, Nov 29): the watchlist table, the stock page's price board and lower part,
// the stock-search first screen, the header 「ログイン」, the watchlist note, the first-★ note, the stopped clock and keeping the device list.
import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { lastCloseDay, closeOfDayLabel, marketPhase } from "../lib/research/us-market-session.ts";
import { mergeDeviceFavorites, deviceFavoritesMissing } from "../lib/research/favorite-lists.ts";
import { FOCUS_ROWS, FOCUS_ROWS_PC, rankFocus } from "../lib/research/search-focus.ts";

const read = (path) => readFileSync(new URL(`../${path}`, import.meta.url), "utf8");
const after = (css, marker) => { const at = css.indexOf(marker); assert.ok(at >= 0, marker); return css.slice(at); };

test("header: 「ログイン」 right of JA/EN when signed out, the account mark when signed in, the place kept while loading", () => {
  const header = read("app/research/site-header.tsx");
  assert.match(header, /aria-pressed=\{!ja\} onClick=\{\(\) => setLang\("en"\)\}>EN<\/button>\n        <\/div>\n        <SignInEntry ja=\{ja\} gold=\{member\} \/>/);
  assert.match(header, /if \(signedIn === true\) return <AccountMark ja=\{ja\} gold=\{gold\} \/>;/);
  assert.match(header, /<Link href="\/research\/account" className=\{styles\.signIn\}>\{ja \? "ログイン" : "Sign in"\}<\/Link>/);
  assert.match(header, /className=\{styles\.accountIcon\} data-gold=\{gold \|\| undefined\} data-signed-mark="desktop" aria-label=\{ja \? "マイアカウント" : "My account"\}/);
  const css = read("app/research/site-header.module.css");
  assert.match(css, /\.signIn \{ display:inline-flex;[^}]*background:#3fdcb0;/);
  // menu-account-1129 (correction): a phone's header gets no button and no icon; signed in, an 18px mark over the menu button's corner
  // (a ✓ since login-check-market-1130, tested in tests/login-check-market.test.mjs).
  assert.match(css, /@media \(max-width:760px\) \{ \.signIn, \.accountIcon \{ display:none; \} \}/);
  assert.match(css, /\.menuCheck \{ position:absolute; right:-5px; bottom:-4px;[^}]*width:18px; height:18px;[^}]*box-shadow:0 0 0 2px #0d1218;/);
  assert.match(css, /\.menuCheck\[data-gold\] \{ background:linear-gradient\(135deg,#f3d98b,#c9a14e\); color:#1a1305; \}/);
  assert.match(css, /@media \(min-width:761px\) \{ \.menuCheck \{ display:none; \} \}/);
  assert.match(header, /\{signedIn === true && <MenuCheck gold=\{member\} \/>\}\n        <\/button>/);
  assert.match(css, /\.sheet \.cardFree \+ \.grp \{ margin-top:var\(--free-card-gap, 18px\); \}/);
});

test("watchlist: the signed-out note (shorter second line on a phone), the PC table, 「押すと」 on a PC", () => {
  const list = read("app/research/watchlist/watchlist.tsx");
  // Owner, Dec 9: one yellow line with 「ログインする ›」 to the account page; the two long second lines are gone.
  assert.match(list, /t\("この端末にだけ保存中です", "Saved on this device only"\)/);
  assert.match(list, /<Link href="\/research\/account" className=\{styles\.noteSignIn\}>\{t\("ログインする ›", "Sign in ›"\)\}<\/Link>/);
  assert.doesNotMatch(list, /notePc|notePhone|メニュー下の「アカウント」/);
  for (const head of ["銘柄", "1日の動き", "株価", "前日比", "時間外", "時価総額"]) assert.ok(list.includes(`t("${head}"`), head);
  assert.match(list, /<CapCell ticker=\{ticker\} className=\{styles\.pcCap\} \/>/);
  const css = after(read("app/research/watchlist/watchlist.module.css"), "@media (min-width:1024px)");
  assert.match(css, /\.tableHead, \.page \.rowMain \{ display:grid;grid-template-columns:30px minmax\(160px,1\.5fr\) 180px repeat\(4,minmax\(84px,1fr\)\);/);
  assert.match(read("app/research/watchlist/watchlist.module.css"), /\.deviceNote \{ display:flex;align-items:center;gap:7px;[^}]*border:1px solid #5a4a1c;border-radius:10px;background:#1a1608;color:#f0dfae;font-size:12\.5px;[^}]*white-space:nowrap; \}/);
  assert.match(read("app/research/watchlist/empty-watchlist.tsx"), /`押すと、\$\{listName\}に追加されます`/);
  // Phones never ask for the market-cap column.
  assert.match(read("app/research/watchlist/desktop-table.tsx"), /const QUERY = "\(min-width:1024px\)";/);
  assert.match(list, /\{desktop && <>\n                <span className=\{styles\.pcPrice\}>/);
});

test("the clock stops while nothing trades and names the close shown", () => {
  // Sunday 2026-11-29, 14:13 JST: the close of Friday 11/27 (Thanksgiving was the 26th).
  const sunday = new Date("2026-11-29T05:13:26Z");
  assert.equal(marketPhase(sunday), "closed");
  assert.equal(closeOfDayLabel(lastCloseDay(sunday), true), "11/27（金）の終値");
  assert.equal(closeOfDayLabel(lastCloseDay(sunday), false), "Close · Fri, Nov 27");
  // A weekday after the evening session: that day's close. Before 04:00 New York: the day before.
  assert.equal(closeOfDayLabel(lastCloseDay(new Date("2026-12-02T02:00:00Z")), true), "12/1（火）の終値");
  assert.equal(closeOfDayLabel(lastCloseDay(new Date("2026-12-01T06:00:00Z")), true), "11/30（月）の終値");
  const list = read("app/research/watchlist/watchlist.tsx");
  assert.match(list, /closedNow !== null \? <span className=\{styles\.marketState\} data-closed="true"><i aria-hidden="true" \/>\{closeOfDayLabel\(lastCloseDay\(new Date\(closedNow\)\), lang === "ja"\)\}<\/span>/);
  assert.match(read("app/research/price/quote-card.tsx"), /ja \? `取引終了・\$\{closeOfDayLabel\(close, true\)\}`/);
});

test("the first ★ of a signed-out visitor opens the sign-in note once per device", () => {
  const prompt = read("app/research/first-star-prompt.tsx");
  assert.match(prompt, /const SHOWN_KEY = "tech-phase:first-star-prompt:v1";/);
  assert.match(prompt, /if \(typeof window === "undefined" \|\| alreadyShown\(\)\) return;\n  try \{ localStorage\.setItem\(SHOWN_KEY, "1"\); \}/);
  for (const text of ["ウォッチリストに追加しました", "ログインしておくと、端末を変えても消えません。", "あとで", "ログインする"]) assert.ok(prompt.includes(text), text);
  assert.match(read("app/research/use-stock-favorites.ts"), /if \(saved && adding && signedIn === false\) announceFirstStar\(\);/);
  assert.match(read("app/research/layout.tsx"), /<FirstStarPrompt \/>/);
});

test("signing in keeps the device's watchlist: its stocks join the account's lists, nothing is removed, a repeat changes nothing", () => {
  const account = { lists: [{ id: "default", name: "", tickers: ["NVDA", "AMD"] }], names: { NVDA: "NVIDIA" }, alerts: [] };
  const device = { lists: [{ id: "default", name: "", tickers: ["MU", "NVDA"] }, { id: "my-list-2", name: "AI", tickers: ["NBIS"] }], names: { MU: "Micron", NVDA: "device name" }, alerts: [{ ticker: "MU", price: 100, direction: "above", currency: "USD" }] };
  const merged = mergeDeviceFavorites(account, device);
  assert.deepEqual(merged.lists, [{ id: "default", name: "", tickers: ["NVDA", "AMD", "MU"] }, { id: "my-list-2", name: "AI", tickers: ["NBIS"] }]);
  assert.deepEqual(merged.names, { MU: "Micron", NVDA: "NVIDIA" });
  assert.equal(merged.alerts.length, 1);
  assert.deepEqual(mergeDeviceFavorites(merged, device), merged);
  assert.equal(deviceFavoritesMissing(merged, device), false);
  assert.equal(deviceFavoritesMissing(account, device), true);
  const hook = read("app/research/watchlist/use-favorite-lists.ts");
  assert.match(hook, /sync\.current\.update\(current => mergeDeviceFavorites\(current, local\)\);/);
});

test("stock page on a PC: no tabs, the two-card price board, the introduction below; the search page uses the same board", () => {
  const css = after(read("app/research/price/detail.module.css"), "@media (min-width:1024px)");
  assert.match(css, /\.tabs\{display:none\}/);
  assert.match(css, /\.board\{display:grid;grid-template-columns:minmax\(0,3fr\) minmax\(300px,2fr\);gap:20px;align-items:stretch\}/);
  assert.match(css, /\.info\{margin:0;display:grid;grid-template-columns:1fr 1fr;gap:10px\}/);
  assert.match(read("app/research/price/detail.module.css"), /^\.board, \.boardLeft, \.boardRight, \.periodRow \{ display:contents; \}/m);
  const detail = read("app/research/price/quote-detail.tsx");
  assert.match(detail, /<section id="price" className=\{styles\.board\}>/);
  assert.match(detail, /<dt>\{t\("配当利回り", "Div\. yield"\)\}<\/dt>/);
  assert.match(detail, /if \(embedded\) return page;/);
  const workspace = read("app/research/stocks/market-workspace.tsx");
  // Phones (owner, Dec 14): the board stands alone above the framed introduction (tests/stock-search-1214.test.mjs).
  assert.match(workspace, /if \(desktop\) return <section className=\{styles\.workspace\} aria-label=\{`\$\{name\} \$\{ticker\}`\}>\n    <div className=\{styles\.boardSlot\}><QuoteDetail ticker=\{ticker\} from="search" title=\{shortName\(name, ticker\)\} embedded \/><\/div>/);
});

test("the company cards follow the panel's own width; 05 beside its heading; the map across the width; relationship cards three across", () => {
  const intro = read("app/research/stocks/company-introduction.module.css");
  assert.match(intro, /\.introduction \{ container-type: inline-size;/);
  assert.match(intro, /@container \(max-width: 720px\) \{ \.grid \{ grid-template-columns: repeat\(2, minmax\(0, 1fr\)\); \}/);
  assert.doesNotMatch(intro, /@media \(max-width: 1050px\)/);
  const css = read("app/research/stocks/stock-chain-map.module.css");
  assert.doesNotMatch(css.match(/\.chain \{[^}]*\}/)[0], /max-width/);
  const pc = after(css, "@media (min-width: 1024px)");
  assert.match(pc, /\.rivals \{ display: flex;/);
  assert.match(pc, /\.row \{ display: grid; grid-template-columns: 150px minmax\(0, 1fr\);/);
  assert.match(pc, /\.items \{ grid-template-columns: repeat\(3, minmax\(0, 1fr\)\); \}/);
  assert.match(read("app/research/stocks/stock-chain-map.tsx"), /const fold = desktop \? MAP_FOLD_PC : MAP_FOLD, keepCount = desktop \? MAP_KEEP_PC : MAP_KEEP;/);
});

test("stock search first screen on a PC: the theme panel full width, 「今日の注目」 in two columns of twelve; a phone keeps six", () => {
  assert.equal(FOCUS_ROWS, 6);
  assert.equal(FOCUS_ROWS_PC, 12);
  const stats = Object.fromEntries(Array.from({ length: 20 }, (_, i) => [`T${i}`, { date: "2026-11-25", change: i - 7, multiple: i % 5 }]));
  const six = rankFocus(stats, { earnings: [], flash: [] }, "2026-11-25", t => t);
  const twelve = rankFocus(stats, { earnings: [], flash: [] }, "2026-11-25", t => t, FOCUS_ROWS_PC);
  assert.equal(twelve.length, 12);
  assert.deepEqual(twelve.slice(0, 6), six);
  const css = read("app/research/stocks/stock-theme-discovery.module.css");
  assert.match(css, /\.focusRows li:nth-child\(n\+7\)\{display:none\}/);
  assert.match(after(css, "@media(min-width:1024px)"), /\.rows\{grid-template-columns:repeat\(2,minmax\(0,1fr\)\);column-gap:32px\}/);
  assert.match(read("lib/research/search-focus-server.ts"), /focusName, FOCUS_ROWS_PC\);/);
});
