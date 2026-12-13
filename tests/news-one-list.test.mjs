import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { parseTopicWire } from "../lib/research/company-wire.ts";
import { markAlertsDuplicates, topicCards, topicClusters } from "../lib/research/topics.ts";
import { homePulseItems } from "../lib/research/news-pulse-items.ts";

// Owner, Dec 13: 注目トピック, the home's LIVE band and the home's news list show the same news (one list, the same order), and no item any
// of the three showed before may disappear (exact duplicates merged into one card excepted). The fixture is the production company-wire
// answer of 2026-12-13 12:30 UTC (FREE, read-only; its Stock News API rows) with the links each place showed before this change.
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
    for (const [where, links] of Object.entries(fixture.before[lang])) {
      for (const url of links) assert.ok(shownLinks.has(url), `${where}: ${url} is still listed`);
    }
    // What the home list showed is still on its pages (the first HOME_STORIES of the list).
    for (const url of fixture.before[lang].home) assert.ok(place(url) < HOME_STORIES, `home: ${url} within the first ${HOME_STORIES}`);
    assert.ok(cards.length >= fixture.before[lang].topics.length, "注目トピック has at least as many cards as before");
  });
}

test("the band, the home list and 注目トピック are built from topicCards", () => {
  assert.match(read("../lib/research/news-pulse-items.ts"), /return topicCards\(feed \?\? null, wire, lang\)/);
  assert.match(read("../app/research/news/general-news-panel.tsx"), /const stockStories = stockOnly \? topicCards\(data, wire, lang\) : \[\];/);
  assert.match(read("../app/research/news/topics-list.tsx"), /const cards = topicCards\(data, wire, lang\);/);
});
