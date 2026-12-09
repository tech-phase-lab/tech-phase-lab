// Owner, Dec 9: ハイテク速報's 「決算」 showed only the last seven days (the live feed's window). The page now asks the news route for the
// stored earnings results of about three months (?history=earnings), one row per company and quarter, newest first; the static October MU
// flash is no longer added (the stored MU result of Sep 30 covers it). FREE still sees the newest five, 30 minutes behind.
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import test from "node:test";
import { flashRows } from "../lib/research/flash-rows.ts";
import { freeFlashRows } from "../lib/research/free-flash.ts";
import { availableNewsPayload } from "../lib/research/general-news.ts";
import { buildPublicNews } from "../lib/research/public-news-response.ts";
import { withResultHistory } from "../lib/research/earnings-results-history.ts";
import { historyBeyond } from "../lib/research/flash-earnings-history.ts";
import { muFlash } from "../lib/research/mu-latest.ts";

const read = path => readFileSync(new URL(`../${path}`, import.meta.url), "utf8");
const meta = at => ({ publishedAt: at, observedAt: at, publicAt: at, processingMs: 1, sourceToDetectionMs: null, detectionToPublicMs: null });
const brief = (id, ticker, period, at, extra = {}) => ({ id, researchId: `ir-flash-${id}`, kind: "earnings", ticker, period, publisher: `${ticker} IR (SEC 8-K)`,
  url: `https://www.sec.gov/Archives/edgar/data/1/${id}/${ticker.toLowerCase()}.htm`, ...meta(at),
  titleJa: `${ticker} ${period}決算：売上高$10B`, titleEn: `${ticker} ${period} earnings: Revenue $10B`,
  facts: [{ key: "revenue", ja: "売上高", en: "Revenue", value: "$10B" }], ...extra });

// The live feed (seven days) and the stored history (Oct 1 onwards), as of Dec 9.
const snow = brief("9001", "SNOW", "Q3 FY2027", "2026-12-02T21:08:00Z");
const nvda = brief("9002", "NVDA", "Q3 FY2027", "2026-11-19T21:20:00Z");
const mu = brief("9003", "MU", "Q4 FY2026", "2026-09-30T20:05:00Z");
const amd = brief("9004", "AMD", "Q3 2026", "2026-11-04T21:10:00Z");
// The SEC backfill's copy of NVDA's quarter, read another way (another id and address), with fewer figures.
const nvdaBackfill = brief("9102", "NVDA", "Q3 FY27", "2026-11-19T21:40:00Z", { facts: [] });

const earnings = feed => flashRows(feed, {}, "ja").filter(row => row.kind === "earnings");

test("a result older than seven days is listed under 決算 from the stored history, newest first", () => {
  const live = { ok: true, enabled: false, items: [], resultBriefs: [snow] };
  assert.deepEqual(earnings(live).map(row => row.tickers[0]), ["SNOW"]);
  const rows = earnings({ ...live, resultHistory: [snow, nvda, amd, mu] });
  assert.deepEqual(rows.map(row => row.tickers[0]), ["SNOW", "NVDA", "AMD", "MU"]);
  // The older rows carry their figures like the live ones (earnings-flash-1208).
  assert.ok(rows.every(row => row.flash), "every stored result has its headline figures");
  // On the 決算 tab and in the 「すべて」 list alike.
  assert.ok(flashRows({ ...live, resultHistory: [nvda] }, {}, "en").some(row => row.id.includes("9002")));
});

test("one row per company and quarter: a result in both lists, or stored twice, is listed once", () => {
  const rows = earnings({ ok: true, enabled: false, items: [], resultBriefs: [snow, nvda], resultHistory: [snow, nvda, nvdaBackfill, mu] });
  assert.deepEqual(rows.map(row => row.tickers[0]), ["SNOW", "NVDA", "MU"]);
  assert.equal(withResultHistory([snow], undefined).length, 1);
  assert.equal(withResultHistory([snow], []).length, 1);
  assert.deepEqual(withResultHistory([nvda], [nvdaBackfill, mu]).map(b => b.id), ["9002", "9003"]);
  // The route sends only what the live feed does not carry already.
  assert.deepEqual(historyBeyond([snow], [snow, mu]).map(b => b.id), ["9003"]);
  assert.deepEqual(historyBeyond(undefined, [mu]).map(b => b.id), ["9003"]);
});

test("the page keeps the stored history through the feed check; a malformed stored row is left out alone", () => {
  const payload = availableNewsPayload({ ok: true, enabled: false, items: [], resultBriefs: [snow], resultHistory: [nvda, { ...mu, url: "javascript:alert(1)" }, { nope: 1 }, amd] });
  assert.deepEqual(payload.resultHistory.map(b => b.id), ["9002", "9004"]);
  assert.equal(availableNewsPayload({ ok: true, enabled: false, items: [], resultBriefs: [snow] }).resultHistory, undefined);
});

test("no duplicate MU: the static October flash is no longer added to the feed", () => {
  const feed = buildPublicNews({ ok: true, enabled: false, items: [], officialUpdates: [], resultBriefs: [] });
  assert.equal((feed.officialUpdates ?? []).some(item => item.url === muFlash.url || item.researchId === "mu-q4-2026"), false);
  const rows = earnings({ ...feed, resultHistory: [mu] });
  assert.deepEqual(rows.map(row => row.tickers[0]), ["MU"]);
  assert.doesNotMatch(read("lib/research/public-news-response.ts"), /muFlash|mu-latest/);
});

test("FREE still sees the newest five, 30 minutes behind; the full view (PRO, owner) sees every stored result", () => {
  const history = Array.from({ length: 8 }, (_, i) => brief(`95${i}`, ["NVDA", "AMD", "MU", "AVGO", "MRVL", "ORCL", "TSLA", "META"][i], "Q3 2026", new Date(Date.parse("2026-11-28T21:00:00Z") - i * 2 * 86_400_000).toISOString()));
  const rows = flashRows({ ok: true, enabled: false, items: [], resultBriefs: [], resultHistory: history }, {}, "ja");
  assert.equal(rows.length, 8);
  const free = freeFlashRows(rows, Date.parse("2026-12-09T03:00:00Z"));
  assert.equal(free.length, 5);
  assert.deepEqual(free.map(row => row.tickers[0]), ["NVDA", "AMD", "MU", "AVGO", "MRVL"]);
  assert.ok(free.every(row => row.body === undefined));
});

test("only the 速報 page asks for the history; the home and other readers keep the seven-day feed", () => {
  const route = read("app/api/research/news/route.ts");
  assert.match(route, /searchParams\.get\("history"\) === "earnings" \? flashEarningsHistory\(\)/);
  // Attached after the FREE projection, for every viewer (the calendar's results are FREE, policy of Oct 25).
  assert.ok(route.indexOf("resultHistory: historyBeyond") > route.indexOf("projectFreeNews(feed"));
  assert.match(read("app/research/news/flash-page.tsx"), /fetch\("\/api\/research\/news\?history=earnings"/);
  for (const file of ["app/research/news/general-news-panel.tsx", "app/research/companies/company-activity.tsx", "app/research/use-alerts-unread.ts",
    "app/research/calendar/economic-results-panel.tsx", "app/research/notebook/notebook-data.ts", "lib/research/news-startup.ts"]) {
    assert.doesNotMatch(read(file), /history=earnings/, file);
  }
  // The stored results the calendar reads: from the first day of the month two months back (Oct 1 on Dec 9), cached per instance.
  const loader = read("lib/research/flash-earnings-history.ts");
  assert.match(loader, /historyRange\("recent", now\)/);
  assert.match(loader, /const FRESH_MS = 120_000;/);
});
