import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";

const read = path => readFileSync(new URL(`../${path}`, import.meta.url), "utf8");

test("calendar IR links point at pages that exist (Marvell and KLA moved their event pages)", () => {
  const coverage = JSON.parse(read("lib/research/calendar-coverage.json"));
  const byTicker = Object.fromEntries(coverage.map(company => [company.ticker, company]));
  assert.equal(byTicker.MRVL.sourceUrl, "https://investor.marvell.com/news-events/ir-calendar");
  assert.equal(byTicker.KLAC.sourceUrl, "https://ir.kla.com/news-events/ir-calendar");
});

test("the Japanese sign-up form does not fall back to Clerk's English password placeholder", () => {
  assert.match(read("app/research/identity-provider.tsx"), /formFieldInputPlaceholder__signUpPassword: jaJP\.formFieldInputPlaceholder__password/);
});

test("a stock name with a very long word is set smaller instead of being cut mid-word", () => {
  const source = read("app/research/price/quote-detail.tsx");
  assert.match(source, /<h1 className=\{longWord\(title\) \? styles\.longName : undefined\}>/);
  assert.match(source, /word\.length >= 13/);
  assert.match(read("app/research/price/detail.module.css"), /\.who h1\.longName\{font-size:18px\}/);
});

test("English RESOLUTE visitors stay in English through the purchaser redirects", () => {
  const owned = read("app/resolute/lp/owned-redirect.tsx");
  assert.match(owned, /startsWith\("\/resolute\/lp\/en"\)/);
  assert.match(owned, /"\/resolute\?lang=en"/);
  assert.match(read("app/resolute/entry-gate.tsx"), /"\/resolute\/diagnosis\?lang=en"/);
});
