import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { createRequire } from "node:module";
import ts from "typescript";
import * as chain from "../lib/research/chain-map-data.ts";
import * as chainBoxNamesModule from "../lib/research/chain-box-names.ts";
import * as sourceLabel from "../lib/research/source-label.ts";
import { isUsListedTicker } from "../lib/research/us-listed-tickers.ts";

// Owner, Dec 14 (iPhone, NVDA map): 「SKハイニックス」 ran past its box, 「OpenAI」 ran into the tone dots, 「Anthropic」 was set smaller.
// Only what the owner asked: 「SKHY」 for SK hynix, and a ticker that reaches the dots starts under them. Boxes keep their size. A browser check over every map (JA and EN, 390px) found 5,610
// problem boxes in 1,187 maps before and none after; these tests guard the inputs that layout depends on.
const read = path => readFileSync(new URL(`../${path}`, import.meta.url), "utf8");
const css = read("app/research/stocks/stock-chain-map.module.css"), tsx = read("app/research/stocks/stock-chain-map.tsx");
const rule = selector => { const at = css.indexOf(`${selector} {`); assert.ok(at >= 0, selector); return css.slice(at, css.indexOf("}", at)); };
const px = (block, prop) => Number(new RegExp(`(?:^|[;{ ])${prop}: (\\d+(?:\\.\\d+)?)px`).exec(block)?.[1]);

test("boxes keep their size and every ticker keeps the row's line; one that reaches the dots is set smaller (owner, Dec 14)", () => {
  const fit = tsx.slice(tsx.indexOf("function fitChipNames"), tsx.indexOf("/** `sample`:"));
  assert.doesNotMatch(fit, /gridColumn|dataset\.wrap|dataset\.under/);
  assert.match(fit, /dots\.getBoundingClientRect\(\)\.left - 2 && size > MIN_NAME_PX/);
  assert.doesNotMatch(css, /b\[data-under\]|text-overflow|line-clamp|b\[data-wrap\]/);
  assert.match(tsx, /BOX_SYMBOL: Record<string, string> = \{ SKHY: "SKHY", Anthropic: "ANT", Samsung: "SSNLF" \}/);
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
  const { StockChainMap } = compile("research/stocks/stock-chain-map", { "@/lib/research/chain-map-core": chain, "@/lib/research/chain-box-names": chainBoxNamesModule, "./source-list": sourceList, "../../keep-tail": compile("keep-tail", {}) });
  const { renderToStaticMarkup } = require("react-dom/server"), { createElement } = require("react");
  const data = chain.chainWithListing(chain.chainDataFor("NVDA"), isUsListedTicker);
  for (const lang of ["ja", "en"]) {
    const html = renderToStaticMarkup(createElement(StockChainMap, { data, lang }));
    assert.match(html, /<b>SKHY<\/b><small[^>]*>(メモリ|Memory)<\/small>/, lang);
    assert.doesNotMatch(html, /<b[^>]*>(SKハイニックス|SK hynix)<\/b><small/, lang);
    assert.match(html, lang === "ja" ? /SKハイニックス/ : /SK hynix/);
    // Owner, Dec 15: Samsung's box shows 「SSNLF」 at the usual size and its kind of business, not its name twice.
    assert.match(html, /<b data-as-name="true">SSNLF<\/b><small[^>]*>(メモリ|Memory)<\/small>/, lang);
  }
});

test("a card never shows its name twice when the ticker is the name (owner, Dec 15: 「Samsung Samsung」 in the PRO sample)", () => {
  const sourceList = compile("research/stocks/source-list", { "@/lib/research/map-access": { FREE_SAMPLE_TICKER: "NVDA" }, "@/lib/research/source-label": sourceLabel,
    "../member-display-provider": { useMemberDisplay: () => "pro", useOwnerAccount: () => false, useResearchOwner: () => false } });
  const { StockChainMap } = compile("research/stocks/stock-chain-map", { "@/lib/research/chain-map-core": chain, "@/lib/research/chain-box-names": chainBoxNamesModule, "./source-list": sourceList, "../../keep-tail": compile("keep-tail", {}) });
  const { renderToStaticMarkup } = require("react-dom/server"), { createElement } = require("react");
  const sample = JSON.parse(read("lib/research/pro-experience-samples/relation-map-nvda.json")).data;
  for (const lang of ["ja", "en"]) {
    const html = renderToStaticMarkup(createElement(StockChainMap, { data: chain.chainNonUsNames(sample), lang, sample: true }));
    for (const name of ["Samsung", "OpenAI", "Anthropic"]) assert.doesNotMatch(html, new RegExp(`<b>${name}</b><span>${name}</span>`), `${lang} ${name}`);
    assert.match(html, /<b data-name="">Samsung<\/b>/, lang);
  }
});
