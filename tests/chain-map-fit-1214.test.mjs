import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { createRequire } from "node:module";
import ts from "typescript";
import * as chain from "../lib/research/chain-map-data.ts";
import * as sourceLabel from "../lib/research/source-label.ts";
import { isUsListedTicker } from "../lib/research/us-listed-tickers.ts";

// Owner, Dec 14 (iPhone, NVDA map): 「SKハイニックス」 ran past its box, 「OpenAI」 ran into the tone dots, 「Anthropic」 was set smaller.
// Every name now keeps its size and stays inside its box: the box widens (or, for a name too long for the whole row, the name wraps onto
// balanced lines), and a name that would reach the dots starts under them. A browser check over every map (JA and EN, 390px) found 5,610
// problem boxes in 1,187 maps before and none after; these tests guard the inputs that layout depends on.
const read = path => readFileSync(new URL(`../${path}`, import.meta.url), "utf8");
const css = read("app/research/stocks/stock-chain-map.module.css"), tsx = read("app/research/stocks/stock-chain-map.tsx");
const rule = selector => { const at = css.indexOf(`${selector} {`); assert.ok(at >= 0, selector); return css.slice(at, css.indexOf("}", at)); };
const px = (block, prop) => Number(new RegExp(`(?:^|[;{ ])${prop}: (\\d+(?:\\.\\d+)?)px`).exec(block)?.[1]);

test("a box name is never set smaller, tighter or cut (owner, Dec 14)", () => {
  const fit = tsx.slice(tsx.indexOf("function fitChipNames"), tsx.indexOf("/** `sample`:"));
  assert.doesNotMatch(fit, /fontSize|letterSpacing|MIN_NAME/);
  assert.match(fit, /chip\.style\.gridColumn = `span \$\{span\}`/);
  assert.match(fit, /label\.dataset\.wrap = ""/);
  assert.match(fit, /label\.dataset\.under = ""/);
  for (const selector of [".chips > .chip:not(.root) b[data-long], .chips > .chip:not(.root) b[data-under]", ".chips > .chip:not(.root) b[data-wrap]", ".chips > .chip:not(.root) b"])
    assert.doesNotMatch(rule(selector), /font-size|letter-spacing|font:/, selector);
  assert.match(rule(".chips > .chip:not(.root) b[data-wrap]"), /text-wrap: balance/);
  assert.doesNotMatch(css, /text-overflow|line-clamp/);
  assert.match(rule(".chips > .chip:not(.root)"), /grid-template-columns: minmax\(0, 1fr\)/);
});

test("a name under the dots clears them", () => {
  const dots = rule(".dots"), dot = rule(".dots i"), chip = rule(".chip");
  const dotsBottom = px(dots, "top") + px(dot, "height");
  const padTop = Number(/padding: (\d+)px/.exec(chip)[1]);
  for (const selector of [".chips > .chip:not(.root) b[data-long], .chips > .chip:not(.root) b[data-under]", ".chips > .chip:not(.root) b[data-name]"])
    assert.ok(padTop + px(rule(selector), "margin-top") > dotsBottom, selector);
});

const require = createRequire(import.meta.url);
function compile(file, extra) {
  const compiled = ts.transpileModule(read(`app/${file}.tsx`), { compilerOptions: { target: ts.ScriptTarget.ES2022, module: ts.ModuleKind.CommonJS, jsx: ts.JsxEmit.ReactJSX } }).outputText;
  const mod = { exports: {} };
  new Function("require", "module", "exports", compiled)(name => name.endsWith(".css") ? { default: {} } : extra[name] ?? require(name), mod, mod.exports);
  return mod.exports;
}

test("SK hynix's box shows 「SKHY」 like the other boxes; its card keeps the name (owner, Dec 14)", () => {
  const sourceList = compile("research/stocks/source-list", { "@/lib/research/map-access": { FREE_SAMPLE_TICKER: "NVDA" }, "@/lib/research/source-label": sourceLabel,
    "../member-display-provider": { useMemberDisplay: () => "pro", useOwnerAccount: () => false, useResearchOwner: () => false } });
  const { StockChainMap } = compile("research/stocks/stock-chain-map", { "@/lib/research/chain-map-core": chain, "./source-list": sourceList, "../../keep-tail": compile("keep-tail", {}) });
  const { renderToStaticMarkup } = require("react-dom/server"), { createElement } = require("react");
  const data = chain.chainWithListing(chain.chainDataFor("NVDA"), isUsListedTicker);
  for (const lang of ["ja", "en"]) {
    const html = renderToStaticMarkup(createElement(StockChainMap, { data, lang }));
    assert.match(html, /<b>SKHY<\/b><small[^>]*>(メモリ|Memory)<\/small>/, lang);
    assert.doesNotMatch(html, /<b[^>]*>(SKハイニックス|SK hynix)<\/b><small/, lang);
    assert.match(html, lang === "ja" ? /SKハイニックス/ : /SK hynix/);
    // Other boxes shown by a name (Samsung here) are unchanged.
    assert.match(html, /<b data-long="true" data-name="true">Samsung<\/b>/);
  }
});
