import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { parseCompanyWire } from "../lib/research/company-wire.ts";
import { topicCards } from "../lib/research/topics.ts";
import { INSIDER_FILING, isNotNews } from "../lib/research/wire-stories.ts";

// Audit Dec 8 (A1-A3): the Tesla-SpaceX card of 注目トピック, invisible characters in headlines, insiders' share filings on ハイテク速報.
const read = path => readFileSync(new URL(path, import.meta.url), "utf8");
const now = Date.parse("2026-12-07T20:00:00Z");
const iso = minutes => new Date(now - minutes * 60_000).toISOString();
const row = (id, titleEn, titleJa, minutes, extra = {}) => ({ id, titleEn, titleJa, shortJa: null, publisher: "Bloomberg Technology", origin: "third-party",
  url: `https://news.example/${id}`, publishedAt: iso(minutes), source: "stocknews", eventKey: "ca1ea8a0d015921443968f71fc14369a", ...extra });

test("A1: a card of several reports is the same article on the Japanese and the English page", () => {
  const wire = parseCompanyWire({ ok: true, items: { TSLA: [
    row("c66e", "Tesla-SpaceX Merger Collapses, Nvidia Crisis Deepens", "テスラとスペースXの合併交渉決裂、エヌビディアの危機深刻化", 22,
      { summaryEn: "Bloomberg's Ed Ludlow breaks down the collapse of merger talks.", summaryJa: "ブルームバーグのエド・ラドロー氏が合併交渉決裂の要因を解説。" }),
    // Its Japanese summary failed its checks: it has the English one only.
    row("e5de", "Tesla-SpaceX Merger May Not Be Dead Yet: William Blair", "テスラとスペースXの合併はまだ終わっていない可能性：ウィリアム・ブレア", 27,
      { summaryEn: "William Blair analyst Louie DiPalma says negotiations could resume." }),
  ] } }, { topics: true }).items;
  const [ja] = topicCards(null, wire, "ja"), [en] = topicCards(null, wire, "en");
  assert.equal(ja.id, en.id);
  assert.equal(en.title, "Tesla-SpaceX Merger May Not Be Dead Yet: William Blair");
  assert.equal(ja.title, "テスラとスペースXの合併はまだ終わっていない可能性：ウィリアム・ブレア");
  assert.ok(!ja.summary?.includes("ラドロー"), "never another article's summary");
});

test("A2: invisible characters are removed from every headline field", () => {
  const items = parseCompanyWire({ ok: true, items: { SNDK: [{ id: "a1", titleEn: "Sa⁠nDisk​ jumps﻿", titleJa: "サ⁠ン⁠デ⁠ィ⁠ス⁠ク株が上昇",
    shortJa: "サ⁠ンディスク株上昇", shortEn: "Sa‍nDisk up", publisher: "Reu‎ters", origin: "third-party", url: "https://news.example/a1",
    publishedAt: iso(5), summaryEn: "Text⁡.", summaryJa: "要約⁤。" }] } }).items;
  const item = items.SNDK[0];
  assert.deepEqual([item.titleEn, item.titleJa, item.shortJa, item.shortEn, item.publisher, item.summaryEn, item.summaryJa],
    ["SanDisk jumps", "サンディスク株が上昇", "サンディスク株上昇", "SanDisk up", "Reuters", "Text.", "要約。"]);
});

test("A3: insiders' share filings are not ハイテク速報, in English or Japanese; the same pattern as the monitor's", () => {
  for (const title of ["Form 4 Sandisk Corp For: Dec 03 Filed by: Goeckeler David",
    "Form 4 SanDisk Corporation: Alper Ilkbahar (EVP & Chief Technology Officer) For: 3 December",
    "SanDisk Chief Legal Officer Donates 9,448 Shares to Charitable Fund", "SanDisk CTO Alper Ilkbahar Has 6,486 Shares Withheld for Taxes"]) {
    assert.ok(INSIDER_FILING.test(title), title);
    assert.ok(isNotNews(title), title);
  }
  for (const title of ["サンディスク、フォーム4提出：12月3日、ゴーケラー・デイビッドによる", "法務責任者が9448株を慈善基金に寄付"]) assert.ok(isNotNews(title), title);
  for (const title of ["Palantir CEO Alexander Karp Sold $75.12 Million in Shares", "Sandisk stock jumps 4% on new form factor"]) assert.ok(!INSIDER_FILING.test(title), title);
  const python = read("../scripts/research/company_wire.py");
  const block = python.match(/INSIDER_FILING_EN = \(\n([\s\S]*?)\n\)/)[1];
  assert.equal([...block.matchAll(/r'((?:[^'\\]|\\.)*)'/g)].map(match => match[1]).join(""), INSIDER_FILING.source.replaceAll("\\/", "/"));
  assert.match(python, /\n    \(INSIDER_FILING_EN, re\.I\),\n/);
});
