// Dec 7 (production, after release #1212 with #1205): HQ test member 03 (FREE) still read contract-unverified on the delete sheet and
// "could not confirm" on the account card. The member's monthly PayPal checkout (created Dec 6 14:19Z, never approved, nothing paid) is
// no longer known to PayPal: the authenticated subscription GET answers 404 once the approval link has lapsed. Evidence on production:
// the recovery job counted it reviewRequired=1 / failed=0 (only an approval_pending, unpaid row answered with PAYPAL_SUBSCRIPTION_NOT_FOUND
// gives that), and the account card came back as the bare unknown contract (no 'review-required' reason, so no review hold). #1205 only
// handled a PayPal answer of APPROVAL_PENDING; a 404 fell into the catch and became 'unknown'.
// Rule: a 404 for our own unapproved, unpaid, unheld checkout is the same as APPROVAL_PENDING: inside 72 hours 'checkout-pending',
// after that nothing to stop. PayPal unreachable, or a 404 for an approved / paid / held row, stays unverified.
import test from 'node:test';
import assert from 'node:assert/strict';
import {accountDeletionCheck} from '../services/tech-phase-billing/account-deletion-check.mjs';
import {accountContract} from '../services/tech-phase-billing/account-view.mjs';
import {missingCheckout} from '../services/tech-phase-billing/stale-checkout.mjs';
import {createPaypal, sandboxConfig} from '../services/tech-phase-billing/paypal.mjs';

const user = 'user_HqTest03';
const NOW = Date.parse('2026-12-07T00:00:00Z');
const at = hoursAgo => new Date(NOW - hoursAgo * 3600000).toISOString();
const notFound = () => new Error('PAYPAL_SUBSCRIPTION_NOT_FOUND');
const row = (over = {}) => ({id: 'p1', user_id: user, paypal_id: 'I-PENDING01', currency: 'JPY', minor: 2980, state: 'approval_pending',
  updated_at: at(9.7), created_at: at(9.7), provider: null, rp_first_gid: null, has_payments: false, held: false, ...over});
function fixture(rows, error = notFound(), review = false) {
  return {plans: {JPY: 'plan'}, now: () => NOW,
    store: {deletionContracts: async () => rows, summary: async () => ({proExpiresAt: null, reviewRequired: review})},
    paypal: {get: async () => { throw error; }}};
}

test('the rule: only an authenticated 404 for an unapproved, unpaid, unheld checkout', () => {
  assert.equal(missingCheckout(row(), notFound(), NOW), 'pending');
  assert.equal(missingCheckout(row({created_at: at(73)}), notFound(), NOW), 'abandoned');
  assert.equal(missingCheckout(row({state: 'creating'}), notFound(), NOW), 'pending');
  assert.equal(missingCheckout(row(), Error('PAYPAL_UNAVAILABLE'), NOW), null);
  assert.equal(missingCheckout(row(), null, NOW), null);
  for (const over of [{has_payments: true}, {held: true}, {has_payments: undefined}, {held: undefined}, {state: 'active'}, {state: 'suspended'},
    {state: 'cancelled'}, {paypal_id: null}, {created_at: null}]) assert.equal(missingCheckout(row(over), notFound(), NOW), null, JSON.stringify(over));
});

test('production case: PayPal answers 404 for the checkout opened 10 hours ago -> checkout-pending, not contract-unverified', async () => {
  assert.deepEqual(await accountDeletionCheck(fixture([row()]), user),
    {verification: 'verified', autoRenew: false, reason: 'checkout-pending', proAccessLostAtDeletion: null});
  // Next to the failed creates the member also had on Dec 6.
  const failed = {...row({id: 'f1', paypal_id: null, state: 'expired', minor: 29800})};
  assert.equal((await accountDeletionCheck(fixture([failed, row()]), user)).reason, 'checkout-pending');
});

test('after the 72-hour window a 404 checkout is nothing to stop', async () => {
  assert.deepEqual(await accountDeletionCheck(fixture([row({created_at: at(73)})]), user),
    {verification: 'verified', autoRenew: false, reason: 'no-renewing-contract', proAccessLostAtDeletion: null});
});

test('anything else stays unverified', async () => {
  for (const f of [fixture([row({has_payments: true})]), fixture([row({held: true})]), fixture([row({state: 'active'})]),
    fixture([row({has_payments: undefined, held: undefined})]), fixture([row()], Error('PAYPAL_UNAVAILABLE')),
    fixture([row()], notFound(), true), fixture([row({created_at: at(73)})], Error('PAYPAL_UNAVAILABLE'))]) {
    const result = await accountDeletionCheck(f, user);
    assert.equal(result.reason, 'contract-unverified', JSON.stringify(f.store)); assert.equal(result.verification, 'unavailable');
  }
  // A real contract next to it still blocks as before.
  const both = fixture([row(), row({id: 'p2', paypal_id: 'I-ACTIVE0001', state: 'active', has_payments: true})]);
  both.paypal.get = async id => { if (id === 'I-PENDING01') throw notFound(); return {id, custom_id: 'p2', plan_id: 'plan', status: 'ACTIVE'}; };
  assert.equal((await accountDeletionCheck(both, user)).reason, 'auto-renew-active');
});

test('the account card shows a 404 unapproved checkout as an interrupted checkout', async () => {
  const deps = (rows, error = notFound(), review = false) => ({plans: {JPY: 'plan'},
    store: {summary: async () => ({plan: 'free', proExpiresAt: null, reviewRequired: review, subscription: {id: 'p1', state: 'approval_pending'}}),
      get: async () => rows[0], payments: async () => [], deletionContracts: async () => rows},
    paypal: {getDetails: async () => { throw error; }}});
  const view = await accountContract(deps([row({created_at: new Date(Date.now() - 3600000).toISOString()})]), user);
  assert.equal(view.verification, 'pending'); assert.equal(view.reason, 'approval-pending'); assert.equal(view.accessPlan, 'free');
  assert.equal(view.currency, 'JPY'); assert.equal(view.autoRenew, null); assert.deepEqual(view.payments, []);
  for (const d of [deps([row({has_payments: true})]), deps([row({held: true})]), deps([row()], Error('PAYPAL_UNAVAILABLE')), deps([row()], notFound(), true),
    deps([row({state: 'active'})])]) {
    const v = await accountContract(d, user);
    assert.equal(v.verification, 'unavailable'); assert.equal(v.reason, undefined);
  }
});

test('PayPal client: a 404 on the account card read is PAYPAL_SUBSCRIPTION_NOT_FOUND, other refusals stay PAYPAL_UNAVAILABLE', async () => {
  const env = {TECH_PHASE_PAYPAL_ENV: 'sandbox', TECH_PHASE_PAYPAL_CLIENT_ID: 'fixture', TECH_PHASE_PAYPAL_CLIENT_SECRET: 'fixture-secret',
    TECH_PHASE_PAYPAL_WEBHOOK_ID: 'WH-fixture', TECH_PHASE_PAYPAL_PLAN_JPY: 'P-' + 'J'.repeat(24), TECH_PHASE_PAYPAL_PLAN_USD: 'P-' + 'U'.repeat(24)};
  const calls = [];
  const client = createPaypal(sandboxConfig(env), async url => {
    calls.push(url);
    if (url.endsWith('/token')) return Response.json({access_token: 'fixture-token', expires_in: 300});
    return new Response('{}', {status: url.includes('I-GONE00000001') ? 404 : 500});
  });
  await assert.rejects(client.getDetails('I-GONE00000001'), {message: 'PAYPAL_SUBSCRIPTION_NOT_FOUND'});
  await assert.rejects(client.getDetails('I-DOWN00000001'), {message: 'PAYPAL_UNAVAILABLE'});
  assert.ok(calls.some(u => u.endsWith('/v1/billing/subscriptions/I-GONE00000001?fields=plan')));
});
