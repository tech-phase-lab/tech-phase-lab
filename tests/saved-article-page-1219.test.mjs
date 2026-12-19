// Owner, Dec 19: a saved article opens as its own page, and the writing sheet marks at once in any order and stays open.
import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { penTap, clearBoxesUnder } from "../lib/research/annotation-pen.ts";
import { researchViewFromHash, savedArticleFromHash, savedArticleHash } from "../lib/research/navigation.ts";

const read = path => readFileSync(new URL(path, import.meta.url), "utf8");
const dashboard = read("../app/research/research-dashboard.tsx");
const notebook = read("../app/research/research-notebook.tsx");

const part = (block, start, end) => ({ block, start, end, quote: "x".repeat(end - start) });
const pen = { tool: "highlight", color: "yellow" };
let n = 0;
const id = () => `m${++n}`;

test("a saved article has its own address, and the saved list is still the saved view", () => {
  assert.equal(researchViewFromHash("#saved"), "saved");
  assert.equal(researchViewFromHash(savedArticleHash("nvda-q3-2026")), "saved");
  assert.equal(savedArticleHash("x-result-1"), "#saved/x-result-1");
  assert.equal(savedArticleFromHash("#saved/x-result-1"), "x-result-1");
  assert.equal(savedArticleFromHash(savedArticleHash("a b/c")), "a b/c");
  assert.equal(savedArticleFromHash("#saved"), "");
  assert.equal(savedArticleFromHash("#saved/%E0%A4%A"), "");
});

test("the saved article page shows the article alone, with a back control to the saved list", () => {
  assert.match(dashboard, /\(tab === "saved" && Boolean\(savedActiveId\)\)/);
  assert.match(dashboard, /const id = savedArticleFromHash\(effectiveHash\(\)\);/);
  assert.match(dashboard, /window\.history\.pushState\(null, "", hash\);/);
  assert.match(dashboard, /t\("保存一覧に戻る", "Back to saved"\)/);
  // Back from a list-opened article is the browser's Back, so the list's place and filter come back.
  assert.match(dashboard, /if \(savedReturn\.current && savedArticleFromHash\(window\.location\.hash\)\) window\.history\.back\(\);/);
  for (const guard of ['tab === "saved" && !showingResearchArticle && <header className={styles.savedHeader}>', 'tab === "saved" && !showingResearchArticle && hasSavedArticles']) assert.ok(dashboard.includes(guard), guard);
  assert.doesNotMatch(dashboard, /techPhaseSavedArticle/);
});

test("with text selected, a tool or a colour marks it at once with the current pen", () => {
  const selection = [part("b1", 0, 4)];
  const byTool = penTap({ marks: [], selection, activeMark: null, pen }, { tool: "underline" }, id);
  assert.equal(byTool.kind, "marks");
  assert.deepEqual(byTool.marks.map(m => [m.kind, m.color]), [["underline", "yellow"]]);
  assert.equal(byTool.activeMark, byTool.marks[0].id);
  const byColor = penTap({ marks: [], selection, activeMark: null, pen: byTool.pen }, { color: "pink" }, id);
  assert.deepEqual(byColor.marks.map(m => [m.kind, m.color]), [["underline", "pink"]]);
  assert.deepEqual(byColor.pen, { tool: "underline", color: "pink" });
});

test("right after marking, a colour or tool tap restyles that mark instead of adding another", () => {
  const first = penTap({ marks: [], selection: [part("b1", 0, 4)], activeMark: null, pen }, { tool: "highlight" }, id);
  const recolored = penTap({ marks: first.marks, selection: [], activeMark: first.activeMark, pen: first.pen }, { color: "blue" }, id);
  assert.equal(recolored.marks.length, 1);
  assert.deepEqual([recolored.marks[0].kind, recolored.marks[0].color], ["highlight", "blue"]);
  const boxed = penTap({ marks: recolored.marks, selection: [], activeMark: recolored.activeMark, pen: recolored.pen }, { tool: "box" }, id);
  assert.equal(boxed.marks.length, 1);
  assert.deepEqual([boxed.marks[0].kind, boxed.marks[0].color], ["box", "blue"]);
  assert.deepEqual(boxed.pen, { tool: "box", color: "blue" });
});

test("with nothing chosen, a tap only sets the pen; 付箋 opens a note on the selection", () => {
  assert.deepEqual(penTap({ marks: [], selection: [], activeMark: null, pen }, { color: "red" }, id), { kind: "pen", pen: { tool: "highlight", color: "red" } });
  const note = penTap({ marks: [], selection: [part("b1", 0, 4)], activeMark: null, pen }, { tool: "note" }, id);
  assert.equal(note.kind, "note");
  assert.deepEqual(note.pen, pen);
});

test("a new box replaces other boxes in the same block", () => {
  const old = { id: "box1", kind: "box", color: "mint", parts: [part("b1", 0, 2), part("b2", 0, 2)], note: "" };
  assert.deepEqual(clearBoxesUnder([old], [part("b1", 1, 3)]).map(m => m.parts.map(p => p.block)), [["b2"]]);
  assert.equal(clearBoxesUnder([old], [part("b1", 1, 3)], "box1")[0].parts.length, 2);
});

test("the sheet stays open after marking and after a note; only 完了 closes it", () => {
  assert.match(notebook, /if \(commit\(result\.marks\)\) \{ clearSelection\(\); setActiveMark\(result\.activeMark\); \}/);
  assert.match(notebook, /if \(commit\(next\)\) \{ setDraft\(null\); clearSelection\(\); setActiveMark\(noteId\); \}/);
  assert.doesNotMatch(notebook, /if \(!draft\) \{ setEditing\(false\)/);
  assert.equal((notebook.match(/setEditing\(false\)/g) ?? []).length, 3, "完了, the PDF button and the menu are the only closers");
  // Tools are never disabled waiting for a colour or a selection; the line under the sheet says what a tap does.
  assert.doesNotMatch(notebook, /<button key=\{kind\} disabled=/);
  assert.match(notebook, /data-pen-status=""/);
  assert.ok(notebook.includes("道具か色を押すと、すぐ付きます"));
});
