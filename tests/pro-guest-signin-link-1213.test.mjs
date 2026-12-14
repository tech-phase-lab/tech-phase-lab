// The guest e-mail step's sign-in line (owner pack fix-1213 §7, Dec 13; it replaces 「ログイン希望の方はこちら。」 of #1366). PRO and
// RESOLUTE bank: one-line note, no label (placeholder example@email.com), no 「‹ 戻る」, and 「アカウントをお持ちの方 ログイン ›」 under 次へ.
// Signing in (or up) comes back to the start page with the plan and tick and goes straight to the next step; a failed or cancelled
// sign-in brings back the e-mail sheet with what was typed.
import test from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import {readAccountReturn, rememberAccountReturn, safeAccountReturn} from '../lib/research/account-return.ts';
import {GUEST_SIGNIN_KEY, GUEST_SIGNIN_MAX_AGE, dropGuestSignin, keepGuestSignin, takeGuestSignin} from '../lib/membership/guest-signin.ts';

const read = path => readFileSync(new URL(path, import.meta.url), 'utf8');
const card = read('../app/research/pro-offer-card.tsx'), view = read('../app/research/account/account-view.tsx'), sheet = read('../app/research/pay-sheet.tsx');
const css = read('../app/research/pay-sheet.module.css'), lp = read('../app/resolute/lp/buy-button.tsx'), checkout = read('../app/resolute/checkout/live-screen.tsx');
const memory = () => { const m = new Map(); return {getItem: k => m.get(k) ?? null, setItem: (k, v) => m.set(k, v), removeItem: k => m.delete(k), m}; };

test('the e-mail step looks the same on PRO and RESOLUTE: one-line note, placeholder, 次へ, then 「アカウントをお持ちの方 ログイン ›」', async () => {
  // Pay-screens-1214 §1: the wording now says the mail comes after payment (tests/pay-screens-1214.test.mjs).
  assert.match(sheet, /EMAIL_STEP_NOTE = \{ ja: "お支払い後に、PROのご案内をメールでお送りします。",/);
  const rows = await import('../app/resolute/pay-rows.ts');
  assert.equal(rows.GUEST_BANK_EMAIL_NOTE, 'お支払い後に、RESOLUTEのご案内をお送りします。');
  assert.match(card, /email=\{guestBuy \? \{ note: EMAIL_STEP_NOTE\[ja \? "ja" : "en"\], initial: guestDraft,/);
  assert.doesNotMatch(sheet + card + lp + checkout, /ログイン希望|ご利用開始のリンク|お振込先のご案内と、入金確認後/);
  // No label over the field; the placeholder; 次へ; the line under it.
  assert.match(sheet, /<p className=\{styles\.emailNote\}>\{step\.note\}<\/p>\n\s+<input className=\{styles\.emailField\} type="email"[^>]*placeholder="example@email\.com"\n\s+aria-label=\{c\.emailLabel\}/);
  assert.doesNotMatch(sheet, /<label className=\{styles\.emailLabel\}/);
  assert.match(sheet, /\{step\.signIn && <p className=\{styles\.emailLogin\}>\{c\.haveAccount\}<button type="button" className=\{styles\.emailLoginLink\} data-pay-signin=""\n\s+onClick=\{\(\) => step\.signIn\?\.\(value\)\}>\{c\.logIn\} ›<\/button><\/p>\}\n\s+<\/form>;/);
  assert.match(sheet, /haveAccount: "アカウントをお持ちの方", logIn: "ログイン"/);
  // Colours and sizes from the pack.
  assert.match(css, /\.emailField::placeholder\{color:#6f6240;font-size:14px;opacity:1\}/);
  assert.match(css, /\.emailField\{[^}]*padding:0 16px;/);
  assert.match(css, /\.emailLogin\{margin:14px 0 0;text-align:center;font-size:12\.5px;[^}]*color:#a8966c\}/);
  assert.match(css, /\.emailLoginLink\{[^}]*color:#e6c47a;[^}]*font-weight:600;text-decoration:underline;text-underline-offset:3px;/);
  // No 「‹ 戻る」 on the e-mail step (RESOLUTE's is gone; PayPal's own second step keeps its back control).
  assert.doesNotMatch(sheet, /asking !== "first" && <button type="button" className=\{styles\.back\}/);
  assert.match(sheet, /\{email && asking \? <div className=\{styles\.step\}>\n\s+<EmailPart/);
});

test('PRO: 「ログイン ›」 keeps the plan, the tick and the typed address, signs in, and comes back to /research/pro?pay=sheet', () => {
  assert.match(card, /signIn: signInHref \? draft => \{ const at = sheet; setSheet\(null\); if \(!at\) return;\n\s+try \{ keepGuestSignin\(sessionStorage, \{ kind: "pro", at, email: draft, path: window\.location\.pathname \}\); \}/);
  assert.match(card, /signIn\(signInHref, at, true\); \} : undefined \} : undefined\}/);
  assert.match(card, /function signIn\(to: string, at: string, sheet = false\) \{\n\s+remember\(\{ currency, period \}\);\n\s+try \{ sessionStorage\.setItem\(CARRIED_CONSENT_KEY, at\); rememberAccountReturn\(sessionStorage, sheet \? proSheetReturn\(window\.location\.pathname, at\) : window\.location\.pathname\); \}/);
  const at = '2026-12-13T01:02:03.000Z';
  const fn = new Function('URLSearchParams', `return ${card.match(/export const proSheetReturn = (\(path: string, at: string\) => [^;]+);/)[1].replace(/: string/g, '')}`)(URLSearchParams);
  const back = fn('/research/pro', at);
  assert.equal(back, '/research/pro?pay=sheet&consentAt=2026-12-13T01%3A02%3A03.000Z');
  assert.equal(safeAccountReturn(back), back);
  const store = memory(); rememberAccountReturn(store, back, 1000);
  assert.equal(readAccountReturn(store, 61_000), back);
  // Signed in: お支払い方法 opens at the method choice (no e-mail sheet), with the same guards as every arrival; the record is dropped.
  assert.match(card, /useEffect\(\(\) => \{ if \(openSheetAt && onSubscribe\) try \{ dropGuestSignin\(sessionStorage\); \}/);
  assert.match(view, /if \(pay === "sheet"\) setOpenSheetAt\(at\);/);
  assert.match(view, /if \(arrival\.current \|\| mode !== "live" \|\| preview \|\| \(effective !== "free" && !stopped\) \|\| contract\.state !== "ok"\) return;/);
  // Members, owner accounts and the plain sign-in button: unchanged.
  assert.match(card, /if \(guestBuy\) \{ setGuestFailed\(false\); setSheet\(at\); \} else if \(signInHref\) signIn\(signInHref, at\);/);
  assert.match(read('../app/research/account/render.tsx'), /guestCheckout = view === "pro" && member\.status === "signed-out" && rows\.enabled/);
  // A failed or cancelled sign-in: back on the page signed out, the e-mail sheet opens again with the tick and the address.
  assert.match(card, /back = takeGuestSignin\(sessionStorage, "pro", window\.location\.pathname\);/);
  assert.match(card, /restoreTick\(found\.at\); setGuestDraft\(found\.email\); setSheet\(found\.at\);/);
});

test('RESOLUTE bank: 「ログイン ›」 returns to the RESOLUTE page with pay=bank and goes straight to the bank transfer; a cancel reopens the step', async () => {
  const rows = await import('../app/resolute/pay-rows.ts');
  const back = rows.resoluteBankReturn('2026-12-13T01:02:03.000Z');
  assert.equal(back, '/resolute/lp?pay=bank&consentAt=2026-12-13T01%3A02%3A03.000Z');
  assert.equal(safeAccountReturn(back), back);
  assert.match(lp, /keepGuestSignin\(window\.sessionStorage, \{ kind: "resolute-bank", at, email: draft, path: window\.location\.pathname \}\);\n\s+rememberAccountReturn\(window\.sessionStorage, resoluteBankReturn\(at\)\);/);
  assert.match(lp, /signIn: signInForBank, \.\.\.\(guestDraft \? \{ initial: guestDraft\.email, startAt: "bank" as const \} : \{\}\)/);
  // Arrival signed in: no e-mail sheet, the bank transfer as if 銀行振込 were pressed; a waiting order keeps its guide; no bank → the sheet.
  assert.match(lp, /params\.get\("pay"\) === "bank" \? carriedConsent\(params\.get\("consentAt"\)\) : null/);
  assert.match(lp, /consent\.restore\(at\);\n\s+if \(waitingBank\) return;\n\s+if \(rows\.bank\) void buyByBank\(at\); else if \(sheetWanted\(rows\)\) setSheet\(at\);/);
  assert.match(lp, /back = takeGuestSignin\(window\.sessionStorage, "resolute-bank", window\.location\.pathname\);/);
  assert.match(checkout, /keepGuestSignin\(window\.sessionStorage,\{kind:"resolute-bank",at,email:draft,path:window\.location\.pathname\}\);rememberAccountReturn\(window\.sessionStorage,resoluteBankReturn\(at\)\);/);
  assert.match(checkout, /\.\.\.\(guestDraft!==null\?\{initial:guestDraft,startAt:"bank" as const\}:\{\}\)/);
  // The sheet opens on that method's e-mail step when asked (startAt), never otherwise.
  assert.match(sheet, /email\.startAt && email\.methods\.includes\(email\.startAt\) \? email\.startAt : null/);
});

test('the kept record: this tab only, one kind and page, 30 minutes, the tick still valid, read once', () => {
  const s = memory(), now = Date.parse('2026-12-13T02:00:00Z'), at = '2026-12-13T01:59:00.000Z';
  keepGuestSignin(s, {kind: 'pro', at, email: 'a@b.cd', path: '/research/pro'}, now);
  assert.equal(takeGuestSignin(s, 'resolute-bank', '/research/pro', now), null, 'another kind');
  assert.equal(takeGuestSignin(s, 'pro', '/resolute/lp', now), null, 'another page');
  assert.deepEqual(takeGuestSignin(s, 'pro', '/research/pro', now + 60_000), {kind: 'pro', at, path: '/research/pro', email: 'a@b.cd'});
  assert.equal(s.m.has(GUEST_SIGNIN_KEY), false, 'read once');
  keepGuestSignin(s, {kind: 'pro', at, email: 'a@b.cd', path: '/research/pro'}, now);
  assert.equal(takeGuestSignin(s, 'pro', '/research/pro', now + GUEST_SIGNIN_MAX_AGE + 1), null, 'too old');
  keepGuestSignin(s, {kind: 'pro', at: 'bad', email: 'x', path: '/research/pro'}, now);
  assert.equal(takeGuestSignin(s, 'pro', '/research/pro', now), null, 'no valid tick');
  keepGuestSignin(s, {kind: 'pro', at, email: 'x', path: '/research/pro'}, now); dropGuestSignin(s);
  assert.equal(s.m.size, 0);
});
