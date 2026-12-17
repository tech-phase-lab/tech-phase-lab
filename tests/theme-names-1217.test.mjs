// Owner, Dec 17 (Theme Ranking): 「再エネとかじゃなく、普通にエネルギーって書いても入るでしょ？…金枠もないんだからさ 石油メジャーとかも。全部確認して。」
// 「長すぎて2行にしないようにね」「再生エネルギーでいいんじゃないの」. Clipped names are written out only where the full name was measured to fit
// one line at 360px (the ranking row without a badge, 203px at 16px bold; the theme page title, 286px at 30px). Ids never change.
import test from "node:test";
import assert from "node:assert/strict";
import { THEMES, themeById } from "../lib/research/theme-definitions.ts";

const names = id => { const theme = themeById(id); return [theme.ja, theme.en]; };

test("theme names written out in full (owner, Dec 17)", () => {
  assert.deepEqual(names("solar"), ["太陽光・再生エネルギー", "Solar & renewable energy"]); // the owner's wording, not 再生可能エネルギー
  assert.deepEqual(names("oil-major"), ["石油・ガス大手", "Oil & gas majors"]);
  assert.deepEqual(names("oil-service"), ["油田サービス", "Oilfield services"]);
  assert.deepEqual(names("asset-managers"), ["資産運用・投資ファンド", "Asset managers & PE"]); // "private equity" would wrap at 360px
  assert.deepEqual(names("biotech"), ["バイオテクノロジー", "Biotechnology"]);
  assert.deepEqual(names("utilities"), ["公益事業", "Utilities"]);
  assert.deepEqual(names("chip-equipment"), ["半導体製造装置", "Chipmaking equipment"]);
  assert.deepEqual(names("optical"), ["光・フォトニクス", "Optics & photonics"]);
  assert.deepEqual(names("quantum"), ["量子コンピュータ", "Quantum computing"]);
  assert.deepEqual(names("silver"), ["銀・貴金属", "Silver & precious metals"]);
  assert.deepEqual(names("copper"), ["銅・レアメタル", "Copper & critical metals"]);
  assert.deepEqual(names("nuclear"), ["原子力・ウラン", "Nuclear power & uranium"]);
  assert.deepEqual(names("crypto"), ["暗号資産関連", "Crypto & blockchain"]); // 暗号資産・ブロックチェーン would wrap at 360px
  assert.deepEqual(names("autos"), ["自動車", "Automakers"]);
  assert.deepEqual(names("staples"), ["日用品・食品", "Consumer staples"]);
  // Kept: established terms, or a full form that would wrap at 360px.
  assert.deepEqual(names("gas"), ["天然ガス・LNG", "Natural gas & LNG"]);
  assert.deepEqual(names("reits"), ["REIT", "REITs"]);
  assert.deepEqual(names("infrastructure"), ["建設・インフラ", "Infrastructure"]);
  assert.deepEqual(names("machinery"), ["重工業・機械", "Machinery"]);
  for (const theme of THEMES) assert.doesNotMatch(theme.ja, /再エネ|メジャー|・PE$|^バイオ$|^公益$/, theme.id);
});

test("ids are unchanged and every name stays inside the measured one-line budget", () => {
  assert.equal(THEMES.length, 49);
  assert.equal(new Set(THEMES.map(theme => theme.id)).size, 49);
  for (const id of ["solar", "oil-major", "oil-service", "asset-managers", "biotech", "utilities", "chip-equipment", "optical", "quantum", "silver", "copper", "nuclear", "crypto", "autos", "staples"]) assert.ok(themeById(id), id);
  // The widest names measured at 360px: 177.5px (JA, 11 characters) and 195.6px (EN, "Solar & renewable energy") of 203px.
  for (const theme of THEMES) { assert.ok([...theme.ja].length <= 11, theme.ja); assert.ok(theme.en.length <= 24, theme.en); }
});
