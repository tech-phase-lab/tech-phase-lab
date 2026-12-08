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

test('the button is PayPal only, opens the subscription the server created, and approval goes to the existing return page', async () => {
  let options;
  const paypal = {FUNDING: {PAYPAL: 'paypal', CARD: 'card'}, Buttons: o => { options = o; return {isEligible: () => true, render: async () => {}}; }};
  const seen = [];
  proSubscriptionButtons(paypal, {id: ID, paypalId: PAYPAL_ID}, {onApproved: path => seen.push(path), onCancel: () => seen.push('cancel'), onError: () => seen.push('error')});
  assert.equal(options.fundingSource, 'paypal');
  assert.equal(await options.createSubscription(), PAYPAL_ID, 'no subscription is created in the browser');
  assert.equal('createOrder' in options, false);
  await options.onApprove({subscriptionID: PAYPAL_ID});
  options.onCancel(); options.onError(Error('x'));
  assert.deepEqual(seen, [`/research/account/billing?billing=${ID}`, 'cancel', 'error']);
  assert.equal(paypalReturnPath(ID, true), `/research/account/billing?billing=${ID}&cancel=1`);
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

test('screens: PRO no longer redirects to the hosted page when the button is available; RESOLUTE keeps its guest card checkout', () => {
  const sheets = read('../app/research/account/account-sheets.tsx');
  assert.match(sheets, /const button = paypalButtonCheckout\(result\);\n  if \(button\) return button;\n  window\.location\.assign/);
  assert.match(sheets, /export function PaypalSheet/);
  const view = read('../app/research/account/account-view.tsx');
  assert.match(view, /<PaypalSheet ja=\{ja\} checkout=\{paypalCheckout\} onClose=\{closePaypal\} \/>/);
  // RESOLUTE is a one-time Orders v2 payment: guest card stays (owner, Dec 8).
  assert.match(read('../services/resolute-api/payments/paypal.mjs'), /GUEST_CHECKOUT/);
});
