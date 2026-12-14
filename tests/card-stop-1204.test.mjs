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
const Guide = load("../app/research/account/cancel/card-stop.tsx", { "../copy-button": load("../app/research/account/copy-button.tsx"), "../account-data": { rpFormUrl: (b, n, ja) => `${b}${n ? `&tid=${n}` : ""}${ja ? "" : "&lang=en"}` } }).default;
const card = { paymentNumber: "130940208", autoChargeNumber: "1003650157", stopUrl: "https://credit.j-payment.co.jp/link/creditcard/auto-charge/stop?aid=135796", cancelRequested: true };

test("the stop form guidance uses the existing wording, the two numbers and the stop-form link (JA, EN)", () => {
  const ja = renderToStaticMarkup(createElement(Guide, { ja: true, card, until: "1月3日", heading: "h2" }));
  assert.match(ja, /<h2 class="doneTitle">最後に、カード決済の自動課金を止めてください<\/h2>/);
  assert.match(ja, /止めた後も、1月3日までPROを使えます。/);
  // Owner, Dec 14: no copy button beside the 決済番号 (the form fills it from tid); the 自動課金番号 keeps its own.
  assert.match(ja, /<div class="doneText numbers" data-card-numbers=""><p class="copyRow"><span>決済番号: <b>130940208<\/b><\/span><\/p><p class="copyRow"><span>自動課金番号: <b>1003650157<\/b><\/span><button type="button" class="copy" data-copy="1003650157">コピー<\/button>/);
  assert.match(ja, /href="https:\/\/credit\.j-payment\.co\.jp\/link\/creditcard\/auto-charge\/stop\?aid=135796&amp;tid=130940208" target="_blank" rel="noopener noreferrer">退会フォームを開く</);
  const en = renderToStaticMarkup(createElement(Guide, { ja: false, card, until: "Jan 3" }));
  assert.match(en, /<h1 class="doneTitle">One last step: cancel automatic card payments<\/h1>/);
  assert.match(en, /Open cancellation form</);
  // Owner, Dec 5: English readers get ROBOT PAYMENT's English stop form and no Japanese button name.
  assert.match(en, /href="https:\/\/credit\.j-payment\.co\.jp\/link\/creditcard\/auto-charge\/stop\?aid=135796&amp;tid=130940208&amp;lang=en"/);
  assert.match(en, /Enter these two numbers and select Next, then confirm the cancellation on the next screen\. You can keep using PRO until Jan 3\./);
  assert.doesNotMatch(en, /[\u3040-\u30ff\u4e00-\u9fff]/);
  assert.match(ja, /stop\?aid=135796&amp;tid=130940208" target/);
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
