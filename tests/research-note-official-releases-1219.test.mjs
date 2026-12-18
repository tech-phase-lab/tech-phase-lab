// Dec 19 (owner: リサーチノートの記事は「会社の公式発表（22銘柄以外も）」から作る。決算は要らない).
import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { isEarningsNote, noteCategory, selectResearchNotes } from "../lib/research/research-note-selection.ts";
import { parseResearchNotes, researchNoteEvents, withNoteArticles } from "../lib/research/research-note-articles.ts";

const read = (path) => readFileSync(new URL(path, import.meta.url), "utf8");
const googl = JSON.parse(read("./fixtures/research-note-article/googl-pqc-reply.json"));
const copy = (ja, en = ja) => ({ ja, en });
const article = {
  announced: copy(googl.announced.ja, googl.announced.en),
  numbers: googl.numbers.map(n => ({ label: n.label, value: n.value })),
  why: copy(googl.points.map(p => p.ja).join("\n\n"), googl.points.map(p => p.en).join("\n\n")),
};
const details = (over = {}) => ({ ticker: "ORCL", kind: "partnership", category: "partnership", title: copy("オラクル、OpenAIとAIデータセンター容量で複数年契約", "Oracle and OpenAI sign multi-year AI capacity agreement"),
  summary: null, url: "https://www.oracle.com/news/announcement/oracle-openai-capacity-2026-12-16/", sourceTitle: "Oracle and OpenAI sign multi-year agreement for AI data center capacity",
  publisher: "Oracle IR", publishedOn: "2026-12-16", dateBasis: "publication", ...over });

test("a release of a company outside the 22 is offered with its written article", () => {
  const feed = [{ id: "ir-release-501", article, event: details() }];
  const events = withNoteArticles(researchNoteEvents(feed), parseResearchNotes(feed));
  assert.equal(events.length, 1);
  assert.equal(events[0].ticker, "ORCL");
  assert.equal(events[0].sources[0].location, "Company announcement");
  assert.equal(noteCategory(events[0]), "partnership");
  assert.deepEqual(selectResearchNotes(events).map(e => e.id), ["ir-release-501"]);
});

test("earnings notes are never offered, but stay readable from the saved list", () => {
  const feed = [
    { id: "ir-flash-151899328188211", article, event: details({ kind: "earnings", category: "earnings", title: copy("ORCL Q2 FY2027決算", "ORCL Q2 FY2027 earnings") }) },
    { id: "ir-result-8", article, event: details({ kind: "earnings", category: "earnings", sourceTitle: "Oracle Announces Fiscal 2027 Second Quarter Financial Results" }) },
    { id: "ir-result-9", article, event: details({ kind: "product", category: "earnings", sourceTitle: "Vertiv raises full-year guidance" }) },
  ];
  const events = withNoteArticles(researchNoteEvents(feed), parseResearchNotes(feed));
  assert.equal(events.length, 3);  // still built, so a saved copy opens with its article
  assert.ok(events.every(isEarningsNote));
  assert.deepEqual(selectResearchNotes(events), []);
  assert.ok(events.every(event => event.noteArticle));
});

test("the monitor's savedOnly list is read for saved copies only", () => {
  const live = read("../lib/research/live-result-events.ts");
  assert.match(live, /parseResearchNotes\(feed\.savedOnly\)/);
  assert.match(live, /researchNoteEvents\(feed\.savedOnly\)/);
  const service = read("../scripts/research/service.py");
  assert.match(service, /"savedOnly": saved_only/);
});

test("many companies: the chips are ordered by article count, scroll on a phone and fold after 14 on a wide screen", () => {
  const dashboard = read("../app/research/research-dashboard.tsx");
  assert.match(dashboard, /const PICK_TICKERS = 14;/);
  assert.match(dashboard, /sort\(\(a, b\) => b\[1\] - a\[1\] \|\| a\[0\]\.localeCompare\(b\[0\]\)\)/);
  assert.match(dashboard, /styles\.pickMore/);
  assert.doesNotMatch(dashboard, /監視 \$\{monitoredCompanies\.length\}銘柄/);
  const css = read("../app/research/research.module.css");
  assert.match(css, /\.pickChips\[data-collapsed\] button\[data-extra\] \{ display:none; \}/);
  assert.match(css, /@media \(min-width: 900px\) \{\n  \.pickChips \{ flex-wrap:wrap;/);
});

test("Dec 18: a release a rule now excludes (Meta's moderation statistics) is no longer offered", () => {
  const feed = [{ id: "ir-release-777", article, event: details({ ticker: "META", category: "regulation", url: "https://about.fb.com/news/2026/12/australia-minimum-age/",
    sourceTitle: "Meta Has Removed More Than 1.53 Million Accounts in Australia Under the Social Media Minimum Age Law", publisher: "Meta Platforms IR" }) }];
  const events = withNoteArticles(researchNoteEvents(feed), parseResearchNotes(feed));
  assert.equal(events.length, 1);
  assert.equal(noteCategory(events[0]), null);
  assert.deepEqual(selectResearchNotes(events), []);
});
