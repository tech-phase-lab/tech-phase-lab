// Owner, Dec 14 (launch check): the 監視22銘柄 stock page, the 決算・経済指標カレンダー and the スマホ通知 settings.
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { createRequire } from "node:module";
import test from "node:test";
import { JSDOM } from "jsdom";
import ts from "typescript";
import * as displayTime from "../lib/research/display-time.ts";
import { OWNER_ACCOUNT_ID, PRODUCTION_OWNER_ACCOUNT_ID } from "../lib/membership/entitlements.ts";
import * as proAccess from "../lib/membership/pro-access.ts";

const dom = new JSDOM("<!doctype html><html><body></body></html>", { pretendToBeVisual: true, url: "https://techphase.app/research/companies/NVDA" });
for (const key of ["window", "document", "navigator", "Node", "HTMLElement", "Element", "Event", "MouseEvent"]) Object.defineProperty(globalThis, key, { configurable: true, value: dom.window[key] });
globalThis.IS_REACT_ACT_ENVIRONMENT = true;
const require = createRequire(import.meta.url);
const React = require("react");
const { act } = React;
const { createRoot } = require("react-dom/client");
const h = React.createElement;
const read = path => readFileSync(new URL(`../${path}`, import.meta.url), "utf8");
function load(path, stubs = {}) {
  const out = ts.transpileModule(read(path), { compilerOptions: { module: ts.ModuleKind.CommonJS, jsx: ts.JsxEmit.ReactJSX, target: ts.ScriptTarget.ES2022 } }).outputText;
  const mod = { exports: {} };
  new Function("require", "module", "exports", out)(id => id.endsWith(".module.css") ? { default: new Proxy({}, { get: (_, key) => String(key) }) } : id in stubs ? stubs[id] : require(id), mod, mod.exports);
  return mod.exports;
}
async function mount(element) {
  const container = document.createElement("div");
  document.body.append(container);
  const root = createRoot(container);
  await act(async () => { root.render(element); });
  return { container, done: async () => { await act(async () => root.unmount()); container.remove(); } };
}
const copy = (ja, en) => ({ ja, en });
const analysis = (kind, subject, headline) => ({
  id: "0123456789abcdef", kind, subject, sourceUrl: "https://example.com/release", sourceTitle: "Release", publishedAt: "2026-11-20T00:00:00Z", releasedAt: null,
  headline, summary: copy("売上高は1,158億ドルでした。", "Revenue was $115.8B."), sections: [{ ...copy("本文", "Body"), heading: copy("見出し", "Heading") }],
  scenarios: [], unknowns: [copy("まだ分からない点", "Not known yet")], next: [copy("次に見る点", "Next check")], points: [], watch: null,
});
async function panel(props, item) {
  const Panel = load("app/research/deep-analysis-panel.tsx", {
    "./identity-provider": { useIdentitySignedIn: () => true },
    "./member-display-provider": { useOwnerAccount: () => false },
    "./pro-overlay": { default: () => null },
    "./market-reaction-view": { default: () => null },
    "@/lib/research/display-time": displayTime,
  }).default;
  const realFetch = globalThis.fetch;
  globalThis.fetch = async () => new Response(JSON.stringify({ items: [item] }), { status: 200 });
  try {
    const view = await mount(h(Panel, props));
    await act(async () => { await new Promise(resolve => setTimeout(resolve, 20)); });
    return view;
  } finally { globalThis.fetch = realFetch; }
}

test("A1 stock page: price card, then the news monitor, then the one deep-dive section with the PRO analysis inside it", () => {
  // Cause of the regression: the analysis was drawn by the news monitor component (CompanyActivity) itself, above the monitor, since it was
  // added; the Dec 6 move (ce15099e9f) changed only the calendar's economic results panel.
  const activity = read("app/research/companies/company-activity.tsx");
  assert.doesNotMatch(activity, /DeepAnalysisPanel|deep-analysis-panel/);
  const page = read("app/research/companies/company-watch.tsx");
  const quote = page.indexOf("<QuoteCard"), monitor = page.indexOf("<CompanyActivity"), dive = page.indexOf("{dive?<DiveEarnings");
  assert.ok(quote > 0 && quote < monitor && monitor < dive, "price card → news monitor → deep dive");
  assert.equal(page.match(/<DeepAnalysisPanel /g).length, 2, "one per page shape (reviewed dive or legacy cards), never both");
  for (const use of page.match(/<DeepAnalysisPanel [^>]*>/g)) assert.match(use, / embedded\/>$/);
  assert.match(page, /analysis=\{analysis\}\/>/);
  const earningsDive = read("app/research/companies/earnings-dive.tsx");
  assert.match(earningsDive, /\{analysis\}\n  <\/section>;\n\}$/m, "the analysis closes the deep-dive section");
  assert.match(earningsDive, /<p className=\{styles\.checking\} role="status">\{ja \? "準備中" : "Coming soon"\}<\/p>\{analysis\}<\/section>;/);
  const mu = read("app/research/companies/mu-watch.tsx");
  assert.ok(mu.indexOf("<CompanyActivity") < mu.indexOf("<EarningsDive"));
  assert.match(mu, /<EarningsDive [^\n]*analysis=\{<DeepAnalysisPanel lang=\{lang\} ticker="MU" kind="earnings" embedded(?: ownerDraft)?\/>\}\/>/);
  // The PRO tour's sample draws no analysis.
  assert.doesNotMatch(read("app/research/pro-experience/samples/watch-22.tsx"), /DeepAnalysisPanel|analysis=/);
});

test("A1 embedded analysis: no second deep-dive heading and no repeated 何が変わったか", async () => {
  const view = await panel({ lang: "ja", ticker: "NVDA", kind: "earnings", embedded: true }, analysis("earnings", "NVDA", copy("問い", "Question")));
  try {
    const text = view.container.textContent;
    assert.ok(view.container.querySelector("[data-deep-analysis] article"));
    assert.doesNotMatch(text, /決算の深掘り分析|PRO|何が変わったか|1,158億ドル/);
    assert.match(text, /見出し本文/);
  } finally { await view.done(); }
});

test("A1/B7/B8: indicator fallback headline reads 「この指標の要点」 and 「分からないこと」 is not shown", async () => {
  const indicator = await panel({ lang: "ja", kind: "indicator" }, analysis("indicator", "U.S. CPI", copy("この決算の要点", "Key points of this release")));
  try {
    const text = indicator.container.textContent;
    assert.match(text, /この指標の要点/);
    assert.doesNotMatch(text, /この決算の要点|わからないこと|分からないこと|まだ分からない点/);
  } finally { await indicator.done(); }
  const english = await panel({ lang: "en", kind: "indicator" }, analysis("indicator", "U.S. CPI", copy("この決算の要点", "Key points of this release")));
  try {
    assert.match(english.container.textContent, /Key points of this release/);
    assert.doesNotMatch(english.container.textContent, /What we cannot tell yet|Not known yet/);
  } finally { await english.done(); }
  const earnings = await panel({ lang: "ja", ticker: "NVDA", kind: "earnings", embedded: true }, analysis("earnings", "NVDA", copy("この決算の要点", "Key points of this release")));
  try { assert.match(earnings.container.textContent, /この決算の要点/); } finally { await earnings.done(); }
});

test("A2–A4: 直近決算 and the outlook tile say only what is needed; the tile figures keep a normal comma", () => {
  const nvda = JSON.parse(read("lib/research/dives/NVDA.json"));
  assert.equal(nvda.tiles[2].note.ja, "次期見通し 71〜72%");
  const earningsDive = read("app/research/companies/earnings-dive.tsx");
  assert.doesNotMatch(earningsDive, /会社見通し|\(売上\)|COMPANY_OUTLOOK/);
  assert.match(earningsDive, /unit: ja \? diveUnit\(currency, lang\) : "", note: outlookNote\?\.\[lang\] \?\? ""/);
  assert.doesNotMatch(read("lib/research/dives/NVDA.json"), /，/, "ASCII comma");
  const css = read("app/research/companies/earnings-dive.module.css");
  for (const rule of [".tiles strong{"]) {
    const body = css.slice(css.indexOf(rule), css.indexOf("}", css.indexOf(rule)));
    assert.match(body, /var\(--font-geist-sans\)[^;]*;font-variant-numeric:tabular-nums/, rule);
    assert.doesNotMatch(body, /geist-mono/, rule);
  }
});

test("A5: the guidance-method original and 資料・更新について sit side by side on one row", () => {
  const page = read("app/research/companies/company-watch.tsx");
  assert.match(page, /<div className=\{styles\.folds\}>\n  \{paid&&view\.labels\.guidanceNote&&ja&&view\.labels\.guidanceNoteJa&&<details className=\{styles\.sources\}><summary>算出方法の英語原文<\/summary>/);
  assert.match(page, /<\/details>\n  <\/div>\n <\/>;/);
  const css = read("app/research/companies/mu-watch.module.css");
  assert.match(css, /\.folds\{display:flex;flex-wrap:wrap;/);
  assert.match(css, /\.folds>\.sources\{flex:1 1 0;min-width:0;/);
});

test("B6: 決算の追跡対象 opens upward, above its toggle, which keeps its place on the screen", () => {
  const calendar = read("app/research/calendar/event-calendar.tsx");
  assert.doesNotMatch(calendar, /<details className=\{calendarStyles\.coverage\}>/);
  const fold = calendar.slice(calendar.indexOf("function CoverageFold"));
  assert.ok(fold.indexOf("calendarStyles.coverageList") < fold.indexOf("calendarStyles.coverageToggle"), "the list is above the toggle");
  assert.match(fold, /window\.scrollBy\(0, toggle\.current\.getBoundingClientRect\(\)\.top - top\)/);
  assert.match(fold, /aria-expanded=\{open\}/);
});

test("operator access: both owner accounts still open the PRO stock page that carries the deep dive", () => {
  for (const userId of [OWNER_ACCOUNT_ID, PRODUCTION_OWNER_ACCOUNT_ID]) assert.equal(proAccess.proPageAllowed({ status: "signed-in", plan: "free", userId }), true);
});

test("C: スマホ通知の「決算の対象」 opens its sheet on the page's body, above the header and the bottom bar", async () => {
  const View = load("app/research/notification-page-view.tsx", {
    "@/lib/research/intake": { providers: [{ ticker: "NVDA" }], earningsOnlyProviders: [{ ticker: "ARM" }] },
    "@/lib/research/home-install": { SHOW_EVENT: "x", installContext: () => "none", isStandalone: () => false },
    "@/lib/research/quiet-hours": require("../lib/research/quiet-hours.ts"),
    "./notification-icons": { icons: new Proxy({}, { get: () => null }) },
  }).default;
  const props = { lang: "ja", label: "", busy: false, starting: false, usable: true, message: "", testSent: false, received: false,
    prefs: null, prefsState: "ready", prefsMessage: "", access: { pro: true, resolute: false }, onPrefs() {}, onToggle() {}, onDisable() {}, onTest() {}, onRetry() {}, onStatus() {}, onReceived() {} };
  for (const state of ["on", "off"]) {
    const view = await mount(h(View, { ...props, state, hasSubscription: state === "on" }));
    try {
      const row = [...view.container.querySelectorAll("button")].find(button => button.textContent.includes("決算の対象"));
      assert.ok(row && !row.disabled, state);
      await act(async () => { row.dispatchEvent(new dom.window.MouseEvent("click", { bubbles: true })); });
      const sheet = document.body.querySelector(":scope > .scrim [role=dialog]");
      assert.ok(sheet, `${state}: the sheet is drawn on the body`);
      assert.match(sheet.textContent, /決算を通知する50社/);
      assert.match(sheet.textContent, /NVDA/);
      await act(async () => { sheet.querySelector("button").dispatchEvent(new dom.window.MouseEvent("click", { bubbles: true })); });
      assert.equal(document.body.querySelector(".scrim"), null, "閉じる closes it");
    } finally { await view.done(); }
  }
  const css = read("app/research/notification-page.module.css");
  assert.match(css, /\.scrim \{ --gold:#d9b56a;[^}]*z-index:130;/);
  assert.match(css, /\.scroll \{ min-height:0; \}/);
});

test("Dec 15: the deep dive's own figures stay under 結論 with their units attached; a range takes two lines", async () => {
  const dive = read("app/research/companies/earnings-dive.tsx");
  const take = dive.slice(dive.indexOf('id="dive-takeaway"'), dive.indexOf("</section>}", dive.indexOf('id="dive-takeaway"')));
  assert.match(take, /<div className=\{styles\.tiles\} style=\{tilesStyle\}>/);
  assert.match(take, /<strong><TileValue value=\{tile\.value\} unit=\{tile\.unit\} \/><\/strong><\/div>\)\}<\/div>\n      <TileNotes tiles=\{tiles\} toned \/>/);
  assert.match(dive, /<b>\{piece\}\{index === pieces\.length - 1 && unit && <small>\{unit\}<\/small>\}<\/b>/);
  assert.match(dive, /range && index === pieces\.length - 1 \? <br \/> : <wbr \/>/);
  assert.match(read("app/research/companies/earnings-dive.module.css"), /\.barHead b\{font:700 15px var\(--font-geist-mono\)/);
});

test("Dec 15: the tile notes stand under the tiles, each on its own line, whole and named by its tile, with no separator", () => {
  const dive = read("app/research/companies/earnings-dive.tsx");
  assert.match(dive, /\{shown\.map\(tile => <span key=\{tile\.label\} className=\{toned && tile\.tone \? styles\[`t_\$\{tile\.tone\}`\] : undefined\}>\{tile\.label\} \{tile\.note\}<\/span>\)\}<\/p>/);
  assert.doesNotMatch(dive, /<em/);
  assert.match(read("app/research/companies/earnings-dive.module.css"), /\.tileNotes span\{display:block;white-space:nowrap\}/);
});

test("Dec 18: the MU draft with the prepared remarks shows below the published analysis to the owner only; a member never asks for it", async () => {
  for (const owner of [false, true]) {
    const Panel = load("app/research/deep-analysis-panel.tsx", {
      "./identity-provider": { useIdentitySignedIn: () => true },
      "./member-display-provider": { useOwnerAccount: () => owner },
      "./pro-overlay": { default: () => null },
      "./market-reaction-view": { default: () => null },
      "@/lib/research/display-time": displayTime,
    }).default;
    const realFetch = globalThis.fetch, asked = [];
    globalThis.fetch = async url => {
      asked.push(String(url));
      const item = String(url).includes("deep-analysis-draft")
        ? { ...analysis("earnings", "MU", copy("下書きの問い", "Draft question")), id: "fedcba9876543210", draft: true, remarksUrl: null }
        : analysis("earnings", "MU", copy("公開の問い", "Published question"));
      return new Response(JSON.stringify({ items: [item] }), { status: 200 });
    };
    try {
      const view = await mount(h(Panel, { lang: "ja", ticker: "MU", kind: "earnings", embedded: true, ownerDraft: true }));
      await act(async () => { await new Promise(resolve => setTimeout(resolve, 20)); });
      try {
        const text = view.container.textContent;
        assert.match(text, /公開の問い/);
        assert.equal(asked.some(url => url.includes("deep-analysis-draft")), owner);
        assert.equal(/下書き（説明原稿あり）[\s\S]*下書きの問い/.test(text), owner);
        if (owner) assert.ok(text.indexOf("公開の問い") < text.indexOf("下書き（説明原稿あり）"), "below the published analysis");
      } finally { await view.done(); }
    } finally { globalThis.fetch = realFetch; }
  }
});
