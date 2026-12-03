import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";

const read = (path) => readFileSync(new URL(`../${path}`, import.meta.url), "utf8");

// 監視22銘柄リスト (owner, Dec 3: 「ここは名前と点だけだっただろ」): each tile is the ticker and its status dot, nothing else.
test("監視22銘柄 tiles show only the ticker and the status dot", () => {
  const directory = read("app/research/companies/company-directory.tsx");
  const content = directory.match(/const content=<>([\s\S]*?)<\/>;/);
  assert.ok(content, "tile content block");
  assert.equal(content[1].trim(), '<strong>{company.ticker}<i className={company.verified?styles.verified:undefined} aria-hidden="true"/></strong>');
});

test("監視22銘柄: no company-name row, price row, 新着 badge or legend line", () => {
  const directory = read("app/research/companies/company-directory.tsx");
  for (const removed of [/<span>\{company\.name\}<\/span>/, /TilePrice|useLiveQuotes|FlashValue|signedPercent|showPrices/, /useFreshCompanies|freshTag|freshChip|新着/, /directoryLegend|新着あり|取得状況を公開'\}<\/span>/])
    assert.doesNotMatch(directory, removed);
  // The legend text is not rendered as a visible line; 決算リサーチを公開済み only remains in each tile's screen-reader label.
  assert.equal(directory.match(/決算リサーチを公開済み/g).length, 1);
  assert.match(directory, /aria-label=\{label\}/);
  const css = read("app/research/companies/company-directory.module.css");
  assert.doesNotMatch(css, /\.freshTag|\.freshChip|\.quote|\.tiles span/);
});
