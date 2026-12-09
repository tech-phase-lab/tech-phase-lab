import test from "node:test";
import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import { normalizeParsed, reconcile } from "../lib/portfolio/parse.ts";
import { aggregate, statusOf, valueHoldings, yenGain } from "../lib/portfolio/calc.ts";
import { parseStored, serialize } from "../lib/portfolio/store.ts";
import { adjustForSplits, chooseReading } from "../lib/portfolio/splits.ts";
import { readingParts } from "../lib/portfolio/split-copy.ts";
import { needsPurchaseDay, usesFxHistory, withPurchaseFx } from "../lib/portfolio/fx-history.ts";
import { heldWeights } from "../lib/resolute/impact.ts";

// Owner pack 12/9 B (#1288): a cost read only in yen (SBI 口座管理) was turned into dollars at today's rate, which can flip the sign of the
// dollar gain. Example: $100 bought at 120 JPY/USD = 12,000円; today 150 JPY/USD and the price is $90. The real result is −$10; #1288 made
// 12,000 ÷ 150 = $80 the cost and showed +$10. Now such a lot keeps its yen cost, has no dollar cost, and shows its gain in yen only:
// 90 × 1 × 150 − 12,000 = ＋1,500円.
const quotes = { NVDA: { ticker: "NVDA", close: 90, asOf: "2026-12-08" }, MU: { ticker: "MU", close: 90, asOf: "2026-12-08" } };
const SBI = { fxRate: 150, brokerSeen: "SBI証券", holdings: [{ ticker: "NVDA", name: "エヌビディア", account: "特定", shares: 1, avgCostUsd: null, avgCostJpy: "12,000", currentPriceUsd: 90 }] };

test("12/9 B example: a yen-only cost is kept in yen with no dollar cost, and the gain is ＋1,500円 (never +$10)", () => {
  const parsed = normalizeParsed(SBI);
  assert.equal(parsed.holdings.length, 1);
  const lot = parsed.holdings[0];
  assert.equal(lot.avgCostUsd, undefined, "no dollar cost made from today's rate (12,000 ÷ 150 = 80)");
  assert.equal(lot.avgCostJpy, 12000);
  assert.equal(lot.avgCostFx, undefined);
  assert.equal(lot.shares, 1);
  assert.ok(!parsed.warnings.some(w => /ドルに直しました/.test(w)));
  assert.ok(parsed.warnings.includes("NVDA は、取得単価が円で表示されていたため、円の取得単価のまま登録します。損益は円で出します。"));
  assert.equal(reconcile({ ...parsed, reportedGainUsd: 10 }), null, "a yen lot is not added into the printed dollar profit");

  const { rows, totals } = valueHoldings(aggregate([lot]), quotes, 150);
  const row = rows[0];
  assert.equal(row.valueJpy, 13500);
  assert.equal(row.gainJpy, 1500);
  assert.equal(yenGain(row.gainJpy, true), "＋1,500円");
  assert.equal(yenGain(row.gainJpy, false), "+¥1,500");
  assert.equal(yenGain(-1500, true), "−1,500円");
  // No dollar gain anywhere: not on the row, not in the total.
  assert.equal(row.avgCostUsd, undefined);
  assert.equal(row.costUsd, null);
  assert.equal(row.gainUsd, null);
  assert.equal(row.gainPct, null);
  assert.equal(totals.gainUsd, null);
  assert.equal(totals.gainPct, null);
  assert.equal(totals.gainJpy, 1500);
  assert.equal(totals.valueUsd, 90, "the value needs no cost");
  assert.ok(!JSON.stringify({ rows, totals }).includes(":80"), "the wrong $80 cost appears nowhere");
});

test("12/9 B: dollar-cost holdings are unchanged (the same example bought with a dollar cost shows −$10 and its yen gain)", () => {
  const parsed = normalizeParsed({ fxRate: 150, holdings: [{ ticker: "NVDA", shares: 1, avgCostUsd: 100, avgCostJpy: 12000, currentPriceUsd: 90 }] });
  assert.deepEqual(parsed.holdings, [{ ticker: "NVDA", shares: 1, avgCostUsd: 100, avgCostFx: 120 }]);
  assert.deepEqual(parsed.warnings, []);
  const { rows, totals } = valueHoldings(aggregate(parsed.holdings), quotes, 150);
  assert.deepEqual(rows[0], { breakdown: undefined, ticker: "NVDA", name: undefined, shares: 1, avgCostUsd: 100, avgCostFx: 120, price: 90, asOf: "2026-12-08",
    costUsd: 100, valueUsd: 90, gainUsd: -10, gainPct: -10, valueJpy: 13500, gainJpy: 1500 });
  assert.deepEqual(totals, { costUsd: 100, valueUsd: 90, gainUsd: -10, gainPct: -10, valueJpy: 13500, gainJpy: 1500, missingPrices: 0 });
  // Dollar lots of one ticker still merge as before.
  assert.deepEqual(aggregate([{ ticker: "MU", shares: 2, avgCostUsd: 100, avgCostFx: 150, source: "A" }, { ticker: "MU", shares: 2, avgCostUsd: 80, avgCostFx: 100, source: "B" }]),
    [{ ticker: "MU", shares: 4, avgCostUsd: 90, avgCostFx: (2 * 100 * 150 + 2 * 80 * 100) / 360, breakdown: [{ source: "A", shares: 2 }, { source: "B", shares: 2 }] }]);
});

test("12/9 B totals: a yen-gain holding is never added into the dollar gain; the total value and the yen gain cover every holding", () => {
  const lots = [{ ticker: "NVDA", shares: 1, avgCostJpy: 12000 }, { ticker: "MU", shares: 2, avgCostUsd: 80, avgCostFx: 140 }];
  const { rows, totals } = valueHoldings(aggregate(lots), quotes, 150);
  assert.deepEqual(rows.map(r => [r.ticker, r.gainUsd, r.gainJpy]), [["NVDA", null, 1500], ["MU", 20, 2 * 90 * 150 - 160 * 140]]);
  assert.equal(totals.costUsd, 160, "dollar cost of the dollar-cost holdings only");
  assert.equal(totals.gainUsd, 20, "MU only: NVDA's yen gain is not in the dollar total");
  assert.equal(totals.gainPct, 12.5);
  assert.equal(totals.valueUsd, 270);
  assert.equal(totals.gainJpy, 1500 + (27000 - 22400));
});

test("12/9 B storage: the yen cost survives a reload (this device's storage), and so does the yen gain", () => {
  const lot = { ...normalizeParsed(SBI).holdings[0], source: "SBI証券" };
  const raw = serialize([lot, { ticker: "MU", shares: 2, avgCostUsd: 80, source: "SBI証券" }]);
  const back = parseStored(raw);
  assert.equal(back[0].avgCostJpy, 12000);
  assert.equal(back[0].avgCostUsd, undefined);
  assert.equal(back[1].avgCostUsd, 80);
  assert.equal(back[1].avgCostJpy, undefined);
  assert.equal(valueHoldings(aggregate([back[0]]), quotes, 150).rows[0].gainJpy, 1500);
  assert.equal(statusOf(back, "SBI証券", { ticker: "NVDA", shares: 1, avgCostJpy: 12000 }), "same");
  assert.equal(statusOf(back, "SBI証券", { ticker: "NVDA", shares: 1, avgCostJpy: 11000 }), "update");
  // A damaged yen cost is dropped like a damaged dollar cost.
  assert.deepEqual(parseStored(JSON.stringify({ version: 2, holdings: [{ ticker: "NVDA", shares: 1, avgCostJpy: -5 }, { ticker: "MU", shares: 1 }] })), []);
});

test("12/9 B: a yen-cost lot asks for no purchase day, needs no FX series, and is split in yen", () => {
  const lot = { ticker: "NVDA", shares: 1, avgCostJpy: 12000, boughtOn: "2026-01-05", checkedAt: "2026-01-01", basis: 2 };
  assert.deepEqual(needsPurchaseDay([{ ticker: "NVDA", shares: 1, avgCostJpy: 12000 }]), []);
  assert.equal(usesFxHistory([lot]), false);
  assert.deepEqual(withPurchaseFx([lot], { dates: ["2026-01-05"], closes: [157] }), [lot]);
  const { holdings } = adjustForSplits([lot], { NVDA: [{ date: "2026-06-01", ratio: 4 }] }, "2026-01-01", "2026-12-09");
  assert.equal(holdings[0].shares, 4);
  assert.equal(holdings[0].avgCostJpy, 3000);
  assert.equal(holdings[0].avgCostUsd, undefined);
  const choice = { key: "NVDA|", ticker: "NVDA", split: { date: "2026-06-01", ratio: 4 }, splits: [], readings: [] };
  const chosen = chooseReading([lot], choice, { kind: "pre-split", factor: 4, splits: 1, shares: 4, avgCostJpy: 3000 });
  assert.deepEqual([chosen[0].shares, chosen[0].avgCostJpy, chosen[0].avgCostUsd], [4, 3000, undefined]);
  assert.deepEqual(readingParts({ kind: "as-stored", factor: 1, splits: 0, shares: 4, avgCostJpy: 3000 }, true), ["4株・平均取得 3,000円", "（登録したまま）"]);
});

test("12/9 B: one ticker held with a yen cost at one broker and a dollar cost at another is shown in yen, never as a dollar average", () => {
  const merged = aggregate([{ ticker: "NVDA", shares: 1, avgCostJpy: 12000, source: "SBI証券" }, { ticker: "NVDA", shares: 1, avgCostUsd: 100, avgCostFx: 140, source: "楽天証券" }]);
  assert.equal(merged[0].avgCostUsd, undefined);
  assert.equal(merged[0].avgCostJpy, (12000 + 14000) / 2);
  const row = valueHoldings(merged, quotes, 150).rows[0];
  assert.deepEqual([row.gainUsd, row.gainJpy], [null, 27000 - 26000]);
  // Without the dollar lot's rate at purchase there is no yen cost to give: no gain is guessed.
  const unknown = valueHoldings(aggregate([{ ticker: "NVDA", shares: 1, avgCostJpy: 12000, source: "A" }, { ticker: "NVDA", shares: 1, avgCostUsd: 100, source: "B" }]), quotes, 150).rows[0];
  assert.deepEqual([unknown.avgCostUsd, unknown.avgCostJpy, unknown.gainUsd, unknown.gainJpy], [undefined, undefined, null, null]);
});

test("12/9 B screen: a yen-cost card shows its yen average cost and yen gain in the 損益 place, with no dollar gain", async () => {
  const screen = await readFile(new URL("../app/research/portfolio/screen.tsx", import.meta.url), "utf8");
  assert.match(screen, /row\.costUsd === null\n\s+\? known && row\.gainJpy !== null \? <b className=\{gainClass\(row\.gainJpy\)\}>\{yenGain\(row\.gainJpy, ja\)\}<\/b> : <b className=\{s\.dim\}>—<\/b>/);
  assert.match(screen, /row\.avgCostJpy !== undefined \? \(ja \? `\$\{yen\(row\.avgCostJpy\)\}円` : `¥\$\{yen\(row\.avgCostJpy\)\}`\)/);
  assert.doesNotMatch(screen, /未確認/);
  // The check screen: the yen cost is edited in yen, and no purchase day is asked for that row.
  assert.match(screen, /const noDay = !review\.noNumbers && review\.rows\.some\(row => row\.ticker && row\.yen === undefined && !fxOf\(row\) && !boughtOf\(row\)\);/);
  assert.match(screen, /\{row\.yen !== undefined \? null : row\.rate !== undefined/);
});

test("12/9 B RESOLUTE: a yen-cost holding is still held, and adds no dollar cost to the weights (no NaN)", () => {
  const weights = heldWeights([{ ticker: "NVDA", shares: 1, avgCostJpy: 12000 }, { ticker: "MU", shares: 2, avgCostUsd: 80 }]);
  assert.deepEqual(weights, [{ ticker: "NVDA", weight: 0 }, { ticker: "MU", weight: 1 }]);
});
