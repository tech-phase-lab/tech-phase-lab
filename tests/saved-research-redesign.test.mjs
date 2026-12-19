import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import test from "node:test";

const read = path => readFileSync(new URL(path, import.meta.url), "utf8");
const dashboard = read("../app/research/research-dashboard.tsx");
const empty = read("../app/research/saved-empty.tsx");
const notebook = read("../app/research/research-notebook.tsx");
const walker = read("../lib/research/notebook-pdf-browser.ts");

test("the empty saved page shows a quiet invented sample with a small title (no ticker, news tag or real headline), exactly as worded, and never a real article", () => {
  for (const gone of ["TICKER", "ある半導体メーカーが、新工場の稼働を前倒しへ"]) assert.ok(!empty.includes(gone), gone);
  assert.ok(empty.includes("ある半導体メーカーの、新工場の話"), "the example has a small title (Nov 4)");
  for (const text of ["書き込みの例", "稼働を来期の初めに前倒しし", "生産能力の引き上げ", "需要の取り込み", "次の決算で、設備投資の額を確認する", "蛍光ペン", "下線", "囲み", "メモ", "気づきを残す、自分だけの一冊。", "何度でも立ち戻れる場所に。", "保存する記事を調べる"]) assert.ok(empty.includes(text), text);
  assert.match(dashboard, /<SavedEmpty lang=\{lang\} onFind=/);
  // Owner, Dec 16 (「「保存したリサーチノート」って名前から始まるのおかしい」): the saved list is headed RESEARCH NOTE / リサーチノート again.
  assert.match(dashboard, /RESEARCH NOTE<\/span><h1>\{t\("リサーチノート", "Research Note"\)\}/);
});

test("the article picker has its own header, ticker chips, a bookmark per card and the bar after saving", () => {
  for (const text of ["PICK AN ARTICLE", "保存する記事を選ぶ", "しおりを押すと、保存一覧に入ります。", "保存一覧へ", "件を保存しました"]) assert.ok(dashboard.includes(text), text);
  assert.match(dashboard, /styles\.pickChips/);
  assert.match(dashboard, /styles\.pickSave/);
  assert.match(dashboard, /setSavedBurst\(count => count \+ 1\)/);
  assert.doesNotMatch(dashboard, /openSavedButton/);
});

test("saving and writing logic is untouched: the same update, commit and merge calls remain (source check)", () => {
  assert.match(dashboard, /collection\.update\(current => \(\{ \.\.\.current, saved: removing/);
  assert.match(dashboard, /collection\.commitMarks\(active\.id, lang, raw, marks\)/);
  assert.match(notebook, /mergeSavedDocuments\(wrap\(previous\.after\)/);
});

test("the writing sheet and the PDF carry the parts the design names", () => {
  for (const text of ["本文をなぞると、1行ずつ選べます", "選択中: ", "この書き込みを削除", "元に戻す", "完了"]) assert.ok(notebook.includes(text), text);
  assert.match(notebook, /data-ink-tail=/);
  for (const layout of ["company", "title", "date", "stamps", "section", "numbers", "why", "original"]) assert.ok(dashboard.includes(`data-pdf="${layout}"`) || read("../app/research/research-stamps.tsx").includes(`data-pdf="${layout}"`), layout);
  for (const layout of ["company", "date", "stamps", "numbers", "sticky", "original", "section"]) assert.ok(walker.includes(`layout === "${layout}"`), layout);
  assert.ok(notebook.includes('data-pdf="sticky"'));
});

test("the printed page leaves out source numbers and the comparison basis, and keeps the date", () => {
  assert.match(walker, /A" && \/\^\\\[\\d\+\\\]\$\/\.test\(text\(node\)\)\) return;/);
  assert.ok(walker.includes("(発表日|取得日|Announced|Detected)"));
  assert.doesNotMatch(walker, /比較の基準/);
});

test("the saved page leads back to the article list, with or without saved articles (owner, note-back-1215)", () => {
  // Dec 19: the saved list's own page; a saved article opens as its own page with 「保存一覧に戻る」 instead.
  assert.ok(dashboard.includes('{tab === "saved" && !showingResearchArticle && <button type="button" className={styles.backToSaved} onClick={() => openView("changes")}><span aria-hidden="true">‹</span> {t("記事一覧に戻る", "Back to all articles")}</button>}'));
  const back = dashboard.indexOf('"Back to all articles"'), header = dashboard.indexOf('<h1>{t("リサーチノート", "Research Note")}'), chips = dashboard.indexOf("styles.savedFilters");
  assert.ok(header < back && back < chips, "between the heading and the filter chips");
});
