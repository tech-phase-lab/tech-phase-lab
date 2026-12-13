import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { parseCompanyWire, parseTopicWire } from "../lib/research/company-wire.ts";
import { freeTechSelection, projectFreeNews, projectFreeWire } from "../lib/research/tech-news-access.ts";
import { stockNewsWire } from "../lib/research/home-stock-news.ts";
import { topicCards } from "../lib/research/topics.ts";
import { homePulseItems } from "../lib/research/news-pulse-items.ts";
import { flashRows } from "../lib/research/flash-rows.ts";

// Owner, Dec 1: 注目トピック is real time for everyone, FREE included (since Dec 6 without the 22 watched companies, which belong to
// ハイテク速報; the home band still carries them). The 30-minute, newest-five rule
// stays on ハイテク速報 only, and none of ハイテク速報's own sources (Yahoo Finance, Google News) reaches 注目トピック through this.
const read = path => readFileSync(new URL(path, import.meta.url), "utf8");
const now = Date.parse("2026-12-01T08:30:00Z");
const iso = minutes => new Date(now - minutes * 60_000).toISOString();
const row = (id, titleEn, titleJa, minutes, source = "stocknews") => ({ id, titleEn, titleJa, shortJa: titleJa, publisher: "Reuters", origin: "third-party",
  url: `https://news.example/${id}`, publishedAt: iso(minutes), source });
// Six fresh Stock News API stories about watched companies, the newest one minute old, and the same companies' Yahoo / Google rows.
const full = parseCompanyWire({ ok: true, items: {
  NVDA: [row("n1", "Nvidia wins a large order from Meta", "エヌビディア、メタから大型受注", 1), row("ny", "Nvidia ships a new rack system", "エヌビディアが新ラックを出荷", 2, "yahoo")],
  MSFT: [row("m1", "Microsoft raises its cloud prices", "マイクロソフト、クラウド値上げ", 3), row("mg", "Microsoft stock moves early", "マイクロソフト株が早朝に変動", 4, "gnews")],
  AAPL: [row("a1", "Apple opens a factory in Texas", "アップル、テキサスに工場", 5)],
  AMD: [row("d1", "AMD ships its new accelerator", "AMD、新型アクセラレータ出荷", 6)],
  TSM: [row("t1", "TSMC monthly sales jump", "TSMC月次売上が急増", 7)],
  MU: [row("u1", "Micron lifts its HBM forecast", "マイクロン、HBM見通し引き上げ", 8)],
  MKT: [row("k1", "Treasury yields rise on Fed bets", "米国債利回りが上昇", 9)],
  // Owner, Dec 6: 注目トピック covers the market and every other large-cap tech company (the watched ones belong to ハイテク速報).
  ORCL: [row("o1", "Oracle signs a cloud deal with OpenAI", "オラクル、OpenAIとクラウド契約", 10)],
  INTC: [row("i1", "Intel names a new foundry chief", "インテル、新たなファウンドリー責任者を任命", 11)],
  QCOM: [row("q1", "Qualcomm wins a modem order", "クアルコム、モデムを受注", 12)],
  CRM: [row("c1", "Salesforce raises its revenue outlook", "セールスフォース、売上見通しを引き上げ", 13)],
} }).items;
const news = { ok: true, enabled: false, items: [] };
// What the two routes send a FREE viewer.
const selection = freeTechSelection(news, full, now);
const freeWireAnswer = JSON.parse(JSON.stringify({ ok: true, items: projectFreeWire(full, selection), stockNews: stockNewsWire(full) }));

test("注目トピック has no delay and no five-item limit for FREE, and shows what PRO sees (owner, Dec 1 and Dec 13)", () => {
  // The limited answer alone would hold none of these fresh stories (that is ハイテク速報's rule).
  assert.equal(stockNewsWire(parseCompanyWire(freeWireAnswer).items).NVDA, undefined, "ハイテク速報's items hold back the fresh NVDA story");
  const wire = parseTopicWire(freeWireAnswer);
  const feed = projectFreeNews(news, selection);
  const free = topicCards(feed, wire, "ja");
  const pro = topicCards(news, full, "ja");
  assert.deepEqual(free.map(card => card.id), pro.map(card => card.id), "FREE sees exactly what PRO sees");
  assert.ok(free.length > 5, "more than five");
  // Owner, Dec 13: the watched companies' stories are in too (none is in ハイテク速報 from another source here).
  assert.deepEqual(free.map(card => card.id), ["wire-n1", "wire-m1", "wire-a1", "wire-d1", "wire-t1", "wire-u1", "wire-k1", "wire-o1", "wire-i1", "wire-q1", "wire-c1"]);
  assert.equal(Date.parse(free[0].at), now - 60_000, "a one-minute-old story at once");
  // The home band reads the same list, in the same order.
  assert.deepEqual(homePulseItems(feed, "ja", now, wire, 400).map(item => item.id), free.map(card => card.id));
});

test("no ハイテク速報 source reaches 注目トピック through the unlimited field", () => {
  const forged = { ...freeWireAnswer, stockNews: { NVDA: [row("ny", "Nvidia ships a new rack system", "エヌビディアが新ラックを出荷", 2, "yahoo")] } };
  const wire = parseTopicWire(JSON.parse(JSON.stringify(forged)));
  assert.ok(!Object.values(wire).flat().some(item => item.id === "ny"), "a Yahoo row in stockNews is ignored");
  assert.ok(!Object.values(stockNewsWire(full)).flat().some(item => item.source !== "stocknews"), "the route sends Stock News API rows only");
  assert.deepEqual(parseTopicWire({ ok: true, items: full }), full, "a PRO answer (no stockNews field) is used as it is");
});

test("ハイテク速報's FREE rule is unchanged: 30 minutes behind, newest five, its pages ignore the new fields", () => {
  const items = parseCompanyWire(freeWireAnswer).items;
  assert.deepEqual(items, parseCompanyWire({ ok: true, items: projectFreeWire(full, selection) }).items, "the limited items are what they were");
  assert.ok(!("stockNews" in parseCompanyWire(freeWireAnswer)));
  const limitedFeed = projectFreeNews(news, selection);
  const shown = flashRows(limitedFeed, items, "ja").filter(row => row.kind === "news");
  assert.ok(shown.every(row => Date.parse(row.at) <= now - 30 * 60_000), "nothing newer than 30 minutes");
  assert.ok(shown.length <= 5);
  // The routes and the first paint keep the projection for ハイテク速報.
  assert.match(read("../app/api/research/company-wire/route.ts"), /const home = withoutTopicOnly\(items\);\n    return Response\.json\(\{ ok: true, items: projectFreeWire\(home, freeTechSelection\(feed, home\)\), stockNews: stockNewsWire\(items\)/);
  assert.match(read("../app/api/research/news/route.ts"), /feed = projectFreeNews\(feed, freeTechSelection\(feed, wire\)\);/);
  for (const path of ["../app/research/news/flash-page.tsx", "../app/research/companies/company-activity.tsx", "../app/research/use-alerts-unread.ts", "../lib/research/flash-rows.ts"]) {
    assert.doesNotMatch(read(path), /parseTopicWire|stockNews/, `${path} reads only the limited answer`);
  }
});
