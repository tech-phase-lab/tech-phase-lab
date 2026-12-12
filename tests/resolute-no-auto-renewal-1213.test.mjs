// Owner order, Dec 13 (replaces the Dec 12 "no automatic renewal for any method"): RESOLUTE bought by CARD renews every year by
// ROBOT PAYMENT's automatic billing; PayPal and bank transfer never renew automatically (PayPal Vault is not approved; bank cannot).
// The FAQ, the terms (第21条 / Article 21), the 特商法 table, the checkout sheet and the receipt mails say so.
//
// RELEASE CHECK (owner: "do not forget"): this test pins that state. It fails when the card first purchase loses its automatic-billing
// fields, when PayPal auto-renewal is switched any other way than the RESOLUTE_AUTO_RENEWAL_ENABLED flag (which stays off in
// production), when card renewal is switched any other way than RESOLUTE_CARD_AUTO_RENEWAL_ENABLED, or when the texts change. When that
// happens, fix the texts first (owner and lawyer review), then this test (docs/RESOLUTE-RENEWAL-RELEASE-CHECK.md).
import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { oneTimeFormFields, resoluteAutoFormFields } from "../services/resolute-api/payments/robot-payment.mjs";
import { RESOLUTE_RENEWAL_ROWS } from "../app/resolute/pay-rows.ts";

const read = path => readFileSync(new URL(path, import.meta.url), "utf8");
const brackets = /[（(]/;

test("the FAQ says: card renews every year automatically, PayPal and bank transfer do not (JA and EN)", () => {
  const lp = read("../app/resolute/lp/landing.tsx"), lpEn = read("../app/resolute/lp/landing-en.tsx");
  for (const line of [
    "カードでお支払いの場合、1年後に同じカードで自動的に更新されます。PayPal・銀行振込でお支払いの場合、自動では更新されません。期限の30日前までにメールでご案内しますので、続けて使う方だけ更新の手続きをしてください。",
    "<p>更新時のお支払いは5,980円です。更新の時にTech Phase PROの会員なら3,980円です。カードでお支払いの場合、1年後に同じカードで自動的に更新されます。更新日の30日前にメールでご案内します。",
    "更新日の30日前にメールでご案内します。更新日の前日まで、アカウントページから止められます。",
  ]) { assert.ok(lp.includes(line), line); assert.ok(!brackets.test(line), line); }
  assert.ok(lpEn.includes("If you pay by card, they renew automatically on the same card after one year. The renewal payment is 5,980 yen, or 3,980 yen for Tech Phase PRO members. If you pay with PayPal, they don’t renew automatically."));
  assert.ok(lpEn.includes("We’ll email you 30 days before the renewal date. You can stop it on your account page until the day before.</p>"));
  // The old "never renews, whatever the method" promise is gone.
  for (const text of [lp, lpEn]) assert.ok(!/どの支払方法で購入した場合も、自動で課金|Whichever payment method you used, you are never charged automatically|These four features never renew/.test(text));
});

test("第21条 / Article 21 and the 特商法 rows say the same (JA and EN), without parentheses in the new lines", () => {
  const terms = read("../content/legal/terms.ja.md"), termsEn = read("../content/legal/terms.en.md");
  const ja = [
    "4. クレジットカードで購入した場合、通知機能は1年ごとに自動で更新します。期間が終わる日を更新日とし、更新日に、購入時に登録されたクレジットカードで第2項の更新の料金を自動で課金し、通知機能を使える期間を1年間延ばします。",
    "5. クレジットカードによる自動更新は、更新日の前日までに、アカウント画面又は株式会社ROBOT PAYMENTの停止フォームで止められます。止めたときは、期間の終わりに通知機能が終わり、更新の料金はかかりません。",
    "6. PayPal又は銀行振込で購入した場合、通知機能は自動では更新せず、更新の料金を自動で課金することもありません。",
  ];
  for (const line of ja) { assert.ok(terms.includes(line), line); assert.ok(!brackets.test(line), line); }
  assert.ok(termsEn.includes("4. If you purchased by credit card, the Notification Features renew automatically every year."));
  assert.ok(termsEn.includes("6. If you purchased with PayPal or by bank transfer, the Notification Features do not renew automatically and the Operator never charges the renewal fee automatically."));
  const commerce = read("../content/legal/commerce.ja.md"), commerceEn = read("../content/legal/commerce.en.md");
  const row = commerce.split("\n").find(l => l.startsWith("| 通知機能の更新 |"));
  assert.ok(row.includes("クレジットカードで購入した場合は、1年ごとに自動で更新します。") && row.includes("PayPalと銀行振込で購入した場合は、自動では更新しません。"));
  assert.ok(!brackets.test(row), row);
  assert.ok(commerce.split("\n").find(l => l.startsWith("| 支払時期 |") && l.includes("通知機能")).includes("更新日に登録されたクレジットカードで自動で課金します。PayPalと銀行振込で購入した場合は、利用者が更新の手続きをした時に支払い、自動で課金することはありません"));
  assert.ok(commerceEn.includes("| Renewal of the Notification Features | If you purchased by credit card, they renew automatically every year."));
  // The generated pages carry the same text (node scripts/legal-sync.mjs).
  assert.ok(read("../lib/legal/terms-ja.ts").includes("クレジットカードで購入した場合、通知機能は1年ごとに自動で更新します。"));
  assert.ok(read("../lib/legal/commerce-ja.ts").includes("クレジットカードで購入した場合は、1年ごとに自動で更新します。"));
});

test("the checkout sheet: card = automatic renewal with the fee, PayPal and bank = none, a notice 30 days before", () => {
  assert.deepEqual(RESOLUTE_RENEWAL_ROWS.ja, { card: "1年後に同じカードで自動的に更新されます。更新時のお支払いは5,980円、PRO会員は3,980円です。更新日の前日まで、アカウントページから止められます。",
    paypal: "自動では更新されません。期限の30日前までにメールでご案内します。", bank: "自動では更新されません。期限の30日前までにメールでご案内します。" });
  assert.equal(RESOLUTE_RENEWAL_ROWS.en.card, "Renews automatically on the same card after one year. The renewal payment is ¥5,980, or ¥3,980 for PRO members. You can stop it on your account page until the day before.");
  // Plain sentences, no parenthetical lists (owner, Dec 13).
  for (const line of [...Object.values(RESOLUTE_RENEWAL_ROWS.ja), ...Object.values(RESOLUTE_RENEWAL_ROWS.en)]) assert.ok(!brackets.test(line), line);
  for (const path of ["../app/resolute/lp/buy-button.tsx", "../app/resolute/checkout/live-screen.tsx"]) assert.match(read(path), /renewal=\{(kind==="initial" \? )?RESOLUTE_RENEWAL_ROWS\[language\]/);
});

test("the code: card first purchase registers yearly automatic billing; PayPal auto-renewal stays behind its own flag", () => {
  const config = { enabled: true, storeId: "123456" };
  const id = "12345678-1234-4234-8234-123456789abc";
  // The one-time form (manual renewal by card) has no automatic billing; the first purchase form has it, yearly, at the renewal fee.
  const once = oneTimeFormFields(config, { id, minor: 5980, email: null, language: "ja" });
  for (const field of ["actp", "acam", "ac4"]) assert.ok(!(field in once.fields));
  const auto = resoluteAutoFormFields(config, { id, minor: 7980, renewalMinor: 5980, renewalAt: "2027-12-15T03:00:00.000Z", language: "ja", now: Date.parse("2026-12-15T03:00:00Z") });
  assert.equal(auto.fields.am, "7980"); assert.equal(auto.fields.actp, "8"); assert.equal(auto.fields.acam, "5980"); assert.equal(auto.fields.ac4, "2027/12/15");
  const engine = read("../services/resolute-api/payments/engine.mjs");
  assert.match(engine, /autoRenewal = \(\) => false/);
  assert.match(engine, /cardAutoRenewal = \(\) => false/);
  assert.match(engine, /const auto=body\.kind === 'initial' && cardAutoRenewal\(\);\n\s+if\(auto && !\(await cardRenewalOn\(\)\)\) reject\('PAYMENT_DISABLED',503\);/);
  // Switches: PayPal only by RESOLUTE_AUTO_RENEWAL_ENABLED, card only by RESOLUTE_CARD_AUTO_RENEWAL_ENABLED.
  for (const path of ["../services/resolute-api/payments/runtime.mjs", "../services/resolute-api/payments/live-services.mjs"]) assert.match(read(path), /autoRenewal: ?\(\)=>env\.RESOLUTE_AUTO_RENEWAL_ENABLED === 'true'/);
  assert.match(read("../services/resolute-api/payments/live-services.mjs"), /cardAutoRenewal:\(\)=>env\.RESOLUTE_CARD_AUTO_RENEWAL_ENABLED === 'true'/);
  const worker = read("../services/resolute-api/payments/renewal-worker.mjs");
  assert.match(worker, /const paypalCharging = env\.RESOLUTE_AUTO_RENEWAL_ENABLED === 'true', cardRenewal = env\.RESOLUTE_CARD_AUTO_RENEWAL_ENABLED === 'true';/);
  assert.match(worker, /charge: paypalCharging/);
  const doc = read("../docs/RESOLUTE-RENEWAL-RELEASE-CHECK.md");
  assert.ok(doc.includes("RESOLUTE_CARD_AUTO_RENEWAL_ENABLED") && doc.includes("**`false` のまま**"));
});
