// Owner, Dec 14: spacing only. The stop guidance leaves room between the 自動課金番号 row and the red 「退会フォームを開く」 button; the
// subscribed PRO card on the account page is a little tighter inside and RESOLUTE sits a little higher, with the space around
// 「PROを解約する」 unchanged. The PRO page (/research/pro) keeps its card as it was. Owner accounts keep full access.
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import test from "node:test";
import { OWNER_ACCOUNT_ID, PRODUCTION_OWNER_ACCOUNT_ID, isOwnerAccount } from "../lib/membership/entitlements.ts";

const read = path => readFileSync(new URL(path, import.meta.url), "utf8");

test("the stop guidance: room below the numbers, before the red button", () => {
  const css = read("../app/research/account/cancel/styles.module.css");
  assert.match(css, /\.doneText\.numbers\{margin-bottom:24px\}/);
  assert.match(read("../app/research/account/cancel/card-stop.tsx"), /className=\{`\$\{styles\.doneText\} \$\{styles\.numbers\}`\} data-card-numbers=""/);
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
