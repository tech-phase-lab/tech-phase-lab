// PRO guest e-mail step: 「ログインして申し込む」 for buyers who prefer an account (owner, Dec 13). Signing in (or up) comes back to
// /research/pro with the same plan and the tick carried, and お支払い方法 opens directly at the method choice.
import test from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import {readAccountReturn, rememberAccountReturn, safeAccountReturn} from '../lib/research/account-return.ts';

const read = path => readFileSync(new URL(path, import.meta.url), 'utf8');
const card = read('../app/research/pro-offer-card.tsx'), view = read('../app/research/account/account-view.tsx'), sheet = read('../app/research/pay-sheet.tsx');

test('the return address: /research/pro with pay=sheet and the tick time, accepted by the sign-in return and kept for 30 minutes', () => {
  const at = '2026-12-13T01:02:03.000Z';
  const fn = new Function('URLSearchParams', `return ${card.match(/export const proSheetReturn = (\(path: string, at: string\) => [^;]+);/)[1].replace(/: string/g, '')}`)(URLSearchParams);
  const path = fn('/research/pro', at);
  assert.equal(path, '/research/pro?pay=sheet&consentAt=2026-12-13T01%3A02%3A03.000Z');
  assert.equal(safeAccountReturn(path), path);
  const store = new Map(), storage = {setItem: (k, v) => store.set(k, v), getItem: k => store.get(k) ?? null};
  rememberAccountReturn(storage, path, 1000);
  assert.equal(readAccountReturn(storage, 1000 + 60_000), path);
  assert.equal(readAccountReturn(storage, 1000 + 31 * 60_000), '/research/account', 'expires like every return');
});

test('the e-mail step: two lines, the second 「ログイン希望の方はこちら。」 with only 「こちら」 as a gold link; it signs in with the plan and the sheet return', () => {
  assert.match(sheet, /signIn\?: \{ lead: string; link: string; tail: string; onClick: \(\) => void \}/);
  assert.match(sheet, /<p className=\{styles\.emailNote\}>\{step\.note\}\{step\.signIn && <><br \/>\{step\.signIn\.lead\}<button type="button" className=\{styles\.emailLink\}\n\s+data-pay-signin="" onClick=\{step\.signIn\.onClick\}>\{step\.signIn\.link\}<\/button>\{step\.signIn\.tail\}<\/>\}<\/p>/);
  assert.doesNotMatch(sheet, /ログインして申し込む|emailAlt/, 'no separate link (owner changed the design)');
  // The same gold as the consent row's links, not underlined.
  assert.match(read('../app/research/pay-sheet.module.css'), /\.emailLink\{display:inline;[^}]*color:#e6c47a;[^}]*text-decoration:none/);
  assert.match(read('../app/legal/consent-check.tsx'), /CONSENT_LINK_COLOR = "#e6c47a"/);
  assert.match(card, /signIn: signInHref \? \{ lead: t\("ログイン希望の方は", "Prefer an account\? Sign in "\), link: t\("こちら", "here"\), tail: t\("。", "\."\),\n\s+onClick: \(\) => \{ const at = sheet; setSheet\(null\); if \(at\) signIn\(signInHref, at, true\); \} \} : undefined/);
  assert.match(card, /note: t\("お申し込みの確認と、ご利用開始のリンクをお送りします。",/);
  // signIn keeps the chosen currency and period, the tick (CARRIED_CONSENT_KEY), and the return with pay=sheet.
  assert.match(card, /function signIn\(to: string, at: string, sheet = false\) \{\n\s+remember\(\{ currency, period \}\);\n\s+try \{ sessionStorage\.setItem\(CARRIED_CONSENT_KEY, at\); rememberAccountReturn\(sessionStorage, sheet \? proSheetReturn\(window\.location\.pathname, at\) : window\.location\.pathname\); \}/);
  // Members and the plain sign-in button: unchanged (no pay=sheet).
  assert.match(card, /if \(guestBuy\) \{ setGuestFailed\(false\); setSheet\(at\); \} else if \(signInHref\) signIn\(signInHref, at\);/);
});

test('RESOLUTE bank e-mail step: the same second line; sign-in returns to the LP with the tick, where the buy button opens お支払い方法', async () => {
  const rows = await import('../app/resolute/pay-rows.ts');
  assert.deepEqual(rows.GUEST_BANK_SIGN_IN, {lead: 'ログイン希望の方は', link: 'こちら', tail: '。'});
  const back = rows.resoluteSheetReturn('2026-12-13T01:02:03.000Z');
  assert.equal(back, '/resolute/lp?pay=sheet&consentAt=2026-12-13T01%3A02%3A03.000Z');
  assert.equal(safeAccountReturn(back), back, 'the sign-in page returns there');
  const lp = read('../app/resolute/lp/buy-button.tsx');
  assert.match(lp, /signIn: \{ \.\.\.GUEST_BANK_SIGN_IN, onClick: signInForSheet \}/);
  assert.match(lp, /rememberAccountReturn\(window\.sessionStorage, resoluteSheetReturn\(at\)\); \}[^\n]*\n\s+window\.location\.assign\("\/research\/account"\);/);
  // Arrival: signed in, every answer in, Japanese page; the tick restored, the address bar cleaned, the sheet opened unless a bank order waits.
  assert.match(lp, /if \(!answered \|\| !signedInBuyer \|\| en\) return;/);
  assert.match(lp, /params\.get\("pay"\) === "sheet" \? carriedConsent\(params\.get\("consentAt"\)\) : null/);
  assert.match(lp, /consent\.restore\(at\);\n\s+if \(sheetWanted\(rows\) && !waitingBank\) setSheet\(at\);/);
  const checkout = read('../app/resolute/checkout/live-screen.tsx');
  assert.match(checkout, /signIn:\{\.\.\.GUEST_BANK_SIGN_IN,onClick:\(\)=>\{const at=sheet;setSheet\(null\);if\(!at\)return;try\{rememberAccountReturn\(window\.sessionStorage,resoluteSheetReturn\(at\)\);\}/);
});

test('back on /research/pro signed in: pay=sheet opens お支払い方法 (rows) with the plan kept; the same guards as every arrival', () => {
  assert.match(view, /pay !== "sheet"\) \|\| !at/);
  assert.match(view, /\(pay === "paypal" \|\| pay === "sheet"\) && paypalClient === null\) return;/);
  assert.match(view, /if \(pay === "sheet"\) setOpenSheetAt\(at\);/);
  // Only a FREE (or stopped) member with a readable contract: a PRO member, the preview and the sandbox never open it; owner
  // accounts keep their full access (the arrival never changes membership).
  assert.match(view, /if \(arrival\.current \|\| mode !== "live" \|\| preview \|\| \(effective !== "free" && !stopped\) \|\| contract\.state !== "ok"\) return;/);
  // The guest sheet is for signed-out readers only (render.tsx), so an owner account never sees the e-mail step.
  assert.match(read('../app/research/account/render.tsx'), /guestCheckout = view === "pro" && member\.status === "signed-out" && rows\.enabled/);
});
