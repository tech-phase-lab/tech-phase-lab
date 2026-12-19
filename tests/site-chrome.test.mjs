import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { stripTypeScriptTypes } from "node:module";
import { isOwnerAccount, resolveAdmin, OWNER_ACCOUNT_ID } from "../lib/membership/entitlements.ts";

const read = path => readFileSync(new URL(`../${path}`, import.meta.url), "utf8");
async function load(path, replacements = []) {
  let source = read(path);
  for (const [from, to] of replacements) source = source.replace(from, to);
  return import("data:text/javascript;base64," + Buffer.from(stripTypeScriptTypes(source)).toString("base64"));
}

test("only the approved owner account gets the Owner label, never an admin role", () => {
  assert.equal(isOwnerAccount(OWNER_ACCOUNT_ID), true);
  for (const id of ["user_other", "", null, undefined, OWNER_ACCOUNT_ID + "x", OWNER_ACCOUNT_ID.toLowerCase()]) assert.equal(isOwnerAccount(id), false);
  assert.equal(resolveAdmin("user_other", { role: "admin" }), true);
  assert.equal(isOwnerAccount("user_other"), false);
  const server = read("lib/membership/server.ts");
  assert.match(server, /ownerAccount: isOwnerAccount\(userId\) && testPlan === null/);
  const route = read("app/api/research/member/route.ts");
  assert.match(route, /ownerAccount: "ownerAccount" in membership && membership.ownerAccount === true/);
  const provider = read("app/research/member-display-provider.tsx");
  assert.match(provider, /setOwnerAccount\(member\.status === "signed-in" && member\.ownerAccount === true\)/);
});

test("header label follows the plan in both languages; signed-out reads FREE", async () => {
  const header = read("app/research/site-header.tsx");
  const fn = header.slice(header.indexOf("export function planLabel"), header.indexOf("export function reloadPage"));
  const { planLabel } = await import("data:text/javascript;base64," + Buffer.from(stripTypeScriptTypes(fn)).toString("base64"));
  assert.equal(planLabel("ja", "pro", true), "運営者");
  assert.equal(planLabel("en", "pro", true), "Owner");
  assert.equal(planLabel("ja", "pro", false), "PRO");
  assert.equal(planLabel("en", "pro", false), "PRO");
  assert.equal(planLabel("ja", "free", false), "FREE");
  assert.equal(planLabel("en", null, false), "FREE");
  // Dec 18: an owner label from the remembered view alone keeps its place but is not drawn (tests/desk-open-no-flash-1218.test.mjs).
  assert.match(header, /<span>RESEARCH ·<\/span><span className=\{styles.planName\} style=\{ownerAccount && ownerPending \? hold : undefined\}>\{planLabel\(lang, plan, ownerAccount\)\}<\/span>/);
  // PRO members and the owner see the gold reload ring where FREE readers see the gold PRO button.
  assert.match(header, /const member = ownerAccount \|\| plan === "pro";/);
  assert.match(header, /className=\{`\$\{styles\.ring\}/);
  assert.match(header, /aria-label=\{ja \? "PROを見る" : "Explore PRO"\}/);
  // Order on the right: JA/EN, plan button, menu.
  assert.ok(header.indexOf(">JA</button>") < header.indexOf("styles.ring") && header.indexOf("styles.pro}") < header.indexOf("aria-controls=\"site-menu\""));
  const css = read("app/research/site-header.module.css");
  // The ring only glows softly; the arrow turns once when pressed (no orbit or countdown).
  assert.match(css, /\.spinOnce > svg:last-child \{ animation:spin \.7s cubic-bezier\(\.4,0,\.2,1\) infinite; \}/); // turns until the page reloads (owner, Oct 28)
  assert.doesNotMatch(css, /stroke-dashoffset|orbit/);
  // Reload is also in the menu for every reader.
  assert.match(header, /ja \? "再読み込み" : "Refresh"\}<\/button>/);
});

test("first visit follows the browser language; a saved choice wins", async () => {
  const { browserLanguage } = await load("app/research/use-research-language.ts", [[/^"use client";/, ""], [/import \{ useContext, useEffect, useSyncExternalStore \} from "react";/, "const useContext=()=>{},useEffect=()=>{},useSyncExternalStore=()=>{};"], [/import \{ writeResearchLanguageCookie \} from "@\/lib\/research\/research-language-cookie";/, "const writeResearchLanguageCookie=()=>{};"], [/import \{ ServerResearchLanguage \} from "\.\/research-language-provider";/, "const ServerResearchLanguage=null;"]]);
  assert.equal(browserLanguage(["ja-JP", "en-US"]), "ja");
  assert.equal(browserLanguage(["en-US", "ja"]), "en");
  assert.equal(browserLanguage(["fr-FR"]), "en");
  assert.equal(browserLanguage([]), "ja");
  const source = read("app/research/use-research-language.ts");
  assert.ok(source.indexOf("localStorage.getItem(key)") < source.indexOf("browserLanguage(navigator.languages"));
});

test("unread alerts count only the rows the 速報 page lists, with a stated time and a Japanese title", async () => {
  const { alertItems } = await import("../lib/research/alert-items.ts");
  const now = Date.parse("2026-10-08T12:00:00Z");
  const base = { url: "https://www.example.com/a", publisher: "Micron", tickers: ["MU"], observedAt: "2026-10-08T11:59:00Z" };
  const feed = { officialUpdates: [
    { ...base, id: "1", title: "Micron reports Q4 results", translationJa: "マイクロン、決算を発表", publishedAt: "2026-10-08T11:00:00Z" },
    { ...base, id: "2", title: "Micron expands the Boise campus", publishedAt: "2026-10-08T11:30:00Z" },
    { ...base, id: "3", title: "Micron opens a new plant", translationJa: "マイクロン新工場" },
    { ...base, id: "4", title: "Micron opens a lab", translationJa: "マイクロン研究所", publishedAt: "2026-10-08T11:40:00Z" },
    { ...base, id: "5", title: "Micron opens a plant", translationJa: "未来", publishedAt: "2026-10-09T00:00:00Z" },
    { ...base, id: "6", title: "Intel opens a plant", translationJa: "対象外", publishedAt: "2026-10-08T11:40:00Z", tickers: ["INTC"] },
  ] };
  const ids = alertItems(feed, {}, now).map(item => item.id);
  // Earnings release of a watched stock is an earnings row; a row without a stated time, one in the
  // future, one without Japanese, and a stock outside the roster are not listed.
  assert.ok(!ids.includes("official:2") && !ids.includes("official:3") && !ids.includes("official:5") && !ids.includes("official:6"));
  assert.ok(ids.includes("official:4"));
  assert.deepEqual(alertItems(null, {}, now), []);
  const hook = read("app/research/use-alerts-unread.ts");
  assert.match(hook, /if \(seen === null \|\| onAlertsPage\) \{ writeSeen\(Date\.now\(\)\); setUnread\(false\); return; \}/);
  assert.match(hook, /filter\(item => item\.at > seen\)/);
  assert.match(hook, /localStorage\.setItem\(REASON_KEY/);
});

test("bottom bar: five items in order, bilingual labels, raised search, unread dot, reduced motion", () => {
  const nav = read("app/research/bottom-nav.tsx");
  assert.match(nav, /const alertsPage = pathname === "\/research\/news";/);
  const order = ["ホーム", "速報", "銘柄検索", "お気に入り", "マーケット"].map(label => nav.indexOf(`"${label}"`));
  assert.deepEqual([...order].sort((a, b) => a - b), order);
  for (const [ja, en] of [["ホーム", "Home"], ["速報", "Alerts"], ["銘柄検索", "Search"], ["お気に入り", "Watchlist"], ["マーケット", "Markets"]]) {
    assert.match(nav, new RegExp(`ja \\? "${ja}" : "${en}"`));
  }
  assert.match(nav, /tab\.key === "alerts" && unread && <span className=\{styles\.live\}/);
  assert.doesNotMatch(nav, /badge/);
  const css = read("app/research/bottom-nav.module.css");
  assert.match(css, /bottom:calc\(10px \+ env\(safe-area-inset-bottom\)\)/);
  assert.match(css, /prefers-reduced-motion:reduce\) \{\n  \.glow, \.bar a, \.orb \{ transition:none !important; \}\n  \.live::after \{ animation:none !important; \}/);
  assert.match(css, /\.bar a\[aria-current="page"\] \.star \{ fill:rgba\(143,227,192,\.22\)/);
});

test("menu follows the owner's design: navy FREE, black-and-gold PRO, one structure, English labels (Oct 26)", () => {
  const menu = read("app/research/site-header.tsx");
  for (const [ja, en] of [["PROで、もっと深く", "Go deeper with PRO"], ["案内を見る", "Learn more"], ["プランの管理", "Manage plan"],
    ["全機能をご利用中です", "All features unlocked"], ["再読み込み", "Refresh"], ["アカウント", "Account"], ["米国株のはじめ方", "US stock basics"],
    ["よくある質問・使い方", "FAQ & help"], ["ニュース", "News"], ["リサーチ", "Research"], ["マイページ", "My workspace"], ["PRO機能", "PRO features"],
    ["ハイテク速報", "Tech Alerts"], ["注目トピック", "Top Topics"], ["銘柄検索", "Stock Search"], ["マーケット", "Markets"],
    ["決算・経済指標", "Earnings & economic calendar"], ["資本マップ", "Capital Map"], ["目標株価", "Price targets"],
    ["ウォッチリスト", "Watchlist"], ["銘柄手帳", "Stock Notebook"], ["リサーチノート", "Research notes"], ["スマホ通知", "Mobile alerts"],
    ["監視22銘柄", "22 Tracked Stocks"], ["テーマランキング", "Theme Ranking"], ["銘柄比較", "Compare"], ["連関マップ", "Relationship maps"]]) {
    assert.ok(menu.includes(`"${ja}" : "${en}"`) || menu.includes(`"${ja}", "${en}"`), ja);
  }
  assert.match(menu, /className=\{styles\.manage\} href="\/research\/account"/);
  // FREE: navy; members: black and gold. Members get the PRO tiles (2 x 2) and Mobile alerts; FREE lists no PRO function.
  assert.match(menu, /`\$\{styles\.sheet\} \$\{styles\.luxe\}` : `\$\{styles\.sheet\} \$\{styles\.navy\}`/);
  for (const href of ["/research/notes", "/research#monitored-companies", "/research/themes", "/research/compare"]) assert.ok(menu.includes(`tile("${href}"`), href);
  assert.match(menu, /\{member && <div className=\{styles\.grp\}>\s*\{heading\(ja \? "PRO機能" : "PRO features", true\)\}/);
  assert.match(menu, /my\("\/research\/notifications", "bell", alerts\)/);
  assert.doesNotMatch(menu, /item\("\/research\/(themes|compare)"|item\("\/research#(rizels-desk|monitored-companies)"/);
  // The Tech Alerts note is FREE-only; members see a LIVE mark and no description.
  assert.match(menu, /member \? <b className=\{styles\.liveTag\}>LIVE<\/b> : undefined/);
  assert.match(menu, /30分遅れ · 直近5件/);
  // No relationship-map row: it opens from stock search.
  assert.doesNotMatch(menu, /item\("[^"]*relationship/i);
  // One closing line of guide links and room under it.
  assert.ok(menu.indexOf('className={styles.footLinks}') > menu.indexOf('className={styles.resCard}'));
  const css = read("app/research/site-header.module.css");
  assert.match(css, /border-radius:22px 22px 0 0/);
  assert.match(css, /\.sheet \{ padding-bottom:calc\(64px \+ env\(safe-area-inset-bottom\)\); \}/);
  assert.match(css, /\.memberCard::after \{[^}]*animation:memberSheen 7s/);
  assert.match(css, /prefers-reduced-motion:reduce\) \{ \.memberCard::after \{ animation:none; display:none; \}/);
  assert.match(css, /\.tools \.pro \{\n[^}]*font-size:11px/);
  assert.match(css, /\.backdrop \{ position:fixed; inset:0; z-index:61;/);
  assert.match(css, /position:fixed; z-index:62; left:0; right:0; bottom:0;/);
  assert.ok(menu.indexOf('aria-label={ja ? "ホームへ" : "Home"}') < menu.indexOf('aria-label={ja ? "言語" : "Language"}'));
  assert.match(css, /\.home \{ display:none; \}/);
  assert.match(css, /\.home \{ display:grid; \}/);
});

test("phone menu follows the finger and closes when pulled down", () => {
  const menu = read("app/research/site-header.tsx");
  assert.match(menu, /if \(dy > 0 && atTop\) place\(dy, false\);/);
  assert.match(menu, /else if \(dy < 0 && atEnd\) place\(Math\.max\(dy \* 0\.25, -28\), false\);/);
  assert.match(menu, /if \(offset > 90\) \{ place\(window\.innerHeight, true\); window\.setTimeout\(onClose, 180\); \}/);
});

test("news list leaves out items with no source time", () => {
  const panel = read("app/research/news/general-news-panel.tsx");
  // The 公式発表 tab's list (FREE five, Dec 16) goes through the same rule (listedOfficialTabNews ends in listedOfficialNews).
  assert.match(panel, /const official = officialOnly \? listedOfficialTabNews\(data, lang\) : listedOfficialNews\(data, lang\);/);
  assert.match(read("lib/research/home-today.ts"), /filter\(item => listableOfficial\(item, lang\)\)/);
  assert.match(read("lib/research/official-listing.ts"), /informativeOfficial\(item\) && !isEarningsRelated\(item\) && officialTime\(item\)\.kind !== "observed"/);
});

test("news list sorts by the time each card shows, newest first", () => {
  const panel = read("app/research/news/general-news-panel.tsx");
  assert.match(panel, /shown = clockTime\(time\.at, time\.kind, item\.observedAt\);/);
  assert.match(panel, /at: shown\.kind === "date" \? `\$\{shown\.at\}T00:00:00Z` : shown\.at/);
  assert.match(panel, /const publication = update\.publication,/);
  assert.match(panel, /\.sort\(\(a, b\) => Date\.parse\(b\.publishedAt\) - Date\.parse\(a\.publishedAt\)\)/);
});

test("a reload says 'updating' at once and 'updated' on the page that comes back; the screen cannot be zoomed by double tap (owner, Oct 28)", () => {
  const header = read("app/research/site-header.tsx");
  assert.match(header, /sessionStorage\.setItem\(REFRESHED_KEY/);
  assert.match(header, /更新中…/); assert.match(header, /更新しました/);
  const layout = read("app/layout.tsx");
  assert.match(layout, /maximumScale: 1, userScalable: false/);
  const css = read("app/globals.css");
  assert.match(css, /html, body \{ touch-action: manipulation; \}/);
});

test("PRO / owner My page is a two-column grid in the owner's order, Account moves in, FREE keeps its list (Nov 1)", async () => {
  const menu = read("app/research/site-header.tsx");
  const grid = menu.slice(menu.indexOf("styles.myGrid"), menu.indexOf("</div> : <>"));
  const order = ["/research/portfolio", "/research/watchlist", "/research/notebook", "/research#saved", "/research/notifications", "/research/account"].map(path => grid.indexOf(`my("${path}"`));
  assert.ok(order.every((at, i) => at > 0 && (i === 0 || at > order[i - 1])), "six items in order");
  // Owner pack sns-links-1201: FREE's Account moved into My workspace too; the bottom link row has no Account for anyone.
  assert.doesNotMatch(menu, /\{!member && <><Link href="\/research\/account"/);
  assert.doesNotMatch(menu, /保存したリサーチ|Saved research/);
});
