// PRO feature tour (owner, Nov 30): every date and time in a sample is made up and on the samples' one timeline (2035/03/12 09:00 JST,
// the last U.S. close 2035-03-09). Before: the 22-stock sample's price card read the real clock and showed 「11/27(金)の終値」 beside the
// made-up NVDA 182.40, and the comparison dated NVDA's latest quarter 2034-07-27 – 2034-10-26 although the same tour has NVDA report a
// later quarter on 2035-02-26.
import assert from "node:assert/strict";
import { readFileSync, readdirSync } from "node:fs";
import { createRequire } from "node:module";
import test from "node:test";
import { JSDOM } from "jsdom";
import ts from "typescript";
import * as displayTime from "../lib/research/display-time.ts";
import * as session from "../lib/research/us-market-session.ts";
import * as marketQuote from "../lib/research/market-quote.ts";
import * as etf from "../lib/research/etf.ts";
import { SAMPLE_CLOSE_DAY, SAMPLE_TIME } from "../lib/research/pro-experience-samples.ts";

const dom = new JSDOM("<!doctype html><html><body></body></html>", { pretendToBeVisual: true, url: "https://techphase.app/research/pro-experience/watch-22" });
for (const key of ["window", "document", "navigator", "Node", "HTMLElement", "Element", "Event", "MouseEvent"]) Object.defineProperty(globalThis, key, { configurable: true, value: dom.window[key] });
globalThis.IS_REACT_ACT_ENVIRONMENT = true;
const require = createRequire(import.meta.url);
const React = require("react");
const { act } = React;
const { createRoot } = require("react-dom/client");
const h = React.createElement;
const read = path => readFileSync(new URL(path, import.meta.url), "utf8");
function load(path, stubs = {}) {
  const out = ts.transpileModule(read(path), { compilerOptions: { module: ts.ModuleKind.CommonJS, jsx: ts.JsxEmit.ReactJSX, target: ts.ScriptTarget.ES2022 } }).outputText;
  const mod = { exports: {} };
  new Function("require", "module", "exports", out)(id => id.endsWith(".module.css") ? { default: new Proxy({}, { get: (_, key) => String(key) }) } : id in stubs ? stubs[id] : require(id), mod, mod.exports);
  return mod.exports;
}
async function mount(element) {
  const container = document.createElement("div");
  document.body.append(container);
  const root = createRoot(container);
  await act(async () => { root.render(element); });
  return { text: container.textContent, done: async () => { await act(async () => root.unmount()); container.remove(); } };
}

const SAMPLES_DIR = new URL("../lib/research/pro-experience-samples/", import.meta.url);
const sampleFile = name => JSON.parse(readFileSync(new URL(name, SAMPLES_DIR), "utf8"));
const dives = sampleFile("watch22-dives.json").dives;
const SAMPLE_MOMENT = Date.parse("2035-03-12T00:00:00.000Z");
/** Real moments the card must never echo: the weekend of the audit (11/27 close) and other days around "now". */
const REAL_CLOCKS = ["2026-11-28T03:00:00Z", "2026-11-30T10:00:00Z", "2026-12-25T15:00:00Z", "2027-06-16T03:07:00Z"].map(Date.parse);
const realDayPatterns = at => {
  const d = new Date(at), m = d.getUTCMonth() + 1, day = d.getUTCDate();
  return [new RegExp(`\\b${m}/${day - 1}\\b`), new RegExp(`\\b${m}/${day}\\b`), new RegExp(`\\b${m}/${day + 1}\\b`)];
};

function quoteCard(minute) {
  return load("../app/research/price/quote-card.tsx", {
    "next/link": { default: ({ children, ...props }) => h("a", props, children) },
    "../watchlist/stock-logo": { default: () => null },
    "./use-market": { useFacts: () => ({ data: null }), useNumbersHidden: () => [false, () => {}], useQuotes: () => ({}), shortName: name => name },
    "./use-live-quote": { useLiveQuote: () => ({}) },
    "./flash-value": { default: ({ children }) => children },
    "@/lib/research/market-quote": marketQuote,
    "@/lib/research/etf": etf,
    "../use-research-language": { useResearchLanguage: () => ["ja", () => {}] },
    "./star-button": { default: () => null },
    "@/lib/research/display-time": displayTime,
    "@/lib/research/us-market-session": session,
    "@/lib/research/watchlist-close-view": require("../lib/research/watchlist-close-view.ts"),
    "@/lib/research/search-result-card": require("../lib/research/search-result-card.ts"),
    "./use-minute": { useMinute: () => minute },
  });
}

test("the 22-stock sample's price card shows the sample's own close day, whatever the real clock says", async () => {
  for (const real of REAL_CLOCKS) {
    const { QuoteCardView } = quoteCard(real);
    for (const dive of dives) {
      const sample = await mount(h(QuoteCardView, { ticker: dive.ticker, variant: "gauge", from: "watch", name: dive.name, quote: dive.top.quote, facts: dive.top.facts, link: false, at: SAMPLE_MOMENT }));
      try {
        // 2035-03-12 09:00 in Japan is Sunday evening in New York: the market is closed and the price is Friday 3/9's close.
        assert.match(sample.text, /取引終了・3\/9（金）の終値/, `${dive.ticker} at real ${new Date(real).toISOString()}`);
        for (const pattern of realDayPatterns(real)) assert.doesNotMatch(sample.text, pattern, `${dive.ticker}: no real date`);
      } finally { await sample.done(); }
    }
  }
  assert.equal(SAMPLE_CLOSE_DAY, "2035-03-09");
  // Without the sample's moment the same card follows the real clock (the live pages): this is what leaked into the sample before.
  const { QuoteCardView } = quoteCard(Date.parse("2026-11-28T03:00:00Z"));
  const live = await mount(h(QuoteCardView, { ticker: "NVDA", variant: "gauge", from: "watch", quote: dives[0].top.quote, facts: dives[0].top.facts, link: false }));
  try { assert.match(live.text, /11\/27（金）の終値/); } finally { await live.done(); }
});

test("the 22-stock sample passes its made-up moment to the price card and the news monitor", () => {
  const sample = read("../app/research/pro-experience/samples/watch-22.tsx");
  assert.match(sample, /const CHECKED_AT = "2035-03-12T00:00:00\.000Z";/);
  assert.match(sample, /<QuoteCardView [^>]*at=\{Date\.parse\(CHECKED_AT\)\}/);
  assert.match(sample, /sample=\{\{ items: dive\.top\.news, checkedAt: CHECKED_AT \}\}/);
  const activity = read("../app/research/companies/company-activity.tsx");
  // "Today" in the news times is the sample's day, not the real one.
  assert.match(activity, /\{timeCell\(row, lang, sample \? Date\.parse\(sample\.checkedAt\) : Date\.now\(\)\)\}/);
  assert.doesNotMatch(activity, /displayDayKey\(Date\.now\(\)/);
  const card = read("../app/research/price/quote-card.tsx");
  assert.match(card, /const now = at \?\? minute;/);
  assert.match(card, /<Status quote=\{quote\} ja=\{ja\} at=\{at\} initialNow=\{initialNow\} \/>/);
});

/** Keys that hold identifiers or links, not dates the sample shows. */
const NOT_SHOWN = new Set(["_source", "accession", "sourceUrl", "quarterSourceUrl", "url", "href", "sourceRevision"]);
/** Dates after the sample moment that are announced upcoming events (calendar entries, next earnings, guidance periods). */
const UPCOMING_KEYS = new Set(["date", "nextEarnings"]);
function* datedStrings(value, path = "") {
  if (typeof value === "string") { if (!NOT_SHOWN.has(path.split(".").pop())) yield [path, value]; return; }
  if (Array.isArray(value)) { for (const [i, item] of value.entries()) yield* datedStrings(item, `${path}[${i}]`); return; }
  if (value && typeof value === "object") for (const [key, item] of Object.entries(value)) yield* datedStrings(item, path ? `${path}.${key}` : key);
}

test("every date in the saved samples is on the made-up timeline, none after the sample moment except announced upcoming events", () => {
  const files = readdirSync(SAMPLES_DIR).filter(name => name.endsWith(".json"));
  assert.ok(files.length >= 9);
  for (const name of files) {
    for (const [path, text] of datedStrings(sampleFile(name))) {
      // No real year of the site's lifetime in anything a sample shows.
      assert.doesNotMatch(text, /\b20(2[0-9]|30|31)\b/, `${name} ${path}: ${text.slice(0, 80)}`);
      for (const [iso] of text.matchAll(/\b20\d\d-\d\d-\d\d(T[\d:.]+Z)?/g)) {
        const at = Date.parse(iso.length === 10 ? `${iso}T00:00:00Z` : iso);
        assert.ok(at >= Date.parse("2032-01-01T00:00:00Z"), `${name} ${path}: ${iso}`);
        const key = path.split(".").pop().replace(/\[\d+\]$/, "");
        if (!UPCOMING_KEYS.has(key)) assert.ok(at <= SAMPLE_MOMENT, `${name} ${path}: ${iso} is after the sample moment`);
      }
    }
  }
  assert.equal(SAMPLE_TIME.ja, "2035/03/12 09:00 時点");
});

test("one company, one timeline: NVDA's and AMD's latest quarters agree across the 22-stock sample, the comparison and the radar", () => {
  const compare = sampleFile("compare.json").companies, radar = sampleFile("radar.json").radar.dots;
  const nvda = dives.find(dive => dive.ticker === "NVDA"), amd = dives.find(dive => dive.ticker === "AMD");
  // NVDA reported FQ4 (the quarter after its Q3 ending 2034-10-26) on 2035-02-26.
  assert.equal(nvda.live.releasedOn, "2035-02-26");
  assert.equal(nvda.history.at(-1).end, "2034-10-26");
  assert.equal(compare.NVDA.quarterRevenue.start, "2034-10-27");
  assert.equal(compare.NVDA.quarterRevenue.end, "2035-01-25");
  assert.ok(compare.NVDA.quarterRevenue.filed <= "2035-03-09");
  assert.equal(compare.NVDA.quarterRevenue.value / 1e6, nvda.live.dive.numbers.revenue.current);
  assert.equal(compare.NVDA.previousQuarterRevenue.value / 1e6, nvda.live.dive.numbers.revenue.yearAgo);
  assert.deepEqual(compare.NVDA.quarterMargins.map(m => m.periodEnd), ["2035-01-25", ...nvda.history.map(q => q.end).reverse()]);
  assert.equal(radar.find(d => d.ticker === "NVDA").asOf, "2035-01-25");
  assert.equal(radar.find(d => d.ticker === "NVDA").previous.asOf, "2034-10-26");
  // AMD reported its December quarter on 2035-02-04; the quarter ends on the same day everywhere.
  assert.equal(amd.live.releasedOn, "2035-02-04");
  assert.equal(compare.AMD.quarterRevenue.end, "2034-12-27");
  assert.equal(compare.AMD.quarterRevenue.filed, amd.live.releasedOn);
  assert.equal(radar.find(d => d.ticker === "AMD").asOf, "2034-12-27");
  // Nowhere is a quarter's end also the next quarter's start (the audit's 2034-07-27).
  for (const company of Object.values(compare)) assert.ok(company.quarterRevenue.start > (company.quarterMargins?.[1]?.periodEnd ?? ""), company.ticker);
});
