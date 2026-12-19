// Research Note (owner, Dec 2): article selection and the three-section article. FREE throughout.
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import test from "node:test";
import { classifyAnnouncement, noteCategory, selectResearchNotes, noteCategoryLabel, MAX_NOTES_PER_COMPANY_DAY } from "../lib/research/research-note-selection.ts";
import { researchNoteArticle, researchNoteHeadline, curatedNotes } from "../lib/research/research-note-article.ts";
import { officialResultEvents } from "../lib/research/official-result-events.ts";
import { publicEvent } from "../lib/research/access.ts";
import { events as curated } from "../lib/research/content.ts";
import { withNoteArticles } from "../lib/research/research-note-articles.ts";

const read = path => readFileSync(new URL(path, import.meta.url), "utf8");
const fixture = JSON.parse(read("./fixtures/research-note-selection.json"));
const dashboard = read("../app/research/research-dashboard.tsx");

const copy = (ja, en = ja) => ({ ja, en });
// Dec 6: only announcements with an article written from their full text are offered; these rules are tested on such notes.
const written = { announced: copy("本文から書いた記事。"), numbers: [{ label: copy("金額"), value: copy("$1M") }], why: copy("段落1。\n\n段落2。") };
const withArticles = events => withNoteArticles(events, Object.fromEntries(events.map(event => [event.id, written])));
let serial = 0;
function issuerNote({ ticker = "MRVL", source, title = source, summary = "The company made an announcement.", publishedOn = "2026-12-02", ...rest }) {
  const id = `ir-result-${++serial}`;
  return { id, ticker, company: ticker, category: "other", kind: "product", publishedOn, reviewedOn: publishedOn,
    title: copy(title), summary: copy(summary), change: copy(summary), interpretation: copy("会社はデータセンター向けの事業を広げるとしている。", "The company says it will expand its data center business."),
    facts: [{ text: copy("事実1。", "Fact one."), sourceIds: [id] }, { text: copy("事実2。", "Fact two."), sourceIds: [id] }, { text: copy("事実3。", "Fact three."), sourceIds: [id] }],
    unknown: copy(""), next: copy(""), sources: [{ id, url: "https://investor.marvell.com/x", title: source, publisher: `${ticker} IR`, publishedOn, location: "Company announcement" }], metrics: [], noteArticle: written, ...rest };
}

test("the app's rules match the monitor's on every shared case (tests/fixtures/research-note-selection.json)", () => {
  for (const item of fixture.cases) assert.equal(classifyAnnouncement(item.source, item.title, item.summary), item.expected, item.source);
});

test("not one of the owner's 'do not pick' examples reaches the article list", () => {
  const bad = fixture.cases.filter(item => item.expected === "exclude").map(item => issuerNote({ source: item.source, title: item.title }));
  assert.ok(bad.length >= 6);
  assert.deepEqual(selectResearchNotes(bad), []);
  // Even a model verdict cannot bring back an excluded announcement.
  assert.deepEqual(selectResearchNotes(bad.map(event => ({ ...event, noteRelevance: "relevant", noteCategory: "product" }))), []);
});

test("an announcement no rule decides is offered only after the model judged it relevant", () => {
  const undecided = issuerNote({ ticker: "NVDA", source: "NVIDIA introduces Open Agent Safety Platform" });
  assert.equal(noteCategory(undecided), null);
  assert.equal(noteCategory({ ...undecided, noteRelevance: "not-relevant" }), null);
  assert.equal(noteCategory({ ...undecided, noteRelevance: "relevant", noteCategory: "product" }), "product");
  // The verdict travels from the monitor's feed into the event.
  const [parsed] = officialResultEvents([{ id: "ir-result-9", ticker: "NBIS", kind: "product", title: copy("Nebius、新機能"), summary: copy("要約。"),
    facts: [copy("a"), copy("b"), copy("c")], purpose: copy("p"), url: "https://nebius.com/newsroom/nebius-acquires-inferize-to-strengthen-nebius-token-factorys-production-inference-stack",
    sourceTitle: "Nebius update", publishedOn: "2026-12-01", dateBasis: "publication", publicAt: "2026-12-01T10:00:00Z", noteRelevance: "relevant", noteCategory: "capex" }]);
  assert.equal(parsed.noteRelevance, "relevant"); assert.equal(parsed.noteCategory, "capex");
});

test("at most two per company per day, chosen by the owner's category order", () => {
  const day = [
    issuerNote({ source: "Marvell to host investor event at booth 12" }),
    issuerNote({ source: "Marvell launches new 1.6T optical transceivers" }),
    issuerNote({ source: "Marvell Technology, Inc. Declares Quarterly Dividend Payment" }),
    issuerNote({ source: "Marvell Technology, Inc. Reports Third Quarter of Fiscal Year 2027 Financial Results" }),
    issuerNote({ source: "Marvell to Acquire Lumentum in All-Stock Transaction" }),
    issuerNote({ ticker: "CRDO", source: "Credo Reports Second Quarter Fiscal Year 2027 Financial Results" }),
    issuerNote({ source: "Marvell launches new custom XPU silicon", publishedOn: "2026-12-01" }),
  ];
  const picked = selectResearchNotes(day);
  assert.equal(MAX_NOTES_PER_COMPANY_DAY, 2);
  // Dec 19 (owner: 「決算は要らない」): a results release is never offered, so the two are chosen among the rest.
  assert.deepEqual(picked.filter(event => event.ticker === "MRVL" && event.publishedOn === "2026-12-02").map(event => event.noteCategory), ["dividend", "acquisition"]);
  assert.deepEqual(picked.filter(event => event.ticker === "CRDO").map(event => event.noteCategory), []);
  assert.deepEqual(picked.filter(event => event.publishedOn === "2026-12-01").map(event => event.noteCategory), ["product"]);
});

test("third-party posts and outside research are not official announcements; existing records are filtered too", () => {
  assert.equal(noteCategory({ ...issuerNote({ source: "Q3 results" }), id: "x-result-1", kind: "earnings" }), null);
  const offered = selectResearchNotes(withArticles(curated)).map(event => event.id);
  for (const id of ["nbis-clustermax-platinum-2026-09-23", "nbis-funding-q2-2026", "nbis-spot-pricing-2026-09-22"]) assert.ok(!offered.includes(id), id);
  // Dec 19: the hand-checked results records are earnings and are no longer offered (a member's saved copy still opens).
  for (const id of ["mu-q3-2026", "mu-q4-2026", "nbis-q2-2026"]) assert.ok(!offered.includes(id), id);
  for (const id of ["nbis-palantir-2026-09-08"]) assert.ok(offered.includes(id), id);
});

test("category labels are the owner's eight (with 配当 for a dividend), mint outline in the list", () => {
  // Dec 19: and the three of the market-wide official sources (FRB, Treasury, jobs report and CPI).
  assert.deepEqual(Object.values(noteCategoryLabel).map(label => label.ja), ["決算", "買収", "提携", "自社株買い", "配当", "経営陣", "設備投資", "規制", "製品",
    "金融政策", "財政・国債", "経済指標"]);
  assert.match(dashboard, /noteCategoryLabel\[category\]\[lang\]/);
  assert.doesNotMatch(dashboard, /tagOfficial|t\("公式発表", "Official releases"\)/);
  const css = read("../app/research/research.module.css");
  const pick = css.slice(css.indexOf(".pickHeader {"), css.indexOf(".savedToast {"));
  assert.doesNotMatch(pick, /Mincho|Serif|#d9b56a|217,181,106/, "no Mincho and no gold on the pick screen");
  assert.match(css, /\.pickChips button:first-child\[aria-pressed=true\] \{ border-color:#2f8f6a; background:#123227/);
  assert.doesNotMatch(css.match(/\.pickOpen h3 \{[^}]*\}/)[0], /line-clamp|ellipsis|nowrap/, "headlines are never cut");
});

test("the MU record is rebuilt from Micron's official release, with no PRO sample label", () => {
  const mu = curated.find(event => event.id === "mu-q3-2026");
  const note = researchNoteArticle(mu);
  assert.equal(noteCategory({ ...mu, noteArticle: written }), "earnings");
  assert.match(researchNoteHeadline(mu).ja, /73\.7%/);
  assert.deepEqual(note.numbers.map(item => item.value.ja), ["$41,456M", "84.6%"]);
  for (const text of [note.announced.ja, note.why.ja, researchNoteHeadline(mu).ja]) assert.doesNotMatch(text, /TrendForce|PER|目標株価|好況|PRO/);
  assert.doesNotMatch(dashboard, /PRO分析の無料サンプル|Free sample of PRO research/);
  for (const [id, item] of Object.entries(curatedNotes)) assert.ok(item.headline.ja && item.announced.ja && item.why.ja, id);
});

test("an issuer note becomes the three sections: summary and first fact, its checked numbers, the company's stated purpose", () => {
  const event = issuerNote({ source: "Marvell to Acquire Lumentum in All-Stock Transaction", summary: "マーベルがLumentumを買収することで合意した。",
    keyNumbers: [{ label: copy("支払い方法", "Payment"), value: copy("全株式交換", "All stock") }], noteArticle: undefined });
  event.summary = copy("マーベルがLumentumを買収することで合意した。", "Marvell agreed to acquire Lumentum.");
  const shown = publicEvent(event);
  assert.equal(shown.note.announced.ja, "マーベルがLumentumを買収することで合意した。事実1。");
  assert.deepEqual(shown.note.numbers, [{ label: copy("支払い方法", "Payment"), value: copy("全株式交換", "All stock") }]);
  assert.equal(shown.note.why.ja, "会社はデータセンター向けの事業を広げるとしている。");
  // Without checked numbers there is no 数字 section.
  assert.deepEqual(researchNoteArticle({ ...event, keyNumbers: undefined }).numbers, []);
  assert.match(dashboard, /activeNote!\.numbers\.length > 0 && <section/);
});

test("the article has no PRO wall, no source markers or lists, no version, only the three headings and the original link", () => {
  for (const gone of ["この先の分析はPRO会員向けです", "根拠資料を開く", "比較の基準", "今回の変化", "分析の前提となるデータ", "useMemberArticle", "active.locked", '"v1"', "[{active.sources.findIndex", "sectionNumber"])
    assert.ok(!dashboard.includes(gone), gone);
  for (const text of ['t("何が発表されたか", "What was announced")', 't("数字", "Key numbers")', 't("投資家にとって大事な点", "Why it matters")', 't("元の発表を読む", "Read the original")', "記事一覧に戻る"])
    assert.ok(dashboard.includes(text), text);
  assert.match(dashboard, /styles\.noteWhy/);
  const css = read("../app/research/research.module.css");
  assert.match(css, /\.noteNumbers \{ display:grid; grid-template-columns:repeat\(2,minmax\(0,1fr\)\)/);
  assert.match(css, /\.noteWhy \{[^}]*border-left:3px solid #3fd6a5/);
});

test("owner access: the Research Note asks for no plan, so the owner's accounts (and everyone) read every article in full", () => {
  const article = dashboard.slice(dashboard.indexOf("<ResearchNotebook"), dashboard.indexOf("</ResearchNotebook>"));
  assert.doesNotMatch(article, /plan|proReader \?|locked|ownerAccount/);
  const route = read("../app/api/research/saved/route.ts");
  assert.match(route, /member\.status !== "signed-in"/);
  assert.doesNotMatch(route, /\bplan\b|isOwnerAccount|"pro"/);
});
