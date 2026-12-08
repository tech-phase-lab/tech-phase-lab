// audit-fixes-1208 D2: the owner's view mode FREE / PRO. The support card is shown as for a member; deleting shows the existing
// 「このアカウント(運営用)は削除できません。」; 「お支払いと履歴」 and 「PROを解約する」 open the member's screens with sample values and
// only the confirm is locked, with 「表示の確認中のため、操作はできません」. The owner's own view (運営者) keeps every owner tool.
import { legalModule } from "./support-legal-modules.mjs";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { createRequire } from "node:module";
import test from "node:test";
import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { JSDOM } from "jsdom";
import ts from "typescript";
import { OWNER_ACCOUNT_ID, PRODUCTION_OWNER_ACCOUNT_ID, isOwnerAccount } from "../lib/membership/entitlements.ts";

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
  "@/lib/membership/billing-client": { billingRequest: async () => { throw Error("not called"); }, sandboxApproval: () => "" },
});

function renderAccount({ ja = true, testing, plan = "pro" }) {
  let index = 0;
  const react = require("react");
  const view = load("../app/research/account/account-view.tsx", {
    react: { ...react, useEffect: () => {}, useCallback: fn => fn, useState: initial => {
      const v = ({ 3: { state: "ok", value: { displayName: "Rizel", email: "owner@example.test", plan: "pro", ownerAccess: true, passwordEnabled: false, twoFactorEnabled: true, icon: "initial", iconEditable: false } }, 4: { state: "unknown" }, 5: { state: "loading" } })[index++] ?? (typeof initial === "function" ? initial() : initial);
      return [v, () => {}];
    } },
    "next/link": link, "next/navigation": { useRouter: () => ({ replace: () => {} }) }, "@clerk/nextjs": { useClerk: () => ({}) },
    "../identity-provider": { useIdentityRefresh: () => () => {} }, "../member-display-provider": { forgetMemberHint: () => {} },
    "./crown": { default: () => null }, "./avatars": avatars, "./account-sheets": sheets, "./account-data": data, "./billing/billing-data": billingData,
    "../pro-offer-card": { default: ({ children }) => createElement("div", null, children) }, "../plan-cards": { ProFeatures: () => null, FreeCard: () => null },
  });
  return renderToStaticMarkup(createElement(view.default, { ja, member: { status: "signed-in", plan, isAdmin: true, ownerMode: !testing, testing, canTest: true }, billingAvailable: true, upgradeFirst: false, onRecheck: () => {} }));
}
const support = html => html.includes(">サポート<") || html.includes(">Support<") ? html.slice(html.search(/>(サポート|Support)</)) : "";

test("view mode FREE and PRO: the support card is shown as for a member (FAQ, contact, terms, privacy, delete)", () => {
  for (const plan of ["free", "pro"]) for (const ja of [true, false]) {
    const card = support(renderAccount({ ja, testing: true, plan }));
    assert.ok(card, `${plan} ${ja}`);
    const words = ja ? ["よくある質問・使い方", "お問い合わせ", "利用規約", "プライバシーポリシー", "アカウントを削除"] : ["FAQ &amp; help", "Contact", "Terms", "Privacy policy", "Delete account"];
    let at = 0;
    for (const word of words) { const next = card.indexOf(word, at); assert.ok(next > -1, word); at = next; }
    assert.match(card, /href="\/research\/faq#add-to-home"/);
    assert.match(card, /href="\/terms"/);
    assert.match(card, /href="\/privacy"/);
  }
});

test("operator access: the owner's own view keeps the owner menu and every owner tool, without the member support card", () => {
  const html = renderAccount({ testing: false });
  assert.equal(support(html), "");
  for (const word of ["運営者専用メニュー", "表示モード", "会員・契約の確認", "配信状況", "全機能をご利用中です"]) assert.ok(html.includes(word), word);
  // In view mode the owner can always switch back: the owner menu stays above the member's cards.
  const preview = renderAccount({ testing: true, plan: "pro" });
  for (const word of ["運営者専用メニュー", "表示モード", "会員・契約の確認", "配信状況"]) assert.ok(preview.includes(word), word);
});

test("view mode PRO: 「お支払いと履歴」 and 「PROを解約する」 open the member's screens in their display check, never a dead button", () => {
  const html = renderAccount({ testing: true, plan: "pro" });
  assert.match(html, /<a class="btn gbtO btnS"[^>]*href="\/research\/account\/billing\?preview=active&amp;period=year&amp;currency=JPY"[^>]*>お支払いと履歴<\/a>/);
  assert.match(html, /<a class="cancelLink" href="\/research\/account\/cancel\?preview=1">PROを解約する<\/a>/);
  assert.doesNotMatch(html, /<button[^>]*cancelLink[^>]*disabled/);
  const src = read("../app/research/account/account-view.tsx");
  assert.doesNotMatch(src, /href="\/research\/account\/billing" prefetch=\{false\} onClick=\{preview \? e => e\.preventDefault\(\)/);
});

test("deleting in view mode shows the existing owner-account refusal at once, with no delete button and no server call", () => {
  const calls = [];
  const before = globalThis.fetch;
  globalThis.fetch = async (...args) => { calls.push(args); throw Error("not called"); };
  try {
    for (const ja of [true, false]) {
      const html = renderToStaticMarkup(createElement(sheets.DeleteAccountSheet, { ja, operator: true, onClose() {}, async onDeleted() {} }));
      assert.ok(html.includes(ja ? "このアカウント(運営用)は削除できません。" : "This operator account cannot be deleted."));
      assert.doesNotMatch(html, ja ? /アカウントを削除する|確認しています/ : /Delete my account|Checking/);
      assert.ok(html.includes(ja ? "やめる" : "Keep my account"));
    }
    // A member's sheet still asks the server first.
    const member = renderToStaticMarkup(createElement(sheets.DeleteAccountSheet, { ja: true, onClose() {}, async onDeleted() {} }));
    assert.match(member, /確認しています/);
  } finally { globalThis.fetch = before; }
  assert.equal(calls.length, 0);
  assert.match(read("../app/research/account/account-view.tsx"), /<DeleteAccountSheet ja=\{ja\} operator=\{owner\}/);
});

test("the cancel screen's display check: only the owner accounts, a sample contract, no billing call, 「解約する」 locked with the reason", async () => {
  for (const id of [OWNER_ACCOUNT_ID, PRODUCTION_OWNER_ACCOUNT_ID]) assert.equal(isOwnerAccount(id), true);
  assert.equal(isOwnerAccount("user_member1"), false);
  const page = read("../app/research/account/cancel/page.tsx");
  const block = page.slice(page.indexOf('preview === "1"'), page.indexOf("let member;"));
  assert.match(block, /if \(!userId\) redirect\("\/research\/account"\);/);
  assert.match(block, /if \(!isOwnerAccount\(userId\)\) notFound\(\);/);
  assert.match(block, /<CancelScreen [^>]*preview \/>/);

  for (const lang of ["ja", "en"]) {
    const React = require("react"), { createRoot } = require("react-dom/client");
    const dom = new JSDOM('<div id="root"></div>', { url: "https://site.test/research/account/cancel?preview=1" });
    const keys = ["window", "document", "IS_REACT_ACT_ENVIRONMENT"], before = new Map(keys.map(k => [k, Object.getOwnPropertyDescriptor(globalThis, k)]));
    Object.defineProperty(globalThis, "window", { configurable: true, writable: true, value: dom.window });
    Object.defineProperty(globalThis, "document", { configurable: true, writable: true, value: dom.window.document });
    globalThis.IS_REACT_ACT_ENVIRONMENT = true;
    const calls = [];
    const screen = load("../app/research/account/cancel/screen.tsx", {
      "next/link": link, "../../research-tool-shell": { default: ({ children }) => createElement("div", null, children) },
      "../../use-research-language": { useResearchLanguage: () => [lang, () => {}] },
      "../account-data": { readContract: v => v, getJson: async url => { calls.push(url); throw Error("not called"); } },
      "../billing/billing-data": billingData,
      "./card-stop": { default: () => null },
      "@/lib/membership/billing-client": { billingSummary: v => v, billingRequest: async action => { calls.push(action); throw Error("not called"); } },
    });
    const root = createRoot(dom.window.document.getElementById("root"));
    try {
      await React.act(async () => { root.render(createElement(screen.default, { mode: "live", preview: true })); });
      const host = dom.window.document.getElementById("root");
      const button = [...host.querySelectorAll("button")].find(el => el.textContent === (lang === "ja" ? "解約する" : "Cancel PRO"));
      assert.ok(button, "the member's confirm button is there");
      assert.equal(button.disabled, true);
      assert.equal(host.querySelector("[data-preview-locked]").textContent, lang === "ja" ? "表示の確認中のため、操作はできません" : "You are previewing this view, so this can’t be used.");
      assert.ok(host.querySelector("[data-until]"), "the same sample screen a member sees");
      await React.act(async () => { button.dispatchEvent(new dom.window.MouseEvent("click", { bubbles: true, cancelable: true })); });
      assert.deepEqual(calls, []);
      assert.equal(host.querySelector("h1").textContent, lang === "ja" ? "PROを解約しますか？" : "Cancel PRO?");
    } finally {
      await React.act(async () => { root.unmount(); });
      for (const [k, d] of before) { if (d) Object.defineProperty(globalThis, k, d); else delete globalThis[k]; }
    }
  }
});
