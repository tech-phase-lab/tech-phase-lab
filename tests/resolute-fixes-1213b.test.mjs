// RESOLUTE owner fixes (Dec 13): rulebook icon R upright, wallpaper hint removed and real saving on phones, the video language follows
// the page, question notes break between phrases, similar days fit their boxes and never list a day less than a month ago.
import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { similarDays } from "../lib/resolute/similar-days.ts";
import { similarCardShown, similarUpCounts, tonightFacts } from "../lib/resolute/tonight.ts";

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
  assert.doesNotMatch(screen, /今夜はこの1本を選んでいます/, "owner order Dec 13: the self-added label is gone");
});

test("tonight questions: notes and questions break between phrases (no one-character last line)", () => {
  const screen = read("../app/resolute/tonight/screen.tsx");
  assert.match(screen, /<Phrases text=\{q\.note\[locale\]\}\/>/);
  assert.match(screen, /<Phrases text=\{q\.ask\[locale\]\}\/>/);
});

test("similar days: the three boxes stack on a phone without shrinking; no 「まだ1か月たっていない」 row", () => {
  const css = read("../app/resolute/tonight/reference.module.css");
  const phone = css.match(/@media\(max-width:600px\)\{[^\n]*\}/)[0];
  assert.match(phone, /\.tiles\{grid-template-columns:minmax\(0,1fr\)/);
  assert.doesNotMatch(phone, /\.tile b\{font-size/);
  const screen = read("../app/resolute/tonight/screen.tsx");
  assert.doesNotMatch(screen, /まだ1か月たっていない|Less than a month ago/);
  assert.match(screen, /h\.recent\.filter\(d=>d\.monthAfterPercent!==null\)/);
  assert.match(screen, /:drops\?<BigDrops drops=\{drops\} locale=\{locale\}\/>:null\}/);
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

test("question notes (owner pack Dec 13 §3): the Japanese notes end without 「と決めています」; English unchanged", () => {
  const facts = tonightFacts({ direction: "down", index: "nas100", movePct: -3, plan: { tolerancePct: 30, perStockCapPct: 10, reserveMonths: 6, buyLines: [] }, settings: null });
  const note = id => facts.notes.find(n => n.id === id);
  assert.deepEqual(note("tolerance"), { id: "tolerance", ja: "許容できる下落は、投資額の−30%", en: "Your loss limit is −30% of your investments" });
  assert.deepEqual(note("cap"), { id: "cap", ja: "1銘柄は投資額の10%まで", en: "You keep each stock to 10% of your investments" });
  assert.deepEqual(note("reserve"), { id: "reserve", ja: "生活費の現金は6か月分残す", en: "You keep 6 months of living costs in cash" });
});

test("similar days card (owner pack Dec 13 §2): hidden under a 2.0% move either way, shown at exactly 2.0, first open and not-ready unchanged", () => {
  assert.equal(similarCardShown({ changePercent: 1.99 }, false), false);
  assert.equal(similarCardShown({ changePercent: -1.5 }, false), false);
  assert.equal(similarCardShown({ changePercent: 2 }, false), true);
  assert.equal(similarCardShown({ changePercent: -2 }, false), true);
  assert.equal(similarCardShown({ changePercent: 0.4 }, true), true, "first open: the past big falls");
  assert.equal(similarCardShown(null, false), true, "no history yet: the not-ready line");
  const screen = read("../app/resolute/tonight/screen.tsx"), css = read("../app/resolute/tonight/reference.module.css");
  assert.match(screen, /const similarPanel=similarShown\?<section/);
  assert.match(screen, /\$\{s\.grid\} \$\{similarShown\?'':s\.three\}/);
  assert.match(css, /\.pc \.three > :last-child \{ grid-column:1 \/ -1; \}/);
});

test("similar days, up night (owner pack Dec 13 §1): the first tile is monthCount, the third the days lower a month later; 「最近の似た日」 above the list", () => {
  assert.deepEqual(similarUpCounts({ count: 812, monthCount: 798, higherAfterMonth: 563 }), { similar: 798, higher: 563, lower: 235 });
  const screen = read("../app/resolute/tonight/screen.tsx"), css = read("../app/resolute/tonight/reference.module.css");
  assert.match(screen, /\[en\?'Similar days':'似た日',en\?`\$\{up\.similar\}`:`\$\{up\.similar\}回`\]/);
  assert.match(screen, /\[en\?'Lower a month later':'1か月後に下がった',en\?`\$\{up\.lower\}`:`\$\{up\.lower\}回`\]/);
  assert.doesNotMatch(screen, /その後1か月の動き|The month after/);
  assert.match(screen, /rows\.length&&!down\?<p className=\{s\.recentHead\}>\{en\?'Recent similar days':'最近の似た日'\}<\/p>:null/);
  assert.match(css, /\.recentHead \{ margin:0 0 -6px; font-size:12px; color:var\(--sub\); \}/);
});
