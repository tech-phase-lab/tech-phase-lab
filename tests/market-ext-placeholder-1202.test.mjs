import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";

const board = readFileSync(new URL("../app/research/price/market-board.tsx", import.meta.url), "utf8");
const css = readFileSync(new URL("../app/research/price/board.module.css", import.meta.url), "utf8");

test("index cards: the pre-market / after-hours line in all three or none; a card without a move keeps its height with nothing shown (market-board-1207)", () => {
  // Owner, market-board-1207 §1: no 「—」-only line. The line is there when one of the three has a move of the session under way; a card without one
  // keeps the same height (an invisible placeholder), so the three stay equal.
  assert.match(board, /const extSlot = INDEX_ETFS\.some\(other => sessionMove\(indexQuotes\?\.\[other\.id\]\)\);/);
  assert.match(board, /itemExt \? <ExtLine[^]*?: <span className=\{`\$\{styles\.colExt\} \$\{styles\.extNone\}`\} data-ext-none aria-hidden="true"><small>\{sessionLabel\}<\/small>\+0\.00%<\/span>/);
  assert.match(board, /const sessionLabel = phase === "pre" \? t\("プレ", "Pre"\) : t\("アフター", "After"\);/);
  assert.match(css, /\.extNone\{visibility:hidden\}/);
  // The label a size smaller and fainter, 8px before the signed, coloured, fixed-width number; no box.
  assert.match(css, /\.colExt\{font:400 10\.5px "IBM Plex Mono",ui-monospace,monospace;font-variant-numeric:tabular-nums;white-space:nowrap\}/);
  assert.match(css, /\.colExt small\{margin-right:8px;font:400 9\.5px "Zen Kaku Gothic New",sans-serif;color:#6f7c8c\}/);
  // The day-change chip: + / − only, no ▲▼ (owner, market-board-1207 §1–2).
  assert.match(board, /<span className=\{`\$\{styles\.chip\} \$\{styles\[tn\]\}`\}>\{q\?\.percentChange == null \? "—" : signedPercent\(q\.percentChange\)\}<\/span>/);
  assert.doesNotMatch(board, /[▲▼]/);
});

test("the three index cards share one grid row, so their heights stay equal", () => {
  assert.match(css, /\.cols\{display:grid;grid-template-columns:repeat\(3,minmax\(0,1fr\)\)/);
  assert.doesNotMatch(css.match(/\.cols\{[^}]*\}/)[0], /align-items:(start|center)/);
});
