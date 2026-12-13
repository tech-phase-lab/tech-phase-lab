import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { boundedHandoff, HANDOFF_WAIT_MS } from "../lib/research/quote-startup.ts";

// Watchlist-toolbar-1214 (owner's production screenshot, Dec 14 01:00, iPhone, signed in).
const read = path => readFileSync(new URL(`../${path}`, import.meta.url), "utf8");

test("loading: the toolbar and the row outlines keep the page's 12px, so the rows' top rule never crosses the switch", () => {
  const page = read("app/research/watchlist/watchlist.tsx");
  assert.match(page, /\{listsLoading \? <div className=\{styles\.loadingRows\} role="status" aria-busy="true"/);
  const css = read("app/research/watchlist/watchlist.module.css");
  assert.match(css, /\n\.loadingRows \{ display:flex;flex-direction:column;gap:12px; \}/);
  assert.match(css, /\.page \{[^}]*gap:12px;/, "the same gap as between the toolbar and the rows once loaded");
  // No shrinking: the switch keeps its size and type.
  assert.match(css, /\.closeSwitch \{ display:flex;flex:none;margin-left:auto;height:26px;/);
  assert.match(css, /\.page \.closeSwitch button \{ height:100%;padding:0 10px;[^}]*font-size:12px;/);
});

test("a handed-over answer is waited for at most HANDOFF_WAIT_MS, then the page asks itself", async () => {
  assert.equal(HANDOFF_WAIT_MS, 6_000);
  assert.equal(await boundedHandoff(Promise.resolve(7), 50), 7);
  await assert.rejects(boundedHandoff(new Promise(() => {}), 20), /handoff-timeout/);
  await assert.rejects(boundedHandoff(Promise.reject(new Error("network")), 50), /network/);
  const lists = read("app/research/watchlist/use-favorite-lists.ts");
  assert.match(lists, /try \{ const reply = await boundedHandoff\(warm\); if \(reply\.status !== 401\) return [^\n]*\} catch \{ \/\* asked again below \*\/ \}/);
  const market = read("app/research/price/use-market.ts");
  assert.match(market, /await \(early \? boundedHandoff\(early\)\.catch\(\(\) => read\(url, signal\)\) : warmed \?\? read\(url, signal\)\);/);
});
