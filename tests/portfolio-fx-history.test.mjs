import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { needsPurchaseDay, parseFxHistory, rateOn, usesFxHistory, withPurchaseFx } from "../lib/portfolio/fx-history.ts";
import { aggregate, valueHoldings } from "../lib/portfolio/calc.ts";
import { parseStored, serialize } from "../lib/portfolio/store.ts";
import { PRO_ONLY_FEATURES } from "../lib/research/pro-features.ts";

const read = path => readFileSync(new URL(path, import.meta.url), "utf8");
// Newest first, as the provider sends it: Friday 11/27, Wednesday 11/25 (11/26 Thanksgiving is still a forex day, but take a gap anyway).
const history = { dates: ["2026-11-27", "2026-11-25", "2026-11-24", "2026-11-20"], closes: [156.1, 155.2, 154.8, 157.3] };

// Owner, Nov 29: "when is the FX rate ever unknown? it should always be known." Before: a lot had a yen rate only when the broker screen
// showed a yen cost or the member typed one, so the yen gain read 「—」 beside the note 「為替が分かる銘柄のみ」 for most holdings.
test("the yen rate of a purchase day is that day's USD/JPY close, or the last close before it; never a guess across a long gap", () => {
  assert.equal(rateOn(history, "2026-11-27"), 156.1);
  assert.equal(rateOn(history, "2026-11-26"), 155.2, "a holiday uses the previous close");
  assert.equal(rateOn(history, "2026-11-29"), 156.1, "a Sunday uses Friday's close");
  assert.equal(rateOn(history, "2026-11-21"), 157.3);
  assert.equal(rateOn(history, "2026-11-10"), null, "before the series: unknown, not guessed");
  assert.equal(rateOn({ dates: ["2026-11-27", "2026-11-01"], closes: [156, 150] }, "2026-11-20"), null, "more than a week from the nearest close");
  assert.equal(rateOn(history, "11/27/2026"), null);
});

test("every lot gets a yen rate: the one given, else its purchase day's close; the totals then carry a yen gain", () => {
  const lots = [
    { ticker: "NVDA", shares: 2, avgCostUsd: 100, boughtOn: "2026-11-24", source: "手入力" },
    { ticker: "AAPL", shares: 1, avgCostUsd: 150, avgCostFx: 140, boughtOn: "2026-11-24", source: "SBI証券" },
    { ticker: "MSFT", shares: 1, avgCostUsd: 300, boughtOn: "2026-11-29", source: "楽天証券" },
  ];
  const resolved = withPurchaseFx(lots, history);
  assert.deepEqual(resolved.map(lot => lot.avgCostFx), [154.8, 140, 156.1], "the rate the member or the screen gave always wins");
  assert.equal(lots[0].avgCostFx, undefined, "the stored lot is not changed");
  const { totals } = valueHoldings(aggregate(resolved), { NVDA: { ticker: "NVDA", close: 150, asOf: "2026-11-27" }, AAPL: { ticker: "AAPL", close: 200, asOf: "2026-11-27" }, MSFT: { ticker: "MSFT", close: 330, asOf: "2026-11-27" } }, 156);
  const cost = 200 * 154.8 + 150 * 140 + 300 * 156.1;
  assert.ok(Math.abs(totals.gainJpy - ((300 + 200 + 330) * 156 - cost)) < 1e-6);
  // Without the series yet: the lot keeps no rate (the screen shows 「—」 until it arrives), and the series is asked for.
  assert.equal(withPurchaseFx(lots, null)[0].avgCostFx, undefined);
  assert.equal(usesFxHistory(lots), true);
  assert.equal(usesFxHistory([lots[1]]), false, "no read when every lot has its own rate");
});

test("a lot with neither a rate nor a purchase day is asked for its day; the day is kept on the device", () => {
  const legacy = [{ ticker: "MU", shares: 3, avgCostUsd: 90, source: "その他" }, { ticker: "AMD", shares: 1, avgCostUsd: 100, avgCostFx: 150, source: "その他" }];
  assert.deepEqual(needsPurchaseDay(legacy).map(lot => lot.ticker), ["MU"]);
  const saved = parseStored(serialize([{ ...legacy[0], boughtOn: "2026-11-20" }]));
  assert.equal(saved[0].boughtOn, "2026-11-20");
  assert.equal(parseStored(JSON.stringify({ version: 2, holdings: [{ ...legacy[0], boughtOn: "2026/11/20" }] }))[0].boughtOn, undefined);
});

test("only a well-formed series is used", () => {
  assert.deepEqual(parseFxHistory(history), history);
  assert.equal(parseFxHistory({ dates: ["2026-11-25", "2026-11-27"], closes: [155, 156] }), null, "newest first only");
  assert.equal(parseFxHistory({ dates: ["2026-11-27"], closes: [1.05] }), null, "not a USD/JPY rate");
  assert.equal(parseFxHistory({ dates: ["2026-11-27"], closes: [] }), null);
  assert.equal(parseFxHistory(null), null);
});

test("the series is one shared read (the allocator's lease, the shared and durable copies), not a call per member or per holding", () => {
  const quotes = read("../lib/portfolio/quotes.ts");
  assert.match(quotes, /const FX_HISTORY: ReadSpec = \{ name: "portfolio-usdjpy-history-v1", slotMs: 6 \* 3_600_000, staleMs: 30 \* 86_400_000, durable: true \};/);
  assert.match(quotes, /sharedReader\.read<FxHistory>\(FX_HISTORY, "USD\/JPY",/);
  assert.match(quotes, /series\(\["USD\/JPY"\], key, 5000, "portfolio-fx-history"\)/);
  assert.match(quotes, /await reserveCredits\(symbols\.length, "user", caller\)/);
  const route = read("../app/api/research/portfolio/fx-history/route.ts");
  assert.match(route, /if \(!proPageAllowed\(await getMembership\(\)\)\) return json\(\{ error: "pro-only" \}, 403\)/);
  assert.doesNotMatch(route, /searchParams/, "the purchase days never leave the device: the whole series is sent");
  const screen = read("../app/research/portfolio/screen.tsx");
  assert.match(screen, /fetch\("\/api\/research\/portfolio\/fx-history"/);
  assert.match(screen, /aggregate\(withPurchaseFx\(current\.holdings, fxHistory\)\)/);
});

test("every way in asks for the purchase day when there is no yen rate (manual entry starts at today; a screenshot row is never filled with today)", () => {
  const screen = read("../app/research/portfolio/screen.tsx");
  // Manual entry: a date field starting at today, required (a valid day not after today).
  assert.match(screen, /const \[bought, setBought\] = useState\(day\);/);
  assert.match(screen, /const valid = TICKER\.test\(symbol\) && Number\(qty\) > 0 && Number\(cost\) > 0 && dayOk &&/);
  assert.match(screen, /boughtOn: bought,/);
  // Screenshot import: each row without a yen rate has a date field: the day on the screen or the one already saved for that broker and ticker.
  assert.match(screen, /const picked = row\.bought \?\? existing\.find\(lot => \(lot\.source \?\? OTHER\) === review\.source && lot\.ticker === row\.ticker\.trim\(\)\.toUpperCase\(\)\)\?\.boughtOn;/);
  // Never today by itself (owner, Dec 9): an empty day stays empty until the member enters one.
  assert.match(screen, /return picked && ISO_DAY\.test\(picked\) && picked <= day \? picked : "";/);
  // The rate is the one on the row (row.rate). A row whose screen showed the cost in yen only is saved in yen and needs no day (12/9 B).
  assert.match(screen, /if \(given !== null && given > 50 && given < 400\) return given;/);
  assert.match(screen, /\.\.\.\(fx \? \{ avgCostFx: fx \} : bought \? \{ boughtOn: bought \} : \{\}\)/);
  assert.match(screen, /: !fxOf\(row\) && <label className=\{`\$\{s\.fieldBox\} \$\{s\.fieldWide\}`\}><span>\{t\("取得日", "Purchase date"\)\}/);
  // Lots saved before: asked once on the list.
  assert.match(screen, /undated\.length > 0 && <PurchaseDays /);
  // The FX help line no longer says the yen gain needs the rate.
  assert.doesNotMatch(screen, /入力すると、円での損益も表示できます。/);
});

test("naming (owner, Nov 29): the feature is 「銘柄手帳」 / Stock Notebook; since Dec 2 it is FREE, so not in the list of what ends with PRO", () => {
  assert.ok(!PRO_ONLY_FEATURES.some(feature => feature.ja === "銘柄手帳" || feature.en === "Stock Notebook"));
  assert.ok(!PRO_ONLY_FEATURES.some(feature => /ウォッチリストの振り返り|weekly review/i.test(`${feature.ja} ${feature.en}`)));
});
