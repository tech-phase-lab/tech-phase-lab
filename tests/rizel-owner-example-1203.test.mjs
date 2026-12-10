import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { redoLineIssues, EXAMPLE_COPY, BLAND_PHRASES, STANCE } from "../lib/resolute/shock-redo.ts";

const facts = { title: "10年債利回りが5%超で推移、雇用統計を見据え", summary: "米国債利回りは水曜日に上昇した。10年債利回りは5%を上回って推移した", measured: [] };

test("the owner's Dec 3 line is the model: its stance is recognised and 冷静に alone is no longer bland", () => {
  assert.ok(STANCE.test("自分のルールを見返して、冷静に対処しましょう。"));
  assert.equal(BLAND_PHRASES.test("冷静に対処しましょう"), false);
  assert.ok(BLAND_PHRASES.test("冷静にいきましょう。"));
  // Dec 10 (shock-rebuild-1210 §7): the prompt now shows the owner's eight line types; the owner's own approved lines are given as
  // "ownerExamples" (their voice, never their words).
  const prompt = readFileSync(new URL("../services/resolute-api/shock-redo.mjs", import.meta.url), "utf8");
  assert.match(prompt, /ownerExamples/);
  assert.match(prompt, /never copy an example sentence/);
});

test("a drafted line that copies an example's phrase is sent back (owner: 同じ内容にならないように)", () => {
  assert.ok(EXAMPLE_COPY.test("自分のルールを見返して、冷静に対処しましょう。"));
  const codes = redoLineIssues({ ja: "金利上昇で10年債が重し。自分のルールを見返して、冷静に対処しましょう。" }, facts);
  assert.ok(codes.includes("copy-example"), codes.join(","));
});
