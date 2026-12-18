import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { ALERTS_ACCESS_HEADER, FULL_REREAD_LIMIT, alertsAccessHeader, isFullAccess, needsFullReread, servedAccess } from "../lib/research/tech-news-access.ts";
import { renewIdentityWhenReady } from "../lib/research/member-recovery.ts";
import { RETAIL_DEAL, isNotNews, wireStories } from "../lib/research/wire-stories.ts";

const read = path => readFileSync(new URL(`../${path}`, import.meta.url), "utf8");

// PRO audit on production, Nov 29 2026 (HQ's PRO account, 390 px and desktop, JA and EN).

test("the owner's accounts get the full 速報 data, as the page already shows them (owner rule, Nov 13)", () => {
  // The page treats ownerAccount as full; the API must not send FREE to it, e.g. while the admin second factor is pending.
  assert.equal(isFullAccess({ status: "signed-in", plan: "free", isAdmin: false, ownerAccount: true }), true);
  // Previewing a member plan still shows that plan.
  assert.equal(isFullAccess({ status: "signed-in", plan: "free", isAdmin: true, ownerAccount: true, testing: true }), false);
  // Nobody else changes.
  assert.equal(isFullAccess({ status: "signed-in", plan: "free", isAdmin: false, ownerAccount: false }), false);
  assert.equal(isFullAccess({ status: "signed-in", plan: "pro" }), true);
  assert.equal(isFullAccess({ status: "signed-out", plan: "free", ownerAccount: true }), false);
  assert.equal(isFullAccess(null), false);
});

test("both 速報 routes say which view they sent", () => {
  assert.deepEqual(alertsAccessHeader(true), { [ALERTS_ACCESS_HEADER]: "full" });
  assert.deepEqual(alertsAccessHeader(false), { [ALERTS_ACCESS_HEADER]: "free" });
  assert.equal(servedAccess(new Headers({ [ALERTS_ACCESS_HEADER]: "free" })), "free");
  assert.equal(servedAccess(new Headers({ [ALERTS_ACCESS_HEADER]: "full" })), "full");
  assert.equal(servedAccess(new Headers()), null);
  assert.equal(servedAccess(new Headers({ [ALERTS_ACCESS_HEADER]: "pro" })), null);
  const news = read("app/api/research/news/route.ts");
  assert.match(news, /Response\.json\(feed, \{ headers: \{ \.\.\.headers, \.\.\.alertsAccessHeader\(full\),/);
  const wire = read("app/api/research/company-wire/route.ts");
  assert.match(wire, /if \(await fullAccess\) return Response\.json\(\{ \.\.\.parsed, items \}, \{ headers: \{ \.\.\.headers, \.\.\.alertsAccessHeader\(true\) \} \}\);/);
  assert.match(wire, /projectFreeWire\(home, freeTechSelection\(feed, home\)\), stockNews: stockNewsWire\(items\) \}, \{ headers: \{ \.\.\.headers, \.\.\.alertsAccessHeader\(false\) \} \}\);/);
  // The answers stay private to the viewer.
  assert.match(read("lib/research/tech-news-server.ts"), /"Cache-Control": "private, no-store", Vary: "Cookie"/);
});

test("a FREE answer is read again once full access is confirmed, a bounded number of times", () => {
  // Production, Nov 29: the first reads of a PRO member raced the sign-in renewal; the company headlines came back FREE (17 instead of
  // 205) and stayed so for a minute, so the page showed 2 pages instead of 9.
  assert.equal(needsFullReread(true, true, "free", 0), true);
  assert.equal(needsFullReread(true, true, "free", FULL_REREAD_LIMIT - 1), true);
  assert.equal(needsFullReread(true, true, "free", FULL_REREAD_LIMIT), false);
  assert.equal(needsFullReread(true, false, "free", 0), false, "not before the membership check has settled");
  assert.equal(needsFullReread(false, true, "free", 0), false, "a FREE viewer is not re-read");
  assert.equal(needsFullReread(true, true, "full", 0), false);
  assert.equal(needsFullReread(true, true, null, 0), false);
  const page = read("app/research/news/flash-page.tsx");
  assert.match(page, /return \{ payload: availableNewsPayload\(await response\.json\(\)\), access: servedAccess\(response\.headers\) \};/);
  assert.match(page, /const access = servedAccess\(response\.headers\);/);
  assert.match(page, /if \(!needsFullReread\(full, memberSettled, served\[kind\], rereads\.current\[kind\]\)\) continue;/);
  assert.match(page, /wakeNews\.current = \(\) => poller\.wake\(\);/);
  assert.match(page, /wakeWire\.current = \(\) => \{ if \(active\) void run\(\); \};/);
  // The full list replacing a FREE one does not mark a hundred stories as new.
  assert.match(page, /if \(!\(access === "full" && wireAccess === "free"\)\) markFresh\(fresh\);/);
  assert.match(page, /if \(!\(access === "full" && newsAccess === "free"\)\) markFresh\(fresh\);/);
  // FREE / PRO on the page itself is unchanged.
  assert.match(page, /const full = memberPlan === "pro" \|\| ownerAccount \|\| ownerRole;/);
  assert.match(page, /const rows = full \? allRows : freeFlashRows\(allRows/);
});

test("スマホ通知 waits for the identity SDK instead of showing 'could not check' to a signed-out visitor", async () => {
  // Production, Nov 29: a signed-out visitor saw 「通知の状態を確認できませんでした」 with a retry button instead of the sign-in link.
  let loaded = false;
  const refresh = async () => { if (!loaded) throw Error("identity-loading"); return false; };
  setTimeout(() => { loaded = true; }, 30);
  assert.equal(await renewIdentityWhenReady(() => refresh, new AbortController().signal, { stepMs: 5 }), false);
  assert.equal(await renewIdentityWhenReady(() => async () => true, new AbortController().signal), true);
  // A member whose renewal finished (void) counts as signed in.
  assert.equal(await renewIdentityWhenReady(() => async () => undefined, new AbortController().signal), true);
  // Other failures and a timeout still fail as before.
  await assert.rejects(renewIdentityWhenReady(() => async () => { throw Error("network"); }, new AbortController().signal), /network/);
  await assert.rejects(renewIdentityWhenReady(() => async () => { throw Error("identity-loading"); }, new AbortController().signal, { waitMs: 20, stepMs: 5 }), /identity-loading/);
  const controller = new AbortController(); controller.abort(Error("stop"));
  await assert.rejects(renewIdentityWhenReady(() => async () => true, controller.signal), /stop/);
  const settings = read("app/research/notification-settings.tsx");
  assert.match(settings, /if \(config\.reason === "sign-in" && await renewIdentityWhenReady\(\(\) => refreshRef\.current, signal\)\) \{/);
  assert.match(settings, /if \(check\.status === 401 && await renewIdentityWhenReady\(\(\) => refreshRef\.current, signal\)\) check = await ask\(\);/);
  assert.match(settings, /useEffect\(\(\) => \{ refreshRef\.current = refreshIdentity; \}, \[refreshIdentity\]\);/);
  // The sign-in state still shows the existing sign-in link.
  assert.match(settings, /if \(config\.reason === "sign-in" \|\| config\.reason === "pro-required"\) \{ setState\(config\.reason\); return; \}/);
});

// Headlines from the production company feed, Nov 28-29.
const DEALS = [
  "Black Friday Nintendo deals are still live: We found Switch 2 consoles, games, and accessories on sale",
  "SanDisk Extreme PRO CFexpress Type B Memory Card Drops by $111 for Cyber Monday",
  "Forget Sky-High Storage Prices, SanDisk 1TB Extreme Portable SSD Is Now at an All-Time Low on Amazon",
  "Best Black Friday SSD deal: SanDisk 1TB Pokémon Portable SSD is on sale at $169.99",
  "Get plenty more storage for less with this Cyber Monday deal on the SANDISK 4TB NVMe SSD",
  "Microsoft Surface Laptop 8 with 2.3K 120 Hz touchscreen, Snapdragon X2 Elite drops to lowest price yet on Amazon",
];
const NEWS = [
  "Black Friday Online Spending Hits $13.1 Billion: How ChatGPT, Google Gemini Are Changing the Way Americans Shop",
  "Palantir signs $300 million deal with Poland to bring AI to military operations",
  "Bloom Energy's $367 Million Quanta Deal Puts a Number on the Hype",
  "Micron Stock at Risk as GF Flags 2027 DRAM Price Cuts and a Death Cross Nears",
  "Vertiv stock: Baird cuts price target to $200",
  "Nvidia stock drops 26% in November, worst month since April 2022",
  "Microsoft Wyoming data center power: deal details",
  "TrendForce sees DRAM prices falling from 2028; memory stocks down 45% since Sept. 30",
];

test("shopping deals are not company news on ハイテク速報; business deals and spending figures are", () => {
  for (const title of DEALS) { assert.ok(RETAIL_DEAL.test(title), title); assert.ok(isNotNews(title), title); }
  for (const title of NEWS) assert.ok(!RETAIL_DEAL.test(title), title);
  const item = (id, titleEn, titleJa) => ({ id, titleEn, titleJa, shortJa: null, publisher: "Pub", origin: "third-party", url: `https://example.com/${id}`, publishedAt: "2026-11-28T19:01:05Z" });
  const wire = { SNDK: [item("d1", DEALS[0], "ブラックフライデーの任天堂セール継続中：Switch 2本体、ゲーム、アクセサリーが割引中"), item("n1", "SanDisk and Kioxia test AI storage with Nvidia", "サンディスクとキオクシア、エヌビディアとAIストレージを試験")] };
  for (const lang of ["ja", "en"]) assert.deepEqual(wireStories(wire, lang).map(story => story.id), ["n1"], lang);
});

test("the shopping-deal pattern is the same on the site and in the collector", () => {
  const python = read("scripts/research/company_wire.py");
  const block = python.match(/RETAIL_DEAL_EN = \(\n([\s\S]*?)\n\)/)[1];
  const pattern = [...block.matchAll(/r'((?:[^'\\]|\\.)*)'/g)].map(match => match[1]).join("");
  assert.equal(pattern, RETAIL_DEAL.source);
  assert.match(python, /\n    \(RETAIL_DEAL_EN, re\.I\),\n/);
});

test("one issuer article posted at two addresses is one 速報 row (production, Nov 23: Gemini API file slicing twice)", async () => {
  const { flashRows } = await import("../lib/research/flash-rows.ts");
  const google = (id, url, extra) => ({ id, publisher: "Alphabet / Google IR", url, tickers: ["GOOGL"], observedAt: "2026-11-23T18:05:19Z", ...extra });
  const feed = { officialUpdates: [
    google("5556", "https://blog.google/innovation-and-ai/models-and-research/gemini-models/file-slicing-controls/",
      { title: "Introducing file slicing controls in the Gemini API", translationJa: "Gemini APIにファイルスライシング制御を導入", publishedOn: "2026-11-23", observedAt: "2026-11-23T18:01:55Z" }),
    google("5558", "https://blog.google/innovation-and-ai/technology/developers-tools/file-slicing-controls/",
      { title: "Introducing file slicing controls in the Gemini API to reduce token costs for large PDFs, Office files, and multimedia",
        translationJa: "Gemini APIにファイルスライス制御を導入、PDFやOfficeファイル等の大容量ファイル処理のトークンコスト削減を実現", publishedAt: "2026-11-23T16:12:00Z", publishedOn: "2026-11-23" }),
    // A different article on the same site stays (Dec 18: a consumer Photos post would no longer be listed at all).
    google("5560", "https://blog.google/innovation-and-ai/infrastructure-and-cloud/google-cloud/ironwood-tpu-general-availability/",
      { title: "Google Cloud launches Ironwood TPUs for all customers", translationJa: "Google Cloud、Ironwood TPUを全顧客に提供開始", publishedAt: "2026-11-23T17:00:00Z" }),
  ] };
  for (const lang of ["ja", "en"]) {
    const rows = flashRows(feed, {}, lang).filter(row => row.kind === "news");
    assert.deepEqual(rows.map(row => row.id), ["official:5560", "official:5558"], lang);
    assert.equal(rows.find(row => row.id === "official:5558").timeKind, "published", "the copy with a stated time is kept");
  }
});

test("FREE gets the newest five in the language it reads (production, Nov 29: the Japanese FREE page showed three)", async () => {
  const { freeTechSelection, projectFreeWire } = await import("../lib/research/tech-news-access.ts");
  const { flashRows } = await import("../lib/research/flash-rows.ts");
  const { freeFlashRows } = await import("../lib/research/free-flash.ts");
  const now = Date.parse("2026-11-29T03:05:00Z");
  const at = minutes => new Date(now - minutes * 60_000).toISOString();
  const titles = ["Micron opens new memory plant in Idaho", "Nvidia ships Rubin samples to cloud partners", "AMD wins exascale supercomputer order",
    "Broadcom signs custom accelerator contract", "TSMC raises capital spending plan for 2027", "Arista unveils 1.6T switch family",
    "Marvell names new chief financial officer"];
  const item = (id, ticker, minutes, titleJa) => [ticker, { id, titleEn: titles[Number(id.slice(1))], titleJa, shortJa: null, publisher: "Pub", origin: "third-party", url: `https://example.com/${id}`, publishedAt: at(minutes) }];
  // The two newest stories have no Japanese headline yet.
  const entries = [item("w0", "MU", 31, null), item("w1", "NVDA", 34, null), item("w2", "AMD", 40, "AMD、エクサスケール機を受注"),
    item("w3", "AVGO", 45, "ブロードコム、カスタム加速器の契約"), item("w4", "TSM", 50, "TSMC、2027年の設備投資計画を引き上げ"),
    item("w5", "ANET", 55, "アリスタ、1.6Tスイッチを発表"), item("w6", "MRVL", 60, "マーベル、新CFOを指名")];
  const wire = {};
  for (const [ticker, row] of entries) (wire[ticker] ??= []).push(row);
  const feed = { ok: true, enabled: true, items: [], officialUpdates: [], analystUpdates: [] };
  const selected = freeTechSelection(feed, wire, now);
  const freeWire = projectFreeWire(wire, selected);
  const shown = lang => freeFlashRows(flashRows(feed, freeWire, lang), now).map(row => row.id);
  assert.deepEqual(shown("ja"), ["wire:w2", "wire:w3", "wire:w4", "wire:w5", "wire:w6"]);
  assert.deepEqual(shown("en"), ["wire:w0", "wire:w1", "wire:w2", "wire:w3", "wire:w4"]);
  // Each language's five, and nothing else, is sent.
  assert.equal(selected.size, 7);
});
