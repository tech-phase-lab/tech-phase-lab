import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";

test("market board: a pre-market / after-hours line at ±0.00% is not shown (owner, Nov 28), and only that session's own move (market-board-1207)", () => {
  const src = fs.readFileSync(new URL("../app/research/price/market-board.tsx", import.meta.url), "utf8");
  assert.match(src, /const ext = shownExtended\(q\?\.extended, q\?\.asOf\);\n    return ext && ext\.session === phase && extendedIsCurrent\(ext, now\) \? ext : null;/);
  assert.match(src, /itemExt = sessionMove\(q\)/);
  assert.match(src, /extSlot && \(itemExt \? <ExtLine/);
});
