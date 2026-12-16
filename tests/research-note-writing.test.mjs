// Research Note writing (owner, Dec 2): stamps, the shelf, sticky notes, the saved list, and marks that survive the new article shape.
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import test from "node:test";
import { inkColorOrder, inkColors, markedSegments, parseAnnotations, reanchorAnnotations, textBlockId } from "../lib/research/annotations.ts";
import { hasBrowserResearch, importBrowserResearch, mergeSavedDocuments, sameSavedDocument, stampIds, validateSavedDocument } from "../lib/research/saved-document.ts";
import { dominantInkColor } from "../lib/research/saved-collection.ts";

const read = path => readFileSync(new URL(path, import.meta.url), "utf8");
const notebook = read("../app/research/research-notebook.tsx");
const notebookCss = read("../app/research/research-notebook.module.css");
const stamps = read("../app/research/research-stamps.tsx");
const stampsCss = read("../app/research/research-stamps.module.css");
const dashboard = read("../app/research/research-dashboard.tsx");
const css = read("../app/research/research.module.css");

// The article as it was (Nov): summary in 今回の変化, facts as a list.
const oldChange = "マーベルが光通信部品のLumentumを買収することで合意しました。";
const oldFact = "代金は現金ではなく、マーベルの株式で支払います。";
const oldGone = "比較の基準はこの発表で確認した内容です。";
const oldBlocks = [[textBlockId("r.4.1.0", oldChange), oldChange], [textBlockId("r.6.0.0.0", oldFact), oldFact], [textBlockId("r.3.1.0", oldGone), oldGone]];
const part = ([block, text], quote) => ({ block, start: text.indexOf(quote), end: text.indexOf(quote) + quote.length, quote });
const oldMarks = [
  { id: "m1", kind: "highlight", color: "yellow", note: "", parts: [part(oldBlocks[0], "光通信部品のLumentumを買収")] },
  { id: "m2", kind: "underline", color: "blue", note: "", parts: [part(oldBlocks[1], "マーベルの株式で支払います")] },
  { id: "n1", kind: "note", color: "yellow", note: "株主の取り分は薄まる？次の決算で確認", parts: [part(oldBlocks[1], "マーベルの株式で支払います")] },
  { id: "gone", kind: "box", color: "red", note: "", parts: [part(oldBlocks[2], "この発表で確認した内容")] },
];
// The same release in the new shape: 何が発表されたか holds both sentences.
const announced = `${oldChange}${oldFact}`;
const newBlocks = [[textBlockId("r.3.0.1.0", announced), announced], [textBlockId("r.5.0.1.0.0", "マーベルの売上の84%はデータセンター向けです。"), "マーベルの売上の84%はデータセンター向けです。"]];

test("migration: marks and notes on the old article move to the same words in the new shape", () => {
  const moved = reanchorAnnotations(oldMarks, newBlocks);
  for (const id of ["m1", "m2", "n1"]) {
    const mark = moved.find(item => item.id === id);
    assert.equal(mark.parts[0].block, newBlocks[0][0], id);
    assert.equal(announced.slice(mark.parts[0].start, mark.parts[0].end), mark.parts[0].quote, id);
  }
  const shown = markedSegments(announced, newBlocks[0][0], moved).filter(segment => segment.marks.length).map(segment => segment.text).join("");
  assert.match(shown, /光通信部品のLumentumを買収/);
  assert.equal(moved.find(item => item.id === "n1").note, "株主の取り分は薄まる？次の決算で確認");
});

test("migration: a mark whose words are gone is kept exactly as it was, never deleted", () => {
  const moved = reanchorAnnotations(oldMarks, newBlocks);
  assert.equal(moved.length, oldMarks.length);
  assert.deepEqual(moved.find(item => item.id === "gone"), oldMarks[3]);
  // Nothing to move: the very same array (no write is triggered).
  const kept = oldMarks.slice(3);
  assert.equal(reanchorAnnotations(kept, newBlocks), kept);
  const current = reanchorAnnotations(oldMarks, newBlocks);
  assert.equal(reanchorAnnotations(current, newBlocks), current);
  // The notebook re-anchors before drawing and saves the moved anchors with the next change; the message for hidden marks stays.
  assert.match(notebook, /reanchorAnnotations\(stored, textBlocks\(children\)\)/);
  assert.match(notebook, /記事が更新された箇所の書き込みは非表示になります。/);
  assert.match(notebook, /A note whose passage is no longer in the article stays as a sticky at the end, never dropped\./);
});

test("five pens in the owner's order; older yellow/red/blue marks still read; a note keeps its day", () => {
  assert.deepEqual(inkColorOrder, ["yellow", "mint", "pink", "blue", "red"]);
  for (const color of inkColorOrder) assert.ok(inkColors[color], color);
  const mark = { id: "a", kind: "note", color: "mint", note: "x", at: "2026-12-02", parts: [{ block: "b", start: 0, end: 1, quote: "x" }] };
  assert.deepEqual(parseAnnotations(JSON.stringify([mark, { ...mark, id: "b", color: "pink", at: undefined }])).map(item => item.color), ["mint", "pink"]);
  assert.deepEqual(parseAnnotations(JSON.stringify([{ ...mark, at: "12/2" }])), []);
  assert.deepEqual(parseAnnotations(JSON.stringify([{ ...mark, color: "gold" }])), []);
  assert.equal(validateSavedDocument({ saved: [], notebooks: { "x:ja": [mark] } }).notebooks["x:ja"][0].at, "2026-12-02");
});

test("the shelf: マーカー・線・囲む・付箋 in that order, five colours, a mint frame and no gold; the long-press and 完了 behaviour stay", () => {
  assert.match(notebook, /const toolOrder: InkKind\[\] = \["highlight", "underline", "box", "note"\];/);
  assert.match(notebook, /highlight: t\("マーカー", "Highlighter"\), underline: t\("線", "Line"\), box: t\("囲む", "Box"\), note: t\("付箋", "Note"\)/);
  assert.match(notebook, /inkColorOrder\.map\(value =>/);
  for (const text of ["この書き込みを削除", "元に戻す", "本文をなぞると、1行ずつ選べます", "完了", "書き込む", "PDF保存"]) assert.ok(notebook.includes(text), text);
  // A long-press selection opens the shelf without pressing 書き込む.
  assert.match(notebook, /if \(parts\.length\) \{[\s\S]{0,200}setEditing\(true\);/);
  assert.match(notebookCss, /\.tools>button\[aria-pressed=true\]\{border-color:#3fd6a5/);
  for (const gold of ["#d9b56a", "217,181,106", "#f5d361", "#c8a85a"]) assert.ok(!notebookCss.includes(gold), gold);
});

test("sticky notes sit under their paragraph, taped and a little tilted, with 「12/2 のメモ」", () => {
  assert.match(notebook, /data-ink-para/);
  assert.match(notebook, /`\$\{month\}\/\$\{day\} のメモ`/);
  assert.match(notebook, /at: displayDayKey\(new Date\(\), lang\)/);
  assert.match(notebookCss, /\.sticky\{[^}]*background:#fbe9a0[^}]*transform:rotate\(-1\.2deg\)/);
  assert.match(notebookCss, /\.sticky::before\{content:""/);
  assert.ok(dashboard.includes('data-ink-para=""'));
});

test("five stamps on one line under the date (also at 360px), coloured when on, never tilted", () => {
  assert.deepEqual([...stampIds], ["curious", "insight", "hot", "caution", "important"]);
  for (const label of ["👀", "気になる", "💡", "なるほど", "🔥", "熱い", "⚠️", "注意", "⭐", "大事"]) assert.ok(stamps.includes(label), label);
  assert.match(stampsCss, /\.stamps \{ display:flex; flex-wrap:nowrap;/);
  assert.match(stampsCss, /font-size:min\(13px, 2\.8vw\)/);
  assert.doesNotMatch(stampsCss, /rotate/);
  for (const [stamp, color] of [["curious", "#3fd6a5"], ["insight", "#f28fb8"], ["hot", "#ff9a4d"], ["caution", "#f2645a"], ["important", "#f5d04a"]])
    assert.match(stampsCss, new RegExp(`data-stamp=${stamp}\\]\\[aria-pressed=true\\] \\{ border-color:${color}`));
  // At 360px the five fit: labels at 2.8vw (10.1px), 5px padding, a 2px gap inside and 3px between, in the article's 292px.
  const font = 360 * 0.028, widths = ["気になる", "なるほど", "熱い", "注意", "大事"].map(label => label.length * font + font * 1.05 + 2 + 10 + 2);
  assert.match(stampsCss, /\.stamps button \{ padding:0 5px; gap:2px; \}/);
  assert.ok(widths.reduce((a, b) => a + b, 0) + 4 * 3 <= 360 - 2 * 16 - 2 * 18, `stamps need ${Math.round(widths.reduce((a, b) => a + b, 0))}px`);
  assert.match(dashboard, /<ResearchStamps chosen=\{collection\.document\.stamps\?\.\[active\.id\] \?\? \[\]\}/);
});

test("stamps are saved per article and synced: validated, merged without conflicts, imported from the browser", () => {
  const base = { saved: ["a"], notebooks: {}, stamps: { a: ["curious"] } };
  const local = { ...base, stamps: { a: ["curious", "hot"] } };
  const remote = { ...base, stamps: { a: [], b: ["important"] } };
  const merged = mergeSavedDocuments(base, local, { ...remote, stamps: { b: ["important"] } });
  assert.deepEqual(merged.stamps, { a: ["hot"], b: ["important"] });
  assert.deepEqual(validateSavedDocument({ saved: [], notebooks: {}, stamps: { a: ["important", "curious"], b: [] } }).stamps, { a: ["curious", "important"] });
  for (const bad of [{ a: ["gold"] }, { a: ["hot", "hot"] }, { a: "hot" }, []]) assert.throws(() => validateSavedDocument({ saved: [], notebooks: {}, stamps: bad }));
  assert.equal(sameSavedDocument(base, { ...base, stamps: { a: ["curious"] } }), true);
  assert.equal(sameSavedDocument(base, local), false);
  assert.equal(hasBrowserResearch({ saved: ["a"], notebooks: {} }, { saved: ["a"], notebooks: {}, stamps: { a: ["hot"] } }), true);
  assert.deepEqual(importBrowserResearch(base, { saved: [], notebooks: {}, stamps: { a: ["hot"] } }, () => "x").stamps, { a: ["curious", "hot"] });
  assert.match(read("../app/research/use-saved-research.ts"), /function toggleStamp\(articleId: string, stamp: StampId\)/);
});

test("the saved list: RESEARCH NOTE header, four filters, the first sticky, counts, stamps and a bar in the most used colour", () => {
  for (const text of ['"RESEARCH NOTE"', "RESEARCH NOTE</span>", 't("すべて", "All")', "`👀 ${stampLabels.curious[lang]}`", "`⭐ ${stampLabels.important[lang]}`", 't("📝 付箋あり", "📝 With notes")', "🖍 {ink.length}", "📝 {stickies.length}", "styles.savedSticky", "styles.savedStamps"])
    assert.ok(dashboard.includes(text.replace('"RESEARCH NOTE"', "RESEARCH NOTE")), text);
  assert.equal(dominantInkColor([{ color: "yellow" }, { color: "mint" }, { color: "mint" }]), "mint");
  assert.equal(dominantInkColor([{ color: "pink" }, { color: "yellow" }]), "pink");
  assert.equal(dominantInkColor([]), null);
  assert.match(css, /\.savedCard\[data-bar\]::before \{ content:""; position:absolute; left:0; top:0; bottom:0; width:4px; background:var\(--bar\); \}/);
  const saved = css.slice(css.indexOf("/* ---- 保存一覧 (owner, Dec 2)"));
  assert.doesNotMatch(saved, /#d9b56a|#b8975a|Mincho/);
  assert.doesNotMatch(dashboard, /MY RESEARCH/);
  // fixes-1204: the mint ribbon and the saved count (a button that opens the saved list) are back at the top right, shown at 0 too.
  assert.match(dashboard, /<span className=\{styles\.ribbon\} aria-hidden="true" \/>\n\s*<button type="button" className=\{styles\.savedCount\}[^\n]*onClick=\{\(\) => openView\("saved"\)\}><Bookmark filled \/><strong>\{savedTotal\}<\/strong><\/button>/);
  assert.match(css, /\.savedHeader \.ribbon \{ background:#5de0b0; \}/);
});

test("the monitor keeps the same pens and stamps as the app", () => {
  const python = read("../scripts/research/saved_research.py");
  assert.match(python, /COLORS = \('yellow', 'mint', 'pink', 'blue', 'red'\)/);
  assert.match(python, /STAMPS = \('curious', 'insight', 'hot', 'caution', 'important'\)/);
});

// Owner, Dec 16 (「メモを試そうと思ったら全然使えなかった」「マーカーも全然ひけない」): on iPhone the writing sheet's buttons never got a click.
test("the writing sheet cancels pointerdown for a mouse only, so a tap on iPhone still clicks its buttons", () => {
  const notebook = readFileSync(new URL("../app/research/research-notebook.tsx", import.meta.url), "utf8");
  const at = notebook.indexOf("className={styles.editor} onPointerDown");
  const handler = notebook.slice(at, notebook.indexOf("onPointerUp", at));
  assert.ok(at > 0);
  assert.match(handler, /if \(event\.pointerType === "mouse"\) event\.preventDefault\(\);/);
  assert.ok(!/^\s*event\.preventDefault\(\);/m.test(handler), "no unconditional preventDefault");
});
