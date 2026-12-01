import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { parseCompanyWire } from "../lib/research/company-wire.ts";
import { homeStockStories, stockNewsWire } from "../lib/research/home-stock-news.ts";
import { homePulseItems } from "../lib/research/news-pulse-items.ts";

// Owner, Nov 15: the home's top band and news list show the Stock News API stories, not the Tech Alerts (ハイテク速報) items.
const read = path => readFileSync(new URL(path, import.meta.url), "utf8");
const now = Date.parse("2026-11-15T03:00:00Z");
const row = (id, titleEn, titleJa, source, minutes, shortJa = null) => ({ id, titleEn, titleJa, shortJa, publisher: "Reuters", origin: "third-party",
  url: `https://news.example/${id}`, publishedAt: new Date(now - minutes * 60_000).toISOString(), ...(source ? { source } : {}) });
const wire = () => parseCompanyWire({ ok: true, items: {
  NVDA: [row("s1", "Nvidia wins a large order from Meta", "エヌビディア、メタから大型受注", "stocknews", 10, "エヌビディア大型受注"),
    row("y1", "Nvidia ships a new rack system", "エヌビディアが新ラックを出荷", "yahoo", 5, "エヌビディア新ラック出荷")],
  MKT: [row("m1", "Oil jumps on Hormuz tension", "ホルムズ緊張で原油が急騰", "stocknews", 20, "原油が急騰")],
  AAPL: [row("s2", "Apple unveils a new chip", null, "stocknews", 2)],
} }).items;
const at = new Date(now - 60_000).toISOString();
const official = { id: "o1", generalSource: 1, tickers: ["MU"], publisher: "Reported company news", url: "https://x.com/wallstengine/status/2106377353018601",
  title: "MU raises HBM outlook", translationJa: "MU、HBM需要で見通しを引き上げ", publishedAt: at, observedAt: at, bodyJa: "MU、HBM需要で見通しを引き上げ\n\n長い記事本文。",
  bodyEn: "MU raises HBM outlook\n\nLong article body.", pulseTitleJa: "MU、HBM需要で見通しを引き上げ", pulseTitleEn: "MU raises HBM outlook" };
const feed = { ok: true, enabled: false, items: [], officialUpdates: [official], marketUpdates: [] };

test("the company headline feed carries where each row came from; a malformed or missing source is left out", () => {
  const items = wire();
  assert.equal(items.NVDA[0].source, "stocknews");
  assert.equal(items.NVDA[1].source, "yahoo");
  const odd = parseCompanyWire({ ok: true, items: { NVDA: [{ ...row("x", "Nvidia news item", "エヌビディアのニュース", null, 1), source: "Stock News <b>" }, row("z", "Nvidia older", null, null, 3)] } }).items;
  assert.deepEqual(odd.NVDA.map(item => "source" in item), [false, false]);
});

test("only Stock News API rows reach the home list, market news included; the Japanese list has Japanese headlines only", () => {
  const items = wire();
  assert.deepEqual(Object.keys(stockNewsWire(items)).sort(), ["AAPL", "MKT", "NVDA"]);
  assert.equal(stockNewsWire(items), stockNewsWire(items), "the same feed gives the same object, so the story grouping is kept");
  assert.deepEqual(homeStockStories(items, "ja").map(story => story.id), ["s1", "m1"], "the untranslated Apple story and the Yahoo row are not listed");
  assert.deepEqual(homeStockStories(items, "en").map(story => story.id), ["s2", "s1", "m1"]);
  assert.deepEqual(homeStockStories({}, "ja"), []);
});

test("the top band shows the Stock News API stories only, never a Tech Alerts item, never English on the Japanese page", () => {
  const ja = homePulseItems(feed, "ja", now, wire(), 5);
  assert.deepEqual(ja.map(item => item.id), ["wire-s1", "wire-m1"]);
  assert.ok(ja.every(item => /[぀-ヿ㐀-鿿]/.test(item.title)));
  assert.equal(ja.find(item => item.id === "wire-m1").ticker, "市場");
  assert.deepEqual(homePulseItems(feed, "en", now, wire(), 5).map(item => item.id), ["wire-s2", "wire-s1", "wire-m1"]);
});

test("the band never shows Tech Alerts items, not even when no Stock News API story is available yet (owner, Nov 15)", () => {
  const older = parseCompanyWire({ ok: true, items: { NVDA: [row("y1", "Nvidia ships a new rack system", "エヌビディアが新ラックを出荷", "yahoo", 5)] } }).items;
  assert.deepEqual(homePulseItems(feed, "ja", now, older, 5).map(item => item.id), [], "no Stock News API rows yet: nothing, never the flash items");
  assert.deepEqual(homePulseItems(feed, "ja", now, {}, 5).map(item => item.id), []);
});

test("the home list asks for the Stock News API stories; the Top Topics page and the official tab keep their own lists", () => {
  const panel = read("../app/research/news/general-news-panel.tsx");
  assert.match(read("../app/research/news/news-feed.tsx"), /<GeneralNewsPanel [^>]*officialOnly=\{view === "official"\} stockNews \/>/);
  assert.match(panel, /const stockOnly = stockNews && !officialOnly && !generalOnly;/);
  assert.match(panel, /const stockStories = stockOnly \? homeStockStories\(wire, lang\) : \[\];/);
  assert.match(panel, /\.\.\.\(stockOnly \? \[\] : official\)\.map\(/);
  assert.match(panel, /const news = officialOnly \|\| stockOnly \? \[\] :/);
  assert.match(panel, /const market = officialOnly \|\| generalOnly \|\| stockOnly \? \[\] :/);
  assert.match(panel, /const originalPreview = officialOnly \|\| generalOnly \|\| stockOnly \? \[\] :/);
  assert.match(panel, /\(stockOnly \? stockStories : wireStories\(wire, lang\)\)/);
  assert.doesNotMatch(read("../app/research/general-news/screen.tsx"), /stockNews/);
});


// Owner's spec, Dec 1: the home top LIVE band shows only the stories fetched from the Stock News API, all of them whatever the topic
// (megatech, the whole market, other tech stocks), newest first, with no delay of its own. Rows from Yahoo Finance or Google News
// (the other sources of the company headline feed) and the monitor's Tech Alerts items never appear.
test("the top band is pinned to the Stock News API rows: every topic, newest first, nothing else", () => {
  const story = (id, titleEn, titleJa, minutes, shortJa, source = "stocknews", publisher = "Reuters") => ({ ...row(id, titleEn, titleJa, source, minutes, shortJa), publisher });
  const items = parseCompanyWire({ ok: true, items: {
    MKT: [story("tv", "Huang to Answer Questions on Ties to Alleged Spy, Trump", "フアン氏、疑惑のスパイとの関係について質問に回答予定", 5, "フアン氏、疑惑のスパイとの関係質問", "stocknews", "Bloomberg Markets and Finance"),
      story("ust", "Treasury yields rise on Fed hike bets", "連銀の利上げ期待で米国債利回り上昇", 30, "米国債利回りが上昇", "stocknews", "WSJ")],
    NVDA: [story("n1", "Nvidia wins a large order from Meta", "エヌビディア、メタから大型受注", 10, "エヌビディア大型受注"),
      story("y1", "Nvidia ships a new rack system", "エヌビディアが新ラックを出荷", 1, "エヌビディア新ラック出荷", "yahoo"),
      story("g1", "Nvidia stock moves in early trade", "エヌビディア株が早朝取引で変動", 2, "エヌビディア株が変動", "gnews")],
    ORCL: [story("o1", "Oracle signs a cloud deal with OpenAI", "オラクル、OpenAIとクラウド契約", 20, "オラクルがクラウド契約")],
  } }).items;
  const band = homePulseItems(feed, "ja", now, items, 400);
  assert.deepEqual(band.map(item => item.id), ["wire-n1", "wire-o1", "wire-ust"], "the Stock News API stories, newest first (the Bloomberg TV clip excluded, Dec 1); no Yahoo or Google News row, no Tech Alerts item");
  assert.ok(band.every((item, index) => index === 0 || Date.parse(band[index - 1].at) >= Date.parse(item.at)));
  // No delay and no count limit of the band's own: a one-minute-old Stock News story is first at once, and more than five are kept.
  const heads = [["AAPL", "Apple opens a factory in Texas", "アップル、テキサスに工場"], ["MSFT", "Microsoft raises its cloud prices", "マイクロソフト、クラウド値上げ"],
    ["AMD", "AMD ships its new accelerator", "AMD、新型アクセラレータ出荷"], ["TSM", "TSMC monthly sales jump", "TSMC月次売上が急増"],
    ["META", "Meta cuts its capex plan", "メタ、設備投資計画を削減"], ["MU", "Micron lifts its HBM forecast", "マイクロン、HBM見通し引き上げ"],
    ["TW", "Tradeweb adds Indian government bonds", "トレードウェブ、インド国債を追加"], ["MKT", "Oil jumps on Hormuz tension", "ホルムズ緊張で原油が急騰"]];
  const many = parseCompanyWire({ ok: true, items: Object.fromEntries(heads.map(([ticker, en, ja], index) => [ticker, [story(`m${index}`, en, ja, index + 1, ja)]])) }).items;
  const all = homePulseItems(feed, "ja", now, many, 400);
  assert.equal(all.length, 8);
  assert.equal(Date.parse(all[0].at), now - 60_000);
  for (const path of ["../lib/research/news-pulse-items.ts", "../lib/research/home-stock-news.ts", "../app/research/research-pulse.tsx"]) {
    assert.doesNotMatch(read(path), /FREE_FLASH_DELAY_MS|FREE_FLASH_LIMIT|freeTechSelection|projectFree/, `${path} applies no FREE delay or limit`);
  }
  assert.match(read("../lib/research/news-pulse-items.ts"), /return newsPulseItems\(undefined, lang, now, homeStockWire\(wire\), limit\)/);
  assert.match(read("../app/research/research-pulse.tsx"), /homePulseItems\(feed, lang, now, wire, PULSE_POOL/);
});

// Owner, Dec 1 (option 2, 「ホーム上部のニュースいらん記事ばっかり」): the band and the home list leave out 注目トピック's exclusions (TV shows
// and the like) and press-release wire items, except releases about the tracked companies; everything else stays, newest first.
test("the home band and list leave out TV clips and other companies' press releases; tracked companies' releases stay (Dec 1 feed)", async () => {
  const { homeStockNoise, homeStockWire, HOME_RELEASE_TICKERS } = await import("../lib/research/home-stock-news.ts");
  const { bandItems } = await import("../lib/research/news-band.ts");
  const story = (id, titleEn, titleJa, minutes, shortJa, publisher) => ({ ...row(id, titleEn, titleJa, "stocknews", minutes, shortJa), publisher });
  const items = parseCompanyWire({ ok: true, items: {
    TW: [story("tw", "Tradeweb Expands Local Currency Cash Coverage with Indian Government Bonds", "トレードウェブ、インド政府債券で地元通貨キャッシュ取扱範囲を拡大", 2, "トレードウェブがインド債券取扱拡大", "Business Wire")],
    IQMX: [story("iqm", "IQM to Deploy Türkiye's Largest Quantum Computer as the Country Builds Its Quantum Capabilities", "IQMがトルコ最大の量子コンピュータを展開、同国の量子技術構築を支援", 2, "IQMトルコ最大量子PC展開", "Business Wire")],
    MKT: [story("dangote", "Dangote Refinery's Record IPO Offers Blueprint for African Listings", "ダンゴテ精製所の過去最高IPOがアフリカ上場の指針に", 1, "ダンゴテ精製所の記録的IPO", "Bloomberg Markets and Finance"),
      story("huang", "Huang to Answer Questions on Ties to Alleged Spy, Trump", "フアン氏、疑惑のスパイおよびトランプとの関係について質問に回答予定", 3, "フアン氏、疑惑のスパイとの関係質問", "Bloomberg Markets and Finance"),
      story("ust", "Treasury Yields Rise as Wall Street Optimism, Fed Hike Bets Grow", "ウォール街の楽観と連銀の利上げ期待で米国債利回り上昇", 8, "米国債利回りが連銀利上げ期待で上昇", "WSJ")],
    NVDA: [story("nvda", "NVIDIA Announces New Blackwell Systems for Sovereign AI", "エヌビディア、ソブリンAI向け新Blackwellシステムを発表", 4, "エヌビディアが新Blackwell発表", "Business Wire")],
    CRWD: [story("crwd", "CrowdStrike Brings High-Performance AI Inference to Falcon", "クラウドストライク、FalconにAI推論", 5, "クラウドストライクFalconにAI推論導入", "Business Wire")],
    ANT: [story("ant", "OpenAI and Anthropic Pay a High Price for Curbing AI", "OpenAIとAnthropic、AI抑制に高い代償", 6, "OpenAIとAnthropicがAI抑制に代償", "Reuters")],
  } }).items;
  assert.equal(homeStockNoise("Tradeweb Expands Local Currency Cash Coverage with Indian Government Bonds", "Business Wire", ["TW"]), "press-release");
  assert.equal(homeStockNoise("IQM to Deploy Türkiye's Largest Quantum Computer", "Business Wire", ["IQMX"]), "press-release");
  assert.equal(homeStockNoise("Dangote Refinery's Record IPO Offers Blueprint for African Listings", "Bloomberg Markets and Finance", ["MKT"]), "talk");
  assert.equal(homeStockNoise("Huang to Answer Questions on Ties to Alleged Spy, Trump", "Bloomberg Markets and Finance", ["MKT"]), "talk");
  assert.equal(homeStockNoise("NVIDIA Announces New Blackwell Systems for Sovereign AI", "Business Wire", ["NVDA"]), null, "a tracked company's release stays");
  for (const publisher of ["PR Newswire", "PRNewsWire", "GlobeNewswire", "GlobeNewsWire", "Accesswire", "ACCESS Newswire"]) {
    assert.equal(homeStockNoise("Acme Corp Announces Partnership", publisher, ["ACME"]), publisher.match(/access/i) ? "small-wire" : "press-release", publisher);
  }
  // The 22 watched, the 28 tracked and the megatech names keep their releases.
  for (const ticker of ["NVDA", "MSFT", "AAPL", "GOOGL", "GOOG", "AMZN", "META", "TSLA", "AVGO", "CRWD", "ORCL", "MU", "TSM"]) assert.ok(HOME_RELEASE_TICKERS.has(ticker), ticker);
  assert.equal(HOME_RELEASE_TICKERS.has("TW") || HOME_RELEASE_TICKERS.has("IQMX"), false);
  // A release filed under a tracked company and a small one stays.
  assert.equal(homeStockNoise("Cerebras and NVIDIA Collaborate", "GlobeNewsWire", ["CBRS", "NVDA"]), null);
  const expected = ["wire-nvda", "wire-crwd", "wire-ant", "wire-ust"];
  assert.deepEqual(homePulseItems(feed, "ja", now, items, 400).map(item => item.id), expected, "band: newest first, the four excluded");
  assert.deepEqual(bandItems(homePulseItems(feed, "ja", now, items, 400), true, 5).map(item => item.band),
    ["エヌビディアが新Blackwell発表", "クラウドストライクFalconにAI推論導入", "OpenAIとAnthropicがAI抑制に代償", "米国債利回りが連銀利上げ期待で上昇"]);
  assert.deepEqual(homeStockStories(items, "ja").map(story => `wire-${story.id}`), expected, "the home list leaves out the same items");
  assert.equal(homeStockWire(items), homeStockWire(items), "the same feed gives the same object");
  // 注目トピック itself is not changed by this: TW and IQMX are still its cards.
  const { topicCards } = await import("../lib/research/topics.ts");
  const topics = topicCards(feed, items, "ja").map(card => card.id);
  assert.ok(topics.includes("wire-tw") && topics.includes("wire-iqm"));
});

// Owner, Dec 1 (「シスコ、スーパーマイクロ、データドッグなどは普通に残すでしょ」): a large U.S.-listed company's release stays (the S&P 500 and
// the Nasdaq-100 / S&P 500 technology members the site already lists); small caps' releases stay out. Headlines from the Dec 1 feed.
test("press releases from large U.S.-listed companies stay on the home; small caps' stay out (Dec 1 feed)", async () => {
  const { homeStockNoise, HOME_RELEASE_TICKERS } = await import("../lib/research/home-stock-news.ts");
  const kept = [
    ["Cisco Launches Security Operations Solution with AWS for the Agentic Era", "PRNewsWire", ["CSCO"]],
    ["Supermicro's DCBBS Architecture Unifies Data Center Infrastructure and Operations", "PRNewsWire", ["SMCI"]],
    ["Datadog Makes Operations Fully Autonomous with New Bits AI Capabilities", "GlobeNewsWire", ["DDOG"]],
    ["S&P DOW JONES INDICES AND MSCI ANNOUNCE REVISIONS TO THE GLOBAL INDUSTRY CLASSIFICATION STANDARD", "PRNewsWire", ["MSCI"]],
    ["S&P DOW JONES INDICES AND MSCI ANNOUNCE REVISIONS TO THE GLOBAL INDUSTRY CLASSIFICATION STANDARD", "PRNewsWire", ["SPGI"]],
    ["Block, Inc. Announces $2.0 Billion Offering of Senior Notes", "Business Wire", ["XYZ"]],
    ["NVIDIA Announces New Blackwell Systems for Sovereign AI", "Business Wire", ["NVDA"]],
  ];
  for (const [title, publisher, tickers] of kept) assert.equal(homeStockNoise(title, publisher, tickers), null, `${tickers}: ${title}`);
  const dropped = [
    ["Tradeweb Expands Local Currency Cash Coverage with Indian Government Bonds", "Business Wire", ["TW"]],
    ["IQM to Deploy Türkiye's Largest Quantum Computer as the Country Builds Its Quantum Capabilities", "Business Wire", ["IQMX"]],
    ["Victory Square Technologies Reports $90.2 Million in Revenue Through Nine Months", "PRNewsWire", ["VSQTF"]],
    ["Bright Mountain Technologies Launches Brightstream", "GlobeNewsWire", ["BMTM"]],
  ];
  for (const [title, publisher, tickers] of dropped) assert.equal(homeStockNoise(title, publisher, tickers), "press-release", `${tickers}: ${title}`);
  // The universe is the stored index list (nothing fetched): S&P 500 names outside tech too, not every listed company.
  for (const ticker of ["CSCO", "SMCI", "DDOG", "MSCI", "SPGI", "XYZ", "JPM", "NVDA", "CRWD"]) assert.ok(HOME_RELEASE_TICKERS.has(ticker), ticker);
  for (const ticker of ["TW", "IQMX", "VSQTF", "BMTM", "CBRS"]) assert.ok(!HOME_RELEASE_TICKERS.has(ticker), ticker);
  // The home loads a compact list (owner: load speed), never the 72 KB universe file; the list matches its sources.
  const source = read("../lib/research/home-stock-news.ts");
  assert.doesNotMatch(source, /^import .* from "\.\/(?:value-check-universe|providers)\.json"/m);
  const { homeReleaseTickers } = await import("../scripts/research/build-home-release-tickers.mjs");
  assert.deepEqual(JSON.parse(read("../lib/research/home-release-tickers.json")), homeReleaseTickers(), "run node scripts/research/build-home-release-tickers.mjs");
  assert.ok(read("../lib/research/home-release-tickers.json").length < 5_000);
});
