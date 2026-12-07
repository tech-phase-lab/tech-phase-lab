import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { publicLiveSummary } from "../lib/research/live-public.ts";

// FREE/PRO audit, Dec 7: /api/research/live served every watched company's newly found releases (title, URL, minute found) to anyone,
// around FREE ハイテク速報's 30-minute delay and newest-five limit. Only the owner's operator view may carry them now.
const route = readFileSync(new URL("../app/api/research/live/route.ts", import.meta.url), "utf8");
const proxy = readFileSync(new URL("../proxy.ts", import.meta.url), "utf8");
const intake = readFileSync(new URL("../lib/research/use-live-intake.ts", import.meta.url), "utf8");

const SECRET = "Secret release title https://example.com/release";
const full = {
  ok: true, mode: "automatic",
  monitor: { ready: true, lastCycleAt: "2026-12-07T05:30:31.199+00:00", lastCycleAgeSeconds: 12, companies: { NVDA: { url: SECRET } }, incidents: { open: 3 } },
  snapshot: {
    schemaVersion: 1, generatedAt: "2026-12-07T05:30:37.163+00:00",
    sources: Array.from({ length: 150 }, (_, n) => ({ url: SECRET, ticker: "NVDA", title: SECRET, discovered_at: `2026-12-07T05:${String(n % 60).padStart(2, "0")}:00Z` })),
    events: [{ title: SECRET, ticker: "TSM", detected_at: "2026-12-07T05:29:00Z" }], history: [{ url: SECRET }], discoveryRuns: [{ index_url: SECRET }], briefs: [],
  },
};

test("the public summary says only whether the monitor runs: no source, title, URL, ticker or monitor internals", () => {
  const summary = publicLiveSummary(full);
  assert.deepEqual(summary, {
    ok: true, mode: "automatic",
    monitor: { ready: true, lastCycleAt: "2026-12-07T05:30:31.199+00:00", lastCycleAgeSeconds: 12 },
    snapshot: { generatedAt: "2026-12-07T05:30:37.163+00:00", sourceCount: 150 },
  });
  const text = JSON.stringify(summary);
  for (const word of ["Secret", "http", "NVDA", "TSM", "incidents", "companies", "sources\""]) assert.equal(text.includes(word), false, word);
});

test("a fallback answer is summarised too, keeping its categorical diagnosis", () => {
  const summary = publicLiveSummary({ ok: false, mode: "snapshot", error: "monitor-unavailable", diagnosticReason: "oversized-response", snapshot: full.snapshot });
  assert.deepEqual(summary, { ok: false, mode: "snapshot", error: "monitor-unavailable", diagnosticReason: "oversized-response", snapshot: { generatedAt: full.snapshot.generatedAt, sourceCount: 150 } });
  assert.deepEqual(publicLiveSummary({}), { ok: false, mode: "snapshot", snapshot: { generatedAt: null, sourceCount: 0 } });
});

test("the full feed goes only to the owner's verified session, never through a shared cache", () => {
  // Default answer: the summary (cacheable, identical for everyone). The operator view: owner accounts only, private, otherwise 404.
  assert.match(route, /searchParams\.get\("view"\) === "operator"/);
  assert.match(route, /if \(operator && !\(await ownerAsking\(\)\)\) return new Response\(null, \{ status: 404, headers: operatorHeaders \}\)/);
  assert.match(route, /isOwnerAccount\(\(await auth\(\)\)\.userId\)/);
  assert.match(route, /operator \? full : publicLiveSummary\(full\)/);
  assert.match(route, /operator \? body : publicLiveSummary\(body\)/);
  assert.match(route, /operatorHeaders = \{ "Cache-Control": "private, no-store", Vary: "Cookie"/);
  assert.match(route, /operator \? operatorHeaders : liveHeaders/);
  // The session can only be read where Clerk's middleware runs.
  assert.match(proxy, /"\/api\/research\/live"/);
  // The owner's intake page asks for the operator view.
  assert.match(intake, /fetch\("\/api\/research\/live\?view=operator"\)/);
});
