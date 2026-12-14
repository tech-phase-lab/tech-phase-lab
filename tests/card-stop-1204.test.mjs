// Owner, Dec 4: a card contract counts as stopped only when ROBOT PAYMENT's stop notice (rst=4) arrives; until then the billing
// page shows the stop form and its two numbers again on every visit. Owner accounts keep full access throughout.
import { legalModule } from "./support-legal-modules.mjs";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { createRequire } from "node:module";
import test from "node:test";
import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import ts from "typescript";
import { OWNER_ACCOUNT_ID, PRODUCTION_OWNER_ACCOUNT_ID, isOwnerAccount, productionOwnerMode } from "../lib/membership/entitlements.ts";
import { cardCheckoutAllowed } from "../lib/membership/card-payment.ts";

const require = createRequire(import.meta.url);
const read = path => readFileSync(new URL(path, import.meta.url), "utf8");
function load(path, stubs = {}) {
  const out = ts.transpileModule(read(path), { compilerOptions: { module: ts.ModuleKind.CommonJS, jsx: ts.JsxEmit.ReactJSX, target: ts.ScriptTarget.ES2022 } }).outputText;
  const mod = { exports: {} };
  new Function("require", "module", "exports", out)(id => id.endsWith(".module.css") ? { default: new Proxy({}, { get: (_, key) => String(key) }) } : id in stubs ? stubs[id] : legalModule(id) ?? require(id), mod, mod.exports);
  return mod.exports;
}
const Guide = load("../app/research/account/cancel/card-stop.tsx", { "../copy-button": load("../app/research/account/copy-button.tsx"), "../../phrases": load("../app/research/phrases.tsx", { "@/lib/research/phrase-breaks": await import("../lib/research/phrase-breaks.ts") }), "../account-data": { rpFormUrl: (b, n, ja) => `${b}${n ? `&tid=${n}` : ""}${ja ? "" : "&lang=en"}` } }).default;
const card = { paymentNumber: "130940208", autoChargeNumber: "1003650157", stopUrl: "https://credit.j-payment.co.jp/link/creditcard/auto-charge/stop?aid=135796", cancelRequested: true };

test("the stop form guidance: the owner's wording, the 自動課金番号 in its box, and the stop-form link (JA, EN; owner pack card-stop-1214)", () => {
  const ja = renderToStaticMarkup(createElement(Guide, { ja: true, card, until: "1月3日", heading: "h2" }));
  const text = html => html.replace(/<[^>]+>/g, "");
  assert.match(ja, /<h2 class="doneTitle balance">/);
  assert.match(text(ja), /^カード決済の自動課金を止める下記の番号をコピーしたあとに退会フォームを開き、解約の手続きを進めてください。止めたあとも1月3日まではPROが使えます。/);
  // Phrases: breaks only between phrases, never inside 「止めたあとも」.
  assert.match(ja, /<p class="doneText balance"><span style="word-break:keep-all;overflow-wrap:anywhere">下記の<wbr\/>/);
  assert.match(ja, /止めたあとも<wbr\/>/);
  assert.match(ja, /<wbr\/><span style="white-space:nowrap">退会フォームを開き、<\/span><wbr\/>/);
  assert.doesNotMatch(ja, /<br/);
  // Only the 自動課金番号 (owner, Dec 14): the form fills the 決済番号 from tid.
  assert.match(ja, /<div class="numbers" data-card-numbers=""><span class="numberLabel">自動課金番号<\/span><span class="numberRow"><b>1003650157<\/b><button type="button" class="copy" data-copy="1003650157">コピー<\/button><\/span><\/div>/);
  assert.doesNotMatch(ja, /決済番号|130940208<\/b>/);
  assert.match(ja, /href="https:\/\/credit\.j-payment\.co\.jp\/link\/creditcard\/auto-charge\/stop\?aid=135796&amp;tid=130940208" target="_blank" rel="noopener noreferrer">退会フォームを開く</);
  assert.match(renderToStaticMarkup(createElement(Guide, { ja: true, card, until: null })), /止めたあとも<wbr\/>期間の<wbr\/>終わりまでは/);
  const en = renderToStaticMarkup(createElement(Guide, { ja: false, card, until: "Jan 3" }));
  assert.match(en, /<h1 class="doneTitle balance">Cancel automatic card payments<\/h1>/);
  assert.match(en, /<p class="doneText balance">Copy the number below, then open the cancellation form and follow the steps\. You can keep using PRO until Jan 3\.<\/p>/);
  assert.match(en, /<span class="numberLabel">Recurring payment number<\/span>/);
  assert.match(en, /Open cancellation form</);
  // Owner, Dec 5: English readers get ROBOT PAYMENT's English stop form and no Japanese button name.
  assert.match(en, /href="https:\/\/credit\.j-payment\.co\.jp\/link\/creditcard\/auto-charge\/stop\?aid=135796&amp;tid=130940208&amp;lang=en"/);
  assert.match(renderToStaticMarkup(createElement(Guide, { ja: false, card, until: null })), /until the end of the paid period\./);
  assert.doesNotMatch(en, /[\u3040-\u30ff\u4e00-\u9fff]/);
  // No 自動課金番号: no box at all.
  assert.doesNotMatch(renderToStaticMarkup(createElement(Guide, { ja: true, card: { ...card, autoChargeNumber: null }, until: null })), /data-card-numbers|自動課金番号/);
});

test("English readers open ROBOT PAYMENT's card-change form in English (owner, Dec 5)", () => {
  const billing = read("../app/research/account/billing/screen.tsx");
  assert.match(billing, /<a href=\{rpFormUrl\(card\.changeUrl, card\.paymentNumber, ja\)\} target="_blank" rel="noopener noreferrer">\{t\("変更", "Change"\)\} ›<\/a>/);
});

test("billing shows the guidance on every visit while the stop is pending; the cancel screen shares it", () => {
  const billing = read("../app/research/account/billing/screen.tsx");
  assert.match(billing, /state\?\.kind === "active"\) body = <>\s*\{\/\*[^]*?\*\/\}\s*\{card\?\.cancelRequested && card\.stopUrl && card\.paymentNumber && card\.autoChargeNumber && <CardStopGuide /);
  const cancel = read("../app/research/account/cancel/screen.tsx");
  assert.match(cancel, /contract\?\.card\?\.cancelRequested && contract\.status === "active" \? contract\.card : null/);
  assert.match(cancel, /<CardStopGuide ja=\{ja\} card=\{pendingStop\} until=\{until\}>/);
  // The service no longer reports 「解約する」 alone as stopped.
  const service = read("../services/tech-phase-billing/card.mjs");
  assert.doesNotMatch(service, /const stopping = /);
});

test("owner accounts keep full access: both owner IDs are owners, may use card checkout, and production owner mode stays on", () => {
  for (const owner of [OWNER_ACCOUNT_ID, PRODUCTION_OWNER_ACCOUNT_ID]) {
    assert.equal(isOwnerAccount(owner), true);
    assert.equal(cardCheckoutAllowed({ ROBOT_PAYMENT_ENABLED: "true", ROBOT_PAYMENT_STORE_ID: "135796" }, owner), true);
  }
  assert.equal(productionOwnerMode(PRODUCTION_OWNER_ACCOUNT_ID, true, "production"), true);
});

test("Dec 6: the stop and change forms open with the 決済番号 already filled in (tid); one tap stops it where the stop API is set up", () => {
  const { rpFormUrl } = load("../app/research/account/account-data.ts", { "@/lib/research/display-time": require("../lib/research/display-time.ts") });
  const stop = "https://credit.j-payment.co.jp/link/creditcard/auto-charge/stop?aid=135796";
  assert.equal(rpFormUrl(stop, "130940208", true), `${stop}&tid=130940208`);
  assert.equal(rpFormUrl(stop, "130940208", false), `${stop}&tid=130940208&lang=en`);
  assert.equal(rpFormUrl(stop, null, true), stop);
  for (const [file, call] of [["../app/research/account/cancel/card-stop.tsx", "rpFormUrl(card.stopUrl, card.paymentNumber, ja)"],
    ["../app/research/account/billing/card-change-sheet.tsx", "rpFormUrl(changeUrl, paymentNumber, ja)"], ["../app/research/account/billing/screen.tsx", "rpFormUrl(card.changeUrl, card.paymentNumber, ja)"]])
    assert.ok(read(file).includes(call), file);
  // With ROBOT_PAYMENT_API_TRANSPORT (static IP registered at ROBOT PAYMENT), 「解約する」 stops the auto-charge itself: no form at all.
  assert.match(read("../services/tech-phase-billing/card.mjs"), /if \(api\?\.available && sub\.rp_acid\) \{\s*try \{ await api\.stopAutoBilling\(sub\.rp_acid\); await cards\.stopped\(userId, id\); return \{ status: 'cancelled' \}; \}/);
});
