// Owner pack account-bottom-1203: the account page's bottom part. スマホ通知 by member type (locked for FREE without RESOLUTE,
// RESOLUTE only for FREE with RESOLUTE, decided on the server before anything is drawn), お問い合わせ as a small sheet (copy the
// address or open Gmail, no mailto:), and アカウントを削除 as the last row of the support card. Owner accounts keep full access.
import { legalModule } from "./support-legal-modules.mjs";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { createRequire } from "node:module";
import test from "node:test";
import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import ts from "typescript";
import { notificationPageAccess } from "../lib/research/push-resolute-access.ts";
import { OWNER_ACCOUNT_ID, PRODUCTION_OWNER_ACCOUNT_ID } from "../lib/membership/entitlements.ts";

const require = createRequire(import.meta.url);
const read = path => readFileSync(new URL(path, import.meta.url), "utf8");
function load(path, stubs = {}) {
  const out = ts.transpileModule(read(path), { compilerOptions: { module: ts.ModuleKind.CommonJS, jsx: ts.JsxEmit.ReactJSX, target: ts.ScriptTarget.ES2022 } }).outputText;
  const mod = { exports: {} };
  new Function("require", "module", "exports", out)(id => id.endsWith(".module.css") ? { default: new Proxy({}, { get: (_, key) => String(key) }) } : id in stubs ? stubs[id] : legalModule(id) ?? require(id), mod, mod.exports);
  return mod.exports;
}

const now = Date.UTC(2026, 11, 3);
const free = id => ({ status: "signed-in", plan: "free", accessExpiresAt: 0, userId: id });

test("owner accounts get the full notifications page in every state, even with a FREE plan and no RESOLUTE answer", () => {
  for (const id of [OWNER_ACCOUNT_ID, PRODUCTION_OWNER_ACCOUNT_ID]) {
    for (const until of [undefined, 0]) assert.deepEqual(notificationPageAccess(free(id), until, now), { pro: true, resolute: false });
    assert.deepEqual(notificationPageAccess({ ...free(id), plan: "pro", accessExpiresAt: now + 1000 }, undefined, now), { pro: true, resolute: false });
  }
});

test("FREE without RESOLUTE goes back to the account page; FREE with RESOLUTE sees the RESOLUTE row only; PRO sees everything", () => {
  assert.equal(notificationPageAccess(free("user_free1"), 0, now), "account");
  assert.equal(notificationPageAccess(free("user_free1"), now / 1000 - 10, now), "account");
  assert.deepEqual(notificationPageAccess(free("user_res1"), now / 1000 + 3600, now), { pro: false, resolute: true });
  // RESOLUTE could not be asked: nothing PRO is drawn.
  assert.deepEqual(notificationPageAccess(free("user_res1"), undefined, now), { pro: false, resolute: false });
  assert.deepEqual(notificationPageAccess({ ...free("user_pro1"), plan: "pro", accessExpiresAt: now + 1000 }, undefined, now), { pro: true, resolute: false });
  assert.equal(notificationPageAccess({ ...free("user_pro1"), plan: "pro", accessExpiresAt: now - 1000 }, 0, now), "account");
  assert.equal(notificationPageAccess({ status: "signed-out", plan: "free" }, undefined, now), null);
  assert.deepEqual(notificationPageAccess({ status: "unavailable", plan: "free" }, undefined, now), { pro: false, resolute: false });
});

test("the notifications page decides on the server and redirects before drawing anything", () => {
  const page = read("../app/research/notifications/page.tsx");
  assert.doesNotMatch(page, /^"use client"/);
  assert.match(page, /if \(access === "account"\) redirect\("\/research\/account"\);/);
  assert.match(page, /proPageAllowed\(member\)/);
  const view = read("../app/research/notifications/notifications-view.tsx");
  assert.match(view, /\{pro && <ProTag \/>\}/);
  assert.match(view, /initialAccess=\{access\}/);
  assert.match(read("../app/research/notification-settings.tsx"), /useState<[^>]+>\(initialAccess \?\? \{ pro: true, resolute: false \}\)/);
});

test("FREE with RESOLUTE: only this device and the RESOLUTE row, no PRO rows and no 詳しい設定", () => {
  const view = load("../app/research/notification-page-view.tsx", {
    "@/lib/research/intake": { providers: [{ ticker: "NVDA" }], earningsOnlyProviders: [{ ticker: "ARM" }] },
    "@/lib/research/home-install": { SHOW_EVENT: "x", installContext: () => "none", isStandalone: () => false },
    "@/lib/research/quiet-hours": require("../lib/research/quiet-hours.ts"),
    "./notification-icons": { icons: new Proxy({}, { get: () => null }) },
  }).default;
  const props = { lang: "ja", state: "on", label: "", busy: false, starting: false, usable: true, hasSubscription: true, message: "", testSent: false, received: false,
    prefs: null, prefsState: "ready", prefsMessage: "", onPrefs() {}, onToggle() {}, onDisable() {}, onTest() {}, onRetry() {}, onStatus() {}, onReceived() {} };
  const resolute = renderToStaticMarkup(createElement(view, { ...props, access: { pro: false, resolute: true } }));
  assert.match(resolute, /この端末の通知/);
  assert.match(resolute, /RESOLUTE（暴落アラート）/);
  for (const word of ["詳しい設定", "目標株価の変更", "経済指標", "ひとりごと", "おやすみモード"]) assert.ok(!resolute.includes(word), word);
  assert.match(resolute, /テスト通知を送る/);
  const pro = renderToStaticMarkup(createElement(view, { ...props, access: { pro: true, resolute: true } }));
  for (const word of ["詳しい設定", "目標株価の変更", "RESOLUTE（暴落アラート）", "おやすみモード", "テスト通知を送る"]) assert.ok(pro.includes(word), word);
});

test("account page: the locked row is not a link, RESOLUTE buyers get their own row, PRO keeps the PRO row", () => {
  const src = read("../app/research/account/account-view.tsx");
  assert.match(src, /<div className=\{`\$\{styles\.row\} \$\{styles\.rowLocked\}`\} aria-disabled="true" data-notify-locked="">/);
  assert.match(src, /freeView && \(preview \|\| resolute\.state === "none"\)/);
  assert.match(src, /resolute\.state === "bought" \? row\(I\.bell, notifyLabel, \{ href: "\/research\/notifications", sub: t\("RESOLUTEの暴落アラート", "RESOLUTE crash alerts"\) \}\)/);
  assert.match(src, /const freeView = effective === "free" && \(!owner \|\| preview\);/);
  assert.match(src, /: row\(I\.bell, notifyLabel, \{ href: "\/research\/notifications", pro: true \}\);/);
});

test("contact opens a sheet (no FAQ link, no mailto:) and deletion is the last row of the support card", () => {
  const src = read("../app/research/account/account-view.tsx");
  assert.match(src, /row\(I\.mail, t\("お問い合わせ", "Contact"\), \{ onClick: \(\) => setSheet\("contact"\), sub: SUPPORT_EMAIL \}\)/);
  assert.doesNotMatch(src, /mailto:/);
  assert.doesNotMatch(src, /delBlock|delOpen|アカウントの削除", "Delete account"\)\}<\/h2>/);
  const support = src.slice(src.indexOf('t("サポート", "Support")'), src.indexOf("styles.foot"));
  assert.ok(support.indexOf("プライバシーポリシー") < support.indexOf('row(I.trash, t("アカウントを削除", "Delete account"), { onClick: () => setSheet("delete")'));
  assert.ok(support.indexOf('row(I.trash') < support.indexOf("      </div>\n    </>}"));
  const sheets = read("../app/research/account/account-sheets.tsx");
  assert.doesNotMatch(sheets, /mailto:/);
});

test("contact sheet: the address, copy, Gmail and close; Gmail with the address filled in on iPhone and elsewhere", () => {
  const sheets = load("../app/research/account/account-sheets.tsx", {
    "@/lib/membership/billing-client": {}, "@/lib/membership/paypal-sdk": {}, "./avatars": { INITIAL: "initial", TILES: [], tileBackground: () => "", tileById: () => null },
    "./billing/billing-data": { dayLabel: () => "" },
  });
  assert.equal(sheets.SUPPORT_EMAIL, "support@techphase.app");
  assert.equal(sheets.GMAIL_APP, "googlegmail://co?to=support@techphase.app");
  assert.equal(sheets.GMAIL_WEB, "https://mail.google.com/mail/?view=cm&fs=1&to=support@techphase.app");
  assert.equal(sheets.isIos("Mozilla/5.0 (iPhone; CPU iPhone OS 18_0 like Mac OS X)"), true);
  assert.equal(sheets.isIos("Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7)", 5), true);
  assert.equal(sheets.isIos("Mozilla/5.0 (Linux; Android 15; Pixel 9)"), false);
  assert.equal(sheets.isIos("Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7)", 0), false);
  const ja = renderToStaticMarkup(createElement(sheets.ContactSheet, { ja: true, onClose() {} }));
  for (const word of ["お問い合わせ", "support@techphase.app", "アドレスをコピー", "Gmailで開く", "閉じる"]) assert.ok(ja.includes(word), word);
  const en = renderToStaticMarkup(createElement(sheets.ContactSheet, { ja: false, onClose() {} }));
  for (const word of ["Contact", "Copy address", "Open in Gmail", "Close"]) assert.ok(en.includes(word), word);
  const src = read("../app/research/account/account-sheets.tsx");
  assert.match(src, /setTimeout\(\(\) => setCopied\(false\), 2000\)/);
  assert.match(src, /t\("コピーしました", "Copied"\)/);
  // No gold on the FREE contact sheet: a plain sheet, a neutral handle, mint and neutral buttons.
  const css = read("../app/research/account/account.module.css");
  const rules = css.split("\n").filter(line => /contactSheet|contactAddr|nbtO/.test(line)).join("\n");
  assert.doesNotMatch(rules, /e7c982|6b5a2e|3a3220|var\(--gold\)/);
});

test("FREE with RESOLUTE: the device card, its button and the RESOLUTE switch are mint, never gold; PRO keeps gold", () => {
  const view = read("../app/research/notification-page-view.tsx");
  assert.match(view, /<div className=\{`\$\{styles\.page\} \$\{pro \? "" : styles\.free\}`\}(?: style=\{p\.pending \? \{ visibility: "hidden" \} : undefined\} aria-busy=\{p\.pending \|\| undefined\})?>/);
  const rules = read("../app/research/notification-page.module.css").split("\n").filter(line => line.startsWith(".free ")).join("\n");
  for (const part of [".status", ".bell", ".bellOn", ".statusOn", ".statusOff", ".switchOn", ".switchOn::after"]) assert.ok(rules.includes(`.free ${part} {`), part);
  assert.doesNotMatch(rules, /gold|6b5a2e|e7c982|217,181,106/);
  assert.match(rules, /5de0b0/);
});
