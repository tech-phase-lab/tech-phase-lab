// Dec 15 (owner: 「取得の段階で全部とれるようにしなさい」): ORCL's Q2 FY2027 card read 「記載なし」 for its adjusted EPS's change and
// 「資料に記載なし」 for the outlook. The brief below is what scripts/research (issuer_result_flash + release_extras) now builds from the
// release's SEC exhibit (tests/fixtures/oracle-q2fy27-exhibit.txt, tests/test_release_complete_1215.py).
import assert from "node:assert/strict";
import fs from "node:fs";
import test from "node:test";
import { earningsCard, outlookValue } from "../lib/research/earnings-card.ts";
import { parseResultBriefs } from "../lib/research/market-results.ts";

const brief = JSON.parse(fs.readFileSync(new URL("./fixtures/orcl-q2fy27-brief.json", import.meta.url), "utf8"));

test("ORCL Q2 FY2027: the adjusted EPS has its year-earlier change and the outlook is filled", () => {
  const [parsed] = parseResultBriefs([brief], 1);
  assert.equal(parsed.facts.length, brief.facts.length, "every figure passes the feed's checks");
  const card = earningsCard(parsed.facts, parsed.points ?? []);
  const eps = card.results.find(r => r.key === "adjusted-eps");
  assert.equal(eps.actual.ja, "2.04ドル");
  assert.equal(eps.yoy.ja, "−10%");
  assert.ok(!card.outlook.some(r => r.absent), "no 「資料に記載なし」 in the outlook");
  assert.deepEqual(card.outlook.map(r => `${r.label.ja}${r.basis ? `（${r.basis.ja}）` : ""} ${r.actual.ja}`), [
    "売上高の伸び 36〜40%", "EPS（調整後） 2.03〜2.11ドル", "通期 売上高 900億ドル超", "通期 EPS（調整後） 8.10ドル超"]);
  // Oracle prints no gross margin: the card says so instead of making one up
  assert.equal(card.results.find(r => r.key === "absent-gross-margin")?.actual.ja, "資料に記載なし");
  assert.ok(card.results.some(r => r.key === "adjusted-operating-income" && r.yoy?.ja === "+39%"));
  assert.ok(card.others.some(r => r.key === "free-cash-flow" && r.actual.ja === "−244.0億ドル"));
});

test("a floor outlook reads as one (超 / 以上)", () => {
  assert.deepEqual(outlookValue("guidance-fy-revenue", ">$90B"), { ja: "900億ドル超", en: "Above $90.0B" });
  assert.deepEqual(outlookValue("guidance-fy-adjusted-eps", ">=$8.10"), { ja: "8.10ドル以上", en: "At least $8.10" });
});

test("a figure the page does not know is left out on its own; the result stays", () => {
  const odd = { ...brief, facts: [...brief.facts, { key: "guidance-something-new", ja: "新しい項目", en: "New", value: "$1B" }] };
  const [parsed] = parseResultBriefs([odd], 1);
  assert.equal(parsed.facts.length, brief.facts.length);
});
