import test from 'node:test';
import assert from 'node:assert/strict';
import { liveHandler } from '../services/tech-phase-billing/live-http.mjs';

// Dec 8 launch audit: the first live purchases are checked from the logs. A webhook 200 said nothing about which PayPal event came
// or what it did, and a reconcile or cancel left no line at all. One allowlisted line each; never ids, members or amounts.
const env = { VERCEL_ENV: 'production', TECH_PHASE_PAYPAL_ENV: 'live', TECH_PHASE_BILLING_LIVE_ENABLED: 'true', TECH_PHASE_BILLING_LIVE_ENTITLEMENTS_ENABLED: 'true',
  TECH_PHASE_BILLING_LIVE_SALES_ENABLED: 'true', TECH_PHASE_BILLING_LIVE_WEBHOOK_ENABLED: 'true', TECH_PHASE_BILLING_LIVE_ORIGIN: 'https://techphase.app' };
const ID = '12345678-1234-4234-8234-123456789abc', SUB = 'I-ABCDEFGH1234', MEMBER = 'user_Member123';
async function capture(run) {
  const out = [], err = [], log = console.log, error = console.error;
  console.log = line => out.push(JSON.parse(line)); console.error = line => err.push(JSON.parse(line));
  try { return { response: await run(), out, err }; } finally { console.log = log; console.error = error; }
}
const hook = event => new Request('https://techphase.app/webhooks/paypal/live', { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(event) });
const post = (action, body) => new Request(`https://techphase.app/live/${action}`, { method: 'POST', headers: { origin: 'https://techphase.app', 'content-type': 'application/json' }, body: JSON.stringify(body) });

test('a PayPal notification logs its type and our outcome (and the resulting plan), nothing else', async () => {
  const handler = liveHandler({ env, identity: async () => null, services: async () => ({ webhook: async (_headers, event) =>
    event.event_type === 'PAYMENT.SALE.COMPLETED' ? { status: 'verified', environment: 'live', plan: 'pro', proExpiresAt: '2027-01-08T00:00:00.000Z' } : { status: 'ignored' } }) });
  const sale = await capture(() => handler(hook({ id: 'WH-1', event_type: 'PAYMENT.SALE.COMPLETED', resource: { billing_agreement_id: SUB, amount: { total: '2980' } } }), 'webhook'));
  assert.equal(sale.response.status, 200);
  assert.deepEqual(sale.out, [{ event: 'TECH_PHASE_PAYPAL_WEBHOOK', type: 'PAYMENT.SALE.COMPLETED', outcome: 'verified', plan: 'pro' }]);
  const other = await capture(() => handler(hook({ id: 'WH-2', event_type: '<script>' }), 'webhook'));
  assert.deepEqual(other.out, [{ event: 'TECH_PHASE_PAYPAL_WEBHOOK', type: 'OTHER', outcome: 'ignored' }]);
  for (const text of [JSON.stringify(sale.out), JSON.stringify(other.out)]) for (const secret of [SUB, 'WH-1', '2980', MEMBER]) assert.ok(!text.includes(secret));
});

test('a refused or failed notification logs the type and our code; PayPal still gets the same answer', async () => {
  const fail = code => Object.assign(new Error(code), { detail: { stage: 'request', status: 503, op: 'subscription-transactions', body: 'x' } });
  for (const [code, status] of [['INVALID_SIGNATURE', 401], ['SETTLEMENT_REVIEW_REQUIRED', 409], ['PAYPAL_UNAVAILABLE', 503]]) {
    const handler = liveHandler({ env, identity: async () => null, services: async () => ({ webhook: async () => { throw fail(code); } }) });
    const r = await capture(() => handler(hook({ id: 'WH-3', event_type: 'BILLING.SUBSCRIPTION.ACTIVATED' }), 'webhook'));
    assert.equal(r.response.status, status);
    assert.deepEqual(r.err, [{ event: 'TECH_PHASE_PAYPAL_WEBHOOK', type: 'BILLING.SUBSCRIPTION.ACTIVATED', code, stage: 'request', status: 503, op: 'subscription-transactions' }]);
  }
});

test('reconcile and cancel log their outcome or the reason they failed, without the member or the contract', async () => {
  const services = async () => ({ card: null, reconciliation: { reconcile: async () => ({ status: 'payment-pending', environment: 'live', plan: 'free', proExpiresAt: null }) },
    checkout: { cancel: async () => ({ status: 'cancelled' }) } });
  const handler = liveHandler({ env, identity: async () => MEMBER, services });
  const ok = await capture(() => handler(post('reconcile', { id: ID }), 'reconcile'));
  assert.equal(ok.response.status, 200);
  assert.deepEqual(ok.out, [{ event: 'TECH_PHASE_BILLING_ACTION', action: 'reconcile', outcome: 'payment-pending', plan: 'free' }]);
  const stop = await capture(() => handler(post('cancel', { id: ID }), 'cancel'));
  assert.deepEqual(stop.out, [{ event: 'TECH_PHASE_BILLING_ACTION', action: 'cancel', outcome: 'cancelled' }]);
  const failing = liveHandler({ env, identity: async () => MEMBER, services: async () => ({ card: null, reconciliation: { reconcile: async () => { throw new Error('SETTLEMENT_REVIEW_REQUIRED'); } } }) });
  const bad = await capture(() => failing(post('reconcile', { id: ID }), 'reconcile'));
  assert.equal(bad.response.status, 409);
  assert.deepEqual(bad.err, [{ event: 'TECH_PHASE_BILLING_ACTION', action: 'reconcile', code: 'SETTLEMENT_REVIEW_REQUIRED' }]);
  for (const r of [ok, stop, bad]) assert.ok(!JSON.stringify([...r.out, ...r.err]).includes(MEMBER) && !JSON.stringify([...r.out, ...r.err]).includes(ID));
});
