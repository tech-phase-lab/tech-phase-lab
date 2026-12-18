// Research Note (owner, Dec 6): only articles written from the announcement's full text are offered; thin or unread ones are not.
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import test from "node:test";
import { parseResearchNotes, withNoteArticles } from "../lib/research/research-note-articles.ts";
import { noteCategory, selectResearchNotes } from "../lib/research/research-note-selection.ts";
import { researchNoteArticle } from "../lib/research/research-note-article.ts";
import { publicEvent } from "../lib/research/access.ts";
import { events as curated } from "../lib/research/content.ts";

const read = path => readFileSync(new URL(path, import.meta.url), "utf8");
const copy = (ja, en = ja) => ({ ja, en });
const reply = JSON.parse(read("./fixtures/research-note-article/googl-pqc-reply.json"));
// The monitor's feed entry for the GOOGL post-quantum note, as scripts/research/research_note_article.py serves it.
const googl = { id: "ir-result-6984", article: { announced: { ja: reply.announced.ja, en: reply.announced.en },
  numbers: reply.numbers.map(n => ({ label: n.label, value: n.value })),
  why: { ja: reply.points.map(p => p.ja).join("\n\n"), en: reply.points.map(p => p.en).join("\n\n") } } };
function note(id, source, ticker = "GOOGL", publishedOn = "2026-12-03") {
  return { id, ticker, company: ticker, category: "other", kind: "product", publishedOn, reviewedOn: publishedOn, title: copy(source), summary: copy("要約。"), change: copy("要約。"),
    facts: [], interpretation: copy("目的。"), unknown: copy(""), next: copy(""), sources: [{ id, url: "https://blog.google/x", title: source, publisher: "IR", publishedOn, location: "" }], metrics: [],
    // As in production: no rule decides this title, the monitor's model check judged it relevant (regulation).
    ...(/Post-Quantum/.test(source) ? { noteRelevance: "relevant", noteCategory: "regulation" } : {}) };
}

test("the feed's articles are parsed and malformed ones are dropped", () => {
  const parsed = parseResearchNotes([googl, { id: "ir-result-1", article: { ...googl.article, numbers: [] } }, { id: "bad id!", article: googl.article },
    { id: "ir-result-2", article: { ...googl.article, why: copy("https://example.com") } }, null]);
  assert.deepEqual(Object.keys(parsed), ["ir-result-6984"]);
  assert.equal(parsed["ir-result-6984"].why.ja.split("\n\n").length, 3);
  assert.deepEqual(parseResearchNotes(undefined), {});
});

test("an announcement is offered only with its written article; the rest (thin, unread, failed) are not", () => {
  const regulation = note("ir-result-6984", "Google Supports US Government Guidance on Post-Quantum Cryptography Transition");
  const thin = note("ir-result-7001", "Google Announces Gemini 4 Series and Latest AI Innovations in November 2026");
  const articles = parseResearchNotes([googl]);
  assert.deepEqual(selectResearchNotes([regulation, thin]), []);
  const shown = withNoteArticles([regulation, thin], articles);
  // The category itself is unchanged (the saved list still labels an old article); only the offer needs the written article.
  assert.equal(noteCategory(regulation), "regulation");
  assert.equal(shown[1].noteArticle, undefined);
  assert.deepEqual(selectResearchNotes(shown).map(event => event.id), ["ir-result-6984"]);
  // The hand-checked records follow the same rule (owner: rewrite them, or take them off).
  assert.deepEqual(selectResearchNotes(curated), []);
  const mu = withNoteArticles(curated, { "mu-q4-2026": googl.article });
  // Dec 19 (owner: 「決算は要らない」): a results record is not offered even with its article.
  assert.deepEqual(selectResearchNotes(mu).map(event => event.id), []);
});

test("the written article is what the page shows, and it survives the public projection", () => {
  const [event] = withNoteArticles([note("ir-result-6984", "Google Supports US Government Guidance on Post-Quantum Cryptography Transition")], parseResearchNotes([googl]));
  assert.equal(researchNoteArticle(event), event.noteArticle);
  const shown = publicEvent(event);
  assert.deepEqual(shown.note, googl.article);
  assert.deepEqual(shown.noteArticle, googl.article);
  // 600 characters or more, and no sentence said twice (the owner's Dec 6 screenshot showed 「グーグルは2015年から…」 twice).
  const text = shown.note.announced.ja + shown.note.numbers.map(n => n.label.ja + n.value.ja).join("") + shown.note.why.ja;
  assert.ok(text.replace(/\s/g, "").length >= 600, String(text.length));
  const sentences = text.split(/(?<=。)/).map(s => s.trim()).filter(Boolean);
  assert.equal(new Set(sentences).size, sentences.length);
  assert.ok(!text.includes("グーグルは2015年から量子後暗号の導入を推進している。"));
});

test("at most two per company per day still holds, counted among the written articles only", () => {
  const day = [
    note("ir-result-1", "Alphabet Announces Third Quarter 2026 Financial Results"),
    note("ir-result-2", "Google to Acquire Wiz"),
    note("ir-result-3", "Google Supports US Government Guidance on Post-Quantum Cryptography Transition"),
  ];
  const all = Object.fromEntries(day.map(event => [event.id, googl.article]));
  // Dec 19: the results release (ir-result-1) is never offered, so the two are the acquisition and the regulation note.
  assert.deepEqual(selectResearchNotes(withNoteArticles(day, all)).map(e => e.id), ["ir-result-2", "ir-result-3"]);
  const rest = { ...all };
  delete rest["ir-result-1"]; // the results note turned out thin: no article
  assert.deepEqual(selectResearchNotes(withNoteArticles(day, rest)).map(e => e.id), ["ir-result-2", "ir-result-3"]);
});

test("the page wires the monitor's articles to the live and the hand-checked records, and shows the points as paragraphs", () => {
  const live = read("../lib/research/live-result-events.ts");
  assert.match(live, /parseResearchNotes\(payload\.researchNotes\)/);
  assert.match(live, /readMonitorFeed\('research-notes'/);
  assert.match(live, /withNoteArticles\(\[\.\.\.issuerEvents, \.\.\.numericalEvents, \.\.\.noteEvents\], articles\)/);
  assert.match(read("../app/research/page.tsx"), /<LiveHomeUpdate events=\{currentEvents\.map\(publicEvent\)\} news=\{null\} articles=\{articles\} \/>/);
  assert.match(read("../app/research/home-dashboard.tsx"), /withNoteArticles\(deduplicateResearchEvents\(\[\.\.\.live\.events, \.\.\.events\]\), live\.articles \?\? \{\}\)/);
  assert.match(read("../app/research/research-dashboard.tsx"), /activeNote!\.why\[lang\]\.split\("\\n\\n"\)\.map\(\(paragraph, index\) => <p key=\{index\}>\{paragraph\}<\/p>\)/);
});

test("the points are separate paragraphs with space between them", () => {
  assert.match(read("../app/research/research.module.css"), /\.noteWhy p \+ p \{ margin-top:12px; \}/);
});
