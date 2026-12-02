import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { stripTypeScriptTypes } from "node:module";
import { OWNER_ACCOUNT_ID, PRODUCTION_OWNER_ACCOUNT_ID, isOwnerAccount } from "../lib/membership/entitlements.ts";
import { freeTechSelection, isFullAccess, projectFreeNews, projectFreeWire } from "../lib/research/tech-news-access.ts";
import { flashRows } from "../lib/research/flash-rows.ts";
import { buildNotebook } from "../lib/research/stock-notebook.ts";
import { PRO_ONLY_FEATURES } from "../lib/research/pro-features.ts";

// Owner, Dec 2: 銘柄手帳 is all FREE. The one exception is the ハイテク速報 inside it, which keeps the FREE rule of /research/news
// (30 minutes behind, newest first, the latest five), applied by the same server routes (/api/research/news, /api/research/company-wire).
const read = path => readFileSync(new URL(path, import.meta.url), "utf8");

// The weekly-moves route with the membership read and the price reader replaced (the viewer and fixed closes); the real week arithmetic.
globalThis.__notebookViewer = { status: "signed-out", plan: "free" };
globalThis.__notebookBars = {
  NVDA: [{ date: "2026-12-01", close: 110 }, { date: "2026-11-27", close: 100 }],
  MU: [{ date: "2026-12-01", close: 95 }, { date: "2026-11-27", close: 100 }],
};
const routeSource = read("../app/api/research/notebook-week/route.ts")
  .replace('import { getMembership } from "@/lib/membership/server";', "const getMembership = async () => globalThis.__notebookViewer;")
  .replace('import { loadReturnsFor, themePricesConfigured } from "@/lib/research/theme-prices";',
    "const themePricesConfigured = () => true; const loadReturnsFor = async () => ({ bars: globalThis.__notebookBars });")
  .replace('from "@/lib/research/watchlist-week";', `from ${JSON.stringify(new URL("../lib/research/watchlist-week.ts", import.meta.url).href)};`);
assert.ok(!routeSource.includes("@/"), "every import replaced");
const route = await import("data:text/javascript;base64," + Buffer.from(stripTypeScriptTypes(routeSource)).toString("base64"));

const week = async viewer => {
  globalThis.__notebookViewer = viewer;
  const realNow = Date.now;
  Date.now = () => Date.parse("2026-12-02T03:00:00Z"); // Wed 12/2 12:00 JST: the week of 11/30
  try { const response = await route.GET(new Request("https://techphase.app/api/research/notebook-week?tickers=NVDA,MU")); return { status: response.status, body: await response.json() }; }
  finally { Date.now = realNow; }
};

test("a FREE member gets every stock's weekly move, not just the counts", async () => {
  const { status, body } = await week({ status: "signed-in", plan: "free", accessExpiresAt: 0, userId: "user_free", isAdmin: false, testing: false });
  assert.equal(status, 200);
  assert.equal(body.ok, true);
  assert.deepEqual(body.ranked.map(item => item.ticker), ["NVDA", "MU"]);
  assert.equal(Math.round(body.ranked[0].change), 10);
  assert.equal(Math.round(body.ranked[1].change), -5);
  assert.equal(body.up, 1); assert.equal(body.down, 1);
  assert.doesNotMatch(read("../app/api/research/notebook-week/route.ts"), /proPageAllowed|\bfull\b/);
});

test("signed out: the moves still ask to sign in (owner pack account-cancel-notebook-1202, section 3), with no figures", async () => {
  const { status, body } = await week({ status: "signed-out", plan: "free" });
  assert.equal(status, 401);
  assert.deepEqual(body, { ok: false, error: "sign-in" });
  assert.match(read("../app/research/notebook/week-moves.tsx"), /state === "sign-in" && !sample \? <p className=\{styles\.note\}>\{t\("ログインすると、今週の値動きが見られます。"/);
});

test("FREE notebook screens show the entries and each stock's move, with no FREE / PRO line", () => {
  const book = read("../app/research/notebook/stock-notebook.tsx");
  assert.match(book, /<div className=\{styles\.details\}>/);
  assert.doesNotMatch(book, /full \?|useMemberDisplay|件数のみ表示|PRO版は、中身まで読めます/);
  const moves = read("../app/research/notebook/week-moves.tsx");
  assert.match(moves, /const rows = shown\?\.ranked;/);
  assert.doesNotMatch(moves, /useMemberDisplay|上昇・下落の数のみ|PRO版は、どの銘柄/);
  for (const css of ["../app/research/notebook/stock-notebook.module.css", "../app/research/notebook/week-moves.module.css"]) assert.doesNotMatch(read(css), /^\.lock/m, css);
});

test("銘柄手帳 is no longer listed as PRO-only, nor in the PRO tour, and stays on the FREE card, not the PRO card", () => {
  assert.ok(!PRO_ONLY_FEATURES.some(feature => /銘柄手帳|Stock Notebook|ウォッチリストの振り返り|weekly review/i.test(`${feature.ja} ${feature.en} ${feature.descriptionJa}`)));
  const cards = read("../app/research/plan-cards.tsx");
  const free = cards.slice(cards.indexOf("const free: Group[]"), cards.indexOf("const pro: Group[]"));
  const pro = cards.slice(cards.indexOf("const pro: Group[]"), cards.indexOf("return { free, pro }"));
  assert.match(free, /t\("銘柄手帳", "Stock Notebook"\)/);
  assert.doesNotMatch(pro, /銘柄手帳|Stock Notebook/);
  assert.doesNotMatch(read("../app/research/pro-experience/phone-alerts-side.tsx"), /ja: "銘柄手帳/);
  const policy = read("../docs/TECH-PHASE-FREE-PRO-POLICY-2026-10-25.md").split("\n");
  for (const line of [policy[19], policy[28]]) assert.match(line, /^- ~~ウォッチリストの振り返り.*~~（2026-12-02 オーナー指示: 銘柄手帳は全部FREE（中のハイテク速報だけ30分遅れ・新着5件）。10月26日の機能分けでFREEと決定済み）$/);
});

// The high-tech alerts inside the notebook: the routes' answer for that viewer, put through the notebook's own builder.
const NOW = Date.parse("2026-12-02T03:00:00Z");
const ago = minutes => new Date(NOW - minutes * 60_000).toISOString();
const story = (n, minutes, ticker) => ({ id: n.repeat(64).slice(0, 64), title: `T${n}`, url: `https://example.com/${n}`, publisher: "Pub", tickers: [ticker],
  publishedAt: ago(minutes), observedAt: ago(minutes), approvedAt: ago(minutes), summaryJa: `見出し${n}`, summaryEn: `Headline ${n}`, impactJa: "-", impactEn: "-", impactLabel: "positive", confidence: "high" });
const feed = () => ({ ok: true, enabled: true, items: [story("1", 3, "NVDA"), story("2", 20, "MU"), story("3", 45, "AMD"), story("4", 120, "NVDA"), story("5", 300, "MU"),
  story("6", 600, "AMD"), story("7", 900, "NVDA"), story("8", 1200, "MU"), story("9", 1500, "AMD")] });
const wire = () => ({ MU: [{ id: "w1", titleEn: "Micron opens new memory plant", titleJa: "マイクロンが新工場", shortJa: null, publisher: "Wire", origin: "wire", url: "https://example.com/w1", publishedAt: ago(5) }] });
function notebookFor(viewer) {
  let shownFeed = feed(), shownWire = wire();
  if (!isFullAccess(viewer)) { const selected = freeTechSelection(shownFeed, shownWire, NOW); shownFeed = projectFreeNews(shownFeed, selected); shownWire = projectFreeWire(shownWire, selected); }
  return buildNotebook({ tickers: ["NVDA", "MU", "AMD"], now: NOW, clock: NOW, lang: "ja", rows: flashRows(shownFeed, shownWire, "ja"), targets: [], events: [] });
}

test("FREE (signed out or signed in): the notebook's high-tech alerts are 30 minutes behind, newest first, the latest five", () => {
  for (const viewer of [{ status: "signed-out", plan: "free" }, { status: "signed-in", plan: "free", isAdmin: false, testing: false, userId: "user_free" }]) {
    const news = notebookFor(viewer).news;
    assert.deepEqual(news.map(item => item.title), ["見出し3", "見出し4", "見出し5", "見出し6", "見出し7"]);
    assert.ok(news.every(item => Date.parse(item.at) <= NOW - 30 * 60_000));
  }
  // The notebook does not fetch on its own: only the server-limited routes feed it.
  const data = read("../app/research/notebook/notebook-data.ts");
  assert.match(data, /getJson\("\/api\/research\/news"/);
  assert.match(data, /getJson\("\/api\/research\/company-wire"/);
  for (const name of ["news", "company-wire"]) assert.match(read(`../app/api/research/${name}/route.ts`), /viewerHasFullNews\(\)/, name);
});

test("owner accounts (OWNER_ACCOUNT_ID, PRODUCTION_OWNER_ACCOUNT_ID) keep the whole notebook: every move and every alert, live", async () => {
  for (const userId of [OWNER_ACCOUNT_ID, PRODUCTION_OWNER_ACCOUNT_ID]) {
    assert.equal(isOwnerAccount(userId), true);
    // As getMembership answers for the owner (lib/membership/server.ts): ownerAccount set, plan "pro" through ownerMode.
    const news = notebookFor({ status: "signed-in", plan: "pro", isAdmin: true, ownerMode: true, ownerAccount: true, testing: false, userId }).news;
    assert.ok(news.some(item => item.title === "見出し1"), "the 3-minute-old story is there");
    assert.ok(news.some(item => item.title.includes("マイクロン")), "the wire headline is there");
    assert.equal(news.filter(item => item.title.startsWith("見出し")).length, 9);
  }
  for (const userId of [OWNER_ACCOUNT_ID, PRODUCTION_OWNER_ACCOUNT_ID]) {
    // Also while the owner tries the site as FREE (testing): the moves are FREE now.
    for (const viewer of [{ status: "signed-in", plan: "pro", isAdmin: true, ownerMode: true, ownerAccount: true, testing: false, userId },
      { status: "signed-in", plan: "free", isAdmin: true, ownerMode: false, ownerAccount: false, testing: true, userId }]) {
      const { status, body } = await week(viewer);
      assert.equal(status, 200);
      assert.equal(body.ranked.length, 2, "the owner gets each stock's move");
    }
  }
  // The owner-only sample button stays for the owner's accounts.
  assert.match(read("../app/research/notebook/week-moves.tsx"), /const owner = ownerAccount \|\| ownerRole;[\s\S]*\{owner && <button/);
});

// Owner, Dec 2: 銘柄手帳 is FREE, and FREE screens use no gold. Every colour in the notebook's styles and markup is checked: none may sit
// in the gold / amber hue band (the site's #d9b56a, #b8975a and their rgba forms included).
test("銘柄手帳 uses no gold anywhere (CSS and TSX)", async () => {
  const { readdirSync } = await import("node:fs");
  const dir = new URL("../app/research/notebook/", import.meta.url);
  const gold = [];
  for (const name of readdirSync(dir).filter(file => /\.(css|tsx|ts)$/.test(file))) {
    const source = readFileSync(new URL(name, dir), "utf8");
    assert.doesNotMatch(source, /\bgold\b|goldenrod/i, name);
    for (const match of source.matchAll(/#([0-9a-f]{6}|[0-9a-f]{3})\b|rgba?\((\d+),\s*(\d+),\s*(\d+)/gi)) {
      let r, g, b;
      if (match[1]) { const hex = match[1].length === 3 ? [...match[1]].map(c => c + c).join("") : match[1]; [r, g, b] = [0, 2, 4].map(i => parseInt(hex.slice(i, i + 2), 16)); }
      else [r, g, b] = [match[2], match[3], match[4]].map(Number);
      const max = Math.max(r, g, b) / 255, min = Math.min(r, g, b) / 255, light = (max + min) / 2, delta = max - min;
      if (!delta) continue;
      const saturation = delta / (1 - Math.abs(2 * light - 1));
      const hue = max === r / 255 ? 60 * (((g - b) / 255 / delta) % 6) : max === g / 255 ? 60 * ((b - r) / 255 / delta + 2) : 60 * ((r - g) / 255 / delta + 4);
      const h = (hue + 360) % 360;
      if (h >= 25 && h <= 60 && saturation > 0.25) gold.push(`${name}: ${match[0]}`);
    }
  }
  assert.deepEqual(gold, []);
  const css = read("../app/research/notebook/screen.module.css");
  assert.match(css, /\.ribbon \{[^}]*background:#5de0b0;/, "the ribbon is mint");
  assert.match(css, /\.listButton \{[^}]*border-bottom:1px solid #5de0b0;/, "the list button's underline is mint");
});
