import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { GROUPS } from "../lib/research/theme-definitions.ts";
import { themeDetailHref, themeGroupParam, themeRankingHref, themeReturnHref, themeStockHref } from "../lib/research/theme-return.ts";

const read = path => readFileSync(new URL(`../${path}`, import.meta.url), "utf8");

// Owner, Dec 6: a stock opened from Theme Ranking had no way back. The genre picked on the ranking travels to the stock and back.
test("the genre picked on Theme Ranking travels to the theme, the stock and back to the ranking", () => {
  for (const { id } of GROUPS) {
    assert.equal(themeDetailHref("big-banks", id), `/research/themes/big-banks?group=${id}`);
    const stock = themeStockHref("JPM", id);
    assert.equal(stock, `/research/stocks?q=JPM&from=themes&group=${id}`);
    assert.equal(themeReturnHref(new URL(stock, "https://techphase.app").search), `/research/themes?group=${id}`);
    assert.equal(themeGroupParam(`?group=${id}`), id);
  }
  // すべて (the ranking's default) stays out of the address, as before.
  assert.equal(themeDetailHref("ai-chips", "all"), "/research/themes/ai-chips");
  assert.equal(themeStockHref("NVDA", "all"), "/research/stocks?q=NVDA&from=themes");
  assert.equal(themeReturnHref("?q=NVDA&from=themes"), "/research/themes");
  assert.equal(themeRankingHref("all"), "/research/themes");
});

test("the back link appears only for a visitor who came from Theme Ranking; an unknown genre reads as すべて", () => {
  assert.equal(themeReturnHref("?q=NVDA"), null);
  assert.equal(themeReturnHref(""), null);
  assert.equal(themeReturnHref("?q=NVDA&from=watch&group=tech"), null);
  assert.equal(themeReturnHref("?q=NVDA&from=themes&group=nope"), "/research/themes");
  assert.equal(themeGroupParam("?group=%3Cscript%3E"), "all");
  assert.equal(themeStockHref("BRK.B", "finance"), "/research/stocks?q=BRK.B&from=themes&group=finance");
});

test("the stock page shows 「← テーマランキング」 / “← Theme Ranking” at the top left, styled as 「← 監視22銘柄リスト」", () => {
  const page = read("app/research/stocks/stock-directory.tsx");
  assert.match(page, /themeReturnHref\(searchParams\.toString\(\)\)/);
  assert.match(page, /<main id="stock-search-main"[^\n]*>\n\s*\{themeBack && <Link href=\{themeBack\} className=\{themeReturn\.back\}>← \{t\("テーマランキング", "Theme Ranking"\)\}<\/Link>\}/);
  const css = read("app/research/stocks/theme-return.module.css"), companies = read("app/research/companies/company-switcher.module.css");
  assert.match(companies, /\.bar>a \{ color: var\(--muted\); font-size: \.875rem; \}/);
  assert.match(css, /\.back \{[^}]*color: var\(--muted\); font-size: \.875rem; \}/);
  assert.match(css, /\.back:hover \{ color: var\(--mint\); \}/);
});

test("Theme Ranking passes the genre on and opens with ?group= selected; the theme page passes it to each stock", () => {
  const screen = read("app/research/themes/screen.tsx"), detail = read("app/research/themes/detail.tsx");
  assert.match(screen, /href: themeDetailHref\(row\.id, group\)/);
  assert.match(screen, /const group = picked \?\? linkedGroup;/);
  assert.match(detail, /href: themeStockHref\(member\.ticker, rankingGroup\)/);
  // Owner/operator access is unchanged: the owner's accounts always see the ranking as PRO.
  assert.match(screen, /const plan = ownerAccount \? "pro" : memberPlan \?\? \(settled \? "free" : null\);/);
});
