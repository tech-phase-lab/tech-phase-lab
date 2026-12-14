// PRO cancellation and account deletion (owner pack account-cancel-1202, 見本1 and 見本2): the account PRO card, the one cancel
// confirmation (no PRO_ONLY_FEATURES list), the screen after it, the card after cancelling, the three deletion cases and the
// English copy. Billing calls are stubbed; nothing here reaches PayPal or the billing service.
import { legalModule } from "./support-legal-modules.mjs";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { createRequire } from "node:module";
import test from "node:test";
import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { JSDOM } from "jsdom";
import ts from "typescript";
import { PRO_ONLY_FEATURES } from "../lib/research/pro-features.ts";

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
const sheetsWith = (billingClient = {}) => load("../app/research/account/account-sheets.tsx", {
  "next/link": link, "./avatars": avatars, "./account-data": data, "./billing/billing-data": billingData,
  "@/lib/membership/paypal-sdk": {}, "@/lib/membership/billing-client": { billingRequest: async () => { throw Error("not called"); }, sandboxApproval: () => "", ...billingClient },
});
const sheets = sheetsWith();

// Mid-December dates in this year (the pinned test clock's year), so the labels read 「12月31日」 / "Dec 31" without a year.
const year = new Date().getUTCFullYear();
const END = `${year}-12-31T12:00:00Z`; // Dec 31 in Japan and in New York
const contract = (over = {}) => ({ accessPlan: "pro", verification: "verified", status: "active", autoRenew: true, amount: "2980", currency: "JPY", period: "month",
  nextBillingAt: END, accessExpiresAt: END, unavailableFields: [], startedAt: `${year}-10-31T03:00:00Z`, paymentMethod: { provider: "paypal", brand: null, last4: null }, payments: [], ...over });

// ---- the account page's PRO card (見本1-1 and 1-4)
function renderAccount({ ja = true, value, resolute = { state: "none" } }) {
  let index = 0;
  const react = require("react");
  const view = load("../app/research/account/account-view.tsx", {
    react: { ...react, useEffect: () => {}, useCallback: fn => fn, useState: initial => {
      const v = ({ 3: { state: "ok", value: { displayName: "Member", email: "m@example.test", plan: "pro", ownerAccess: false, passwordEnabled: true, twoFactorEnabled: true, icon: "initial", iconEditable: true } }, 4: { state: "ok", value }, 5: resolute })[index++] ?? (typeof initial === "function" ? initial() : initial);
      return [v, () => {}];
    } },
    "next/link": link, "next/navigation": { useRouter: () => ({ replace: () => {} }) }, "@clerk/nextjs": { useClerk: () => ({}) },
    "../identity-provider": { useIdentityRefresh: () => () => {} }, "../member-display-provider": { forgetMemberHint: () => {} },
    "./crown": { default: () => null }, "./copy-button": { default: () => null }, "../phrases": { default: ({ text }) => text }, "./avatars": avatars, "./account-sheets": sheets, "./account-data": data, "./billing/billing-data": billingData,
    "../pro-offer-card": { default: ({ children }) => createElement("div", null, children) }, "../plan-cards": { ProFeatures: () => null },
  });
  const html = renderToStaticMarkup(createElement(view.default, { ja, member: { status: "signed-in", plan: "pro", isAdmin: false, ownerMode: false, testing: false, canTest: false }, billingAvailable: true, upgradeFirst: false, onRecheck: () => {} }));
  return html.slice(html.indexOf('data-pro-card=""'), html.indexOf("RESOLUTE</div>"));
}

test("見本1-1: the active PRO card shows the contract's own price, the next billing day and PayPal side by side, then 「お支払いと履歴」 and 「PROを解約する」", () => {
  for (const [over, price] of [[{}, "¥2,980"], [{ amount: "29800", period: "year" }, "¥29,800"], [{ amount: "20.00", currency: "USD" }, "$20"], [{ amount: "200.00", currency: "USD", period: "year" }, "$200"]]) {
    const card = renderAccount({ value: contract(over) });
    assert.ok(card.includes(`>${price}</span><span class="priceU">/ ${over.period === "year" ? "年" : "月"}</span>`), price);
    assert.match(card, /契約中/);
    assert.match(card, /<div><span>次の請求日<\/span><b>12月31日<\/b><\/div><div><span>お支払い<\/span><b>PayPal<\/b><\/div>/);
    assert.match(card, /href="\/research\/account\/billing"[^>]*>お支払いと履歴</);
    assert.match(card, /<a class="cancelLink" href="\/research\/account\/cancel">PROを解約する<\/a>/);
    assert.doesNotMatch(card, /PROを続ける|自動更新は止まっています|支払い方法・履歴を確認|解約の手続きへ/);
  }
});

test("見本1-4: after cancelling, the card reads 「12/31まで」, 「自動更新は止まっています」 and a gold 「PROを続ける」 that opens the PRO page (owner, Dec 6)", () => {
  for (const ja of [true, false]) {
    const card = renderAccount({ ja, value: contract({ status: "renewal-stopped", autoRenew: false, nextBillingAt: null }) });
    assert.ok(card.includes(ja ? ">12/31まで<" : ">Until Dec 31<"), "the tag is the member's own end day");
    assert.ok(card.includes(ja ? "自動更新は止まっています" : "Auto-renew is off"));
    assert.match(card, new RegExp(`<a class="btn gbt"[^>]*href="/research/pro"[^>]*data-keep-pro=""[^>]*>${ja ? "PROを続ける" : "Keep PRO"}</a>`));
    assert.doesNotMatch(card, /cancelLink|\/research\/account\/cancel|次の請求日|Next billing|¥2,980/);
  }
  const view = read("../app/research/account/account-view.tsx");
  assert.doesNotMatch(view, /setSheet\("resume"\)|UpgradeSheet/);
  // On the PRO page a stopped member gets the sign-up card (card / PayPal chooser), never the stopped card again.
  assert.match(view, /: stopped \? offerCard : planCard\}/);
  assert.match(view, /\(effective !== "free" && !stopped\)/);
});

// ---- the cancel confirmation (見本1-3) and the screen after it (見本1-4), mounted with stubbed reads
async function mountCancel({ lang = "ja", value = contract(), cancelWorks = true } = {}) {
  const React = require("react"), { createRoot } = require("react-dom/client");
  const dom = new JSDOM('<div id="root"></div>', { url: "https://site.test/research/account/cancel" });
  const keys = ["window", "document", "IS_REACT_ACT_ENVIRONMENT"], before = new Map(keys.map(k => [k, Object.getOwnPropertyDescriptor(globalThis, k)]));
  Object.defineProperty(globalThis, "window", { configurable: true, writable: true, value: dom.window });
  Object.defineProperty(globalThis, "document", { configurable: true, writable: true, value: dom.window.document });
  globalThis.IS_REACT_ACT_ENVIRONMENT = true;
  const calls = [];
  let current = value;
  const screen = load("../app/research/account/cancel/screen.tsx", {
    "next/link": link, "../../research-tool-shell": { default: ({ children }) => createElement("div", null, children) },
    "../../use-research-language": { useResearchLanguage: () => [lang, () => {}] },
    "../account-data": { readContract: v => v, getJson: async url => { calls.push(url); return current; } },
    "../billing/billing-data": billingData,
    "./card-stop": load("../app/research/account/cancel/card-stop.tsx", { "../copy-button": load("../app/research/account/copy-button.tsx"), "../../phrases": load("../app/research/phrases.tsx", { "@/lib/research/phrase-breaks": await import("../lib/research/phrase-breaks.ts") }), "../account-data": data }),
    "@/lib/membership/paypal-sdk": {}, "@/lib/membership/billing-client": { billingSummary: v => v, billingRequest: async (action, body) => {
      calls.push(body ? `${action}:${body.id}` : action);
      if (action === "status") return { subscription: { id: "sub-1", state: "active" } };
      if (action === "cancel") { if (!cancelWorks) throw Error("billing-unavailable"); current = { ...current, status: "renewal-stopped", autoRenew: false }; return {}; }
      throw Error("unexpected " + action);
    } },
  });
  const root = createRoot(dom.window.document.getElementById("root"));
  const flush = async () => { for (let i = 0; i < 6; i++) await React.act(async () => { await new Promise(resolve => setImmediate(resolve)); }); };
  await React.act(async () => { root.render(createElement(screen.default, { mode: "sandbox" })); });
  await flush();
  const host = dom.window.document.getElementById("root");
  return { host, calls, flush, React, async click(text) {
    const target = [...host.querySelectorAll("button,a")].find(el => el.textContent === text);
    assert.ok(target, text);
    await React.act(async () => { target.dispatchEvent(new dom.window.MouseEvent("click", { bubbles: true, cancelable: true })); });
    await flush();
  }, async done() { await React.act(async () => { root.unmount(); }); for (const [k, d] of before) { if (d) Object.defineProperty(globalThis, k, d); else delete globalThis[k]; } } };
}

test("見本1-3: one confirmation with two lines in the gold box, the note, a red 「解約する」 and 「戻る」; no PRO_ONLY_FEATURES list, no 「PROを続ける」", async () => {
  const page = await mountCancel();
  try {
    const text = page.host.textContent;
    assert.equal(page.host.querySelector(".kick").textContent, "CANCEL");
    assert.equal(page.host.querySelector("h1").textContent, "PROを解約しますか？");
    const box = page.host.querySelector("[data-until]");
    assert.deepEqual([...box.children].map(el => el.textContent), ["12月31日まで使えます", "それ以降の自動更新と請求はありません。"]);
    assert.equal(page.host.querySelector(".keep").textContent, "お気に入りや通知の設定は残ります。");
    assert.deepEqual([...page.host.querySelectorAll(".actions button, .actions a")].map(el => el.textContent), ["解約する", "戻る"]);
    assert.equal(page.host.querySelector(".actions a").getAttribute("href"), "/research/account");
    for (const feature of PRO_ONLY_FEATURES) assert.ok(!text.includes(feature.descriptionJa), `no ${feature.ja} line`);
    assert.equal(page.host.querySelectorAll("li").length, 0);
    assert.doesNotMatch(text, /使えなくなるもの|PROを続ける|理由|再開すると|PayPalから申し込めます/);
    assert.deepEqual(page.calls, ["/api/research/account/contract"], "opening the screen cancels nothing");
    // 「解約する」 here is the cancellation: the existing two billing calls, then 見本1-4.
    await page.click("解約する");
    assert.deepEqual(page.calls.slice(1, 3), ["status", "cancel:sub-1"]);
    assert.equal(page.host.querySelector("h1").textContent, "解約しました");
    assert.equal(page.host.querySelector("[data-cancel-done]").textContent, "解約しました12月31日までPROを使えます");
    assert.equal(page.host.querySelectorAll("button,a").length, 0, "the screen after cancelling has only its three pieces");
  } finally { await page.done(); }
  const source = read("../app/research/account/cancel/screen.tsx");
  assert.doesNotMatch(source, /PRO_ONLY_FEATURES|pro-features/);
  // Line 2 never wraps: it shrinks with the screen instead (390px: 15px, 360px: 13.9px for 19 characters).
  assert.match(read("../app/research/account/cancel/styles.module.css"), /\.until span\{font-size:clamp\(12px,3\.85vw,15px\);[^}]*white-space:nowrap\}/);
});

test("a failed cancellation says so and keeps the confirmation; a yearly or USD plan reads its own end day", async () => {
  const page = await mountCancel({ cancelWorks: false });
  try {
    await page.click("解約する");
    assert.match(page.host.textContent, /解約できませんでした。/);
    assert.equal(page.host.querySelector("h1").textContent, "PROを解約しますか？");
  } finally { await page.done(); }
  const yearly = await mountCancel({ value: contract({ amount: "200.00", currency: "USD", period: "year", nextBillingAt: `${year}-11-30T03:00:00Z`, accessExpiresAt: `${year}-11-30T03:00:00Z` }) });
  try { assert.equal(yearly.host.querySelector("[data-until] b").textContent, "11月30日まで使えます"); } finally { await yearly.done(); }
});

test("English copy: as short as the Japanese", async () => {
  const page = await mountCancel({ lang: "en" });
  try {
    assert.equal(page.host.querySelector("h1").textContent, "Cancel PRO?");
    assert.deepEqual([...page.host.querySelector("[data-until]").children].map(el => el.textContent), ["You can use PRO until Dec 31", "No more renewals or charges after that."]);
    assert.equal(page.host.querySelector(".keep").textContent, "Your watchlist and alert settings will be kept.");
    assert.deepEqual([...page.host.querySelectorAll(".actions button, .actions a")].map(el => el.textContent), ["Cancel PRO", "Back"]);
    await page.click("Cancel PRO");
    assert.equal(page.host.querySelector("[data-cancel-done]").textContent, "PRO canceledYou can use PRO until Dec 31");
  } finally { await page.done(); }
  const card = renderAccount({ ja: false, value: contract() });
  assert.match(card, />Active</); assert.match(card, /Next billing<\/span><b>Dec 31</); assert.match(card, />Billing &amp; history</); assert.match(card, />Cancel PRO</);
});

// ---- account deletion (見本2): FREE only, PRO, PRO + RESOLUTE
async function mountDelete({ ja = true, info, resoluteBought = false }) {
  const React = require("react"), { createRoot } = require("react-dom/client");
  const dom = new JSDOM('<div id="root"></div>', { url: "https://site.test/research/account" });
  const keys = ["window", "document", "navigator", "IS_REACT_ACT_ENVIRONMENT", "fetch", "localStorage", "sessionStorage"], before = new Map(keys.map(k => [k, Object.getOwnPropertyDescriptor(globalThis, k)]));
  for (const k of ["window", "document", "localStorage", "sessionStorage"]) Object.defineProperty(globalThis, k, { configurable: true, writable: true, value: k === "window" ? dom.window : dom.window[k] });
  Object.defineProperty(globalThis, "navigator", { configurable: true, writable: true, value: {} });
  globalThis.IS_REACT_ACT_ENVIRONMENT = true;
  const requests = [];
  globalThis.fetch = async (url, init = {}) => { requests.push(`${init.method ?? "GET"} ${url} ${init.body ?? ""}`.trim());
    return new Response(JSON.stringify(init.method === "DELETE" ? { ok: true, status: "deleted" } : info), { status: 200, headers: { "content-type": "application/json" } }); };
  let deleted = 0;
  const root = createRoot(dom.window.document.getElementById("root"));
  const flush = async () => { for (let i = 0; i < 6; i++) await React.act(async () => { await new Promise(resolve => setImmediate(resolve)); }); };
  await React.act(async () => { root.render(createElement("div", { className: "page" }, createElement(sheets.DeleteAccountSheet, { ja, resoluteBought, onClose: () => {}, onDeleted: async () => { deleted++; } }))); });
  await flush();
  const host = dom.window.document.getElementById("root");
  const press = async el => { await React.act(async () => { el.dispatchEvent(new dom.window.MouseEvent("click", { bubbles: true, cancelable: true })); }); await flush(); };
  return { host, requests, deleted: () => deleted, press, button: text => [...host.querySelectorAll("button")].find(el => el.textContent === text),
    async done() { await React.act(async () => { root.unmount(); }); for (const [k, d] of before) { if (d) Object.defineProperty(globalThis, k, d); else delete globalThis[k]; } } };
}
const ready = over => ({ canDelete: true, reason: "ready", proWillBeCancelled: false, resoluteRenewalWillStop: false, proAccessLostAtDeletion: null, ...over });

// Owner pack account-delete-sheet-1206: no red box; a red "cannot be undone" line, then rows (name + one-line note).
// Saved data always; PRO with the same condition as before; RESOLUTE with the same condition as before.
const rows = host => [...host.querySelectorAll(".delLine")].map(el => [el.querySelector("b").textContent, el.querySelector("small").textContent]);
const DATA_JA = ["保存したデータ", "ウォッチリスト、リサーチノートなど"], PRO_JA = ["PRO", "自動更新は止まり、残り期間は返金なし"], RES_JA = ["RESOLUTE", "購入した分も使えなくなります"];
const DATA_EN = ["Saved data", "Watchlist, research notes, etc."], PRO_EN = ["PRO", "Auto-renewal stops; no refund for the rest"], RES_EN = ["RESOLUTE", "Your purchase will no longer be available"];
const OLD_COPY = /削除すると元に戻せません。|保存したデータもすべて消えます|PROの自動更新も止まります|返金はありません|購入したRESOLUTEも|確認して削除します|This cannot be undone|All your saved data is deleted too|PRO auto-renewal will also stop|You'll also lose access|I understand\. Delete my account/;

test("1206: the four PRO / RESOLUTE combinations show exactly the rows that apply (ja and en)", async () => {
  const PRO = { proWillBeCancelled: true, proAccessLostAtDeletion: END };
  for (const ja of [true, false]) {
    const [data, pro, res] = ja ? [DATA_JA, PRO_JA, RES_JA] : [DATA_EN, PRO_EN, RES_EN];
    for (const [name, info, bought, expected] of [
      ["neither", ready(), false, [data]],
      ["PRO only", ready(PRO), false, [data, pro]],
      ["RESOLUTE only", ready(), true, [data, res]],
      ["PRO and RESOLUTE", ready(PRO), true, [data, pro, res]],
    ]) {
      const sheet = await mountDelete({ ja, info, resoluteBought: bought });
      try {
        assert.deepEqual(rows(sheet.host), expected, `${ja ? "ja" : "en"} ${name}`);
        assert.equal(sheet.host.querySelector(".delWarn").textContent, ja ? "削除すると元に戻せません" : "This can’t be undone");
        assert.equal(sheet.host.querySelectorAll("[data-delete-pro]").length, expected.includes(pro) ? 1 : 0);
        assert.equal(sheet.host.querySelectorAll("[data-delete-resolute]").length, expected.includes(res) ? 1 : 0);
        assert.deepEqual([...sheet.host.querySelectorAll("button")].map(el => el.textContent), ja ? ["アカウントを削除する", "やめる"] : ["Delete my account", "Keep my account"]);
      } finally { await sheet.done(); }
    }
  }
});

test("1206: the PRO and RESOLUTE conditions are the ones the sheet used before", async () => {
  for (const [info, bought, pro, res] of [
    [ready({ proAccessLostAtDeletion: `${year - 1}-10-01T03:00:00Z` }), false, false, false], // PRO that already ran out: FREE
    [ready({ proAccessLostAtDeletion: END }), false, true, false], // a future end day alone shows the PRO row
    [ready({ proWillBeCancelled: true }), false, true, false],
    [ready({ resoluteRenewalWillStop: true }), false, false, true], // RESOLUTE renewal on record, even when the page did not pass resoluteBought
  ]) {
    const sheet = await mountDelete({ info, resoluteBought: bought });
    try {
      assert.equal(!!sheet.host.querySelector("[data-delete-pro]"), pro);
      assert.equal(!!sheet.host.querySelector("[data-delete-resolute]"), res);
      assert.ok(sheet.host.querySelector("[data-delete-data]"), "saved data is always shown");
    } finally { await sheet.done(); }
  }
});

test("1206: the tick reads 上記の内容を確認しました / I have read the above and sits right above the button; no old copy remains", async () => {
  for (const ja of [true, false]) {
    const sheet = await mountDelete({ ja, info: ready({ proWillBeCancelled: true, proAccessLostAtDeletion: END }), resoluteBought: true });
    try {
      const label = sheet.host.querySelector("label");
      assert.equal(label.textContent, ja ? "上記の内容を確認しました" : "I have read the above");
      assert.equal(label.nextElementSibling, sheet.button(ja ? "アカウントを削除する" : "Delete my account"));
      assert.equal(label.previousElementSibling.matches(".delLine"), true, "the tick comes after the rows");
      assert.doesNotMatch(sheet.host.textContent, OLD_COPY);
      assert.doesNotMatch(sheet.host.textContent, /ログイン情報|保存した記事|お支払いの記録|法令|同じメールアドレス/);
    } finally { await sheet.done(); }
  }
  const source = read("../app/research/account/account-sheets.tsx");
  assert.doesNotMatch(source, OLD_COPY);
  const css = read("../app/research/account/account.module.css");
  const rule = name => css.match(new RegExp(`\\.page \\.${name}\\{([^}]*)\\}`))?.[1] ?? "";
  assert.doesNotMatch(rule("delWarn"), /border|background|padding/, "no red box");
  assert.match(rule("delWarn"), /font-size:14\.5px/); assert.match(rule("delWarn"), /color:#f08a92/); assert.match(rule("delWarn"), /font-weight:700/);
  assert.match(source, /fill="#e0656f"/);
  assert.match(rule("delLine"), /border-bottom:1px solid #1f232b/);
  assert.match(rule("delDot"), /width:30px;height:30px/);
  assert.match(rule("delDotPro"), /#8a7038/); assert.match(rule("delDotRes"), /#3d5570/);
  assert.match(rule("delText>b"), /font-size:13\.5px/); assert.match(rule("delText>small"), /font-size:11\.5px/);
  assert.match(rule("delText>small"), /color:#a9a2a5/); assert.match(rule("delText>small"), /white-space:nowrap/);
});

test("the button cannot delete until the box is ticked (unchanged): pressing without the tick asks for it and deletes nothing; with the tick the existing DELETE runs", async () => {
  const sheet = await mountDelete({ info: ready({ proWillBeCancelled: true, proAccessLostAtDeletion: END }) });
  try {
    const go = sheet.button("アカウントを削除する");
    assert.equal(go.disabled, false, "the button stays pressable");
    await sheet.press(go);
    const ask = sheet.host.querySelector("[data-need-tick]");
    assert.equal(ask.textContent, "確認のチェックを入れてください");
    assert.equal(ask.nextElementSibling, sheet.button("アカウントを削除する"), "the line sits right above the button");
    assert.equal(sheet.requests.filter(r => r.startsWith("DELETE")).length, 0);
    await sheet.press(sheet.host.querySelector('input[type="checkbox"]'));
    assert.equal(sheet.host.querySelector("[data-need-tick]"), null);
    await sheet.press(sheet.button("アカウントを削除する"));
    assert.deepEqual(sheet.requests.filter(r => r.startsWith("DELETE")), ['DELETE /api/research/account/deletion {"confirm":"delete-my-account"}']);
    assert.equal(sheet.deleted(), 1);
  } finally { await sheet.done(); }
});

test("the operator account still cannot be deleted and says so; English deletion copy", async () => {
  const owner = await mountDelete({ info: { canDelete: false, reason: "owner-account", proWillBeCancelled: false, resoluteRenewalWillStop: false, proAccessLostAtDeletion: null } });
  try {
    assert.match(owner.host.textContent, /このアカウント\(運営用\)は削除できません。/);
    assert.equal(owner.button("アカウントを削除する"), undefined);
  } finally { await owner.done(); }
  const en = await mountDelete({ ja: false, info: ready({ proWillBeCancelled: true, proAccessLostAtDeletion: END, resoluteRenewalWillStop: true }) });
  try {
    assert.deepEqual(rows(en.host), [DATA_EN, PRO_EN, RES_EN]);
    await en.press(en.button("Delete my account"));
    assert.equal(en.host.querySelector("[data-need-tick]").textContent, "Please check the box to confirm");
  } finally { await en.done(); }
  // The account page passes what it already knows about RESOLUTE; the deletion mechanics are untouched.
  assert.match(read("../app/research/account/account-view.tsx"), /<DeleteAccountSheet ja=\{ja\} resoluteBought=\{resolute\.state === "bought"\}/);
});

test("the privacy policy says how payment records are kept after deletion (ja and en)", async () => {
  const { default: ja } = await import("../lib/legal/privacy-ja.ts");
  const { default: en } = await import("../lib/legal/privacy-en.ts");
  assert.ok(ja.includes("お支払いの記録は法令で決められた期間保管します。"));
  assert.ok(en.includes("Payment records are kept for the period required by law."));
  // Owner, Dec 7: after withdrawal the records are kept pseudonymised (erase_member: user_id -> user_erased + random hex, no lookup table).
  assert.ok(ja.includes("退会後は、アカウントのIDを無作為の文字列に置き換え、そのままでは本人がわからない形で保管します。"));
  assert.ok(en.includes("After you close your account, we replace your account ID with a random string, so the records no longer identify you on their own."));
});
