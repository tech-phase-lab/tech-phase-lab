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
  const feed = read("../app/research/news/news-feed.tsx");
  assert.match(feed, /<GeneralNewsPanel [^>]*officialOnly=\{view === "official"\} stockNews \/>/);
  // owner, Dec 10: the home list is titled 注目トピック (Top Topics); the 「すべて / 公式発表」 tab stays (correcting #1322)
  assert.match(feed, /\{ja \? "注目トピック" : "Top Topics"\}/);
  assert.match(feed, /\(ja \? "公式発表" : "Official releases"\)/);
  assert.doesNotMatch(feed, /ニュース・企業の動き/);
  assert.match(panel, /const stockOnly = stockNews && !officialOnly && !generalOnly;/);
  // Owner, Dec 13: the home list is 注目トピック's list (topicCards), in its order.
  assert.match(panel, /const stockStories = stockOnly \? topicCards\(data, wire, lang\) : \[\];/);
  assert.match(panel, /\.\.\.\(stockOnly \? stockStories\.map\(card => \(\{ kind: "topic" as const, card, at: card\.at \}\)\) : \[\]\),/);
  assert.match(panel, /\.\.\.\(stockOnly \? \[\] : official\)\.map\(/);
  assert.match(panel, /const news = officialOnly \|\| stockOnly \? \[\] :/);
  assert.match(panel, /const market = officialOnly \|\| generalOnly \|\| stockOnly \? \[\] :/);
  assert.match(panel, /const originalPreview = officialOnly \|\| generalOnly \|\| stockOnly \? \[\] :/);
  assert.match(panel, /officialOnly \|\| generalOnly \|\| stockOnly \? \[\] : wireStories\(withoutTopicOnly\(wire\), lang\)/);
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
  assert.match(read("../lib/research/news-pulse-items.ts"), /return topicCards\(feed \?\? null, wire, lang\)\.map\(/);
  assert.match(read("../app/research/research-pulse.tsx"), /homePulseItems\(feed, lang, now, wire, PULSE_POOL/);
});

// Owner, Dec 1 (option 2) and Dec 2 (「プレスリリースもほぼ取得しなくていい」): 注目トピック, the home band and the home list leave out TV
// shows and every press-release wire item except the megatech names' and the 22 watched stocks' own releases. News outlets' stories
// about big companies (Reuters on Cisco) stay. Headlines from the Dec 1 and Dec 2 feeds.
test("TV clips and press releases stay off 注目トピック, the home band and the home list; megatech and watched releases stay", async () => {
  const { homeStockNoise, homeStockWire, HOME_RELEASE_TICKERS } = await import("../lib/research/home-stock-news.ts");
  const { topicNoise } = await import("../lib/research/topic-noise.ts");
  const { bandItems } = await import("../lib/research/news-band.ts");
  const { topicCards } = await import("../lib/research/topics.ts");
  const story = (id, titleEn, titleJa, minutes, shortJa, publisher) => ({ ...row(id, titleEn, titleJa, "stocknews", minutes, shortJa), publisher });
  const items = parseCompanyWire({ ok: true, items: {
    TW: [story("tw", "Tradeweb Expands Local Currency Cash Coverage with Indian Government Bonds", "トレードウェブ、インド政府債券で地元通貨キャッシュ取扱範囲を拡大", 2, "トレードウェブがインド債券取扱拡大", "Business Wire")],
    IQMX: [story("iqm", "IQM to Deploy Türkiye's Largest Quantum Computer as the Country Builds Its Quantum Capabilities", "IQMがトルコ最大の量子コンピュータを展開、同国の量子技術構築を支援", 2, "IQMトルコ最大量子PC展開", "Business Wire")],
    JKHY: [story("jkhy", "equipifi® Joins Jack Henry®'s Strategic Partner Program", "equipifi®、ジャック・ヘンリー®の戦略的パートナープログラムに参加", 3, "equipifiがジャック・ヘンリー提携", "PRNewswire")],
    MKT: [story("dangote", "Dangote Refinery's Record IPO Offers Blueprint for African Listings", "ダンゴテ精製所の過去最高IPOがアフリカ上場の指針に", 1, "ダンゴテ精製所の記録的IPO", "Bloomberg Markets and Finance"),
      story("huang", "Huang to Answer Questions on Ties to Alleged Spy, Trump", "フアン氏、疑惑のスパイおよびトランプとの関係について質問に回答予定", 3, "フアン氏、疑惑のスパイとの関係質問", "Bloomberg Markets and Finance"),
      story("ust", "Treasury Yields Rise as Wall Street Optimism, Fed Hike Bets Grow", "ウォール街の楽観と連銀の利上げ期待で米国債利回り上昇", 8, "米国債利回りが連銀利上げ期待で上昇", "WSJ")],
    NVDA: [story("nvda", "NVIDIA Announces New Blackwell Systems for Sovereign AI", "エヌビディア、ソブリンAI向け新Blackwellシステムを発表", 4, "エヌビディアが新Blackwell発表", "Business Wire")],
    CSCO: [story("csco", "Cisco raises annual revenue forecast on AI networking demand", "シスコ、AIネットワーク需要で年間売上見通しを引き上げ", 5, "シスコが売上見通し引き上げ", "Reuters"),
      story("cscopr", "Cisco Launches Security Operations Solution with AWS for the Agentic Era", "シスコ、AWSと新セキュリティ運用ソリューション", 5.5, "シスコがAWSと新製品", "PRNewswire")],
    CRWD: [story("crwd", "CrowdStrike Brings High-Performance AI Inference to Falcon", "クラウドストライク、FalconにAI推論", 6.5, "クラウドストライクFalconにAI推論導入", "Business Wire")],
    ANT: [story("ant", "OpenAI and Anthropic Pay a High Price for Curbing AI", "OpenAIとAnthropic、AI抑制に高い代償", 6, "OpenAIとAnthropicがAI抑制に代償", "Reuters")],
  } }).items;
  // The rule is 注目トピック's own (topicNoise); the home uses the same.
  for (const noise of [topicNoise, homeStockNoise]) {
    assert.equal(noise("equipifi® Joins Jack Henry®'s Strategic Partner Program", "PRNewswire", ["JKHY"]), "press-release");
    assert.equal(noise("Tradeweb Expands Local Currency Cash Coverage with Indian Government Bonds", "Business Wire", ["TW"]), "press-release");
    assert.equal(noise("IQM to Deploy Türkiye's Largest Quantum Computer", "Business Wire", ["IQMX"]), "press-release");
    assert.equal(noise("Cisco Launches Security Operations Solution with AWS for the Agentic Era", "PRNewsWire", ["CSCO"]), "press-release", "a large company's own release is out too");
    assert.equal(noise("CrowdStrike Brings High-Performance AI Inference to Falcon", "Business Wire", ["CRWD"]), "press-release");
    assert.equal(noise("Dangote Refinery's Record IPO Offers Blueprint for African Listings", "Bloomberg Markets and Finance", ["MKT"]), "talk");
    assert.equal(noise("Huang to Answer Questions on Ties to Alleged Spy, Trump", "Bloomberg Markets and Finance", ["MKT"]), "talk");
    assert.equal(noise("NVIDIA Announces New Blackwell Systems for Sovereign AI", "Business Wire", ["NVDA"]), null, "a megatech release stays");
    assert.equal(noise("Micron Lifts Its HBM Forecast", "PR Newswire", ["MU"]), null, "a watched stock's release stays");
    assert.equal(noise("Cisco raises annual revenue forecast on AI networking demand", "Reuters", ["CSCO"]), null, "a news outlet's story stays");
    assert.equal(noise("Cerebras and NVIDIA Collaborate", "GlobeNewsWire", ["CBRS", "NVDA"]), null, "filed under NVDA too: stays");
  }
  for (const publisher of ["Business Wire", "PR Newswire", "PRNewsWire", "GlobeNewswire", "GlobeNewsWire", "Accesswire", "ACCESS Newswire"]) {
    assert.ok(["press-release", "small-wire"].includes(topicNoise("Acme Corp Announces Partnership", publisher, ["ACME"])), publisher);
  }
  // Megatech and the 22 watched only: no large-cap list.
  for (const ticker of ["NVDA", "MSFT", "AAPL", "GOOGL", "GOOG", "AMZN", "META", "TSLA", "AVGO", "MU", "TSM", "PLTR", "ALAB"]) assert.ok(HOME_RELEASE_TICKERS.has(ticker), ticker);
  for (const ticker of ["CSCO", "CRWD", "ORCL", "SMCI", "JKHY", "TW", "IQMX"]) assert.ok(!HOME_RELEASE_TICKERS.has(ticker), ticker);
  assert.equal(HOME_RELEASE_TICKERS.size, 27, "the 22 watched plus AAPL, AMZN, META, TSLA and GOOG (MSFT, NVDA, GOOGL and AVGO are among the 22)");
  const expected = ["wire-nvda", "wire-csco", "wire-ant", "wire-ust"];
  assert.deepEqual(homePulseItems(feed, "ja", now, items, 400).map(item => item.id), expected, "band: newest first, the rest excluded");
  assert.deepEqual(bandItems(homePulseItems(feed, "ja", now, items, 400), true, 5).map(item => item.band),
    ["エヌビディアが新Blackwell発表", "シスコが売上見通し引き上げ", "OpenAIとAnthropicがAI抑制に代償", "米国債利回りが連銀利上げ期待で上昇"]);
  assert.deepEqual(homeStockStories(items, "ja").map(story => `wire-${story.id}`), expected, "the home list leaves out the same items");
  assert.equal(homeStockWire(items), homeStockWire(items), "the same feed gives the same object");
  // Owner, Dec 13: 注目トピック is the same list (NVDA's release is not in ハイテク速報 from another source, so it stays).
  assert.deepEqual(topicCards(feed, items, "ja").map(card => card.id), expected, "注目トピック: the same items in the same order");
  // The large-cap list of Dec 1 is gone; the home loads no ticker universe.
  assert.doesNotMatch(read("../lib/research/home-stock-news.ts") + read("../lib/research/topic-noise.ts"), /^import .* from "\.\/(?:value-check-universe|home-release-tickers)\.json"/m);
});

// Owner, Dec 12 (screenshots of the FREE home: the LIVE band and the news list under 市場): an uncovered company filed as market news
// (WSJ on Vail Resorts, 「ベイルは冬の成否をかけ突進中」), a column (Barron's 「レビュー＆プレビュー：ベビーバウンス」) and a headline without
// a subject (WSJ's round-up "Stocks Stabilize After Big Drop" = 「大幅下落後に株価が安定」) stay off the home. The rows of the 12/12
// production feed (company-wire, read-only).
test("Dec 12: uncovered companies, columns and subject-less headlines filed under 市場 stay off the home band and list (and 注目トピック, Dec 13)", async () => {
  const { homeMarketNoise, homeStockNoise, homeStockStories } = await import("../lib/research/home-stock-news.ts");
  const { topicCards } = await import("../lib/research/topics.ts");
  const { topicNoise } = await import("../lib/research/topic-noise.ts");
  const mkt = (id, titleEn, titleJa, summaryEn, publisher, minutes) => ({ ...row(id, titleEn, titleJa, "stocknews", minutes, null), publisher, summaryEn });
  const DROP = [
    ["vail", "Vail Is Hurtling Toward a Make-or-Break Winter", "ベイルは冬の成否をかけ突進中", "Activist investors and flagging numbers of skiers are forcing the resort company to rethink revenue streams and day passes", "WSJ", "off-coverage"],
    ["apollo", "Apollo, CVC eye bids for Melrose unit, FT reports", "アポロとCVC、メルローズの部門買収に関心とFT報道", "Apollo, CVC eye bids for Melrose unit, FT reports", "Reuters", "off-coverage"],
    ["baby", "Review & Preview: Baby Bounce", "レビュー＆プレビュー：ベビーバウンス", "Tech stocks rebounded on Friday, but the major indexes are still off to their worst December start since 2018.", "Barrons", "column"],
    ["stabilize", "Stocks Stabilize After Big Drop", "大幅下落後に株価が安定", "Plus, Treasury yields fall further and airline stocks take off", "WSJ", "column"],
    ["week", "The Week Ahead: Fed, CPI and Oracle earnings", "来週の注目：FRB、CPI、オラクル決算", "What to watch next week.", "Barrons", "column"],
  ];
  const KEEP = [
    ["ust", "The 10-year Treasury yield is falling fast in December as investors flip between relief and fear", "10年物米国債利回り、12月に急落 投資家は安堵と恐怖を揺れ動く", "The 10-year Treasury yield now sits below the September level.", "Market Watch"],
    ["mixed", "U.S. Stocks Mixed as Major Indexes Slide for the Week", "週を通じて主要指数が下落し米国株はまちまちの動き", "U.S. stocks finished mixed Friday, failing to reverse deep losses for the week, as a plunge in oil prices offset fears.", "WSJ"],
    ["nyfed", "NY Fed to restart reserve management purchases", "ニューヨーク連銀が準備資産購入を再開へ", "The Federal Reserve said on Friday that it will again start to buy Treasury bills.", "Reuters"],
    ["g20", "Trump and Xi Meet at the G20 With Their Trade Truce—and AI Tensions—on the Line", "トランプと習近平、G20で貿易休戦とAI緊張をかけて会談", "The Nvidia scandal and a bipartisan push for tighter technology restrictions threaten to complicate relations.", "Barrons"],
    ["vix", "On an otherwise quiet Friday for stocks, someone is buying 'Armageddon' calls on VIX", "株式は静かな金曜日、誰かがVIXの「アルマゲドン」コール買い", "A options trader placed a low probability bet that the VIX will make a record high in February.", "CNBC"],
    ["cyber", "Cyberattack onslaught has companies shuffling staff and racing to hire", "サイバー攻撃増加で企業、人員配置見直しと採用加速", "Cybersecurity teams are working overtime to keep up with nonstop demand as AI threats proliferate.", "CNBC"],
    ["oil", "Oil jumps on Hormuz tension", "ホルムズ緊張で原油が急騰", "Crude rose.", "Reuters"],
  ];
  for (const [, en, ja, summary, , why] of DROP) assert.equal(homeMarketNoise(en, ["MKT"], ja, summary), why, en);
  for (const [, en, ja, summary] of KEEP) assert.equal(homeMarketNoise(en, ["MKT"], ja, summary), null, en);
  // A headline without a subject, read in Japanese, and in English when there is no Japanese headline yet.
  assert.equal(homeMarketNoise("Stocks Stabilize After Big Drop", ["MKT"], "大幅下落後に株価が安定", "Stocks steadied."), "no-subject");
  assert.equal(homeMarketNoise("Stocks Stabilize After Big Drop", ["MKT"], null, "Stocks steadied."), "no-subject");
  assert.equal(homeMarketNoise("Tech stocks stabilize after big drop", ["MKT"], "ハイテク株、大幅下落後に安定", "x"), null);
  // Owner, Dec 14: a Fed official is the subject (WSJ on Kevin Warsh), in Japanese and in English.
  const warsh = "Markets Are Freaking Out\u2014and That\u2019s Fine With Kevin Warsh";
  assert.equal(homeMarketNoise(warsh, ["MKT"], "市場は大混乱、だがケビン・ウォーシュ氏は気にしない", "There are good reasons for the Fed to stay calm when tech stocks plunge."), null);
  assert.equal(homeMarketNoise(warsh, ["MKT"], null, "There are good reasons for the Fed to stay calm when tech stocks plunge."), null);
  // Only market rows: a covered company's own news (filed under its ticker) is never judged by these rules.
  assert.equal(homeMarketNoise("Vail Is Hurtling Toward a Make-or-Break Winter", ["MTN"], "ベイルは冬の成否をかけ突進中", "the resort company"), null);
  assert.equal(homeMarketNoise("Micron agrees to buy a unit of a rival", ["MU", "MKT"], "マイクロン、同業の部門を買収", "x"), null);
  // topicNoise itself is unchanged; homeStockNoise adds these rules, and topicCards (all three places) applies homeStockNoise.
  assert.equal(topicNoise("Review & Preview: Baby Bounce", "Barrons", ["MKT"]), null);
  assert.equal(homeStockNoise("Review & Preview: Baby Bounce", "Barrons", ["MKT"], { titleJa: "レビュー＆プレビュー：ベビーバウンス" }), "column");
  // The home list and the LIVE band: the dropped rows are gone, the kept market rows and the company rows stay.
  const items = parseCompanyWire({ ok: true, items: {
    MKT: [...DROP.map(([id, en, ja, summary, publisher], i) => mkt(id, en, ja, summary, publisher, 10 + i)), ...KEEP.map(([id, en, ja, summary, publisher], i) => mkt(id, en, ja, summary, publisher, 30 + i))],
    NVDA: [row("nv", "Nvidia wins a large order from Meta", "エヌビディア、メタから大型受注", "stocknews", 5, "エヌビディア大型受注")],
  } }).items;
  const shown = homeStockStories(items, "ja").map(story => story.title);
  for (const [, , ja] of DROP) assert.ok(!shown.includes(ja), ja);
  for (const [, , ja] of KEEP) assert.ok(shown.includes(ja), ja);
  assert.ok(shown.includes("エヌビディア、メタから大型受注"));
  // Owner, Dec 13: the LIVE band, the home list and 注目トピック are one list, and these rows stay off all three.
  const band = homePulseItems(feed, "ja", now, items, 20).map(item => item.title);
  assert.deepEqual(band, topicCards(feed, items, "ja").map(card => card.title).slice(0, 20));
  for (const [, , ja, , , why] of DROP) assert.equal(band.includes(ja), why === "no-subject", ja);
  assert.ok(band.includes("エヌビディア、メタから大型受注") && band.includes("ニューヨーク連銀が準備資産購入を再開へ"));
});
