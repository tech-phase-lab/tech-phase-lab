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
const { keepFigures, keepProse, keepTail, prose } = load("app/keep-tail.tsx");
// [kept together], | where a Japanese line may break.
const marks = node => renderToStaticMarkup(createElement("p", null, node))
  .replace(/<span style="white-space:nowrap">([^<]*)<\/span>/g, "[$1]").replace(/<wbr\/>/g, "|")
  .replace(/<span style="word-break:keep-all;overflow-wrap:anywhere">|<\/span>/g, "");

test("figures keep their sign, unit and range end (「1,084億／ドル」「1,290〜／1,350」「4.00–／4.25%」 at 360px)", () => {
  assert.equal(marks(keepFigures("売上は816億ドル→1,084億ドル")), "<p>売上は[816億ドル]→[1,084億ドル]</p>");
  assert.equal(marks(keepFigures("見通しは1,290〜1,350億ドル")), "<p>見通しは[1,290〜1,350億ドル]</p>");
  assert.equal(marks(keepFigures("Hike 4.00–4.25%")), "<p>Hike [4.00–4.25%]</p>");
  assert.equal(marks(keepFigures("PER 14.6・PSR 4.1")), "<p>[PER 14.6]・[PSR 4.1]</p>");
  assert.equal(keepFigures("No figures here"), "No figures here");
});

test("Japanese prose breaks only between phrases and keeps its end; English keeps its last two words", () => {
  // Never 「過／去最高」「デ／ータセンター」「引っ／張り」; the last phrase never stands alone as 「す。」.
  assert.equal(marks(keepProse("データセンター部門の売上は1,136億ドルで、前期から12.6%増えました。", false)),
    "<p>データセンター部門の|売上は|[1,136億ドル]で、前期から|[12.6%増えました。]</p>");
  assert.equal(marks(keepProse("コア部門が伸びを引っ張りました。", false)), "<p>コア部門が|伸びを|[引っ張りました。]</p>");
  assert.equal(marks(keepProse("Revenue rose to $108.4B, up 12.4% vs. est.", true)), "<p>Revenue rose to [$108.4B], up [12.4%] [vs. est.]</p>");
  assert.equal(marks(prose("Relationship maps are exclusive to PRO")), "<p>Relationship maps are exclusive [to PRO]</p>");
  // The words are never changed.
  for (const text of ["暴落相場で不安になるのも急騰相場で浮かれるのも、誰にでもあることです。", "Your rules, right on your lock screen."])
    assert.equal(renderToStaticMarkup(createElement("p", null, prose(text))).replace(/<[^>]+>/g, ""), `${text}`);
  // keepTail is unchanged for the callers that already use it (wrap-fix-1208).
  assert.equal(marks(keepTail("生活のために残すお金を買い増しの理由で使い切らない。", false)), "<p>生活のために残すお金を買い増しの理由で[使い切らない。]</p>");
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

test("the news monitor keeps its one-line newest headline with 「…」 and its state inside the card; headlines break between phrases (#2, #9)", () => {
  const css = read("app/research/companies/company-activity.module.css");
  // Owner, Dec 15: the closed monitor's newest headline (リアルタイム監視 / サンプルニュース) stays one line with 「…」, as before #1445.
  assert.match(css, /\.peek span\{overflow:hidden;text-overflow:ellipsis;white-space:nowrap;min-width:0\}/);
  assert.match(css, /\.head\{all:unset;box-sizing:border-box;display:flex;flex-wrap:wrap;/);
  assert.match(read("app/research/companies/company-activity.tsx"), /<span className=\{styles\.peek\} lang=\{lang\}>/);
  for (const file of ["app/research/news/general-news.module.css", "app/research/companies/company-activity.module.css"])
    assert.match(read(file), /\.headline:lang\(ja\)[^{]*\{word-break:auto-phrase\}/, file);
});

test("the earnings deep dive keeps figures whole and its paragraphs' ends together (#2)", () => {
  const dive = read("app/research/companies/earnings-dive.tsx");
  assert.match(dive, /<p>\{keepProse\(section\.text\[lang\], lang === "en"\)\}<\/p>/);
  assert.match(dive, /className=\{styles\.conclusion\}>\{keepProse\(paragraph\[lang\], lang === "en"\)\}/);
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

test("menu PRO card, calendar ranges, search tickers, receive heading (#5, #6, #8, #12)", () => {
  assert.match(read("app/research/site-header.tsx"), /<span>\{keepTail\(ja \? "PROで、もっと深く" : "Go deeper with PRO", !ja\)\}<\/span>/);
  assert.match(read("app/research/site-header.module.css"), /@container \(max-width:311px\) \{ \.navy \.frPerks:lang\(en\) \{ grid-template-columns:repeat\(2,auto\); \} \}/);
  const { noBreakRange } = require("../lib/research/no-break-units.ts");
  assert.equal(noBreakRange("利上げ 4.00〜4.25%"), "利上げ 4.00⁠〜⁠4.25%");
  assert.equal(noBreakRange("Hike 4.00–4.25%"), "Hike 4.00⁠–⁠4.25%");
  const search = read("app/research/stocks/search-redesign.module.css");
  assert.match(search, /\.names b\{white-space:nowrap\}/);
  assert.match(search, /\.main\{grid-template-columns:40px minmax\(min-content,1fr\) minmax\(0,54px\) 92px\}/);
  assert.match(read("app/resolute/receive/screen.tsx"), /<>購入した<wbr \/><span style=\{\{ whiteSpace: "nowrap" \}\}>RESOLUTEを受け取る<\/span><\/>/);
});

test("RESOLUTE LP, legal pages and notices go through the phrase tools, with no balance/pretty/auto-phrase added there", () => {
  // The LP's source keeps its words as written; phraseTree breaks its plain <p>, <li> and <summary> text by phrase.
  for (const file of ["app/resolute/lp/landing.tsx", "app/resolute/lp/landing-en.tsx"]) assert.match(read(file), /<main className=\{s\.lp\}>\{phraseTree\(<>\n[^]*\n  <\/>\)\}<\/main>/, file);
  const { phraseTree } = load("app/keep-tail.tsx");
  const page = createElement("div", null, createElement("details", null, createElement("summary", null, "売買タイミングや特定の銘柄は教えてくれますか？"),
    createElement("p", null, "いいえ。RESOLUTEは売買をすすめるものではありません。")), createElement("p", null, "短い", createElement("br"), "手で改行した行"));
  assert.equal(marks(phraseTree(page)), "<p><div><details><summary>売買タイミングや|特定の|銘柄は|[教えてくれますか？]</summary><p>いいえ。RESOLUTEは|売買をすすめるものではありません。</p></details><p>短い<br/>手で改行した行</p></div></p>");
  assert.match(read("app/resolute/lp/alert-sample.tsx"), /\{en \? keepTail\(body, true\) : <Phrases text=\{body\} \/>\}/);
  assert.match(read("app/legal/legal-document.tsx"), /<li key=\{j\}>\{prose\(item\)\}<\/li>/);
  for (const file of ["app/resolute/lp/lp.module.css", "app/research/pro-experience/styles.module.css", "app/research/calendar/event-calendar.module.css"])
    assert.doesNotMatch(read(file), /auto-phrase|text-wrap:\s*(balance|pretty)/, file);
});
