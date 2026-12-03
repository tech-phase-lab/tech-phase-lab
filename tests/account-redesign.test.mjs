import { legalModule } from "./support-legal-modules.mjs";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { createRequire } from "node:module";
import test from "node:test";
import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import ts from "typescript";

import { accountIcons } from "../lib/account/profile.ts";
const require = createRequire(import.meta.url);
function load(path, stubs = {}) {
  const out = ts.transpileModule(readFileSync(new URL(path, import.meta.url), "utf8"), { compilerOptions: { module: ts.ModuleKind.CommonJS, jsx: ts.JsxEmit.ReactJSX, target: ts.ScriptTarget.ES2022 } }).outputText;
  const mod = { exports: {} };
  new Function("require", "module", "exports", out)(id => id.endsWith(".module.css") ? { default: new Proxy({}, { get: (_, key) => String(key) }) } : id in stubs ? stubs[id] : legalModule(id) ?? require(id), mod, mod.exports);
  return mod.exports;
}
const avatars = load("../app/research/account/avatars.ts");
const displayTime = { "@/lib/research/display-time": require("../lib/research/display-time.ts") };
const data = load("../app/research/account/account-data.ts", displayTime);
const billingData = load("../app/research/account/billing/billing-data.ts", displayTime);
const sheets = load("../app/research/account/account-sheets.tsx", {
  "./billing/billing-data": billingData,
  "next/link": { default: ({ children, ...props }) => createElement("a", props, children) },
  "@/lib/membership/billing-client": { billingRequest: async () => { throw Error("not called"); }, sandboxApproval: () => "" },
  "./avatars": avatars,
  "./account-data": data,
});
const profileLib = load("../lib/account/profile.ts");

test("icon ids are exactly the ones the profile API accepts (initial + 23)", () => {
  assert.deepEqual([avatars.INITIAL, ...avatars.TILES.map(tile => tile.id)], profileLib.accountIcons);
});

test("the icon sheet offers the initial and exactly 23 distinct emoji tiles, no photo upload", () => {
  assert.equal(avatars.TILES.length, 23);
  assert.deepEqual([avatars.INITIAL, ...avatars.TILES.map(tile => tile.id)], [...accountIcons]);
  assert.equal(avatars.tileById("🚀"), undefined);
  assert.equal(new Set(avatars.TILES.map(tile => tile.id)).size, 23);
  const html = renderToStaticMarkup(createElement(sheets.AvatarSheet, { ja: true, initial: "ゆ", current: "initial", onSave: async () => {}, onClose: () => {} }));
  assert.equal((html.match(/aria-pressed/g) ?? []).length, 24);
  assert.doesNotMatch(html, /type="file"/);
});

test("upgrade sheet: the consent line starts unticked right above the button, which stays pressable (lawyer review, Nov 24)", () => {
  const html = renderToStaticMarkup(createElement(sheets.UpgradeSheet, { ja: true, mode: "live", refresh: async () => {}, onClose: () => {} }));
  assert.match(html, /type="checkbox"/);
  assert.doesNotMatch(html, /checked=""/);
  // The final button carries the lawyer's wording (owner pack, Nov 17) as plain words (owner, Nov 29); the terms link sits in the consent line above it.
  assert.match(html, /<a href="\/terms"[^>]*>利用規約<\/a>と<a href="\/privacy"[^>]*>プライバシーポリシー<\/a>に同意する<\/span><\/label><button type="button" class="btn gbt" aria-label="利用規約に同意して申し込む">利用規約に同意して申し込む<\/button>/);
  // Above the consent line only the plan and payment box (owner, Dec 2): no renewal or charge line in the sheet.
  assert.doesNotMatch(html, /月額・年額とも解約するまで自動更新|data-checkout-lines|請求します。残り期間/);
  assert.doesNotMatch(html, /月額料金/); assert.match(html, /料金/); assert.match(html, /¥2,980 \/ 月/); assert.match(html, /毎月自動で更新/);
  const yearly = renderToStaticMarkup(createElement(sheets.UpgradeSheet, { ja: true, mode: "live", refresh: async () => {}, onClose: () => {}, currency: "USD", period: "year" }));
  assert.match(yearly, /\$200 \/ 年/); assert.match(yearly, /毎年自動で更新/); assert.doesNotMatch(yearly, /毎月/);
});

test("with billing closed the upgrade sheet says so and cannot proceed", () => {
  const html = renderToStaticMarkup(createElement(sheets.UpgradeSheet, { ja: true, mode: null, refresh: async () => {}, onClose: () => {} }));
  assert.match(html, /受付は、現在停止中/);
  assert.match(html, /disabled=""[^>]*aria-label="利用規約に同意して申し込む"/);
});

test("a contract is drawn only when every printed value came from the server", () => {
  const base = { accessPlan: "pro", verification: "verified", autoRenew: true, amount: "2980.00", currency: "JPY", nextBillingAt: "2026-11-30T00:00:00.000Z", accessExpiresAt: "2026-11-30T00:00:00.000Z", unavailableFields: [] };
  assert.equal(data.contractComplete(data.readContract({ ...base, status: "active" })), true);
  assert.equal(data.contractComplete(data.readContract({ ...base, status: "active", nextBillingAt: null })), false);
  assert.equal(data.contractComplete(data.readContract({ ...base, status: "active", amount: null })), false);
  assert.equal(data.contractComplete(data.readContract({ ...base, status: "renewal-stopped", autoRenew: false, nextBillingAt: null })), true);
  assert.equal(data.contractComplete(data.readContract({ ...base, status: "renewal-stopped", accessExpiresAt: null })), false);
  assert.equal(data.contractComplete(data.readContract({ ...base, status: null, verification: "unavailable" })), false);
  assert.equal(data.contractComplete(data.readContract({ ...base, status: "none", accessPlan: "free", amount: null, currency: null })), true);
  assert.throws(() => data.readContract({ verification: "nope", status: null }));
  assert.equal(data.formatDay("not a date", true), null);
  assert.equal(data.formatAmount("2980.00", "JPY"), "¥2,980");
});

test("account screen: unknown contract offers a recheck, deletion goes through the confirmation sheet, nothing is guessed or wired to the legacy export", () => {
  const view = readFileSync(new URL("../app/research/account/account-view.tsx", import.meta.url), "utf8");
  assert.match(view, /契約の状態を確認できませんでした。/);
  assert.match(view, /t\("再確認", "Check again"\)/);
  // Self-service deletion (owner, Nov 30): the screen only opens the sheet; the server does the deleting.
  assert.match(view, /setSheet\("delete"\)/);
  assert.match(view, /<DeleteAccountSheet /);
  assert.doesNotMatch(view, /user\.delete|deleteUser/);
  const sheets = readFileSync(new URL("../app/research/account/account-sheets.tsx", import.meta.url), "utf8");
  assert.match(sheets, /method: "DELETE"[^\n]*\n[^\n]*confirm: "delete-my-account"/);
  assert.doesNotMatch(sheets, /user\.delete|deleteUser/);
  assert.doesNotMatch(view, /解約済み/);
  assert.match(view, /\/api\/research\/account\/profile/);
  assert.match(view, /\/api\/research\/account\/contract/);
  for (const file of ["members/screen.tsx", "delivery/screen.tsx", "account-view.tsx", "account-data.ts"]) {
    assert.doesNotMatch(readFileSync(new URL(`../app/research/account/${file}`, import.meta.url), "utf8"), /member\/export/);
  }
});

test("members page pages through the cursor and downloads only what is shown; delivery never turns unknown into 0", () => {
  const members = readFileSync(new URL("../app/research/account/members/screen.tsx", import.meta.url), "utf8");
  assert.match(members, /api\/research\/account\/admin\/members/);
  assert.match(members, /もっと見る/);
  assert.match(members, /表示中の一覧をダウンロード/);
  assert.match(members, /items\.map\(r => \[r\.id/);
  const delivery = readFileSync(new URL("../app/research/account/delivery/screen.tsx", import.meta.url), "utf8");
  assert.match(delivery, /送信受理/);
  assert.match(delivery, /typeof n === "number" \? .* : "—"/);
  assert.doesNotMatch(delivery, /\?\? 0/);
});

test("the owner's address is masked on screen (am***@gmail.com); view-mode switching does not reload the page", () => {
  assert.equal(data.maskEmail("amweb.0815@gmail.com"), "am***@gmail.com");
  assert.equal(data.maskEmail("a@x.jp"), "a***@x.jp");
  assert.equal(data.maskEmail(""), "");
  const view = readFileSync(new URL("../app/research/account/account-view.tsx", import.meta.url), "utf8");
  assert.match(view, /shownEmail = owner \? maskEmail\(email\) : email/);
  assert.doesNotMatch(view, /location\.reload/);
  assert.match(view, /membership-changed/);
  assert.match(readFileSync(new URL("../app/research/account/members/screen.tsx", import.meta.url), "utf8"), /r\.plan === "owner" && r\.email \? maskEmail/);
});

test('missing security flags are unavailable, never an implicit MFA-off state',()=>{
 const p={displayName:'Member',icon:'initial',plan:'free',passwordEnabled:false,twoFactorEnabled:false};
 assert.equal(data.readProfile(p).twoFactorEnabled,false);
 assert.equal(data.readProfile({...p,twoFactorEnabled:true}).twoFactorEnabled,true);
 for(const key of ['passwordEnabled','twoFactorEnabled']){
  const incomplete={...p};delete incomplete[key];assert.throws(()=>data.readProfile(incomplete));
 }
});

function renderAccount({owner=false,profile={state:'loading'},contract={state:'loading'},resolute={state:'loading'}}={}) {
 let index=0;
 const react=require('react');
 const view=load('../app/research/account/account-view.tsx',{
  react:{...react,useEffect:()=>{},useCallback:fn=>fn,useState:initial=>{
   const value=({3:profile,4:contract,5:resolute})[index++]??initial;return [value,()=>{}];
  }},
  'next/link':{default:({children,...props})=>createElement('a',props,children)},
  'next/navigation':{useRouter:()=>({replace:()=>{}})},
  '@clerk/nextjs':{useClerk:()=>({})},
  '../identity-provider':{useIdentityRefresh:()=>()=>{},useIdentityWordingReady:()=>true},
  '../member-display-provider':{forgetMemberHint:()=>{}},
  './crown':{default:()=>null},'./avatars':avatars,'./account-sheets':sheets,'./account-data':data,'./billing/billing-data':billingData,
  '../pro-offer-card':{default:({children,notice})=>createElement('div',null,'PayPalで申し込む',notice,children)},'../plan-cards':{ProFeatures:()=>createElement('span',null,'米国株の資産管理')},
 });
 return renderToStaticMarkup(createElement(view.default,{ja:true,member:{status:'signed-in',plan:owner?'pro':'free',isAdmin:owner,ownerMode:owner,testing:false,canTest:false},billingAvailable:true,upgradeFirst:false,onRecheck:()=>{}}));
}
test('rendered owner account reflects real contract evidence independently of owner access',()=>{
 const base={verification:'verified',autoRenew:false,accessPlan:'free',amount:null,currency:null,nextBillingAt:null,accessExpiresAt:null,unavailableFields:[]};
 for(const [status,label] of [['none','有料契約なし'],['active','有料契約あり'],['renewal-stopped','自動更新停止済み']]){
  const html=renderAccount({owner:true,contract:{state:'ok',value:{...base,status}}});
  assert.match(html,new RegExp([...label].join('\\s*'))); /* the badge may break the label over two lines */ if(status!=='none')assert.doesNotMatch(html,/有料契約\s*なし/);
 }
 const unknown=renderAccount({owner:true,contract:{state:'unknown'}});
 assert.doesNotMatch(unknown,/契約を確認\s*できません|契約を確認中|有料契約を確認/); assert.match(unknown,/有料契約\s*なし/); /* the owner is one person with no contract: shown from the start */
});
test('rendered account does not show MFA off or silently hide unavailable purchases',()=>{
 const html=renderAccount({profile:{state:'error'},resolute:{state:'unknown'}});
 assert.match(html,/2段階認証/);assert.match(html,/確認できません/);assert.doesNotMatch(html,/>オフ</);
 assert.match(html,/購入状況を確認できませんでした/);
});

test("returning to the account page refreshes silently: no skeleton, an open sheet keeps its input", () => {
  const view = readFileSync(new URL("../app/research/account/account-view.tsx", import.meta.url), "utf8");
  const resume = view.slice(view.indexOf("const resume = () =>"), view.indexOf('window.addEventListener("focus", resume)'));
  assert.ok(resume.includes("setTick"));
  assert.doesNotMatch(resume, /setProfile|setContract|setResolute/);
  assert.match(view, /setProfile\(prev => prev\.state === "ok" \? prev : \{ state: "error" \}\)/);
  assert.match(view, /owner && !preview && c\?\.verification === "verified" && \(c\.status === "active" \|\| c\.status === "renewal-stopped"\)/);
});

test("the contract and RESOLUTE reads start once during hydration and are consumed once", async () => {
  const calls = [];
  const realFetch = globalThis.fetch, realWindow = globalThis.window;
  globalThis.window = {};
  globalThis.fetch = async url => { calls.push(String(url)); return new Response(JSON.stringify({ ok: true }), { status: 200, headers: { "content-type": "application/json" } }); };
  try {
    const fresh = load("../app/research/account/account-data.ts", displayTime);
    fresh.prefetchAccountData(); fresh.prefetchAccountData(); fresh.prefetchAccountData();
    assert.deepEqual(calls, ["/api/research/account/contract", "/api/resolute/entitlements"], "started once, however often the screen renders");
    await fresh.getJson("/api/research/account/contract");
    await fresh.getJson("/api/resolute/entitlements");
    assert.equal(calls.length, 2, "the started reads are used, not repeated");
    await fresh.getJson("/api/research/account/contract");
    assert.equal(calls.length, 3, "a later read is a new request");
    await fresh.getJson("/api/research/account/profile");
    assert.equal(calls.length, 4, "the profile is never prefetched");
  } finally { globalThis.fetch = realFetch; globalThis.window = realWindow; }
});

test("the top card comes with the page and the screen holds its shape while data loads", () => {
  const page = readFileSync(new URL("../app/research/account/render.tsx", import.meta.url), "utf8"); // shared with /research/pro (owner pack account-compact-1203)
  assert.match(page, /readProfile\(member\.userId\)/);
  assert.match(page, /initialProfile=\{initialProfile\}/);
  const view = readFileSync(new URL("../app/research/account/account-view.tsx", import.meta.url), "utf8");
  assert.match(view, /height: owner \? 84 : 191/);
  assert.match(view, /minHeight: loadingContract \? 285 : undefined/);
  assert.doesNotMatch(view, /購入状況を確認中/);
  assert.match(view, /settled = patient \|\| profile\.state === "error" \|\| /);
});

test("leaving a page from the menu does not carry its scroll position to the next page", () => {
  const lock = readFileSync(new URL("../app/research/use-scroll-lock.ts", import.meta.url), "utf8");
  assert.match(lock, /const unlock = \(restore = true\) =>/);
  assert.match(lock, /left: restore \? x : 0, top: restore \? y : 0/);
  const header = readFileSync(new URL("../app/research/site-header.tsx", import.meta.url), "utf8");
  assert.match(header, /unlock\(samePage\)/);
});

test("the FREE view of the owner works like a FREE member's screen; the iPhone app nudge exists", () => {
  const sheets = readFileSync(new URL("../app/research/account/account-sheets.tsx", import.meta.url), "utf8");
  assert.doesNotMatch(sheets, /preview\s*[=?]|setError\("preview"\)|if \(preview\)/); // no payment-blocking branch for the owner's FREE view
  const view = readFileSync(new URL("../app/research/account/account-view.tsx", import.meta.url), "utf8");
  assert.match(view, /disabled=\{!preview && \(!mode \|\| freeUnverified/);
  // The FREE card goes straight to PayPal (no confirmation sheet); the server picks the plan from currency and period.
  // The resume sheet opens only from 「PROを続ける」 on a stopped plan (見本1-4, owner pack Dec 2).
  assert.equal((view.match(/<UpgradeSheet /g) ?? []).length, 1);
  assert.match(view, /\{sheet === "resume" && stopped && c && <UpgradeSheet ja=\{ja\} mode=\{mode\} refresh=\{refresh\} onClose=\{closePlain\} currency=/);
  assert.match(view, /startCheckout\(mode, refresh, currency, period, consentAt\)/);
  assert.doesNotMatch(view, /planId|plan_id/);
  const pull = readFileSync(new URL("../app/research/pull-to-refresh.tsx", import.meta.url), "utf8");
  assert.match(pull, /window\.scrollTo\(0, 1\)/);
  assert.match(pull, /if \(window\.scrollY > 0\) return;/);
});

test("PRO view and PRO members get a PRO MEMBER badge under the account card", async () => {
  const { readFile } = await import("node:fs/promises");
  const source = await readFile(new URL("../app/research/account/account-view.tsx", import.meta.url), "utf8");
  assert.match(source, /effective === "pro" && \(!owner \|\| preview\)[\s\S]{0,400}PRO MEMBER/);
  const hook = await readFile(new URL("../app/resolute/use-open-at-top.ts", import.meta.url), "utf8");
  assert.match(hook, /window\.scrollTo\(0,0\)/);
});
