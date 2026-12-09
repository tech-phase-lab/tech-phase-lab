import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";

const read = (path) => readFileSync(new URL(`../${path}`, import.meta.url), "utf8");

// 監視22銘柄リスト (owner, Dec 3: 「ここは名前と点だけだっただろ」): each tile is the ticker, the company name and its status dot, nothing else.
test("監視22銘柄 tiles show only the ticker, the company name and the status dot", () => {
  const directory = read("app/research/companies/company-directory.tsx");
  const content = directory.match(/const content=<>([\s\S]*?)<\/>;/);
  assert.ok(content, "tile content block");
  // Owner, Dec 8: 「新着 N」 with the blinking dot is back on a tile that has new items; otherwise the status dot.
  assert.equal(content[1].trim(), '<strong>{company.ticker}{fresh.has(company.ticker)?<span className={styles.freshTag}>{ja?`新着 ${fresh.get(company.ticker)}`:`New ${fresh.get(company.ticker)}`}<i className={styles.freshDot} aria-hidden="true"/></span>:<i className={company.verified?styles.verified:undefined} aria-hidden="true"/>}</strong><span>{company.name}</span>');
});

test("監視22銘柄: no price row or legend line; the 新着 N tag is back (owner, Dec 8)", () => {
  const directory = read("app/research/companies/company-directory.tsx");
  for (const removed of [/TilePrice|useLiveQuotes|FlashValue|signedPercent|showPrices/, /freshChip/, /directoryLegend|新着あり|取得状況を公開'\}<\/span>/])
    assert.doesNotMatch(directory, removed);
  // The legend text is not rendered as a visible line; 決算リサーチを公開済み only remains in each tile's screen-reader label.
  assert.equal(directory.match(/決算リサーチを公開済み/g).length, 1);
  assert.match(directory, /aria-label=\{label\}/);
  const css = read("app/research/companies/company-directory.module.css");
  assert.doesNotMatch(css, /\.freshChip|\.quote/);
  assert.match(directory, /useFreshCompaniesState\(lang,!onOpen\)/);
  assert.match(css, /\.freshTag\{/);
  // The full company name wraps, never cut with 「…」 (owner, Nov 25, #832).
  assert.doesNotMatch(css.match(/\.tiles span\{[^}]*\}/)[0], /ellipsis|nowrap/);
});
