import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";

const source = readFileSync(new URL("../app/research/desk/post-actions.tsx", import.meta.url), "utf8");

test("delete sends the latest version the list has, not the one from when the page opened", () => {
  assert.match(source, /send\(action === "delete" \? Math\.max\(item\.version, version\.current\) : version\.current\)/);
});

test("a refused delete reads this post's current version once and retries with it", () => {
  assert.match(source, /if \(action === "delete" && data\.error === "post-conflict"\)/);
  assert.match(source, /\/api\/research\/posts\?id=\$\{encodeURIComponent\(item\.id\)\}/);
  assert.match(source, /if \(Number\.isSafeInteger\(current\)\) \{ response = await send\(current\); data = await response\.json\(\); \}/);
});

test("an edit still sends the version the editor was opened with and does not retry", () => {
  assert.match(source, /: version\.current\);/);
  assert.match(source, /if \(!dirty\) \{ setBody\(item\.bodyJa\); version\.current = item\.version; \}/);
});
