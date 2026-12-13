// Audit resolute-promise-1213: nothing RESOLUTE promises is untrue at the Dec 15 launch. Each test names the audit item.
import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { thermometerRosters, NASDAQ100_CHANGES, THERMOMETER_ROSTERS } from "../lib/resolute/thermometer-provider.ts";

const read = path => readFileSync(new URL(path, import.meta.url), "utf8");
const japanese = /[぀-ヿ㐀-鿿]/;
const brackets = /[（(]/;

test("#2 renewal e-mails run whatever the charging switches say; charging keeps its own switches", () => {
  const worker = read("../services/resolute-api/payments/renewal-worker.mjs");
  assert.match(worker, /if \(env\.RESOLUTE_PAYPAL_LIVE_ENABLED !== 'true'\) \{/);
  assert.doesNotMatch(worker, /!paypalCharging && !cardRenewal/);
  assert.match(worker, /enabled: true, charge: paypalCharging,/);
  assert.match(read("../services/resolute-api/payments/renewal.mjs"), /renewals\.noticesDue\(time, \{ cardPlans: cards, paypalPlans: charge \}\)/);
});

test("#1 the account page never shows 自動更新 オン for a saved PayPal that will not be charged", () => {
  const engine = read("../services/resolute-api/payments/engine.mjs");
  assert.match(engine, /const paypalView = view => autoRenewal\(\) \? view : \{ \.\.\.view,available:false,enabled:false \};/);
  assert.match(engine, /if\(!autoRenewal\(\)\) reject\('AUTO_RENEWAL_UNAVAILABLE',409\);/);
});

test("owner, Dec 13: no 「アラートが未設定です」 note on home or the thank-you page (not asked for)", () => {
  assert.throws(() => read("../app/resolute/alerts-unset-banner.tsx"));
  for (const path of ["../app/resolute/home/screen.tsx", "../app/resolute/thanks/screen.tsx", "../app/resolute/thanks/copy.ts"]) {
    const text = read(path);
    assert.ok(!/アラートが未設定です|No alerts set yet|alerts-unset|alertNote/.test(text), path);
  }
});

test("#6 #7 #12 the LP says what the product does (JA and EN), plain sentences", () => {
  const lp = read("../app/resolute/lp/landing.tsx"), en = read("../app/resolute/lp/landing-en.tsx");
  for (const line of [
    "決めたラインに株価が届いた日はアラートが届く",
    "自分で決めたラインに到達すると、選んだ朝の時間にスマホ通知でお知らせします。画面を見張る必要はありません。",
    "アラートが届いた翌朝に1通だけ。ひと晩おいた頭で読み返せます。",
    "タイプ4種 ・ 大きさ ・ 背景色",
    "<em>1:03</em>",
    "アラート通知・翌朝のひとこと・衝撃度チェッカー・RIZELの一言は購入から1年間で",
    "クレジットカード、PayPal、銀行振込で支払えます。",
  ]) { assert.ok(lp.includes(line), line); assert.ok(!brackets.test(line), line); }
  for (const gone of ["相場が大きく動いた日はアラートが届く", "リゼル本人の見方", "AIが下書き", "タイプ3種", "<em>1:40</em>"]) assert.ok(!lp.includes(gone), gone);
  // #7 (owner, Dec 13): リゼルの一言 has its name only, no description line, in both languages.
  assert.ok(lp.includes('<Feature title="リゼルの一言" />') && en.includes(`<Feature title="RIZEL's Take" />`));
  assert.ok(!en.includes("drafted by AI") && !en.includes("A one-line take from RIZEL on each story."));
  for (const line of [
    "When a stock’s closing price reaches a downside or upside level you’ve set, you get a phone notification",
    "A short note the day after an alert, sent at your chosen alert time, so you can read it with a clear head.",
    "4 styles. Customize the size and colors.",
    "Alerts, Follow-up Note, Shock Gauge and RIZEL’s Take run for one year from purchase;",
  ]) { assert.ok(en.includes(line), line); assert.ok(!japanese.test(line), line); }
  assert.ok(!en.includes("<em>1:40</em>"));
  // Owner, Dec 13: no U.S.-stocks / up-to-5 / U.S.-close line on the LP or the purchase screen, and the purchase screen's payment row
  // is as before (not asked for).
  const live = read("../app/resolute/checkout/live-screen.tsx");
  for (const text of [lp, en, live]) assert.ok(!/米国株を最大5銘柄|最大5銘柄まで|Add up to 5 U\.S\. stocks|Alerts cover U\.S\. stocks|ALERT_SCOPE|data-alert-scope/.test(text));
  assert.match(live, /\{salesEnabled && <PaymentRows en=\{en\} \/>\}/);
  assert.match(live, /<dd className=\{styles\.method\}>PayPal<small>\{en\?"Credit card or bank account":"クレジットカード・銀行口座払い"\}<\/small><\/dd>/);
});

test("owner, Dec 13: 今日やること is not added to the one-year features (LP FAQ, 特商法, terms), as before", () => {
  for (const path of ["../app/resolute/lp/landing.tsx", "../app/resolute/lp/landing-en.tsx", "../content/legal/commerce.ja.md", "../content/legal/commerce.en.md",
    "../content/legal/terms.ja.md", "../content/legal/terms.en.md", "../lib/legal/commerce-ja.ts", "../lib/legal/terms-ja.ts", "../lib/legal/terms-en.ts"])
    assert.ok(!/RIZELの一言、今日やること|RIZELの一言・今日やること|What to do today/.test(read(path)), path);
  assert.ok(read("../content/legal/terms.ja.md").includes("1. 翌朝のひとこと、衝撃度チェッカー、RIZELの一言及びアラート通知"));
  assert.ok(!read("../app/resolute/home/screen.tsx").includes("毎朝の衝撃度チェッカー"));
});

test("owner, Dec 13: /resolute/morning and 今夜のひと息 are as before; no Twelve Data line under the Shock Gauge (not asked for)", () => {
  const screen = read("../app/resolute/notifications-screen.tsx");
  assert.ok(!/morningNote|fetch\("\/api\/resolute\/latest-alert"|templateNote/.test(screen));
  assert.ok(screen.includes('{t("押すと、この画面で3つから選べます","Tap to open this page and pick one of three answers")}'));
  assert.ok(!/recentAlert/.test(read("../lib/resolute/morning-note.ts")));
  const tonight = read("../app/resolute/tonight/screen.tsx");
  assert.ok(!/alerted|latest-alert/.test(tonight));
  assert.ok(tonight.includes("<span className={s.phrase}>お知らせの内容はもう読みましたね。</span><wbr/><span className={s.phrase}>ひと息つきましょう。</span>"));
  assert.ok(!/Twelve Data/.test(read("../app/resolute/news/screen.tsx")));
});

test("owner, Dec 13: the capital map's English ETF names are the tickers; Japanese keeps the names the owner chose", () => {
  const map = read("../app/research/capital-map/screen.tsx");
  assert.ok(map.includes('SPY: ["S&P500", "SPY"], QQQ: ["NASDAQ100", "QQQ"], ACWI: ["全世界株式", "ACWI"],'));
  assert.ok(map.includes('SMH: ["SMH", "SMH"], SOXX: ["SOXX", "SOXX"], XLK: ["XLK", "XLK"], XLF: ["XLF", "XLF"],'));
});

test("#9 NASDAQ-100 changes effective December 21 apply on that day; the rosters keep 100 and 40 names", () => {
  const before = thermometerRosters(new Date("2026-12-18T21:00:00Z")), after = thermometerRosters(new Date("2026-12-21T14:00:00Z"));
  assert.deepEqual(before.nasdaq100, [...THERMOMETER_ROSTERS.nasdaq100].sort());
  for (const t of ["ALNY", "CRWV", "DXCM", "MCHP", "ODFL"]) { assert.ok(before.nasdaq100.includes(t)); assert.ok(!after.nasdaq100.includes(t), t); }
  for (const t of ["ANT", "GM", "HLT", "KMB", "MDLN"]) assert.ok(after.nasdaq100.includes(t), t);
  assert.equal(after.nasdaq100.length, 100); assert.equal(after.semiconductors.length, 40);
  // Idempotent once the file itself is rebuilt with the new list.
  assert.deepEqual(thermometerRosters(new Date("2027-01-04T15:00:00Z"), after).nasdaq100, after.nasdaq100);
  assert.equal(NASDAQ100_CHANGES[0].effective, "2026-12-21");
  const workflow = read("../.github/workflows/thermometer-rosters.yml");
  assert.match(workflow, /cron: "17 3 25 3,6,9,12 \*"/);
  assert.match(workflow, /node scripts\/resolute\/build-thermometer-rosters\.mjs/);
});
