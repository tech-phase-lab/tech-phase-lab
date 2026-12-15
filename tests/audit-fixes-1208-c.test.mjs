import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { phraseChunks, MIN_LAST } from "../lib/research/phrase-breaks.ts";

const read = path => readFileSync(new URL(`../${path}`, import.meta.url), "utf8");

// §C1: short lines break between phrases and never leave 1-3 characters alone at the end.
test("§C1 phrase chunks: no break inside a word, no last line of 1-3 characters", () => {
  assert.deepEqual(phraseChunks("スマホとパソコンの両方で利用できますか？"), ["スマホと", "パソコンの", "両方で", "利用できますか？"]);
  assert.deepEqual(phraseChunks("暴落の夜も急騰の夜もルールへ戻る").at(-1), "ルールへ戻る");
  assert.deepEqual(phraseChunks("米商務省がAI半導体の対中規制を拡大へ").at(-1), "対中規制を拡大へ");
  assert.deepEqual(phraseChunks("やや冷えている"), ["やや", "冷えている"]);
  assert.equal(phraseChunks("エヌビディア、決算提出の遅れ観測で株価急落").at(-1), "株価急落");
  assert.equal(phraseChunks("中国規制でAI株安").at(-1), "AI株安");
  assert.deepEqual(phraseChunks("Slightly cool"), ["Slightly cool"]);
  for (const text of ["検証してみましょう。", "1回だけ届きます。", "整理します。", "か？", "る"]) {
    const chunks = phraseChunks(`これは長い説明の文で、${text}`);
    assert.ok([...chunks.at(-1)].length >= MIN_LAST, text);
    assert.equal(chunks.join(""), `これは長い説明の文で、${text}`);
  }
  // No ellipsis, nowrap only on the short last chunk, none of the wrapping the owner removed (pack pc-home-wrap-1204).
  const phrases = read("app/research/phrases.tsx");
  assert.doesNotMatch(phrases, /…|auto-phrase|text-wrap/);
  assert.match(phrases, /keepLast = \[\.\.\.last\]\.length <= 10/);
});

test("§C1 the places in the pack use it", () => {
  assert.match(read("app/research/faq/faq.tsx"), /<strong>\{ja \? <Phrases text=\{questionJa\} \/> : questionEn\}<\/strong>/);
  const lp = read("app/resolute/lp/landing.tsx");
  assert.ok(lp.includes('<Phrases text="米商務省がAI半導体の対中規制を拡大へ" />'));
  assert.equal((read("app/resolute/thermometer/screen.tsx").match(/className=\{styles\.gaugeEmpty\}><Phrases/g) ?? []).length, 2);
  assert.doesNotMatch(read("app/resolute/simulation/screen.tsx"), /相場が上下に急変動したら/, "owner order Dec 13: the self-added intro is gone");
  const notes = read("app/resolute/notifications-screen.tsx");
  // Owner order Dec 13: these self-added notes are gone.
  for (const text of ["この通知は、昨日のお知らせについて1回だけ届きます。", "オンにするとお知らせと同じ時間に届きます", "送信されません"]) assert.ok(!notes.includes(text), text);
  assert.ok(notes.includes('tp("通知の配信は準備中です。",'), "the preparing line keeps its phrase breaks");
  assert.ok(read("app/resolute/news/screen.tsx").includes("<Phrases text='気になるニュースを、事実とあなたのルールで整理します。'/>"));
  const shock = read("app/resolute/home/shock-section.tsx");
  // Owner, Dec 15: Shock Gauge titles wrap to the full width (keepTitle), no phrase-only breaks (tests/shock-title-breaks-1215).
  assert.match(shock, /<h3 className=\{s\.cardHead\}>\{keepTitle\(headline\(a,locale,sample\)\)\}<\/h3>/);
  assert.match(read("app/resolute/tonight/reference.module.css"), /^\.pc \.tiles \{ grid-template-columns:minmax\(0,\.8fr\) minmax\(0,\.8fr\) minmax\(max-content,1\.4fr\); \}$/m);
});

// §C2: the PC home's right card is the three-month chart, beside 今日やること at the same height.
test("§C2 PC home: chart card beside 今日やること, the line wraps in its column, the table fits its card", () => {
  const css = read("app/resolute/home/reference.module.css");
  assert.match(read("app/resolute/home/screen.tsx"), /\{today\}<MarketChartCard locale=\{locale\} snapshot=\{thermometerSnapshot\} sample=\{displaySample\} pc\/>/);
  const card = read("app/resolute/home/market-chart-card.tsx");
  assert.match(card, /\{pc\?<div className=\{s\.row\}><h2>\{en\?'Market gauge':'相場の温度計'\}<\/h2><Link className=\{s\.more\} href="\/resolute\/thermometer">\{en\?'Details →':'くわしく →'\}<\/Link><\/div>:null\}/);
  assert.doesNotMatch(card, /NeedleCard/);
  assert.match(css, /^\.todayPc \.todayLine \{ white-space:normal; \}$/m);
  assert.match(css, /^\.pcTop \{[^}]*align-items:stretch/m);
  assert.match(read("app/resolute/features/shock-card.module.css"), /^\.table tbody th \{ white-space:normal; word-break:keep-all; \}$/m);
});

// §C3: the line is uncovered, not drawn with a pathLength dash (which ran out part way wherever the chart was wider than its box).
test("§C3 the chart line reaches the last close at any width", () => {
  const css = read("app/resolute/home/reference.module.css"), card = read("app/resolute/home/market-chart-card.tsx");
  const line = css.match(/^\.chartLine \{([^}]*)\}/m)[1];
  assert.doesNotMatch(line, /stroke-dash/);
  assert.match(line, /clip-path:inset\(-8px calc\(100% \+ 8px\) -8px -8px\)/);
  assert.match(css, /@keyframes draw \{ to \{ clip-path:inset\(-8px -8px -8px -8px\); \} \}/);
  assert.match(css, /\.chartLine \{ clip-path:none; \}/, "reduced motion: the whole line at once");
  assert.doesNotMatch(card, /pathLength/);
});
