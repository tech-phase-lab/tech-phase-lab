// Research Note (owner, Dec 8: 「いろいろな記事から選べるぐらいにして」): every article that passed its checks is offered, also after its
// announcement has left the news feed's newest twenty, from the details the monitor sends with it (scripts/research/research_note_article.py).
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import test from "node:test";
import { parseResearchNotes, researchNoteEvents, withNoteArticles } from "../lib/research/research-note-articles.ts";
import { selectResearchNotes } from "../lib/research/research-note-selection.ts";
import { publicEvent } from "../lib/research/access.ts";
import { evidenceIssues } from "../lib/research/quality.ts";

const read = path => readFileSync(new URL(path, import.meta.url), "utf8");
const reply = JSON.parse(read("./fixtures/research-note-article/googl-pqc-reply.json"));
const written = { announced: { ja: reply.announced.ja, en: reply.announced.en }, numbers: reply.numbers.map(n => ({ label: n.label, value: n.value })),
  why: { ja: reply.points.map(p => p.ja).join("\n\n"), en: reply.points.map(p => p.en).join("\n\n") } };
const details = (overrides = {}) => ({ ticker: "GOOGL", kind: "product", category: "regulation",
  title: { ja: "グーグル、量子後暗号への移行で米政府の指針を支持", en: "Google supports US guidance on post-quantum cryptography" },
  summary: { ja: "グーグルは量子後暗号への移行を支持した。", en: "Google supports the move to post-quantum cryptography." },
  url: "https://blog.google/technology/safety-security/post-quantum-guidance/", sourceTitle: "Supporting the U.S. government's guidance on post-quantum cryptography",
  publisher: "GOOGL IR", publishedOn: "2026-11-20", dateBasis: "publication", ...overrides });
const feed = Array.from({ length: 30 }, (_, i) => ({ id: `ir-result-${7000 + i}`, article: written,
  event: details({ publishedOn: `2026-11-${String(1 + i).padStart(2, "0")}`, ticker: ["GOOGL", "NVDA", "MU"][i % 3] }) }));

test("articles that left the news feed are still offered, each built from its own details and checked article", () => {
  const events = withNoteArticles(researchNoteEvents(feed), parseResearchNotes(feed));
  assert.equal(events.length, 30);
  assert.equal(selectResearchNotes(events).length, 30);
  for (const event of events) {
    assert.deepEqual(evidenceIssues(event), []); // the home page refuses a live record with an evidence issue
    assert.deepEqual(publicEvent(event).note, written);
    assert.equal(event.sources[0].url, details().url);
  }
  const [first] = events;
  assert.equal(first.title.ja, details().title.ja);
  assert.equal(first.noteCategory, "regulation");
});

test("an entry with missing or malformed details is left out, and the hand-checked records are never rebuilt", () => {
  const bad = [
    { id: "ir-result-1", article: written },
    { id: "ir-result-2", article: written, event: details({ url: "http://blog.google/x" }) },
    { id: "ir-result-3", article: written, event: details({ publishedOn: "2026-02-30" }) },
    { id: "ir-result-4", article: written, event: details({ kind: "rumor" }) },
    { id: "ir-result-5", article: written, event: details({ category: "anything" }) },
    { id: "ir-result-6", article: written, event: details({ ticker: "bad ticker" }) },
    { id: "ir-result-7", article: written, event: details({ title: { ja: "https://example.com", en: "x" } }) },
    { id: "ir-result-8", article: { ...written, numbers: [] }, event: details() },
    { id: "mu-q4-2026", article: written, event: details() },
  ];
  assert.deepEqual(researchNoteEvents(bad), []);
  assert.deepEqual(researchNoteEvents(undefined), []);
  // An earnings flash: the results release's own title and date.
  const [flash] = researchNoteEvents([{ id: "ir-flash-123", article: written, event: details({ kind: "earnings", category: "earnings", summary: undefined, ticker: "MU" }) }]);
  assert.equal(flash.kind, "earnings");
  assert.deepEqual(flash.summary, written.announced);
  assert.equal(flash.category, "memory");
});

test("the monitor serves the articles on their own address, and the /news copy is bounded", () => {
  const service = read("../scripts/research/service.py");
  assert.match(service, /if path == "\/research-notes":/);
  assert.match(service, /research_note_article\.fitted\(payload, research_note_article\.public_view\(db\)\)/);
  assert.match(read("../lib/research/monitor-read.ts"), /"research-notes"/);
});

test("Dec 15: a text at its limit is counted as the monitor counts it (code points), so a passed article is not dropped", () => {
  const label = "𠮷".repeat(24); // 24 characters for the monitor (Python len), 48 UTF-16 units
  const atLimit = { ...written, numbers: [{ label: { ja: label, en: "Label" }, value: written.numbers[0].value }] };
  assert.ok(parseResearchNotes([{ id: "ir-result-9001", article: atLimit }])["ir-result-9001"]);
  assert.equal(researchNoteEvents([{ id: "ir-result-9001", article: atLimit, event: details() }]).length, 1);
  // Over the limit is still dropped.
  const over = { ...written, numbers: [{ label: { ja: label + "𠮷", en: "Label" }, value: written.numbers[0].value }] };
  assert.deepEqual(parseResearchNotes([{ id: "ir-result-9002", article: over }]), {});
});
