// Owner decision, Dec 12 (choice b): RESOLUTE's notification features never renew or charge automatically, whatever the payment
// method; the buyer is emailed before they expire and renews by hand. The FAQ, the terms (第21条 / Article 21) and the 特商法 table say so.
//
// RELEASE CHECK (owner: "do not forget when auto-renewal ships"): this test fails as soon as the code can renew a RESOLUTE purchase by
// itself — a card form with ROBOT PAYMENT automatic-billing fields (PR #1255), or the auto-renewal switch read any other way than the
// RESOLUTE_AUTO_RENEWAL_ENABLED flag. When that happens, rewrite the FAQ, 第21条 / Article 21 and the 特商法 rows for automatic renewal
// first (owner and lawyer review), then update this test. The flag itself must stay off in production while these texts are live
// (docs/RESOLUTE-RENEWAL-RELEASE-CHECK.md).
import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { oneTimeFormFields } from "../services/resolute-api/payments/robot-payment.mjs";

const read = path => readFileSync(new URL(path, import.meta.url), "utf8");

test("the FAQ, terms and 特商法 say: no automatic renewal or charge, a notice before expiry, renew by hand (JA and EN)", () => {
  const lp = read("../app/resolute/lp/landing.tsx"), lpEn = read("../app/resolute/lp/landing-en.tsx");
  assert.ok(lp.includes("自動で更新や課金をすることはありません。期限の30日前までにメールでご案内しますので、続けて使う方だけ更新の手続きをしてください。"));
  assert.ok(lp.includes("どの支払方法で購入した場合も、自動で課金されることはありません。"));
  assert.ok(lpEn.includes("These four features never renew or charge you automatically. We’ll email you at least 30 days before they expire, and only those who want to keep them renew."));
  assert.ok(lpEn.includes("Whichever payment method you used, you are never charged automatically."));
  for (const text of [lp, lpEn]) assert.ok(!/自動更新を止める|How do I stop automatic renewal|保存したPayPalで|saved at purchase/.test(text));
  const terms = read("../content/legal/terms.ja.md"), termsEn = read("../content/legal/terms.en.md");
  assert.ok(terms.includes("4. 通知機能は、自動では更新しません。どの支払方法で購入した場合も、更新の料金を自動で課金することはありません。"));
  assert.ok(termsEn.includes("4. The Notification Features do not renew automatically. Whichever payment method you used, the Operator never charges the renewal fee automatically."));
  const commerce = read("../content/legal/commerce.ja.md"), commerceEn = read("../content/legal/commerce.en.md");
  assert.ok(commerce.includes("| 通知機能の更新 | 自動では更新しません。どの支払方法で購入した場合も同じです。"));
  assert.ok(commerceEn.includes("| Renewal of the Notification Features | They do not renew automatically, whichever payment method you used."));
  // No parentheses added in the new lines (owner: 無駄に括弧使わないで).
  for (const line of [...terms.split("\n").filter(l => /^[456]\. /.test(l) && l.includes("更新")), ...commerce.split("\n").filter(l => l.startsWith("| 通知機能の更新"))]) assert.ok(!/[（(]/.test(line), line);
});

test("the code cannot renew a RESOLUTE purchase by itself (fails when card automatic billing or a new auto-renewal switch arrives)", () => {
  const config = { storeId: "123456", successUrl: "https://example.com/ok", failureUrl: "https://example.com/ng", notifyUrl: "https://example.com/n" };
  let form;
  try { form = oneTimeFormFields(config, { id: "12345678-1234-4234-8234-123456789abc", minor: 7980, email: null, language: "ja" }); } catch { form = null; }
  if (form) for (const field of ["actp", "acam", "ac4", "acsf", "actx"]) assert.ok(!(field in form.fields), `RESOLUTE card form has ${field}: update the FAQ/terms first`);
  const robot = read("../services/resolute-api/payments/robot-payment.mjs");
  const oneTime = robot.slice(robot.indexOf("export function oneTimeFormFields("), robot.indexOf("\n}\n", robot.indexOf("export function oneTimeFormFields(")));
  assert.ok(oneTime.includes("return { action: FORM_URL, fields: { ...fields, am: String(minor), tx: '0', sf: '0' } };") && !/actp|acam|ac4/.test(oneTime), "RESOLUTE card form gained automatic billing: update the FAQ/terms first");
  // The only switch for PayPal auto-renewal is the env flag, read the same way in each place (and it stays off in production).
  for (const path of ["../services/resolute-api/payments/runtime.mjs", "../services/resolute-api/payments/live-services.mjs"]) assert.match(read(path), /autoRenewal: ?\(\)=>env\.RESOLUTE_AUTO_RENEWAL_ENABLED === 'true'/);
  assert.match(read("../services/resolute-api/payments/renewal-worker.mjs"), /if \(env\.RESOLUTE_AUTO_RENEWAL_ENABLED !== 'true'\) \{/);
  assert.match(read("../services/resolute-api/payments/engine.mjs"), /autoRenewal = \(\) => false/);
  assert.ok(read("../docs/RESOLUTE-RENEWAL-RELEASE-CHECK.md").includes("RESOLUTE_AUTO_RENEWAL_ENABLED"));
});
