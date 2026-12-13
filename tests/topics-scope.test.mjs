import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { parseCompanyWire, parseTopicWire, WIRE_ROWS_MAX } from "../lib/research/company-wire.ts";
import { markAlertsDuplicates, TOPIC_EXCLUDED, TOPICS_WITH_WATCHED, topicCards } from "../lib/research/topics.ts";
import { topicNoise } from "../lib/research/topic-noise.ts";
import { providers } from "../lib/research/intake.ts";

// Owner, Dec 6 (注目トピックの範囲): ハイテク速報 covers the 22 watched stocks; 注目トピック covers market news and every other large-cap
// tech stock, and must feel like news that is always moving.
const now = Date.parse("2026-12-07T03:00:00Z");
const iso = minutes => new Date(now - minutes * 60_000).toISOString();
let serial = 0;
const row = (titleEn, titleJa, minutes, extra = {}) => ({ id: `r${++serial}`, titleEn, titleJa, shortJa: null, publisher: "Reuters", origin: "third-party",
  url: `https://news.example/${serial}`, publishedAt: iso(minutes), source: "stocknews", ...extra });

test("the 22 watched companies' stories are topic cards too (owner, Dec 13); the market and every other company stay", () => {
  assert.equal(providers.length, 22);
  for (const { ticker } of providers) assert.ok(TOPIC_EXCLUDED.has(ticker), ticker);
  assert.ok(TOPIC_EXCLUDED.has("GOOG"), "GOOG is the watched GOOGL");
  for (const ticker of ["MKT", "AAPL", "AMZN", "META", "TSLA", "ORCL", "INTC", "QCOM", "CRM", "ANT"]) assert.ok(!TOPIC_EXCLUDED.has(ticker), ticker);
  assert.equal(TOPICS_WITH_WATCHED, true, "the one-line switch: false leaves every watched company's story out of all three places");
  const wire = parseCompanyWire({ ok: true, items: {
    NVDA: [row("Nvidia wins a large order", "エヌビディア、大型受注", 1), row("Nvidia and Tesla sign a chip deal", "エヌビディアとテスラが半導体契約", 2, { url: "https://news.example/shared" })],
    TSLA: [row("Nvidia and Tesla sign a chip deal", "エヌビディアとテスラが半導体契約", 2, { url: "https://news.example/shared" }), row("Tesla recalls cars", "テスラ、リコール", 3)],
    GOOG: [row("Alphabet unveils a new TPU", "アルファベット、新TPUを発表", 4)],
    MU: [row("Micron lifts its forecast", "マイクロン、見通し引き上げ", 5)],
    AAPL: [row("Apple opens a factory in Texas", "アップル、テキサスに工場", 6)],
    MKT: [row("Treasury yields rise on Fed bets", "米国債利回りが上昇", 7)],
  } }).items;
  for (const lang of ["ja", "en"]) {
    const cards = topicCards(null, wire, lang);
    assert.deepEqual(cards.map(card => card.tickers), ["NVDA", "NVDA · TSLA", "TSLA", "GOOG", "MU", "AAPL", lang === "ja" ? "市場" : "Market"], lang);
  }
});

// Owner, Dec 13: a watched company's Stock News API story is left out when ハイテク速報 already shows the same story from another source
// (the full list, the same for every viewer), but never one that the home band or list showed before (owner: nothing may disappear).
test("a watched company's story already in ハイテク速報 is dropped; one that is not is kept; one the home showed stays", () => {
  const wire = parseCompanyWire({ ok: true, items: {
    // ハイテク速報's own Yahoo row and the Stock News API report of the same event (same eventKey), only on 注目トピック before (topicOnly).
    GOOGL: [row("Alphabet unveils a new TPU chip for AI", "アルファベット、AI向け新TPUを発表", 30, { source: "yahoo", url: "https://news.example/y-tpu", eventKey: "aaaaaaaa11" })],
    GOOG: [row("Alphabet unveils new TPU chip", "アルファベット、新TPU発表", 20, { eventKey: "aaaaaaaa11", topicOnly: true }),
      row("Google signs a quantum computing contract", "グーグル、量子計算の契約を獲得", 25, { topicOnly: true })],
    // The same story as ハイテク速報's Google News row, but on the home before (not topicOnly): it stays.
    NVDA: [row("Nvidia wins a large order from Meta", "エヌビディア、メタから大型受注", 10),
      row("Nvidia wins large Meta order", "エヌビディアがメタから大口受注", 12, { source: "gnews", url: "https://news.example/g-meta" })],
    MKT: [row("Treasury yields rise on Fed bets", "米国債利回りが上昇", 7)],
  } }, { topics: true }).items;
  const marked = markAlertsDuplicates(wire, null);
  assert.equal(marked.GOOG[0].inAlerts, true, "the same event as ハイテク速報's Yahoo row");
  assert.equal(marked.GOOG[1].inAlerts, undefined, "not in ハイテク速報");
  assert.equal(marked.NVDA[0].inAlerts, true);
  assert.ok(!marked.GOOGL[0].inAlerts && !marked.NVDA[1].inAlerts, "only Stock News API rows are marked");
  // The mark survives the browser's parse.
  const parsed = parseTopicWire(JSON.parse(JSON.stringify({ ok: true, items: marked })));
  for (const lang of ["ja", "en"]) {
    const titles = topicCards(null, parsed, lang).map(card => card.url);
    assert.ok(!titles.includes(wire.GOOG[0].url), `${lang}: dropped, ハイテク速報 shows it`);
    assert.ok(titles.includes(wire.GOOG[1].url), `${lang}: kept, not in ハイテク速報`);
    assert.ok(titles.includes(wire.NVDA[0].url), `${lang}: kept, the home showed it`);
    assert.ok(!titles.includes("https://news.example/y-tpu") && !titles.includes("https://news.example/g-meta"), "ハイテク速報's own rows never become cards");
  }
  // A reviewed article or an official update about a watched company counts as ハイテク速報 too, by its link or its headline.
  const feed = { ok: true, enabled: false, items: [], officialUpdates: [{ id: "o1", title: "Google signs a quantum computing contract", url: "https://blog.google/q", publisher: "Google",
    tickers: ["GOOGL"], observedAt: iso(26), publishedAt: iso(26) }] };
  assert.equal(markAlertsDuplicates(wire, feed).GOOG[1].inAlerts, true);
  // The same answer for FREE and PRO: the route marks from the full list before the FREE projection.
  const route = readFileSync(new URL("../app/api/research/company-wire/route.ts", import.meta.url), "utf8");
  assert.match(route, /const items = markedOf\(parsed\.items, read\?\.feed \?\? null\);/);
  assert.ok(route.indexOf("markedOf(parsed.items") < route.indexOf("projectFreeWire("));
});

test("a busy company is never dropped whole: its newest rows are kept up to WIRE_ROWS_MAX", () => {
  assert.equal(WIRE_ROWS_MAX, 60);
  const many = count => Array.from({ length: count }, (_, i) => row(`Market story ${i}`, `市場の記事${i}`, i + 1));
  const busy = parseCompanyWire({ ok: true, items: { MKT: many(25), AAPL: many(3) } }).items;
  assert.equal(busy.MKT.length, 25, "more than 20 rows: kept (before Dec 6 the whole company was dropped)");
  const busier = parseCompanyWire({ ok: true, items: { MKT: many(75) } }).items;
  assert.equal(busier.MKT.length, WIRE_ROWS_MAX);
  assert.equal(busier.MKT[0].titleEn, "Market story 0", "the newest rows are the ones kept");
  assert.equal(busier.MKT.at(-1).titleEn, `Market story ${WIRE_ROWS_MAX - 1}`);
  // A malformed row among them is still dropped one by one.
  const odd = parseCompanyWire({ ok: true, items: { MKT: [...many(21), { id: "bad" }] } }).items;
  assert.equal(odd.MKT.length, 21);
});

test("a story with a newer report carries the newest report's time and rises to the top", () => {
  const key = "68c787a9345f436cd5d3ebb4c7dd2ff8";
  const wire = parseCompanyWire({ ok: true, items: {
    ORCL: [row("Oracle signs a $30 billion cloud deal with OpenAI", "オラクル、OpenAIと300億ドルのクラウド契約", 180, { eventKey: key }),
      row("OpenAI commits $30B to Oracle data centers in new pact", "OpenAI、オラクルのデータセンターに300億ドル", 5, { eventKey: key, publisher: "CNBC" })],
    INTC: [row("Intel names a new foundry chief", "インテル、新ファウンドリー責任者を任命", 60)],
    MKT: [row("Treasury yields rise on Fed bets", "米国債利回りが上昇", 30)],
  } }).items;
  const cards = topicCards(null, wire, "ja");
  assert.equal(cards.length, 3, "the two reports of the deal are one card");
  assert.equal(cards[0].tickers, "ORCL");
  assert.equal(cards[0].at, iso(5), "the card's time is the newest report's");
  assert.equal(cards[0].publisher, "Reuters", "the most reputable report is still the one shown");
  assert.deepEqual(cards.map(card => card.at), [iso(5), iso(30), iso(60)], "newest first");
  // A single report keeps its own time.
  const alone = topicCards(null, parseCompanyWire({ ok: true, items: { ORCL: [wire.ORCL[0]] } }).items, "ja");
  assert.equal(alone[0].at, iso(180));
});

test("no keyword filter drops market, emergency, gold or well-known US company news (owner, Dec 6)", () => {
  for (const [title, tickers] of [
    ["Gold hits a record as the dollar slides", ["MKT"]], ["Oil jumps after an attack on tankers in the Strait of Hormuz", ["MKT"]],
    ["Fed holds rates steady and signals two cuts next year", ["MKT"]], ["Walmart beats earnings estimates and raises its outlook", ["WMT"]],
    ["JPMorgan profit rises on trading boom", ["JPM"]], ["Disney names a new chief executive", ["DIS"]],
    ["Carnival raises its outlook as cruise bookings hit a record", ["CCL"]], ["Cruise lines see record bookings", ["MKT"]],
    ["Netflix wins NFL streaming rights", ["NFLX", "MKT"]], ["Bitcoin plunges 14% in a market-wide crypto sell-off", ["MKT"]],
  ]) assert.equal(topicNoise(title, "Reuters", tickers), null, title);
  const wire = parseCompanyWire({ ok: true, items: {
    MKT: [row("Gold hits a record as the dollar slides", "金が最高値、ドル安", 2)], WMT: [row("Walmart beats earnings estimates", "ウォルマート、予想上回る決算", 3)],
    DIS: [row("Disney names a new chief executive", "ディズニー、新CEOを指名", 4)], CCL: [row("Carnival raises its outlook", "カーニバル、見通し引き上げ", 5)],
  } }).items;
  assert.equal(topicCards(null, wire, "ja").length, 4);
});

test("the home band and list leave out the rows only 注目トピック shows (topicOnly); 注目トピック keeps them", async () => {
  const { parseTopicWire, withoutTopicOnly } = await import("../lib/research/company-wire.ts");
  const { homeStockStories } = await import("../lib/research/home-stock-news.ts");
  const answer = { ok: true, items: {
    MKT: [row("Treasury yields rise on Fed bets", "米国債利回りが上昇", 10), { ...row("Gold hits a record on Friday", "金が金曜に最高値", 60 * 50), topicOnly: true }],
    AAPL: [{ ...row("Apple opens a factory in Texas", "アップル、テキサスに工場", 60 * 30), topicOnly: true }],
  } };
  const topics = parseTopicWire(answer);
  assert.deepEqual(topicCards(null, topics, "ja").map(card => card.title), ["米国債利回りが上昇", "アップル、テキサスに工場", "金が金曜に最高値"]);
  assert.deepEqual(homeStockStories(topics, "ja").map(story => story.title), ["米国債利回りが上昇"], "the home is as before");
  assert.deepEqual(Object.keys(withoutTopicOnly(topics)), ["MKT"]);
  // Every other page parses the feed as before: no topicOnly row.
  const plain = parseCompanyWire(answer).items;
  assert.deepEqual(Object.keys(plain), ["MKT"]);
  assert.equal(plain.MKT.length, 1);
});
