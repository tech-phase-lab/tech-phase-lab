// Owner report of Dec 17 (iPhone, English view): Theme Ranking mixed one-line and two-line rows, and the IREN card's
// "Excl. prepayments" pill wrapped inside itself in Financial Radar. No smaller font and no tighter letter spacing (詰め込み禁止).
import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { GROUPS, THEMES } from "../lib/research/theme-definitions.ts";

const read = path => readFileSync(new URL(`../${path}`, import.meta.url), "utf8");

test("Theme Ranking EN: short sector badges; the wheel keeps the full genre names", () => {
  assert.deepEqual(Object.fromEntries(GROUPS.map(group => [group.id, group.tag])), {
    tech: "Technology", resources: "Energy", finance: "Financials", health: "Healthcare",
    consumer: "Consumer", defensive: "High dividend", industrials: "Industrials",
  });
  assert.deepEqual(GROUPS.map(group => group.en), ["Technology", "Energy & natural resources", "Financials", "Healthcare & biotech", "Consumer & retail", "High dividend", "Industrials & defense"]);
  for (const group of GROUPS) assert.ok(group.tag.length <= 13 && !group.tag.includes("&"), group.tag);
  for (const theme of THEMES) assert.ok(GROUPS.some(group => group.id === theme.group), theme.id);
  for (const path of ["app/research/themes/screen.tsx", "app/research/pro-experience/samples/theme-ranking.tsx"]) {
    const source = read(path);
    assert.match(source, /tag: ja \? groupOf\((row|item)\.group\)\?\.ja : groupOf\(\1\.group\)\?\.tag/, path);
    assert.doesNotMatch(source, /groupOf\((row|item)\.group\)\?\.en/, path);
  }
});

test("Theme Ranking EN: every row has the same shape, the badge on the line under the name; Japanese unchanged", () => {
  const parts = read("app/research/themes/parts.tsx"), css = read("app/research/themes/themes.module.css");
  assert.match(parts, /\$\{row\.tag && !ja \? styles\.whoStacked : ""\}/);
  assert.match(css, /\.whoStacked \{ flex-direction:column; align-items:flex-start; \}/);
  // No squeezing: the name and badge sizes stay as they were.
  assert.match(css, /\.who strong \{ color:#f2f0ea; font:700 16px\/1\.35 /);
  assert.match(css, /\.tag \{ padding:2px 9px; [^}]*font:500 12px\/1\.4 [^}]*white-space:nowrap; \}/);
  assert.doesNotMatch(css, /\.whoStacked[^}]*(font|letter-spacing)/);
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
