import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { offSubject, tickerNamed } from "../lib/research/company-subjects.ts";
import { FUND_HOLDINGS, isNotNews, topicGroups, wireStories } from "../lib/research/wire-stories.ts";
import { PERSON_SPELLINGS, tidyJapanese } from "../lib/research/ja-text.ts";

const read = path => readFileSync(new URL(`../${path}`, import.meta.url), "utf8");
// PRO audit follow-up, Nov 29 2026. Headlines from the production company feed of Nov 28-29.

test("the home band, the home news list and the 速報 dot re-read a FREE answer once full access is confirmed", () => {
  const startup = read("lib/research/news-startup.ts");
  assert.match(startup, /function withAccess\(data,r\)\{var a=r\.headers&&r\.headers\.get\?r\.headers\.get\('X-Tech-Alerts-Access'\):null;/);
  const hook = read("app/research/use-full-alerts.ts");
  assert.match(hook, /return \{ full: plan === "pro" \|\| ownerAccount \|\| ownerRole, settled \};/);
  assert.match(hook, /if \(!needsFullReread\(full, settled, served\.access, rereads\.current\)\) return;/);
  const pulse = read("app/research/research-pulse.tsx");
  assert.match(pulse, /const noteWireAccess = useFullReread\(\(\) => setWireKick\(value => value \+ 1\)\);/);
  assert.match(pulse, /apply\(parseCompanyWire\(started\.data\)\.items, started\.access \?\? null\)/);
  assert.match(pulse, /apply\(parseCompanyWire\(await response\.json\(\)\)\.items, servedAccess\(response\.headers\)\)/);
  assert.match(pulse, /if \(!kicked && performance\.now\(\) - round\.startedAt < WIRE_REPEAT_MS\) return;/);
  const list = read("app/research/news/general-news-panel.tsx");
  assert.match(list, /const noteAccess = useFullReread\(\(\) => wakeNews\.current\?\.\(\)\);/);
  assert.match(list, /return \{ payload: availableNewsPayload\(await response\.json\(\)\), access: servedAccess\(response\.headers\) \};/);
  const unread = read("app/research/use-alerts-unread.ts");
  assert.match(unread, /\}, \[onAlertsPage, fullView, recheck\]\);/);
  assert.match(unread, /if \(servedAccess\(reply\.headers\) === "free"\) free = true;/);
  // The first script of the home page does not pull the 速報 selection rules in for this.
  for (const source of [pulse, hook, unread]) assert.doesNotMatch(source, /tech-news-access/);
});

test("a search-feed headline stays under a company only when it names the company", () => {
  // Production, Nov 28-29: articles about other companies, and market pieces, under a watched ticker.
  assert.equal(offSubject("MRVL", "ON Semiconductor (ON) Receives a Rating Update from a Top Analyst", "gnews"), true);
  assert.equal(offSubject("BE", "Plug Power Jumps 12% as UBS Slashes Target to $1.15 and Hydrogen Projects Advance on Two Tracks", "gnews"), true);
  assert.equal(offSubject("BE", "Plug Power's Next Test Lies in Portugal, Not in the Rally", "gnews"), true);
  assert.equal(offSubject("AVGO", "The Dow Jones Just Had Its Best Week Since October 2022", "yahoo"), true);
  assert.equal(offSubject("ASML", "European stocks close up 1.1% as chipmakers and miners extend rebound", "gnews"), true);
  assert.equal(offSubject("GEV", "GE Power India Limited Appoints Ranjita Singh as HR Leader for Steam Power Division", "gnews"), true);
  assert.equal(offSubject("SKHY", "Trump Pushes Ahead With Section 301 Tariffs, Reviving Inflation Fears", "gnews"), true);
  assert.equal(offSubject("PLTR", "US Coast Guard Plans AI-Fused ‘Coastal Sentinel’ Network", "gnews"), true);
  // Kept: the company named, by name, alias or ticker.
  assert.equal(offSubject("MRVL", "Marvell Stock Faces Crucial Earnings Test After 28% November Slide", "gnews"), false);
  assert.equal(offSubject("BE", "Aschenbrenner’s Fund Bought Bloom at $65; It Peaked at $345", "gnews"), false);
  assert.equal(offSubject("NVDA", "Restricted NVIDIA Blackwell GB300 NVL72 rack listed as collateral", "gnews"), false);
  assert.equal(offSubject("CRDO", "Analyst lifts target on (CRDO) after record quarter", "gnews"), false);
  assert.equal(tickerNamed("MRVL", "$MRVL rallies"), true);
  assert.equal(tickerNamed("BE", "NYSE:BE"), true);
  assert.equal(tickerNamed("BE", "Will BE able"), false);
  // Not judged: the Stock News API's own tagging, and tickers outside the roster.
  assert.equal(offSubject("AVGO", "The Dow Jones Just Had Its Best Week Since October 2022", "stocknews"), false);
  assert.equal(offSubject("KXHCF", "Kioxia and NVIDIA Collaborate", "gnews"), false);
  // The collector applies the same rule before translation.
  const python = read("scripts/research/company_wire.py");
  assert.match(python, /return bool\(own\) and not own\.search\(title or ''\) and not ticker_named\(ticker, title\)/);
});

test("fund position-change templates are not company news; insider sales and fund trends are", () => {
  for (const title of [
    "1,066,668 Nebius Group N.V. $NBIS Shares Bought by Atreides Management LP",
    "Advanced Micro Devices, Inc. $AMD Stock: WCG Wealth Advisors LLC Boosts Holdings",
    "Advanced Micro Devices, Inc. $AMD Position Lifted by B & T Capital Management DBA Alpha Capital Management",
    "30,123 Broadcom Inc. $AVGO Shares Purchased by Lighthouse Investment Partners LLC",
    "Worldquant Millennium Advisors LLC Acquires 369,827 Shares of Broadcom Inc. $AVGO",
    "Broadcom Inc. $AVGO Stock Holdings Reduced by Inspire Advisors LLC",
    "Unisphere Establishment Sells 13,600 Shares of Broadcom Inc. $AVGO",
    "Vertiv Holdings Co. $VRT Shares Newly Acquired by Worldquant Millennium Advisors LLC",
    "99,471 Alphabet Inc. $GOOG Shares Sold by Greenwich Wealth Management LLC",
    "Arista Networks (NYSE:ANET) Share Price Crosses Above 200-Day Moving Average Following Insider Selling",
  ]) { assert.ok(FUND_HOLDINGS.test(title), title); assert.ok(isNotNews(title), title); }
  for (const title of ["Palantir CEO Alexander Karp Sold $75.12 Million in Shares", "Hedge Funds Boost Micron Stakes Amid Chip Selloff",
    "Billionaire-Led Hedge Funds Kept Gobbling Up Micron Stock in Q3", "SanDisk Shares Jump 16% as Kioxia-Nvidia Flash Test Opens New AI Memory Market",
    "Arm Holdings stock: Haas extends CEO agreement through 2033"]) assert.ok(!FUND_HOLDINGS.test(title), title);
  const python = read("scripts/research/company_wire.py");
  const block = python.match(/FUND_HOLDINGS_EN = \(\n([\s\S]*?)\n\)/)[1];
  assert.equal([...block.matchAll(/r'((?:[^'\\]|\\.)*)'/g)].map(match => match[1]).join(""), FUND_HOLDINGS.source);
  assert.match(python, /\n    \(FUND_HOLDINGS_EN, re\.I\),\n/);
});

const item = (ticker, id, titleEn, at, titleJa = `見出し${id}`) => [ticker, { id, titleEn, titleJa, shortJa: null, publisher: "Pub", origin: "third-party", url: `https://example.com/${id}`, publishedAt: at }];
const wireOf = entries => { const wire = {}; for (const [ticker, row] of entries) (wire[ticker] ??= []).push(row); return wire; };

test("one story reworded by several outlets is one row, its newest report (TSMC A14 ×4, ASML MATCH Act ×4, Trump at TSMC ×3)", () => {
  const wire = wireOf([
    item("TSM", "a1", "TSMC's roadmap has most chipmakers staying on 2nm longer, then jumping straight to A14", "2026-11-28T16:37:00Z"),
    item("TSM", "a2", "TSMC Roadmap Shows Chipmakers Sticking With 2nm Into 2028, Then Leaping to A14", "2026-11-28T17:05:00Z"),
    item("TSM", "a3", "TSMC Maps N2U and A14 Path for Chipmakers", "2026-11-28T17:07:00Z"),
    item("TSM", "a4", "TSMC Sees Most Chipmakers Bypassing A16 on the Way to A14", "2026-11-29T01:45:00Z"),
    item("TSM", "t1", "Trump to Break Ground on TSMC Phoenix Expansion", "2026-11-28T16:54:00Z"),
    item("TSM", "t2", "Trump to Break Ground on Latest Expansion of TSMC’s $265B Arizona Chipmaking Hub", "2026-11-28T23:53:00Z"),
    item("TSM", "t3", "Trump to break ground on TSMC’s Arizona expansion, expected to generate 21,000 jobs", "2026-11-29T00:56:00Z"),
    item("ASML", "m1", "ASML Rises 2.2% as Buyback Hits EUR 557 Million and The Hague Plots Its MATCH Act Escape Route", "2026-11-28T06:53:00Z"),
    item("ASML", "m2", "Dutch Premier to Raise MATCH Act With Trump as ASML Buyback Tops EUR 557 Million", "2026-11-28T12:12:00Z"),
    item("ASML", "m3", "ASML Buyback Presses On as The Hague Readies Pushback Against MATCH Act", "2026-11-28T14:22:00Z"),
    item("ASML", "m4", "ASML Stock Recovers as Dutch Ministers Seek to Block MATCH Act", "2026-11-28T19:43:00Z"),
    // Different stories of the same company stay (the two TWSE weekly reports share only "twse").
    item("TSM", "w1", "TWSE Short Interest Weekly (Nov 27th): TSMC, Yageo, Asia Vital Components, LARGAN Precision", "2026-11-29T02:25:00Z"),
    item("TSM", "w2", "TWSE Foreign Holding Weekly (Nov 27th): TSMC, MediaTek, Elite Material, Evergreen Marine", "2026-11-29T02:30:00Z"),
    // Bloom and Quanta: the same deal, reworded.
    item("BE", "b1", "Bloom Energy's $367 Million Quanta Deal Puts a Number on the Hype", "2026-11-28T18:03:00Z"),
    item("BE", "b2", "Bloom Energy's Quanta Contract Is a Signed Deal in a Sea of Maybe", "2026-11-29T01:42:00Z"),
    // The same rare words a day and more apart are two stories.
    item("TSM", "a5", "TSMC Maps N2U and A14 Path for Chipmakers again", "2026-11-30T03:00:00Z"),
  ]);
  for (const lang of ["en", "ja"]) {
    const ids = wireStories(wire, lang).map(story => story.id).sort();
    assert.deepEqual(ids, ["a4", "a5", "b2", "m4", "t3", "w1", "w2"], lang);
  }
  const story = wireStories(wire, "en").find(s => s.id === "a4");
  assert.equal(story.at, "2026-11-29T01:45:00.000Z", "the newest report's time");
});

test("topic grouping never joins two companies' stories or two broker actions", () => {
  const entry = (tickers, first, words) => ({ tickers, first: Date.parse(first), best: tickers.join(), topic: new Set(words) });
  const grouped = topicGroups([entry(["MU"], "2026-11-28T10:00:00Z", ["kioxia", "demo"]), entry(["SNDK"], "2026-11-28T11:00:00Z", ["kioxia", "demo"])]);
  assert.equal(grouped.length, 2);
  const wire = wireOf([
    item("MRVL", "s1", "Stifel maintains Marvell Technology at Buy, lowers price target to $280 from $370", "2026-11-20T13:31:00Z"),
    item("MRVL", "o1", "Oppenheimer Maintains Marvell Technology With Buy Rating, Maintains Target Price $425", "2026-11-20T05:59:00Z"),
  ]);
  assert.equal(wireStories(wire, "en").length, 2);
});

test("one Japanese spelling per person: ジェンセン・フアン", () => {
  assert.equal(tidyJapanese("エヌビディア、ジェンセン・ファンCEO復帰"), "エヌビディア、ジェンセン・フアンCEO復帰");
  assert.equal(tidyJapanese("ジェンスン・フアン氏"), "ジェンセン・フアン氏");
  for (const spelling of Object.values(PERSON_SPELLINGS)) assert.ok(!(spelling in PERSON_SPELLINGS), spelling);
  // The same variants as the translators' list.
  const python = read("scripts/research/japanese_names.py");
  for (const [variant, spelling] of Object.entries(PERSON_SPELLINGS)) {
    assert.ok(python.includes(`'${variant}'`), variant);
    assert.ok(python.includes(`'${spelling}'`), spelling);
  }
});

test("economic-indicator notices: a new device starts with all ten; stored settings are kept", () => {
  const python = read("scripts/research/web_push.py");
  assert.match(python, /ECON_DEFAULT_ON = list\(ECON_KINDS\)/);
  assert.match(python, /INSERT INTO push_devices \(id,subscription,tickers,language,since,active,quiet_zone,econ_kinds\)/);
  assert.match(python, /resolute_until,econ_kinds\)\n          VALUES\(\?,\?,\?,\?,\?,1,\?,\?,\?,\?,\?,\?\) ON CONFLICT\(id\) DO UPDATE SET tickers=excluded\.tickers,/);
  // Re-registering never rewrites the stored list.
  for (const update of python.match(/ON CONFLICT\(id\) DO UPDATE SET[^'"]*/g)) assert.doesNotMatch(update, /econ_kinds/);
});
