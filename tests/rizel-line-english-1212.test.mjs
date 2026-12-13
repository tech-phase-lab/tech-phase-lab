// External audit A2 (Dec 12): the English Shock Gauge showed one RIZEL line in Japanese. An English page leaves such a line out.
import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { quoteShown, untranslatedLine } from "../lib/resolute/untranslated.ts";

const read = path => readFileSync(new URL(path, import.meta.url), "utf8");

test("a Japanese line is not shown on the English page; English lines and every Japanese-page line are", () => {
  const ja = "数年先で見るなら、マイクロンのAI向け技術進歩は一日で結論を出す話ではありません。";
  assert.equal(untranslatedLine(ja, "en"), true);
  assert.equal(untranslatedLine(ja, "ja"), false);
  assert.equal(untranslatedLine("Check your allocation against the limits you set.", "en"), false);
  assert.equal(quoteShown({ title: ja, reasons: [] }, "en"), false);
  assert.equal(quoteShown({ title: "Chip stocks rallied today.", reasons: ["Micron rose 6.6%."] }, "en"), true);
  assert.equal(quoteShown({ title: "Chip stocks rallied today.", reasons: ["マイクロンが上昇"] }, "en"), false);
  assert.equal(quoteShown(undefined, "en"), false);
  assert.equal(quoteShown({ title: ja, reasons: ["理由"] }, "ja"), true);
});

test("the home cards, the detail panel and the Shock Gauge page all use the check", () => {
  const home = read("../app/resolute/home/shock-section.tsx");
  assert.match(home, /if\(!quote \|\| !quoteShown\(quote\[locale\],locale\)\)return null;/);
  assert.match(home, /\{quote\?\.\[locale\]\.reasons\.length && quoteShown\(quote\[locale\],locale\)\?<div className=\{s\.panelSay\}>/);
  assert.match(read("../app/resolute/news/screen.tsx"), /\{quote&&quoteShown\(quote\[locale\],locale\)\?<div className=\{s\.say\}>/);
});
