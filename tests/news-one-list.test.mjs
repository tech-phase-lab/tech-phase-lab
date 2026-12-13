import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { parseTopicWire } from "../lib/research/company-wire.ts";
import { markAlertsDuplicates, topicCards, topicClusters } from "../lib/research/topics.ts";
import { homePulseItems } from "../lib/research/news-pulse-items.ts";
import { homeMarketNoise } from "../lib/research/home-stock-news.ts";

// Owner, Dec 13: 注目トピック, the home's LIVE band and the home's news list show the same news (one list, the same order), and no item any
// of the three showed before may disappear (exact duplicates merged into one card excepted). The fixture is the production company-wire
// answer of 2026-12-13 12:30 UTC (FREE, read-only; its Stock News API rows) with the links each place showed before this change.
// Owner, Dec 13: the market columns and uncovered companies the owner removed from the home on Dec 12 (homeMarketNoise "column" and
// "off-coverage") leave 注目トピック too; these are exactly the 注目トピック cards of 12/13 that are gone, and nothing else may be. Subject-less
// headlines ("no-subject") are real news and stay.
const MARKET_NOISE = [
  "Apollo, CVC eye bids for Melrose unit, FT reports",
  "Vail Is Hurtling Toward a Make-or-Break Winter",
  "Review & Preview: Baby Bounce",
  "Stocks Stabilize After Big Drop",
  "Wall St Week Ahead Investors seek balm in tech earnings after rocky week",
  "Leonardo Board Approves Potential Avio Stake Increase Amid Iceye Takeover Bid",
];
const read = path => readFileSync(new URL(path, import.meta.url), "utf8");
const fixture = JSON.parse(read("./fixtures/company-wire-1213.json"));
const now = Date.parse(fixture.capturedAt);
const HOME_STORIES = Number(/const HOME_STORIES = (\d+);/.exec(read("../app/research/news/general-news-panel.tsx"))[1]);

for (const lang of ["ja", "en"]) {
  test(`${lang}: the three places show one list, and nothing they showed on 12/13 is lost`, () => {
    const wire = parseTopicWire(JSON.parse(JSON.stringify({ ...fixture.answer, stockNews: markAlertsDuplicates(fixture.answer.stockNews, null) })));
    const clusters = topicClusters(null, wire, lang);
    const cards = topicCards(null, wire, lang);
    assert.deepEqual(clusters.map(cluster => cluster.card), cards);
    // The band and the home list take the same cards in the same order.
    assert.deepEqual(homePulseItems(undefined, lang, now, wire, 400).map(item => item.id), cards.map(card => card.id));
    const shownLinks = new Set(clusters.flatMap(cluster => cluster.urls));
    const place = url => clusters.findIndex(cluster => cluster.urls.includes(url));
    const rows = new Map(Object.values(fixture.answer.stockNews).flat().map(row => [row.url, row]));
    const gone = [];
    for (const [where, links] of Object.entries(fixture.before[lang])) {
      for (const url of links) if (!shownLinks.has(url)) gone.push([where, rows.get(url)]);
    }
    assert.deepEqual(gone.map(([where, row]) => `${where}: ${row.titleEn}`), MARKET_NOISE.map(title => `topics: ${title}`), "only the listed market rows are gone, from 注目トピック only");
    for (const [, row] of gone) assert.ok(["column", "off-coverage"].includes(homeMarketNoise(row.titleEn, ["MKT"], row.titleJa, row.summaryEn)), row.titleEn);
    for (const title of ["Fed's Cook says financial system resilient amid volatility", "The Bond Market is on the Brink of Sending a Scary Economic Signal"]) {
      assert.ok(cards.some(card => rows.get(card.url)?.titleEn === title), `${title} stays`);
    }
    // What the home list showed is still on its pages (the first HOME_STORIES of the list).
    for (const url of fixture.before[lang].home) assert.ok(place(url) < HOME_STORIES, `home: ${url} within the first ${HOME_STORIES}`);
    assert.ok(cards.length >= fixture.before[lang].topics.length - MARKET_NOISE.length);
  });
}

test("the band, the home list and 注目トピック are built from topicCards", () => {
  assert.match(read("../lib/research/news-pulse-items.ts"), /return topicCards\(feed \?\? null, wire, lang\)/);
  assert.match(read("../app/research/news/general-news-panel.tsx"), /const stockStories = stockOnly \? topicCards\(data, wire, lang\) : \[\];/);
  assert.match(read("../app/research/news/topics-list.tsx"), /const cards = topicCards\(data, wire, lang\);/);
});
