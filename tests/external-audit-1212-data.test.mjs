// External audit packs of Dec 11–12: relationship-map data and Japanese company names (FREE F24, PRO P20–P22, P39).
import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";

const read = path => readFileSync(new URL(path, import.meta.url), "utf8");

test("F24, P20, P21, P22, P39: relationship-map and name data", () => {
  const nvda = read("../data/chain/NVDA.json");
  assert.ok(!nvda.includes('"text_en": "Invested $'), "who invested is named");
  assert.equal(nvda.split("NVIDIA invested $").length - 1, 5);
  const crwv = read("../data/chain/CRWV.json");
  assert.ok(crwv.includes('"ja": "競合(公式資料で確認)"'));
  for (const file of ["CRWV", "IREN", "APH", "CRDO"]) {
    const text = read(`../data/chain/${file}.json`);
    assert.ok(!text.includes("つなぎ型タームローン"), file);
    assert.ok(!text.includes("競合の1社を成す"), file);
    JSON.parse(text);
  }
  for (const file of ["../lib/research/japanese-company-names.json", "../lib/research/value-check-universe.json"]) {
    const text = read(file);
    assert.ok(!text.includes("タイラ―"), file);
    assert.ok(text.includes("タイラー・テクノロジーズ"), file);
  }
});
