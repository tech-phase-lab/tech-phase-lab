// Owner, Dec 14: spacing only. The stop guidance leaves room between the 自動課金番号 row and the red 「退会フォームを開く」 button; the
// subscribed PRO card on the account page is a little tighter inside and RESOLUTE sits a little higher, with the space around
// 「PROを解約する」 unchanged. The PRO page (/research/pro) keeps its card as it was. Owner accounts keep full access.
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import test from "node:test";
import { OWNER_ACCOUNT_ID, PRODUCTION_OWNER_ACCOUNT_ID, isOwnerAccount } from "../lib/membership/entitlements.ts";

const read = path => readFileSync(new URL(path, import.meta.url), "utf8");

test("the stop guidance: the number box sits 20px below the text and 18px above the red button (owner pack card-stop-1214)", () => {
  const css = read("../app/research/account/cancel/styles.module.css");
  assert.match(css, /\.numbers\{display:flex;flex-direction:column;align-items:center;gap:8px;margin:20px 0 18px;padding:14px 12px;border:1px solid #232c42;border-radius:14px\}/);
  assert.match(css, /\.numberLabel\{font-size:12px;color:#8c95a8\}/);
  assert.match(css, /\.numberRow\{display:flex;align-items:center;justify-content:center;gap:12px\}/);
  assert.match(css, /\.numberRow b\{font-size:22px;font-weight:700;letter-spacing:\.04em\}/);
  assert.match(css, /\.balance\{\}/); // owner, Dec 15: the text simply flows (no balance)
  // The billing page's stop guidance (not inside the cancel page's .page) shows the same red button (owner, Dec 14).
  assert.match(css, /\.page \.stop,\.done \.stop\{display:flex;[^}]*height:56px;[^}]*background:#b92a3a;color:#fff;/);
  assert.match(read("../app/research/account/cancel/card-stop.tsx"), /\{card\.autoChargeNumber && <div className=\{styles\.numbers\} data-card-numbers="">/);
});

test("account page PRO card: tighter inside, RESOLUTE higher, 「PROを解約する」 keeps its own margin", () => {
  const css = read("../app/research/account/account.module.css");
  assert.match(css, /\.page \.sl\+\.pro\{padding:16px 18px 15px\}/);
  assert.match(css, /\.page \.sl\+\.pro \.price\{margin-top:10px\}/);
  assert.match(css, /\.page \.sl\+\.pro \.pair\{margin-top:10px\}/);
  assert.match(css, /\.page \.cancelLink\+\.sl\{margin-top:18px\}/);
  // Unchanged: the shared card rule (the PRO page) and the link's own spacing.
  assert.match(css, /\.page \.pro\{padding:18px 18px 18px;border-radius:20px\}/);
  assert.match(css, /\.page \.cancelLink\{display:block;width:fit-content;margin:16px auto 0;padding:10px 4px;/);
  // On the account page the card follows the 「PROプラン」 label; on the PRO page it does not (so .sl+.pro never applies there).
  const view = read("../app/research/account/account-view.tsx");
  assert.match(view, /<div className=\{styles\.sl\}>\{t\("PROプラン", "PRO plan"\)\}<\/div>\s*\{effective === "free" \? <>\{compactCard\}\{renewLink\}<\/> : planCard\}/);
});

test("owner accounts are still owners", () => {
  for (const id of [OWNER_ACCOUNT_ID, PRODUCTION_OWNER_ACCOUNT_ID]) assert.equal(isOwnerAccount(id), true);
});
