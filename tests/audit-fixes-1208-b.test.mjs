import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { dayLabel } from "../lib/research/display-time.ts";
import { calendarShownEvents, dateOnlyEvents, dateOnlyShownEvents, fomcStatementEvents } from "../lib/research/calendar.ts";
import { nonUsName } from "../lib/research/non-us-names.ts";
import { tickerLabel } from "../lib/research/wire-stories.ts";
import { chainNonUsNames, chainWithListing } from "../lib/research/chain-map-core.ts";
import { resoluteTitle } from "../lib/resolute/page-titles.ts";
import { englishTitle } from "../lib/research/english-titles.ts";

const read = path => readFileSync(new URL(`../${path}`, import.meta.url), "utf8");

// audit-fixes-1208 (Dec 8 pre-launch check, section B).

test("B1: the stock page names the pre-market and after-hours sessions, and English reads 'Updated 19:56 ET'", () => {
  const card = read("app/research/price/quote-card.tsx");
  assert.match(card, /phase === "pre" \? \(ja \? "プレ取引中" : "Pre-market"\)/);
  assert.match(card, /phase === "post" \? \(ja \? "アフター取引中" : "After hours"\)/);
  assert.match(card, /`\$\{update \? "Updated " : ""\}\$\{time\}`/);
  assert.doesNotMatch(card, /" updated"/);
});

test("B2: each FOMC meeting is a timed row at 14:00 ET (12/10 04:00 JST for Dec 9), not a 時刻未定 row", () => {
  assert.deepEqual(fomcStatementEvents.map(event => event.id), dateOnlyEvents.filter(event => event.id.startsWith("fomc-")).map(event => event.id));
  const december = fomcStatementEvents.find(event => event.id === "fomc-2026-12-09");
  assert.equal(new Date(december.startsAt).toISOString(), "2026-12-09T19:00:00.000Z");
  assert.equal(new Intl.DateTimeFormat("ja-JP", { timeZone: "Asia/Tokyo", month: "numeric", day: "numeric", weekday: "short", hour: "2-digit", minute: "2-digit", hourCycle: "h23" }).format(new Date(december.startsAt)), "12/10(木) 04:00");
  assert.equal(new Date(fomcStatementEvents.find(event => event.id === "fomc-2027-03-17").startsAt).toISOString(), "2027-03-17T18:00:00.000Z", "daylight saving");
  assert.ok(calendarShownEvents.some(event => event.id === "fomc-2026-12-09"));
  assert.ok(!dateOnlyShownEvents.some(event => event.id.startsWith("fomc-")));
  const calendar = read("app/research/calendar/event-calendar.tsx");
  assert.doesNotMatch(calendar, /event\.date\.slice\(5\)\.replace/, "no 「01/27」");
  assert.doesNotMatch(calendar, /Results checked against official releases, plus early figures\./, "owner order Dec 13: the self-added note is gone");
});

test("B3: dates read 12/7 or 2026年12月7日 in Japanese and Dec 7 in English, never 2026-12-07", () => {
  assert.equal(dayLabel("2026-12-07", "ja"), "12/7");
  assert.equal(dayLabel("2026-12-07", "en"), "Dec 7");
  assert.equal(dayLabel("2026-12-07", "ja", true), "2026年12月7日");
  assert.equal(dayLabel("2026-12-07", "en", true), "Dec 7, 2026");
  assert.equal(dayLabel("2035-03-10T01:00:00Z", "ja"), "3/10", "an instant in Japan time");
  assert.equal(dayLabel("2035-03-10T01:00:00Z", "en"), "Mar 9", "an instant in Eastern time");
  for (const file of ["app/research/capital-map/screen.tsx", "app/research/capital-map/holding-detail.tsx", "app/research/market/screen.tsx", "app/resolute/thermometer/screen.tsx", "app/research/compare/screen.tsx", "app/research/companies/company-activity.tsx"])
    assert.match(read(file), /dayLabel\(/, file);
  assert.doesNotMatch(read("app/research/companies/company-activity.tsx"), /"en-GB"\)/, "no day-first 「10/03」");
});

test("B4: the note's time has two digits and a space before JST", () => {
  assert.match(read("app/research/columns/columns.tsx"), /displayClock\(item\.publishedAt!, lang\)/);
  assert.doesNotMatch(read("app/research/columns/styles.module.css"), /\.article\.note \.zone\{[^}]*margin-left:-6px/);
});

test("B5: every page has a name in its tab, the same ending, and RESOLUTE in the language shown", () => {
  assert.match(read("app/research/pro/page.tsx"), /title: "PRO \| Tech Phase Research"/);
  assert.match(read("app/research/account/page.tsx"), /title: "アカウント \| Tech Phase Research"/);
  assert.match(read("app/research/radar/page.tsx"), /title: "財務レーダー \| Tech Phase Research"/);
  assert.match(read("app/research/portfolio/page.tsx"), /title: "米国株の資産管理 \| Tech Phase Research"/);
  assert.equal(englishTitle("/research/pro"), "PRO | Tech Phase Research");
  assert.equal(englishTitle("/research/account"), "Account | Tech Phase Research");
  assert.match(read("app/resolute/diagnosis/page.tsx"), /title:'RESOLUTE \| 投資ルール診断'/);
  for (const [path, ja, en] of [["/resolute/alerts", "RESOLUTE | 終値アラート", "RESOLUTE | Alerts"], ["/resolute/morning", "RESOLUTE | 翌朝のひとこと", "RESOLUTE | Next morning"],
    ["/resolute/thermometer", "RESOLUTE | 相場の温度計", "RESOLUTE | Market gauge"], ["/resolute/tonight", "RESOLUTE | 今夜のひと息", "RESOLUTE | A moment to breathe"],
    ["/resolute/notebook", "RESOLUTE | マイルール", "RESOLUTE | My rulebook"], ["/resolute/news", "RESOLUTE | 衝撃度チェッカー", "RESOLUTE | Shock Gauge"],
    ["/resolute", "RESOLUTE | あなたの投資ルール", "RESOLUTE | Your investing rules"], ["/resolute/settings", "RESOLUTE | 言語とタイムゾーン", "RESOLUTE | Settings"]]) {
    assert.equal(resoluteTitle(path, "ja"), ja); assert.equal(resoluteTitle(path, "en"), en);
    // The page's own (Japanese) title is the same one.
    const page = read(`app${path === "/resolute" ? "/resolute/(entry)" : path}/page.tsx`);
    assert.ok(page.includes(ja), path);
  }
  assert.match(read("app/resolute/tool-shell.tsx"), /useResoluteTitle\(locale\);/);
});

test("B6: SK hynix is named, not 「SKHY」; a holding without a ticker shows 「—」, not its CUSIP", () => {
  assert.equal(nonUsName("SKHY", true), "SKハイニックス");
  assert.equal(nonUsName("SKHY", false), "SK hynix");
  assert.equal(nonUsName("NVDA", true), null);
  assert.equal(tickerLabel("SKHY", true), "SKハイニックス");
  assert.equal(tickerLabel("NVDA", true), "NVDA");
  const map = { root: { ticker: "NVDA", name: "NVIDIA" }, rows: [], rivals: [], far: [], note: "", companies: [
    { id: "SKHY", ticker: "SKHY", name: "SK hynix", sub: "", sub_en: "", row: 0, relations: [] },
    { id: "MU", ticker: "MU", name: "Micron", sub: "", sub_en: "", row: 0, relations: [] }] };
  const listed = chainWithListing(map, () => true).companies;
  assert.deepEqual(listed.map(c => [c.ticker, c.listed, c.name, c.name_en]), [["SKHY", false, "SKハイニックス", "SK hynix"], ["MU", true, "Micron", undefined]]);
  assert.equal(chainNonUsNames(map).companies[0].listed, false);
  for (const file of ["app/research/capital-map/screen.tsx", "app/research/capital-map/holding-detail.tsx"]) {
    assert.doesNotMatch(read(file), /CUSIP \$\{row\.securityId\}/, file);
    assert.match(read(file), /row\.ticker \|\| "—"/, file);
  }
});

test("B7–B11: wording", () => {
  assert.match(read("app/research/news/general-news-panel.tsx"), /注目トピックをすべて見る/);
  assert.match(read("app/research/account/account-view.tsx"), /暴落の夜も、急騰の夜も、自分のルールに立ち戻るためのキット。/);
  assert.match(read("lib/resolute/diagnosis-questions-ja.ts"), /"生活費の何か月分を手元に置いておきたい？"/);
  assert.match(read("app/resolute/screen.tsx"), /\{limits\.money\?null:<span id=\{`range-\$\{q\.id\}`\}/);
  assert.match(read("app/research/compare/screen.tsx"), /t\("銘柄比較へ戻る", "Back to comparison"\)/);
  assert.match(read("app/research/compare/screen.tsx"), /shortCompanyName\(c\.name, c\.ticker\)/);
  assert.match(read("app/research/price/quote-detail.tsx"), /1回お知らせします", "One alert when the price reaches this level"\)\}<\/p><p><Link/);
});

test("B13: the RESOLUTE time zone is chosen from a list, starting from the device's zone or Japan", () => {
  const settings = read("app/resolute/settings/screen.tsx");
  assert.match(settings, /<select id="resolute-timezone"/);
  assert.doesNotMatch(settings, /<input id="resolute-timezone"/);
  assert.match(settings, /\["Asia\/Tokyo", "日本", "Japan"\]/);
  assert.match(settings, /setTimezone\(value\.timezone \?\? deviceZone\(\)\)/);
  assert.match(settings, /\?\? "Asia\/Tokyo"/);
});

test("B14: wording from the FREE check", () => {
  assert.match(read("app/research/notebook/stock-notebook.tsx"), /signedIn === false \? t\("ログインすると、ウォッチ銘柄の週ごとの動きを確認できます。", "Sign in to see your watchlist’s weekly moves\."\)/);
  assert.match(read("app/research/radar/screen.tsx"), /通期決算では1年分、それ以外は直近4四半期分/);
  // Owner, Dec 14: the outlook tile shows only the range and its unit (no 「会社見通し」 or 「(売上)」; tests/earnings-pages-1214.test.mjs).
  assert.doesNotMatch(read("app/research/companies/earnings-dive.tsx"), /ja: "会社見通し"/);
  assert.match(read("app/research/notification-settings.tsx"), /"ログイン・会員情報", "Sign in"\)/);
  assert.match(read("app/research/notification-settings.tsx"), /<Link href="\/research\/pro">View plans<\/Link>/);
  const relation = JSON.parse(read("lib/research/pro-experience-samples/relation-map-nvda.json"));
  const lumentum = relation.data.companies.find(c => c.ticker === "LITE").relations.find(r => r.text.includes("出資"));
  // wrap-fix-1208: shortened so the card is one line at 1366px (the subject stays).
  assert.equal(lumentum.text, "NVIDIAが20億ドル出資。光部品の購入契約も結ぶ");
  assert.match(lumentum.text_en, /^NVIDIA invested \$2 billion in Lumentum;/);
  assert.match(read("app/research/calendar/earnings-result-table.tsx"), /Where there is a loss, YoY shows the prior-year figure\./);
});
