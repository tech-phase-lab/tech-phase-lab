// Dec 19 (owner: 「絶対に入れたほうがいい」): FRB, Treasury and jobs report / CPI releases are Research Note articles, shown by the
// agency's name, never as a stock.
import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { noteCategory, noteCategoryLabel, selectResearchNotes } from "../lib/research/research-note-selection.ts";
import { parseResearchNotes, researchNoteEvents, withNoteArticles } from "../lib/research/research-note-articles.ts";
import { isMarketWideSource, noteSourceLabel } from "../lib/research/market-wide-sources.ts";

const read = (path) => readFileSync(new URL(path, import.meta.url), "utf8");
const googl = JSON.parse(read("./fixtures/research-note-article/googl-pqc-reply.json"));
const copy = (ja, en = ja) => ({ ja, en });
const article = {
  announced: copy(googl.announced.ja, googl.announced.en),
  numbers: googl.numbers.map(n => ({ label: n.label, value: n.value })),
  why: copy(googl.points.map(p => p.ja).join("\n\n"), googl.points.map(p => p.en).join("\n\n")),
};
const fomc = { ticker: "MACRO-FED", kind: "product", category: "monetary", title: copy("FRB、政策金利を0.25%ポイント引き上げ", "Fed raises its rate target by a quarter point"),
  summary: null, url: "https://www.federalreserve.gov/newsevents/pressreleases/monetary20261209a.htm", sourceTitle: "Federal Reserve issues FOMC statement",
  publisher: "Federal Reserve", publishedOn: "2026-12-09", dateBasis: "publication" };
const cpi = { ...fomc, ticker: "MACRO-BLS", category: "economic-data", url: "https://www.bls.gov/news.release/archives/cpi_12102026.htm",
  sourceTitle: "U.S. November CPI: headline +0.4% MoM / +3.9% YoY; core +0.3% MoM / +2.7% YoY", publisher: "U.S. Bureau of Labor Statistics", publishedOn: "2026-12-10" };
const tic = { ...fomc, ticker: "MACRO-UST", category: "fiscal", url: "https://home.treasury.gov/news/press-releases/sb0712/",
  sourceTitle: "Treasury International Capital Data for October", publisher: "U.S. Department of the Treasury", publishedOn: "2026-12-15" };

test("FRB, Treasury and BLS articles are offered under the agency's name and category", () => {
  const feed = [{ id: "ir-release-901", article, event: fomc }, { id: "macro-bls-77", article, event: cpi }, { id: "ir-release-902", article, event: tic }];
  const events = withNoteArticles(researchNoteEvents(feed), parseResearchNotes(feed));
  assert.deepEqual(events.map(e => [e.id, e.ticker, e.company, noteCategory(e)]), [
    ["ir-release-901", "MACRO-FED", "Federal Reserve", "monetary"],
    ["macro-bls-77", "MACRO-BLS", "U.S. Bureau of Labor Statistics", "economic-data"],
    ["ir-release-902", "MACRO-UST", "U.S. Department of the Treasury", "fiscal"],
  ]);
  assert.deepEqual(selectResearchNotes(events).map(e => e.id), ["ir-release-901", "macro-bls-77", "ir-release-902"]);
  assert.ok(events.every(e => e.sources[0].location === "Official release" && e.metrics.length === 0));
  assert.deepEqual(["MACRO-FED", "MACRO-UST", "MACRO-BLS", "NVDA"].map(t => noteSourceLabel(t, "ja")), ["FRB", "米財務省", "米労働省", "NVDA"]);
  assert.deepEqual(["monetary", "fiscal", "economic-data"].map(c => noteCategoryLabel[c].ja), ["金融政策", "財政・国債", "経済指標"]);
});

test("a market-wide category never goes to a company, nor a company category to a market-wide source", () => {
  const feed = [
    { id: "ir-release-903", article, event: { ...fomc, category: "regulation" } },
    { id: "ir-release-904", article, event: { ...tic, ticker: "ORCL", url: "https://www.oracle.com/news/x/", publisher: "Oracle IR" } },
    { id: "macro-bls-78", article, event: { ...cpi, ticker: "MACRO-FED" } },
    { id: "ir-release-905", article, event: { ...fomc, ticker: "MACRO-ABC" } },
  ];
  const events = researchNoteEvents(feed);
  assert.deepEqual(events.map(e => [e.id, noteCategory(e)]), [["ir-release-903", null], ["ir-release-904", null]]);
  assert.equal(isMarketWideSource("MACRO-ABC"), false);
});

test("the article names the agency without a stock page link; the list and chips show its label", () => {
  const dashboard = read("../app/research/research-dashboard.tsx");
  assert.match(dashboard, /isMarketWideSource\(active\.ticker\)\n\s+\? <span className=\{styles\.detailTicker\}>\{marketWideSources\[active\.ticker\]\.name\[lang\]\}<\/span>/);
  assert.equal(dashboard.match(/<b>\{noteSourceLabel\(event\.ticker, lang\)\}<\/b>/g)?.length, 2);
  assert.match(dashboard, /: noteSourceLabel\(item, lang\)\}<\/button>/);
  // Never priced as a stock in the comparison's background job.
  assert.match(read("../lib/research/comparison-warm.ts"), /filter\(ticker => !ticker\.startsWith\("MACRO-"\)\)/);
});
