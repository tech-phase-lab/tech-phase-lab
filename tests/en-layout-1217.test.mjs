// Owner report of Dec 17 (iPhone): Theme Ranking mixed one-line and two-line rows (JA and EN; a badge on every row even inside one genre), and the IREN card's
// "Excl. prepayments" pill wrapped inside itself in Financial Radar. No smaller font and no tighter letter spacing (詰め込み禁止).
import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { GROUPS, THEMES, rowTag } from "../lib/research/theme-definitions.ts";

const read = path => readFileSync(new URL(`../${path}`, import.meta.url), "utf8");

test("Theme Ranking: short genre badges, JA and EN; the wheel and the theme page keep the full names (owner, Dec 17)", () => {
  assert.deepEqual(Object.fromEntries(GROUPS.map(group => [group.id, [group.tagJa, group.tag]])), {
    tech: ["ハイテク", "Tech"], resources: ["資源", "Energy"], finance: ["金融", "Financials"], health: ["ヘルスケア", "Health"],
    consumer: ["消費", "Consumer"], defensive: ["高配当", "High dividend"], industrials: ["産業", "Industry"],
  });
  assert.deepEqual(GROUPS.map(group => group.ja), ["ハイテク", "資源・エネルギー", "金融", "ヘルスケア・バイオ", "消費・小売", "高配当", "産業・防衛"]);
  assert.deepEqual(GROUPS.map(group => group.en), ["Technology", "Energy & natural resources", "Financials", "Healthcare & biotech", "Consumer & retail", "High dividend", "Industrials & defense"]);
  for (const group of GROUPS) { assert.ok([...group.tagJa].length <= 5 && !group.tagJa.includes("・"), group.tagJa); assert.ok(group.tag.length <= 13 && !group.tag.includes("&"), group.tag); }
  for (const theme of THEMES) assert.ok(GROUPS.some(group => group.id === theme.group), theme.id);
  // The theme page's badge still names the full genre.
  assert.match(read("app/research/themes/detail.tsx"), /\{ja \? group\.ja : group\.en\}/);
});

test("Theme Ranking: a badge only under すべて / All, in both places that draw the ranking (owner, Dec 17)", () => {
  assert.equal(rowTag("resources", "all", true), "資源");
  assert.equal(rowTag("resources", "all", false), "Energy");
  for (const group of GROUPS) {
    assert.equal(rowTag(group.id, group.id, true), undefined, group.id);
    assert.equal(rowTag(group.id, group.id, false), undefined, group.id);
    assert.equal(rowTag(group.id, "tech", false), undefined, group.id);
  }
  for (const [path, item] of [["app/research/themes/screen.tsx", "row"], ["app/research/pro-experience/samples/theme-ranking.tsx", "item"]]) {
    const source = read(path);
    assert.ok(source.includes(`tag: rowTag(${item}.group, group, ja)`), path);
    assert.doesNotMatch(source, /groupOf\((row|item)\.group\)\?\.(ja|en|tag)/, path);
  }
});

test("Theme Ranking: every row is one line, JA and EN alike, without squeezing (owner, Dec 17: 「全部1行統一」)", () => {
  const parts = read("app/research/themes/parts.tsx"), css = read("app/research/themes/themes.module.css");
  assert.match(parts, /\$\{row\.tag \? styles\.whoOneLine : ""\}/);
  assert.doesNotMatch(parts, /whoStacked|!ja \? styles/);
  assert.doesNotMatch(css, /whoStacked/);
  // One line high (the badge's 22.8px line); a badge that would wrap stays out of view instead of making a second line.
  assert.match(css, /\.whoOneLine \{ height:23px; align-content:flex-start; overflow:hidden; \}/);
  // No squeezing: the name and badge sizes stay as they were.
  assert.match(css, /\.who strong \{ color:#f2f0ea; font:700 16px\/1\.35 /);
  assert.match(css, /\.tag \{ padding:2px 9px; [^}]*font:500 12px\/1\.4 [^}]*white-space:nowrap; \}/);
  assert.doesNotMatch(css, /\.whoOneLine[^}]*(font|letter-spacing)/);
});

test("Financial Radar: the prepayment pill is one short line under Cash margin (owner, Dec 17)", () => {
  const screen = read("app/research/radar/screen.tsx"), css = read("app/research/radar/radar.module.css");
  assert.match(screen, /\{ja \? "前受け金除く" : "Excl\. prepay"\}<\/small>/);
  assert.match(screen, /\{ja \? "前受け金込み" : "Incl\. prepay"\}<\/small>/);
  assert.match(screen, /marked \\"Excl\. prepay\\"/);
  assert.doesNotMatch(screen, /"(Excl|Incl)\. prepayments"/);
  assert.match(css, /\.bar > span \.review \{ margin: 0; width: max-content; max-width: 80px; font-size: 8\.5px; color: #e0c27a; white-space: nowrap; line-height: 1\.35; \}/);
  assert.match(css, /\.bar \{ display: grid; grid-template-columns: 80px minmax\(0, 1fr\) 76px;/);
});
