import test from "node:test";
import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import { extractJson, normalizeParsed, reconcile, PARSE_PROMPT } from "../lib/portfolio/parse.ts";
import { canonicalTicker, providerTickers } from "../lib/portfolio/symbols.ts";
import { tickerForJapaneseName } from "../lib/research/stock-search.ts";
import { CASES, check } from "./fixtures/portfolio-us-cases.mjs";

// Owner, Dec 9: 「米国株の資産管理、ちゃんと読み取れるのか、いろいろと試してほしい」. Every recorded-shape answer for a synthetic broker screen
// (tests/fixtures/portfolio-us-cases.mjs) goes through the same steps as the screenshot route: extractJson → normalizeParsed → reconcile.
for (const c of CASES) {
  test(`US holdings import ${c.id}: ${c.title}`, () => {
    const parsed = normalizeParsed(extractJson(c.response));
    assert.deepEqual(check(parsed, reconcile(parsed), c.expect), []);
  });
}

test("tickers are brought to the one form the site and the price provider use", () => {
  for (const [raw, want] of [["BRK.B", "BRK.B"], ["BRK-B", "BRK.B"], ["BRK/B", "BRK.B"], ["brk b", "BRK.B"], ["ＢＲＫ．Ｂ", "BRK.B"], ["NVDA.US", "NVDA"], ["NASDAQ:AMD", "AMD"],
    ["NYSE Arca: VOO", "VOO"], ["TSLA US", "TSLA"], ["TSM (NYSE)", "TSM"], [" soxl ", "SOXL"], ["USD", "USD"], ["BAC-P", "BAC-P"]]) assert.equal(canonicalTicker(raw), want, raw);
  for (const raw of ["7203", "エヌビディア", "", "BRK/P", null, 5]) assert.equal(canonicalTicker(raw), null, String(raw));
});

test("a Japanese company name gives a ticker only when exactly one company has that name", () => {
  assert.equal(tickerForJapaneseName("エヌビディア"), "NVDA");
  assert.equal(tickerForJapaneseName("マイクロン・テクノロジー"), "MU");
  assert.equal(tickerForJapaneseName("えぬびでぃあ"), "NVDA", "hiragana is read as katakana");
  assert.equal(tickerForJapaneseName("台湾積体電路製造 ADR"), "TSM");
  assert.equal(tickerForJapaneseName("ナントカ・ホールディングス"), null);
  assert.equal(tickerForJapaneseName("エヌ"), null, "a part of a name is not a match");
  assert.equal(tickerForJapaneseName(""), null);
});

test("a held BRK-B (typed in from the stock search, the SEC's dash) is priced and split-checked as the provider's BRK.B", async () => {
  const { asked, back } = providerTickers(["BRK-B", "NVDA", "BRK.B"]);
  assert.deepEqual(asked, ["BRK.B", "NVDA"]);
  assert.deepEqual(back({ "BRK.B": 1, NVDA: 2 }), { "BRK-B": 1, NVDA: 2, "BRK.B": 1 });
  assert.deepEqual(back({ NVDA: 2 }), { NVDA: 2 });
  for (const path of ["../app/api/research/portfolio/quotes/route.ts", "../app/api/research/portfolio/splits/route.ts"]) {
    const route = await readFile(new URL(path, import.meta.url), "utf8");
    assert.match(route, /const \{ asked, back \} = providerTickers\(tickers\)/, path);
    assert.doesNotMatch(route, /load(Quotes|Splits)\(tickers\)/, path);
  }
});

test("the reading prompt asks for the account, leaves out total and money rows, and keeps a name-only row's ticker empty", () => {
  assert.match(PARSE_PROMPT, /"account":"特定"/);
  assert.match(PARSE_PROMPT, /合計・小計の行、ドルの預り金や買付余力などのお金の行は入れない/);
  assert.match(PARSE_PROMPT, /会社名だけのときは、ticker を null にして name に会社名を入れる/);
});

test("chatter with a bracket before the JSON object still finds the object", () => {
  assert.deepEqual(extractJson('結果[1]: {"holdings":[{"ticker":"NVDA"}]}'), { holdings: [{ ticker: "NVDA" }] });
  assert.deepEqual(extractJson('[{"ticker":"NVDA"}]'), { holdings: [{ ticker: "NVDA" }] });
});
