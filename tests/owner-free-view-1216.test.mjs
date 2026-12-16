// Owner, Dec 16 (「運営者でもFREEにしたらFREEの機能しか使えないようにして」): the owner previewing FREE gets FREE only.
import test from "node:test";
import assert from "node:assert/strict";
import { proPageAllowed } from "../lib/membership/pro-access.ts";
import { OWNER_ACCOUNT_ID, PRODUCTION_OWNER_ACCOUNT_ID } from "../lib/membership/entitlements.ts";

test("the owner previewing FREE is locked out of PRO pages and APIs; the owner otherwise keeps every feature", () => {
  for (const owner of [OWNER_ACCOUNT_ID, PRODUCTION_OWNER_ACCOUNT_ID]) {
    assert.equal(proPageAllowed({ status: "signed-in", plan: "free", userId: owner, testing: true }), false);
    assert.equal(proPageAllowed({ status: "signed-in", plan: "pro", userId: owner, testing: true, accessExpiresAt: Date.now() + 3_600_000 }), true, "previewing PRO");
    assert.equal(proPageAllowed({ status: "signed-in", plan: "free", userId: owner }), true, "operator access outside the FREE preview");
  }
});
