import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";

// Privacy audit, Dec 7: the full member export (every member's email, name and plan) is for the owner accounts only, with the same
// check as the members page. ownerIdentity() itself (owner account AND server-verified admin/MFA) is tested in account-api-security.
const route = readFileSync(new URL("../app/api/research/member/export/route.ts", import.meta.url), "utf8");
const members = readFileSync(new URL("../app/api/research/account/admin/members/route.ts", import.meta.url), "utf8");

test("the member export checks the owner identity before it reads any member", () => {
  assert.match(route, /import \{ ownerIdentity \} from "@\/lib\/account\/server";/);
  const check = route.indexOf("await ownerIdentity()");
  assert.ok(check > 0, "the export calls ownerIdentity()");
  assert.ok(check < route.indexOf("clerkClient()"), "the check comes before the member list is read");
  assert.ok(check < route.indexOf("getUserList"), "the check comes before the member list is read");
  // A refused check answers 403 and nothing else.
  assert.match(route, /try \{ await ownerIdentity\(\); \} catch \{ return new Response\("Forbidden", \{status:403, headers\}\); \}/);
  // The old check (any account with isAdmin, including a `role: admin` flag on a non-owner account) is gone.
  assert.doesNotMatch(route, /member\.isAdmin/);
});

test("the members page and the export use the same owner check", () => {
  assert.match(members, /await ownerIdentity\(\);/);
});
