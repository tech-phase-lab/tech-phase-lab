import test from "node:test";
import assert from "node:assert/strict";
import { parseCompanyWire, WIRE_ROWS_MAX } from "../lib/research/company-wire.ts";
import { TOPIC_EXCLUDED, topicCards } from "../lib/research/topics.ts";
import { topicNoise } from "../lib/research/topic-noise.ts";
import { providers } from "../lib/research/intake.ts";

// Owner, Dec 6 (注目トピックの範囲): ハイテク速報 covers the 22 watched stocks; 注目トピック covers market news and every other large-cap
// tech stock, and must feel like news that is always moving.
const now = Date.parse("2026-12-07T03:00:00Z");
const iso = minutes => new Date(now - minutes * 60_000).toISOString();
let serial = 0;
const row = (titleEn, titleJa, minutes, extra = {}) => ({ id: `r${++serial}`, titleEn, titleJa, shortJa: null, publisher: "Reuters", origin: "third-party",
  url: `https://news.example/${serial}`, publishedAt: iso(minutes), source: "stocknews", ...extra });

test("the 22 watched companies' stories are not topic cards (they are ハイテク速報's); the market and every other company stay", () => {
  assert.equal(providers.length, 22);
  for (const { ticker } of providers) assert.ok(TOPIC_EXCLUDED.has(ticker), ticker);
  assert.ok(TOPIC_EXCLUDED.has("GOOG"), "GOOG is the watched GOOGL");
  for (const ticker of ["MKT", "AAPL", "AMZN", "META", "TSLA", "ORCL", "INTC", "QCOM", "CRM", "ANT"]) assert.ok(!TOPIC_EXCLUDED.has(ticker), ticker);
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
    assert.deepEqual(cards.map(card => card.tickers), ["TSLA", "AAPL", lang === "ja" ? "市場" : "Market"], lang);
    assert.ok(!cards.some(card => card.url === "https://news.example/shared"), "a story also filed under a watched company is left out");
  }
  // A reviewed article naming a watched company is left out too.
  const feed = { ok: true, enabled: true, items: [{ id: "d1", title: "Micron moves HBM4 forward", url: "https://news.example/d1", publisher: "Bloomberg", tickers: ["MU"],
    publishedAt: iso(1), summaryJa: "マイクロンがHBM4を前倒し。", summaryEn: "Micron brings HBM4 forward.", shortTitleJa: "マイクロン、HBM4前倒し", shortTitleEn: "Micron brings HBM4 forward" }] };
  assert.equal(topicCards(feed, {}, "ja").length, 0);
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

test("a market-stream lifestyle story is not a topic; a company's own story with the same words is", () => {
  assert.equal(topicNoise("The Boss Behind the Ikon Ski Pass Bets There Is Still Room to Grow", "WSJ", ["MKT"]), "off-topic");
  assert.equal(topicNoise("Cruise lines see record bookings", "Reuters", ["MKT"]), "off-topic");
  assert.equal(topicNoise("Treasury yields jump after jobs report", "WSJ", ["MKT"]), null);
  assert.equal(topicNoise("Hormuz disruption has cost Qatar billions, energy minister says", "CNBC", ["MKT"]), null);
  assert.equal(topicNoise("Airbnb expands into ski resorts with a new booking feature", "Reuters", ["ABNB"]), null);
  assert.equal(topicNoise("Netflix wins NFL streaming rights", "Reuters", ["NFLX", "MKT"]), null);
});
