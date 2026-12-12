import { legalModule } from "./support-legal-modules.mjs";
import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import ts from 'typescript';
import { createElement } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
const require = createRequire(import.meta.url);
function load(path, stubs = {}) {
  const out = ts.transpileModule(readFileSync(new URL(path, import.meta.url), 'utf8'), { compilerOptions: { module: ts.ModuleKind.CommonJS, jsx: ts.JsxEmit.ReactJSX, target: ts.ScriptTarget.ES2022 } }).outputText;
  const mod = { exports: {} };
  new Function('require', 'module', 'exports', out)(id => id.endsWith('.module.css') ? { default: new Proxy({}, { get: (_, key) => String(key) }) } : id in stubs ? stubs[id] : legalModule(id) ?? require(id), mod, mod.exports);
  return mod.exports;
}
const card = load('../app/research/pro-offer-card.tsx', { 'next/link': { default: ({ children, ...p }) => createElement('a', p, children) }, './price-font': { priceFont: { variable: 'price-font' } }, './pay-sheet': { default: () => null, EMAIL_STEP_NOTE: { ja: '', en: '' } }, '@/lib/research/account-return': { rememberAccountReturn: () => {} }, '@/lib/membership/pro-guest-client': {}, '@/lib/membership/guest-signin': { keepGuestSignin: () => {}, takeGuestSignin: () => null, dropGuestSignin: () => {} } });
const html = (ja, extra = {}) => renderToStaticMarkup(createElement(card.default, { ja, href: '/research/account?upgrade=1', ...extra }, createElement('i', null, 'features')));

test('prices: JPY and USD, monthly and yearly, JA and EN, with the 12-month strike-through only for yearly', () => {
  const p = card.offerPrice;
  assert.deepEqual(p('JPY', 'month', true), { amount: '2,980円', unit: '/ 月(税込)', twelveMonths: null });
  assert.deepEqual(p('JPY', 'year', true), { amount: '29,800円', unit: '/ 年(税込)', twelveMonths: '35,760円' });
  assert.deepEqual(p('USD', 'month', true), { amount: '20ドル', unit: '/ 月', twelveMonths: null });
  assert.deepEqual(p('USD', 'year', true), { amount: '200ドル', unit: '/ 年', twelveMonths: '240ドル' });
  assert.deepEqual(p('JPY', 'year', false), { amount: '¥29,800', unit: '/ year (tax incl.)', twelveMonths: '¥35,760' });
  assert.deepEqual(p('USD', 'month', false), { amount: '$20', unit: '/ month', twelveMonths: null });
});
test('first render: monthly (lowest price first); JPY for Japanese, USD for English; the 17% bubble is not interactive', () => {
  const ja = html(true), en = html(false);
  assert.match(ja, /2,980円/); assert.doesNotMatch(ja, /35,760円/); assert.match(ja, /17%OFF/); assert.match(ja, />申し込む<\/button>/);
  assert.match(ja, /無料プランのすべての機能に加えて/);
  assert.match(en, /\$20</); assert.match(en, /17% OFF/); assert.match(en, />Subscribe<\/button>/); assert.match(en, /Everything in Free, plus/);
  assert.match(en, /JPY/); assert.match(en, /Monthly/); assert.match(en, /Yearly/);
  assert.doesNotMatch(ja, /自動更新|返金|NEW/); // no renewal/refund prose inside the card
  const css = readFileSync(new URL('../app/research/plan-cards.module.css', import.meta.url), 'utf8');
  assert.match(css, /\.bubble \{[^}]*pointer-events:none/);
  assert.match(css, /prefers-reduced-motion:reduce\) \{ \.paypal::after \{ animation:none/);
});
test('owner pack checkout-1203 (owner, Dec 7): every PRO purchase card has one 「申し込む」 / "Subscribe" button, never the old wording', () => {
  const variants = [
    { href: undefined, onSubscribe: () => {} },                                   // purchase screen, card not offered
    { href: undefined, onSubscribe: () => {}, onCardSubscribe: () => {} },        // purchase screen, card offered
    { href: undefined, onSubscribe: () => {}, busy: true },                      // while the checkout opens
    { href: undefined, onSubscribe: () => {}, disabled: true },                  // while the screen checks the contract
    { href: '/research/pro', cardCheck: true },                                  // PRO introduction (link)
    { href: '/research/pro', cardCheck: true, cardAvailable: true },
    { href: undefined, signInHref: '/research/account' },                        // signed out
    { href: undefined },                                                         // nothing to start
  ];
  for (const extra of variants) for (const ja of [true, false]) {
    const out = html(ja, extra);
    const buttons = out.match(/<button[^>]*class="paypal"[^>]*>[^<]*<\/button>/g) ?? [];
    assert.equal(buttons.length, 1, JSON.stringify(extra));
    assert.match(buttons[0], ja ? />申し込む<\/button>$/ : />Subscribe<\/button>$/, JSON.stringify(extra));
    assert.doesNotMatch(out, /利用規約に同意して申し込む|Agree to the Terms and buy|PayPalで申し込む|Subscribe with PayPal|PayPalへ移動しています|Opening PayPal|data-agree|data-card-pending/, JSON.stringify(extra));
  }
  // The consent tick sits right above the button; no renewal line above it (owner, Dec 2). Links: gold, never underlined.
  const button = html(true, { href: undefined, onSubscribe: () => {} });
  assert.doesNotMatch(button + html(false, { href: undefined, onSubscribe: () => {} }), /月額・年額とも解約するまで自動更新|Monthly and yearly plans renew automatically|data-checkout-lines/);
  // wrap-fix-1208: the two documents are each kept whole, so a wrapped line breaks only between them.
  assert.match(button, /<\/p><label[^>]*data-consent=""><input type="checkbox"[^>]*\/><span[^>]*><span style="white-space:nowrap"><a href="\/terms"[^>]*>利用規約<\/a><\/span><span style="white-space:nowrap">と<a href="\/privacy"[^>]*>プライバシーポリシー<\/a>に同意する<\/span><\/span><\/label><button/);
  for (const link of button.match(/<a href="\/(terms|privacy)"[^>]*>/g)) {
    assert.match(link, /color:#e6c47a/); assert.match(link, /text-decoration:none/); assert.doesNotMatch(link, /underline/);
  }
  // The AGREE_LABEL button is gone from the code, so nothing can bring it back by importing it.
  assert.doesNotMatch(readFileSync(new URL('../app/legal/agree-button.tsx', import.meta.url), 'utf8'), /AGREE_LABEL|export default function AgreeButton|利用規約に同意して申し込む/);
  assert.doesNotMatch(readFileSync(new URL('../app/research/pro-offer-card.tsx', import.meta.url), 'utf8'), /agree-button|AgreeButton|AGREE_LABEL/);
});
test('the FREE card shows 0円 / 月 with the same price classes as PRO; no note under the cards', () => {
  const src = readFileSync(new URL('../app/research/plan-cards.tsx', import.meta.url), 'utf8');
  assert.match(src, /styles\.priceRow\}><span className=\{styles\.priceN\}>\{t\("0円", "\$0"\)\}<\/span><span className=\{styles\.priceU\}>\{t\("\/ 月", "\/ month"\)\}/);
  // Nov 27 (owner): the note under the cards is gone; the footer has the legal links and the billing screen keeps its own disclosure.
  assert.doesNotMatch(src, /PROプランは自動更新です|PRO renews automatically|Legal Notice|styles\.note/);
  assert.doesNotMatch(readFileSync(new URL('../app/research/account/account-view.tsx', import.meta.url), 'utf8'), /料金と規約を確認してから/);
});
test('price figures use Noto Serif JP 700 on both cards, loaded lazily (preloaded only by the plan-card pages)', () => {
  const css = readFileSync(new URL('../app/research/plan-cards.module.css', import.meta.url), 'utf8');
  assert.match(css, /\.priceN \{ font-family:var\(--font-price-serif\),"Noto Serif JP"[^}]*font-size:var\(--price-size\); font-weight:700/);
  assert.match(css, /--price-size:clamp\(30px,12\.2cqw,48px\)/); // 48px on a wide card, smaller on a phone so the price row stays one line
  assert.match(css, /\.priceRow \{[^}]*flex-wrap:nowrap/);
  assert.match(css, /\.freeCard \.priceRow \{ --price-size:calc\(clamp\(30px,12\.2cqw,48px\) \* \.92\)/); // FREE is slightly smaller than PRO
  // A plain @font-face (no next/font preload); the PRO and account pages preload it themselves (tests/pro-page-flash-1204.test.mjs).
  const font = readFileSync(new URL('../app/research/price-font.module.css', import.meta.url), 'utf8');
  assert.match(font, /font-display:block; src:url\(\/fonts\/price\/noto-serif-jp-[0-9a-f]{12}\.woff2\)/);
  for (const f of ['pro-offer-card.tsx', 'plan-cards.tsx']) assert.match(readFileSync(new URL('../app/research/' + f, import.meta.url), 'utf8'), /priceFont\.variable/);
});

test('owner pack yearly-first-1207: 「初回限定!!」 / "First time" only with 年額 chosen, right above the 17%OFF bubble; ineligible members see no yearly at all', () => {
  // First paint is monthly: the bubble alone, exactly as before, in every branch.
  for (const extra of [{ href: undefined, onSubscribe: () => {} }, { href: undefined, onSubscribe: () => {}, onCardSubscribe: () => {} }, { href: '/research/pro', cardCheck: true }, { href: undefined, signInHref: '/research/account' }])
    for (const ja of [true, false]) {
      const out = html(ja, extra);
      assert.doesNotMatch(out, /初回限定|First time|data-first-time/);
      assert.match(out, /<span class="yearTab" data-yearly="shown"><span class="bubbleStack" aria-hidden="true"><span class="bubble">(17%OFF|17% OFF)<i><\/i><\/span><\/span>/);
    }
  // Not eligible for yearly, or (owner, Dec 7) a signed-in member whose answer is not in yet: the 年額 tab, bubble and tag are
  // unseen and cannot be reached, but keep their place, so nothing shows and then disappears and nothing moves. Monthly price.
  for (const yearly of ['hidden', 'pending']) for (const ja of [true, false]) {
    const out = html(ja, { href: undefined, onSubscribe: () => {}, yearly });
    assert.match(out, new RegExp(`<span class="yearTab" style="visibility:hidden" aria-hidden="true" inert="" data-yearly="${yearly}">`));
    assert.doesNotMatch(out, /初回限定|First time/);
    assert.match(out, ja ? /2,980円/ : /\$20</);
    assert.doesNotMatch(out, /class="priceRow"[^>]*visibility/); // monthly: the price is shown
  }
  // The tag: the bubble's shape and type, red and white, 3px above it, no tail, never a capsule; the stack sits where the bubble was.
  const css = readFileSync(new URL('../app/research/plan-cards.module.css', import.meta.url), 'utf8');
  assert.match(css, /\.bubbleStack \{ position:absolute; bottom:calc\(100% - 2px\); right:-4px; display:flex; flex-direction:column; align-items:stretch; gap:3px; pointer-events:none; \}/);
  assert.match(css, /\.firstTime \{ white-space:nowrap; text-align:center; padding:2px 7px; border-radius:7px; background:#d63a34; color:#ffffff; font-size:10px; font-weight:700; letter-spacing:\.02em; \}/);
  assert.match(css, /\.bubble \{ position:relative;[^}]*padding:2px 7px; border-radius:7px; background:#e3c07a; color:#140f03; font-size:10px; font-weight:700; letter-spacing:\.02em; \}/);
  assert.doesNotMatch(css, /\.firstTime i/);
  // 年額 chosen: the tag comes first in the stack, so it sits above the bubble.
  const src = readFileSync(new URL('../app/research/pro-offer-card.tsx', import.meta.url), 'utf8');
  assert.match(src, /\{period === "year" && <span className=\{styles\.firstTime\} data-first-time="">\{t\("初回限定!!", "First time"\)\}<\/span>\}\n\s*<span className=\{styles\.bubble\}>/);
  // The account card reads the billing service's yearlyEligible (missing = eligible); the owner's preview always shows yearly.
  const data = load('../app/research/account/account-data.ts', { '@/lib/research/display-time': { displayParts: () => ({}), formatDisplay: () => '' } });
  const base = { verification: 'verified', status: 'none' };
  assert.equal(data.readContract(base).yearlyEligible, null); // missing: not known, shown
  assert.equal(data.readContract({ ...base, yearlyEligible: true }).yearlyEligible, true);
  assert.equal(data.readContract({ ...base, yearlyEligible: false }).yearlyEligible, false);
  assert.match(readFileSync(new URL('../app/research/account/account-view.tsx', import.meta.url), 'utf8'), /const yearly = owner \? "shown" : contract\.state === "loading" \? "pending" : c\?\.yearlyEligible === false \? "hidden" : "shown";/);
});
