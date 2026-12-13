// Owner, Dec 12 (top priority): an English page never shows Japanese. These checks fail CI when a code path could put Japanese on an
// English page: an English string with Japanese in it, English falling back to the Japanese, an English legal text, a page with no
// English tab title, and the page-wide guards (description / share tags, RIZEL lines, Shock Gauge stories).
import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync, readdirSync, statSync } from "node:fs";
import { join, relative } from "node:path";
import { fileURLToPath } from "node:url";
import { JAPANESE_TEXT, hasJapanese, ENGLISH_DESCRIPTION } from "../lib/english-meta.ts";
import { englishTitle } from "../lib/research/english-titles.ts";
import { englishFeed, quoteShown } from "../lib/resolute/untranslated.ts";
import { japaneseIn, ENGLISH_CHECK_PATHS } from "../scripts/audit/english-check.mjs";

const root = fileURLToPath(new URL("..", import.meta.url));
const read = path => readFileSync(join(root, path), "utf8");
const walk = dir => readdirSync(join(root, dir)).flatMap(name => { const path = join(dir, name); return statSync(join(root, path)).isDirectory() ? walk(path) : [path]; });
const sources = [...walk("app"), ...walk("lib"), ...walk("services")].filter(path => /\.(tsx?|mjs)$/.test(path) && !path.includes("node_modules"));
const KANA_KANJI = /[぀-ヿ㐀-鿿]/;

test("the detector: kana, kanji and full-width punctuation; the full-width plus icon is a symbol", () => {
  assert.ok(hasJapanese("決算") && hasJapanese("リゼル") && hasJapanese("（注）") && hasJapanese("、"));
  assert.ok(!hasJapanese("Earnings 4/4 quarters — $1.2B") && !hasJapanese("＋NVDA"));
  assert.ok(!hasJapanese(ENGLISH_DESCRIPTION));
  assert.equal(JAPANESE_TEXT.test("ＡＢＣ"), true);
});

test("the production checker finds Japanese in text, attributes, the title and the description, and nothing in scripts", () => {
  const html = `<html><head><title>銘柄 | Tech Phase</title><meta name="description" content="日本語の説明"><meta property="og:title" content="English"></head>
    <body><img alt="ロゴ"><button aria-label="閉じる">Close</button><p>Hello</p><p>決算</p><script>const x="日本語のコード"</script><span>日本語</span></body></html>`;
  const found = japaneseIn(html).map(f => `${f.where}:${f.text}`);
  assert.deepEqual(found.sort(), ["alt:ロゴ", "aria-label:閉じる", "meta description:日本語の説明", "text:決算", "title:銘柄 | Tech Phase"].sort());
  assert.ok(ENGLISH_CHECK_PATHS.includes("/resolute/news") && ENGLISH_CHECK_PATHS.includes("/research/companies/AMD"));
});

test("no English string in the code has Japanese in it (t(ja, en), ja ? … : …, en ? … : …)", () => {
  const patterns = [
    [/\bt\(\s*"((?:[^"\\]|\\.)*)"\s*,\s*"((?:[^"\\]|\\.)*)"\s*\)/g, 2],
    [/\bt\(\s*'((?:[^'\\]|\\.)*)'\s*,\s*'((?:[^'\\]|\\.)*)'\s*\)/g, 2],
    [/\b(?:ja|!en)\s*\?\s*"((?:[^"\\]|\\.)*)"\s*:\s*"((?:[^"\\]|\\.)*)"/g, 2],
    [/\b(?:ja|!en)\s*\?\s*'((?:[^'\\]|\\.)*)'\s*:\s*'((?:[^'\\]|\\.)*)'/g, 2],
    [/\ben\s*\?\s*"((?:[^"\\]|\\.)*)"\s*:/g, 1],
    [/\ben\s*\?\s*'((?:[^'\\]|\\.)*)'\s*:/g, 1],
  ];
  // The RESOLUTE PC menu's Japanese label counts the features of the page it links to (10 or 11): a Japanese string, not an English one.
  const allowed = new Set(['app/resolute/lp/parts.tsx:en ? "10の機能"']);
  const bad = [];
  for (const path of sources.filter(p => p.startsWith("app") || p.startsWith("lib"))) {
    const text = read(path);
    for (const [pattern, group] of patterns) for (const m of text.matchAll(pattern)) {
      if (!KANA_KANJI.test(m[group])) continue;
      const key = `${relative(root, join(root, path))}:${m[0].slice(0, 12)}`;
      if (![...allowed].some(a => key.startsWith(a.split(":")[0]) && m[0].startsWith(a.split(":")[1]))) bad.push(`${path}: ${m[0].slice(0, 80)}`);
    }
  }
  assert.deepEqual(bad, []);
});

test("English never falls back to the Japanese text, except where the page hides such a line", () => {
  const fallback = /(\.en|En|_en)\b[^;\n]{0,40}(\|\||\?\?)[^;\n]{0,40}(\.ja\b|Ja\b|_ja\b)/;
  // Each known place, and why it cannot reach an English page as Japanese.
  const known = {
    "app/research/companies/company-activity.tsx": "picks summaryJa or summaryEn by the page language",
    "app/resolute/news/owner/pick.tsx": "the owner's picking tool; a story still without English is left out of the English page (englishFeed)",
    "app/resolute/home/screen.tsx": "compares the renewal prices of both languages",
    "lib/research/company-wire.ts": "validates the stored fields",
    "lib/research/economic-release-view.ts": "reads a number from either language",
    "lib/research/chain-map-core.ts": "separate variables on one line",
    "lib/resolute/impact-hints.server.ts": "joins both headlines to find tickers",
    "services/resolute-api/shock-redo.mjs": "a stored RIZEL line; the English page hides one still in Japanese (quoteShown)",
    "lib/research/deep-analysis.ts": "validation: both languages required",
    "lib/research/home-stock-news.ts": "normalizes both titles",
    "lib/research/official-result-events.ts": "validation: both languages required",
    "lib/research/result-news.ts": "English headline or the English title; the Japanese is a separate field",
    "lib/resolute/risk.ts": "validation of both languages",
    "lib/resolute/shock-picks.ts": "validation of both languages",
    "lib/resolute/today-plan-validate.ts": "validation: both languages required",
    "services/resolute-api/risk-job.mjs": "joins both bodies for the model's input, not for display",
  };
  const found = sources.filter(path => read(path).split("\n").some(line => fallback.test(line)));
  assert.deepEqual(found.filter(path => !(path in known)), []);
});

test("the English legal texts have no Japanese", () => {
  for (const name of ["terms", "privacy", "commerce"]) {
    const lines = read(`content/legal/${name}.en.md`).split("\n").filter(line => hasJapanese(line));
    assert.deepEqual(lines, [], name);
  }
});

test("every research page has an English tab title, and a Japanese title or description is replaced on English pages", () => {
  const pages = walk("app/research").filter(p => p.endsWith("page.tsx") && !p.includes("[")).map(p => "/" + p.replace(/\/page\.tsx$/, "").replace(/^app\//, ""));
  assert.deepEqual(pages.filter(path => !englishTitle(path)), []);
  assert.ok(englishTitle("/commerce") && englishTitle("/research/companies/AMD"));
  assert.match(read("app/layout.tsx"), /\{children\}<EnglishMeta \/><\/body>/);
  const meta = read("app/english/english-meta.tsx");
  assert.match(meta, /if \(english && hasJapanese\(content\)\)/);
  assert.match(meta, /if \(english && hasJapanese\(document\.title\)\)/);
});

test("RESOLUTE: a Shock Gauge story or RIZEL line with no English is left out of the English page, never shown in Japanese", () => {
  const story = (id, en) => ({ id, ja: { title: "日本語", content: "日本語" }, en });
  const feed = { articles: [story("a", { title: "Chip stocks rally", content: "Micron rose." }), story("b", { title: "日本語の見出し", content: "x" }), story("c", { title: "", content: "" })], ownerLine: { ja: "一言", en: "一言" } };
  const shown = englishFeed(feed);
  assert.deepEqual(shown.articles.map(a => a.id), ["a"]);
  assert.equal(shown.ownerLine.en, "");
  assert.equal(quoteShown({ title: "", reasons: [] }, "en"), false);
  for (const page of ["app/resolute/home/screen.tsx", "app/resolute/news/screen.tsx", "app/resolute/tonight/screen.tsx"]) assert.match(read(page), /useRisk\(locale\)/);
});
