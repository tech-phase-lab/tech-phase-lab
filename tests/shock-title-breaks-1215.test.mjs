// shock-title-breaks-1215 (owner, Dec 15: 「衝撃度チェッカーのタイトルの改行もクソみたいになってる」): Shock Gauge story titles wrap where the
// line is full (no keep-all, no phrase-only breaks, no <wbr>), words never split, and the last four characters stay together.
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
const { keepTitle } = load("app/keep-tail.tsx");
// [kept together]
const marks = text => renderToStaticMarkup(createElement("h2", null, keepTitle(text))).replace(/<span style="white-space:nowrap">([^<]*)<\/span>/g, "[$1]");

test("titles: words kept whole, the rest wraps freely, the last four characters together", () => {
  assert.equal(marks("メタ・プラットフォームズ、各サービスで障害"), "<h2>[メタ]・[プラットフォームズ、]各[サービスで障害]</h2>");
  assert.equal(marks("オラクル、クラウド売上80%増で市場予想を上回る"), "<h2>[オラクル、][クラウド][売上][80%]増で[市場予想][を上回る]</h2>");
  // A long kanji run may break anywhere; 「（」 stays with what follows it.
  assert.equal(marks("台湾積体電路製造（TSMC）、11月の売上高が前年同月比34%増"), "<h2>台湾積体電路製造[（TSMC）、][11月]の[売上高]が[前年同月比][34%増]</h2>");
  for (const t of ["メタ・プラットフォームズ、各サービスで障害", "オラクル、クラウド売上80%増で市場予想を上回る"]) {
    const html = renderToStaticMarkup(createElement("h2", null, keepTitle(t)));
    assert.doesNotMatch(html, /<wbr|keep-all|balance|pretty/);
    assert.equal(html.replace(/<[^>]+>/g, ""), `${t}`, "wording unchanged");
  }
  assert.equal(keepTitle("Oracle beats estimates on 80% cloud growth"), "Oracle beats estimates on 80% cloud growth", "English as before");
});

test("the RESOLUTE home cards and the Shock Gauge page use keepTitle for the story title", () => {
  const home = read("app/resolute/home/shock-section.tsx");
  assert.equal((home.match(/\{keepTitle\(headline\(a,locale,sample\)\)\}/g) ?? []).length, 2);
  assert.doesNotMatch(home, /Phrases/);
  assert.ok(read("app/resolute/news/screen.tsx").includes("<h2 className={s.head}>{keepTitle(copy.title)}</h2>"));
});
