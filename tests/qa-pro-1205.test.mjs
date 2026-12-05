import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
const read = path => readFileSync(new URL(`../${path}`, import.meta.url), "utf8");

test("page heading description wraps instead of being cut off on a phone (リゼルに聞く at 390px)", () => {
  const desc = read("app/research/page-heading.module.css").match(/\.desc \{[^}]*\}/)?.[0] ?? "";
  assert.ok(desc, "the .desc rule exists");
  assert.doesNotMatch(desc, /white-space:\s*nowrap|overflow:\s*hidden/);
});

test("RESOLUTE phone-notification toggle keeps its bell beside the label", () => {
  const css = read("app/resolute/pc.module.css");
  assert.match(css, /\.thisDevice > button\[aria-expanded\] \{ display: inline-flex; align-items: center; gap: 7px; align-self: flex-start; \}/);
});
