// RESOLUTE home start-up (owner, Dec 9: a bit faster, same final look, no swap) and the Tech Phase FAQ fixes (owner, Dec 9).
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import test from "node:test";
import vm from "node:vm";
import { HOME_PREFETCH_PATHS, PREFETCH_MAX_AGE_MS, homePrefetchScript, takePrefetched } from "../lib/resolute/home-prefetch.ts";
import { BAR_STATE_KEY } from "../lib/research/resolute-bar-state.ts";
import { FIRST_VISIT_KEY } from "../lib/resolute/landing-gate.ts";

const read = path => readFileSync(new URL(`../${path}`, import.meta.url), "utf8");

function runScript({ cookie, bar, visited }) {
  const asked = [];
  const store = new Map([[BAR_STATE_KEY, bar === undefined ? null : JSON.stringify(bar)], [FIRST_VISIT_KEY, visited ? "1" : null]]);
  const window = {};
  const context = { window, document: { cookie }, localStorage: { getItem: key => store.get(key) ?? null }, AbortSignal,
    fetch: (path, init) => { asked.push([path, init]); return Promise.resolve({ status: 200 }); } };
  vm.runInNewContext(homePrefetchScript(), context);
  return { asked, prefetched: window.__resolutePrefetch };
}

test("the first-HTML script asks early only for a signed-in device that remembers a purchase and is past the first quiz", () => {
  const owned = { owned: true, anon: false, at: Date.now() };
  const yes = runScript({ cookie: "__client_uat=1733700000", bar: owned, visited: true });
  assert.deepEqual(yes.asked.map(([path]) => path), [...HOME_PREFETCH_PATHS]);
  for (const [, init] of yes.asked) { assert.equal(init.credentials, "same-origin"); assert.equal(init.cache, "no-store"); assert.equal(init.method, undefined); }
  assert.deepEqual(Object.keys(yes.prefetched), [...HOME_PREFETCH_PATHS]);
  for (const blocked of [
    { cookie: "__client_uat=0", bar: owned, visited: true },
    { cookie: "", bar: owned, visited: true },
    { cookie: "__client_uat=1733700000", bar: { ...owned, owned: false }, visited: true },
    { cookie: "__client_uat=1733700000", bar: { ...owned, anon: true }, visited: true },
    { cookie: "__client_uat=1733700000", bar: undefined, visited: true },
    { cookie: "__client_uat=1733700000", bar: owned, visited: false },
  ]) assert.deepEqual(runScript(blocked).asked, [], JSON.stringify(blocked));
});

test("an early answer is taken once, only when it is a fresh 200; anything else falls back to asking the server", async () => {
  const saved = globalThis.window;
  try {
    const ok = { status: 200 }, now = Date.now();
    globalThis.window = { __resolutePrefetch: {
      "/api/resolute/risk": { at: now, p: Promise.resolve(ok) },
      "/api/resolute/plan": { at: now, p: Promise.resolve({ status: 401 }) },
      "/api/resolute/today-plan": { at: now - PREFETCH_MAX_AGE_MS - 1, p: Promise.resolve(ok) },
      "/api/resolute/preferences": { at: now, p: Promise.resolve(null) },
      "/api/resolute/notification-settings": { at: now, p: new Promise(() => {}) },
    } };
    assert.equal(await takePrefetched("/api/resolute/risk"), ok);
    assert.equal(await takePrefetched("/api/resolute/risk"), null, "taken once");
    assert.equal(await takePrefetched("/api/resolute/plan"), null, "not 200");
    assert.equal(await takePrefetched("/api/resolute/today-plan"), null, "too old");
    assert.equal(await takePrefetched("/api/resolute/preferences"), null, "failed");
    assert.equal(await takePrefetched("/api/resolute/entitlements"), null, "never asked");
    const controller = new AbortController();
    const pending = takePrefetched("/api/resolute/notification-settings", controller.signal);
    controller.abort();
    assert.equal(await pending, null, "aborted");
  } finally { globalThis.window = saved; }
});

test("the home page sends the script to signed-in browsers and the screens read through it; writes never do", () => {
  const page = read("app/resolute/(entry)/page.tsx");
  assert.match(page, /\{visitor \? null : <script dangerouslySetInnerHTML=\{\{ __html: homePrefetchScript\(\) \}\} \/>\}<EntryGate/);
  assert.match(read("app/resolute/tool-shell.tsx"), /await prefetchedFetch\("\/api\/resolute\/entitlements",/);
  assert.match(read("lib/resolute/risk-client.ts"), /await prefetchedFetch\('\/api\/resolute\/risk',/);
  assert.match(read("app/resolute/home/today-card.tsx"), /await prefetchedFetch\('\/api\/resolute\/today-plan',/);
  assert.match(read("lib/resolute/plan-client.ts"), /!mutation && fetcher === fetch \? await takePrefetched\("\/api\/resolute\/plan"/);
  assert.match(read("lib/resolute/notification-client.ts"), /!mutation&&fetcher===fetch\?await takePrefetched\("\/api\/resolute\/notification-settings"/);
  assert.match(read("lib/resolute/preferences-client.ts"), /!preferences && fetcher === fetch \? await takePrefetched\("\/api\/resolute\/preferences"/);
  // The entry gate's own background check still asks the server itself.
  assert.match(read("app/resolute/entry-gate.tsx"), /await fetch\("\/api\/resolute\/entitlements"/);
});

test("Tech Phase FAQ: every question starts closed, the bank-account question is gone, the circled steps line up with the answer", () => {
  const faq = read("app/research/faq/faq.tsx");
  assert.doesNotMatch(faq, /<details[^>]*\sopen[\s>]/);
  assert.match(faq, /<details className=\{styles\.card\} id="add-to-home"><summary>/);
  assert.match(faq, /if \(guide instanceof HTMLDetailsElement\) guide\.open = true;/);
  assert.ok(!faq.includes("銀行口座から払えますか") && !faq.includes("Can I pay from my bank account?"));
  assert.match(faq, /"これは投資助言ですか？",[\s\S]*\]\n\] as const;/, "the investment-advice question is now the last");
  const css = read("app/research/faq/styles.module.css");
  const p = css.match(/\.card>p\{margin:0;padding:0 (\d+)px 18px (\d+)px;/), pPhone = css.match(/\.card>p\{padding:0 (\d+)px 16px (\d+)px;/);
  assert.ok(p && pPhone);
  assert.ok(css.includes(`.card>.addSteps{margin:10px ${p[1]}px 10px ${p[2]}px}`));
  assert.ok(css.includes(`@media(max-width:650px){.card>.addSteps{margin:10px ${pPhone[1]}px 10px ${pPhone[2]}px}}`));
});

test("あなたへの影響 is part of the home's first paint, and a slow watchlist answer falls back to this browser's copy", () => {
  const impact = read("app/resolute/features/use-impact-member.ts");
  assert.match(impact, /IMPACT_WATCH_WAIT_MS=2500/);
  assert.match(impact, /prefetchedFetch\('\/api\/research\/favorites',\{cache:'no-store',credentials:'same-origin',signal:AbortSignal\.any\(\[c\.signal,AbortSignal\.timeout\(IMPACT_WATCH_WAIT_MS\)\]\)\}\)/);
  assert.ok(HOME_PREFETCH_PATHS.includes("/api/research/favorites"));
});
