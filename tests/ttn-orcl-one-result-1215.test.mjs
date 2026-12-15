// Dec 15 (owner, approving the wider Trade The News query): 「前みたいに決算結果に2つ並ぶとかになるのは絶対にやめてください」.
// Earlier two-row cases, each fixed and tested where it happened: Oct 15 (TSMC from Trade The News 14:34 and Wall St Engine 15:22,
// earnings-results.test.mjs), Nov 12 (#443: an X-post result next to the company's own table), Nov 19 (#698: the SEC backfill's copy,
// earnings-results-history.test.mjs) and Dec 9 (the live feed and the stored history, flash-earnings-history-1209.test.mjs).
// The monitor keeps a Trade The News US line out of every feed (tests/test_ttn_query_1215.py); this file pins the screens for ORCL
// of Dec 14, whose result came as three briefs in production (x-result-8412, ir-announce-209121700492875, ir-flash-151899328188211),
// plus the case of a Trade The News result post of the same quarter arriving anyway.
import assert from "node:assert/strict";
import test from "node:test";
import { earningsResults } from "../lib/research/earnings-results.ts";
import { withResultHistory } from "../lib/research/earnings-results-history.ts";
import { flashRows } from "../lib/research/flash-rows.ts";
import { buildNotebook } from "../lib/research/stock-notebook.ts";

const meta = (publishedAt, observedAt, publicAt) => ({ publishedAt, observedAt, publicAt, processingMs: 1, sourceToDetectionMs: null, detectionToPublicMs: null });
const fact = (key, ja, en, value) => ({ key, ja, en, value });
const orcl = (id, researchId, publisher, url, at, facts, period = "Q2 FY2027") => ({ id, researchId, kind: "earnings", ticker: "ORCL", period, publisher, url,
  ...meta(at, at, at), titleJa: `ORCL ${period}決算：売上高$14.10B`, titleEn: `ORCL ${period} earnings: Revenue $14.10B`, facts });

const post = orcl("8412", "x-result-8412", "Wall St Engine", "https://x.com/wallstengine/status/8412", "2026-12-14T21:05:51.000Z",
  [fact("revenue", "売上高", "Revenue", "$14.10B"), fact("adjusted-eps", "調整後EPS", "Adjusted EPS", "$1.47")]);
const announce = orcl("209121700492875", "ir-announce-209121700492875", "Oracle IR", "https://investor.oracle.com/news/q2-fy27", "2026-12-14T21:22:09.904Z", [], "Latest");
const issuer = orcl("151899328188211", "ir-flash-151899328188211", "Oracle IR", "https://investor.oracle.com/news/q2-fy27-results", "2026-12-14T21:22:09.904Z",
  [fact("revenue", "売上高", "Revenue", "$14.10B"), fact("adjusted-eps", "調整後EPS", "Adjusted EPS", "$1.47"), fact("operating-income", "営業利益", "Operating income", "$4.20B")]);
// A Trade The News result post of the same quarter ("Reports" form, the only one that can become a result).
const ttn = orcl("8420", "x-result-8420", "Trade The News", "https://x.com/Trade_The_News/status/8420", "2026-12-14T21:05:20.000Z",
  [fact("revenue", "売上高", "Revenue", "$14.10B")]);

const feed = briefs => ({ ok: true, enabled: false, items: [], officialUpdates: [], resultBriefs: briefs });
const earningsRows = (briefs, lang = "ja") => flashRows(feed(briefs), {}, lang).filter(row => row.kind === "earnings" && row.tickers.includes("ORCL"));

test("ORCL Dec 14: three briefs of one result are one row on 決算の結果 and ハイテク速報, in both languages", () => {
  for (const briefs of [[post, announce, issuer], [issuer, announce, post], [post, announce, issuer, ttn]]) {
    const rows = earningsResults([], briefs);
    assert.equal(rows.length, 1, briefs.map(b => b.researchId).join());
    assert.equal(rows[0].releasedAt, briefs.includes(ttn) ? ttn.publishedAt : post.publishedAt, "the earliest post's time");
    // One figure per key, the issuer's first.
    assert.deepEqual(rows[0].figures.map(f => f.key), ["revenue", "adjusted-eps", "operating-income"]);
    for (const lang of ["ja", "en"]) assert.equal(earningsRows(briefs, lang).length, 1, lang);
  }
});

test("ORCL Dec 14: the stored history does not add the quarter again (速報's three-month list)", () => {
  const merged = withResultHistory([post], [post, issuer, announce, ttn]);
  const rows = flashRows({ ...feed([post]), resultHistory: [post, issuer, announce, ttn] }, {}, "ja").filter(row => row.kind === "earnings");
  assert.equal(rows.length, 1);
  assert.ok(merged.length >= 1);
  assert.equal(earningsResults([], merged).length, 1);
});

test("ORCL Dec 14: the notebook lists the result once for a reader who follows ORCL", () => {
  const rows = flashRows(feed([post, announce, issuer, ttn]), {}, "ja");
  const notebook = buildNotebook({ tickers: ["ORCL"], now: Date.parse("2026-12-16T03:00:00Z"), lang: "ja", rows, targets: [], events: [] });
  assert.deepEqual(notebook.earnings.map(item => item.ticker), ["ORCL"]);
});
