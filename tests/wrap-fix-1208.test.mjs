// wrap-fix-1208: no word or 1–3 characters left alone on a line, without smaller type or tighter letters. Layout first (wider
// columns, a narrower gap, fields that may shrink), then wording of nearly the same length, then keeping the last words together.
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { createRequire } from "node:module";
import test from "node:test";
import ts from "typescript";

const require = createRequire(import.meta.url);
const read = path => readFileSync(new URL(`../${path}`, import.meta.url), "utf8");
const { createElement } = require("react");
const { renderToStaticMarkup } = require("react-dom/server");
function load(path) {
  const out = ts.transpileModule(read(path), { compilerOptions: { module: ts.ModuleKind.CommonJS, jsx: ts.JsxEmit.ReactJSX, target: ts.ScriptTarget.ES2022 } }).outputText;
  const mod = { exports: {} };
  new Function("require", "module", "exports", out)(require, mod, mod.exports);
  return mod.exports;
}
const { keepTail, phrases } = load("app/keep-tail.tsx");
const html = node => renderToStaticMarkup(createElement("p", null, node));

test("1, 4: the consent line breaks only between the two documents", () => {
  const consent = read("app/legal/consent-check.tsx");
  assert.match(consent, /const keepTogether: CSSProperties = \{ whiteSpace: "nowrap" \};/);
  assert.match(consent, /<span style=\{keepTogether\}><LegalLink doc="terms"[^>]*>\{w\.terms\}<\/LegalLink><\/span>\{gap\}<span style=\{keepTogether\}>\{w\.between\.slice\(gap\.length\)\}<LegalLink doc="privacy"[^>]*>\{w\.privacy\}<\/LegalLink>\{w\.after\}<\/span>/);
  // Between 761px and 1000px the PRO page's two columns are 32px apart (40px from 1000px), so the line fits at 800px.
  assert.ok(read("app/research/account/account.module.css").includes("@media (min-width:761px){.page .plans{gap:clamp(32px,4vw,40px)}}"));
});

test("2: the relation map's 提携・出資 cards are one line at 1366px and keep the subject", () => {
  const data = JSON.parse(read("lib/research/pro-experience-samples/relation-map-nvda.json")).data.companies;
  const tie = ticker => data.find(c => c.ticker === ticker).relations.find(r => r.type === "tie").text;
  assert.equal(tie("LITE"), "NVIDIAが20億ドル出資。光部品の購入契約も結ぶ");
  assert.equal(tie("COHR"), "NVIDIAが20億ドル出資。光部品の購入契約も結ぶ");
  assert.equal(tie("INTC"), "NVIDIAが50億ドル出資。x86とRTXの一体チップ開発");
  const map = read("app/research/stocks/stock-chain-map.tsx");
  // A narrow card moves the whole second sentence to the next line; other lines keep their end together.
  assert.match(map, /const parts = ja \? \/\^\(\[\^。\]\{1,19\}。\)\(\[\^。\]\{1,18\}\)\$\/\.exec\(text\) : null;/);
  assert.match(map, /<span className=\{styles\.lnRest\}>\{parts\[2\]\}<\/span><\/> : keepTail\(text, !ja\)/);
  assert.equal((map.match(/cardLine\(ja \? (line|link)\.text : \1\.text_en, ja\)/g) ?? []).length, 2);
  assert.match(read("app/research/stocks/stock-chain-map.module.css"), /\.lnRest \{ display: inline-block; \}/);
});

test("3: the price alert sheet stays inside a 375px phone and uses the sheet's font", () => {
  const css = read("app/research/price/detail.module.css");
  assert.match(css, /\.sheet input,\.sheet select\{min-width:0;[^}]*font:17px "Zen Kaku Gothic New","Hiragino Sans","Yu Gothic",sans-serif;font-variant-numeric:tabular-nums\}/);
  assert.match(css, /\.sheetRow\{display:grid;grid-template-columns:minmax\(0,1fr\) 96px;gap:10px\}/);
  assert.doesNotMatch(css.match(/\.sheet input,\.sheet select\{[^}]*\}/)[0], /IBM Plex Mono|monospace/);
});

test("5: the rulebook keeps the end of each paragraph, title and lead together", () => {
  // 「…短くしな／い。」 → the last phrase stays whole: 「短くしない。」.
  assert.equal(html(keepTail("大きく上がっても保有を続けると回答している。毎日の値動きだけで投資期間を短くしない。", false)),
    '<p>大きく上がっても保有を続けると回答している。毎日の値動きだけで投資期間を<span style="white-space:nowrap">短くしない。</span></p>');
  assert.equal(html(keepTail("生活のために残すお金を買い増しの理由で使い切らない。", false)),
    '<p>生活のために残すお金を買い増しの理由で<span style="white-space:nowrap">使い切らない。</span></p>');
  assert.equal(html(keepTail("Today’s anxiety alone does not change the purchase amounts or limits you saved.", true)),
    '<p>Today’s anxiety alone does not change the purchase amounts or limits <span style="white-space:nowrap">you saved.</span></p>');
  // Short text, and text that ends in a spaced word, stay as they are.
  assert.equal(keepTail("損切りのルール", false), "損切りのルール");
  assert.equal(keepTail("Done", true), "Done");
  const marks = node => html(node).replace(/<span style="white-space:nowrap">([^<]*)<\/span>/g, "[$1]");
  assert.equal(marks(phrases("暮らしを相場に預けない", false)), "<p>[暮らしを][相場に預けない]</p>");
  assert.equal(marks(phrases("下落した日に開くページ", false)), "<p>[下落した][日に][開くページ]</p>");
  assert.equal(marks(phrases("Keep your living costs covered", true)), "<p>Keep your living [costs covered]</p>");
  for (const file of ["app/resolute/notebook/book.tsx", "app/resolute/notebook/spread.tsx"]) {
    const src = read(file);
    assert.match(src, /<h2>\{phrases\(chapter\.title, ?en\)\}<\/h2><p className=\{styles\.chapterLead\}>\{phrases\(chapter\.lead, ?en\)\}<\/p>/, file);
    assert.match(src, /keepTail\(chapter\.closing!?, ?en\)/, file);
  }
  assert.match(read("app/resolute/notebook/book.tsx"), /chapter\.paragraphs\.map\(\(text,i\)=><p key=\{i\}>\{keepTail\(text,en\)\}<\/p>\)/);
  assert.match(read("app/resolute/notebook/spread.tsx"), /block\.paras\.map\(\(text, k\) => <p key=\{k\}>\{keepTail\(text, en\)\}<\/p>\)/);
  // Plain wrapping only (owner pack pc-home-wrap-1204): no balance, pretty or auto-phrase; the kept phrases do the work.
  assert.doesNotMatch(read("app/resolute/diagnosis.module.css") + read("app/resolute/notebook/book-pc.module.css"), /auto-phrase|text-wrap:\s*(balance|pretty)/);
  assert.match(read("app/resolute/notebook/book-pc.module.css"), /\.notes > span \{ display: block; \}/);
  assert.match(read("app/resolute/notebook/screen.tsx"), /<span>\{phrases\(result\.disclaimer,en\)\}<\/span>/);
});

test("6: the watch-22 sample's second item is one line at 1366px", () => {
  assert.match(read("lib/research/pro-experience-samples/watch22-dives.json"), /"summaryJa": "大手クラウドが、NVIDIAの新型GPUを使う計算サービスの追加を発表。"/);
});

test("7: the phone-alerts heading has room for one line; on a narrower screen 'your phone' goes down together", () => {
  const css = read("app/research/pro-experience/styles.module.css");
  assert.match(css, /grid-template-columns:min\(360px,calc\(70svh \* 720 \/ 1566\)\) minmax\(0,448px\)/);
  assert.doesNotMatch(css, /auto-phrase|text-wrap:\s*(balance|pretty)/);
  assert.match(read("app/research/pro-experience/phone-alerts-side.tsx"), /keepTail\("Important moves, straight to your phone", true\)/);
});

test("8: the calendar note has no 75ch cap and keeps its last words together", () => {
  const note = read("app/research/calendar/event-calendar.module.css").match(/\.publicationNote\{[^}]*\}/)[0];
  assert.doesNotMatch(note, /max-width|text-wrap/);
  // Owner order Dec 13: the self-added note under the calendar is gone.
  assert.doesNotMatch(read("app/research/calendar/event-calendar.tsx"), /publicationNote|公式発表の確認結果/);
});
