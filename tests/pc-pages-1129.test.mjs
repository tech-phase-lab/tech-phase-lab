// Owner packs pc-3pages-1129 (PRO feature tour, Financial Radar, 銘柄手帳 on a computer) and pro-samples-pc-1129 (the tour's samples on a computer).
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import test from "node:test";
import { ACCOUNT_HREF, JOIN_HREF, joinCurrency, joinPanelMode, joinPanelText, joinYearlyShown, joinYearlyState } from "../lib/research/pro-join.ts";
import { addFavoriteToList, watchlistSlots } from "../lib/research/favorite-lists.ts";

const read = path => readFileSync(new URL(path, import.meta.url), "utf8");
const desktop = css => { const at = css.indexOf("@media (min-width:1024px)") >= 0 ? css.indexOf("@media (min-width:1024px)") : css.indexOf("@media (min-width: 1024px)"); assert.ok(at >= 0, "has a 1024px block"); return css.slice(at); };

test("sign-up box: yen and dollar figures, the owner's English, the existing purchase flow", () => {
  assert.deepEqual(joinPanelText("JPY", true), { price: "¥2,980", unit: "/ 月", yearly: "年額 ¥29,800（17%OFF）", start: "PROに申し込む", cancel: "いつでも解約できます", member: "PRO会員です", account: "マイアカウントへ" });
  const en = joinPanelText("USD", false);
  assert.equal(`${en.price} ${en.unit}`, "$20 / month");
  assert.equal(en.yearly, "Yearly $200 (17% OFF)");
  assert.equal(en.start, "Start PRO");
  assert.equal(en.cancel, "Cancel anytime");
  assert.equal(joinPanelText("USD", true).yearly, "年額 $200（17%OFF）");
  assert.equal(joinCurrency(undefined, true), "JPY");
  assert.equal(joinCurrency(undefined, false), "USD");
  assert.equal(joinCurrency("USD", true), "USD", "a dollar choice made on a PRO card is kept");
  assert.equal(JOIN_HREF, "/research/pro", "the same purchase flow as 「PROではじめる」");
  assert.equal(ACCOUNT_HREF, "/research/account");
});

test("sign-up box (owner, Dec 7): the yearly line is hidden only for yearlyEligible false, and keeps its place so nothing moves", () => {
  for (const v of [{ yearlyEligible: true }, { yearlyEligible: null }, {}, null, undefined, { error: "sign-in" }]) assert.equal(joinYearlyShown(v), true);
  assert.equal(joinYearlyShown({ yearlyEligible: false }), false);
  const panel = read("../app/research/pro-experience/join-panel.tsx");
  assert.match(panel, /<p className=\{styles\.yearly\} style=\{yearly === "shown" \? undefined : \{ visibility: "hidden" \}\}/);
  // Owner, Dec 7 (no flash): signed out → at once; a signed-in FREE member waits, unseen, for the answer; a failed read shows it.
  assert.equal(joinYearlyState(null, undefined), "shown");
  assert.equal(joinYearlyState("free", undefined), "pending");
  assert.equal(joinYearlyState("free", true), "shown");
  assert.equal(joinYearlyState("free", null), "shown");
  assert.equal(joinYearlyState("free", false), "hidden");
  assert.match(panel, /fetch\("\/api\/research\/account\/contract"/);
  // The owner's accounts are "member" in this box (they never see the sign-up), so they are never asked.
  assert.match(panel, /const signedInFree = mode === "join" && plan === "free";/); assert.match(panel, /if \(!signedInFree\) return;/);
});

test("sign-up box: PRO members and the owner's accounts see 「PRO会員です」, never the button; nothing flashes before the check", () => {
  assert.equal(joinPanelMode({ settled: false, plan: null, ownerAccount: false, ownerRole: false }), "wait");
  assert.equal(joinPanelMode({ settled: true, plan: "free", ownerAccount: false, ownerRole: false }), "join");
  assert.equal(joinPanelMode({ settled: true, plan: null, ownerAccount: false, ownerRole: false }), "join");
  assert.equal(joinPanelMode({ settled: true, plan: "pro", ownerAccount: false, ownerRole: false }), "member");
  assert.equal(joinPanelMode({ settled: true, plan: "free", ownerAccount: true, ownerRole: false }), "member", "owner account, even on a FREE plan");
  assert.equal(joinPanelMode({ settled: false, plan: null, ownerAccount: true, ownerRole: false }), "member");
  assert.equal(joinPanelMode({ settled: true, plan: "free", ownerAccount: false, ownerRole: true }), "member");
  const panel = read("../app/research/pro-experience/join-panel.tsx");
  assert.match(panel, /mode === "join" && <>/);
  assert.match(panel, /mode === "member" && <>/);
  assert.match(panel, /if \(mode !== "join"\) return null;/, "the sample pages' top button is only for people who are not PRO");
  const css = read("../app/research/pro-experience/join-panel.module.css");
  assert.match(css, /^\.panel,\.topButton\{display:none\}/m, "phones: nothing new");
  assert.match(desktop(css), /\.panel\{position:sticky;top:104px;display:flex/, "stays in view while the page scrolls");
});

test("the three pages and the samples show the left menu from 1024px; phones keep their width", () => {
  for (const file of ["../app/research/pro-experience/screen.tsx", "../app/research/radar/screen.tsx", "../app/research/notebook/screen.tsx"]) {
    const screen = read(file);
    assert.doesNotMatch(screen, /showTools=\{false\}/, file);
    assert.match(screen, /sidebarFrom1024>/, file);
  }
  assert.equal((read("../app/research/pro-experience/screen.tsx").match(/sidebarFrom1024>/g) ?? []).length, 2, "the list and every sample page");
  const shell = read("../app/research/research-tool-shell.tsx");
  assert.match(shell, /sidebarFrom1024 \? ` \$\{styles\.sidebarFrom1024\}` : ""/);
  const tools = read("../app/research/research-tools.module.css");
  assert.match(tools, /@media\(min-width:1024px\)\{\.sidebarFrom1024\{display:grid;grid-template-columns:256px minmax\(0,1fr\)/);
  assert.match(tools, /\.sidebarFrom1024>\.toolSidebar\{display:block;position:sticky/);
  assert.match(tools, /@media\(min-width:1100px\)\{\.withSidebar\{/, "the other pages are unchanged");
  const tour = read("../app/research/pro-experience/styles.module.css");
  assert.match(tour, /^\.page\{max-width:430px;margin:0 auto;/m, "phones keep the 430px column");
  const pc = desktop(tour);
  assert.match(pc, /\.page\{max-width:none;/);
  assert.match(pc, /\.listLayout\{display:grid;grid-template-columns:minmax\(0,1fr\) 300px;/);
  assert.match(pc, /\.list\{display:grid;grid-template-columns:repeat\(2,minmax\(0,1fr\)\);/);
  assert.match(pc, /\.row\{flex:1;[^}]*border:1px solid #4a3d1c;/, "gold-leaning frame, equal heights in a row");
});

test("PRO feature tour: today's cards, order and lines; the video pill stays; the sign-up on the right; the sample's gold button on the top row", () => {
  const screen = read("../app/research/pro-experience/screen.tsx");
  assert.match(screen, /<ul className=\{styles\.list\}>\{proFeatures\.map\(feature =>/);
  assert.match(screen, /feature\.id === VIDEO_FEATURE && <span className=\{styles\.videoPill\}>/);
  assert.match(screen, /<\/div><JoinPanel ja=\{ja\} \/><\/div>/);
  assert.match(screen, /<ProTag tone="plain" \/><span className=\{styles\.titleEnd\}><JoinButton ja=\{ja\} \/><\/span>/);
});

test("Financial Radar: genres as one row of chips on a computer, chart left and ranking right with level bottoms", () => {
  const picker = read("../app/research/radar/genre-picker.tsx");
  assert.match(picker, /radarGenres\.map\(genre => <button type="button" key=\{genre\.id\} aria-pressed=\{genre\.id === value\}/);
  const pickerCss = read("../app/research/radar/genre-picker.module.css");
  assert.match(pickerCss, /^\.chips \{ display: none; \}/m, "phones keep the wheel");
  assert.match(desktop(pickerCss), /\.card \{ display: none; \}/);
  assert.match(desktop(pickerCss), /\.chips \{ display: flex;[^}]*overflow-x: auto;/, "slides sideways only when it does not fit");
  const screen = read("../app/research/radar/screen.tsx");
  assert.match(screen, /: <div className=\{styles\.columns\}>/);
  assert.match(screen, /<LockedRanking asOf=\{radar\.asOf\} lang=\{lang\} \/>\}\n\s*<\/div>\}/, "FREE keeps today's PRO notice on the right");
  const css = desktop(read("../app/research/radar/radar.module.css"));
  assert.match(css, /\.columns \{ display: grid; grid-template-columns: minmax\(0, 1\.35fr\) minmax\(0, 1fr\); gap: 20px; align-items: stretch; \}/);
  // Owner pack pro-samples-pc2-1201, section 4: the whole ranking shows and moves with the page; no scrolling inside its frame.
  assert.doesNotMatch(css, /\.ranking[^{]*\{[^}]*(contain: size|overflow-y|max-height)/, "the ranking does not scroll inside its frame");
  const sample = desktop(read("../app/research/pro-experience/samples/samples.module.css"));
  assert.match(sample, /\.radar\{display:grid;grid-template-columns:minmax\(0,1\.35fr\) minmax\(0,1fr\)/, "the tour's radar sample takes the same layout");
  assert.doesNotMatch(sample, /\.rankingWrap\{[^}]*(contain:size|overflow-y|max-height)/, "nor in the tour's sample");
});

test("銘柄手帳 on a computer: week row with words, 今週の値動き on the left (each stock's %, FREE too since Dec 2), entries on the right", () => {
  const screen = read("../app/research/notebook/screen.tsx");
  assert.match(screen, /‹<span className=\{styles\.weekWord\} aria-hidden="true">\{t\("前の週", "Previous week"\)\}<\/span>/);
  assert.match(screen, /<span className=\{styles\.weekWord\} aria-hidden="true">\{t\("次の週", "Next week"\)\}<\/span>›/);
  // No Sunday phone-notice line any more: 銘柄手帳 has no notification (owner, Dec 2).
  assert.match(screen, /<div className=\{styles\.side\}>[\s\S]*<WeekMoves [\s\S]*<div className=\{styles\.entries\}><StockNotebook /);
  const empty = read("../app/research/notebook/empty-notebook.tsx");
  assert.doesNotMatch(empty, /日曜日の夜に、今週のまとめをスマホへ通知/);
  const css = desktop(read("../app/research/notebook/screen.module.css"));
  assert.match(css, /\.columns \{ display:grid; grid-template-columns:300px minmax\(0,1fr\); gap:20px; align-items:stretch; \}/);
  assert.doesNotMatch(css, /Notice/);
  const moves = read("../app/research/notebook/week-moves.tsx");
  // The % list is drawn from `rows`, which every reader now has (owner, Dec 2: the notebook is all FREE).
  assert.match(moves, /const rows = shown\?\.ranked;/);
  assert.match(moves, /\{rows && <>\{counts\(styles\.deskOnly\)\}<ul className=\{styles\.moveList\}>/);
  assert.doesNotMatch(moves, /PRO版は、どの銘柄が何％動いたかまで見られます。/);
  const movesCss = read("../app/research/notebook/week-moves.module.css");
  assert.match(movesCss, /^\.deskTitle, \.deskOnly, \.moveList \{ display:none; \}/m, "phones keep the tiles");
  assert.match(desktop(movesCss), /\.phoneOnly \{ display:none; \}/);
  const book = read("../app/research/notebook/stock-notebook.tsx");
  assert.match(book, /<span className=\{styles\.deskDate\}>\{monthDay\(entry\.at, lang\)\} <\/span>\{clock\(entry\.at, lang\)\}/);
  const bookCss = desktop(read("../app/research/notebook/stock-notebook.module.css"));
  for (const [chip, order] of [["all", 1], ["news", 2], ["earnings", 3], ["targets", 4]]) assert.match(bookCss, new RegExp(`\\.chips button\\[data-chip=${chip}\\] \\{ order:${order}; \\}`));
  assert.match(bookCss, /\.day h3 \{ display:none; \}/);
  assert.doesNotMatch(bookCss, /text-overflow:ellipsis/, "headlines are never cut");
});

test("empty 銘柄手帳 on a computer: the eight quick-add stocks go to the first list; the wide button stays on phones only", () => {
  const empty = read("../app/research/notebook/empty-notebook.tsx");
  assert.match(empty, /emptyWatchlistSuggestions\.map\(ticker => <button key=\{ticker\} type="button" disabled=\{disabled\} onClick=\{\(\) => onAdd\(ticker\)\}>＋\{ticker\}<\/button>\)/);
  assert.match(empty, /`押すと、\$\{listLabel\}に追加されます`/);
  assert.match(empty, /＋ \{t\("ウォッチリストを開く", "Open your watchlist"\)\}/);
  assert.doesNotMatch(empty, /SundayNotice/);
  assert.match(read("../app/research/watchlist/empty-watchlist.tsx"), /emptyWatchlistSuggestions = \["NVDA", "MU", "AMD", "AVGO", "NBIS", "GOOGL", "SNDK", "META"\]/);
  const css = read("../app/research/notebook/screen.module.css");
  assert.match(css, /^\.weekWord, \.emptySide \{ display:none; \}/m);
  assert.match(desktop(css), /\.add \{ display:none; \}/);
  assert.match(desktop(css), /\.starterChips \{ display:grid; grid-template-columns:repeat\(4,minmax\(0,1fr\)\);/);
  const screen = read("../app/research/notebook/screen.tsx");
  assert.match(screen, /update\(current => addFavoriteToList\(current, watchlistSlots\(current\.lists\)\[0\]\.id, ticker\)\)/);
  // What that update does: a fresh device gets the stock on マイリスト1.
  const fresh = { lists: [{ id: "default", name: "", tickers: [] }], names: {} };
  const next = addFavoriteToList(fresh, watchlistSlots(fresh.lists)[0].id, "NVDA");
  assert.deepEqual(next.lists[0].tickers, ["NVDA"]);
  assert.equal(addFavoriteToList(next, watchlistSlots(next.lists)[0].id, "NVDA"), next, "a second press changes nothing");
});
