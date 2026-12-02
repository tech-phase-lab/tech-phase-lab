// RESOLUTE LP, owner decisions of Dec 2: the purchase block is only the price, the consent tick and the button; every FAQ
// question fits on one line at 390px; 「画面はイメージです。」 is gone; 02 持ち歩く is a compact lock screen and the turning book
// never reaches the card above it; the book stops at page 05 (no blank last page). Checkout: only the payment row above the tick,
// the way-out links only where the buyer needs them, and the receipt line in the pack's words.
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import test from "node:test";

const read = path => readFileSync(new URL(path, import.meta.url), "utf8");
const ja = read("../app/resolute/lp/landing.tsx"), en = read("../app/resolute/lp/landing-en.tsx");
const button = read("../app/resolute/lp/buy-button.tsx"), css = read("../app/resolute/lp/lp.module.css");
const rule = selector => {
  const at = css.indexOf(`${selector} {`);
  assert.ok(at >= 0, selector);
  return css.slice(at, css.indexOf("}", at));
};

test("the purchase block has no auto-renewal or refund line (JA and EN)", () => {
  assert.doesNotMatch(button, /resoluteBuyLines|RESOLUTE_AUTO_RENEWAL_LP_LINE|RESOLUTE_CHECKOUT_LINES|data-buy-lines/);
  for (const page of [ja, en]) for (const gone of ["自動で更新", "返金はできません", "renews automatically", "No refunds"]) {
    const buy = page.slice(page.indexOf("function Buy("), page.indexOf("const WHAT") > 0 ? page.indexOf("const WHAT") : page.indexOf("export default"));
    assert.ok(!buy.includes(gone), gone);
  }
  // Each block: the price, then the button (the consent tick and the guest line are part of the button).
  for (const page of [ja, en]) assert.equal((page.match(/<Buy price=\{price\}/g) ?? []).length, 3);
  // The renewal and refund wording stays where it was: the FAQ answers and the checkout screen.
  assert.ok(ja.includes("1年後から自動で更新され、更新日の30日前にメールでご案内します。"));
  assert.ok(ja.includes("<summary>返金はできますか?</summary>"));
  assert.ok(read("../app/legal/agree-button.tsx").includes("export function resoluteBuyLines"));
});

test("「画面はイメージです。」 and the English line are gone from the LP", () => {
  assert.ok(!ja.includes("画面はイメージです"));
  assert.ok(!en.includes("illustrative purposes"));
});

test("FAQ questions fit on one line at 390px: 13px (readable), narrow side padding; 14.5px on the PC", () => {
  const summary = rule(".faq summary");
  assert.match(summary, /font-size:13px;/);
  assert.match(summary, /padding:13px 28px 13px 12px;/);
  assert.match(rule(".faq summary::after"), /right:10px;/);
  // Longest Japanese question: 23 full-width characters and a half-width "?" at 13px = about 305px; the summary's text box at
  // 390px is 390 − 2×20 (page) − 12 − 28 = 310px.
  const longest = Math.max(...[...ja.matchAll(/<summary>([^<]+)<\/summary>/g)].map(m => [...m[1]].reduce((w, c) => w + (/[ -~]/.test(c) ? 0.55 : 1), 0)));
  assert.ok(longest * 13 <= 310, `${longest} em`);
  const pc = css.slice(css.indexOf("@media (min-width:1024px)"));
  assert.match(pc, /\.faq summary \{ padding:16px 40px 16px 18px; font-size:14\.5px; \}/);
});

test("02 持ち歩く: a compact lock screen (island, home bar, widget card) with the same words", () => {
  for (const page of [ja, en]) assert.match(page, /<div className=\{s\.lock\} aria-hidden="true"><div className=\{s\.lockScreen\}>.*<div className=\{s\.lockWidget\}><dl>/);
  assert.ok(ja.includes("<dt>許容できる下落</dt><dd>−30%</dd><dt>1銘柄の上限</dt><dd>資産の10%</dd></dl><p className={s.lockRule}>−10%までは何もしない</p>"));
  assert.match(rule(".wallRow"), /grid-template-columns:112px 1fr;/);
  assert.match(rule(".lock"), /width:112px; aspect-ratio:71\.5\/147;/);
  assert.match(rule(".lockScreen::before"), /width:32px; height:9px;/);
  assert.match(rule(".lockScreen::after"), /width:36px; height:3px;/);
  assert.match(rule(".lockWidget"), /backdrop-filter:blur\(8px\)/);
});

test("the turning book stays inside its stage: pages rise about 33px, the book starts 36px down", () => {
  assert.match(rule(".bookStage"), /height:calc\(var\(--h\) \+ 48px\);/);
  assert.match(rule(".book"), /top:36px;/);
});

test("the book ends at page 05: no blank page turns after it (JA and EN)", () => {
  const book = read("../app/resolute/lp/book.tsx");
  assert.ok(!book.includes("leafBase"));
  assert.match(book, /<div className=\{`\$\{s\.leaf\} \$\{s\.leaf3\}`\}><div className=\{`\$\{s\.face\} \$\{s\.front\}`\}><Page locale=\{locale\} n=\{4\} \/><\/div><\/div>/);
  assert.equal((book.match(/n=\{-1\}/g) ?? []).length, 1); // only the inside of the cover
  assert.ok(!css.includes("leafThree") && !css.includes("leafBase"));
  // Closing order is unchanged: page 02/03 leaf, then 01, then the cover.
  assert.match(css, /@keyframes leafTwo \{[^\n]*76\.1%,100%/);
  assert.match(css, /@keyframes coverFlip \{[^\n]*83\.3%,100%/);
});

test("checkout: no 自動更新 / 止め方 rows or refund line; PayPal on its own line; way-out links only off the normal screen", () => {
  const live = read("../app/resolute/checkout/live-screen.tsx"), styles = read("../app/resolute/checkout/styles.module.css");
  assert.doesNotMatch(live.slice(0, live.indexOf("/** Under the price")), /止め方|How to stop|"Auto-renewal"|自動更新"|styles\.refund|resoluteBuyLines|CheckoutLines/);
  assert.match(live, /<dd className=\{styles\.method\}>PayPal<small>\{en\?"Credit card or bank account":"クレジットカード・銀行口座払い"\}<\/small><\/dd>/);
  assert.match(styles, /\.rows \.method small\{display:block;[^}]*white-space:nowrap\}/);
  assert.match(live, /const wayOut=Boolean\(error \|\| cancelled \|\| !salesEnabled \|\| id\);/);
  assert.match(live, /\{wayOut && <>.*新しい注文へ.*RESOLUTEへ戻る.*<\/>\}/);
  assert.ok(live.includes('"購入したRESOLUTEをアカウントに紐づけます。1年間の対象期間は決済日から始まります。"'));
  assert.ok(!live.includes("ログインまたはアカウント作成後に"));
});
