// Owner, Dec 7: the research monitor's /health, /readyz and /health/news need the server token. Every reader in this repository sends
// it: the owner's delivery panel (site route), prod-health.mjs and production_watch.py (tests/test_production_watch.py). Railway's
// healthcheck uses /livez, which stays open.
import assert from "node:assert/strict";
import fs from "node:fs";
import test from "node:test";
import { monitorHeaders } from "../scripts/prod-health.mjs";

const read = path => fs.readFileSync(new URL(path, import.meta.url), "utf8");

test("the owner's delivery panel reads /health with the server token", () => {
  const route = read("../app/api/research/account/admin/delivery/route.ts");
  assert.match(route, /'\/health'/);
  assert.match(route, /Authorization:`Bearer \$\{token\}`/);
  assert.match(route, /process\.env\.RESEARCH_MONITOR_TOKEN/);
});

test("no site code reads the monitor's health paths without a token", () => {
  const files = [];
  const walk = dir => {
    for (const entry of fs.readdirSync(new URL(dir, import.meta.url), { withFileTypes: true })) {
      const next = `${dir}${entry.name}${entry.isDirectory() ? "/" : ""}`;
      if (entry.isDirectory()) walk(next);
      else if (/\.(ts|tsx|mjs)$/.test(entry.name)) files.push(next);
    }
  };
  walk("../app/"); walk("../lib/");
  for (const file of files) {
    const text = read(file);
    if (/['"`/](health|readyz|health\/news)['"`]/.test(text) && /RESEARCH_MONITOR_URL/.test(text)) {
      assert.match(text, /Authorization/, `${file} reads the monitor's health without a token`);
    }
  }
});

test("prod-health.mjs sends a token to an https or local monitor only", () => {
  const monitor = "https://research-monitor-staging-research-staging.up.railway.app";
  assert.equal(monitorHeaders(monitor, {}), null);
  assert.deepEqual(monitorHeaders(monitor, { RESEARCH_CRON_REPORT_TOKEN: "c" }), { Authorization: "Bearer c" });
  assert.deepEqual(monitorHeaders(monitor, { RESEARCH_CRON_REPORT_TOKEN: "c", RESEARCH_MONITOR_TOKEN: "s" }), { Authorization: "Bearer s" });
  assert.deepEqual(monitorHeaders("http://localhost:8080", { RESEARCH_API_TOKEN: "a" }), { Authorization: "Bearer a" });
  assert.equal(monitorHeaders("http://monitor.example.test", { RESEARCH_API_TOKEN: "a" }), null);
  assert.equal(monitorHeaders(monitor, { RESEARCH_API_TOKEN: "a\nb" }), null);
});
