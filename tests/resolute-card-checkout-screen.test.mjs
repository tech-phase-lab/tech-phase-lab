// RESOLUTE checkout with in-page card fields (RESOLUTE_CARD_FIELDS_ENABLED): the same screen and consent tick, card
// number / expiry / security code only, PayPal's 3-D Secure window, clear JA/EN errors, and today's PayPal redirect as the
// fallback. A stand-in PayPal SDK and mocked API answers only; no network.
import test from 'node:test';
import assert from 'node:assert/strict';
import { build } from 'esbuild';
import { mkdtemp, rm } from 'node:fs/promises';
import { createRequire } from 'node:module';
import { join } from 'node:path';
import { JSDOM } from 'jsdom';
import { checkoutMethods } from '../app/resolute/checkout/methods.ts';
import { paypalSdkUrl, isPaypalClientId, loadPaypalSdk, paypalCspSources } from '../lib/payments/paypal-sdk.ts';

const CLIENT = 'AbCdEfGhIjKlMnOpQrStUvWxYz0123456789_-AB';
const ID = '12345678-1234-4234-8234-123456789abc';

test('checkout methods are off unless the flag and a well-formed public client id are set', () => {
  assert.equal(checkoutMethods({}), null);
  assert.equal(checkoutMethods({ RESOLUTE_PAYPAL_LIVE_CLIENT_ID: CLIENT }), null);
  assert.equal(checkoutMethods({ RESOLUTE_CARD_FIELDS_ENABLED: 'true' }), null);
  assert.equal(checkoutMethods({ RESOLUTE_CARD_FIELDS_ENABLED: 'true', RESOLUTE_PAYPAL_LIVE_CLIENT_ID: 'bad id"><script>' }), null);
  assert.deepEqual(checkoutMethods({ RESOLUTE_CARD_FIELDS_ENABLED: 'true', RESOLUTE_PAYPAL_LIVE_CLIENT_ID: CLIENT, RESOLUTE_GOOGLE_PAY_ENABLED: 'true' }),
    { clientId: CLIENT, card: true, paypal: true, googlePay: true, applePay: false });
});

test('the shared SDK loader builds only PayPal SDK URLs from checked options and loads each configuration once', async () => {
  assert.equal(paypalSdkUrl({ clientId: CLIENT, currency: 'JPY', components: ['buttons', 'card-fields'], locale: 'ja_JP', disableFunding: ['card'] }),
    `https://www.paypal.com/sdk/js?client-id=${CLIENT}&components=buttons%2Ccard-fields&currency=JPY&intent=capture&locale=ja_JP&disable-funding=card`);
  for (const bad of [{ clientId: 'x' }, { currency: 'EUR' }, { components: [] }, { components: ['hosted-fields'] }, { components: ['buttons', 'buttons'] },
    { locale: 'fr_FR' }, { namespace: 'a-b' }, { disableFunding: ['bank'] }])
    assert.throws(() => paypalSdkUrl({ clientId: CLIENT, currency: 'USD', components: ['buttons'], ...bad }), JSON.stringify(bad));
  assert.equal(isPaypalClientId(CLIENT), true); assert.equal(isPaypalClientId(undefined), false);
  const dom = new JSDOM('<head></head>', { url: 'https://site.test/' });
  try {
    const options = { clientId: CLIENT, currency: 'USD', components: ['buttons'], namespace: 'paypal_test_one' };
    const first = loadPaypalSdk(options, { doc: dom.window.document }), second = loadPaypalSdk(options, { doc: dom.window.document });
    assert.equal(first, second);
    const scripts = dom.window.document.querySelectorAll('script');
    assert.equal(scripts.length, 1); assert.equal(scripts[0].getAttribute('data-namespace'), 'paypal_test_one');
    assert.ok(scripts[0].src.startsWith('https://www.paypal.com/sdk/js?'));
    dom.window.paypal_test_one = { ok: true }; scripts[0].onload();
    assert.deepEqual(await first, { ok: true });
    const failing = loadPaypalSdk({ ...options, namespace: 'paypal_test_two' }, { doc: dom.window.document });
    dom.window.document.querySelectorAll('script')[1].onerror();
    await assert.rejects(failing, /PAYPAL_SDK_UNAVAILABLE/);
    assert.equal(dom.window.document.querySelectorAll('script').length, 1, 'a failed script is removed so a retry can load it');
  } finally { dom.window.close(); }
  assert.ok(!paypalCspSources().script.includes('https://www.sandbox.paypal.com'));
  assert.ok(paypalCspSources({ sandbox: true }).frame.includes('https://www.sandbox.paypal.com'));
});

async function screen(t) {
  const dir = await mkdtemp(join(process.cwd(), '.card-screen-')), require = createRequire(import.meta.url);
  const React = require('react'), { createRoot } = require('react-dom/client');
  const dom = new JSDOM('<div id="root"></div>', { url: 'https://site.test/resolute/checkout?lang=ja' });
  const keys = ['window', 'document', 'IS_REACT_ACT_ENVIRONMENT', 'fetch'], before = new Map(keys.map(k => [k, Object.getOwnPropertyDescriptor(globalThis, k)]));
  Object.defineProperty(globalThis, 'window', { configurable: true, writable: true, value: dom.window });
  Object.defineProperty(globalThis, 'document', { configurable: true, writable: true, value: dom.window.document });
  globalThis.IS_REACT_ACT_ENVIRONMENT = true;
  const outfile = join(dir, 'screen.cjs');
  await build({ entryPoints: ['app/resolute/checkout/live-screen.tsx'], outfile, bundle: true, platform: 'node', format: 'cjs', jsx: 'automatic',
    external: ['react', 'react/jsx-runtime'], loader: { '.css': 'empty' } });
  const Screen = require(outfile).default;
  const root = createRoot(document.getElementById('root'));
  t.after(async () => {
    await React.act(async () => root.unmount()); dom.window.close();
    for (const [key, descriptor] of before) if (descriptor) Object.defineProperty(globalThis, key, descriptor); else delete globalThis[key];
    await rm(dir, { recursive: true, force: true });
  });
  // The stand-in PayPal SDK: card fields that call createOrder / onApprove like PayPal's, and an in-page PayPal button.
  const sdk = { loads: 0, submits: 0, valid: true, eligible: true, rendered: [], FUNDING: { PAYPAL: 'paypal' },
    CardFields(options) {
      sdk.card = options;
      const field = name => () => ({ render: async el => { sdk.rendered.push(name); el.setAttribute('data-rendered', name); } });
      return { isEligible: () => sdk.eligible, NumberField: field('number'), ExpiryField: field('expiry'), CVVField: field('cvv'),
        getState: async () => ({ isFormValid: sdk.valid }),
        submit: async () => { sdk.submits++; const id = await options.createOrder(); sdk.lastPaypalOrder = id; await options.onApprove({ orderID: id, liabilityShift: 'POSSIBLE' }); } };
    },
    Buttons: options => { sdk.button = options; return { isEligible: () => true, render: async el => { el.setAttribute('data-rendered', 'paypal'); } }; },
  };
  const api = { calls: [], bodies: [], capture: () => Response.json({ state: 'paid', sandbox: false }), paid: false };
  const order = (state, extra = {}) => ({ orderId: ID, sandbox: false, state, expiresAt: '2026-12-16T04:00:00Z', approvalUrl: null, method: 'card',
    paypalOrderId: 'CARDORDER0001', quote: { kind: 'initial', language: 'ja', currency: 'JPY', value: '7980', priceClass: 'launch', method: 'card' }, ...extra });
  globalThis.fetch = async (url, options) => {
    const path = String(url).replace('/api/resolute/live-payments/', '');
    api.calls.push(path); if (options?.body) api.bodies.push(JSON.parse(options.body));
    if (path.endsWith('session')) return Response.json({ ready: true, sandbox: false });
    if (path.endsWith('orders') && options.method === 'POST') { const m = JSON.parse(options.body).method; return Response.json(order('created', { method: m, quote: { ...order('created').quote, method: m } })); }
    if (path.endsWith('capture')) { const r = api.capture(); if (r.ok) api.paid = true; return r; }
    return Response.json(order(api.paid ? 'paid' : 'created'));
  };
  const props = { orderId: null, language: 'ja', cancelled: false, salesEnabled: true, navigate: () => { throw Error('in-page payment never leaves the page'); },
    methods: { clientId: CLIENT, card: true, paypal: true, googlePay: false, applePay: false },
    loadSdk: async options => { sdk.loads++; sdk.options = options; if (sdk.fail) throw Error('PAYPAL_SDK_UNAVAILABLE'); return sdk; } };
  const render = async (extra = {}) => { await React.act(async () => root.render(React.createElement(Screen, { ...props, ...extra }))); await React.act(async () => { await new Promise(r => setTimeout(r, 0)); }); };
  const button = text => [...document.querySelectorAll('button')].find(b => b.textContent === text);
  const click = async text => { const b = button(text); assert.ok(b, text); await React.act(async () => { b.dispatchEvent(new dom.window.MouseEvent('click', { bubbles: true })); await new Promise(r => setTimeout(r, 0)); }); };
  const tick = async () => React.act(async () => { document.querySelector('[data-consent] input').click(); });
  const text = () => document.body.textContent;
  return { React, root, sdk, api, render, button, click, tick, text, props };
}

test('flag off: no SDK is loaded and today\'s "PayPalで支払う" redirect is the only purchase button', async t => {
  const s = await screen(t);
  await s.render({ methods: null });
  assert.equal(s.sdk.loads, 0);
  assert.ok(s.button('PayPalで支払う'));
  assert.equal(document.querySelector('[data-card-fields]'), null);
  assert.ok(s.text().includes('PayPal（クレジットカード・銀行口座払い）'));
});

test('card: three fields, the consent tick first, then the order, 3-D Secure (PayPal\'s window), capture and the thank-you', async t => {
  const s = await screen(t);
  await s.render();
  assert.equal(s.sdk.loads, 1);
  assert.deepEqual({ currency: s.sdk.options.currency, locale: s.sdk.options.locale, components: s.sdk.options.components },
    { currency: 'JPY', locale: 'ja_JP', components: ['buttons', 'card-fields'] });
  assert.deepEqual(s.sdk.rendered, ['number', 'expiry', 'cvv'], 'card number, expiry and security code only');
  assert.equal(document.querySelectorAll('[data-card-fields] [data-field]').length, 3);
  assert.ok(!/ログイン|サインイン|Sign in/.test(document.querySelector('[data-in-page]').textContent), 'no sign-in prompt near the buttons');
  assert.ok(s.text().includes('クレジットカード・PayPal'));
  assert.equal(s.button('PayPalで支払う'), undefined, 'the redirect button is replaced');
  await s.click('カードで支払う');
  assert.equal(s.sdk.submits, 0); assert.deepEqual(s.api.calls, []);
  assert.ok(document.querySelector('[data-consent-error]'));
  await s.tick();
  await s.click('カードで支払う');
  assert.equal(s.sdk.submits, 1);
  assert.deepEqual(s.api.calls, ['orders', 'capture', `orders/${ID}`]);
  assert.equal(s.api.bodies[0].method, 'card'); assert.equal(s.api.bodies[0].kind, 'initial'); assert.ok(s.api.bodies[0].consentAt);
  assert.deepEqual(s.api.bodies[1], { orderId: ID });
  assert.ok(s.text().includes('ご購入ありがとうございます'));
  assert.equal(new URL(window.location.href).searchParams.get('order'), ID);
});

test('refusals: liability NO shows a clear message and the next try is a new order; invalid fields send nothing', async t => {
  const s = await screen(t);
  await s.render();
  await s.tick();
  s.sdk.valid = false;
  await s.click('カードで支払う');
  assert.equal(s.sdk.submits, 0); assert.ok(s.text().includes('カード番号・有効期限・セキュリティコードをご確認ください。'));
  s.sdk.valid = true;
  s.api.capture = () => Response.json({ error: 'CARD_AUTHENTICATION_FAILED' }, { status: 402 });
  await s.click('カードで支払う');
  assert.ok(s.text().includes('本人認証（3Dセキュア）を確認できませんでした。料金は請求されていません。'));
  assert.equal(new URL(window.location.href).searchParams.get('order'), null, 'the closed order is not kept on screen');
  assert.ok(s.button('カードで支払う'), 'the buyer stays on the card form');
  s.api.capture = () => Response.json({ state: 'paid', sandbox: false });
  await s.click('カードで支払う');
  const keys = s.api.bodies.filter(b => b.method).map(b => b.requestKey);
  assert.equal(keys.length, 2); assert.notEqual(keys[0], keys[1], 'a refused order is never reused');
  assert.ok(s.text().includes('ご購入ありがとうございます'));
});

test('cards unavailable (PAYER_CANNOT_PAY): the card form goes, PayPal stays (in-page and on PayPal\'s page)', async t => {
  const s = await screen(t);
  await s.render({ language: 'en' });
  assert.equal(s.sdk.options.currency, 'USD'); assert.equal(s.sdk.options.locale, 'en_US');
  await s.tick();
  s.api.capture = () => Response.json({ error: 'CARD_UNAVAILABLE' }, { status: 409 });
  await s.click('Pay by card');
  assert.ok(s.text().includes('Card payments aren’t available right now. Please pay with PayPal.'));
  assert.equal(document.querySelector('[data-card-fields]'), null);
  assert.ok(document.querySelector('[data-paypal-button][data-rendered="paypal"]'));
  assert.ok(s.button('Pay on PayPal’s page'));
});

test('the in-page PayPal button needs the tick and creates a PayPal in-page order', async t => {
  const s = await screen(t);
  await s.render();
  let rejected = 0, resolved = 0;
  const actions = { reject: () => { rejected++; }, resolve: () => { resolved++; } };
  await s.React.act(async () => { s.sdk.button.onClick({}, actions); });
  assert.equal(rejected, 1); assert.equal(resolved, 0);
  await s.tick();
  await s.React.act(async () => { s.sdk.button.onClick({}, actions); });
  assert.equal(resolved, 1);
  const paypalOrder = await s.React.act(async () => s.sdk.button.createOrder());
  assert.equal(paypalOrder, 'CARDORDER0001'); assert.equal(s.api.bodies.at(-1).method, 'paypal');
});

test('the SDK failing to load brings back today\'s redirect button', async t => {
  const s2 = await screen(t);
  s2.sdk.fail = true;
  await s2.render();
  assert.ok(s2.button('PayPalで支払う'));
  assert.equal(document.querySelector('[data-in-page]'), null);
});

test('Google Pay (own flag): the tick first, Google\'s sheet, a google_pay order, 3-D Secure if asked, capture; never saved', async t => {
  const s = await screen(t);
  const gp = { confirms: 0, payerActions: 0, sheets: 0 };
  s.sdk.Googlepay = () => ({
    config: async () => ({ isEligible: true, apiVersion: 2, apiVersionMinor: 0, allowedPaymentMethods: [{ type: 'CARD' }], merchantInfo: { merchantId: 'X' }, countryCode: 'JP' }),
    confirmOrder: async ({ orderId }) => { gp.confirms++; assert.equal(orderId, 'CARDORDER0001'); return { status: 'PAYER_ACTION_REQUIRED' }; },
    initiatePayerAction: async () => { gp.payerActions++; },
  });
  window.google = { payments: { api: { PaymentsClient: class {
    constructor(options) { assert.equal(options.environment, 'PRODUCTION'); }
    async isReadyToPay() { return { result: true }; }
    createButton({ onClick }) { const b = document.createElement('button'); b.textContent = 'Google Pay'; b.addEventListener('click', onClick); return b; }
    async loadPaymentData(request) { gp.sheets++; gp.request = request; return { paymentMethodData: { tokenizationData: { token: 'opaque' } } }; }
  } } } };
  await s.render({ methods: { ...s.props.methods, googlePay: true }, loadGooglePay: async () => {} });
  await s.React.act(async () => { await new Promise(r => setTimeout(r, 0)); });
  assert.deepEqual(s.sdk.options.components, ['buttons', 'card-fields', 'googlepay']);
  assert.ok(document.querySelector('[data-google-pay]:not([hidden]) button'));
  assert.ok(s.text().includes('Apple Pay・Google Payでのお支払いは自動更新の対象外です'));
  await s.click('Google Pay');
  assert.equal(gp.sheets, 0, 'no sheet without the tick'); assert.ok(document.querySelector('[data-consent-error]'));
  await s.tick();
  await s.click('Google Pay');
  assert.equal(gp.sheets, 1);
  assert.deepEqual({ currency: gp.request.transactionInfo.currencyCode, total: gp.request.transactionInfo.totalPrice, status: gp.request.transactionInfo.totalPriceStatus },
    { currency: 'JPY', total: '7980', status: 'FINAL' });
  assert.equal(s.api.bodies.find(b => b.method).method, 'google_pay');
  assert.equal(gp.confirms, 1); assert.equal(gp.payerActions, 1);
  assert.ok(s.api.calls.includes('capture'));
  assert.ok(s.text().includes('ご購入ありがとうございます'));
  delete window.google;
});
