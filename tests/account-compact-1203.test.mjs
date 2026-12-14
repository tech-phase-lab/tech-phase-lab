// Owner pack account-compact-1203: one-line 2-step nudge, a compact PRO card on the account page, the full sign-up card on /research/pro.
import { legalModule } from "./support-legal-modules.mjs";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { createRequire } from "node:module";
import test from "node:test";
import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import ts from "typescript";

const require = createRequire(import.meta.url);
const read = path => readFileSync(new URL(path, import.meta.url), "utf8");
function load(path, stubs = {}) {
  const out = ts.transpileModule(read(path), { compilerOptions: { module: ts.ModuleKind.CommonJS, jsx: ts.JsxEmit.ReactJSX, target: ts.ScriptTarget.ES2022 } }).outputText;
  const mod = { exports: {} };
  new Function("require", "module", "exports", out)(id => id.endsWith(".module.css") ? { default: new Proxy({}, { get: (_, key) => String(key) }) } : id in stubs ? stubs[id] : legalModule(id) ?? require(id), mod, mod.exports);
  return mod.exports;
}
const displayTime = { "@/lib/research/display-time": require("../lib/research/display-time.ts") };
const data = load("../app/research/account/account-data.ts", displayTime);
const billingData = load("../app/research/account/billing/billing-data.ts", displayTime);
const avatars = load("../app/research/account/avatars.ts");
const link = { default: ({ children, prefetch: _prefetch, ...props }) => createElement("a", props, children) };
const sheets = load("../app/research/account/account-sheets.tsx", {
  "next/link": link, "./avatars": avatars, "./account-data": data, "./billing/billing-data": billingData,
  "@/lib/membership/paypal-sdk": {}, "@/lib/membership/billing-client": { billingRequest: async () => { throw Error("not called"); }, sandboxApproval: () => "" },
});

function render({ ja = true, view, member = {} }) {
  const react = require("react");
  const mod = load("../app/research/account/account-view.tsx", {
    react: { ...react, useEffect: () => {}, useCallback: fn => fn },
    "next/link": link, "next/navigation": { useRouter: () => ({ replace: () => {} }) }, "@clerk/nextjs": { useClerk: () => ({}) },
    "../identity-provider": { useIdentityRefresh: () => () => {} }, "../member-display-provider": { forgetMemberHint: () => {} },
    "./crown": { default: () => null }, "./copy-button": { default: () => null }, "../phrases": { default: ({ text }) => text }, "./avatars": avatars, "./account-sheets": sheets, "./account-data": data, "./billing/billing-data": billingData,
    "../pro-offer-card": { default: () => createElement("div", { "data-offer": "" }) }, "../plan-cards": { ProFeatures: () => null, FreeCard: () => createElement("div", { "data-free-card": "" }) },
  });
  return renderToStaticMarkup(createElement(mod.default, { ja, view, member: { status: "signed-in", plan: "free", isAdmin: false, ownerMode: false, testing: false, canTest: false, ...member }, billingAvailable: true, upgradeFirst: false, onRecheck: () => {} }));
}

test("account page: a compact PRO card (crown, price, two ◆ lines, gold 「PROの内容を見る」 → /research/pro) instead of the sign-up card", () => {
  const ja = render({});
  assert.match(ja, /data-pro-compact=""/);
  assert.doesNotMatch(ja, /data-offer=""/);
  assert.match(ja, /TECH PHASE PRO<\/span><span class="proMiniPrice">2,980円<small>\/月<\/small>/);
  assert.match(ja, /決算リサーチ ◆ 連関マップ ◆ テーマランキング<br\/>トレジャーハント ◆ クジラの足あと ◆ 銘柄比較など/);
  assert.match(ja, /class="btn gbt proMiniGo" href="\/research\/pro">PROの内容を見る</);
  const en = render({ ja: false });
  assert.match(en, /\$20<small>\/mo<\/small>/);
  assert.match(en, /Stock comparison and more/);
  assert.match(en, /href="\/research\/pro">Explore PRO</);
});

test("/research/pro: the full sign-up card (unchanged component) for FREE members and for the owner", () => {
  assert.match(render({ view: "pro" }), /data-offer=""/);
  assert.doesNotMatch(render({ view: "pro" }), /data-pro-compact|RESOLUTE<\/div>/);
  // Operator access: the owner always reaches the PRO page's card.
  const owner = render({ view: "pro", member: { ownerMode: true, isAdmin: true, plan: "pro" } });
  assert.match(owner, /Tech Phase PRO<\/h1>/);
  assert.doesNotMatch(owner, /data-pro-compact/);
});

test("2-step nudge: one line each, mint 「設定する」 and ×, no wrapping", () => {
  const view = read("../app/research/account/account-view.tsx");
  assert.match(view, /<b>\{t\("2段階認証の設定", "Two-step verification"\)\}<\/b><span>\{t\("不正ログインを防げます", "Stop unauthorized sign-ins"\)\}<\/span>/);
  assert.match(view, /className=\{styles\.nudgeGo\} href="\/research\/account\/security">\{t\("設定する", "Set up"\)\}/);
  const css = read("../app/research/account/account.module.css");
  assert.match(css, /\.page \.nudgeText b,\.page \.nudgeText span\{white-space:nowrap/);
  assert.match(css, /\.page \.nudgeGo\{flex:none;white-space:nowrap;[^}]*background:#9bdec6/);
});

test("old ?upgrade=1 links, the header PRO buttons and billing's 「PROの内容を見る」 open /research/pro", async () => {
  let to = null;
  const page = load("../app/research/account/page.tsx", { "@/lib/site-indexing": { privatePageRobots: () => ({}) }, "next/navigation": { redirect: url => { to = url; throw Error("redirect"); } }, "./render": { renderAccount: view => view } });
  await assert.rejects(page.default({ searchParams: Promise.resolve({ upgrade: "1", currency: "JPY", period: "year", pay: "card" }) }), /redirect/);
  assert.equal(to, "/research/pro?currency=JPY&period=year&pay=card");
  assert.equal(await page.default({ searchParams: Promise.resolve({}) }), "account");
  assert.match(read("../app/research/pro/page.tsx"), /renderAccount\("pro"\)/);
  const header = read("../app/research/site-header.tsx");
  assert.match(header, /<Link href="\/research\/pro" prefetch=\{false\} className=\{styles\.proBtn\}/);
  assert.match(header, /<Link href="\/research\/pro" prefetch=\{false\} className=\{styles\.pro\} aria-label/);
  assert.match(read("../app/research/account/billing/screen.tsx"), /href="\/research\/pro" prefetch=\{false\}[\s\S]{0,200}PROの内容を見る/);
});
