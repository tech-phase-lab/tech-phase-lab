import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { splitAdjustedChange } from "../lib/research/leveraged-etfs.ts";

test("a 1:12 consolidation is taken out of the day change (owner, Dec 3)", () => {
  // APLX: close 24.59, unadjusted previous close 1.95 (+1161%); APLD +2.5%
  const adj = splitAdjustedChange(1161.03, 2.5, 2);
  assert.ok(adj !== null && Math.abs(adj - 5.1) < 1.5, String(adj));
  const astx = splitAdjustedChange(1154.26, 1.9, 2);
  assert.ok(astx !== null && Math.abs(astx) < 10, String(astx));
});
test("normal moves are unchanged and an unexplained jump becomes unknown", () => {
  assert.equal(splitAdjustedChange(8.66, 4.2, 2), 8.66);
  assert.equal(splitAdjustedChange(-30, -15, 2), -30);
  assert.equal(splitAdjustedChange(80, 35, 2), 80);
  assert.equal(splitAdjustedChange(640, 1, 2), null);
  assert.equal(splitAdjustedChange(1200, null, 2), null);
});
test("rows without a pre/after trade keep a grey — while a session is under way", () => {
  const list = readFileSync(new URL("../app/research/price/leveraged-list.tsx", import.meta.url), "utf8");
  assert.match(list, /const slot = !row\.extended && sessionMark \? sessionMark : ""/);
  assert.match(list, /data-ext-none><span className=\{styles\.extNone\}>—<\/span>/);
});
