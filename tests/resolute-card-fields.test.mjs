// RESOLUTE card payments (PayPal Expanded Checkout, for the Dec 16 launch): card fields with 3-D Secure always, the
// liability-shift gate, saving the card for automatic renewal (vault + stored credential), merchant-initiated card renewals,
// the in-page PayPal button, Google Pay and Apple Pay. Mocked PayPal answers only, no network; every flag defaults off.
import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { randomUUID } from 'node:crypto';
import { PGlite } from '@electric-sql/pglite';
import { paymentStore, DECLINED_LIMIT } from '../services/resolute-api/payments/store.mjs';
import { paymentEngine, savedMethod, savedPaypal, cardLabel, networkReference } from '../services/resolute-api/payments/engine.mjs';
import { createPaypal, livePaypalConfig } from '../services/resolute-api/payments/paypal.mjs';
import { liabilityRefusal, PaymentError } from '../services/resolute-api/payments/policy.mjs';
import { paymentMethods, softDescriptor } from '../services/resolute-api/payments/methods.mjs';
import { renewalStore, savedFor } from '../services/resolute-api/payments/renewal-store.mjs';
import { renewalJob, renewalDayStart } from '../services/resolute-api/payments/renewal.mjs';
import { liveOrder } from '../lib/resolute/live-checkout.ts';

const read = path => readFileSync(new URL(path, import.meta.url), 'utf8');
const CONSENT = '2025-01-01T00:00:00.000Z', MID = 'MERCHANT1234';
const BOUGHT = Date.parse('2026-12-16T03:00:00Z'), RENEWS = Date.parse('2027-12-16T03:00:01Z');
const account = (id, pro = false) => ({ id, primaryEmailAddressId: 'e1', emailAddresses: [{ id: 'e1', emailAddress: 'buyer@example.com', verification: { status: 'verified' } }],
  privateMetadata: pro ? { plan: 'pro', proExpiresAt: '2030-01-01T00:00:00Z' } : {} });
const ON = { card: true, paypal: true, google_pay: true, apple_pay: true };
const LIVE_ENV = { RESOLUTE_PAYPAL_LIVE_ENABLED: 'true', RESOLUTE_PAYPAL_LIVE_CLIENT_ID: 'live-id', RESOLUTE_PAYPAL_LIVE_CLIENT_SECRET: 'live-secret',
  RESOLUTE_PAYPAL_LIVE_MERCHANT_ID: MID, RESOLUTE_PAYPAL_LIVE_WEBHOOK_ID: 'WH-live', RESOLUTE_LIVE_SITE_ORIGIN: 'https://shop.example.org' };

async function ledger({ cards = true } = {}) {
  const boot = new PGlite(); await boot.exec('CREATE DATABASE resolute'); const data = await boot.dumpDataDir(); await boot.close();
  const db = new PGlite({ database: 'resolute', loadDataDir: data });
  const files = ['010_payments_sandbox.sql', '014_payments_live.sql', '021_guest_payments.sql', '025_auto_renewal.sql', ...(cards ? ['032_card_payments.sql', '032_card_payments.sql'] : [])];
  for (const file of files) await db.exec(read('../db/resolute/' + file));
  const query = db.query.bind(db), pool = { query, connect: async () => ({ query, release() {} }) };
  const store = paymentStore(pool, { environment: 'live' });
  return { db, pool, store, renewals: renewalStore(pool, store, { environment: 'live' }) };
}

const VISA = { brand: 'VISA', last_digits: '4242', expiry: '2030-12', name: 'TARO YAMADA' };
const shifted = (liability = 'POSSIBLE') => ({ liability_shift: liability, three_d_secure: { enrollment_status: 'Y', authentication_status: 'Y' } });
/** PayPal stand-in for in-page orders. `source(order)` is the payment_source PayPal records once the buyer confirmed. */
function fakePaypal(store, clock) {
  const pp = { created: [], captures: 0, status: 'APPROVED', vault: { id: 'card_tok_1', status: 'VAULTED', customer: { id: 'cust_9' } },
    ntr: { id: '123456789012345', network: 'VISA', date: '1216' }, auth: shifted(), captureMode: 'ok', remotes: new Map(), charges: [], chargeMode: [] };
  const amountOf = order => ({ currency_code: order.quote.currency, value: order.quote.value });
  pp.source = order => {
    const method = order.quote.method ?? 'paypal';
    if (method === 'card') return { card: { ...VISA, ...(pp.auth ? { authentication_result: pp.auth } : {}),
      ...(order.auto_renewal_offered && pp.remotes.get(order.paypal_id) === 'COMPLETED' ? { attributes: { vault: pp.vault } } : {}) } };
    if (method === 'google_pay') return { google_pay: { card: { brand: 'MASTERCARD', last_digits: '5100', ...(pp.walletAuth ? { authentication_result: pp.walletAuth } : {}) } } };
    if (method === 'apple_pay') return { apple_pay: { card: { brand: 'VISA', last_digits: '1111' } } };
    return { paypal: { email_address: 'buyer@example.com' } };
  };
  const remote = (order, status, captureStatus) => ({ id: order.paypal_id, intent: 'CAPTURE', status, payment_source: pp.source(order),
    purchase_units: [{ reference_id: order.id, custom_id: order.id, invoice_id: order.id, payee: { merchant_id: MID }, amount: amountOf(order),
      items: [{ sku: order.quote.sku, quantity: '1', unit_amount: amountOf(order) }],
      ...(captureStatus ? { payments: { captures: [{ id: 'CAP' + order.paypal_id, status: captureStatus, final_capture: true, amount: amountOf(order),
        create_time: new Date(clock() + 1000).toISOString(), network_transaction_reference: pp.ntr }] } } : {}) }] });
  Object.assign(pp, {
    create: async order => { const id = 'CARDORDER' + String(pp.created.length + 1).padStart(4, '0'); pp.created.push(order); return { id, status: 'CREATED' }; },
    approval: async () => { throw Error('in-page orders never ask for an approval page'); },
    async get(id) {
      const order = await store.findPaypal(id), state = pp.remotes.get(id);
      if (state === 'COMPLETED') return remote(order, 'COMPLETED', 'COMPLETED');
      if (state === 'DECLINED') return remote(order, 'COMPLETED', 'DECLINED');
      return remote(order, pp.status, null);
    },
    async capture(order) {
      pp.captures++;
      if (pp.captureMode === 'refused') throw new PaymentError('PAYPAL_DECLINED', 402);
      if (pp.captureMode === 'declined') { pp.remotes.set(order.paypal_id, 'DECLINED'); return remote(order, 'COMPLETED', 'DECLINED'); }
      pp.remotes.set(order.paypal_id, 'COMPLETED');
      return remote(order, 'COMPLETED', 'COMPLETED');
    },
    async charge(order, saved) {
      pp.charges.push(saved);
      const mode = pp.chargeMode.shift() ?? 'ok';
      if (mode === 'decline') throw new PaymentError('PAYPAL_DECLINED', 402);
      const id = 'RENEW' + String(pp.charges.length).padStart(6, '0');
      const amount = amountOf(order);
      return { id, intent: 'CAPTURE', status: 'COMPLETED', purchase_units: [{ reference_id: order.id, custom_id: order.id, invoice_id: order.id,
        payee: { merchant_id: MID }, amount, items: [{ sku: order.quote.sku, quantity: '1', unit_amount: amount }],
        payments: { captures: [{ id: 'CAP' + id, status: 'COMPLETED', final_capture: true, amount, create_time: new Date(clock() + 1000).toISOString() }] } }] };
    },
    vaultToken: async id => ({ id, customer: { id: 'cust_9' }, payment_source: pp.tokenSource ?? { card: { brand: 'VISA', last_digits: '4242' } } }),
    verify: async () => true,
  });
  return pp;
}

async function setup(t, { methods = ON, autoRenewal = true, cards = true, user = 'user_cardBuyer1' } = {}) {
  const l = await ledger({ cards }); t.after(() => l.db.close());
  let clock = BOUGHT; const now = () => clock;
  const paypal = fakePaypal(l.store, now);
  const getUser = async id => account(id);
  const engine = paymentEngine({ store: l.store, paypal, environment: 'live', merchantId: MID, getUser, now, renewals: l.renewals,
    autoRenewal: () => autoRenewal, methods: () => methods, allowGuest: () => true });
  const order = (method, who = user, kind = 'initial') => engine.create(who, { kind, language: 'ja', requestKey: randomUUID(), consentAt: CONSENT, method });
  const audit = async code => (await l.db.query('SELECT count(*)::int AS n FROM resolute_payments_live.audit WHERE code=$1', [code])).rows[0].n;
  const job = () => renewalJob({ store: l.store, renewals: l.renewals, paypal, merchantId: MID, getUser, now, enabled: true, mail: { send: async () => 'mail-id' } })();
  return { ...l, engine, paypal, order, audit, job, user, at: v => { clock = v; } };
}

test('flags default off: a request naming a method is refused before anything is written or sent to PayPal', async t => {
  assert.deepEqual(paymentMethods({}), { card: false, paypal: false, google_pay: false, apple_pay: false });
  assert.deepEqual(paymentMethods({ RESOLUTE_GOOGLE_PAY_ENABLED: 'true', RESOLUTE_APPLE_PAY_ENABLED: 'true' }), { card: false, paypal: false, google_pay: false, apple_pay: false },
    'wallets need the card flag too');
  assert.deepEqual(paymentMethods({ RESOLUTE_CARD_FIELDS_ENABLED: 'true' }), { card: true, paypal: true, google_pay: false, apple_pay: false });
  assert.deepEqual(paymentMethods({ RESOLUTE_CARD_FIELDS_ENABLED: 'true', RESOLUTE_GOOGLE_PAY_ENABLED: 'true', RESOLUTE_APPLE_PAY_ENABLED: 'true' }), ON);
  const s = await setup(t, { methods: paymentMethods({}) });
  for (const method of ['card', 'paypal', 'google_pay', 'apple_pay', 'bank', null]) await assert.rejects(s.order(method), /PAYMENT_METHOD_UNAVAILABLE/, String(method));
  assert.equal(s.paypal.created.length, 0);
  assert.equal((await s.db.query('SELECT count(*)::int AS n FROM resolute_payments_live.orders')).rows[0].n, 0);
  // The default engine (no methods wired) refuses too; today's order (no method) still works the old way.
  const plain = paymentEngine({ store: s.store, paypal: { create: async () => ({ id: 'PLAINORDER01', links: [{ rel: 'approve', href: 'https://www.paypal.com/checkoutnow?token=PLAINORDER01' }] }) },
    environment: 'live', merchantId: MID, getUser: async id => account(id), now: () => BOUGHT });
  await assert.rejects(plain.create('user_x', { kind: 'initial', language: 'ja', requestKey: randomUUID(), consentAt: CONSENT, method: 'card' }), /PAYMENT_METHOD_UNAVAILABLE/);
  const today = await plain.create('user_x', { kind: 'initial', language: 'ja', requestKey: randomUUID(), consentAt: CONSENT });
  assert.equal(today.approvalUrl, 'https://www.paypal.com/checkoutnow?token=PLAINORDER01'); assert.equal(today.method, undefined);
  assert.equal(today.quote.method, undefined);
});

test('PayPal request bodies: today\'s order is byte-for-byte unchanged; card orders ask for 3-D Secure always, save with a stored credential, and name RESOLUTE', async () => {
  const calls = [];
  const api = createPaypal(livePaypalConfig(LIVE_ENV), async (url, options) => {
    calls.push({ url, options });
    return Response.json(url.endsWith('/token') ? { access_token: 'test-token', expires_in: 300 } : { id: 'ORDER1234567', status: 'CREATED' });
  });
  const body = () => JSON.parse(calls.at(-1).options.body), key = () => calls.at(-1).options.headers['PayPal-Request-Id'];
  const base = { id: '00000000-0000-4000-8000-000000000001', quote: { currency: 'JPY', value: '7980', language: 'ja', kind: 'initial', sku: 'resolute_v1:initial' } };
  await api.create(base);
  assert.deepEqual(body(), { intent: 'CAPTURE', payment_source: { paypal: { experience_context: { shipping_preference: 'NO_SHIPPING', user_action: 'CONTINUE',
    landing_page: 'GUEST_CHECKOUT', return_url: `https://shop.example.org/resolute/checkout?order=${base.id}&lang=ja`,
    cancel_url: `https://shop.example.org/resolute/checkout?order=${base.id}&lang=ja&cancel=1` } } },
    purchase_units: [{ reference_id: base.id, custom_id: base.id, invoice_id: base.id, payee: { merchant_id: MID },
      amount: { currency_code: 'JPY', value: '7980', breakdown: { item_total: { currency_code: 'JPY', value: '7980' } } },
      items: [{ name: 'RESOLUTE', sku: 'resolute_v1:initial', quantity: '1', category: 'DIGITAL_GOODS', unit_amount: { currency_code: 'JPY', value: '7980' } }] }] });
  assert.equal(key(), base.id);

  const card = { ...base, auto_renewal_offered: true, quote: { ...base.quote, method: 'card' } };
  await api.create(card);
  assert.deepEqual(body().payment_source, { card: { attributes: { verification: { method: 'SCA_ALWAYS' }, vault: { store_in_vault: 'ON_SUCCESS' } },
    stored_credential: { payment_initiator: 'CUSTOMER', payment_type: 'RECURRING', usage: 'FIRST' },
    experience_context: { return_url: `https://shop.example.org/resolute/checkout?order=${base.id}&lang=ja`,
      cancel_url: `https://shop.example.org/resolute/checkout?order=${base.id}&lang=ja&cancel=1` } } });
  assert.equal(body().purchase_units[0].soft_descriptor, 'RESOLUTE');
  assert.equal(key(), `${base.id}:card:vault`);
  assert.ok(!JSON.stringify(body()).includes('security_code'));

  // A guest (no account, no saving): 3-D Secure always, nothing saved, back to the guest page after a bank redirect.
  await api.create({ ...base, guest_id: 'guest_' + 'a'.repeat(64), quote: { ...base.quote, method: 'card' } });
  assert.deepEqual(body().payment_source.card.attributes, { verification: { method: 'SCA_ALWAYS' } });
  assert.equal(body().payment_source.card.stored_credential, undefined);
  assert.ok(body().payment_source.card.experience_context.return_url.endsWith('&guest=1'));
  assert.equal(key(), `${base.id}:card`);

  await api.create({ ...card, quote: { ...card.quote, method: 'paypal' } });
  assert.deepEqual(body().payment_source.paypal.attributes, { vault: { store_in_vault: 'ON_SUCCESS', usage_type: 'MERCHANT', customer_type: 'CONSUMER' } });
  assert.equal(body().payment_source.paypal.experience_context.user_action, 'PAY_NOW');
  assert.equal(body().payment_source.paypal.experience_context.landing_page, undefined);

  await api.create({ ...base, quote: { ...base.quote, method: 'google_pay' } });
  assert.deepEqual(body().payment_source, { google_pay: { attributes: { verification: { method: 'SCA_ALWAYS' } } } });
  await api.create({ ...base, quote: { ...base.quote, method: 'apple_pay' } });
  assert.equal(body().payment_source, undefined, 'the Apple Pay token confirms the order from the page');
  assert.equal(body().purchase_units[0].soft_descriptor, 'RESOLUTE');
  const sent = calls.length;
  for (const method of ['google_pay', 'apple_pay']) await assert.rejects(api.create({ ...card, quote: { ...card.quote, method } }), /PAYMENT_MISMATCH/, 'wallets are never saved');
  await assert.rejects(api.create({ ...base, quote: { ...base.quote, method: 'bank' } }), /INVALID_PAYMENT_INPUT/);
  assert.equal(calls.length, sent);

  // Renewal of a saved card: merchant-initiated, recurring, subsequent, with the first payment's network reference; no CVV.
  const renewal = { id: '00000000-0000-4000-8000-000000000002', capture_key: '00000000-0000-4000-8000-000000000003',
    quote: { currency: 'JPY', value: '5980', language: 'ja', kind: 'renewal', sku: 'resolute_v1:renewal' } };
  await api.charge(renewal, { method: 'card', id: 'card_tok_1', networkReference: { id: '123456789012345', network: 'VISA', date: '1216' } });
  assert.deepEqual(body().payment_source, { card: { vault_id: 'card_tok_1', stored_credential: { payment_initiator: 'MERCHANT', payment_type: 'RECURRING',
    usage: 'SUBSEQUENT', previous_network_transaction_reference: { id: '123456789012345', network: 'VISA', date: '1216' } } } });
  assert.equal(body().purchase_units[0].soft_descriptor, 'RESOLUTE');
  assert.equal(key(), renewal.capture_key);
  await api.charge(renewal, { method: 'card', id: 'card_tok_1', networkReference: null });
  assert.equal(body().payment_source.card.stored_credential.previous_network_transaction_reference, undefined);
  // A saved PayPal renews exactly as before.
  await api.charge(renewal, 'tok_saved1');
  assert.deepEqual(body().payment_source, { paypal: { vault_id: 'tok_saved1' } });
  assert.equal(body().purchase_units[0].soft_descriptor, undefined);
  for (const bad of [{ method: 'card', id: 'bad token!' }, { method: 'card', id: 'tok', networkReference: { id: 'x y' } }, { method: 'bank', id: 'tok' }, null])
    await assert.rejects(api.charge(renewal, bad), /INVALID_PAYMENT_INPUT/);
});

test('the statement name is a config value: RESOLUTE by default, at most 22 safe characters, a bad value fails closed', () => {
  assert.equal(softDescriptor(undefined), 'RESOLUTE'); assert.equal(softDescriptor(''), 'RESOLUTE');
  assert.equal(softDescriptor('RESOLUTE TECHPHASE'), 'RESOLUTE TECHPHASE');
  for (const bad of ['A'.repeat(23), ' RESOLUTE', 'RESOLUTE<script>', 'リゾリュート', 42]) assert.throws(() => softDescriptor(bad), String(bad));
  assert.equal(livePaypalConfig({ ...LIVE_ENV, RESOLUTE_PAYPAL_SOFT_DESCRIPTOR: 'RESOLUTE JP' }).softDescriptor, 'RESOLUTE JP');
  assert.throws(() => livePaypalConfig({ ...LIVE_ENV, RESOLUTE_PAYPAL_SOFT_DESCRIPTOR: 'X'.repeat(30) }));
});

test('liability shift: capture on YES/POSSIBLE; refuse NO, UNKNOWN, a missing card result and another payment source', () => {
  const card = auth => ({ payment_source: { card: { ...VISA, ...(auth === undefined ? {} : { authentication_result: auth }) } } });
  assert.equal(liabilityRefusal(card(shifted('POSSIBLE')), 'card'), null);
  assert.equal(liabilityRefusal(card(shifted('YES')), 'card'), null);
  assert.equal(liabilityRefusal(card(shifted('NO')), 'card'), 'CARD_AUTHENTICATION_FAILED');
  assert.equal(liabilityRefusal(card(shifted('UNKNOWN')), 'card'), 'CARD_AUTHENTICATION_UNKNOWN');
  assert.equal(liabilityRefusal(card({}), 'card'), 'CARD_AUTHENTICATION_UNKNOWN');
  assert.equal(liabilityRefusal(card(undefined), 'card'), 'CARD_AUTHENTICATION_UNKNOWN', 'no 3-D Secure result is never captured');
  assert.equal(liabilityRefusal({ payment_source: { paypal: {} } }, 'card'), 'PAYMENT_MISMATCH');
  assert.equal(liabilityRefusal({}, 'card'), 'PAYMENT_MISMATCH');
  assert.equal(liabilityRefusal({ payment_source: { paypal: {} } }, 'paypal'), null);
  // Wallet device tokens may come without a 3-D Secure result; one that comes back must still shift liability.
  assert.equal(liabilityRefusal({ payment_source: { google_pay: { card: {} } } }, 'google_pay'), null);
  assert.equal(liabilityRefusal({ payment_source: { google_pay: { card: { authentication_result: shifted('NO') } } } }, 'google_pay'), 'CARD_AUTHENTICATION_FAILED');
  assert.equal(liabilityRefusal({ payment_source: { apple_pay: { card: {} } } }, 'apple_pay'), null);
  assert.equal(liabilityRefusal({ payment_source: { card: {} } }, 'bank'), 'PAYMENT_MISMATCH');
});

test('savedMethod reads a saved card (brand, last 4, network reference) or a saved PayPal; APPROVED is not saved yet', () => {
  const capture = { purchase_units: [{ payments: { captures: [{ network_transaction_reference: { id: '123456789012345', network: 'VISA', date: '1216' } }] } }] };
  const card = { payment_source: { card: { ...VISA, attributes: { vault: { id: 'card_tok_1', status: 'VAULTED', customer: { id: 'cust_9' } } } } } };
  assert.deepEqual(savedMethod(card, capture), { type: 'card', id: 'card_tok_1', customer: 'cust_9', brand: 'VISA', last4: '4242',
    networkReference: { id: '123456789012345', network: 'VISA', date: '1216' } });
  assert.ok(!JSON.stringify(savedMethod(card, capture)).includes('YAMADA'), 'never the name or expiry');
  assert.equal(savedMethod({ payment_source: { card: { attributes: { vault: { id: 'x', status: 'APPROVED' } } } } }), null);
  assert.deepEqual(savedMethod({ payment_source: { paypal: { attributes: { vault: { id: 'tok', status: 'VAULTED' } } } } }), { type: 'paypal', id: 'tok', customer: null });
  assert.equal(savedPaypal(card), null, 'the PayPal-only reader ignores cards');
  assert.deepEqual(cardLabel({ brand: 'visa<', last_digits: '42' }), { brand: null, last4: null });
  assert.equal(networkReference({ purchase_units: [{ payments: { captures: [{ network_transaction_reference: { id: 'bad id' } }] } }] }), null);
  assert.equal(savedFor({ token_id: 'tok' }), 'tok');
  assert.equal(savedFor({ token_id: 'tok', payment_method: 'paypal' }), 'tok');
  assert.deepEqual(savedFor({ token_id: 'card_tok_1', payment_method: 'card', network_reference_id: '1234', network_reference_network: 'VISA', network_reference_date: null }),
    { method: 'card', id: 'card_tok_1', networkReference: { id: '1234', network: 'VISA', date: null } });
  assert.throws(() => savedFor({ token_id: 'tok', payment_method: 'bank' }));
});

test('card success: in-page order, 3-D Secure liability shift, capture, card saved for automatic renewal', async t => {
  const s = await setup(t);
  const created = await s.order('card');
  assert.equal(created.method, 'card'); assert.equal(created.approvalUrl, null); assert.equal(created.autoRenewal, true);
  assert.match(created.paypalOrderId, /^CARDORDER/);
  assert.equal(liveOrder(created).method, 'card');
  assert.equal(s.paypal.created[0].auto_renewal_offered, true);
  const status = await s.engine.status(s.user, created.orderId);
  assert.equal(status.method, 'card'); assert.equal(status.approvalUrl, null); assert.equal(status.approved, true);
  assert.equal((await s.engine.capture(s.user, { orderId: created.orderId })).state, 'paid');
  assert.equal(s.paypal.captures, 1);
  const plan = (await s.db.query('SELECT * FROM resolute_payments_live.renewal_plans')).rows[0];
  assert.equal(plan.payment_method, 'card'); assert.equal(plan.token_id, 'card_tok_1'); assert.equal(plan.customer_id, 'cust_9');
  assert.equal(plan.card_brand, 'VISA'); assert.equal(plan.card_last4, '4242');
  assert.equal(plan.network_reference_id, '123456789012345'); assert.equal(plan.network_reference_network, 'VISA'); assert.equal(plan.network_reference_date, '1216');
  assert.deepEqual(await s.renewals.view(s.user), { available: true, enabled: true, state: 'active', nextRenewalAt: new Date(RENEWS).toISOString() });
  assert.equal(await s.audit('AUTO_RENEWAL_ENROLLED'), 1);
  // The same request again returns the same order; another method with the same key is a conflict.
  assert.equal((await s.engine.capture(s.user, { orderId: created.orderId })).state, 'already-paid');
  assert.equal(s.paypal.captures, 1);
});

test('3-D Secure still required: no capture, the order stays open, the page is told to run it again', async t => {
  const s = await setup(t);
  const created = await s.order('card');
  s.paypal.status = 'PAYER_ACTION_REQUIRED';
  const status = await s.engine.status(s.user, created.orderId);
  assert.equal(status.authenticationRequired, true); assert.equal(status.approved, undefined); assert.equal(status.approvalUrl, null);
  await assert.rejects(s.engine.capture(s.user, { orderId: created.orderId }), e => e.code === 'CARD_AUTHENTICATION_REQUIRED' && e.status === 409);
  assert.equal(s.paypal.captures, 0);
  assert.equal((await s.store.get(created.orderId)).state, 'created');
  s.paypal.status = 'APPROVED';
  assert.equal((await s.engine.capture(s.user, { orderId: created.orderId })).state, 'paid');
});

test('liability NO / UNKNOWN / missing: refused before capture, order closed, a new order works; refused tries are limited', async t => {
  const s = await setup(t);
  for (const [auth, code] of [[shifted('NO'), 'CARD_AUTHENTICATION_FAILED'], [shifted('UNKNOWN'), 'CARD_AUTHENTICATION_UNKNOWN'], [null, 'CARD_AUTHENTICATION_UNKNOWN']]) {
    s.paypal.auth = auth;
    const created = await s.order('card');
    await assert.rejects(s.engine.capture(s.user, { orderId: created.orderId }), e => e.code === code && e.status === 402, code);
    assert.equal((await s.store.get(created.orderId)).state, 'declined');
    assert.ok(await s.audit(code) >= 1);
    await assert.rejects(s.engine.capture(s.user, { orderId: created.orderId }), /ORDER_NOT_CAPTURABLE|PAYMENT_NOT_APPROVED/);
  }
  assert.equal(s.paypal.captures, 0, 'nothing was ever sent for capture');
  assert.equal((await s.db.query('SELECT count(*)::int AS n FROM resolute_payments_live.grants')).rows[0].n, 0);
  assert.equal((await s.db.query('SELECT count(*)::int AS n FROM resolute_payments_live.renewal_plans')).rows[0].n, 0);
  // Two more refused tries reach the limit; the next card order is refused for an hour. Today's PayPal order is not limited.
  s.paypal.auth = shifted('NO');
  for (let i = 3; i < DECLINED_LIMIT; i++) { const o = await s.order('card'); await assert.rejects(s.engine.capture(s.user, { orderId: o.orderId })); }
  await assert.rejects(s.order('card'), e => e.code === 'TOO_MANY_ATTEMPTS' && e.status === 429);
  await assert.rejects(s.order('google_pay'), /TOO_MANY_ATTEMPTS/);
  s.at(BOUGHT + 3600001);
  s.paypal.auth = shifted('YES');
  const ok = await s.order('card');
  assert.equal((await s.engine.capture(s.user, { orderId: ok.orderId })).state, 'paid');
});

test('a declined card at capture: nothing taken, order closed, no access; the buyer can pay with another card', async t => {
  const s = await setup(t);
  for (const mode of ['refused', 'declined']) {
    s.paypal.captureMode = mode;
    const created = await s.order('card', `user_declined${mode}`);
    await assert.rejects(s.engine.capture(`user_declined${mode}`, { orderId: created.orderId }), e => e.code === 'PAYMENT_DECLINED' && e.status === 402, mode);
    const order = await s.store.get(created.orderId);
    assert.equal(order.state, 'declined'); assert.equal(order.capture_id, null);
    assert.equal((await s.db.query('SELECT count(*)::int AS n FROM resolute_payments_live.grants WHERE order_id=$1', [created.orderId])).rows[0].n, 0);
    s.paypal.captureMode = 'ok';
    const again = await s.order('card', `user_declined${mode}`);
    assert.equal((await s.engine.capture(`user_declined${mode}`, { orderId: again.orderId })).state, 'paid');
  }
  assert.equal(await s.audit('CAPTURE_DECLINED'), 2);
  // A capture PayPal refused although money moved (e.g. a lost first answer) is settled from PayPal's record, never closed.
  const lost = await s.order('card', 'user_lostAnswer');
  const real = s.paypal.capture;
  s.paypal.capture = async order => { await real(order); throw new PaymentError('PAYPAL_DECLINED', 402); };
  assert.equal((await s.engine.capture('user_lostAnswer', { orderId: lost.orderId })).state, 'paid');
  s.paypal.capture = real;
});

test('vault APPROVED at capture: no plan yet and no alert; VAULT.PAYMENT-TOKEN.CREATED with the card token enrols it', async t => {
  const s = await setup(t);
  s.paypal.vault = { id: 'card_tok_2', status: 'APPROVED' };
  const created = await s.order('card');
  assert.equal((await s.engine.capture(s.user, { orderId: created.orderId })).state, 'paid');
  assert.equal((await s.db.query('SELECT count(*)::int AS n FROM resolute_payments_live.renewal_plans')).rows[0].n, 0);
  assert.equal(await s.audit('AUTO_RENEWAL_NOT_SAVED'), 0);
  const paypalId = (await s.store.get(created.orderId)).paypal_id;
  // A PayPal-account token for a card order is refused (not what the buyer agreed to save).
  s.paypal.tokenSource = { paypal: {} };
  await assert.rejects(s.engine.webhook(new Headers(), { id: 'WH-1', event_type: 'VAULT.PAYMENT-TOKEN.CREATED', resource: { id: 'card_tok_2', metadata: { order_id: paypalId } } }), /PAYMENT_MISMATCH/);
  s.paypal.tokenSource = undefined;
  await s.engine.webhook(new Headers(), { id: 'WH-2', event_type: 'VAULT.PAYMENT-TOKEN.CREATED', resource: { id: 'card_tok_2', metadata: { order_id: paypalId } } });
  const plan = (await s.db.query('SELECT * FROM resolute_payments_live.renewal_plans')).rows[0];
  assert.equal(plan.token_id, 'card_tok_2'); assert.equal(plan.payment_method, 'card'); assert.equal(plan.card_last4, '4242');
  assert.equal(plan.network_reference_id, '123456789012345');
  // Replayed event: nothing new.
  await s.engine.webhook(new Headers(), { id: 'WH-2', event_type: 'VAULT.PAYMENT-TOKEN.CREATED', resource: { id: 'card_tok_2', metadata: { order_id: paypalId } } });
  assert.equal(await s.audit('AUTO_RENEWAL_ENROLLED'), 1);
});

test('the token webhook arriving before the capture is recorded asks PayPal to send it again', async t => {
  const s = await setup(t);
  const created = await s.order('card');
  const paypalId = (await s.store.get(created.orderId)).paypal_id;
  await assert.rejects(s.engine.webhook(new Headers(), { id: 'WH-early', event_type: 'VAULT.PAYMENT-TOKEN.CREATED', resource: { id: 'card_tok_1', metadata: { order_id: paypalId } } }),
    e => e.code === 'PAYMENT_NOT_SETTLED' && e.status === 503);
  s.paypal.vault = { id: 'card_tok_1', status: 'APPROVED' };
  await s.engine.capture(s.user, { orderId: created.orderId });
  await s.engine.webhook(new Headers(), { id: 'WH-early', event_type: 'VAULT.PAYMENT-TOKEN.CREATED', resource: { id: 'card_tok_1', metadata: { order_id: paypalId } } });
  assert.equal((await s.db.query('SELECT count(*)::int AS n FROM resolute_payments_live.renewal_plans')).rows[0].n, 1);
});

test('Google Pay and Apple Pay: one-time payments, never saved (manual renewal), and the guest path works', async t => {
  const s = await setup(t);
  for (const method of ['google_pay', 'apple_pay']) {
    const created = await s.order(method, `user_${method.replace('_', '')}`);
    assert.equal(created.autoRenewal, undefined, method); assert.equal(s.paypal.created.at(-1).auto_renewal_offered, false);
    assert.equal((await s.engine.capture(`user_${method.replace('_', '')}`, { orderId: created.orderId })).state, 'paid');
  }
  assert.equal((await s.db.query('SELECT count(*)::int AS n FROM resolute_payments_live.renewal_plans')).rows[0].n, 0);
  // A Google Pay 3-D Secure result without a liability shift is refused like a card.
  s.paypal.walletAuth = shifted('NO');
  const refused = await s.order('google_pay', 'user_gpayRefused');
  await assert.rejects(s.engine.capture('user_gpayRefused', { orderId: refused.orderId }), /CARD_AUTHENTICATION_FAILED/);
  // Guests (no account): a card payment without saving, claimable later like today's guest orders.
  const guest = 'guest_' + 'b'.repeat(64);
  const g = await s.order('card', guest);
  assert.equal(g.claimRequired, true); assert.equal(g.autoRenewal, undefined);
  assert.equal(s.paypal.created.at(-1).guest_id, guest);
  assert.equal((await s.engine.capture(guest, { orderId: g.orderId })).state, 'paid');
  assert.equal((await s.store.get(g.orderId)).state, 'paid');
});

test('PAYER_CANNOT_PAY (cards not available for this account or currency, e.g. JPY in Sandbox): "use PayPal", never a refused try', async t => {
  const s = await setup(t);
  const real = s.paypal.create, cannot = status => { const e = new PaymentError(status === 422 ? 'PAYPAL_UNAVAILABLE' : 'PAYPAL_DECLINED', status === 422 ? 503 : 402);
    e.detail = { stage: 'POST /v2/checkout/orders', status: 422, name: 'UNPROCESSABLE_ENTITY', issue: 'PAYER_CANNOT_PAY' }; return e; };
  s.paypal.create = async order => { if (order.quote.method === 'card') throw cannot(422); return real(order); };
  for (let i = 0; i <= DECLINED_LIMIT; i++)
    await assert.rejects(s.order('card'), e => e.code === 'CARD_UNAVAILABLE' && e.status === 409);
  assert.equal((await s.db.query(`SELECT count(*)::int AS n FROM resolute_payments_live.orders WHERE state='declined' AND quote->>'declineCode'='CARD_UNAVAILABLE'`)).rows[0].n, DECLINED_LIMIT + 1);
  assert.equal((await s.db.query(`SELECT count(*)::int AS n FROM resolute_payments_live.orders WHERE state IN ('creating','created')`)).rows[0].n, 0, 'nothing left pending');
  // The fallback: the in-page PayPal button still works for the same buyer.
  const viaPaypal = await s.order('paypal');
  assert.equal((await s.engine.capture(s.user, { orderId: viaPaypal.orderId })).state, 'paid');
  // The same answer at capture closes the order with the same code.
  s.paypal.create = real;
  const late = await s.order('card', 'user_lateCannot');
  s.paypal.capture = async () => { throw cannot(402); };
  await assert.rejects(s.engine.capture('user_lateCannot', { orderId: late.orderId }), /CARD_UNAVAILABLE/);
  assert.equal((await s.store.get(late.orderId)).state, 'declined');
});

test('an order\'s method is fixed: another method with the same request key is a conflict', async t => {
  const s = await setup(t);
  const key = randomUUID(), body = method => ({ kind: 'initial', language: 'ja', requestKey: key, consentAt: CONSENT, method });
  const first = await s.engine.create(s.user, body('card'));
  assert.equal((await s.engine.create(s.user, body('card'))).orderId, first.orderId);
  await assert.rejects(s.engine.create(s.user, body('paypal')), /IDEMPOTENCY_CONFLICT/);
  await assert.rejects(s.engine.create(s.user, { kind: 'initial', language: 'ja', requestKey: key, consentAt: CONSENT }), /IDEMPOTENCY_CONFLICT/);
  assert.equal(s.paypal.created.length, 1);
  // The PayPal record must show the method the order was made for.
  s.paypal.source = () => ({ paypal: {} });
  await assert.rejects(s.engine.capture(s.user, { orderId: first.orderId }), e => e.code === 'PAYMENT_MISMATCH');
  assert.equal(s.paypal.captures, 0);
});

test('card renewal: charged once on the renewal day as a stored credential; a decline is retried, then the plan stops', async t => {
  const s = await setup(t);
  const created = await s.order('card');
  await s.engine.capture(s.user, { orderId: created.orderId });
  const day = renewalDayStart(new Date(RENEWS).toISOString());
  s.paypal.chargeMode = ['decline'];
  s.at(day + 60000);
  let report = await s.job();
  assert.equal(report.declined, 1); assert.equal(report.charged, 0);
  assert.deepEqual(s.paypal.charges[0], { method: 'card', id: 'card_tok_1', networkReference: { id: '123456789012345', network: 'VISA', date: '1216' } });
  // Same run again: no second charge before the retry time.
  await s.job(); assert.equal(s.paypal.charges.length, 1);
  s.at(day + 86400000 + 60000);
  report = await s.job();
  assert.equal(report.charged, 1); assert.equal(s.paypal.charges.length, 2);
  const plan = (await s.db.query('SELECT * FROM resolute_payments_live.renewal_plans')).rows[0];
  assert.equal(plan.state, 'active'); assert.equal(plan.failures, 0);
  assert.ok(Date.parse(plan.next_renewal_at) > RENEWS + 300 * 86400000, 'the plan moved to the next year');
  // Next year: three declines stop the plan, and nothing else is charged.
  const next = renewalDayStart(new Date(plan.next_renewal_at).toISOString());
  s.paypal.chargeMode = ['decline', 'decline', 'decline'];
  for (const offset of [0, 86400000, 3 * 86400000]) { s.at(next + offset + 60000); await s.job(); }
  const ended = (await s.db.query('SELECT state, end_reason FROM resolute_payments_live.renewal_plans')).rows[0];
  assert.deepEqual(ended, { state: 'failed', end_reason: 'DECLINED' });
  s.at(next + 10 * 86400000); await s.job();
  assert.equal(s.paypal.charges.length, 5);
});

test('migration 032: safe twice; existing plans stay PayPal; card details only on card plans; works before it for PayPal', async t => {
  const s = await setup(t);
  await s.db.exec(read('../db/resolute/032_card_payments.sql'));
  const order = '00000000-0000-4000-8000-0000000000aa';
  await s.db.exec(`INSERT INTO resolute_payments_live.orders(id,user_id,request_key,capture_key,quote,state,created_at,expires_at)
    VALUES ('${order}','user_plan1','${randomUUID()}','${randomUUID()}','{"kind":"initial"}','paid','2026-12-16Z','2026-12-17Z')`);
  await s.db.exec(`INSERT INTO resolute_payments_live.renewal_plans(user_id,source_order_id,token_id,language,consent_at,consent_version,next_renewal_at)
    VALUES ('user_plan1','${order}','tok1','ja','2026-12-16Z','v1','2027-12-16Z')`);
  assert.equal((await s.db.query('SELECT payment_method FROM resolute_payments_live.renewal_plans')).rows[0].payment_method, 'paypal');
  await assert.rejects(s.db.exec(`UPDATE resolute_payments_live.renewal_plans SET card_last4='4242'`), /check/i);
  await assert.rejects(s.db.exec(`UPDATE resolute_payments_live.renewal_plans SET payment_method='card', card_last4='42424'`), /check/i);
  await assert.rejects(s.db.exec(`UPDATE resolute_payments_live.renewal_plans SET payment_method='bank'`), /check/i);
  await s.db.exec(`UPDATE resolute_payments_live.renewal_plans SET payment_method='card', card_brand='VISA', card_last4='4242'`);
  // Without 032 (today's database), the renewal job still reads PayPal plans: the card columns are read through to_jsonb.
  const before = await ledger({ cards: false }); t.after(() => before.db.close());
  assert.deepEqual(await before.renewals.openCharges(), []);
  // 032 refuses to run on a ledger without 025.
  const boot = new PGlite(); await boot.exec('CREATE DATABASE resolute'); const data = await boot.dumpDataDir(); await boot.close();
  const bare = new PGlite({ database: 'resolute', loadDataDir: data }); t.after(() => bare.close());
  await bare.exec(read('../db/resolute/014_payments_live.sql'));
  await assert.rejects(bare.exec(read('../db/resolute/032_card_payments.sql')), /Apply 025/);
});

test('the checkout client accepts in-page orders only with a well-formed PayPal order id and a known method', () => {
  const base = { orderId: '8c6a2eed-fe12-4167-9dab-74a5481b3314', sandbox: false, state: 'created', expiresAt: '2026-12-16T04:00:00Z', approvalUrl: null,
    quote: { kind: 'initial', language: 'ja', currency: 'JPY', value: '7980', priceClass: 'launch' } };
  assert.equal(liveOrder({ ...base, method: 'card', paypalOrderId: 'CARDORDER0001' }).method, 'card');
  assert.equal(liveOrder({ ...base, method: 'card', paypalOrderId: 'CARDORDER0001', authenticationRequired: true }).authenticationRequired, true);
  for (const patch of [{ method: 'bank', paypalOrderId: 'CARDORDER0001' }, { method: 'card', paypalOrderId: 'bad id' }, { method: 'card' },
    { method: 'card', paypalOrderId: 'CARDORDER0001', authenticationRequired: 'yes' }])
    assert.throws(() => liveOrder({ ...base, ...patch }), JSON.stringify(patch));
  assert.equal(liveOrder(base).method, undefined);
});
