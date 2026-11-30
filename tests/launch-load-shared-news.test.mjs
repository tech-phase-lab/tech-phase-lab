import assert from "node:assert/strict";
import test from "node:test";
import { createSharedRead, memoByInput } from "../lib/research/shared-read.ts";
import { clearSharedMonitorReads, readMonitorFeed, FRESH_MS, LAST_GOOD_MS } from "../lib/research/monitor-read.ts";
import { newsPollDelay, noteNewsAccess, servedFreeNews, NEWS_FREE_POLL_INTERVAL_MS, NEWS_POLL_INTERVAL_MS, NEWS_PUSH_SAFETY_INTERVAL_MS } from "../lib/research/news-poller.ts";

// Launch load (Dec 16): the number of visitors must not multiply the monitor reads, and a monitor failure must not empty the screen.

const deferred = () => { let resolve, reject; const promise = new Promise((a, b) => { resolve = a; reject = b; }); return { promise, resolve, reject }; };

test("a thousand simultaneous requests cost one upstream read, and a fresh copy costs none", async () => {
  let t = 0, reads = 0;
  const shared = createSharedRead({ freshMs: 2_000, busyMs: 15_000, lastGoodMs: 600_000, now: () => t });
  const gate = deferred();
  const load = () => { reads++; return gate.promise; };
  const all = Array.from({ length: 1000 }, () => shared.read("news", load));
  gate.resolve({ v: 1 });
  const answers = await Promise.all(all);
  assert.equal(reads, 1);
  assert.ok(answers.every(a => a.v === 1));
  t = 1_999;
  assert.equal((await shared.read("news", load)).v, 1);
  assert.equal(reads, 1);
  t = 2_000;
  await shared.read("news", async () => { reads++; return { v: 2 }; });
  assert.equal(reads, 2);
});

test("while a refresh runs, requests with a recent copy are answered at once; the refresh is still one read", async () => {
  let t = 0, reads = 0;
  const shared = createSharedRead({ freshMs: 2_000, busyMs: 15_000, lastGoodMs: 600_000, now: () => t });
  await shared.read("k", async () => ({ v: 1 }));
  t = 5_000;
  const gate = deferred();
  const first = shared.read("k", () => { reads++; return gate.promise; });
  const others = await Promise.all(Array.from({ length: 50 }, () => shared.read("k", () => { reads++; return gate.promise; })));
  assert.ok(others.every(a => a.v === 1), "the copy, without waiting");
  gate.resolve({ v: 2 });
  assert.equal((await first).v, 2);
  assert.equal(reads, 1);
});

test("a failed read answers the last good copy for ten minutes, then the failure; the failure itself is not cached", async () => {
  let t = 0, reads = 0;
  const shared = createSharedRead({ freshMs: 2_000, busyMs: 15_000, lastGoodMs: 600_000, now: () => t });
  await shared.read("k", async () => ({ v: 1 }));
  const fail = async () => { reads++; throw new Error("monitor down"); };
  t = 60_000;
  assert.equal((await shared.read("k", fail)).v, 1);
  t = 600_000;
  assert.equal((await shared.read("k", fail)).v, 1);
  t = 600_001;
  await assert.rejects(shared.read("k", fail), /monitor down/);
  assert.equal(reads, 3, "every request after a failure tries again");
  assert.equal((await shared.read("k", async () => ({ v: 9 }))).v, 9);
  // No copy at all: the failure shows (the routes answer 503, never an empty feed marked as fresh).
  await assert.rejects(shared.read("other", fail), /monitor down/);
});

test("memoByInput builds once per shared copy", () => {
  let builds = 0;
  const build = memoByInput(raw => { builds++; return { n: raw.n * 2 }; });
  const copy = { n: 2 };
  assert.equal(build(copy).n, 4); assert.equal(build(copy).n, 4);
  assert.equal(builds, 1);
  build({ n: 2 });
  assert.equal(builds, 2);
});

function withMonitor(t, fetchImpl, vercel) {
  const saved = { fetch: globalThis.fetch, url: process.env.RESEARCH_MONITOR_URL, token: process.env.RESEARCH_MONITOR_TOKEN, vercel: process.env.VERCEL };
  process.env.RESEARCH_MONITOR_URL = "https://monitor.example.com";
  process.env.RESEARCH_MONITOR_TOKEN = "synthetic-test-token";
  if (vercel) process.env.VERCEL = "1"; else delete process.env.VERCEL;
  globalThis.fetch = fetchImpl;
  clearSharedMonitorReads();
  t.after(() => {
    globalThis.fetch = saved.fetch;
    for (const [key, value] of [["RESEARCH_MONITOR_URL", saved.url], ["RESEARCH_MONITOR_TOKEN", saved.token], ["VERCEL", saved.vercel]]) {
      if (value === undefined) delete process.env[key]; else process.env[key] = value;
    }
    clearSharedMonitorReads();
  });
}

test("on Vercel the monitor feeds are shared per instance; the token goes only to the monitor", async t => {
  const asked = [];
  withMonitor(t, async (url, init) => { asked.push([String(url), init.headers.Authorization]); return Response.json({ ok: true, items: [] }); }, true);
  await Promise.all(Array.from({ length: 200 }, () => readMonitorFeed("news", 500_000, 5_000)));
  await Promise.all(Array.from({ length: 200 }, () => readMonitorFeed("company-wire", 400_000, 5_000)));
  assert.deepEqual(asked, [["https://monitor.example.com/news", "Bearer synthetic-test-token"], ["https://monitor.example.com/company-wire", "Bearer synthetic-test-token"]]);
  // A different query is a different copy.
  await readMonitorFeed("earnings-results", 1_500_000, 5_000, { from: "2026-12-01", to: "2026-12-02" });
  await readMonitorFeed("earnings-results", 1_500_000, 5_000, { from: "2026-12-02", to: "2026-12-03" });
  assert.equal(asked.length, 4);
  assert.ok(FRESH_MS <= 2_000 && LAST_GOOD_MS === 600_000);
});

test("on Vercel a monitor outage keeps the last good feed instead of failing", async t => {
  let up = true;
  withMonitor(t, async () => up ? Response.json({ ok: true, items: ["kept"] }) : new Response("", { status: 503 }), true);
  t.mock.timers.enable({ apis: ["Date"], now: Date.parse("2026-12-16T12:00:00Z") });
  assert.deepEqual(await readMonitorFeed("news", 500_000, 5_000), { ok: true, items: ["kept"] });
  up = false;
  t.mock.timers.tick(5 * 60_000);
  assert.deepEqual(await readMonitorFeed("news", 500_000, 5_000), { ok: true, items: ["kept"] });
  t.mock.timers.tick(6 * 60_000);
  await assert.rejects(readMonitorFeed("news", 500_000, 5_000));
});

test("outside Vercel (local runs, tests) every call reads the monitor, oversized answers are refused", async t => {
  let reads = 0;
  withMonitor(t, async () => { reads++; return new Response("x".repeat(20)); }, false);
  await assert.rejects(readMonitorFeed("news", 10, 5_000), /Oversized/);
  await assert.rejects(readMonitorFeed("news", 10, 5_000), /Oversized/);
  assert.equal(reads, 2);
});

test("a FREE tab checks news every 30 seconds, PRO every 5, failures back off as before", () => {
  assert.equal(newsPollDelay(0, false, false), NEWS_POLL_INTERVAL_MS);
  assert.equal(newsPollDelay(0, true, false), NEWS_PUSH_SAFETY_INTERVAL_MS);
  assert.equal(newsPollDelay(0, false, true), NEWS_FREE_POLL_INTERVAL_MS);
  assert.equal(newsPollDelay(0, true, true), NEWS_FREE_POLL_INTERVAL_MS);
  assert.equal(NEWS_FREE_POLL_INTERVAL_MS, 30_000);
  assert.equal(newsPollDelay(1, false, true), newsPollDelay(1, false, false));
  // Only the server's own answer decides; an unknown answer keeps the last one.
  noteNewsAccess("free"); assert.equal(servedFreeNews(), true);
  noteNewsAccess(null); assert.equal(servedFreeNews(), true);
  noteNewsAccess("full"); assert.equal(servedFreeNews(), false);
  assert.equal(newsPollDelay(0), NEWS_POLL_INTERVAL_MS);
});
