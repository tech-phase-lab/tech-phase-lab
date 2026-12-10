import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { CAPITAL_MAP_ETFS, MARKET_BOARD_ETFS, isEtf } from "../lib/research/etf.ts";
import { LEVERAGED_ETFS } from "../lib/research/leveraged-etfs.ts";

const read = path => readFileSync(new URL(`../${path}`, import.meta.url), "utf8");

test("every ETF card of the market board is recognised as an ETF", () => {
  const board = read("app/research/price/market-board.tsx");
  const ids = [...board.matchAll(/\{ id: "([A-Z]+)",[^}]*?kind: "etf"/g)].map(match => match[1]);
  assert.ok(ids.includes("SPY") && ids.includes("SMH"), ids.join(","));
  assert.deepEqual([...ids].sort(), [...MARKET_BOARD_ETFS].sort());
  for (const id of ids) assert.equal(isEtf(id), true, id);
});

test("every capital map ETF portfolio and every leveraged fund is recognised as an ETF", () => {
  const disclosures = JSON.parse(read("lib/research/capital-map-disclosures.json"));
  const list = Array.isArray(disclosures) ? disclosures : disclosures.portfolios ?? Object.values(disclosures);
  const names = [...list.filter(item => item?.kind === "etf").map(item => item.name), JSON.parse(read("lib/research/capital-map-acwi.json")).name];
  assert.ok(names.length >= 5);
  assert.deepEqual([...names].sort(), [...CAPITAL_MAP_ETFS].sort());
  for (const name of names) assert.equal(isEtf(name), true, name);
  for (const fund of LEVERAGED_ETFS) assert.equal(isEtf(fund.etf), true, fund.etf);
});

test("other ETFs are recognised from the fund's name; companies are not", () => {
  assert.equal(isEtf("VOO", "Vanguard S&P 500 ETF"), true);
  assert.equal(isEtf("ARKK", null, "ARK Innovation ETF"), true);
  assert.equal(isEtf("spy"), true);
  assert.equal(isEtf("NVDA", "NVIDIA Corporation"), false);
  assert.equal(isEtf("NTRS", "Northern Trust Corporation"), false);
  assert.equal(isEtf("BLK", "BlackRock, Inc."), false);
  assert.equal(isEtf("TSLA"), false);
});

test("an ETF stock page shows no company profile, relationship map, EPS or 次回決算", () => {
  const detail = read("app/research/price/quote-detail.tsx");
  assert.match(detail, /const etf = isEtf\(ticker, profile\?\.name, quote\?\.name, fixedTitle\)/);
  assert.match(detail, /\{!bare && !embedded && !etf && <nav className=\{styles\.tabs\}/);
  assert.match(detail, /\{!bare && !embedded && !etf && <>\s*<section id="company"/);
  assert.match(detail, /\{!etf && <div className=\{styles\.row\}><dt>EPS<\/dt>/);
  assert.match(detail, /\{!etf && <div className=\{styles\.row\}><dt>\{t\("次回決算", "Next earnings"\)\}/);
  // The rest of the board stays: price alert, ranges, volume, market cap and dividend yield are not gated.
  assert.doesNotMatch(detail, /!etf && <div className=\{styles\.row[^"]*\}><dt>\{t\("(出来高|時価総額|配当利回り)"/);
  const card = read("app/research/price/quote-card.tsx");
  // Four on the card, two on its loading shape (stock search, owner Dec 8) and two on its figures' placeholders (speed, Dec 10).
  assert.equal((card.match(/\{!etf && <div/g) ?? []).length, 8);
  assert.match(card, /const etf = isEtf\(ticker, quote\?\.name, name\)/);
  const workspace = read("app/research/stocks/market-workspace.tsx");
  assert.match(workspace, /\{!etf && introduction && <CompanyIntroductionPanel/);
  assert.match(workspace, /\{!etf && !introduction && network && <MergedSources/);
});

test("the old index pages still open the tracking ETF's stock page", () => {
  const page = read("app/research/market/index/[id]/page.tsx");
  assert.match(page, /sp500: \{ symbol: "SPY" \}/);
  assert.match(page, /redirect\(`\/research\/quote\/\$\{index\.symbol\}`\)/);
});
