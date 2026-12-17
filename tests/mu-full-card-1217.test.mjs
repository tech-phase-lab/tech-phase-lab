// Owner, Dec 17 (「今日6時のMU決算マジで頼みますね。取得できる範囲は全部書くように。」): Micron's card shows every figure the monitor reads
// from its results release (tests/test_micron_full_card_1217.py builds tests/fixtures/mu-q4fy26-full-brief.json from the real Q4 FY26
// EX-99.1): the four business units with their margins, both outlooks, operating expenses, cash flow, cash and the dividend.
// Also: a 「決算を受け」 headline written after an after-close release but before its call is not hidden as premature (#1518).
import assert from "node:assert/strict";
import fs from "node:fs";
import test from "node:test";
import { earningsCard } from "../lib/research/earnings-card.ts";
import { parseResultBriefs } from "../lib/research/market-results.ts";
import { prematureResults, resultsTime } from "../lib/research/wire-stories.ts";

const brief = JSON.parse(fs.readFileSync(new URL("./fixtures/mu-q4fy26-full-brief.json", import.meta.url), "utf8"));

test("MU Q4 FY2026: every figure passes the feed's checks and has a row", () => {
  const [parsed] = parseResultBriefs([brief], 1);
  assert.equal(parsed.facts.length, brief.facts.length, "segment margins and the new outlooks are accepted keys");
  const card = earningsCard(parsed.facts, []);
  assert.deepEqual(card.segments.map(r => `${r.label.ja} ${r.actual.ja} ${r.share} ${r.note?.ja}`), [
    "クラウドメモリー 162.8億ドル 30% 粗利益率83.0%・営業利益率76.0%",
    "コアデータセンター 180.0億ドル 33% 粗利益率90.0%・営業利益率85.0%",
    "モバイル・クライアント 131.1億ドル 24% 粗利益率90.0%・営業利益率88.0%",
    "車載・組み込み 68.24億ドル 13% 粗利益率84.0%・営業利益率79.0%"]);
  assert.equal(card.segments[0].note.en, "Gross margin 83.0%, Operating margin 76.0%");
  assert.deepEqual(card.outlook.map(r => `${r.label.ja}${r.basis ? `（${r.basis.ja}）` : ""} ${r.actual.ja}`), [
    "売上高 615億ドル ±15.0億", "粗利益率（調整後） 86.25%", "営業費用（調整後） 20.6億ドル", "EPS（調整後） 38.15ドル ±1.00"]);
  const others = Object.fromEntries(card.others.map(r => [r.key, `${r.label.ja}${r.basis ? `（${r.basis.ja}）` : ""} ${r.actual.ja}`]));
  assert.equal(others["guidance-gross-margin"], "見通し 粗利益率（GAAP） 85.95%");
  assert.equal(others["guidance-operating-expenses"], "見通し 営業費用（GAAP） 23.1億ドル");
  assert.equal(others["guidance-eps"], "見通し EPS（GAAP） 37.84ドル ±1.00");
  assert.equal(others["adjusted-operating-expenses"], "営業費用（調整後） 25.68億ドル");
  assert.equal(others["operating-expenses"], "営業費用（GAAP） 32.96億ドル");
  assert.equal(others.capex, "設備投資（純額） 107.7億ドル");
  assert.equal(others["free-cash-flow"], "フリーキャッシュフロー（調整後） 332.0億ドル");
  assert.equal(others["cash-and-investments"], "現金・有価証券 734.8億ドル");
  assert.equal(others.dividends, "1株配当 0.15ドル", "a dividend per share is written as one, never as 0万ドル");
  assert.equal(card.others.find(r => r.key === "dividends").actual.en, "$0.15");
  assert.ok(!card.results.some(r => r.absent) && !card.outlook.some(r => r.absent));
});

test("other cards keep their labels: a plain dividends amount and capex", () => {
  const card = earningsCard([{ key: "revenue", ja: "売上高", en: "Revenue", value: "$10B" }, { key: "dividends", ja: "配当", en: "Dividends paid", value: "$610M" },
    { key: "capex", ja: "設備投資", en: "Capital expenditures", value: "$1.2B" }]);
  assert.deepEqual(card.others.map(r => `${r.label.ja} ${r.actual.ja} ${r.basis?.ja ?? ""}`), ["設備投資 12.00億ドル ", "配当 6.10億ドル "]);
});

test("after-close results are out at the 16:00 New York close, not at the call", () => {
  const WRONG = "マイクロン決算を受け株価上昇";
  // Micron's call 2026-12-17 14:30 Denver = 16:30 New York = 21:30 UTC; the release is out after the 16:00 close
  assert.equal(resultsTime("2026-12-17T14:30:00-07:00"), Date.parse("2026-12-17T21:00:00Z"));
  assert.equal(prematureResults("MU", WRONG, "2026-12-17T21:10:00Z"), false, "written after the release, before the call");
  assert.equal(prematureResults("MU", WRONG, "2026-12-17T20:50:00Z"), true, "still before the close");
  assert.equal(prematureResults("MU", WRONG, "2026-12-17T01:55:00Z"), true);
  // summer time: 17:00 New York (EDT) -> 16:00 EDT = 20:00 UTC
  assert.equal(resultsTime("2026-07-22T17:00:00-04:00"), Date.parse("2026-07-22T20:00:00Z"));
  // flagged after-close event with an evening call; a morning call keeps its own time
  assert.equal(resultsTime("2026-12-14T22:00:00Z", true), Date.parse("2026-12-14T21:00:00Z"));
  assert.equal(resultsTime("2026-10-21T08:30:00-04:00"), Date.parse("2026-10-21T12:30:00Z"));
});
