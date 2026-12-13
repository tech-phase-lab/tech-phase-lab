import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { deskCovered } from "../lib/research/home-desk.ts";
import { OWNER_ACCOUNT_ID, PRODUCTION_OWNER_ACCOUNT_ID, isOwnerAccount } from "../lib/membership/entitlements.ts";

const tools = readFileSync(new URL("../app/research/home-tools.tsx", import.meta.url), "utf8");

test("home RIZEL'S DESK: FREE and signed-out get the covered card once settled; PRO and the owner's accounts see the open desk", () => {
  assert.equal(deskCovered("free", true), true);
  assert.equal(deskCovered(null, true), true);   // signed out
  assert.equal(deskCovered("free", false), false); // before the check answers
  assert.equal(deskCovered("pro", true), false);
  // Operator access (AGENTS.md): both owner accounts are recognised and read as PRO, so they see the open desk; only the owner's explicit FREE preview is covered.
  for (const id of [OWNER_ACCOUNT_ID, PRODUCTION_OWNER_ACCOUNT_ID]) {
    assert.equal(isOwnerAccount(id), true);
    assert.equal(deskCovered("pro", true), false);
  }
});

test("covered card: one link to /research/pro, the inner links inert, no 「PROの限定機能を見る」", () => {
  assert.match(tools, /covered && <ProOverlay lang=\{lang\} \/>/);
  assert.match(readFileSync(new URL("../app/research/pro-overlay.tsx", import.meta.url), "utf8"), /<Link href="\/research\/pro" className=\{styles\.deskOverlay\}>/);
  assert.match(tools, /<div inert=\{covered \|\| undefined\}>\n\s*<Link href="\/research\/notes"/);
  assert.doesNotMatch(tools, /PROの限定機能を見る|Explore PRO-exclusive/);
  assert.match(tools, /deskCovered\(plan, settled\)/);
  assert.match(readFileSync(new URL("../app/research/home-tools.module.css", import.meta.url), "utf8"), /a\.deskOverlay\{pointer-events:auto;/);
});
