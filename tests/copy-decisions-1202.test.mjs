import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import test from "node:test";

// Owner, Dec 2: copy added to screens without being asked for was reviewed item by item on production screenshots.
// Each decision below is kept, replaced or removed exactly as the owner said; the underlying data logic stays.
const read = path => readFileSync(new URL(`../${path}`, import.meta.url), "utf8");

test("01: the radar sample line is the owner's wording in both languages", () => {
  const ui = read("app/research/pro-experience/samples/financial-radar.tsx");
  assert.ok(ui.includes("下のグラフはFREEでも見ることができます。PROは点を押すと数字の詳細が出ます。"));
  assert.ok(ui.includes("You can view the chart below on FREE. On PRO, tap a point to see the detailed numbers."));
  assert.ok(!ui.includes("下のグラフはFREEでも見られます。"));
  assert.ok(!ui.includes("The chart below is also free."));
});

test("03a–03d: the stock comparison's added notes are gone; the data they came from is still computed", () => {
  const screen = read("app/research/compare/screen.tsx"), visuals = read("app/research/compare/comparison-visuals.tsx");
  const both = screen + visuals;
  for (const gone of ["日超が経過しています", "新しい決算がないか確認が必要です", "Check for a newer release",
    "の数値、資金創出・財務・株式数は前の四半期", "previous quarter&apos;s filing",
    "半期（6か月）の決算です。この会社は四半期の数値を開示していません。", "Half-year results: this company does not report quarterly figures.",
    "データ提供元に最新の四半期がまだ無いため", "as the newest one is not in yet"]) assert.ok(!both.includes(gone), gone);
  // the release date and period line, and the data itself, stay
  assert.match(visuals, /c\.release && <p className=\{styles\.periodLine\}>\{ja \? "決算発表" : "Released"\}/);
  const comparison = read("lib/research/comparison.ts");
  assert.match(comparison, /periodMonths/);
  assert.match(comparison, /supplementedFromQuarter/);
});

test("04b: the home metrics table note says only what M and B mean; the unused company dashboard note is deleted", () => {
  const home = read("app/research/research-dashboard.tsx");
  assert.ok(home.includes('<caption>{t("金額のMは100万ドル、Bは10億ドル。", "M = million dollars, B = billion dollars.")}</caption>'));
  assert.ok(!home.includes("実績・見通し・ARRを区別"));
  assert.ok(!read("app/research/companies/company-dashboard.tsx").includes("金額のMは百万ドル。実績とARRを区別し"));
});

test("04c: no 「数値は速報投稿によるもので…」 line anywhere", () => {
  assert.ok(!read("app/research/calendar/economic-results-panel.tsx").includes("速報投稿によるもので"));
});

test("04d: the next-day reaction keeps its charts and the data credit, without the note under them", () => {
  const view = read("app/research/market-reaction-view.tsx");
  assert.ok(!view.includes("日足の終値をもとに自動で計算しています"));
  assert.ok(!view.includes("Calculated automatically from daily closes"));
  assert.ok(!view.includes("株価の動きには決算以外の要因も含まれます"));
  assert.ok(!view.includes("reactionNote"));
  // only the credit stays, as a small line (as the share board credits Twelve Data)
  assert.ok(view.includes('<p className={styles.reactionCredit}>{ja ? "価格データ：Twelve Data" : "Prices: Twelve Data"}</p>'));
  assert.match(view, /<PriceLine /);
  assert.match(view, /<CompareBars /);
});

test("05: the FREE price-alert line is one short sentence", () => {
  const detail = read("app/research/price/quote-detail.tsx");
  assert.ok(detail.includes('t("スマホ通知はPRO限定ですが、設定は保存できます。", "Phone alerts are PRO-only, but your settings are saved.")'));
  assert.ok(!detail.includes("スマホへの価格通知はPRO会員向けです。"));
  // 23 full-width characters at 14px fit the 354px sheet at 390px
  assert.ok("スマホ通知はPRO限定ですが、設定は保存できます。".length * 14 <= 354);
});

test("06a / 06b: the portfolio notes are smaller and the purchase-day line is clear", () => {
  const css = read("app/research/portfolio/portfolio.module.css"), screen = read("app/research/portfolio/screen.tsx");
  assert.match(css, /\.page \.form label small\{font-size:11px;line-height:1\.5;/);
  assert.match(css, /\.page \.form\{display:flex;flex-direction:column;gap:20px;/);
  assert.ok(screen.includes('t("円の損益は、取得日のドル円レートで計算します。", "Yen gains and losses use the USD/JPY rate on the purchase date.")'));
  assert.ok(!screen.includes("円での損益を、取得日のドル円の終値で計算します。"));
});

test("08a: the NVDA free sample points to the PRO benefits", () => {
  const map = read("app/research/stocks/gated-chain-map.tsx");
  assert.ok(map.includes('"無料サンプル"'));
  assert.ok(map.includes('{ja ? "他の企業の連関マップはPRO会員のみ見ることができます。" : "Maps for other companies are for PRO members only."} <Link href="/research#tech-phase-pro">{ja ? "PROの特典はこちら" : "See PRO benefits"}</Link>'));
  assert.ok(!map.includes("他の企業の連関マップはPRO会員限定です。"));
});

test("08d: the MU sample line no longer runs into the facts under it (text unchanged)", () => {
  const home = read("app/research/research-dashboard.tsx"), css = read("app/research/research.module.css");
  assert.ok(home.includes('<p className={styles.sampleNote}>{t("PRO分析の無料サンプルです。ほかの詳細分析はPRO会員向けです。"'));
  assert.match(css, /\.sampleNote \+ \.announcementContext \{ margin-top: 0; \}/);
});
