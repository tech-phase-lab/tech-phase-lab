// Desktop layouts (owner, Nov 29): on a PC every page uses the desktop shell and the screen width, not a phone column in the middle.
import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";

const read = (path) => readFileSync(new URL(`../${path}`, import.meta.url), "utf8");

test("the stock detail page (from the watchlist) has the desktop sidebar and a two-column desktop grid", () => {
  const detail = read("app/research/price/quote-detail.tsx");
  assert.doesNotMatch(detail, /showTools=\{false\}/, "the sidebar is shown on desktop (it stays hidden below 1100px)");
  const css = read("app/research/price/detail.module.css");
  const desktop = css.slice(css.indexOf("@media (min-width:1100px)"));
  assert.ok(desktop.length > 30, "a desktop block exists");
  assert.match(desktop, /\.page\{max-width:none;display:grid;grid-template-columns:minmax\(0,1fr\) minmax\(300px,360px\)/);
  assert.match(desktop, /\.alert\{grid-column:2/);
  assert.match(desktop, /\.info\{grid-column:2/);
  // The phone column stays as it was below the desktop width.
  assert.match(css, /^\.page\{max-width:560px;/m);
});

test("the company introduction cards follow the panel's own width, not the screen's", () => {
  const css = read("app/research/stocks/company-introduction.module.css");
  assert.match(css, /\.introduction \{ container-type: inline-size;/);
  assert.match(css, /@container \(max-width: 720px\) \{ \.grid \{ grid-template-columns: repeat\(2, minmax\(0, 1fr\)\); \}/);
  assert.match(css, /@container \(max-width: 560px\) \{\s*\.grid \{ grid-template-columns: minmax\(0, 1fr\);/);
  assert.doesNotMatch(css, /@media \(max-width: 1050px\)/);
});

test("05 競合は？ / 06 どこと繋がる？ and the relationship map use the panel's full width", () => {
  const css = read("app/research/stocks/stock-chain-map.module.css");
  const chain = css.match(/\.chain \{[^}]*\}/)[0];
  assert.doesNotMatch(chain, /max-width/);
  assert.doesNotMatch(chain, /margin: 16px auto/);
  assert.match(css, /@media \(min-width: 1100px\) \{ \.chips \{ justify-content: center; \} \}/);
});
