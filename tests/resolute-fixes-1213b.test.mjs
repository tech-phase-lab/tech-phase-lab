// RESOLUTE owner fixes (Dec 13): rulebook icon R upright, wallpaper hint removed and real saving on phones, the video language follows
// the page, question notes break between phrases, similar days fit their boxes and never list a day less than a month ago.
import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { similarDays } from "../lib/resolute/similar-days.ts";
import { phraseChunks } from "../lib/research/phrase-breaks.ts";

const read = path => readFileSync(new URL(path, import.meta.url), "utf8");
function series(start, n, fn) {
  const out = []; const d = new Date(`${start}T00:00:00Z`);
  for (let i = 0; out.length < n; d.setUTCDate(d.getUTCDate() + 1)) { if ([0, 6].includes(d.getUTCDay())) continue; out.push({ date: d.toISOString().slice(0, 10), close: fn(i++) }); }
  return out;
}

test("rulebook icon: only the diamond is turned, the R stays upright", () => {
  const css = read("../app/resolute/home/reference.module.css");
  const rule = css.match(/\.picBook i \{[^}]*\}/)[0];
  assert.doesNotMatch(rule, /rotate/);
  assert.match(css, /\.picBook i::before \{[^}]*border:1px solid var\(--gold\);[^}]*transform:rotate\(45deg\);/);
});

test("wallpaper: no sentence under the save button; the PNG is shared as a file where possible, downloaded otherwise", () => {
  const screen = read("../app/resolute/wall/screen.tsx");
  assert.doesNotMatch(screen, /ロック画面の壁紙に設定してください|Set the saved image as your lock screen wallpaper|fullHint/);
  assert.match(screen, /navigator\.canShare\(\{files:\[f\]\}\)/);
  assert.match(screen, /navigator\.share\(\{files:\[f\]\}\)/);
  assert.match(screen, /new File\(\[blob\],'RESOLUTE-rules\.png',\{type:'image\/png'\}\)/);
  // The share runs inside the tap: save() uses the PNG made before it, never an async toBlob first.
  const save = screen.slice(screen.indexOf("function save()"), screen.indexOf("const rules="));
  assert.doesNotMatch(save, /toBlob/);
});

test("tonight: no video language buttons; the video follows the page language", () => {
  const screen = read("../app/resolute/tonight/screen.tsx");
  assert.doesNotMatch(screen, /setVideoLanguage|'日本語':'English'|動画の言語/);
  assert.match(screen, /language=locale,video=TONIGHT_VIDEOS\[videoIndex\]\[language\]/);
  assert.match(screen, /今夜はこの1本を選んでいます/);
});

test("tonight questions: notes and questions break between phrases (no one-character last line)", () => {
  const screen = read("../app/resolute/tonight/screen.tsx");
  assert.match(screen, /<Phrases text=\{q\.note\[locale\]\}\/>/);
  assert.match(screen, /<Phrases text=\{q\.ask\[locale\]\}\/>/);
  const chunks = phraseChunks("許容できる下落は、投資額の−30%と決めています");
  assert.equal(chunks.join(""), "許容できる下落は、投資額の−30%と決めています");
  assert.ok([...chunks.at(-1)].length >= 4);
});

test("similar days: the three boxes stack on a phone without shrinking; no 「まだ1か月たっていない」 row", () => {
  const css = read("../app/resolute/tonight/reference.module.css");
  const phone = css.match(/@media\(max-width:600px\)\{[^\n]*\}/)[0];
  assert.match(phone, /\.tiles\{grid-template-columns:minmax\(0,1fr\)/);
  assert.doesNotMatch(phone, /\.tile b\{font-size/);
  const screen = read("../app/resolute/tonight/screen.tsx");
  assert.doesNotMatch(screen, /まだ1か月たっていない|Less than a month ago/);
  assert.match(screen, /h\.recent\.filter\(d=>d\.monthAfterPercent!==null\)/);
  assert.match(screen, /:drops\?<BigDrops drops=\{drops\} locale=\{locale\} index=\{index\}\/>:null\}/);
});

test("similar days (up night): the list holds only days with a month after them", () => {
  // Similar +5% days early on and twice in the last weeks; tonight +5%.
  const closes = Array(2700).fill(100);
  closes[1500] = 105; for (let i = 1501; i < 2690; i++) closes[i] = 105;
  closes[2690] = 110.25; for (let i = 2691; i < 2699; i++) closes[i] = 110.25; closes[2695] = 115.76; closes[2696] = 110.25;
  closes[2699] = closes[2698] * 1.05;
  const levels = series("2016-01-04", 2700, i => closes[i]);
  const h = similarDays(levels, levels.at(-1).date);
  assert.equal(h.direction, "up");
  assert.ok(h.count >= 3);
  assert.ok(h.recent.length >= 1);
  assert.ok(h.recent.every(d => d.monthAfterPercent !== null));
  assert.equal(h.recent[0].date, levels[1500].date);
});
