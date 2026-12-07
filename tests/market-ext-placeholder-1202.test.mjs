import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";

const board = readFileSync(new URL("../app/research/price/market-board.tsx", import.meta.url), "utf8");
const css = readFileSync(new URL("../app/research/price/board.module.css", import.meta.url), "utf8");

test("index cards keep a grey 時間外 — slot when there is no extended trade (owner, Dec 2)", () => {
  assert.match(board, /const extSlot = phase !== null && !closedDay && \(phase !== "regular" \|\| INDEX_ETFS\.some\(/);
  assert.match(board, /itemExt \? <ExtLine[^]*?: <span className=\{`\$\{styles\.colExt\} \$\{styles\.extNone\}`\} data-ext-none><small>\{extLabel\}<\/small>—<\/span>/);
  // Owner, overnight-1207: during the overnight session the same grey slot reads 「夜間 —」 / "Overnight —".
  assert.match(board, /const extLabel = overnight \? t\("夜間 ", "Overnight "\) : t\("時間外 ", "Ext\. "\);/);
  assert.match(css, /\.extNone\{color:#8c98ab\}/);
});

test("the three index cards share one grid row, so their heights stay equal", () => {
  assert.match(css, /\.cols\{display:grid;grid-template-columns:repeat\(3,minmax\(0,1fr\)\)/);
  assert.doesNotMatch(css.match(/\.cols\{[^}]*\}/)[0], /align-items:(start|center)/);
});
