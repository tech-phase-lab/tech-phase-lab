// audit-fixes-1214: the production audit's line-break defects, fixed without new wording, smaller type, tighter letters or new colours.
// Owner rules: no 1–3 character last line, no word broken in two, no 「…」, nothing sticking out, a one-line item stays one line.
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
const { keepEnds, keepProse, keepTail, prose } = load("app/keep-tail.tsx");
// [kept together]
const marks = node => renderToStaticMarkup(createElement("p", null, node)).replace(/<span style="white-space:nowrap">([^<]*)<\/span>/g, "[$1]");

test("plain text (owner, Dec 15: 「文章はただ繋げるだけ。途中で改行とかない」): the helpers return the text as it is", () => {
  for (const text of ["データセンター部門の売上は1,136億ドルで、前期から12.6%増えました。", "取引は来週に再開（12日）", "Revenue rose to $108.4B, up 12.4% vs. est."]) {
    assert.equal(marks(keepProse(text, !/[ぁ-ヿ㐀-鿿]/.test(text))), `<p>${text}</p>`);
    assert.equal(marks(keepTail(text, !/[ぁ-ヿ㐀-鿿]/.test(text))), `<p>${text}</p>`);
    assert.equal(marks(prose(text)), `<p>${text}</p>`);
  }
  assert.doesNotMatch(read("app/keep-tail.tsx"), /wordBreak|<wbr \/>|textWrap/);
});

test("relation map sources: the description takes the full width on a phone, and English pages quote in English (#1, #11)", () => {
  const css = read("app/research/stocks/source-list.module.css");
  assert.match(css, /\.block \{ container-type: inline-size; \}\n@container \(max-width: 520px\) \{\n  \.rows \{ grid-template-columns: max-content minmax\(0, 1fr\); \}\n  \.row b \{ width: auto; \}\n  \.text \{ grid-column: 1 \/ -1; \}\n\}/);
  assert.match(css, /\.sources\[data-lang="en"\] \.block q \{ quotes: "\\201C" "\\201D"; \}/);
  assert.match(read("app/research/stocks/source-list.tsx"), /data-chain-sources="" data-lang=\{lang\}/);
});

test("stock status and after-hours line: the 「・」 goes with the time, the extended price wraps inside the card (#2, #7)", () => {
  const card = read("app/research/price/quote-card.tsx"), css = read("app/research/price/price.module.css");
  assert.match(card, /<span className=\{styles\.stateWord\}>\{word\}<\/span><span className=\{styles\.stateWhen\}><span className=\{styles\.stateSep\}>\{ja \? " ・ " : " · "\}<\/span>/);
  assert.match(css, /\.stateText\{display:inline-block;min-width:0;overflow:hidden;--sep:\.889em\}/);
  assert.match(css, /\.stateWhen\{display:inline-block;white-space:nowrap;margin-left:calc\(-1 \* var\(--sep\)\)\}/);
  assert.match(css, /\.ext\{display:flex;flex-wrap:wrap;/);
});

test("the news monitor keeps its one-line newest headline with 「…」 and its one-row head; headlines break between phrases (#2, #9)", () => {
  const css = read("app/research/companies/company-activity.module.css");
  // Owner, Dec 15: the closed monitor's newest headline (リアルタイム監視 / サンプルニュース) stays one line with 「…」, as before #1445.
  assert.match(css, /\.peek span\{overflow:hidden;text-overflow:ellipsis;white-space:nowrap;min-width:0\}/);
  // Owner, Dec 15: the head stays one grid row (the state never drops to a new line).
  assert.match(css, /\.head\{all:unset;box-sizing:border-box;display:grid;grid-template-columns:minmax\(0,1fr\) auto;/);
  // Owner, Dec 15: headlines simply flow (no phrase-only breaks, no balance/pretty).
  for (const file of ["app/research/news/general-news.module.css", "app/research/companies/company-activity.module.css"])
    assert.doesNotMatch(read(file), /auto-phrase|text-wrap:\s*(balance|pretty)/, file);
});

test("the earnings deep dive keeps its paragraphs' ends together, lightly (#2)", () => {
  assert.match(read("app/research/companies/earnings-dive.tsx"), /keepProse\(section\.text\[lang\], lang === "en"\)/);
});

test("Treasure Hunt: each PER / PSR figure stays whole and a wrapped one takes its dot along, hidden (#3)", () => {
  const screen = read("app/research/treasure-hunt/screen.tsx"), css = read("app/research/treasure-hunt/value-check.module.css");
  assert.match(screen, /<Joined parts=\{\[pe, ps\]\} ja=\{ja\} \/>/);
  assert.match(screen, /item\.toggleAttribute\("data-wrapped", wrapped\)/);
  assert.match(css, /\.joinPart\[data-wrapped\] > \.joinSep \{ visibility:hidden; \}/);
});

test("bottom bar: お気に入り / Watchlist at the other tabs' 11px from 360px (#4)", () => {
  const css = read("app/research/bottom-nav.module.css");
  assert.doesNotMatch(css, /@media\(max-width:380px\)/);
  assert.match(css, /@media\(max-width:359px\)\{\.bar a\[href="\/research\/watchlist"\] \.label\{font-size:10px;letter-spacing:0\}\}/);
});

test("menu PRO card and calendar ranges (#5, #6); search rows and the receive heading as before (owner, Dec 15)", () => {
  assert.match(read("app/research/site-header.tsx"), /<span>\{keepTail\(ja \? "PROで、もっと深く" : "Go deeper with PRO", !ja\)\}<\/span>/);
  assert.match(read("app/research/site-header.module.css"), /@container \(max-width:311px\) \{ \.navy \.frPerks:lang\(en\) \{ grid-template-columns:repeat\(2,auto\); \} \}/);
  const { noBreakRange } = require("../lib/research/no-break-units.ts");
  assert.equal(noBreakRange("利上げ 4.00〜4.25%"), "利上げ 4.00⁠〜⁠4.25%");
  assert.equal(noBreakRange("Hike 4.00–4.25%"), "Hike 4.00⁠–⁠4.25%");
  assert.doesNotMatch(read("app/research/stocks/search-redesign.module.css"), /audit-fixes-1214|minmax\(min-content,1fr\)/);
  assert.match(read("app/resolute/receive/screen.tsx"), /<>購入したRESOLUTEを<wbr \/>受け取る<\/>/);
});

test("RESOLUTE LP: plain paragraphs, no phrase-only wrapping (owner, Dec 15)", () => {
  const page = createElement("div", null, createElement("p", null, "いいえ。RESOLUTEは売買をすすめるものではありません。"), createElement("p", null, "短い", createElement("br"), "手で改行した行"));
  assert.equal(marks(keepEnds(page)), "<p><div><p>いいえ。RESOLUTEは売買をすすめるものではありません。</p><p>短い<br/>手で改行した行</p></div></p>");
  for (const file of ["app/resolute/lp/lp.module.css", "app/research/pro-experience/styles.module.css", "app/research/calendar/event-calendar.module.css"])
    assert.doesNotMatch(read(file), /auto-phrase|text-wrap:\s*(balance|pretty)/, file);
});
