// The PRO plan page (owner pack, Nov 29): three states from the real contract, no purchase controls, the payment history
// and the card digits only from the billing service, and an owner-only display check of every state.
import test from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync, existsSync} from 'node:fs';
import {createRequire} from 'node:module';
import ts from 'typescript';
import {createElement} from 'react';
import {renderToStaticMarkup} from 'react-dom/server';
import {accountContract} from '../services/tech-phase-billing/account-view.mjs';
import {sandboxHandler} from '../services/tech-phase-billing/http.mjs';

const require = createRequire(import.meta.url);
const root = new URL('../', import.meta.url);
const read = path => readFileSync(new URL(path, root), 'utf8');
const cache = new Map();
/** Transpile an app/lib module and resolve its imports: stubs first, then "@/…" and relative paths inside the repository. */
function load(path, stubs = {}) {
  const key = path + (stubs.__key ?? '') + JSON.stringify(Object.keys(stubs));
  if (cache.has(key)) return cache.get(key);
  const out = ts.transpileModule(read(path), {compilerOptions: {module: ts.ModuleKind.CommonJS, jsx: ts.JsxEmit.ReactJSX, target: ts.ScriptTarget.ES2022}}).outputText;
  const mod = {exports: {}};
  cache.set(key, mod.exports);
  const dir = path.split('/').slice(0, -1).join('/');
  new Function('require', 'module', 'exports', out)(id => {
    if (Object.hasOwn(stubs, id)) return stubs[id];
    if (id.endsWith('.module.css')) return {default: new Proxy({}, {get: (_, name) => String(name)})};
    const base = id.startsWith('@/') ? id.slice(2) : id.startsWith('.') ? new URL(id, new URL(dir + '/', root)).pathname.slice(root.pathname.length) : null;
    if (base === null) return require(id);
    for (const ext of ['', '.ts', '.tsx', '.mjs']) if (existsSync(new URL(base + ext, root)) && (ext || /\.(ts|tsx|mjs)$/.test(base))) {
      return (base + ext).endsWith('.mjs') ? require('../' + base + ext) : load(base + ext, stubs);
    }
    throw Error('unresolved ' + id);
  }, mod, mod.exports);
  cache.set(key, mod.exports);
  return mod.exports;
}
const data = load('app/research/account/billing/billing-data.ts');
const {readContract} = load('app/research/account/account-data.ts');
const NOW = Date.parse('2026-11-29T03:00:00Z');
const contract = over => readContract({accessPlan: 'pro', verification: 'verified', status: 'active', autoRenew: true, amount: '2980', currency: 'JPY', period: 'month',
  nextBillingAt: '2026-12-29T03:00:00Z', accessExpiresAt: '2026-12-29T03:00:00Z', unavailableFields: [], startedAt: '2026-11-29T03:00:00Z', paymentMethod: null, payments: [], ...over});

test('the three states come only from a confirmed contract; anything unconfirmed is "could not check", never a state', () => {
  assert.equal(data.billingState(contract({}), NOW).kind, 'active');
  assert.equal(data.billingState(contract({status: 'renewal-stopped', nextBillingAt: null}), NOW).kind, 'stopped');
  assert.equal(data.billingState(contract({status: 'none', amount: null, currency: null}), NOW).kind, 'none');
  // An interrupted checkout has paid nothing: the no-contract view (its resume is hidden behind 「PROの内容を見る」).
  assert.equal(data.billingState(contract({verification: 'pending', status: null}), NOW).kind, 'none');
  // Renewal stopped and the paid time over: back to no contract. Without the date while still PRO: unknown.
  assert.equal(data.billingState(contract({status: 'renewal-stopped', accessPlan: 'free', accessExpiresAt: null}), NOW).kind, 'none');
  assert.equal(data.billingState(contract({status: 'renewal-stopped', accessExpiresAt: null}), NOW).kind, 'unknown');
  for (const over of [{verification: 'unavailable', status: null}, {status: 'active', nextBillingAt: null}, {status: 'active', amount: null}, {status: null}])
    assert.equal(data.billingState(contract(over), NOW).kind, 'unknown', JSON.stringify(over));
});

test('dates, amounts and labels follow the design in both languages', () => {
  assert.equal(data.dayLabel('2026-12-29T03:00:00Z', true, NOW), '12月29日');
  assert.equal(data.dayLabel('2026-12-29T03:00:00Z', false, NOW), 'Dec 29'); // the same Japan-time billing day on the English site (Dec 6)
  assert.equal(data.dayLabel('2027-10-30T03:00:00Z', true, NOW), '2027/10/30'); // a yearly plan's next charge keeps its year
  assert.equal(data.dayLabel('2027-10-30T03:00:00Z', false, NOW), 'Oct 30, 2027');
  assert.equal(data.untilLabel('2026-12-29T03:00:00Z', true, NOW), '12/29まで');
  assert.equal(data.untilLabel('2026-12-30T12:00:00Z', false, NOW), 'Until Dec 30');
  assert.equal(data.untilLabel('2027-10-30T12:00:00Z', true, NOW), '2027/10/30まで');
  assert.equal(data.historyDate('2026-11-29T03:00:00Z', true, NOW), '11/29');
  assert.equal(data.historyDate('2025-11-29T03:00:00Z', true, NOW), '2025/11/29');
  assert.equal(data.money('2980', 'JPY'), '¥2,980'); assert.equal(data.money('29800', 'JPY'), '¥29,800');
  assert.equal(data.money('20.00', 'USD'), '$20'); assert.equal(data.money('200.00', 'USD'), '$200');
});

test('the card digits appear only when PayPal returned them; the change link is PayPal\'s own automatic-payments page', () => {
  assert.equal(data.methodLabel(null, true), 'PayPal');
  assert.equal(data.methodLabel({provider: 'paypal', brand: null, last4: null}, true), 'PayPal');
  assert.equal(data.methodLabel({provider: 'paypal', brand: 'VISA', last4: '4242'}, true), 'PayPal（VISA ••••4242）');
  assert.equal(data.methodLabel({provider: 'paypal', brand: 'MASTERCARD', last4: '0005'}, false), 'PayPal (Mastercard ••••0005)');
  assert.equal(data.paypalAutopayUrl('live'), 'https://www.paypal.com/myaccount/autopay/');
  assert.equal(data.paypalAutopayUrl('sandbox'), 'https://www.sandbox.paypal.com/myaccount/autopay/');
  // The browser parser drops anything malformed rather than repairing it.
  assert.equal(contract({paymentMethod: {provider: 'paypal', brand: 'VISA', last4: '42'}}).paymentMethod.last4, null);
  // A ROBOT PAYMENT card contract (owner pack 2026-12-03) is 「カード」 with no digits: nothing ROBOT PAYMENT did not give us is shown.
  assert.deepEqual(contract({paymentMethod: {provider: 'card', last4: '4242'}}).paymentMethod, {provider: 'card', brand: null, last4: null});
  assert.equal(data.methodLabel({provider: 'card', brand: null, last4: null}, true), 'カード');
  assert.equal(contract({paymentMethod: {provider: 'other', last4: '4242'}}).paymentMethod, null);
});

test('payment history: a missing list stays unknown (null), never "no payments"; malformed rows are dropped', () => {
  assert.equal(readContract({verification: 'verified', status: 'none'}).payments, null);
  assert.deepEqual(contract({payments: []}).payments, []);
  const rows = contract({payments: [{paidAt: '2026-11-29T03:00:00Z', amount: '2980', currency: 'JPY', period: 'month', status: 'paid'},
    {paidAt: 'yesterday', amount: '2980', currency: 'JPY', status: 'paid'}, {paidAt: '2026-10-29T03:00:00Z', amount: '-1', currency: 'JPY', status: 'paid'},
    {paidAt: '2026-10-29T03:00:00Z', amount: '20.00', currency: 'USD', period: 'x', status: 'refunded'}]}).payments;
  assert.equal(rows.length, 2); assert.equal(rows[1].period, null); assert.equal(rows[1].status, 'refunded');
  assert.equal(data.paymentPlan(rows[0], true), '月額 PRO'); assert.equal(data.paymentStatus(rows[0], true), '支払い済み'); assert.equal(data.paymentStatus(rows[1], false), 'Refunded');
});

const local = {id: 'local', paypal_id: 'I-ABCDEFGH', currency: 'JPY', minor: 2980};
function service(over = {}) {
  return {plans: {JPY: 'plan'}, store: {summary: async () => ({plan: 'pro', subscription: {id: 'local'}, proExpiresAt: '2026-12-29T00:00:00Z', reviewRequired: false}), get: async () => local,
    payments: async () => [{paidAt: '2026-11-29T00:00:00Z', currency: 'JPY', minor: 2980, adverse: null}, {paidAt: '2026-10-29T00:00:00Z', currency: 'JPY', minor: 2980, adverse: 'REFUNDED'}], ...over.store},
    paypal: {getDetails: async () => ({id: local.paypal_id, custom_id: 'local', plan_id: 'plan', status: 'ACTIVE', start_time: '2026-10-29T00:00:00Z', billing_info: {next_billing_time: '2026-12-29T00:00:00Z'},
      plan: {billing_cycles: [{tenure_type: 'REGULAR', pricing_scheme: {fixed_price: {currency_code: 'JPY', value: '2980'}}}]}, ...over.remote})}};
}
test('account contract: start date and card from PayPal, history from the recorded payments; a failed history read never fails the contract', async () => {
  const data = await accountContract(service(), 'user_test');
  assert.equal(data.startedAt, '2026-10-29T00:00:00.000Z');
  assert.deepEqual(data.paymentMethod, {provider: 'paypal', brand: null, last4: null}); // a PayPal-wallet payment: no card
  assert.deepEqual(data.payments, [{paidAt: '2026-11-29T00:00:00.000Z', amount: '2980', currency: 'JPY', period: 'month', status: 'paid'},
    {paidAt: '2026-10-29T00:00:00.000Z', amount: '2980', currency: 'JPY', period: 'month', status: 'refunded'}]);
  const card = await accountContract(service({remote: {subscriber: {email_address: 'x@example.test', payment_source: {card: {brand: 'VISA', last_digits: '4242', name: 'Secret'}}}}}), 'user_test');
  assert.deepEqual(card.paymentMethod, {provider: 'paypal', brand: 'VISA', last4: '4242'});
  assert.doesNotMatch(JSON.stringify(card), /example\.test|Secret/);
  const failed = await accountContract(service({store: {payments: async () => { throw Error('db'); }}}), 'user_test');
  assert.equal(failed.status, 'active'); assert.equal(failed.payments, null);
  const none = await accountContract(service({store: {summary: async () => ({plan: 'free', subscription: null, proExpiresAt: null}), payments: async () => []}}), 'user_test');
  assert.equal(none.status, 'none'); assert.deepEqual(none.payments, []); assert.equal(none.paymentMethod, null);
  const usd = await accountContract(service({store: {payments: async () => [{paidAt: '2026-11-29T00:00:00Z', currency: 'USD', minor: 20000, adverse: 'DISPUTED'}]}}), 'user_test');
  assert.deepEqual(usd.payments[0], {paidAt: '2026-11-29T00:00:00.000Z', amount: '200.00', currency: 'USD', period: 'year', status: 'disputed'});
});

test('Sandbox exposes the same read-only contract view to the owner only', async () => {
  const env = {VERCEL_ENV: 'preview', TECH_PHASE_BILLING_SANDBOX_ENABLED: 'true', TECH_PHASE_PAYPAL_ENV: 'sandbox', TECH_PHASE_BILLING_SANDBOX_TESTERS: ''};
  let calls = 0;
  const handler = user => sandboxHandler({env, ownerId: 'user_owner', identity: async () => user, services: async () => ({accountContract: async id => { calls++; return {id}; }})});
  assert.deepEqual(await (await handler('user_owner')(new Request('https://site.test/sandbox/account'), 'account')).json(), {id: 'user_owner'});
  assert.equal((await handler('user_other')(new Request('https://site.test/sandbox/account'), 'account')).status, 403);
  assert.equal((await handler('user_owner')(new Request('https://site.test/sandbox/account', {method: 'POST'}), 'account')).status, 405);
  assert.equal(calls, 1);
  // paypal-client (owner, Dec 8): the public PayPal client id for PRO's PayPal button, also a GET.
  assert.match(read('services/tech-phase-billing/transport.mjs'), /\['status','account','readiness','paypal-client'\]\.includes\(action\)\?'GET':'POST'/);
});

const screenStubs = lang => ({
  __key: lang,
  'next/link': {default: ({children, ...props}) => { delete props.prefetch; return createElement('a', props, children); }},
  '../../research-tool-shell': {default: ({children}) => children},
  '../../use-research-language': {useResearchLanguage: () => [lang, () => {}]},
  '../../identity-provider': {useIdentityRefresh: () => async () => {}},
  '../../pro-offer-card': {rememberOffer: () => {}},
  '../account-sheets': {UpgradeSheet: () => null},
  '@/lib/membership/billing-client': {billingRequest: () => assert.fail('render must not fetch'), billingReturn: () => ({id: null}), billingSummary: v => v, verifyBillingReturn: async () => null},
});
const render = (lang, props) => renderToStaticMarkup(createElement(load('app/research/account/billing/screen.tsx', screenStubs(lang)).default, props));

test('the page (見本1-2, owner pack Dec 2): お支払い方法, 履歴 and 「PROを解約する」; no plan select, consent tick or purchase button, in both languages', () => {
  const source = read('app/research/account/billing/screen.tsx');
  for (const gone of ['<select', '<fieldset', 'type="checkbox"', 'ConsentCheck', 'AgreeButton', '契約状況を再確認', '契約状況：', 'ご利用プラン：', 'PayPalで承認する前に', 'UpgradeSheet', 'マイアカウントへ戻る'])
    assert.ok(!source.includes(gone), gone);
  for (const [lang, words, gone] of [['ja', {active: ['BILLING', 'お支払いと履歴', 'お支払い方法', '変更 ›', '履歴', '月額 PRO', '¥2,980', 'PROを解約する'],
      stopped: ['お支払いと履歴', 'お支払い方法', '履歴', '月額 PRO'],
      none: ['または', 'RIZEL&#x27;S DESK', 'トレジャーハント', 'クジラの足あと', 'テーマランキング', 'リアルタイム監視', '銘柄比較', 'PROの内容を見る', 'まだ支払いはありません']},
      ['支払い済み', 'PRO MEMBERSHIP', 'PROの契約', '次回の請求', '開始日', 'もう一度PROに申し込む', '自動更新は止まっています', '期限を過ぎるとFREEに戻ります。']],
    ['en', {active: ['BILLING', 'Billing &amp; history', 'Payment method', 'Change ›', 'History', 'Monthly PRO', 'Cancel PRO'],
      stopped: ['Billing &amp; history', 'Payment method', 'History'],
      none: ['See what PRO includes', 'No payments yet', 'Theme Ranking']},
      ['>Paid<', ' Paid', 'PRO MEMBERSHIP', 'Your PRO plan', 'Next charge', 'Restart PRO', 'Back to my account']]]) {
    for (const kind of ['active', 'stopped', 'none']) {
      const html = render(lang, {mode: 'live', preview: {kind, period: 'month', currency: 'JPY'}});
      for (const word of words[kind]) assert.ok(html.includes(word), `${lang} ${kind}: ${word}`);
      for (const word of gone) assert.ok(!html.includes(word), `${lang} ${kind}: no ${word}`);
      assert.doesNotMatch(html, /<select|<fieldset|type="checkbox"|年額に切り替える|Switch to yearly/);
      assert.ok(html.includes(lang === 'ja' ? '表示の確認中です' : 'Preview mode. Amounts and dates are examples.'), 'the sample values are marked');
      assert.equal(html.includes('href="/research/account/cancel"'), kind === 'active', '「PROを解約する」 only while the plan renews');
    }
  }
  const year = render('ja', {mode: 'live', preview: {kind: 'active', period: 'year', currency: 'USD'}});
  assert.match(year, /\$200/); assert.match(year, /年額 PRO/); assert.match(year, /PayPal（VISA ••••4242）/); assert.match(year, /https:\/\/www\.paypal\.com\/myaccount\/autopay\//);
  assert.match(render('en', {mode: 'sandbox', preview: {kind: 'active', period: 'month', currency: 'JPY'}}), /https:\/\/www\.sandbox\.paypal\.com\/myaccount\/autopay\//);
  assert.match(render('en', {mode: 'live', preview: {kind: 'none', period: 'month', currency: 'USD'}}), /\$20<\/b>.*\$200/);
  // Without a preview the page waits for the contract (never a guessed state) and calls nothing while rendering.
  const waiting = render('ja', {mode: 'live'});
  assert.match(waiting, /aria-busy="true"/); assert.doesNotMatch(waiting, /PROを解約する|まだ支払いはありません/);
});

test('history rows: a refund or reversal still says so; a plain payment shows only date, plan and amount', () => {
  const contract = {accessPlan: 'pro', verification: 'verified', status: 'active', autoRenew: true, amount: '2980', currency: 'JPY', period: 'month', nextBillingAt: '2026-12-31T03:00:00Z', accessExpiresAt: '2026-12-31T03:00:00Z',
    unavailableFields: [], startedAt: '2026-10-31T03:00:00Z', paymentMethod: {provider: 'paypal', brand: null, last4: null},
    payments: [{paidAt: '2026-11-30T03:00:00Z', amount: '2980', currency: 'JPY', period: 'month', status: 'paid'}, {paidAt: '2026-10-31T03:00:00Z', amount: '2980', currency: 'JPY', period: 'month', status: 'refunded'}]};
  // The owner display check's path, with this contract as its sample: nothing is fetched.
  const data = load('app/research/account/billing/billing-data.ts');
  const screen = load('app/research/account/billing/screen.tsx', {...screenStubs('ja'), __key: 'ja-rows', './billing-data': {...data, sampleContract: () => contract}});
  const html = renderToStaticMarkup(createElement(screen.default, {mode: 'live', preview: {kind: 'active', period: 'month', currency: 'JPY'}}));
  assert.match(html, /11\/30<\/time><b>月額 PRO<\/b><span class="amount">¥2,980<\/span>/);
  assert.match(html, /10\/31<\/time><b>月額 PRO<\/b><span class="adverse">¥2,980 返金済み<\/span>/);
  assert.doesNotMatch(html, /支払い済み/);
});

test('the return from PayPal is still checked automatically, and an interrupted checkout resumes from the PRO card', () => {
  const source = read('app/research/account/billing/screen.tsx');
  assert.match(source, /billingReturn\(window\.location\.search\)/);
  assert.match(source, /verifyBillingReturn\(returned, current, signal\)/);
  assert.match(source, /\["creating", "approval_pending"\]\.includes\(sub\.state\)\) setResume\(\{ currency: sub\.currency/);
  assert.match(source, /if \(resume\) rememberOffer\(resume\.currency, resume\.period\)/);
  assert.match(read('app/research/pro-offer-card.tsx'), /export const rememberOffer = \(currency: OfferCurrency, period: OfferPeriod\) => remember\(\{ currency, period \}\)/);
  // The display check never reaches the billing service.
  assert.match(source, /if \(preview \|\| handingOff\) return; \/\/ the display check never calls the billing service/);
});

test('the display check of every state is owner only (both owner accounts), before any live-sales check', async () => {
  const page = read('app/research/account/billing/page.tsx');
  const compiled = ts.transpileModule(page, {compilerOptions: {module: ts.ModuleKind.CommonJS, jsx: ts.JsxEmit.ReactJSX}}).outputText;
  let user = null, props = null;
  const m = {exports: {}};
  new Function('require', 'module', 'exports', compiled)(name => {
    if (name === '@clerk/nextjs/server') return {auth: async () => ({userId: user})};
    if (name === 'next/navigation') return {notFound: () => { throw Error('404'); }, redirect: path => { throw Error('REDIRECT:' + path); }};
    if (name === '@/lib/site-indexing') return {privatePageRobots: () => ({})};
    if (name === '@/lib/membership/entitlements') return {OWNER_ACCOUNT_ID: 'preview-owner', isOwnerAccount: id => id === 'preview-owner' || id === 'production-owner'};
    if (name === '@/services/tech-phase-billing/access.mjs') return {sandboxMemberAllowed: () => false};
    if (name === '@/services/tech-phase-billing/live-http.mjs') return {liveEnabled: () => false};
    if (name === './screen') return {default: function Screen(p) { props = p; return null; }};
    if (name === './guest-card-return') return {default: function GuestCardReturn() { return null; }};
    if (name === 'next/headers') return {cookies: async () => ({has: () => false})};
    if (name === '@/lib/membership/pro-guest') return {PRO_GUEST_COOKIE: '__Host-tech-phase-pro-guest'};
    return require(name);
  }, m, m.exports);
  for (const [query, expected] of [[{preview: 'purchase'}, {kind: 'none', period: 'month', currency: 'JPY'}], [{preview: 'active', period: 'year', currency: 'USD'}, {kind: 'active', period: 'year', currency: 'USD'}], [{preview: 'stopped'}, {kind: 'stopped', period: 'month', currency: 'JPY'}]]) {
    const call = () => m.exports.default({searchParams: Promise.resolve(query)});
    user = null; await assert.rejects(call(), /REDIRECT:\/research\/account/);
    user = 'someone-else'; await assert.rejects(call(), /404/);
    for (const owner of ['preview-owner', 'production-owner']) { user = owner; const el = await call(); assert.deepEqual(el.props.preview, expected); }
  }
  // Without a preview, a non-owner on a non-live, non-preview deployment gets 404 as before.
  user = 'someone-else'; await assert.rejects(m.exports.default({searchParams: Promise.resolve({})}), /404/);
  assert.equal(props, null);
});

test('purchase controls elsewhere: the consent line is only as wide as its words, its links stay inline, the buy button has no link inside', () => {
  const consent = read('app/legal/consent-check.tsx');
  assert.match(consent, /width: "fit-content", maxWidth: "100%"/);
  assert.match(consent, /const linkStyle: CSSProperties = \{ display: "inline", margin: 0, padding: 0,/);
  assert.doesNotMatch(read('app/legal/agree-button.tsx'), /role="link"|textDecoration|window\.open/);
  // A list's caption is not a label wrapped around it, so a tap beside the list does not open it.
  for (const file of ['app/resolute/checkout/screen.tsx', 'app/research/capital-map/screen.tsx', 'app/research/weekly/issues.tsx', 'app/research/account/billing/screen.tsx'])
    assert.doesNotMatch(read(file), /<label[^>\n]*>[^<\n]{0,80}(<span[^>\n]*>[^<\n]*<\/span>)?<select/, file);
});
