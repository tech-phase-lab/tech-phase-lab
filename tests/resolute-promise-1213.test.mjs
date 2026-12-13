// Audit resolute-promise-1213: nothing RESOLUTE promises is untrue at the Dec 15 launch. Each test names the audit item.
import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { recentAlert, templateNote } from "../lib/resolute/morning-note.ts";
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

test("#4 アラートが未設定です on home and on the thank-you page, linking to the alert settings", () => {
  const banner = read("../app/resolute/alerts-unset-banner.tsx");
  assert.match(banner, /export const alertsUnset=\(settings:NotificationSettings\|null\|undefined\)=>!!settings&&\(!settings\.alertsEnabled\|\|settings\.watchItems\.length===0\);/);
  assert.match(banner, /title:'アラートが未設定です'/);
  assert.match(banner, /href="\/resolute\/alerts"/);
  assert.doesNotMatch(banner.split("en:{")[1].split("}")[0], japanese);
  const home = read("../app/resolute/home/screen.tsx");
  assert.match(home, /const unset=!locked&&!displaySample&&alertsUnset\(settings\?\.settings\)\?<AlertsUnsetBanner locale=\{locale\}\/>:null;/);
  assert.match(home, /\{shock\}\{unset\}\{rules\}/);
  assert.match(home, /\{unset\}\{rules\}\{alerts\}\{foot\}/);
  const thanks = read("../app/resolute/thanks/screen.tsx");
  assert.match(thanks, /phase === "paid" && order && !order\.claimRequired && order\.quote\.kind === "initial" && <div className=\{styles\.alertNote\}/);
  assert.match(read("../app/resolute/thanks/copy.ts"), /alerts: \{ title: "アラートが未設定です"/);
});

test("#5 #6 #7 #8 #12 the LP says what the product does (JA and EN), plain sentences", () => {
  const lp = read("../app/resolute/lp/landing.tsx"), en = read("../app/resolute/lp/landing-en.tsx");
  for (const line of [
    "決めたラインに株価が届いた日はアラートが届く",
    "米国株を最大5銘柄まで登録できます。米国市場の終値が自分で決めたラインに届くと、選んだ朝の時間にスマホ通知でお知らせします。画面を見張る必要はありません。",
    "受け取りをオンにすると、アラートの翌朝に1通だけ届きます。昨日のお知らせと計画で決めたことを、ひと晩おいた頭で読み返せます。",
    "タイプ4種 ・ 大きさ ・ 背景色",
    "<em>1:03</em>",
    "アラート通知・翌朝のひとこと・衝撃度チェッカー・RIZELの一言・今日やることは購入から1年間で",
    "クレジットカード、PayPal、銀行振込で支払えます。",
  ]) { assert.ok(lp.includes(line), line); assert.ok(!brackets.test(line), line); }
  for (const gone of ["相場が大きく動いた日はアラートが届く", "リゼル本人の見方", "AIが下書き", "タイプ3種", "<em>1:40</em>"]) assert.ok(!lp.includes(gone), gone);
  // #7 (owner, Dec 13): リゼルの一言 has its name only, no description line, in both languages.
  assert.ok(lp.includes('<Feature title="リゼルの一言" />') && en.includes(`<Feature title="RIZEL's Take" />`));
  assert.ok(!en.includes("drafted by AI") && !en.includes("A one-line take from RIZEL on each story."));
  for (const line of [
    "Add up to 5 U.S. stocks. When a stock’s U.S. closing price reaches a downside or upside level you’ve set",
    "Turn it on and you get one short note the day after an alert",
    "4 styles. Customize the size and colors.",
    "Alerts, Follow-up Note, Shock Gauge, RIZEL’s Take and What to do today run for one year from purchase;",
  ]) { assert.ok(en.includes(line), line); assert.ok(!japanese.test(line), line); }
  assert.ok(!en.includes("<em>1:40</em>") && !en.includes("four features"));
  // The purchase screen states the alert scope; the payment row names the methods offered.
  const live = read("../app/resolute/checkout/live-screen.tsx");
  assert.match(live, /ALERT_SCOPE=\{ja:"アラートは米国株が対象です。最大5銘柄まで、米国市場の終値で判定します。",en:"Alerts cover U.S. stocks, up to 5, based on the U.S. closing price."\}/);
  assert.match(live, /\{kind==="initial" && <p className=\{styles\.small\} data-alert-scope="">/);
  assert.match(live, /<PaymentRows en=\{en\} card=\{rows\.card\} bank=\{rows\.bank\} \/>/);
});

test("#10 #11 今日やること ends with the notification features; the 特商法 and the terms say so", () => {
  assert.ok(read("../content/legal/commerce.ja.md").includes("通知機能（アラート通知、翌朝のひとこと、衝撃度チェッカー、RIZELの一言、今日やること）"));
  assert.ok(read("../content/legal/terms.ja.md").includes("1. 翌朝のひとこと、衝撃度チェッカー、RIZELの一言、今日やること及びアラート通知"));
  assert.ok(read("../content/legal/terms.en.md").includes("1. The Follow-up Note, the Shock Gauge, RIZEL's Take, What to do today and alerts"));
  assert.ok(read("../lib/legal/terms-ja.ts").includes("RIZELの一言、今日やること及びアラート通知"));
  assert.ok(!read("../app/resolute/home/screen.tsx").includes("毎朝の衝撃度チェッカー"));
});

test("#8 the follow-up note text is shown on /resolute/morning, the page the phone notice opens", () => {
  const screen = read("../app/resolute/notifications-screen.tsx");
  assert.match(screen, /fetch\("\/api\/resolute\/latest-alert"/);
  assert.match(screen, /setNote\(templateNote\(alert\.items,locale\)\)/);
  assert.match(screen, /\{note\?<p className=\{styles\.morningNote\} data-morning-note="">/);
  // The same sentence the e-mail carries (no AI writer is wired: lib/resolute/notification-delivery.ts passes no generateNote).
  assert.doesNotMatch(read("../services/resolute-api/index.mjs"), /generateNote/);
  assert.match(templateNote([{ kind: "line_reached", symbol: "NVDA", close: 120.5, dropPct: 10 }], "ja"), /^昨日のお知らせは NVDA/);
  const now = Date.parse("2026-12-16T00:30:00Z"); // 09:30 JST on 12/16
  assert.equal(recentAlert("2026-12-15", now), true);
  assert.equal(recentAlert("2026-12-13", now), true);
  assert.equal(recentAlert("2026-12-12", now), false);
  assert.equal(recentAlert("2026-12-17", now), false);
});

test("#12 今夜のひと息 says the alert was read only after a real alert", () => {
  const tonight = read("../app/resolute/tonight/screen.tsx");
  assert.match(tonight, /const lead=alerted\?t\('お知らせの内容はもう読みましたね。ひと息つきましょう。','You’ve read the alert\. Now take a breath\.'\):t\('ひと息つきましょう。','Take a breath\.'\);/);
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
