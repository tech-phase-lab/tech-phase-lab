// Payment screens touch-up (owner pack pay-screens-1214): §1 the e-mail step's line, §2 送信先 on お振込のご案内 (buyers without an
// account only) and §2-2 the amount box / deadline / note, §3 the logout confirmation, §4 the gold focus ring of the e-mail field.
// Screens only: amounts, mails, receipts and contracts are not touched. Nothing here reaches a payment service.
import test from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import {mkdtemp, rm} from 'node:fs/promises';
import {join} from 'node:path';
import {createRequire} from 'node:module';
import {createHash, randomUUID} from 'node:crypto';
import {PGlite} from '@electric-sql/pglite';
import {build} from 'esbuild';
import {JSDOM} from 'jsdom';
import {BANK_COPY, bankStatusFromAnswer} from '../lib/resolute/bank-order.ts';
import {liveHandler} from '../services/tech-phase-billing/live-http.mjs';
import * as rp from '../services/tech-phase-billing/robot-payment.mjs';
import {paymentStore} from '../services/resolute-api/payments/store.mjs';
import {paymentEngine} from '../services/resolute-api/payments/engine.mjs';

const read = path => readFileSync(new URL(path, import.meta.url), 'utf8');
const require = createRequire(import.meta.url);
const ORDER = '12345678-1234-4234-8234-123456789abc';
const ACCOUNT = {bankCode: '0010', bankName: 'りそな銀行', branchCode: '001', branchName: '平成第一支店', type: '普通', number: '1234567', holder: 'ロボットペイメント シュウノウダイコウ'};
const answer = (extra = {}) => ({orderId: ORDER, provider: 'bank', sandbox: false, bank: {status: 'waiting', amount: 29800, payBy: '20261224', account: ACCOUNT}, ...extra});

/** Bundle a client file for the tests (CSS modules become their class names, the given modules are replaced). */
async function bundle(t, entry, stubs = {}) {
  const dir = await mkdtemp(join(process.cwd(), '.pay-1214-')); t.after(() => rm(dir, {recursive: true, force: true}));
  const outfile = join(dir, 'out.cjs');
  const stub = {name: 'stubs', setup(b) {
    for (const id of Object.keys(stubs)) b.onResolve({filter: new RegExp(`^${id.replace(/[.*+?^${}()|[\]\\/]/g, '\\$&')}$`)}, () => ({path: id, namespace: 'stub'}));
    b.onLoad({filter: /.*/, namespace: 'stub'}, a => ({contents: stubs[a.path], loader: 'js'}));
    b.onLoad({filter: /\.module\.css$/}, () => ({contents: 'export default new Proxy({}, {get: (_, k) => String(k)});', loader: 'js'}));
  }};
  await build({entryPoints: [entry], outfile, bundle: true, platform: 'node', format: 'cjs', jsx: 'automatic', external: ['react', 'react/jsx-runtime', 'react-dom'], plugins: [stub], alias: {'@': '.'}, logLevel: 'silent'});
  return require(outfile);
}

// ---- §1
test('§1 the e-mail step line: after payment, one line at 360px in Japanese and English (no smaller text, no letter-spacing)', async () => {
  const source = read('../app/research/pay-sheet.tsx');
  assert.match(source, /export const EMAIL_STEP_NOTE = \{ ja: "お支払い後に、PROのご案内をメールでお送りします。", en: "We'll email your PRO access after payment\." \} as const;/);
  const EMAIL_STEP_NOTE = {ja: 'お支払い後に、PROのご案内をメールでお送りします。', en: 'We\'ll email your PRO access after payment.'};
  const css = read('../app/research/pay-sheet.module.css');
  assert.match(css, /\.emailNote\{margin:0 0 12px;font-size:13px;line-height:1\.75;color:#c8b68c\}/, 'the line keeps its 13px and has no letter-spacing');
  assert.match(css, /\.sheet\{[^}]*padding:10px 16px /);
  // 360px wide: 326px inside the sheet (measured). Japanese glyphs are 1em; generous Latin widths (capitals and digits .65em, lower
  // case .55em, spaces and marks .3em). Measured in this pack's screenshots: 323.5px (Japanese) and 257px (English).
  const em = ch => /[　-ヿ一-鿿＀-￯]/.test(ch) ? 1 : /[A-Z0-9]/.test(ch) ? 0.65 : /[a-z]/.test(ch) ? 0.55 : 0.3;
  const width = text => [...text].reduce((w, ch) => w + 13 * em(ch), 0);
  for (const line of Object.values(EMAIL_STEP_NOTE)) assert.ok(width(line) <= 326, `${line}: ${width(line)}px`);
  const sheet = read('../app/research/pay-sheet.tsx');
  assert.match(sheet, /<p className=\{styles\.emailNote\}>\{step\.note\}<\/p>/, 'one paragraph, no forced break');
});

// ---- §2
test('§2 送信先: the guest order\'s saved address comes with the guide\'s answer; a member\'s order never carries one', () => {
  assert.equal(bankStatusFromAnswer(answer({email: 'buyer@example.jp'})).email, 'buyer@example.jp');
  assert.equal('email' in bankStatusFromAnswer(answer()), false);
  for (const bad of ['<a@example.jp>', 'a b@example.jp', 'x', 42]) assert.equal('email' in bankStatusFromAnswer(answer({email: bad})), false, String(bad));
  assert.equal(BANK_COPY.sendTo, '送信先'); assert.equal(BANK_COPY.change, '変更');
});

test('§2 PRO billing service: bank-order adds the guest\'s saved address (guest_buyers, read only); members get the order as before', async () => {
  const env = {VERCEL_ENV: 'production', TECH_PHASE_PAYPAL_ENV: 'live', TECH_PHASE_BILLING_LIVE_ENABLED: 'true', TECH_PHASE_BILLING_LIVE_ORIGIN: 'https://techphase.app',
    TECH_PHASE_PRO_GUEST_CHECKOUT_ENABLED: 'true', ROBOT_PAYMENT_ENABLED: 'true', ROBOT_PAYMENT_STORE_ID: '135796', ROBOT_PAYMENT_BANK_ENABLED: 'true'};
  const view = {orderId: ORDER, provider: 'bank', sandbox: false, bank: {status: 'waiting'}};
  const asked = [];
  const services = async () => ({card: {bank: {order: async () => view}}, guests: {buyer: async id => { asked.push(id); return {email: 'buyer@example.jp', claimed_at: null}; }}});
  const call = who => liveHandler({env, identity: async () => who, services})(new Request('https://techphase.app/live/bank-order',
    {method: 'POST', headers: {origin: 'https://techphase.app', 'content-type': 'application/json'}, body: JSON.stringify({id: ORDER})}), 'bank-order');
  const guest = 'guest_' + 'a'.repeat(64);
  assert.deepEqual(await (await call(guest)).json(), {...view, email: 'buyer@example.jp'});
  assert.deepEqual(await (await call('user_Member1')).json(), view);
  assert.deepEqual(asked, [guest], 'a member\'s order never reads the guest table');
  // A claimed guest's address is already removed (NULL): nothing to show. A failed read leaves the guide as before.
  const none = async () => ({card: {bank: {order: async () => view}}, guests: {buyer: async () => { throw Error('down'); }}});
  assert.deepEqual(await (await liveHandler({env, identity: async () => guest, services: none})(new Request('https://techphase.app/live/bank-order',
    {method: 'POST', headers: {origin: 'https://techphase.app', 'content-type': 'application/json'}, body: JSON.stringify({id: ORDER})}), 'bank-order')).json(), view);
});

test('§2 RESOLUTE: the guest bank order\'s answer carries the address kept with it; a member\'s does not; the first address stays (no 変更)', async t => {
  const boot = new PGlite(); await boot.exec('CREATE DATABASE resolute'); const data = await boot.dumpDataDir(); await boot.close();
  const db = new PGlite({database: 'resolute', loadDataDir: data}); t.after(() => db.close());
  for (const f of ['014_payments_live.sql', '015_payments_live_role.sql', '021_guest_payments.sql', '022_guest_receipt_queue.sql', '023_guest_receipt_sender.sql',
    '025_auto_renewal.sql', '034_member_receipt_queue.sql', '036_bank_orders.sql', '037_guest_card_buyers.sql']) await db.exec(read('../db/resolute/' + f));
  const query = db.query.bind(db), pool = {query, connect: async () => ({query, release() {}})};
  const store = paymentStore(pool, {environment: 'live'});
  const engine = paymentEngine({store, paypal: {get: async () => assert.fail('never PayPal')}, environment: 'live', merchantId: 'M', allowGuest: () => true,
    getUser: async id => ({id, primaryEmailAddressId: 'e', emailAddresses: [{id: 'e', emailAddress: `${id}@example.test`, verification: {status: 'verified'}}], privateMetadata: {}}),
    card: rp.robotPaymentConfig({ROBOT_PAYMENT_ENABLED: 'true', ROBOT_PAYMENT_STORE_ID: '135796', ROBOT_PAYMENT_BANK_ENABLED: 'true'})});
  const body = extra => ({kind: 'initial', language: 'ja', requestKey: randomUUID(), consentAt: '2026-12-01T00:00:00.000Z', ...extra});
  const g = 'guest_' + createHash('sha256').update(randomUUID()).digest('hex');
  const first = body({email: 'Bank.Guest@example.jp'}), order = await engine.bankCreate(g, first);
  assert.equal((await engine.bankOrder(g, order.orderId)).email, 'Bank.Guest@example.jp');
  await engine.bankCreate(g, {...first, email: 'other@example.jp'});
  assert.equal((await engine.bankOrder(g, order.orderId)).email, 'Bank.Guest@example.jp', 'the existing save keeps the first address: RESOLUTE shows it only');
  const member = await engine.bankCreate('user_Member2', body());
  assert.equal('email' in (await engine.bankOrder('user_Member2', member.orderId)), false);
});

test('§2 the guides: 送信先 only on a guest order (PRO with 「変更」, RESOLUTE address only), the same row as the others; never for a member', async t => {
  const React = require('react'), {renderToStaticMarkup} = require('react-dom/server');
  const pro = await bundle(t, 'app/research/pro/bank/guide.tsx', {'./change-email': 'exports.ChangeEmail = ({current}) => require("react").createElement("button", {"data-change-email": current}, "変更");'});
  const res = await bundle(t, 'app/resolute/bank/guide.tsx', {'next/navigation': 'exports.useRouter = () => ({refresh() {}});', '@clerk/nextjs': 'exports.SignIn = () => null;'});
  const view = bankStatusFromAnswer(answer({email: 'buyer@example.jp'}));
  const html = (Guide, props) => renderToStaticMarkup(React.createElement(Guide, props));
  const rows = h => [...h.matchAll(/<div[^>]*><dt>([^<]+)<\/dt>/g)].map(m => m[1]);
  const proGuest = html(pro.default, {view, guest: true});
  assert.deepEqual(rows(proGuest), ['銀行', '支店', '口座', '名義', '送信先']);
  assert.match(proGuest, /<div data-send-to=""><dt>送信先<\/dt><dd><span class="sendTo"><span>buyer<\/span><wbr\/><span>@example\.jp<\/span><\/span><button data-change-email="buyer@example\.jp">変更<\/button><\/dd><\/div><\/dl>/);
  assert.deepEqual(rows(html(pro.default, {view})), ['銀行', '支店', '口座', '名義'], 'logged in: no row');
  const resGuest = html(res.default, {view: {...view, amount: 7980}, guest: true});
  assert.match(resGuest, /<div data-send-to=""><dt>送信先<\/dt><dd><span class="sendTo"><span>buyer<\/span><wbr\/><span>@example\.jp<\/span><\/span><\/dd><\/div><\/dl>/);
  assert.doesNotMatch(resGuest, /変更/);
  assert.deepEqual(rows(html(res.default, {view: {...view, amount: 7980}})), ['銀行', '支店', '口座', '名義'], 'logged in: no row');
  // Only the guest branches of the pages pass guest.
  const proPage = read('../app/research/pro/bank/page.tsx'), resPage = read('../app/resolute/bank/page.tsx');
  assert.equal(proPage.match(/<ProBankGuide view=\{view\} guest \/>/g)?.length, 1); assert.equal(proPage.match(/<ProBankGuide view=\{view\} \/>/g)?.length, 1);
  assert.equal(resPage.match(/<BankGuide view=\{view\} guest \/>/g)?.length, 1); assert.equal(resPage.match(/<BankGuide view=\{view\} \/>/g)?.length, 1);
  const css = read('../app/resolute/bank/styles.module.css');
  assert.match(css, /\.table dd \.sendTo\{min-width:0;font-weight:500;color:#e9dcb8\}/);
});

test('§2 「変更」: the e-mail sheet with the current address; 次へ saves through the existing guest-email call, then the guide reads it again', async t => {
  const saved = [], refreshed = [];
  globalThis.__pay1214 = {saved, refreshed};
  const mod = await bundle(t, 'app/research/pro/bank/change-email.tsx', {
    'next/navigation': 'exports.useRouter = () => ({refresh: () => globalThis.__pay1214.refreshed.push(1)});',
    '@/lib/membership/pro-guest-client': 'exports.giveGuestEmail = async (email, language) => { globalThis.__pay1214.saved.push([email, language]); };',
  });
  const dom = new JSDOM('<!doctype html><div id="r"></div>', {pretendToBeVisual: true});
  const keep = {window: globalThis.window, document: globalThis.document, IS_REACT_ACT_ENVIRONMENT: globalThis.IS_REACT_ACT_ENVIRONMENT};
  Object.assign(globalThis, {window: dom.window, document: dom.window.document, IS_REACT_ACT_ENVIRONMENT: true});
  t.after(() => { Object.assign(globalThis, keep); delete globalThis.__pay1214; dom.window.close(); });
  const React = require('react'), {createRoot} = require('react-dom/client'), {act} = React;
  const root = createRoot(dom.window.document.getElementById('r'));
  await act(async () => root.render(React.createElement(mod.ChangeEmail, {current: 'old@example.jp'})));
  const $ = s => dom.window.document.querySelector(s);
  await act(async () => $('[data-change-email]').click());
  assert.equal($('[data-pay-sheet] h2').textContent, 'メールアドレス');
  assert.equal($('[data-pay-sheet] input').value, 'old@example.jp');
  const input = $('[data-pay-sheet] input');
  await act(async () => { Object.getOwnPropertyDescriptor(dom.window.HTMLInputElement.prototype, 'value').set.call(input, 'new@example.jp'); input.dispatchEvent(new dom.window.Event('input', {bubbles: true})); });
  await act(async () => { $('[data-pay-sheet] form').dispatchEvent(new dom.window.Event('submit', {bubbles: true, cancelable: true})); });
  assert.deepEqual(saved, [['new@example.jp', 'ja']]);
  assert.deepEqual(refreshed, [1]);
  assert.equal($('[data-pay-sheet]'), null, 'back to the guide');
  assert.equal($('[data-pay="card"]'), null, 'never the payment rows');
  await act(async () => root.unmount());
});

// ---- §2-2
test('§2-2 amount box 9px top and bottom, deadline 10px, the new note; the lead and the plan line unchanged', () => {
  const css = read('../app/resolute/bank/styles.module.css');
  assert.match(css, /\.amount\{display:flex;align-items:center;justify-content:space-between;gap:12px;margin:18px 0 0;padding:9px 16px;border:1px solid #c9a55a;border-radius:12px;background:#1a160d;text-align:left\}/);
  assert.match(css, /\.amount small\{margin-top:3px;font-size:10px;color:#9aa2b2;white-space:nowrap\}/);
  assert.match(css, /\.amount b\{[^}]*font-size:27px/);
  assert.equal(BANK_COPY.note, '※購入した時と同じ名前でお振込ください');
  assert.equal(BANK_COPY.lead, '入金を確認したら、メールでお知らせします');
  assert.match(read('../lib/membership/pro-bank.ts'), /term: "1年間・自動更新なし"/);
});

// ---- §3
test('§3 「ログアウト」 only opens the confirmation; 「ログアウトする」 logs out (forgetMemberHint, then signOut); キャンセル, outside, Esc do nothing', async t => {
  const view = read('../app/research/account/account-view.tsx');
  assert.match(view, /row\(I\.out, t\("ログアウト", "Log out"\), \{ onClick: \(\) => setSheet\("logout"\), chevron: false, className: styles\.muted \}\)/);
  assert.equal(view.match(/clerk\.signOut\(\{ redirectUrl: "\/research" \}\)/g)?.length, 1);
  assert.match(view, /onLogout=\{async \(\) => \{\n\s+if \(!clerk\.loaded\) throw Error\("not-ready"\);\n\s+forgetMemberHint\(\); await clerk\.signOut\(\{ redirectUrl: "\/research" \}\);/);
  const sheets = await bundle(t, 'app/research/account/account-sheets.tsx', {'@/lib/membership/billing-client': 'module.exports = {};', '@/lib/membership/paypal-sdk': 'module.exports = {};'});
  // Gold: the gold-card members, the owner view and the owner accounts (owner, Nov 13); everyone else the plain sheet.
  assert.equal(sheets.logoutGold({effective: 'pro', owner: false}), true);
  assert.equal(sheets.logoutGold({effective: 'free', owner: true}), true);
  assert.equal(sheets.logoutGold({effective: 'free', owner: false, ownerAccount: true}), true, 'owner accounts always');
  assert.equal(sheets.logoutGold({effective: 'free', owner: false, ownerAccount: false}), false);
  assert.match(view, /gold=\{logoutGold\(\{ effective, owner, ownerAccount: member\.ownerAccount \}\)\}/);
  assert.match(read('../app/research/account/render.tsx'), /ownerAccount:"ownerAccount" in member && member\.ownerAccount === true/);
  const dom = new JSDOM('<!doctype html><div id="r"></div>', {pretendToBeVisual: true});
  const keep = {window: globalThis.window, document: globalThis.document, IS_REACT_ACT_ENVIRONMENT: globalThis.IS_REACT_ACT_ENVIRONMENT};
  Object.assign(globalThis, {window: dom.window, document: dom.window.document, IS_REACT_ACT_ENVIRONMENT: true});
  t.after(() => { Object.assign(globalThis, keep); dom.window.close(); });
  const React = require('react'), {createRoot} = require('react-dom/client'), {act} = React;
  const $ = s => dom.window.document.querySelector(s);
  async function open({ja = true, gold = false, logout = async () => {}} = {}) {
    const log = [];
    const root = createRoot(dom.window.document.getElementById('r'));
    await act(async () => root.render(React.createElement(sheets.LogoutSheet, {ja, gold, onClose: () => log.push('close'), onLogout: async () => { log.push('logout'); await logout(); }})));
    return {log, root};
  }
  for (const [ja, words] of [[true, 'ログアウトしますか？ログアウトするキャンセル'], [false, 'Log out?Log outCancel']]) {
    const {root} = await open({ja}); assert.equal($('[role=dialog]').textContent, words); await act(async () => root.unmount());
  }
  let s = await open();
  assert.equal($('[role=dialog]').className.includes('logoutPlain') && $('[role=dialog]').className.includes('sheetPlain'), true);
  assert.match($('[data-logout-confirm]').className, /mbt/);
  await act(async () => $('[data-logout-cancel]').click()); assert.deepEqual(s.log, ['close']); await act(async () => s.root.unmount());
  s = await open({gold: true});
  assert.match($('[role=dialog]').className, /logoutGold/); assert.doesNotMatch($('[role=dialog]').className, /sheetPlain/);
  assert.match($('[data-logout-confirm]').className, /logoutGo/);
  await act(async () => dom.window.document.dispatchEvent(new dom.window.KeyboardEvent('keydown', {key: 'Escape'}))); assert.deepEqual(s.log, ['close']);
  await act(async () => $('[role=dialog]').parentElement.click()); assert.deepEqual(s.log, ['close', 'close'], 'a tap outside closes');
  await act(async () => s.root.unmount());
  // 「ログアウトする」: logs out once; both buttons are off while it runs.
  let finish; s = await open({logout: () => new Promise(r => { finish = r; })});
  await act(async () => { $('[data-logout-confirm]').click(); });
  assert.deepEqual(s.log, ['logout']);
  assert.equal($('[data-logout-confirm]').disabled, true); assert.equal($('[data-logout-cancel]').disabled, true);
  await act(async () => dom.window.document.dispatchEvent(new dom.window.KeyboardEvent('keydown', {key: 'Escape'}))); assert.deepEqual(s.log, ['logout'], 'no closing while logging out');
  await act(async () => finish());
  await act(async () => s.root.unmount());
  const css = read('../app/research/account/account.module.css');
  assert.match(css, /\.page \.scrim:has\(>\.logoutGold\)\{background:rgba\(0,0,0,\.82\)\}/);
  assert.match(css, /\.page \.logoutGold\{border-color:#6e5a2e;background:#12100b\}/);
  assert.match(css, /\.page \.logoutGold \.handle\{background:#3a3220\}/);
  assert.match(css, /\.page \.logoutGold \.sTitle\{font:600 22px\/1\.4 "Noto Serif JP",serif;color:#f3e2b8\}/);
  assert.match(css, /\.page \.logoutGold \.logoutGo\{background:linear-gradient\(135deg,#fbeab8 0%,#e3c274 42%,#b8913f 100%\);color:#1d1608\}/);
  assert.match(read('../app/research/pay-sheet.module.css'), /\.emailNext\{[^}]*background:linear-gradient\(135deg,#fbeab8 0%,#e3c274 42%,#b8913f 100%\);color:#1d1608/, 'the same gold as 次へ');
  assert.match(css, /\.page \.logoutGold \.sCancel\{color:#c8b68c\}/);
  assert.doesNotMatch(css.slice(css.indexOf('.page .logoutPlain')), /\.logoutPlain[^{]*\{[^}]*(#e6c47a|#fbeab8|gold)/, 'FREE: no gold');
});

// ---- §4
test('§4 the e-mail field\'s focus ring is gold 2px only, on :focus and :focus-visible, and outweighs the shell\'s mint ring', () => {
  const css = read('../app/research/pay-sheet.module.css').replace(/\/\*[\s\S]*?\*\//g, '');
  assert.match(css, /\.sheet \.emailField:focus,\.sheet \.emailField:focus-visible\{outline:2px solid #e6c47a;outline-offset:1px\}/);
  assert.match(css, /\.sheet \.row:focus-visible,\.sheet \.back:focus-visible,\.sheet \.emailNext:focus-visible,\.sheet \.emailLoginLink:focus-visible\{outline:2px solid #e6c47a;outline-offset:2px\}/);
  // The cause: ResearchToolShell's <main> paints every focused element mint with a selector of the same weight as a one-class rule.
  assert.match(read('../app/research/research-tools.module.css'), /\.main :focus-visible \{ outline: 2px solid var\(--mint\); outline-offset: 4px; \}/);
  assert.match(read('../app/research/research-tool-shell.tsx'), /<main id="tool-main" className=\{`\$\{styles\.main\}/);
  assert.doesNotMatch(css, /mint|#8be6bf|#5fcca2|box-shadow:[^;]*green/);
  assert.doesNotMatch(css, /(^|\})\.emailField:focus/, 'no one-class focus rule left that the shell could override');
});
