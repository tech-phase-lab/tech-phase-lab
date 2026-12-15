// 週刊PRO in English (owner, Nov 30): an EN reader reads the English edition; while it is missing or stale, the Japanese original is shown
// with one line saying so (never an empty page). A JA reader always reads the Japanese.
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { mkdtemp, rm } from "node:fs/promises";
import { createRequire } from "node:module";
import { join } from "node:path";
import test from "node:test";
import { build } from "esbuild";

const read = file => readFileSync(new URL(`../${file}`, import.meta.url), "utf8");
const japanese = {
  id: "a", number: 7, status: "published", date: "2026-11-28", headline: "NVDA決算と米CPI", lead: "NVDAの売上は1,218億ドルでした。",
  parts: [{ type: "numbers", heading: "NVDAの決算", cards: [{ label: "NVDA 売上高", value: 1218.5, outlook: null, previous: null, unit: "億ドル", outlookUnit: "", range: "", delta: null }], note: "" },
    { type: "text", heading: "ひとこと", body: "慌てる週ではありません。" }],
  sources: [{ title: "NVIDIA 決算資料", url: "https://example.com/nvda" }],
};
const english = { headline: "NVDA results and U.S. CPI", lead: "NVDA revenue was $121.85B.",
  parts: [{ ...japanese.parts[0], heading: "NVDA results", cards: [{ ...japanese.parts[0].cards[0], label: "NVDA revenue", value: 121.85, unit: "B USD" }] },
    { type: "text", heading: "In a word", body: "This is not a week to panic." }],
  sources: [{ title: "NVIDIA results", url: "https://example.com/nvda" }] };

test("an EN reader gets the English edition; without one, the Japanese and a note; a JA reader gets the Japanese", async () => {
  const dir = await mkdtemp(join(process.cwd(), ".weekly-en-")), require = createRequire(import.meta.url);
  try {
    const outfile = join(dir, "issues.cjs");
    await build({ entryPoints: ["app/research/weekly/issues.tsx"], outfile, bundle: true, platform: "node", format: "cjs", jsx: "automatic",
      external: ["react", "react/jsx-runtime", "react-dom", "next", "next/*", "@clerk/*"], alias: { "@": process.cwd() }, logLevel: "silent",
      plugins: [{ name: "css", setup(b) { b.onResolve({ filter: /\.css$/ }, a => ({ path: a.path, namespace: "css" })); b.onLoad({ filter: /.*/, namespace: "css" }, () => ({ contents: "export default new Proxy({}, { get: (_, k) => String(k) });", loader: "js" })); } }] });
    const React = require("react"), { renderToStaticMarkup } = require("react-dom/server");
    const { IssueView, readerIssue } = require(outfile);
    // Text only: titles keep their last words together in a nowrap span (prod check, Dec 15).
    const html = (issue, lang) => renderToStaticMarkup(React.createElement(IssueView, { issue, lang })).replace(/<span style="white-space:nowrap">([^<]*)<\/span>/g, "$1");
    const en = html({ ...japanese, en: english }, "en");
    assert.match(en, /NVDA results and U\.S\. CPI/); assert.match(en, /This is not a week to panic\./); assert.match(en, /NVDA revenue/);
    assert.doesNotMatch(en, /NVDA決算と米CPI|慌てる週/); assert.doesNotMatch(en, /isn.*t ready yet/);
    const missing = html(japanese, "en");
    assert.match(missing, /NVDA決算と米CPI/, "never an empty page");
    assert.match(missing, /The English edition of this issue isn.*t ready yet, so it.*s shown in the original Japanese\./);
    const ja = html({ ...japanese, en: english }, "ja");
    assert.match(ja, /NVDA決算と米CPI/); assert.doesNotMatch(ja, /NVDA results and/); assert.doesNotMatch(ja, /ready yet/);
    // An issue already written in English (the PRO tour's sample) carries no note.
    assert.equal(readerIssue({ ...japanese, ...english }, "en").japaneseShown, false);
  } finally { await rm(dir, { recursive: true, force: true }); }
});

test("the past-issues list uses the English headline for EN readers; the owner's draft says how its English edition stands", () => {
  const screen = read("app/research/weekly/issues.tsx");
  // Owner, Dec 6: the list shows the short list title (English for EN readers), the headline only when the monitor has none.
  assert.match(screen, /<ListTitle text=\{ja \? item\.listTitle \?\? item\.headline : item\.listTitleEn \?\? item\.headlineEn \?\? item\.headline\}/);
  assert.match(screen, /\{value\.english && <p className=\{styles\.askLine\} data-english=\{value\.english\.state\}>\{englishLine\(value\.english, value !== draft\)\}<\/p>\}/);
  assert.match(screen, /onPreview\(value === draft \? value : \{ \.\.\.value, en: undefined \}\)/, "an edited draft previews without its old English");
  // The owner keeps full access: the route lets the owner read without PRO, as before.
  assert.match(read("app/api/research/weekly-issues/route.ts"), /member\.plan !== "pro" && !member\.isAdmin/);
});

test("the monitor makes the English edition after each generated draft and on publication, in the background, in bounded rounds", () => {
  const generator = read("scripts/research/weekly_generator.py"), service = read("scripts/research/service.py"), issues = read("scripts/research/weekly_issues.py");
  assert.match(generator, /weekly_translate\.translate\(db, item\["id"\], translate_transport, env\)/);
  assert.match(service, /weekly_translate\.run_pending\(self\.db_path\)/);
  // Dec 13 (owner: every issue gets its English by itself): a publication without English gives the issue one fresh round of its own; the
  // round itself stays bounded (a request, one retry, one recheck: weekly_issues.MAX_FAILURES and the 'checks' state).
  assert.match(issues, /if english_edition\(row\) is None:\n\s+db\.execute\("UPDATE weekly_issues SET en_state='wanted',en_attempt='',en_failures=0,en_retry_at=0,en_kept='' WHERE id=\?", \(issue_id,\)\)/);
  assert.match(issues, /^MAX_FAILURES = 2\b/m);
});

test("the owner's line names the automatic retry and the texts that failed the checks twice (owner, Dec 1)", () => {
  const page = read("app/research/weekly/issues.tsx");
  assert.match(page, /english\.state === "retry"\) return "英語版: 作成に失敗しました。10分後から自動でやり直し、公開中の号はできるまで最長1時間おきに続けます。/);
  assert.match(page, /english\.state === "checks"\) return `英語版: \$\{english\.kept\.length\}か所が数字・銘柄の確認に通らず、もう一度頼んでも直りませんでした。英語の読者には日本語を表示します。/);
  assert.doesNotMatch(page, /同じ日本語では自動でやり直しません/);
});

test("the English comparison labels (Forecast, Previous) get a column wide enough that the bar does not run over them (display audit, Dec 7)", () => {
  const view = read("app/research/weekly/issues.tsx"), css = read("app/research/weekly/issues.module.css");
  assert.match(view, /\$\{ja \? "" : styles\.cmpEn\}/);
  assert.match(css, /\.cmpRow\.cmpEn\{grid-template-columns:64px minmax\(0,1fr\) auto\}/);
  assert.match(css, /\.cmpRow\{display:grid;grid-template-columns:40px /, "the Japanese column is unchanged");
});
