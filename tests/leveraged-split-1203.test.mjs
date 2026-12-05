import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { splitAdjustedChange } from "../lib/research/leveraged-etfs.ts";

test("a 1:12 consolidation is taken out of the day change (owner, Dec 3)", () => {
  // APLX: close 24.59, unadjusted previous close 1.95 (+1161%); APLD +2.5%
  const adj = splitAdjustedChange(1161.03, 2.5, 2);
  assert.ok(adj !== null && Math.abs(adj - 5.1) < 1.5, String(adj));
  const astx = splitAdjustedChange(1154.26, 1.9, 2);
  assert.ok(astx !== null && Math.abs(astx) < 10, String(astx));
});
test("normal moves are unchanged and an unexplained jump becomes unknown", () => {
  assert.equal(splitAdjustedChange(8.66, 4.2, 2), 8.66);
  assert.equal(splitAdjustedChange(-30, -15, 2), -30);
  assert.equal(splitAdjustedChange(80, 35, 2), 80);
  assert.equal(splitAdjustedChange(640, 1, 2), null);
  assert.equal(splitAdjustedChange(1200, null, 2), null);
});
test("rows without a pre/after trade keep a grey — while a session is under way", () => {
  const list = readFileSync(new URL("../app/research/price/leveraged-list.tsx", import.meta.url), "utf8");
  assert.match(list, /const slot = !row\.extended && sessionMark \? sessionMark : ""/);
  assert.match(list, /data-ext-none><span className=\{styles\.extNone\}>—<\/span>/);
});

test("a fund beyond ±100% is reported for the operator alert: adjusted, unknown or still over (owner, Dec 3)", async () => {
  const { leveragedAnomalies } = await import("../lib/research/leveraged-etfs.ts");
  const now = Date.parse("2026-12-03T15:30:00Z"); // regular session in New York
  const q = (price, percentChange, volume = 5_000_000) => ({ price, percentChange, volume, session: "2026-12-03", lastTradeAt: "2026-12-03T15:29:00Z" });
  const adv = { AAOX: 3_000_000, IREX: 3_000_000, APLX: 3_000_000, NVDL: 3_000_000, MUU: 3_000_000 };
  const quotes = {
    AAOX: q(24.59, 1161.03), AAOI: q(30, 2.5),      // 1:12 consolidation: adjusted
    IREX: q(12, 640), IREN: q(40, 1),                // no whole ratio: unknown
    APLX: q(10, 1100), APLD: q(20, 100),             // stock doubled and a 1:4 consolidation: still 200% after the check
    NVDL: q(80, 3.1), NVDA: q(190, 1.5),             // normal: not reported
    MUU: q(50, 150, 10),                             // no stock quote, but the fund row is shown: unknown
  };
  const found = Object.fromEntries(leveragedAnomalies(quotes, now, adv).map(a => [a.etf, a]));
  assert.deepEqual(Object.keys(found).sort(), ["AAOX", "APLX", "IREX", "MUU"]);
  assert.equal(found.AAOX.kind, "adjusted"); assert.equal(found.AAOX.raw, 1161.03); assert.ok(Math.abs(found.AAOX.adjusted - 5.1) < 1.5);
  assert.deepEqual([found.IREX.kind, found.IREX.adjusted, found.IREX.underlying], ["unknown", null, "IREN"]);
  assert.deepEqual([found.APLX.kind, found.APLX.adjusted], ["over-100", 200]);
  // A thin fund is not on the screen, so it is not reported.
  assert.deepEqual(leveragedAnomalies(quotes, now, { ...adv, AAOX: 10 }).map(a => a.etf).includes("AAOX"), false);
});
test("the minute job hands the funds to the monitor in its answer", () => {
  const route = readFileSync(new URL("../app/api/research/compare/warm/route.ts", import.meta.url), "utf8");
  assert.match(route, /const leveragedAlerts = await leveragedAnomalyReport\(\)\.catch\(\(\) => \[\]\)/);
  assert.match(route, /leveraged: lev, leveragedAlerts,/);
});
