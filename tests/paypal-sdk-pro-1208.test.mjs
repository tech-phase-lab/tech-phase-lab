// PRO by PayPal without the guest card path (owner, Dec 8 production purchase test). PayPal's hosted approval page offered
// 「カードで支払う」, which PayPal does not support for subscriptions and which ended at 「現在問題が起きているようです」.
// PRO now opens the server-created subscription with PayPal's JS SDK button: intent=subscription, vault=true,
// disable-funding=card,credit,paylater and the PayPal funding source only. RESOLUTE (Orders v2, guest card) is unchanged.
import test from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import {contentSecurityPolicy} from '../lib/security-headers.ts';
import {paypalSdkUrl, paypalReturnPath, proSubscriptionButtons, loadPaypalSdk, PRO_DISABLED_FUNDING} from '../lib/membership/paypal-sdk.ts';
import {billingRequest, paypalButtonCheckout} from '../lib/membership/billing-client.ts';
import {checkoutService} from '../services/tech-phase-billing/checkout.mjs';
import {createPaypal} from '../services/tech-phase-billing/paypal.mjs';

const read = path => readFileSync(new URL(path, import.meta.url), 'utf8');
const directive = (policy, name) => policy.split(';').map(part => part.trim()).find(part => part.split(' ')[0] === name)?.split(' ').slice(1) ?? null;
const ID = '0f8fad5b-d9cb-469f-a165-70867728950e';
const PAYPAL_ID = 'I-BW452GLLEP1G';
const CLIENT = 'AbCdEfGhIjKlMnOpQrStUvWxYz0123456789-_';
const APPROVAL = 'https://www.paypal.com/webapps/billing/subscriptions?ba_token=BA-8A802366G0648845Y';

test('CSP: production allows the PayPal SDK script, its button frame and logger on www.paypal.com only; preview adds the sandbox', () => {
  const prod = contentSecurityPolicy();
  for (const host of ['https://www.paypal.com', 'https://www.paypalobjects.com']) assert.ok(directive(prod, 'script-src').includes(host), host);
  assert.ok(directive(prod, 'frame-src').includes('https://www.paypal.com'));
  assert.ok(directive(prod, 'connect-src').includes('https://www.paypal.com'));
  assert.equal(prod.includes('sandbox.paypal.com'), false, 'no sandbox host on production');
  assert.equal(prod.includes('*.paypal'), false, 'exact hosts, no wildcard');
  // Nothing else is loosened: forms still go only to ourselves and ROBOT PAYMENT; nothing may frame us.
  assert.deepEqual(directive(prod, 'form-action'), ["'self'", 'https://credit.j-payment.co.jp']);
  assert.deepEqual(directive(prod, 'frame-ancestors'), ["'none'"]);
  const preview = contentSecurityPolicy({preview: true});
  assert.ok(directive(preview, 'frame-src').includes('https://www.sandbox.paypal.com'));
  assert.ok(directive(preview, 'connect-src').includes('https://www.sandbox.paypal.com'));
  assert.equal(directive(preview, 'script-src').includes('https://www.sandbox.paypal.com'), false, 'the SDK script always comes from www.paypal.com');
});

test('SDK URL: subscriptions with vault, the button component, and card / PayPal Credit / Pay Later turned off', () => {
  const url = new URL(paypalSdkUrl(CLIENT));
  assert.equal(url.origin + url.pathname, 'https://www.paypal.com/sdk/js');
  assert.deepEqual(Object.fromEntries(url.searchParams), {'client-id': CLIENT, vault: 'true', intent: 'subscription', components: 'buttons',
    'disable-funding': 'card,credit,paylater'});
  assert.deepEqual([...PRO_DISABLED_FUNDING], ['card', 'credit', 'paylater']);
  for (const bad of ['', 'sb', 'id&disable-funding=', 'x'.repeat(129), 'abc def ghi jkl mno']) assert.throws(() => paypalSdkUrl(bad), /billing-unavailable/);
});

test('the button is PayPal only, creates the subscription on the billing service only when pressed, and approval goes to the existing return page', async () => {
  let options, starts = 0;
  const paypal = {FUNDING: {PAYPAL: 'paypal', CARD: 'card'}, Buttons: o => { options = o; return {isEligible: () => true, render: async () => {}}; }};
  const seen = [];
  proSubscriptionButtons(paypal, async () => { starts++; return {id: ID, paypalId: PAYPAL_ID}; },
    {onApproved: path => seen.push(path), onCancel: () => seen.push('cancel'), onError: () => seen.push('error')});
  assert.equal(options.fundingSource, 'paypal');
  assert.equal(starts, 0, 'nothing is created until the button is pressed');
  assert.equal(await options.createSubscription(), PAYPAL_ID, 'the server-created id; no subscription is created in the browser');
  assert.equal(starts, 1);
  assert.equal('createOrder' in options, false);
  await options.onApprove({subscriptionID: PAYPAL_ID});
  options.onCancel(); options.onError(Error('x'));
  assert.deepEqual(seen, [`/research/account/billing?billing=${ID}`, 'cancel', 'error']);
  assert.equal(paypalReturnPath(ID, true), `/research/account/billing?billing=${ID}&cancel=1`);
  proSubscriptionButtons(paypal, async () => { throw Error('existing-subscription'); }, {onApproved: () => {}, onCancel: () => {}, onError: () => {}});
  await assert.rejects(options.createSubscription(), /existing-subscription/);
});

test('the SDK is loaded once per client id with its own namespace, and a failed load can be retried', async () => {
  const scripts = [];
  const view = {};
  const doc = {defaultView: view, createElement: () => ({dataset: {}, remove() { this.removed = true; }}), head: {appendChild: s => scripts.push(s)}};
  const first = loadPaypalSdk(CLIENT, doc);
  assert.equal(loadPaypalSdk(CLIENT, doc), first);
  assert.equal(scripts.length, 1);
  assert.equal(scripts[0].src, paypalSdkUrl(CLIENT)); assert.equal(scripts[0].dataset.namespace, 'techPhasePaypal'); assert.equal(scripts[0].async, true);
  scripts[0].onerror();
  await assert.rejects(first, /paypal-sdk/);
  const second = loadPaypalSdk(CLIENT, doc);
  assert.equal(scripts.length, 2, 'loaded again after a failure');
  view.techPhasePaypal = {FUNDING: {PAYPAL: 'paypal'}, Buttons: () => ({})};
  scripts[1].onload();
  assert.equal(await second, view.techPhasePaypal);
});

test('browser: the create answer must carry a valid subscription id and client id together, or neither (older billing service)', async () => {
  assert.deepEqual(paypalButtonCheckout({id: ID, paypalId: PAYPAL_ID, clientId: CLIENT, approvalUrl: APPROVAL}), {id: ID, paypalId: PAYPAL_ID, clientId: CLIENT});
  for (const bad of [null, {id: ID}, {id: ID, paypalId: PAYPAL_ID}, {id: ID, paypalId: 'BA-123456789', clientId: CLIENT}, {id: 'x', paypalId: PAYPAL_ID, clientId: CLIENT},
    {id: ID, paypalId: PAYPAL_ID, clientId: 'has space in it ok?'}]) assert.equal(paypalButtonCheckout(bad), null);
  const original = globalThis.fetch;
  try {
    for (const [body, ok] of [[{id: ID, approvalUrl: APPROVAL, paypalId: PAYPAL_ID, clientId: CLIENT}, true], [{id: ID, approvalUrl: APPROVAL}, true],
      [{id: ID, approvalUrl: APPROVAL, paypalId: PAYPAL_ID}, false], [{id: ID, approvalUrl: APPROVAL, paypalId: 'I-x', clientId: CLIENT}, false]]) {
      globalThis.fetch = async () => Response.json(body);
      if (ok) assert.deepEqual(await billingRequest('create', {currency: 'JPY'}, undefined, 'live'), body);
      else await assert.rejects(billingRequest('create', {currency: 'JPY'}, undefined, 'live'), /billing-unavailable/);
    }
  } finally { globalThis.fetch = original; }
});

function memoryStore(row) {
  return {
    reserve: async () => ({...row}),
    attach: async (_user, id, paypalId) => ({...row, id, paypal_id: paypalId}),
    entitlement: async () => ({plan: 'free'}),
  };
}

test('billing service: a new checkout keeps every server check and adds only the PayPal subscription id and the public client id', async () => {
  const created = [];
  const paypal = {environment: 'live', clientId: CLIENT,
    create: async input => { created.push(input); return {id: PAYPAL_ID, approvalUrl: APPROVAL}; }};
  const row = {id: ID, paypal_id: null, created_at: new Date().toISOString(), currency: 'JPY', minor: 2980};
  const result = await checkoutService({store: memoryStore(row), paypal, termsVersion: 'pro-live-v1'}).start('user_A', 'JPY', 'pro-live-v1', 'month', '2026-12-08T00:00:00.000Z');
  assert.deepEqual(result, {id: ID, approvalUrl: APPROVAL, paypalId: PAYPAL_ID, clientId: CLIENT});
  assert.deepEqual(created, [{id: ID, currency: 'JPY', period: 'month'}]);
  // Consent and terms are still required before anything is created.
  await assert.rejects(checkoutService({store: memoryStore(row), paypal, termsVersion: 'pro-live-v1'}).start('user_A', 'JPY', 'pro-live-v1', 'month'), /CONSENT_REQUIRED/);
  // An older PayPal client without a client id: the answer is exactly as before.
  const plain = await checkoutService({store: memoryStore(row), paypal: {...paypal, clientId: undefined}, termsVersion: 'pro-live-v1'})
    .start('user_A', 'JPY', 'pro-live-v1', 'month', '2026-12-08T00:00:00.000Z');
  assert.deepEqual(plain, {id: ID, approvalUrl: APPROVAL});
});

test('billing service: a resumed APPROVAL_PENDING checkout gets the button too; anything else does not', async () => {
  const row = {id: ID, paypal_id: PAYPAL_ID, created_at: new Date().toISOString(), currency: 'USD', minor: 2000};
  for (const [status, expected] of [['APPROVAL_PENDING', {id: ID, status: 'APPROVAL_PENDING', approvalUrl: APPROVAL, paypalId: PAYPAL_ID, clientId: CLIENT}],
    ['ACTIVE', {id: ID, status: 'ACTIVE', approvalUrl: null}]]) {
    const paypal = {environment: 'live', clientId: CLIENT,
      get: async () => ({id: PAYPAL_ID, custom_id: ID, status, links: [{rel: 'approve', href: APPROVAL}]})};
    assert.deepEqual(await checkoutService({store: memoryStore(row), paypal, termsVersion: 'pro-live-v1'}).start('user_A', 'USD', 'pro-live-v1', 'month', '2026-12-08T00:00:00.000Z'), expected);
  }
});

test('the PayPal client exposes its public client id, never the secret', () => {
  const paypal = createPaypal({environment: 'live', base: 'https://api-m.paypal.com', returnUrl: 'https://techphase.app/research/account/billing',
    clientId: CLIENT, secret: 'fixture-secret', webhookId: 'WH-1', plans: {JPY: 'P-' + 'J'.repeat(24), USD: 'P-' + 'U'.repeat(24)}}, async () => { throw Error('no network'); });
  assert.equal(paypal.clientId, CLIENT);
  assert.equal(JSON.stringify(paypal).includes('fixture-secret'), false);
});

test('billing service: the PayPal client id is a signed-in GET on live and sandbox, and never the secret', async () => {
  const {liveHandler} = await import('../services/tech-phase-billing/live-http.mjs');
  const env = {VERCEL_ENV: 'production', TECH_PHASE_PAYPAL_ENV: 'live', TECH_PHASE_BILLING_LIVE_ENABLED: 'true', TECH_PHASE_BILLING_LIVE_ORIGIN: 'https://techphase.app',
    TECH_PHASE_PAYPAL_LIVE_CLIENT_ID: CLIENT, TECH_PHASE_PAYPAL_LIVE_CLIENT_SECRET: 'fixture-secret', TECH_PHASE_PAYPAL_LIVE_WEBHOOK_ID: 'WH-1',
    TECH_PHASE_PAYPAL_LIVE_PLAN_JPY: 'P-' + 'J'.repeat(24), TECH_PHASE_PAYPAL_LIVE_PLAN_USD: 'P-' + 'U'.repeat(24)};
  let user = 'user_A';
  const handler = liveHandler({env, identity: async () => user, services: () => assert.fail('no services for the client id')});
  const res = await handler(new Request('https://techphase.app/live/paypal-client'), 'paypal-client');
  assert.equal(res.status, 200);
  const text = await res.text();
  assert.deepEqual(JSON.parse(text), {clientId: CLIENT}); assert.equal(text.includes('fixture-secret'), false);
  assert.equal((await handler(new Request('https://techphase.app/live/paypal-client', {method: 'POST', headers: {origin: 'https://techphase.app'}}), 'paypal-client')).status, 405);
  user = null;
  assert.equal((await handler(new Request('https://techphase.app/live/paypal-client'), 'paypal-client')).status, 401);
  for (const file of ['live-transport.mjs', 'transport.mjs', 'http.mjs', 'live-http.mjs']) assert.match(read(`../services/tech-phase-billing/${file}`), /paypal-client/, file);
  const original = globalThis.fetch;
  try {
    globalThis.fetch = async url => { assert.equal(url, '/api/research/billing/live/paypal-client'); return Response.json({clientId: CLIENT}); };
    assert.deepEqual(await billingRequest('paypal-client', undefined, undefined, 'live'), {clientId: CLIENT});
    globalThis.fetch = async () => Response.json({clientId: 'bad id'});
    await assert.rejects(billingRequest('paypal-client', undefined, undefined, 'live'), /billing-unavailable/);
  } finally { globalThis.fetch = original; }
});

test('お支払い方法 (one sheet): card off → PayPal button only with one sentence; card on → the card row and the PayPal button; no client id → as before', async () => {
  const {build} = await import('esbuild');
  const {mkdtemp, rm} = await import('node:fs/promises');
  const {join} = await import('node:path');
  const {createRequire} = await import('node:module');
  const {JSDOM} = await import('jsdom');
  const dir = await mkdtemp(join(process.cwd(), '.paypal-sheet-')), require = createRequire(import.meta.url);
  const React = require('react'), {createRoot} = require('react-dom/client');
  const keys = ['window', 'document', 'IS_REACT_ACT_ENVIRONMENT', 'fetch', 'sessionStorage'], before = new Map(keys.map(k => [k, Object.getOwnPropertyDescriptor(globalThis, k)]));
  try {
    const outfile = join(dir, 'card.cjs');
    const stubs = {name: 'stubs', setup(b) {
      b.onResolve({filter: /^next\/(font\/local|font\/google|link)$/}, a => ({path: a.path, namespace: 'stub'}));
      b.onLoad({filter: /.*/, namespace: 'stub'}, a => ({loader: 'js', resolveDir: process.cwd(), contents: a.path === 'next/link'
        ? 'const {createElement}=require("react");module.exports=function L({children,prefetch,...p}){return createElement("a",p,children);};module.exports.default=module.exports;'
        : 'const f=()=>({className:"",variable:"v",style:{}});module.exports=new Proxy(f,{get:(t,k)=>k==="__esModule"?false:f});'}));
    }};
    await build({entryPoints: ['app/research/pro-offer-card.tsx'], outfile, bundle: true, platform: 'node', format: 'cjs', jsx: 'automatic', external: ['react', 'react/jsx-runtime', '/fonts/*'], loader: {'.css': 'empty'}, alias: {'@': '.'}, plugins: [stubs]});
    const Card = require(outfile).default;
    let rendered = [];
    const mount = async props => {
      const dom = new JSDOM('<div id="root"></div>', {url: 'https://techphase.app/research/account'});
      for (const [k, v] of [['window', dom.window], ['document', dom.window.document], ['sessionStorage', dom.window.sessionStorage]]) Object.defineProperty(globalThis, k, {configurable: true, writable: true, value: v});
      globalThis.IS_REACT_ACT_ENVIRONMENT = true;
      globalThis.fetch = async () => Response.json({card: false});
      // The SDK script never loads in jsdom: answer it as PayPal would (its namespace with Buttons).
      dom.window.techPhasePaypal = {FUNDING: {PAYPAL: 'paypal'}, Buttons: o => ({isEligible: () => true, render: async el => { rendered.push({o, el}); el.setAttribute('data-rendered', o.fundingSource); }, close: async () => {}})};
      const root = createRoot(document.getElementById('root'));
      await React.act(async () => root.render(React.createElement(Card, props, React.createElement('i', null, 'features'))));
      await React.act(async () => { await new Promise(r => setTimeout(r, 0)); });
      return {dom, root};
    };
    const open = async () => {
      await React.act(async () => { document.querySelector('[data-consent] input').click(); });
      await React.act(async () => { document.querySelector('[data-subscribe]').click(); });
      const script = [...document.head.querySelectorAll('script')].at(-1);
      if (script?.onload) await React.act(async () => { script.onload(); await new Promise(r => setTimeout(r, 0)); });
      return document.querySelector('[data-pay-sheet]');
    };
    const starts = [], paypalCalls = [];
    const base = {onSubscribe: (...a) => paypalCalls.push(a), paypalClientId: CLIENT, onPaypalStart: async (...a) => { starts.push(a); return {id: ID, paypalId: PAYPAL_ID}; }};
    // Owner, Dec 11: the first view is RESOLUTE's gold rows (PayPal is a row like the others); tapping PayPal shows a second step with a
    // back control, one short line and PayPal's own button (black). The subscription is still created only when that button is pressed.
    const step = async sheet => { await React.act(async () => { sheet.querySelector('[data-pay="paypal"]').click(); await new Promise(r => setTimeout(r, 0)); }); return document.querySelector('[data-pay-sheet]'); };
    for (const [ja, sentence, sub] of [[true, '下のボタンでPayPalを開きます。', 'PayPalのアカウントで支払う'], [false, 'Continue with PayPal below.', 'Pay with your PayPal account']]) {
      rendered = [];
      starts.length = 0;
      const m = await mount({ja, ...base});
      let sheet = await open();
      assert.ok(sheet, 'the sheet opens');
      assert.equal(sheet.querySelector('[data-pay="card"]'), null, 'no card row while card payment is off');
      assert.equal(sheet.querySelectorAll('[data-pay="paypal"]').length, 1);
      assert.equal(sheet.querySelector('[data-pay="paypal"]').tagName, 'BUTTON', 'first view: the gold PayPal row');
      assert.match(sheet.querySelector('[data-pay="paypal"]').textContent, new RegExp(`PayPal${sub}›`));
      assert.equal(sheet.querySelector('[data-paypal-button]'), null, "PayPal's button only on the second step");
      assert.doesNotMatch(sheet.textContent, /自動更新|PayPalアカウントでのお支払いのみ|銀行口座からも払えます|ログインしてお支払いください|renews/);
      sheet = await step(sheet);
      assert.ok(sheet.querySelector('[data-pay-step="paypal"]'));
      assert.match(sheet.querySelector('[data-pay-step] button').textContent, ja ? /戻る/ : /Back/);
      assert.equal(sheet.querySelector('[data-pay="paypal"] p').textContent, sentence);
      assert.equal(sheet.querySelector('[data-paypal-button]').getAttribute('data-rendered'), 'paypal');
      assert.deepEqual(rendered[0].o.style, {layout: 'vertical', color: 'black', shape: 'rect', label: 'paypal', height: 55});
      assert.equal(paypalCalls.length, 0, 'no redirect checkout');
      assert.equal(starts.length, 0, "nothing is created before PayPal's button is pressed");
      assert.equal(await rendered[0].o.createSubscription(), PAYPAL_ID);
      assert.deepEqual(starts.at(-1).slice(0, 2), [ja ? 'JPY' : 'USD', 'month']);
      assert.ok(Number.isFinite(Date.parse(starts.at(-1)[2])), 'the tick time goes with the checkout');
      // Back: the rows again.
      await React.act(async () => { sheet.querySelector('[data-pay-step] button').click(); });
      assert.equal(document.querySelector('[data-pay="paypal"]').tagName, 'BUTTON');
      await React.act(async () => m.root.unmount()); m.dom.window.close();
    }
    // Card on (ROBOT PAYMENT switch): card and PayPal rows, exactly as RESOLUTE's sheet; monthly never shows 銀行振込.
    rendered = [];
    const cardCalls = [];
    let m = await mount({ja: true, ...base, onCardSubscribe: (...a) => cardCalls.push(a), onBankSubscribe: () => {}});
    let sheet = await open();
    assert.equal(sheet.textContent, 'お支払い方法カードVISA・Mastercard・JCB・AMEX・Diners›PayPalPayPalのアカウントで支払う›');
    assert.equal(sheet.querySelector('[data-pay="card"]').tagName, 'BUTTON');
    await React.act(async () => { sheet.querySelector('[data-pay="card"]').click(); });
    assert.deepEqual(cardCalls.at(-1).slice(0, 1), ['month']);
    await React.act(async () => m.root.unmount()); m.dom.window.close();
    // A refused checkout closes the sheet (the card shows its own message).
    rendered = [];
    m = await mount({ja: true, ...base, onPaypalStart: async () => { throw Error('existing-subscription'); }});
    sheet = await step(await open());
    await React.act(async () => { await assert.rejects(rendered[0].o.createSubscription(), /existing-subscription/); });
    assert.equal(document.querySelector('[data-pay-sheet]'), null);
    await React.act(async () => m.root.unmount()); m.dom.window.close();
    // No client id (older billing service): exactly as before — card off goes straight on, card on shows the PayPal row.
    paypalCalls.length = 0;
    m = await mount({ja: true, onSubscribe: (...a) => paypalCalls.push(a)});
    assert.equal(await open(), null); assert.equal(paypalCalls.length, 1);
    await React.act(async () => m.root.unmount()); m.dom.window.close();
    m = await mount({ja: true, onSubscribe: () => {}, onCardSubscribe: () => {}});
    sheet = await open();
    assert.match(sheet.textContent, /カード.*PayPal.*PayPalのアカウントで支払う/);
    await React.act(async () => m.root.unmount()); m.dom.window.close();
  } finally {
    for (const [key, descriptor] of before) if (descriptor) Object.defineProperty(globalThis, key, descriptor); else delete globalThis[key];
    await rm(dir, {recursive: true, force: true});
  }
});

test('screens: the purchase screen passes the client id and the button checkout; PayPal from the PRO card opens the sheet; RESOLUTE keeps its guest card checkout', () => {
  const view = read('../app/research/account/account-view.tsx');
  assert.match(view, /paypalClientId=\{paypalClientId\} onPaypalStart=\{paypalStart\} openSheetAt=\{openSheetAt\}/);
  assert.match(view, /else if \(paypalClientId\) setOpenSheetAt\(at\)/);
  assert.match(view, /if \(result\.clientId !== paypalClientId\) throw Error\("billing-unavailable"\)/);
  assert.doesNotMatch(read('../app/research/account/account-sheets.tsx'), /PaypalSheet/, 'no separate PayPal screen');
  // RESOLUTE is a one-time Orders v2 payment: guest card stays (owner, Dec 8).
  assert.match(read('../services/resolute-api/payments/paypal.mjs'), /GUEST_CHECKOUT/);
});
