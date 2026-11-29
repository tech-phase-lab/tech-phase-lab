// Tech Phase PRO card payment in the browser: the PRO card shows card fields only when the billing service offers them,
// the client validates every card answer, the SDK host is fixed, and the plan page shows the card's brand and last 4.
import { legalModule } from "./support-legal-modules.mjs";
import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import ts from 'typescript';
import { createElement } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { billingRequest, cardConfig, CARD_RESULTS } from '../lib/membership/billing-client.ts';
import { sdkUrl, sdkNamespace } from '../lib/membership/paypal-card-sdk.ts';

const require = createRequire(import.meta.url);
function load(path, stubs = {}) {
  const out = ts.transpileModule(readFileSync(new URL(path, import.meta.url), 'utf8'), { compilerOptions: { module: ts.ModuleKind.CommonJS, jsx: ts.JsxEmit.ReactJSX, target: ts.ScriptTarget.ES2022 } }).outputText;
  const mod = { exports: {} };
  new Function('require', 'module', 'exports', out)(id => id.endsWith('.module.css') ? { default: new Proxy({}, { get: (_, key) => String(key) }) } : id in stubs ? stubs[id] : legalModule(id) ?? require(id), mod, mod.exports);
  return mod.exports;
}
const seen = [];
const offer = load('../app/research/pro-offer-card.tsx', { 'next/link': { default: ({ children, ...p }) => createElement('a', p, children) }, './price-font': { priceFont: { variable: 'price-font' } },
  './card-pay': { default: p => { seen.push(p); return createElement('div', { 'data-card-pay': `${p.mode}:${p.currency}:${p.period}` }); } } });
const render = extra => renderToStaticMarkup(createElement(offer.default, { ja: true, ...extra }, createElement('i', null, 'features')));

async function withFetch(reply, work) {
  const real = globalThis.fetch, calls = [];
  globalThis.fetch = async (url, options) => { calls.push({ url, options }); const [body, status = 200] = reply(url, options); return Response.json(body, { status }); };
  try { await work(calls); } finally { globalThis.fetch = real; }
}

test('PRO card: card payment sits under the PayPal button only on the purchase screen and only when asked for', () => {
  const plain = render({ onSubscribe: () => {} });
  assert.doesNotMatch(plain, /data-card-pay/); // exactly as before when the account page passes no card option
  seen.length = 0;
  const withCard = render({ onSubscribe: () => {}, card: { mode: 'sandbox', onPaid: () => {} } });
  assert.match(withCard, /data-card-pay="sandbox:JPY:month"/);
  assert.ok(withCard.indexOf('PayPalで申し込む') < withCard.indexOf('data-card-pay'), 'below the PayPal button');
  assert.equal(typeof seen[0].requireConsent, 'function'); // the same consent tick governs the card button
  // the PRO page's link card never shows card fields (no purchase there), and English starts on USD
  assert.doesNotMatch(render({ href: '/research/account?upgrade=1', card: { mode: 'live', onPaid: () => {} } }), /data-card-pay/);
  assert.match(renderToStaticMarkup(createElement(offer.default, { ja: false, onSubscribe: () => {}, card: { mode: 'live', onPaid: () => {} } }, null)), /data-card-pay="live:USD:month"/);
  // no extra fields or sign-in prompt is added to the card itself
  const source = readFileSync(new URL('../app/research/card-pay.tsx', import.meta.url), 'utf8');
  assert.doesNotMatch(source, /NameField|BillingAddress|SignIn|ログイン/);
  assert.match(source, /NumberField/); assert.match(source, /ExpiryField/); assert.match(source, /CVVField/);
});

test('billing client: card-config, card-create and card-capture answers are validated; anything else is billing-unavailable', async () => {
  assert.deepEqual(cardConfig({ enabled: false }, 'live'), { enabled: false });
  assert.deepEqual(cardConfig({ enabled: true, environment: 'sandbox', clientId: 'AbCdEfGhIjKlMn', currencies: ['USD', 'EUR'] }, 'sandbox'),
    { enabled: true, environment: 'sandbox', clientId: 'AbCdEfGhIjKlMn', currencies: ['USD'] });
  for (const bad of [{ enabled: true, environment: 'live', clientId: 'AbCdEfGhIjKlMn', currencies: ['USD'] }, { enabled: true, environment: 'sandbox', clientId: 'x', currencies: ['USD'] },
    { enabled: true, environment: 'sandbox', clientId: 'AbCdEfGhIjKlMn', currencies: [] }, null]) assert.throws(() => cardConfig(bad, 'sandbox'), /billing-unavailable/);
  const id = '00000000-0000-4000-8000-000000000001';
  await withFetch(url => url.endsWith('card-config') ? [{ enabled: false }]
    : url.endsWith('card-create') ? [{ id, orderId: 'ORDER0000001' }]
    : [{ status: 'verified', environment: 'sandbox', plan: 'pro', proExpiresAt: '2027-01-01T00:00:00.000Z' }], async calls => {
    assert.deepEqual(await billingRequest('card-config', undefined, undefined, 'sandbox'), { enabled: false });
    assert.equal(calls[0].options.method, 'GET'); assert.equal(calls[0].url, '/api/research/billing/sandbox/card-config');
    assert.equal((await billingRequest('card-create', { currency: 'USD' }, undefined, 'sandbox')).orderId, 'ORDER0000001');
    assert.equal((await billingRequest('card-capture', { id, orderId: 'ORDER0000001' }, undefined, 'sandbox')).status, 'verified');
  });
  await withFetch(url => url.endsWith('card-create') ? [{ id, orderId: 'not an order' }] : [{ status: 'charged', environment: 'sandbox', plan: 'free', proExpiresAt: null }], async () => {
    await assert.rejects(billingRequest('card-create', {}, undefined, 'sandbox'), /billing-unavailable/);
    await assert.rejects(billingRequest('card-capture', {}, undefined, 'sandbox'), /billing-unavailable/);
  });
  // a PRO result needs a real expiry; the server's error codes reach the card form as they are
  await withFetch(() => [{ status: 'verified', environment: 'sandbox', plan: 'pro', proExpiresAt: null }], async () => {
    await assert.rejects(billingRequest('card-capture', {}, undefined, 'sandbox'), /billing-unavailable/);
  });
  await withFetch(() => [{ error: 'card-currency-unavailable' }, 409], async () => {
    await assert.rejects(billingRequest('card-create', {}, undefined, 'live'), /card-currency-unavailable/);
  });
  for (const status of ['verified', 'payment-pending', 'review-required', 'declined', 'authentication-failed', 'card-currency-unavailable']) assert.ok(CARD_RESULTS.includes(status));
});

test('PayPal JS SDK: fixed host, card fields only, one namespace per currency, public client id format only', () => {
  const url = new URL(sdkUrl('AbCdEfGhIjKlMn_-1', 'JPY'));
  assert.equal(url.origin + url.pathname, 'https://www.paypal.com/sdk/js');
  assert.deepEqual(Object.fromEntries(url.searchParams), { 'client-id': 'AbCdEfGhIjKlMn_-1', components: 'card-fields', currency: 'JPY', intent: 'capture' });
  assert.throws(() => sdkUrl('bad id"><script>', 'USD'), /billing-unavailable/);
  assert.notEqual(sdkNamespace('JPY'), sdkNamespace('USD'));
});

test('plan page: a card contract shows the card brand and last 4, without PayPal\'s change link', () => {
  const data = load('../app/research/account/billing/billing-data.ts', { '@/lib/research/display-time': { displayParts: () => [] } });
  assert.equal(data.methodLabel({ provider: 'card', brand: 'VISA', last4: '4242' }, true), 'VISA ••••4242');
  assert.equal(data.methodLabel({ provider: 'card', brand: 'JCB', last4: '0505' }, false), 'JCB ••••0505');
  assert.equal(data.methodLabel({ provider: 'card', brand: null, last4: null }, true), 'カード');
  assert.equal(data.methodLabel({ provider: 'paypal', brand: 'VISA', last4: '4242' }, true), 'PayPal（VISA ••••4242）');
  assert.equal(data.methodChangeable({ provider: 'card', brand: 'VISA', last4: '4242' }), false);
  assert.equal(data.methodChangeable({ provider: 'paypal', brand: null, last4: null }), true);
  const screen = readFileSync(new URL('../app/research/account/billing/screen.tsx', import.meta.url), 'utf8');
  assert.match(screen, /methodChangeable\(contract!\.paymentMethod\) && <a href=\{paypalAutopayUrl\(mode\)\}/);
});
