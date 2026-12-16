import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { freeOfficialHeadlines, freeTechSelection, isFullAccess, projectFreeNews, projectFreeWire } from "../lib/research/tech-news-access.ts";
import { availableNewsPayload, FREE_OFFICIAL_MAX, FREE_OFFICIAL_PER_LANGUAGE } from "../lib/research/general-news.ts";
import { flashRows } from "../lib/research/flash-rows.ts";
import { countTodayNews, listedOfficialNews, listedOfficialTabNews } from "../lib/research/home-today.ts";
import { FREE_FLASH_DELAY_MS, FREE_FLASH_LIMIT } from "../lib/research/free-flash.ts";

// Owner, Dec 16: 「FREEでも5件のほうがいいでしょ。1件はさすがにないって。」 The home 公式発表 tab showed FREE readers one release (BLS
// PPI), because only watched-company releases among the newest-five 速報 selection were sent, and that five was all company news.
const NOW = Date.parse("2026-12-16T15:00:00Z");
const ago = minutes => new Date(NOW - minutes * 60_000).toISOString();
const SECRET = "PAID-BODY-TEXT";
const read = file => readFileSync(new URL(file, import.meta.url), "utf8");
const official = (id, minutes, extra = {}) => ({ id, title: `NVIDIA announces partnership ${id}`, translationJa: `NVIDIA、提携を発表${id}`,
  url: `https://developer.nvidia.com/blog/partner-${id}`, publisher: "NVIDIA", tickers: ["NVDA"], observedAt: ago(minutes), publishedAt: ago(minutes),
  bodyJa: `${SECRET}${id}`, bodyEn: `${SECRET}${id}`, ...extra });
const bls = { id: "900", title: "Producer Price Index News Release", translationJa: "生産者物価指数（PPI）", url: "https://www.bls.gov/news.release/archives/ppi_12162026.htm",
  publisher: "BLS", tickers: [], observedAt: ago(200), publishedAt: ago(200), bodyJa: "PPIの本文", bodyEn: "PPI body" };
// Company news (MU) fills the FREE newest-five alerts, as it does on a normal day: no company release is among them.
const news = (id, minutes) => ({ id: id.repeat(64).slice(0, 64), title: `Micron story ${id}`, url: `https://example.com/n/${id}`, publisher: "Pub", tickers: ["MU"],
  publishedAt: ago(minutes), observedAt: ago(minutes), approvedAt: ago(minutes), summaryJa: `見出し${id}`, summaryEn: `Headline ${id}`,
  impactJa: `${SECRET}${id}`, impactEn: `${SECRET}${id}`, impactLabel: "positive", confidence: "high" });
const feed = () => availableNewsPayload({ ok: true, enabled: true,
  items: ["a", "b", "c", "d", "e"].map((id, i) => news(id, 31 + i)),
  officialUpdates: [
    official("1", 10), official("2", 29), // inside the 30-minute delay
    official("3", 40), official("4", 50), official("5", 60), official("6", 70), official("7", 80), official("8", 90),
    // English only: listed in English, never in Japanese.
    official("9", 45, { translationJa: undefined, title: "NVIDIA announces agreement nine" }),
    bls,
  ] });

const ids = items => items.map(item => item.id);

test("the FREE projection carries up to five watched official headlines per language, newest first, at least 30 minutes old, headlines only", () => {
  assert.equal(FREE_OFFICIAL_PER_LANGUAGE, FREE_FLASH_LIMIT);
  assert.equal(FREE_OFFICIAL_MAX, 10);
  const f = feed();
  assert.equal(f.officialUpdates.length, 10, "every fixture passes the public check");
  const free = projectFreeNews(f, freeTechSelection(f, {}, NOW), NOW);
  // Japanese five: 3, 4, 5, 6, 7 (9 has no checked Japanese headline). English five: 3, 9, 4, 5, 6. Union, newest first.
  assert.deepEqual(ids(free.freeOfficial), ["3", "9", "4", "5", "6", "7"]);
  assert.deepEqual(ids(listedOfficialTabNews(free, "ja").filter(item => item.tickers.includes("NVDA"))).sort(), ["3", "4", "5", "6", "7"]);
  assert.deepEqual(ids(listedOfficialTabNews(free, "en").filter(item => item.tickers.includes("NVDA"))).sort(), ["3", "4", "5", "6", "9"]);
  for (const item of free.freeOfficial) {
    assert.ok(Date.parse(item.publishedAt) <= NOW - FREE_FLASH_DELAY_MS, item.id);
    for (const key of ["bodyJa", "bodyEn", "brief", "sources", "researchId", "pendingResearch"]) assert.ok(!(key in item), `${item.id} ${key}`);
  }
  assert.ok(!JSON.stringify(free.freeOfficial).includes(SECRET));
  assert.ok(!ids(free.freeOfficial).includes("1") && !ids(free.freeOfficial).includes("2"), "nothing newer than 30 minutes");
  // Non-watched releases (BLS) still pass whole, as before.
  assert.ok(free.officialUpdates.some(item => item.id === "900" && item.bodyEn === "PPI body"));
});

test("a release that states only its day waits 30 minutes from first sight", () => {
  const f = availableNewsPayload({ ok: true, enabled: true, items: [], officialUpdates: [official("20", 0, { publishedAt: undefined, publishedOn: "2026-12-16", observedAt: ago(10) })] });
  assert.deepEqual(freeOfficialHeadlines(f, NOW), []);
  f.officialUpdates[0].observedAt = ago(31);
  assert.deepEqual(ids(freeOfficialHeadlines(f, NOW)), ["20"]);
});

test("nothing else changes for FREE: 速報 rows, the 「すべて」 list, the TODAY count and the alert selection ignore the extra headlines", () => {
  const f = feed(), selected = freeTechSelection(f, {}, NOW), free = projectFreeNews(f, selected, NOW);
  // The alert selection is the five company stories; no release is among them.
  assert.deepEqual([...selected].sort(), ["a", "b", "c", "d", "e"].map(id => `news:${id.repeat(64)}`).sort());
  const { freeOfficial, ...without } = free;
  assert.ok(freeOfficial.length);
  for (const lang of ["ja", "en"]) {
    assert.deepEqual(flashRows(free, {}, lang), flashRows(without, {}, lang), lang);
    assert.ok(!flashRows(free, {}, lang).some(row => /^official:[3-9]$/.test(row.id)), "no company release reaches 速報");
    assert.deepEqual(listedOfficialNews(free, lang), listedOfficialNews(without, lang));
    assert.equal(countTodayNews(free, lang, NOW), countTodayNews(without, lang, NOW));
  }
  // The 「すべて」 list still shows the BLS release only; the 公式発表 tab adds the companies' five.
  assert.deepEqual(ids(listedOfficialNews(free, "ja")), ["900"]);
  assert.equal(listedOfficialTabNews(free, "ja").length, 6);
});

test("the browser's parser keeps freeOfficial, checks each item and sends no body even if one is offered", () => {
  const f = feed(), free = projectFreeNews(f, freeTechSelection(f, {}, NOW), NOW);
  const parsed = availableNewsPayload(JSON.parse(JSON.stringify(free)));
  assert.deepEqual(ids(parsed.freeOfficial), ids(free.freeOfficial));
  const tampered = availableNewsPayload({ ...JSON.parse(JSON.stringify(free)), freeOfficial: [official("3", 40), { id: "x", title: "bad" }] });
  assert.deepEqual(ids(tampered.freeOfficial), ["3"], "an invalid item is dropped on its own");
  assert.ok(!JSON.stringify(tampered.freeOfficial).includes(SECRET), "headline only");
  const tooMany = availableNewsPayload({ ...JSON.parse(JSON.stringify(free)), freeOfficial: Array.from({ length: 11 }, (_, i) => official(String(30 + i), 40)) });
  assert.deepEqual(tooMany.freeOfficial, []);
  assert.ok(!("freeOfficial" in availableNewsPayload({ ok: true, enabled: true, items: [], officialUpdates: [official("3", 40)] })));
});

test("PRO and the owner get the full feed exactly as before (no freeOfficial)", () => {
  const f = feed(), wire = {};
  const body = viewer => isFullAccess(viewer) ? f : projectFreeNews(f, freeTechSelection(f, wire, NOW), NOW);
  for (const viewer of [{ status: "signed-in", plan: "pro" }, { status: "signed-in", plan: "free", ownerAccount: true }, { status: "signed-in", plan: "free", isAdmin: true }]) {
    const shown = body(viewer);
    assert.equal(shown, f);
    assert.ok(!("freeOfficial" in shown));
    assert.ok(JSON.stringify(shown).includes(SECRET));
  }
  for (const viewer of [{ status: "signed-out" }, { status: "signed-in", plan: "free" }]) assert.ok(body(viewer).freeOfficial.length);
  assert.deepEqual(projectFreeWire({}, new Set()), {});
});

test("every FREE feed builder produces it, and only the home 公式発表 tab reads it", () => {
  assert.match(read("../app/api/research/news/route.ts"), /feed = projectFreeNews\(feed, freeTechSelection\(feed, wire\)\);/);
  assert.match(read("../lib/research/news-first-paint.ts"), /feed: projectFreeNews\(feed, selection\)/);
  assert.match(read("../lib/research/tech-news-access.ts"), /out\.freeOfficial = freeOfficialHeadlines\(feed, now\);/);
  const panel = read("../app/research/news/general-news-panel.tsx");
  assert.match(panel, /const official = officialOnly \? listedOfficialTabNews\(data, lang\) : listedOfficialNews\(data, lang\);/);
  // No other app or library file reads the field (the parser, the type, the builder and the tab helper aside).
  const { execSync } = process.getBuiltinModule("node:child_process");
  const readers = execSync("git grep -l freeOfficial -- app lib", { cwd: new URL("..", import.meta.url), encoding: "utf8" }).trim().split("\n").sort();
  assert.deepEqual(readers, ["app/research/news/general-news-panel.tsx", "lib/research/general-news.ts", "lib/research/home-today.ts", "lib/research/tech-news-access.ts"]);
});
