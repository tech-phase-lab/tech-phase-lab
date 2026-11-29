// Tech Phase PRO card path, first period (db/tech-phase/011_card_billing.sql, services/tech-phase-billing/card-*.mjs).
// Everything runs against mocks: no PayPal call, no database outside PGlite.
import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { PGlite } from '@electric-sql/pglite';
import { sandboxConfig, createPaypal, cardUnit, offer } from '../services/tech-phase-billing/paypal.mjs';
import { cardPeriod, cardAuthentication, cardOrderOutcome, monthlyBoundary } from '../services/tech-phase-billing/settlement.mjs';
import { billingStore } from '../services/tech-phase-billing/store.mjs';
import { cardStore, FIRST_ATTEMPTS_PER_DAY } from '../services/tech-phase-billing/card-store.mjs';
import { cardCheckoutService, cardCurrencies, contractReconciler } from '../services/tech-phase-billing/card-checkout.mjs';
import { checkoutService } from '../services/tech-phase-billing/checkout.mjs';
import { cardInput } from '../services/tech-phase-billing/card-http.mjs';
import { sandboxHandler } from '../services/tech-phase-billing/http.mjs';
import { billingGateway } from '../services/tech-phase-billing/transport.mjs';
import { liveGateway } from '../services/tech-phase-billing/live-transport.mjs';
import { liveHandler } from '../services/tech-phase-billing/live-http.mjs';
import { proPageAllowed } from '../lib/membership/pro-access.ts';
import { OWNER_ACCOUNT_ID, PRODUCTION_OWNER_ACCOUNT_ID, isOwnerAccount } from '../lib/membership/entitlements.ts';

const migration = name => readFileSync(new URL('../db/tech-phase/' + name, import.meta.url), 'utf8');
const SANDBOX = ['001_billing_sandbox.sql', '002_paid_periods_sandbox.sql', '003_provider_billing_clock.sql', '004_dispute_holds_sandbox.sql', '008_yearly_plans.sql', '010_terms_consent.sql'];
const LIVE = ['005_billing_live.sql', '006_live_recovery.sql', '007_billing_security.sql', '008_yearly_plans.sql', '010_terms_consent.sql'];
// Real time: the ledger's own created_at defaults use the database clock.
const T0 = Math.ceil(Date.now() / 1000) * 1000 + 1000;
const CONSENT = new Date(T0 - 60000).toISOString();
const env = () => ({ TECH_PHASE_PAYPAL_ENV: 'sandbox', TECH_PHASE_PAYPAL_CLIENT_ID: 'fixture-client', TECH_PHASE_PAYPAL_CLIENT_SECRET: 'fixture-secret',
  TECH_PHASE_PAYPAL_WEBHOOK_ID: 'WH-fixture', TECH_PHASE_PAYPAL_PLAN_JPY: 'P-' + 'J'.repeat(24), TECH_PHASE_PAYPAL_PLAN_USD: 'P-' + 'U'.repeat(24) });

export async function database(mode, work) {
  const db = new PGlite();
  try {
    if (mode === 'live') await db.exec('CREATE ROLE tech_phase_billing_live_writer');
    for (const name of mode === 'live' ? LIVE : SANDBOX) await db.exec(migration(name));
    await db.exec(migration('011_card_billing.sql')); await db.exec(migration('011_card_billing.sql')); // idempotent
    const pool = { query: (...a) => db.query(...a), connect: async () => ({ query: (...a) => db.query(...a), release() {} }) };
    await work({ db, store: billingStore(pool, mode), cards: cardStore(pool, mode) });
  } finally { await db.close(); }
}

/** A PayPal Orders v2 double: orders created by createCardOrder, 3-D Secure set by the test, capture by key. */
const view = o => { const copy = structuredClone({ ...o, local: undefined }); delete copy.local; return copy; };
const refusal = () => { const e = Error('PAYPAL_DECLINED'); e.detail = { stage: 'request', status: 422, issue: 'PAYER_CANNOT_PAY' }; return e; };
let orderNumber = 0;
export function fakePaypal({ liability = 'POSSIBLE', capture = 'COMPLETED', vault = 'VAULTED', clock = () => T0, refuse = [] } = {}) {
  const orders = new Map(), calls = [], captureKeys = new Map();
  const api = {
    environment: 'sandbox', calls, orders,
    cardClientId: () => 'fixture-client',
    async createCardOrder(order) {
      calls.push(['create', order.id]);
      if (refuse.includes(order.currency)) throw refusal();
      const id = 'ORDER' + String(++orderNumber).padStart(6, '0');
      orders.set(id, { id, intent: 'CAPTURE', status: 'CREATED', purchase_units: [{ ...cardUnit(order) }], local: order });
      return { id, status: 'CREATED' };
    },
    /** What the browser's card fields do: attach the card and run 3-D Secure. */
    approve(id, shift = liability) {
      const o = orders.get(id); o.status = 'APPROVED';
      o.payment_source = { card: { brand: 'VISA', last_digits: '4242', expiry: '2030-12', authentication_result: { liability_shift: shift } } };
    },
    async getOrder(id) { calls.push(['get', id]); const o = orders.get(id); if (!o) throw Error('PAYPAL_RESOURCE_NOT_FOUND'); return view(o); },
    async captureOrder(id, key) {
      calls.push(['capture', id, key]);
      const o = orders.get(id);
      if (captureKeys.has(id) && captureKeys.get(id) !== key) throw Error('second capture key');
      captureKeys.set(id, key);
      if (capture === 'PAYER_CANNOT_PAY') throw refusal();
      if (capture === 'DECLINE_422') { const e = Error('PAYPAL_DECLINED'); e.detail = { stage: 'request', status: 422, issue: 'INSTRUMENT_DECLINED' }; throw e; }
      if (capture === 'TIMEOUT') { complete(o, 'COMPLETED'); throw Error('PAYPAL_UNAVAILABLE'); }
      complete(o, capture);
      return view(o);
    },
  };
  function complete(o, status) {
    const unit = o.purchase_units[0];
    o.status = status === 'COMPLETED' ? 'COMPLETED' : o.status;
    unit.payments = { captures: [{ id: 'CAP' + o.id, status, amount: unit.amount, custom_id: unit.custom_id, create_time: new Date(clock()).toISOString(),
      network_transaction_reference: { id: '123456789012345', date: '1216', network: 'VISA' } }] };
    o.payment_source.card.attributes = vault ? { vault: { id: 'tok_' + o.id, status: vault, customer: { id: 'cust_1' } } } : undefined;
  }
  return api;
}
const service = (store, cards, paypal, { enabled = true, clock = () => T0 } = {}) =>
  cardCheckoutService({ store, cards, paypal, termsVersion: 'sandbox-v1', enabled: () => enabled, now: clock });

test('migration 011: idempotent on sandbox and live, existing rows stay PayPal Subscriptions, card rows never carry a Subscriptions id', async () => {
  for (const mode of ['sandbox', 'live']) await database(mode, async ({ db, store }) => {
    const S = `tech_phase_billing_${mode}`;
    const row = await store.reserve('user_wallet', 'JPY', 'v1', 'month', CONSENT);
    assert.equal((await db.query(`SELECT kind FROM ${S}.subscriptions WHERE id=$1`, [row.id])).rows[0].kind, 'paypal_subscription');
    await assert.rejects(db.query(`INSERT INTO ${S}.subscriptions(id,user_id,currency,minor,terms_version,kind,paypal_id) VALUES (gen_random_uuid(),'user_x','JPY',2980,'v1','card','I-ABCDEFGHIJ')`));
    await assert.rejects(db.query(`INSERT INTO ${S}.subscriptions(id,user_id,currency,minor,terms_version,kind) VALUES (gen_random_uuid(),'user_x','JPY',2980,'v1','other')`));
    const tables = (await db.query(`SELECT tablename FROM pg_tables WHERE schemaname=$1 AND tablename LIKE 'card_%' ORDER BY 1`, [S])).rows.map(r => r.tablename);
    assert.deepEqual(tables, ['card_contracts', 'card_notices', 'card_orders']);
    if (mode === 'live') {
      const grants = (await db.query(`SELECT table_name, string_agg(privilege_type, ',' ORDER BY privilege_type) AS p FROM information_schema.role_table_grants
        WHERE grantee='tech_phase_billing_live_writer' AND table_name LIKE 'card_%' GROUP BY 1 ORDER BY 1`)).rows;
      assert.deepEqual(grants.map(g => g.p), ['INSERT,SELECT,UPDATE', 'INSERT,SELECT,UPDATE', 'INSERT,SELECT,UPDATE']); // never DELETE
    }
  });
});

test('PayPal card requests: 3-D Secure always, save on success, CIT FIRST; renewal MIT SUBSEQUENT with the network reference and no CVV', async () => {
  const calls = [];
  const replies = [];
  const api = createPaypal(sandboxConfig(env()), async (url, options) => {
    calls.push({ url, options });
    if (url.endsWith('/v1/oauth2/token')) return Response.json({ access_token: 'fixture-token', expires_in: 300 });
    return replies.shift()();
  });
  const order = { id: '00000000-0000-4000-8000-0000000000a1', purpose: 'first', currency: 'JPY', minor: 29800 };
  replies.push(() => Response.json({ id: 'ORDER0000001', status: 'CREATED' }));
  assert.deepEqual(await api.createCardOrder({ ...order, amount: '1', currency: 'JPY' }), { id: 'ORDER0000001', status: 'CREATED' });
  const create = calls.at(-1), body = JSON.parse(create.options.body);
  assert.equal(create.options.headers['PayPal-Request-Id'], order.id);
  assert.deepEqual(body.payment_source.card.attributes, { verification: { method: 'SCA_ALWAYS' }, vault: { store_in_vault: 'ON_SUCCESS' } });
  assert.deepEqual(body.payment_source.card.stored_credential, { payment_initiator: 'CUSTOMER', payment_type: 'RECURRING', usage: 'FIRST' });
  assert.deepEqual(body.purchase_units[0].amount, { currency_code: 'JPY', value: '29800', breakdown: { item_total: { currency_code: 'JPY', value: '29800' } } });
  assert.equal(body.purchase_units[0].custom_id, order.id);
  assert.equal(body.payment_source.card.number, undefined);
  // 422 on capture: a decline with only PayPal's issue code, never the body
  replies.push(() => Response.json({ name: 'UNPROCESSABLE_ENTITY', details: [{ issue: 'INSTRUMENT_DECLINED', description: 'payer name here' }] }, { status: 422 }));
  const declined = await api.captureOrder('ORDER0000001', '00000000-0000-4000-8000-0000000000c1').catch(e => e);
  assert.equal(declined.message, 'PAYPAL_DECLINED'); assert.deepEqual({ ...declined.detail }, { stage: 'request', status: 422, issue: 'INSTRUMENT_DECLINED' });
  assert.equal(calls.at(-1).options.headers['PayPal-Request-Id'], '00000000-0000-4000-8000-0000000000c1');
  // 5xx on capture: unknown, not a decline
  replies.push(() => new Response('{}', { status: 503, headers: { 'content-type': 'application/json' } }));
  assert.equal((await api.captureOrder('ORDER0000001', '00000000-0000-4000-8000-0000000000c1').catch(e => e)).message, 'PAYPAL_UNAVAILABLE');
  // renewal
  replies.push(() => Response.json({ id: 'ORDER0000002', status: 'COMPLETED' }));
  await api.chargeVault({ id: '00000000-0000-4000-8000-0000000000a2', purpose: 'renewal', currency: 'USD', minor: 2000 },
    { vault_id: 'tok_ABC', network_reference_id: '123456789012345', network_reference_date: '1216', network: 'VISA' });
  const renewal = JSON.parse(calls.at(-1).options.body);
  assert.deepEqual(renewal.payment_source, { card: { vault_id: 'tok_ABC', stored_credential: { payment_initiator: 'MERCHANT', payment_type: 'RECURRING', usage: 'SUBSEQUENT',
    previous_network_transaction_reference: { id: '123456789012345', date: '1216', network: 'VISA' } } } });
  assert.equal(calls.at(-1).options.headers['PayPal-Request-Id'], '00000000-0000-4000-8000-0000000000a2');
  assert.equal(renewal.purchase_units[0].amount.value, '20.00');
  // a decline on a renewal charge is final; a first order can never be charged as a renewal (or vice versa)
  replies.push(() => Response.json({ details: [{ issue: 'TRANSACTION_REFUSED' }] }, { status: 422 }));
  assert.equal((await api.chargeVault({ id: '00000000-0000-4000-8000-0000000000a3', purpose: 'renewal', currency: 'USD', minor: 2000 }, { vault_id: 'tok_ABC' }).catch(e => e)).detail.issue, 'TRANSACTION_REFUSED');
  await assert.rejects(api.chargeVault(order, { vault_id: 'tok_ABC' }), /INVALID_ORDER/);
  await assert.rejects(api.createCardOrder({ ...order, purpose: 'renewal' }), /INVALID_ORDER/);
  // token deletion: 204 and 404 both end the saved card
  replies.push(() => new Response(null, { status: 204 }));
  assert.equal(await api.deletePaymentToken('tok_ABC'), 'deleted'); assert.equal(calls.at(-1).options.method, 'DELETE');
  assert.match(calls.at(-1).url, /\/v3\/vault\/payment-tokens\/tok_ABC$/);
  replies.push(() => new Response('{}', { status: 404, headers: { 'content-type': 'application/json' } }));
  assert.equal(await api.deletePaymentToken('tok_ABC'), 'already-deleted');
  await assert.rejects(api.deletePaymentToken('../x'), /INVALID_TOKEN/);
  await assert.rejects(api.getOrder('bad id'), /INVALID_ORDER/);
  assert.equal(api.cardClientId(), 'fixture-client');
});

test('card periods: monthly and yearly from the original anchor in JPY and USD', () => {
  assert.deepEqual(cardPeriod('2027-01-31T10:00:00.000Z', 0, 'month'), { periodStart: '2027-01-31T10:00:00.000Z', periodEnd: '2027-02-28T10:00:00.000Z' });
  assert.deepEqual(cardPeriod('2027-01-31T10:00:00.000Z', 1, 'month'), { periodStart: '2027-02-28T10:00:00.000Z', periodEnd: '2027-03-31T10:00:00.000Z' });
  assert.deepEqual(cardPeriod('2028-02-29T00:00:00.000Z', 1, 'year'), { periodStart: '2029-02-28T00:00:00.000Z', periodEnd: '2030-02-28T00:00:00.000Z' });
  assert.equal(cardPeriod('2028-02-29T00:00:00.000Z', 4, 'year').periodStart, '2032-02-29T00:00:00.000Z');
  for (let i = 0; i < 24; i++) { const p = cardPeriod('2026-12-16T03:00:00.000Z', i, 'month'); assert.equal(p.periodEnd, monthlyBoundary('2026-12-16T03:00:00.000Z', i + 1)); }
  assert.throws(() => cardPeriod('2027-01-01T00:00:00Z', -1, 'month'), /SETTLEMENT_REVIEW_REQUIRED/);
  assert.throws(() => cardPeriod('2027-01-01T00:00:00Z', 0, 'week'), /SETTLEMENT_REVIEW_REQUIRED/);
  for (const shift of ['YES', 'POSSIBLE']) assert.equal(cardAuthentication({ payment_source: { card: { authentication_result: { liability_shift: shift } } } }), 'passed');
  for (const shift of ['NO', 'UNKNOWN', undefined]) assert.equal(cardAuthentication({ payment_source: { card: { authentication_result: { liability_shift: shift } } } }), 'failed');
  assert.equal(cardAuthentication({}), 'failed');
});

test('card order outcome rejects anything that is not exactly our order and price', () => {
  const local = { id: '00000000-0000-4000-8000-0000000000a1', paypal_order_id: 'ORDER0000001', currency: 'USD', minor: 2000, created_at: new Date(T0 - 60000).toISOString() };
  const remote = () => ({ id: 'ORDER0000001', intent: 'CAPTURE', status: 'COMPLETED', payment_source: { card: { brand: 'VISA', last_digits: '4242', expiry: '2030-12', name: 'Payer Name',
    attributes: { vault: { id: 'tok_1', status: 'VAULTED', customer: { id: 'cust_1' } } } } },
    purchase_units: [{ custom_id: local.id, amount: { currency_code: 'USD', value: '20.00' }, payments: { captures: [{ id: 'CAP1', status: 'COMPLETED', custom_id: local.id,
      amount: { currency_code: 'USD', value: '20.00' }, create_time: new Date(T0).toISOString(), network_transaction_reference: { id: 'NTR1', date: '1216', network: 'VISA' } }] } }] });
  const ok = cardOrderOutcome(local, remote(), T0);
  assert.equal(ok.state, 'paid'); assert.equal(ok.captureId, 'CAP1'); assert.deepEqual(ok.card, { brand: 'VISA', last4: '4242', expiry: '2030-12' });
  assert.equal(JSON.stringify(ok).includes('Payer Name'), false);
  const changes = [r => r.id = 'ORDER0000009', r => r.intent = 'AUTHORIZE', r => r.purchase_units.push(r.purchase_units[0]),
    r => r.purchase_units[0].amount.value = '2.00', r => r.purchase_units[0].payments.captures[0].amount.value = '19.99',
    r => r.purchase_units[0].payments.captures[0].amount.currency_code = 'JPY', r => r.purchase_units[0].custom_id = 'someone-else',
    r => r.purchase_units[0].payments.captures.push({ id: 'CAP2' }), r => r.purchase_units[0].payments.captures[0].id = 'bad id!',
    r => r.purchase_units[0].payments.captures[0].create_time = new Date(T0 + 3600000).toISOString(), r => r.purchase_units[0].payments.captures[0].status = 'WEIRD'];
  for (const change of changes) { const r = remote(); change(r); assert.throws(() => cardOrderOutcome(local, r, T0), /SETTLEMENT_REVIEW_REQUIRED/, String(change)); }
  const pending = remote(); pending.purchase_units[0].payments.captures[0].status = 'PENDING'; assert.equal(cardOrderOutcome(local, pending, T0).state, 'pending');
  const declined = remote(); declined.purchase_units[0].payments.captures[0].status = 'DECLINED'; assert.equal(cardOrderOutcome(local, declined, T0).state, 'declined');
  const refunded = remote(); refunded.purchase_units[0].payments.captures[0].status = 'REFUNDED'; assert.equal(cardOrderOutcome(local, refunded, T0).state, 'adverse');
  const approved = remote(); approved.status = 'APPROVED'; delete approved.purchase_units[0].payments; assert.deepEqual(cardOrderOutcome(local, approved, T0), { state: 'not-captured', status: 'APPROVED' });
});

test('first period: JPY/USD x monthly/yearly capture after 3-D Secure, record the payment, grant exactly one period and save the card', async () => {
  for (const [currency, period] of [['JPY', 'month'], ['JPY', 'year'], ['USD', 'month'], ['USD', 'year']]) await database('sandbox', async ({ db, store, cards }) => {
    const paypal = fakePaypal(), svc = service(store, cards, paypal), user = 'user_' + currency + period;
    const started = await svc.start(user, currency, 'sandbox-v1', period, CONSENT);
    assert.match(started.orderId, /^ORDER/);
    paypal.approve(started.orderId);
    const result = await svc.capture(user, started.id, started.orderId);
    const months = period === 'year' ? 12 : 1;
    assert.deepEqual(result, { status: 'verified', environment: 'sandbox', plan: 'pro', proExpiresAt: monthlyBoundary(new Date(T0).toISOString(), months) });
    const payment = (await db.query('SELECT * FROM tech_phase_billing_sandbox.payments')).rows;
    assert.equal(payment.length, 1); assert.equal(payment[0].minor, offer(currency, period).minor); assert.equal(payment[0].transaction_id, 'CAP' + started.orderId);
    const contract = await cards.contract(started.id);
    assert.equal(contract.state, 'active'); assert.equal(contract.vault_id, 'tok_' + started.orderId); assert.equal(contract.last4, '4242'); assert.equal(contract.brand, 'VISA');
    assert.equal(contract.network_reference_id, '123456789012345'); assert.equal(contract.periods_paid, 1);
    assert.equal(contract.current_period_end, monthlyBoundary(new Date(T0).toISOString(), months));
    const summary = await store.summary(user, T0 + 1000);
    assert.equal(summary.plan, 'pro'); assert.equal(summary.subscription.kind, 'card'); assert.equal(summary.subscription.state, 'active'); assert.equal(summary.subscription.period, period);
    // a second press, another tab or a retry never captures again
    assert.equal((await svc.capture(user, started.id, started.orderId)).status, 'verified');
    assert.equal(paypal.calls.filter(c => c[0] === 'capture').length, 1);
    // another member cannot touch this order
    await assert.rejects(svc.capture('user_other', started.id, started.orderId), /SUBSCRIPTION_NOT_FOUND/);
    // a paid card contract blocks a second checkout of either type
    await assert.rejects(svc.start(user, currency, 'sandbox-v1', period, CONSENT), /EXISTING_SUBSCRIPTION/);
    const wallet = checkoutService({ store, cards, paypal: { create: async () => assert.fail('no PayPal subscription') }, termsVersion: 'sandbox-v1', now: () => Date.now() });
    await assert.rejects(wallet.start(user, currency, 'sandbox-v1', period, CONSENT), /EXISTING_SUBSCRIPTION/);
  });
});

test('3-D Secure without a liability shift never captures; the member can try again with a new order', async () => database('sandbox', async ({ db, store, cards }) => {
  const paypal = fakePaypal(), svc = service(store, cards, paypal);
  for (const shift of ['NO', 'UNKNOWN']) {
    const s = await svc.start('user_a', 'JPY', 'sandbox-v1', 'month', CONSENT);
    paypal.approve(s.orderId, shift);
    assert.equal((await svc.capture('user_a', s.id, s.orderId)).status, 'authentication-failed');
    assert.equal((await svc.capture('user_a', s.id, s.orderId)).status, 'authentication-failed');
  }
  assert.equal(paypal.calls.filter(c => c[0] === 'capture').length, 0);
  // an order the card fields never approved is not captured either
  const unapproved = await svc.start('user_a', 'JPY', 'sandbox-v1', 'month', CONSENT);
  assert.equal((await svc.capture('user_a', unapproved.id, unapproved.orderId)).status, 'authentication-failed');
  // an order left behind when the member starts again (another tab) can no longer be captured through us
  const left = await svc.start('user_a', 'JPY', 'sandbox-v1', 'month', CONSENT);
  const again = await svc.start('user_a', 'JPY', 'sandbox-v1', 'month', CONSENT);
  paypal.approve(left.orderId, 'YES');
  await assert.rejects(svc.capture('user_a', left.id, left.orderId), /CARD_ORDER_CLOSED/);
  paypal.approve(again.orderId, 'YES');
  assert.equal((await svc.capture('user_a', again.id, again.orderId)).status, 'verified');
  assert.equal(again.id, unapproved.id); // the same contract row
  assert.equal((await db.query('SELECT count(*)::int AS n FROM tech_phase_billing_sandbox.payments')).rows[0].n, 1);
  assert.equal(paypal.calls.filter(c => c[0] === 'capture').length, 1);
}));

test('declined capture: nothing recorded, retry succeeds; a lost capture answer is re-read, never captured with another key', async () => database('sandbox', async ({ db, store, cards }) => {
  const declining = fakePaypal({ capture: 'DECLINE_422' }), svc = service(store, cards, declining);
  const s = await svc.start('user_b', 'USD', 'sandbox-v1', 'month', CONSENT);
  declining.approve(s.orderId);
  assert.equal((await svc.capture('user_b', s.id, s.orderId)).status, 'declined');
  assert.equal((await cards.firstOrder('user_b', s.id, s.orderId)).failure, 'INSTRUMENT_DECLINED');
  assert.equal((await db.query('SELECT count(*)::int AS n FROM tech_phase_billing_sandbox.payments')).rows[0].n, 0);
  assert.equal((await store.summary('user_b', T0)).plan, 'free');
  const lost = fakePaypal({ capture: 'TIMEOUT' }), svc2 = service(store, cards, lost);
  const t = await svc2.start('user_b', 'USD', 'sandbox-v1', 'month', CONSENT);
  lost.approve(t.orderId);
  assert.equal((await svc2.capture('user_b', t.id, t.orderId)).status, 'verified'); // read back: PayPal had captured
  assert.equal(lost.calls.filter(c => c[0] === 'capture').length, 1);
  assert.equal((await svc2.capture('user_b', t.id, t.orderId)).status, 'verified');
  assert.equal(lost.calls.filter(c => c[0] === 'capture').length, 1);
}));

test('pending capture waits; reconcile settles it once PayPal completes; held or mismatched answers go to review without access', async () => database('sandbox', async ({ store, cards }) => {
  const paypal = fakePaypal({ capture: 'PENDING' }), svc = service(store, cards, paypal);
  const reconcile = contractReconciler({ store, reconciliation: { reconcile: async () => assert.fail('not a Subscriptions row') }, card: svc });
  const s = await svc.start('user_c', 'JPY', 'sandbox-v1', 'year', CONSENT);
  paypal.approve(s.orderId);
  assert.equal((await svc.capture('user_c', s.id, s.orderId)).status, 'payment-pending');
  assert.equal((await reconcile('user_c', s.id)).status, 'payment-pending');
  // PayPal clears the payment
  const order = paypal.orders.get(s.orderId); order.status = 'COMPLETED'; order.purchase_units[0].payments.captures[0].status = 'COMPLETED';
  const done = await reconcile('user_c', s.id);
  assert.equal(done.status, 'verified'); assert.equal(done.plan, 'pro');
  assert.equal(paypal.calls.filter(c => c[0] === 'capture').length, 1);
  // a provider answer that does not match our order: review, no access
  const bad = fakePaypal(), svc3 = service(store, cards, bad);
  const m = await svc3.start('user_d', 'JPY', 'sandbox-v1', 'month', CONSENT);
  bad.approve(m.orderId);
  bad.orders.get(m.orderId).purchase_units[0].amount = { currency_code: 'JPY', value: '1' };
  assert.equal((await svc3.capture('user_d', m.id, m.orderId)).status, 'review-required');
  assert.equal((await store.summary('user_d', T0)).plan, 'free');
  assert.equal((await cards.contract(m.id)).state, 'review');
  assert.equal(bad.calls.filter(c => c[0] === 'capture').length, 0);
}));

test('card saving: APPROVED waits for the vault notification; no vault means one paid period and no renewal', async () => {
  await database('sandbox', async ({ store, cards }) => {
    const paypal = fakePaypal({ vault: 'APPROVED' }), svc = service(store, cards, paypal);
    const s = await svc.start('user_e', 'JPY', 'sandbox-v1', 'month', CONSENT); paypal.approve(s.orderId);
    assert.equal((await svc.capture('user_e', s.id, s.orderId)).status, 'verified');
    const c = await cards.contract(s.id); assert.equal(c.state, 'active'); assert.equal(c.vault_id, null);
  });
  await database('sandbox', async ({ store, cards }) => {
    const paypal = fakePaypal({ vault: null }), svc = service(store, cards, paypal);
    const s = await svc.start('user_f', 'JPY', 'sandbox-v1', 'month', CONSENT); paypal.approve(s.orderId);
    const r = await svc.capture('user_f', s.id, s.orderId);
    assert.equal(r.status, 'verified'); assert.equal(r.plan, 'pro');
    const c = await cards.contract(s.id); assert.equal(c.state, 'stopped'); assert.equal(c.end_reason, 'NOT_VAULTED');
    assert.equal((await store.get('user_f', s.id)).state, 'cancelled'); // renewal stopped; access until the period ends
  });
});

test('switching: currency or period before any payment, card <-> PayPal, rate limit; an open PayPal checkout keeps priority', async () => database('sandbox', async ({ db, store, cards }) => {
  const paypal = fakePaypal(), svc = service(store, cards, paypal);
  const first = await svc.start('user_g', 'JPY', 'sandbox-v1', 'month', CONSENT);
  const second = await svc.start('user_g', 'USD', 'sandbox-v1', 'year', CONSENT);
  assert.equal(second.id, first.id);
  const row = await store.get('user_g', first.id); assert.equal(row.currency, 'USD'); assert.equal(row.minor, 20000);
  paypal.approve(second.orderId);
  assert.equal((await svc.capture('user_g', second.id, second.orderId)).status, 'verified');
  assert.equal((await db.query('SELECT minor FROM tech_phase_billing_sandbox.payments')).rows[0].minor, 20000);
  // an unpaid card checkout gives way to PayPal
  await svc.start('user_h', 'JPY', 'sandbox-v1', 'month', CONSENT);
  let created = 0;
  const wallet = checkoutService({ store, cards, termsVersion: 'sandbox-v1', now: () => Date.now(),
    paypal: { create: async ({ id }) => { created++; return { id: 'I-ABCDEFGHIJKL', approvalUrl: 'https://www.sandbox.paypal.com/webapps/billing/subscriptions?ba_token=BA-ABCDEFGHIJKL', local: id }; } } });
  const w = await wallet.start('user_h', 'USD', 'sandbox-v1', 'month', CONSENT);
  assert.equal(created, 1); assert.equal((await store.get('user_h', w.id)).kind, 'paypal_subscription');
  // and an open PayPal checkout keeps the member there
  await assert.rejects(svc.start('user_h', 'JPY', 'sandbox-v1', 'month', CONSENT), /EXISTING_SUBSCRIPTION/);
  // too many first-period attempts in a day
  for (let i = 0; i < FIRST_ATTEMPTS_PER_DAY; i++) await svc.start('user_i', 'JPY', 'sandbox-v1', 'month', CONSENT);
  await assert.rejects(svc.start('user_i', 'JPY', 'sandbox-v1', 'month', CONSENT), /RATE_LIMITED/);
  assert.equal((await service(store, cards, paypal, { clock: () => T0 + 86400001 }).start('user_i', 'JPY', 'sandbox-v1', 'month', CONSENT)).id.length, 36);
  // terms and consent are required like the PayPal checkout
  await assert.rejects(svc.start('user_j', 'JPY', 'old', 'month', CONSENT), /TERMS_REQUIRED/);
  await assert.rejects(svc.start('user_j', 'JPY', 'sandbox-v1', 'month', 'yesterday'), /CONSENT_REQUIRED/);
  await assert.rejects(svc.start('user_j', 'EUR', 'sandbox-v1', 'month', CONSENT), /INVALID_OFFER/);
}));

test('PAYER_CANNOT_PAY (JPY cards in the Japanese Sandbox) answers card-currency-unavailable so the browser offers PayPal; USD still works', async () => database('sandbox', async ({ db, store, cards }) => {
  const paypal = fakePaypal({ refuse: ['JPY'] }), svc = service(store, cards, paypal);
  await assert.rejects(svc.start('user_k', 'JPY', 'sandbox-v1', 'month', CONSENT), /CARD_CURRENCY_UNAVAILABLE/);
  const failed = (await db.query("SELECT state,failure FROM tech_phase_billing_sandbox.card_orders")).rows;
  assert.deepEqual(failed, [{ state: 'abandoned', failure: 'PAYER_CANNOT_PAY' }]);
  // nothing moved, so PayPal Subscriptions is open for this member at once
  const wallet = checkoutService({ store, cards, termsVersion: 'sandbox-v1', now: () => Date.now(),
    paypal: { create: async () => ({ id: 'I-ABCDEFGHIJKM', approvalUrl: 'https://www.sandbox.paypal.com/webapps/billing/subscriptions?ba_token=BA-ABCDEFGHIJKL' }) } });
  assert.match((await wallet.start('user_k', 'JPY', 'sandbox-v1', 'month', CONSENT)).approvalUrl, /sandbox\.paypal\.com/);
  // USD for another member completes
  const s = await svc.start('user_l', 'USD', 'sandbox-v1', 'month', CONSENT); paypal.approve(s.orderId);
  assert.equal((await svc.capture('user_l', s.id, s.orderId)).status, 'verified');
  // refused at capture time instead: same answer, nothing recorded
  const late = fakePaypal({ capture: 'PAYER_CANNOT_PAY' }), svc2 = service(store, cards, late);
  const t = await svc2.start('user_m', 'JPY', 'sandbox-v1', 'year', CONSENT); late.approve(t.orderId);
  assert.equal((await svc2.capture('user_m', t.id, t.orderId)).status, 'card-currency-unavailable');
  assert.equal((await svc2.capture('user_m', t.id, t.orderId)).status, 'card-currency-unavailable');
  assert.equal((await store.summary('user_m', T0)).plan, 'free');
  // the owner can switch a currency off without a deploy
  const usdOnly = cardCheckoutService({ store, cards, paypal, termsVersion: 'sandbox-v1', enabled: () => true, currencies: () => ['USD'], now: () => T0 });
  assert.deepEqual(usdOnly.config(), { enabled: true, environment: 'sandbox', clientId: 'fixture-client', currencies: ['USD'] });
  await assert.rejects(usdOnly.start('user_n', 'JPY', 'sandbox-v1', 'month', CONSENT), /CARD_CURRENCY_UNAVAILABLE/);
  assert.equal(paypal.calls.filter(c => c[0] === 'create').length, 2);
}));

test('card currencies: default both, narrowed by TECH_PHASE_CARD_CURRENCIES, nothing on an invalid value', () => {
  assert.deepEqual(cardCurrencies({}), ['JPY', 'USD']);
  assert.deepEqual(cardCurrencies({ TECH_PHASE_CARD_CURRENCIES: 'USD' }), ['USD']);
  assert.deepEqual(cardCurrencies({ TECH_PHASE_CARD_CURRENCIES: 'USD, JPY' }), ['JPY', 'USD']);
  for (const bad of ['EUR', 'USD,USD', 'usd', 'JPY,USD,EUR']) assert.deepEqual(cardCurrencies({ TECH_PHASE_CARD_CURRENCIES: bad }), []);
});

test('flag off: no card action reaches the service; PayPal Subscriptions actions are unchanged', async () => {
  const ownerId = 'user_owner1';
  const base = { VERCEL_ENV: 'preview', TECH_PHASE_BILLING_SANDBOX_ENABLED: 'true', TECH_PHASE_PAYPAL_ENV: 'sandbox' };
  let calls = 0;
  const services = async () => { calls++; return { card: { config: () => ({ enabled: true, clientId: 'fixture-client', environment: 'sandbox' }),
    start: async () => ({ id: '00000000-0000-4000-8000-000000000001', orderId: 'ORDER0000001' }), capture: async () => ({ status: 'verified' }) },
    store: { summary: async () => ({ environment: 'sandbox', plan: 'free', proExpiresAt: null, subscription: null }) } }; };
  const origin = 'https://fixture.example';
  const post = (action, body) => new Request(`${origin}/x/${action}`, { method: 'POST', headers: { origin, 'content-type': 'application/json' }, body: JSON.stringify(body) });
  const createBody = { currency: 'JPY', acceptedTerms: 'sandbox-v1', consentAt: CONSENT, period: 'year' };
  const off = sandboxHandler({ env: base, ownerId, services, identity: async () => ownerId });
  assert.deepEqual(await (await off(new Request(origin + '/x/card-config'), 'card-config')).json(), { enabled: false });
  assert.equal((await off(post('card-create', createBody), 'card-create')).status, 503);
  assert.equal((await off(post('card-capture', { id: '00000000-0000-4000-8000-000000000001', orderId: 'ORDER0000001' }), 'card-capture')).status, 503);
  assert.equal(calls, 0);
  assert.equal((await off(new Request(origin + '/x/status'), 'status')).status, 200);
  // flag on: the owner (sandbox cohort) can use it; strangers cannot; input is exact
  const on = sandboxHandler({ env: { ...base, TECH_PHASE_CARD_BILLING_ENABLED: 'true' }, ownerId, services, identity: async () => ownerId });
  assert.deepEqual(await (await on(new Request(origin + '/x/card-config'), 'card-config')).json(), { enabled: true, clientId: 'fixture-client', environment: 'sandbox' });
  assert.equal((await on(post('card-create', createBody), 'card-create')).status, 200);
  assert.equal((await on(post('card-create', { ...createBody, amount: '1' }), 'card-create')).status, 400);
  assert.equal((await on(new Request(origin + '/x/card-create', { method: 'GET' }), 'card-create')).status, 405);
  assert.equal((await on(post('card-capture', { id: 'x', orderId: 'ORDER0000001' }), 'card-capture')).status, 400);
  const stranger = sandboxHandler({ env: { ...base, TECH_PHASE_CARD_BILLING_ENABLED: 'true' }, ownerId, services, identity: async () => 'user_stranger' });
  assert.equal((await stranger(post('card-create', createBody), 'card-create')).status, 403);
  // the Vercel gateways refuse before contacting the billing service
  const fetcher = async () => assert.fail('no upstream call while the card flag is off');
  const gateway = billingGateway({ env: base, ownerId, identity: async () => ownerId, fetcher });
  assert.deepEqual(await (await gateway(new Request(origin + '/api/research/billing/sandbox/card-config'), 'card-config')).json(), { enabled: false });
  assert.equal((await gateway(post('card-create', createBody), 'card-create')).status, 503);
  const live = liveGateway({ env: { VERCEL_ENV: 'production', TECH_PHASE_PAYPAL_ENV: 'live', TECH_PHASE_BILLING_LIVE_ENABLED: 'true' }, identity: async () => 'user_member', fetcher });
  assert.deepEqual(await (await live(new Request(origin + '/api/research/billing/live/card-config'), 'card-config')).json(), { enabled: false });
  assert.equal((await live(post('card-capture', {}), 'card-capture')).status, 503);
  // live handler: sales off means card off, even with the card flag on
  const liveEnv = { VERCEL_ENV: 'production', TECH_PHASE_PAYPAL_ENV: 'live', TECH_PHASE_BILLING_LIVE_ENABLED: 'true', TECH_PHASE_CARD_BILLING_ENABLED: 'true', TECH_PHASE_BILLING_LIVE_ORIGIN: origin };
  const liveOff = liveHandler({ env: liveEnv, services, identity: async () => 'user_member' });
  assert.deepEqual(await (await liveOff(new Request(origin + '/live/card-config'), 'card-config')).json(), { enabled: false });
  assert.equal((await liveOff(post('card-create', createBody), 'card-create')).status, 503);
  assert.equal(cardInput('card-create', { ...createBody, period: 'week' }), null);
  assert.deepEqual(cardInput('card-create', { currency: 'USD', acceptedTerms: 't', consentAt: CONSENT }), { currency: 'USD', acceptedTerms: 't', period: 'month', consentAt: CONSENT });
});

test('owner accounts keep full PRO access in every environment whatever the card flags say', () => {
  for (const flags of [{}, { TECH_PHASE_CARD_BILLING_ENABLED: 'true', TECH_PHASE_CARD_RENEWALS_ENABLED: 'true' }]) {
    const saved = { ...process.env };
    Object.assign(process.env, flags);
    try {
      for (const id of [OWNER_ACCOUNT_ID, PRODUCTION_OWNER_ACCOUNT_ID]) {
        assert.equal(isOwnerAccount(id), true);
        for (const plan of ['free', 'pro']) assert.equal(proPageAllowed({ status: 'signed-in', plan, accessExpiresAt: 0, userId: id }), true);
      }
      assert.equal(proPageAllowed({ status: 'signed-in', plan: 'free', accessExpiresAt: 0, userId: 'user_member' }), false);
    } finally { for (const key of Object.keys(flags)) if (!(key in saved)) delete process.env[key]; }
  }
});
