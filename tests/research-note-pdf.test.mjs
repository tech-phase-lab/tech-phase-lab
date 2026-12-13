// Research Note PDF (owner, Dec 2): the new article shape with marks, stamps and sticky notes; mint head; page choice from two pages.
import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import { readFileSync } from "node:fs";
import test from "node:test";
import { createNotebookPdf } from "../lib/research/notebook-pdf.ts";
import { extractNotebookPdfPages } from "../lib/research/notebook-pdf-page.ts";

const base = "node_modules/@fontsource/noto-sans-jp/";
const css = await readFile(base + "400.css", "utf8");
const manifest = [...css.matchAll(/@font-face\s*\{([^}]+)\}/g)].map(([, block]) => ({
  file: block.match(/url\(\.\/files\/([^)]*\.woff)\)/)[1],
  ranges: block.match(/unicode-range:\s*([^;]+)/)[1].split(",").map(value => { const [a, b] = value.trim().replace(/^U\+/, "").split("-"); return [parseInt(a, 16), parseInt(b ?? a, 16)]; }),
}));
const load = file => readFile(base + "files/" + file);
const read = path => readFileSync(new URL(path, import.meta.url), "utf8");

async function pageTexts(bytes) {
  const { getDocument } = await import("pdfjs-dist/legacy/build/pdf.mjs");
  const loading = getDocument({ data: new Uint8Array(bytes), useWasm: false, disableFontFace: true });
  try {
    const pdf = await loading.promise;
    const texts = [];
    for (let n = 1; n <= pdf.numPages; n++) texts.push((await (await pdf.getPage(n)).getTextContent()).items.map(item => item.str).join("").replaceAll(" ", ""));
    return texts;
  } finally { await loading.destroy(); }
}

const article = [
  { kind: "head", runs: [{ text: "Marvell（MRVL）・公式発表" }, { text: "・2026年11月1日" }] },
  { kind: "title", runs: [{ text: "マーベル、Lumentumを株式交換で買収することで合意" }] },
  { kind: "stamps", runs: [], stamps: [{ label: "気になる", color: "#2f9e78" }, { label: "なるほど", color: "#d2588f" }] },
  { kind: "heading", runs: [{ text: "何が発表されたか" }] },
  { runs: [{ text: "マーベルが" }, { text: "光通信部品のLumentumを買収", marks: [{ id: "h", kind: "highlight", color: "#e9cc61" }] }, { text: "することで合意しました。" }] },
  { kind: "sticky", runs: [{ text: "株式で払うなら、今の株主の取り分は少し薄まる？次の決算で確認する" }], day: "12/2 のメモ" },
  { kind: "heading", runs: [{ text: "数字" }] },
  { runs: [{ text: "支払い方法：全株式交換" }, { text: "　" }, { text: "完了の目標：" }, { text: "2027年末", marks: [{ id: "b", kind: "box", color: "#f28fb8" }] }, { text: "まで" }], size: 11.5 },
  { kind: "heading", runs: [{ text: "投資家にとって大事な点" }] },
  { runs: [{ text: "マーベルの売上の84%はすでにデータセンター向けです。" }] },
];

test("the printed article: one head line, the headline, stamps, mint headings, marks, a sticky with its day, and the foot with the original's site", async () => {
  const bytes = await createNotebookPdf(article, "Marvell", manifest, load, "ja", new Date("2026-12-02T03:00:00Z"), undefined, "investor.marvell.com");
  const [page] = await pageTexts(bytes);
  for (const expected of ["TECHPHASERESEARCH", "保存日2026.12.02", "Marvell（MRVL）・公式発表・2026年11月1日", "気になる", "なるほど", "何が発表されたか", "数字", "投資家にとって大事な点",
    "株式で払うなら", "12/2のメモ", "支払い方法：全株式交換", "techphase.app", "元の発表：investor.marvell.com", "1/1"]) assert.ok(page.includes(expected), expected);
  for (const gone of ["RESEARCHNOTE", "v1", "分析の前提となるデータ", "MEMO"]) assert.ok(!page.includes(gone), gone);
});

test("the running head is mint, never gold", () => {
  const source = read("../lib/research/notebook-pdf.ts");
  assert.match(source, /MINT = "#3fd6a5", MINT_INK = "#2f9e78"/);
  assert.match(source, /thickness: 1\.5, color: ink\(MINT\)/);
  assert.doesNotMatch(source, /GOLD|#c8a85a|#6b5a2e/);
  assert.match(source, /"#3ccf9e": \{ line: "#2fae84"/);
  assert.match(source, /"#f28fb8": \{ line: "#e0679a"/);
});

test("with two or more pages only the chosen pages are saved", async () => {
  const long = [...article, ...Array.from({ length: 24 }, (_, i) => ({ runs: [{ text: `段落${i + 1}。マーベルの売上の84%はすでにデータセンター向けです。買収が終わるまでは別々の会社です。` }] }))];
  const bytes = await createNotebookPdf(long, "Long", manifest, load, "ja", new Date("2026-12-02T03:00:00Z"), undefined, "investor.marvell.com");
  const pages = await pageTexts(bytes);
  assert.ok(pages.length >= 2, `${pages.length} pages`);
  const second = await extractNotebookPdfPages(bytes.buffer.slice(bytes.byteOffset, bytes.byteOffset + bytes.byteLength), [2]);
  const kept = await pageTexts(second);
  assert.equal(kept.length, 1);
  assert.equal(kept[0], pages[1]);
  await assert.rejects(extractNotebookPdfPages(bytes.buffer.slice(bytes.byteOffset, bytes.byteOffset + bytes.byteLength), []));
});

test("the preview bar: × 閉じる, ページを選択 only from two pages (all checked at first), a mint 保存, the count and the empty-choice guard", () => {
  const preview = read("../app/research/notebook-pdf-preview.tsx");
  const styles = read("../app/research/notebook-pdf-preview.module.css");
  assert.match(preview, /\{total >= 2 \? <button className=\{styles\.selectPages\}/);
  assert.match(preview, /setSelecting\(!selecting\); changePages\(selecting \? null : allPages\);/);
  assert.match(preview, /`\$\{total\}ページ中\$\{pageNumbers\?\.length \?\? 0\}ページ`/);
  assert.match(preview, /if \(selecting && !pageNumbers\?\.length\) \{ setNoPages\(true\); return; \}/);
  assert.ok(preview.includes('t("保存するページを選んでください", "Choose the pages to save")'));
  assert.match(preview, /role="checkbox"/);
  assert.match(preview, /t\("閉じる", "Close"\)/);
  assert.match(styles, /\.header \.save \{ color:#05281d; background:linear-gradient\(135deg,#9fe8c8,#5fcca2\)/);
  assert.match(styles, /\.pageCheck \{ position:absolute; top:6px; right:6px;/);
  assert.doesNotMatch(styles, /#f5d361/);
});

test("the walker prints the chosen stamps, the numbers on one line and sticky notes in place, and names the original's site", () => {
  const walker = read("../lib/research/notebook-pdf-browser.ts");
  assert.match(walker, /button\[aria-pressed="true"\]/);
  assert.match(walker, /blocks\.push\(\{ kind: "sticky"/);
  assert.match(walker, /new URL\(original\)\.hostname/);
  assert.match(walker, /if \(layout === "original"\) return;/);
});

// Owner, Dec 14: page 1 ended 「…量子コンピューティング事業」 and page 2 began 「への貢献が増大する可能性がある。」. A page now breaks between
// paragraphs, a paragraph longer than a page only at a sentence end, and a heading never stays alone at the foot of a page.
test("sentence ends: 。 and full stops before a space, not decimals or abbreviations", async () => {
  const { sentenceEnds, cutRuns } = await import("../lib/research/notebook-pdf.ts");
  const ja = "売上は3.5倍。会社は「確認した。」と述べた。最後の文。";
  assert.deepEqual(sentenceEnds(ja).map(end => ja.slice(0, end)), ["売上は3.5倍。", "売上は3.5倍。会社は「確認した。」と述べた。"]);
  const en = "Revenue rose 30.8% in the U.S. market. Nvidia Inc. said \"so.\" The end.";
  assert.deepEqual(sentenceEnds(en).map(end => en.slice(0, end)), ["Revenue rose 30.8% in the U.S. market.", "Revenue rose 30.8% in the U.S. market. Nvidia Inc. said \"so.\""]);
  const marks = [{ id: "h", kind: "highlight", color: "#e9cc61" }];
  assert.deepEqual(cutRuns([{ text: "One. Tw", marks }, { text: "o." }], 4), [[{ text: "One.", marks }], [{ text: "Tw", marks }, { text: "o." }]]);
});

for (const lang of ["ja", "en"]) test(`no page breaks inside a sentence or leaves a heading alone (${lang})`, async () => {
  const s = lang === "ja"
    ? ["今回の計算機は量子と古典の計算をつなぐ部分を担うもので、量子の開発が進むほど同社の機器が使われる構図になる。", "ただし売上の規模や価格は本文に示されておらず、量子コンピューティング事業への貢献が増大する可能性がある。", "次の決算で量子向けの売上が別に示されるかを確かめたい。"]
    : ["The new system connects quantum and classical computing, so the company's hardware is used more as quantum development advances.", "The release gives no revenue or price, and the contribution to the quantum computing business may grow.", "The next thing to check is whether results show quantum revenue separately."];
  const paragraph = n => Array.from({ length: n }, (_, i) => s[i % 3]).join(lang === "ja" ? "" : " ");
  const blocks = [{ kind: "head", runs: [{ text: "NVIDIA (NVDA)" }] }, { kind: "title", runs: [{ text: "Groq 3 LPX" }] }];
  for (const [i, n] of [3, 5, 2, 4, 6, 1, 30, 3, 4].entries()) {
    if (i % 3 === 0) blocks.push({ kind: "heading", runs: [{ text: `HEADING${i}` }] });
    blocks.push({ runs: [{ text: paragraph(n) }] });
  }
  const bytes = await createNotebookPdf(blocks, "Breaks", manifest, load, lang, new Date("2026-12-14T03:00:00Z"), undefined, "nvidianews.nvidia.com");
  const pages = (await pageTexts(bytes)).map(page => page.split("TECHPHASERESEARCH")[0]);
  assert.ok(pages.length >= 3, `${pages.length} pages`);
  for (const page of pages) {
    assert.match(page, /[。.!?]$/, `page ends inside a sentence: …${page.slice(-30)}`);
    assert.doesNotMatch(page, /HEADING\d+$/);
  }
  // Nothing is cut: the pages together hold every block's text in order.
  assert.equal(pages.join(""), blocks.map(block => block.runs.map(run => run.text).join("")).join("").replaceAll(" ", ""));
  // The paragraph longer than a page is cut at a sentence end, so the next page begins with a whole sentence.
  for (const page of pages.slice(1)) assert.ok(s.some(sentence => page.startsWith(sentence.replaceAll(" ", ""))) || /^HEADING\d+/.test(page), page.slice(0, 30));
});
