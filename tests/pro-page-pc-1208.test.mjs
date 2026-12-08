// Owner pack pro-page-pc-1208: on a computer /research/pro puts the PRO card on the left and the FREE card on the right, as the old plan
// page's .stack (two columns, 40px apart, at most 1100px wide, centred); phones (760px and narrower) keep one column, 36px apart.
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import test from "node:test";

const css = readFileSync(new URL("../app/research/account/account.module.css", import.meta.url), "utf8");
const stack = readFileSync(new URL("../app/research/plan-cards.module.css", import.meta.url), "utf8");

test("the PRO page lays the PRO and FREE cards side by side on a computer, as the old plan page", () => {
  assert.ok(css.includes(".page:has(> .plans){max-width:1100px}"));
  assert.ok(css.includes(".page .plans{display:grid;grid-template-columns:repeat(2,minmax(0,1fr));gap:40px;max-width:1100px;margin:0 auto;align-items:stretch}"));
  assert.ok(stack.includes(".stack { display:grid; grid-template-columns:repeat(2,minmax(0,1fr)); gap:40px; max-width:1100px; margin:0 auto; }"));
});

test("phones keep one column, PRO above FREE, 36px apart", () => {
  assert.ok(css.includes("@media (max-width:760px){.page:has(> .plans){max-width:520px}.page .plans{grid-template-columns:minmax(0,1fr);gap:36px}}"));
  assert.ok(stack.includes("@media (max-width:760px) { .stack { grid-template-columns:minmax(0,1fr); gap:36px; } }"));
});
