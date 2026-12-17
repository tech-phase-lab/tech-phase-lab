// Owner pack pro-samples-pc2-1201: the PRO feature tour's samples on a computer (1024px and wider); phones unchanged.
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import test from "node:test";
import jsxRuntime from "react/jsx-runtime";
import React from "react";
import { renderToStaticMarkup } from "react-dom/server";
import ts from "typescript";
import { earningsOnlyProviders, providers } from "../lib/research/intake.ts";

const read = path => readFileSync(new URL(path, import.meta.url), "utf8");
const SAMPLES = "../app/research/pro-experience/samples/";
const desktop = css => { const at = css.indexOf("@media (min-width:1024px)"); assert.ok(at >= 0); return css.slice(at); };
const phone = css => css.slice(0, css.indexOf("@media (min-width:1024px)"));
const load = (path, modules) => {
  const source = ts.transpileModule(read(path), { compilerOptions: { jsx: ts.JsxEmit.ReactJSX, module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022 } }).outputText;
  const target = { exports: {} };
  new Function("require", "module", "exports", source)(id => {
    if (id === "react/jsx-runtime") return jsxRuntime;
    if (id.endsWith(".css")) return { default: new Proxy({}, { get: (_, key) => String(key) }) };
    if (id in modules) return modules[id];
    throw new Error(`unexpected import ${id}`);
  }, target, target.exports);
  return target.exports;
};
const icons = load("../app/research/notification-icons.tsx", {});
const side = load("../app/research/pro-experience/phone-alerts-side.tsx", { "@/lib/research/intake": { providers, earningsOnlyProviders }, "../notification-icons": icons, "../../keep-tail": load("../app/keep-tail.tsx", { react: React }) });

test("phone notifications: beside the video, the real settings' PRO alerts with the same names, lines and icons, in the same order", () => {
  const view = read("../app/research/notification-page-view.tsx");
  const counts = { "${monitored.length + tracked.length}": providers.length + earningsOnlyProviders.length, "${monitored.length}": providers.length, "${tracked.length}": earningsOnlyProviders.length };
  const fill = text => Object.entries(counts).reduce((out, [key, value]) => out.split(key).join(String(value)), text);
  const rows = [...view.matchAll(/row\(icons\.(\w+), t\("([^"]+)", "([^"]+)"\), t\((["`])(.*?)\4, (["`])(.*?)\6\)/g)]
    .map(m => ({ icon: m[1], ja: m[2], en: m[3], descJa: fill(m[5]), descEn: fill(m[7]) }))
    // RESOLUTE (a separate purchase), 価格通知 (only while the monitor delivers it) and the owner's 週刊の下書き are not PRO's list.
    .filter(row => !["anchor", "price", "pencil"].includes(row.icon));
  assert.equal(rows.length, 7);
  assert.deepEqual(side.PHONE_ALERT_ITEMS, rows);
  assert.equal(side.PHONE_ALERT_ITEMS[1].descJa, "監視22銘柄と追跡28社、計50社を網羅");
  for (const ja of [true, false]) {
    const html = renderToStaticMarkup(React.createElement(side.default, { ja }));
    assert.match(html, ja ? /<h2 class="sideTitle">大事な動きを、スマホにお知らせ<\/h2><p class="sideLead">受け取りたい通知だけ選べます。<\/p>/
      : /<h2 class="sideTitle">Important moves, straight to your phone<\/h2><p class="sideLead">Pick only the alerts you want\.<\/p>/);
    assert.equal((html.match(/class="alertItem"/g) ?? []).length, 7);
    assert.equal((html.match(/<svg /g) ?? []).length, 7, "each row has its line icon");
  }
  const screen = read("../app/research/pro-experience/screen.tsx");
  assert.match(screen, /<\/div>\n\s*\{feature\.id === VIDEO_FEATURE && <PhoneAlertsSide ja=\{ja\} \/>\}\n\s*<\/figure>/);
  const css = read("../app/research/pro-experience/styles.module.css");
  assert.match(phone(css), /\.videoSide\{display:none\}/, "phones: the video alone, as before");
  const pc = desktop(css);
  // wrap-fix-1208: the right column is up to 448px (so the English heading fits on one line) and narrows with the screen.
  assert.match(pc, /\.videoFigure\{display:grid;grid-template-columns:min\(360px,calc\(70svh \* 720 \/ 1566\)\) minmax\(0,448px\);gap:48px;justify-content:center;align-items:start;/);
  assert.match(pc, /\.alertIcon\{[^}]*width:30px;height:30px;[^}]*border-radius:8px;[^}]*color:#e3c47e/);
  assert.match(pc, /\.alertItem\{[^}]*border-bottom:1px solid/);
});

test("US portfolio: heading, line, three steps and the same button beside the image on a computer; phones keep the one line", () => {
  const ui = read(`${SAMPLES}us-portfolio.tsx`);
  assert.match(ui, /"スクショを選ぶだけで登録" : "Add holdings from one screenshot"/);
  assert.match(ui, /"証券アプリの保有銘柄の画面を撮って選ぶと、銘柄と株数を読み取って一覧にします。"/);
  assert.match(ui, /"Upload a screenshot of your holdings from your brokerage app\. We'll read the tickers and share counts and list them for you\."/);
  for (const [ja, en] of [["証券アプリの保有銘柄を撮る", "Screenshot your holdings"], ["Tech Phaseで画像を選ぶ", "Pick the image in Tech Phase"], ["読み取った内容を確かめて登録", "Check what we read and save"]])
    assert.match(ui, new RegExp(`\\{ ja: "${ja}", en: "${en}" \\}`));
  // Order on the right: heading, line, steps, (phone-only line), the existing button with its existing action.
  assert.match(ui, /shotTitle[\s\S]*shotLead[\s\S]*shotSteps[\s\S]*shotPhone[\s\S]*<button type="button" className=\{styles\.tryButton\} onClick=\{start\}/);
  const css = read(`${SAMPLES}samples.module.css`);
  assert.match(phone(css), /\.shotSide \.shotTitle,\.shotSide \.shotLead,\.shotSteps\{display:none\}/);
  const pc = desktop(css);
  assert.match(pc, /\.shot\{grid-template-columns:340px 440px;gap:48px;justify-content:center;align-items:start\}/);
  assert.match(pc, /\.shotSide \.shotPhone\{display:none\}/);
  assert.match(pc, /\.shotSteps li span\{[^}]*border:1\.5px solid #8fe3c0;border-radius:50%/);
});

test("22 tracked stocks on a computer: picker frame, price card ~400px and the monitor level, the deep dive full width", () => {
  const ui = read(`${SAMPLES}watch-22.tsx`);
  assert.match(ui, /<div className=\{styles\.pickBox\}>[\s\S]*<ul className=\{styles\.otherLine\} data-pc-only[\s\S]*<\/div>\n\s*<div className=\{styles\.watchTop\}>/);
  assert.match(ui, /sample=\{\{ items: dive\.top\.news, checkedAt: CHECKED_AT \}\} openOnComputer \/>/);
  const css = read(`${SAMPLES}samples.module.css`);
  assert.match(css, /^\.pickBox\{display:contents\}$/m, "phones: no new box");
  assert.match(css, /^\.otherLine\{display:none\}$/m);
  const pc = desktop(css);
  assert.match(pc, /\.pickBox \.listToggle,\.pickBox \.otherList\{display:none\}/);
  assert.match(pc, /\.watchTop\{display:grid;grid-template-columns:400px minmax\(0,1fr\);[^}]*align-items:stretch/);
  assert.match(pc, /\.watchTop>:first-child\{grid-column:1;grid-row:1;/);
  assert.match(pc, /\.watchTop>:nth-child\(3\)\{grid-column:2;grid-row:1;/, "card and monitor share one row: tops and bottoms level");
  const activity = read("../app/research/companies/company-activity.tsx");
  assert.match(activity, /if \(openOnComputer && typeof window\.matchMedia === "function" && window\.matchMedia\("\(min-width:1024px\)"\)\.matches\) setOpen\(true\);/);
});

test("Whale Tracks buybacks: no gold frame; every row is the same plain card, the amount stays gold", () => {
  const screen = read("../app/research/whales/screen.tsx");
  assert.doesNotMatch(screen, /goldCard/);
  // Dec 17: a DART row (SK hynix, Samsung) links to its filing; every row keeps the same plain card.
  assert.match(screen, /<StockRowLink href=\{row\.url \?\? stockHref\(row\.ticker\)\} external=\{row\.url !== undefined\} className=\{styles\.card\} title=\{buybackTitle\(row, ja\)\}>\n\s*<StockLogo ticker=\{row\.ticker\} className=\{styles\.logo\} full \/>\n\s*<span className=\{styles\.names\}>\n\s*<b className=\{styles\.ticker\}>\{row\.ticker\}<\/b>\n\s*<span className=\{styles\.company\}>\{buybackLine\(row, ja\)\}/);
  const css = read("../app/research/whales/whales.module.css");
  assert.doesNotMatch(css, /goldCard/);
  assert.match(css, /\.stack \.amount \{ margin:0; font-size:17px; color:var\(--gold\); \}/);
});

test("phone alerts: the one-line text under the video is hidden on PC (owner 12/01), kept on phones", async () => {
  const { readFile } = await import("node:fs/promises");
  const screen = await readFile(new URL("../app/research/pro-experience/screen.tsx", import.meta.url), "utf8");
  const css = await readFile(new URL("../app/research/pro-experience/styles.module.css", import.meta.url), "utf8");
  assert.match(screen, /feature\.id === VIDEO_FEATURE \? `\$\{styles\.text\} \$\{styles\.mobileOnlyText\}`/);
  const pc = css.slice(css.lastIndexOf("@media (min-width:1024px)"));
  assert.match(pc, /\.mobileOnlyText\{display:none\}/);
  assert.doesNotMatch(css.slice(0, css.indexOf("@media")), /\.mobileOnlyText/);
});
