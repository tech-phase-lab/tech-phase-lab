import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { weekStart, weekLabel, recapWindow, buildNotebook, isInstitutionalTrade, weekRangeLabel, notebookSpan } from "../lib/research/stock-notebook.ts";

const at = text => Date.parse(text);

test("the week starts Monday 00:00 Japan time, including on a Sunday and just after midnight", () => {
  // Sunday 2026-10-25 22:00 JST → Monday 2026-10-19 00:00 JST (= 2026-10-18T15:00Z)
  assert.equal(new Date(weekStart(at("2026-10-25T13:00:00Z"))).toISOString(), "2026-10-18T15:00:00.000Z");
  // Monday 00:30 JST starts a new week
  assert.equal(new Date(weekStart(at("2026-10-25T15:30:00Z"))).toISOString(), "2026-10-25T15:00:00.000Z");
  // Wednesday
  assert.equal(new Date(weekStart(at("2026-10-21T03:00:00Z"))).toISOString(), "2026-10-18T15:00:00.000Z");
  assert.equal(weekLabel(at("2026-10-25T13:00:00Z"), "ja"), "10/19〜10/25");
  assert.equal(weekLabel(at("2026-10-21T12:00:00Z"), "ja"), "10/19〜10/21"); // Wednesday: this week so far
});

test("Monday and Tuesday show the week that just ended, in full", () => {
  const monday = at("2026-10-25T15:30:00Z"); // Mon 2026-10-26 00:30 JST
  const window = recapWindow(monday);
  assert.equal(window.previous, true);
  assert.equal(new Date(window.from).toISOString(), "2026-10-18T15:00:00.000Z");
  assert.equal(new Date(window.to).toISOString(), "2026-10-25T14:59:59.999Z");
  assert.equal(weekLabel(monday, "ja"), "10/19〜10/25");
  assert.equal(recapWindow(at("2026-10-27T12:00:00Z")).previous, true); // Tuesday
  assert.equal(recapWindow(at("2026-10-28T03:00:00Z")).previous, false); // Wednesday
  assert.equal(recapWindow(at("2026-10-25T13:00:00Z")).previous, false); // Sunday: this week, whole
});

const NOW = at("2026-10-25T13:00:00Z"); // Sunday evening JST
const row = (id, kind, tickers, when, title = `title ${id}`) => ({ id, kind, tickers, title, at: when, timeKind: "published" });
const target = (ticker, when, previous = 100, latest = 120) => ({ id: 1, source: "s", url: "https://x", publishedAt: when, observedAt: when, ticker, firm: "Firm", previous, latest });

test("only the reader's stocks and only this week's moves are counted", () => {
  const notebook = buildNotebook({
    tickers: ["MU", "NVDA"], now: NOW, lang: "ja",
    rows: [
      row("e1", "earnings", ["MU"], "2026-10-22T20:00:00Z", "MU決算"),
      row("e2", "earnings", ["AAPL"], "2026-10-22T20:00:00Z"), // not on the list
      row("e3", "earnings", ["NVDA"], "2026-10-10T20:00:00Z"), // last week
      row("n1", "news", ["MU", "AMD"], "2026-10-23T01:00:00Z"),
      row("n2", "news", ["NVDA"], "2026-10-23T05:00:00Z"),
      row("n3", "news", ["NVDA"], "2026-10-12T01:00:00Z"), // last week
    ],
    targets: [target("MU", "2026-10-21T01:00:00Z"), target("MU", "2026-10-05T01:00:00Z"), target("TSLA", "2026-10-21T01:00:00Z")],
    events: [],
  });
  assert.deepEqual(notebook.earnings.map(item => item.ticker), ["MU"]);
  assert.equal(notebook.targets.length, 1);
  assert.deepEqual(notebook.news.map(item => item.ticker), ["NVDA", "MU"]); // newest first
});

test("a result missing from the feed still counts once its calendar time has passed, never twice", () => {
  const events = [
    { id: "a", kind: "earnings", ticker: "NVDA", title: { ja: "NVDA決算", en: "NVDA earnings" }, startsAt: "2026-10-22T20:00:00Z" },
    { id: "b", kind: "earnings", ticker: "MU", title: { ja: "MU決算", en: "MU earnings" }, startsAt: "2026-10-22T20:00:00Z" },
    { id: "c", kind: "earnings", ticker: "MU", title: { ja: "MU 来週", en: "MU next" }, startsAt: "2026-10-28T20:00:00Z" }, // still ahead
    { id: "d", kind: "economic", title: { ja: "CPI", en: "CPI" }, startsAt: "2026-10-22T12:00:00Z" },
  ];
  const notebook = buildNotebook({ tickers: ["MU", "NVDA"], now: NOW, lang: "ja", rows: [row("e1", "earnings", ["MU"], "2026-10-22T21:00:00Z", "MU決算（速報）")], targets: [], events });
  assert.deepEqual(notebook.earnings.map(item => item.ticker).sort(), ["MU", "NVDA"]);
  assert.equal(notebook.earnings.find(item => item.ticker === "MU").title, "MU決算（速報）"); // the feed row wins
});

test("every reader sees the lists (owner, Dec 2: the notebook is all FREE; source check)", () => {
  const source = readFileSync(new URL("../app/research/notebook/stock-notebook.tsx", import.meta.url), "utf8");
  assert.doesNotMatch(source, /const full =/);
  assert.match(source, /<div className=\{styles\.details\}>/);
  const screen = readFileSync(new URL("../app/research/notebook/screen.tsx", import.meta.url), "utf8");
  assert.match(screen, /<StockNotebook key=\{.*\} tickers=\{tickers\} lang=\{lang\} weeksBack=\{weeksBack\} \/>/);
  const watchlist = readFileSync(new URL("../app/research/watchlist/watchlist.tsx", import.meta.url), "utf8");
  assert.doesNotMatch(watchlist, /StockNotebook/); // the watchlist stays a plain watchlist
});

test("the week shown runs Monday to Friday and cannot be a week ahead", () => {
  const wednesday = at("2026-10-28T03:00:00Z");
  assert.equal(weekRangeLabel(wednesday, 0), "10/26 – 10/30");
  assert.equal(weekRangeLabel(wednesday, 1), "10/19 – 10/23");
  const screen = readFileSync(new URL("../app/research/notebook/screen.tsx", import.meta.url), "utf8");
  assert.match(screen, /disabled=\{weeksBack === 0\}/);
});

test("news about an investment firm buying or selling shares is told apart by its wording", () => {
  assert.equal(isInstitutionalTrade("Smith Capital Management LLC Acquires 1,200 Shares of Arista Networks"), true);
  assert.equal(isInstitutionalTrade("ブラックロックが、エヌビディア株を買い増し"), true);
  assert.equal(isInstitutionalTrade("アリスタが、自社製品のPHPに関するセキュリティ勧告を発表"), false);
  assert.equal(isInstitutionalTrade("Meta builds an AI cluster with Arista and Broadcom technology"), false);
  const notebook = buildNotebook({ tickers: ["ANET"], now: NOW, lang: "ja", rows: [row("n1", "news", ["ANET"], "2026-10-23T01:00:00Z", "ブラックロックが、アリスタ株を買い増し"), row("n2", "news", ["ANET"], "2026-10-23T02:00:00Z", "アリスタが決算を発表")], targets: [], events: [] });
  assert.deepEqual(notebook.news.map(item => item.institutional).sort(), [false, true]);
});

test("earnings rows carry their figures, and a price problem never sits in the news part (source check)", () => {
  const notebook = buildNotebook({ tickers: ["APH"], now: NOW, lang: "ja", rows: [{ ...row("e1", "earnings", ["APH"], "2026-10-22T20:00:00Z", "APH決算"), facts: ["売上 $10.2B", "調整後EPS $0.80"] }], targets: [], events: [] });
  assert.deepEqual(notebook.earnings[0].facts, ["売上 $10.2B", "調整後EPS $0.80"]);
  const timeline = readFileSync(new URL("../app/research/notebook/stock-notebook.tsx", import.meta.url), "utf8");
  assert.doesNotMatch(timeline, /株価を取得できませんでした/);
  const tiles = readFileSync(new URL("../app/research/notebook/week-moves.tsx", import.meta.url), "utf8");
  assert.match(tiles, /株価を取得できませんでした/); assert.match(tiles, /再読み込み/);
  const screen = readFileSync(new URL("../app/research/notebook/screen.tsx", import.meta.url), "utf8");
  assert.match(screen, /同期確認\|テスト/); // test-looking lists are not shown
});

// Nov 29: the label said 「11/23 – 11/27」 (Monday to Friday) while Saturday and Sunday stories were listed under it.
test("entries come from the Monday-Friday the label shows: no weekend stories, and a past week runs to its own Friday", () => {
  const sunday = at("2026-11-29T03:00:00Z"); // Sun 2026-11-29 12:00 JST
  const span = notebookSpan(sunday);
  assert.equal(new Date(span.from).toISOString(), "2026-11-22T15:00:00.000Z"); // Mon 11/23 00:00 JST
  assert.equal(new Date(span.to).toISOString(), "2026-11-27T14:59:59.999Z"); // Fri 11/27 24:00 JST
  const rows = [
    row("fri", "news", ["NVDA"], "2026-11-27T14:30:00Z"), // Fri 23:30 JST
    row("sat", "news", ["NVDA"], "2026-11-28T01:00:00Z"), // Sat 10:00 JST
    row("sun", "news", ["NVDA"], "2026-11-29T02:00:00Z"), // Sun 11:00 JST
    row("mon", "news", ["NVDA"], "2026-11-23T00:30:00Z"),
  ];
  const notebook = buildNotebook({ tickers: ["NVDA"], now: sunday, lang: "ja", rows, targets: [target("NVDA", "2026-11-28T03:00:00Z")], events: [] });
  assert.deepEqual(notebook.news.map(item => item.at), ["2026-11-27T14:30:00Z", "2026-11-23T00:30:00Z"]);
  assert.equal(notebook.targets.length, 0, "a Saturday target change is not in the Monday-Friday week either");
  // One week back from a Wednesday: the whole earlier week to its Friday, not cut at last Wednesday's hour.
  const wednesday = at("2026-12-02T03:00:00Z"); // Wed 12/2 12:00 JST
  const back = buildNotebook({ tickers: ["NVDA"], now: wednesday - 7 * 86_400_000, clock: wednesday, lang: "ja", rows, targets: [], events: [] });
  assert.deepEqual(back.news.map(item => item.at), ["2026-11-27T14:30:00Z", "2026-11-23T00:30:00Z"]);
  // This week so far stops at the present: a calendar result still ahead is not counted.
  const ahead = [{ id: "x", kind: "earnings", ticker: "NVDA", title: { ja: "NVDA決算", en: "NVDA" }, startsAt: "2026-12-03T21:00:00Z" }];
  assert.equal(buildNotebook({ tickers: ["NVDA"], now: wednesday, lang: "ja", rows: [], targets: [], events: ahead }).earnings.length, 0);
  const source = readFileSync(new URL("../app/research/notebook/stock-notebook.tsx", import.meta.url), "utf8");
  assert.match(source, /now: now - weeksBack \* 7 \* 86_400_000, clock: now,/);
});

test("owner, Dec 15: a headline cut with 「…」 carries its story text (blog and X posts are judged in flashRows, #1482)", () => {
  const news = (id, source, title, extra = {}) => ({ ...row(id, "news", ["NBIS"], "2026-10-22T20:00:00Z", title), source, ...extra });
  const notebook = buildNotebook({
    tickers: ["NBIS", "NVDA"], now: NOW, lang: "ja",
    rows: [
      news("official:4", "Nebius IR", "ネビウス、マイクロソフトと契約"),
      news("wire:5", "Reuters", "ネビウス株が上昇"),
      { ...news("wire:6", "Reuters", "エヌビディア、新しいGPUを…", { body: "エヌビディアは新しいGPUを発表した。出荷は来年。", summary: "要約" }), tickers: ["NVDA"] },
    ],
    targets: [], events: [],
  });
  assert.deepEqual(notebook.news.map(item => item.title).sort(), ["エヌビディア、新しいGPUを…", "ネビウス、マイクロソフトと契約", "ネビウス株が上昇"].sort());
  const cut = notebook.news.find(item => item.title.endsWith("…"));
  assert.equal(cut.body, "エヌビディアは新しいGPUを発表した。出荷は来年。");
  assert.equal(notebook.news.find(item => item.title === "ネビウス株が上昇").body, undefined, "an uncut line is unchanged");
  const source = readFileSync(new URL("../app/research/notebook/stock-notebook.tsx", import.meta.url), "utf8");
  assert.match(source, /entry\.kind === "news" && entry\.detail \? <NewsStory lang=\{lang\} label="" title=\{entry\.title\} body=\{entry\.detail\} publication="" capDetail \/> : <p>\{entry\.title\}<\/p>/);
});

// Owner, Dec 18: 「決算いれなくていいよ 無駄に長くなるし邪魔」 — an earnings result (MU Q1 FY2027 with about twenty figure chips) made the
// notebook's list long. Results are not listed in 銘柄手帳 in either language, and its 決算 chip is gone; ハイテク速報 keeps them.
test("銘柄手帳 lists no earnings results and has no 決算 chip (source check)", () => {
  const source = readFileSync(new URL("../app/research/notebook/stock-notebook.tsx", import.meta.url), "utf8");
  assert.doesNotMatch(source, /notebook\.earnings/);
  assert.doesNotMatch(source, /kind: "earnings"/);
  assert.doesNotMatch(source, /key: "earnings"/);
  assert.match(source, /count: counts\.targets \+ counts\.news \}/);
});

test("owner, Dec 18 (決算の言葉も直す): no 決算 / earnings in 銘柄手帳's copy, its empty sample or its styles", () => {
  const files = ["stock-notebook.tsx", "empty-notebook.tsx", "stock-notebook.module.css", "screen.module.css"]
    .map(name => [name, readFileSync(new URL(`../app/research/notebook/${name}`, import.meta.url), "utf8").replace(/\/\/[^\n]*|\/\*[\s\S]*?\*\//g, "")]);
  for (const [name, text] of files) assert.doesNotMatch(text, /決算|earnings/i, name);
  const empty = files.find(([name]) => name === "empty-notebook.tsx")[1];
  assert.match(empty, /目標株価とニュースが<br \/>ここに書き込まれます/);
  assert.match(empty, /to see their price targets<br \/>and news here\./);
});
