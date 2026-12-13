// Owner, Dec 13: ハイテク速報 listed a weekly movers round-up, a weekly tech-news preview, a minor Waymo service-area change and a venue's
// apology for hosting a Palantir party. They are dropped (lib/research/side-stories.ts, and before translation by
// scripts/research/company_wire.py); real news is kept.
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import test from "node:test";
import { isNotNews, wireStories } from "../lib/research/wire-stories.ts";
import { isNotNews as officialNotNews } from "../lib/research/news-presentation.ts";
import { ROBOTAXI_AREA_EN, ROUNDUP_LIST_EN, THIRD_PARTY_REACTION_EN, WEEKLY_ROUNDUP_EN } from "../lib/research/side-stories.ts";

// The owner's four rows (English original, Japanese shown). The AVGO round-up and the PLTR apology are the production originals; the other
// two English titles are the wording such pieces carry.
export const OWNER = [
  ["AVGO", "US Stocks This Week: Broadcom, Chewy, AVAV Rally", "今週の米株：ブロードコム、チューイー、AVAVが上昇"],
  ["AVGO", "Tech News to Watch This Week: Nvidia, Broadcom, Adobe in Focus", "今週注目のテクノロジーニュース：エヌビディア、ブロードコム、アドビに注目"],
  ["GOOGL", "Waymo expands Tampa service area", "ウェイモ、タンパのサービス地域を拡大"],
  ["PLTR", "Brooklyn's Pioneer Works says it's ‘deeply sorry' for hosting Palantir party", "ブルックリンのパイオニア・ワークス、パランティアのパーティー開催に深く謝罪"],
];
const DROPPED = [
  "Fed Interest Rates, Home Sales, Broadcom, Costco, Toll Brothers, Lululemon, and More to Watch This Week",
  "Jensen Huang Faces Congress, Elon Musk Mocks SPCX-TSLA Merger Collapse, Sundar Pichai Bets On Quantum: Mag 7 Voices This Week",
  "Key Technology News This Week: Spotlight on Micron, Nvidia, and Accenture", "Stocks That Rose This Week: Broadcom, Oracle and Adobe",
  "This week in tech: Oracle and Adobe serve up earnings beats", "Week's top gainers: Broadcom, Chewy, AeroVironment",
  "Tampa Waymo expansion grows city's driverless ride coverage to 90+ square miles", "Waymo expands its Tampa service",
  "Tesla expands Austin robotaxi service area again", "Artists boycott Pioneer Works after it hosted Palantir holiday party",
  "Brooklyn art space apologizes for hosting Palantir holiday party amid outcry",
];
const KEPT = [
  "Broadcom forecasts first-quarter revenue above estimates on AI chip demand", "Chip stocks: Nvidia, AMD and Intel fall on new export curbs",
  "Nvidia, AMD and Intel fall after new US export rule", "Nvidia shares fell 5% this week amid China worries",
  "Waymo launches fully driverless rides in Miami", "Waymo expands to Dallas, Houston and San Antonio", "Alphabet's Waymo raises $16 billion",
  "Microsoft apologizes for Azure outage", "Palantir wins $1 billion Army contract", "Palantir CEO Karp defends ICE work after protests",
  "Broadcom, Chewy and AeroVironment results lift Wall Street", "Adobe Reports Higher Profit in First Release Under New CEO",
  "Tampa Bay Federal Credit Union Selects Alkami to Transform Its Digital Banking Experience", "Waymo recalls 1,200 robotaxis after crashes",
  "Elon Musk: Tesla, SpaceX and xAI will not merge this year", "Tesla launches robotaxi service in Phoenix",
];

test("weekly round-ups, robotaxi service-area changes and third parties' reactions are not news; real news is (owner, Dec 13)", () => {
  for (const [, en, ja] of OWNER) {
    assert.equal(isNotNews(en), true, en);
    assert.equal(isNotNews(ja, en), true, ja);
  }
  for (const title of DROPPED) assert.equal(isNotNews(title), true, title);
  for (const title of KEPT) assert.equal(isNotNews(title), false, title);
});

test("rows already stored disappear from 速報 on read, by the English or the Japanese title", () => {
  const row = (id, titleEn, titleJa) => ({ id, titleEn, titleJa, publisher: "Reuters", origin: "third-party", source: "stocknews",
    url: `https://example.com/${id}`, publishedAt: "2026-12-12T13:00:00Z" });
  const wire = { AVGO: [], GOOGL: [], PLTR: [] };
  OWNER.forEach(([ticker, en, ja], i) => wire[ticker].push(row(`owner${i}`, en, ja)));
  // A row whose stored English differs from the wording above is still dropped by the Japanese title shown.
  wire.GOOGL.push(row("ja-only", "Waymo grows Florida footprint", "ウェイモ、タンパのサービス地域を拡大"));
  wire.AVGO.push(row("real", "Broadcom forecasts first-quarter revenue above estimates on AI chip demand", "ブロードコム、AI需要で第1四半期売上高見通しが予想上回る"));
  assert.deepEqual(wireStories(wire, "ja", new Set(["AVGO", "GOOGL", "PLTR"])).map(story => story.id), ["real"]);
});

test("official updates use the same rule", () => {
  assert.equal(officialNotNews({ title: "Waymo expands Tampa service area", translationJa: null }), true);
  assert.equal(officialNotNews({ title: "Waymo launches fully driverless rides in Miami", translationJa: null }), false);
});

test("the patterns match scripts/research/company_wire.py", () => {
  const python = readFileSync(new URL("../scripts/research/company_wire.py", import.meta.url), "utf8");
  for (const [name, pattern] of Object.entries({ WEEKLY_ROUNDUP_EN, ROUNDUP_LIST_EN, ROBOTAXI_AREA_EN, THIRD_PARTY_REACTION_EN })) {
    const block = python.match(new RegExp(`\\n${name} = \\(\\n([\\s\\S]*?)\\n\\)`))[1];
    assert.equal([...block.matchAll(/r"([^"]*)"/g)].map(match => match[1]).join(""), pattern.source.replaceAll("\\/", "/"), name);
  }
});
