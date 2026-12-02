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
  "@/lib/membership/billing-client": { billingRequest: async () => { throw Error("not called"); }, sandboxApproval: () => "", ...billingClient },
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
    "./crown": { default: () => null }, "./avatars": avatars, "./account-sheets": sheets, "./account-data": data, "./billing/billing-data": billingData,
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

test("見本1-4: after cancelling, the card reads 「12/31まで」, 「自動更新は止まっています」 and a gold 「PROを続ける」 that opens the resume sheet", () => {
  for (const ja of [true, false]) {
    const card = renderAccount({ ja, value: contract({ status: "renewal-stopped", autoRenew: false, nextBillingAt: null }) });
    assert.ok(card.includes(ja ? ">12/31まで<" : ">Until Dec 31<"), "the tag is the member's own end day");
    assert.ok(card.includes(ja ? "自動更新は止まっています" : "Auto-renew is off"));
    assert.ok(card.includes(`class="btn gbt"`) && card.includes(ja ? ">PROを続ける<" : ">Keep PRO<"));
    assert.doesNotMatch(card, /cancelLink|\/research\/account\/cancel|次の請求日|Next billing|¥2,980/);
  }
  const view = read("../app/research/account/account-view.tsx");
  // The charge line is decided when 「PROを続ける」 is pressed: only while the stopped plan still has PRO time left.
  assert.match(view, /onClick=\{\(\) => \{ setResumeLeft\(!!c\?\.accessExpiresAt && Date\.parse\(c\.accessExpiresAt\) > Date\.now\(\)\); setSheet\("resume"\); \}\}>\{t\("PROを続ける", "Keep PRO"\)\}/);
  assert.match(view, /\{sheet === "resume" && stopped && c && <UpgradeSheet ja=\{ja\} mode=\{mode\} refresh=\{refresh\} onClose=\{closePlain\} resume=\{resumeLeft\} currency=\{c\.currency \?\? "JPY"\} period=\{c\.period \?\? "month"\} \/>/);
  assert.equal((view.match(/<UpgradeSheet /g) ?? []).length, 1, "no other place opens the sheet with the line");
});

test("the resume charge line (owner, Dec 2): one exact line per plan, only with PRO time left; never on a plain sign-up", () => {
  const LINES = { month: { ja: "今日から1か月分を請求します。残り期間は足されません。", en: "We'll charge one month from today. Remaining time isn't added." },
    year: { ja: "今日から1年分を請求します。残り期間は足されません。", en: "We'll charge one year from today. Remaining time isn't added." } };
  assert.deepEqual(JSON.parse(JSON.stringify(sheets.RESUME_CHARGE_LINE)), LINES);
  const sheet = props => renderToStaticMarkup(createElement(sheets.UpgradeSheet, { mode: "live", refresh: async () => {}, onClose: () => {}, ...props }));
  const esc = text => text.replaceAll("'", "&#x27;");
  for (const props of [{ ja: true }, { ja: false }, { ja: true, resume: false, period: "year" }, { ja: false, resume: false, currency: "USD" }]) {
    assert.doesNotMatch(sheet(props), /data-resume-line|請求します。残り期間|Remaining time isn/, JSON.stringify(props));
  }
  for (const period of ["month", "year"]) for (const ja of [true, false]) for (const currency of ["JPY", "USD"]) {
    const html = sheet({ ja, resume: true, period, currency });
    assert.equal((html.match(/data-resume-line=""/g) ?? []).length, 1);
    assert.ok(html.includes(`data-resume-line="">${esc(LINES[period][ja ? "ja" : "en"])}</p>`), `${period} ${ja} ${currency}`);
    const other = LINES[period === "month" ? "year" : "month"][ja ? "ja" : "en"];
    assert.ok(!html.includes(esc(other)), "only the member's own plan");
    assert.ok(html.includes(ja ? 'class="resumeLine " data-resume-line' : 'class="resumeLine resumeLineEn" data-resume-line'), "English only is set a little smaller");
  }
  assert.doesNotMatch(read("../app/research/account/account-sheets.tsx"), /再開すると|If you resume|（年額は1年分）/);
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
    "@/lib/membership/billing-client": { billingSummary: v => v, billingRequest: async (action, body) => {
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
    assert.equal(page.host.querySelector(".keep").textContent, "Your watchlist and alert settings stay.");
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

test("見本2: FREE only, PRO, and PRO with RESOLUTE show exactly the lines that apply", async () => {
  const lines = host => [...host.querySelectorAll(".delWarn, .delLine")].map(el => el.textContent.replace(/^!/, ""));
  const warn = "削除すると元に戻せません。保存したデータもすべて消えます。";
  const pro = "PROの自動更新も止まります。12月31日までの残り期間は使えなくなり、返金はありません。";
  const res = "購入したRESOLUTEも使えなくなります。";
  for (const [info, bought, expected] of [
    [ready(), false, [warn]],
    [ready({ proAccessLostAtDeletion: `${year - 1}-10-01T03:00:00Z` }), false, [warn]], // PRO that already ran out: FREE
    [ready({ proWillBeCancelled: true, proAccessLostAtDeletion: END }), false, [warn, pro]],
    [ready({ proWillBeCancelled: true, proAccessLostAtDeletion: END }), true, [warn, pro, res]],
    [ready({ proWillBeCancelled: true, proAccessLostAtDeletion: END, resoluteRenewalWillStop: true }), false, [warn, pro, res]],
  ]) {
    const sheet = await mountDelete({ info, resoluteBought: bought });
    try {
      assert.deepEqual(lines(sheet.host), expected);
      const text = sheet.host.textContent;
      assert.match(text, /確認して削除します/);
      assert.doesNotMatch(text, /ログイン情報|保存した記事|お支払いの記録|法令|同じメールアドレス|内容を確認し/);
      assert.deepEqual([...sheet.host.querySelectorAll("button")].map(el => el.textContent), ["アカウントを削除する", "やめる"]);
    } finally { await sheet.done(); }
  }
});

test("見本2: pressing without the tick asks for it above the button and deletes nothing; with the tick the existing DELETE runs", async () => {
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
    assert.deepEqual([...en.host.querySelectorAll(".delWarn, .delLine")].map(el => el.textContent.replace(/^!/, "")),
      ["This cannot be undone. All your saved data is deleted too.", "PRO auto-renewal stops too. The time left until Dec 31 is lost, with no refund.", "The RESOLUTE you bought can no longer be used."]);
    await en.press(en.button("Delete my account"));
    assert.equal(en.host.querySelector("[data-need-tick]").textContent, "Please tick the box to confirm");
  } finally { await en.done(); }
  // The account page passes what it already knows about RESOLUTE; the deletion mechanics are untouched.
  assert.match(read("../app/research/account/account-view.tsx"), /<DeleteAccountSheet ja=\{ja\} resoluteBought=\{resolute\.state === "bought"\}/);
});

test("the privacy policy says how payment records are kept after deletion (ja and en)", async () => {
  const { default: ja } = await import("../lib/legal/privacy-ja.ts");
  const { default: en } = await import("../lib/legal/privacy-en.ts");
  assert.ok(ja.includes("お支払いの記録は、法令で保存が必要な期間、保管します。"));
  assert.ok(en.includes("Payment records are kept for the period required by law.")); assert.doesNotMatch(ja + en, /アカウントと結び付けない|not linked to your account/);
});
