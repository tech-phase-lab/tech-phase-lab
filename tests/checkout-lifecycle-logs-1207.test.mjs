// Checkout lifecycle logs (owner, Dec 7): production must show what happened to a member's checkout, next to
// TECH_PHASE_CHECKOUT_FAILED (#1187 / #1211). One JSON line each, allowlisted fields and values only:
//   TECH_PHASE_CHECKOUT_CLOSED  reason (never-attached | paypal-not-found | paypal-cancelled | paypal-expired), source (checkout |
//                               card-checkout | recovery), provider, previousState, period, currency, ageMinutes
//   TECH_PHASE_CHECKOUT_CREATED provider, period, currency, resumed
// Never a member id, email, row or PayPal id, approval link or token.
import test from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import {PGlite} from '@electric-sql/pglite';
import {billingStore} from '../services/tech-phase-billing/store.mjs';
import {cardStore} from '../services/tech-phase-billing/card-store.mjs';
import {cardService} from '../services/tech-phase-billing/card.mjs';
import {checkoutService} from '../services/tech-phase-billing/checkout.mjs';
import {liveRecoveryQueue, runLiveRecovery} from '../services/tech-phase-billing/live-recovery.mjs';
import {lapsedReason, logCheckoutClosed, logCheckoutCreated} from '../services/tech-phase-billing/checkout-log.mjs';
import * as rp from '../services/tech-phase-billing/robot-payment.mjs';

const S = 'tech_phase_billing_live';
const CONSENT = '2026-12-07T00:00:00.000Z';
const OLD = 'I-OLDCHECKOUT01';
const CLOSED_KEYS = ['event', 'reason', 'source', 'provider', 'previousState', 'period', 'currency', 'ageMinutes'];
const CREATED_KEYS = ['event', 'provider', 'period', 'currency', 'resumed'];
const read = path => readFileSync(new URL(path, import.meta.url), 'utf8');
const hoursAgo = h => new Date(Date.now() - h * 3600000);
const notFound = () => Error('PAYPAL_SUBSCRIPTION_NOT_FOUND');

/** Captures this service's checkout lines from console.log (other lines pass through untouched). */
function capture(t) {
  const lines = [], raw = [];
  t.mock.method(console, 'log', (...args) => {
    raw.push(args.join(' '));
    try { const value = JSON.parse(args[0]); if (/^TECH_PHASE_CHECKOUT_(CLOSED|CREATED)$/.test(value?.event)) lines.push(value); } catch { /* not JSON */ }
  });
  return {lines, raw, closed: () => lines.filter(l => l.event === 'TECH_PHASE_CHECKOUT_CLOSED'), created: () => lines.filter(l => l.event === 'TECH_PHASE_CHECKOUT_CREATED')};
}
/** Exactly the allowed fields, and nothing that identifies a member, a row, a PayPal subscription or a link. */
function allowed(log, secrets) {
  for (const line of log.lines) assert.deepEqual(Object.keys(line), line.event === 'TECH_PHASE_CHECKOUT_CLOSED' ? CLOSED_KEYS : CREATED_KEYS);
  const text = log.raw.join('\n');
  assert.doesNotMatch(text, /user_|I-[A-Z0-9]{8,}|paypal\.com|ba_token|BA-|https?:|@/);
  for (const secret of secrets.filter(Boolean)) assert.equal(text.includes(String(secret)), false, 'leaked ' + secret);
}
const nearly = (actual, expected) => assert.ok(Math.abs(actual - expected) <= 1, `ageMinutes ${actual}, expected about ${expected}`);

async function ledger(t, extra = []) {
  const db = new PGlite(); t.after(() => db.close());
  await db.exec('CREATE ROLE tech_phase_billing_live_writer');
  await db.exec(read('../db/tech-phase/005_billing_live.sql'));
  for (const file of ['008_yearly_plans.sql', '010_terms_consent.sql', '014_robot_payment.sql', ...extra]) await db.exec(read('../db/tech-phase/' + file));
  const pool = {query: (...a) => db.query(...a), connect: async () => ({query: (...a) => db.query(...a), release() {}})};
  return {db, pool, store: billingStore(pool, 'live'), cards: cardStore(pool, 'live')};
}
async function insertRow(db, user, {state = 'approval_pending', paypalId = OLD, minor = 2980, currency = 'JPY', created = hoursAgo(10), id = crypto.randomUUID()} = {}) {
  await db.query(`INSERT INTO ${S}.subscriptions(id,user_id,paypal_id,currency,minor,terms_version,terms_consent_at,state,created_at,updated_at)
    VALUES ($1,$2,$3,$4,$5,'pro-live-v1',$6,$7,$8,$8)`, [id, user, paypalId, currency, minor, new Date(CONSENT), state, created]);
  return id;
}
let serial = 0;
function paypalDouble(answers = {}) {
  return {environment: 'live',
    async get(id) { const a = answers[id]; if (a === 'missing' || a === undefined) throw notFound(); if (a instanceof Error) throw a; return typeof a === 'function' ? a() : a; },
    async create() { const providerId = `I-NEWCHECKOUT${String(++serial).padStart(2, '0')}`;
      return {id: providerId, approvalUrl: `https://www.paypal.com/webapps/billing/subscriptions?ba_token=BA-${providerId.slice(2)}`}; }};
}
const stateOf = async (db, id) => (await db.query(`SELECT state FROM ${S}.subscriptions WHERE id=$1`, [id])).rows[0].state;

test('the log helpers write exactly the allowed fields; unknown values become "unknown", nothing else passes', () => {
  const out = [];
  logCheckoutClosed({reason: 'paypal-not-found', source: 'checkout', provider: 'paypal', previousState: 'approval_pending', currency: 'USD', minor: 2000,
    createdAt: new Date(Date.parse('2026-12-07T00:00:00Z')), now: Date.parse('2026-12-07T10:30:59Z'), userId: 'user_Secret', id: 'row-id'}, l => out.push(l));
  logCheckoutClosed({reason: 'user_Secret', source: 'I-ABCDEFGHIJKL', provider: 'https://x', previousState: 'active', currency: 'EUR', minor: 1,
    createdAt: 'not a time'}, l => out.push(l));
  logCheckoutCreated({provider: 'paypal', currency: 'JPY', minor: 29800, resumed: false, approvalUrl: 'https://www.paypal.com/?ba_token=BA-1'}, l => out.push(l));
  logCheckoutCreated({provider: 'robotpayment', period: 'month', currency: 'JPY', resumed: 'yes'}, l => out.push(l));
  const [a, b, c, d] = out.map(l => JSON.parse(l));
  assert.deepEqual(a, {event: 'TECH_PHASE_CHECKOUT_CLOSED', reason: 'paypal-not-found', source: 'checkout', provider: 'paypal', previousState: 'approval_pending',
    period: 'month', currency: 'USD', ageMinutes: 630});
  assert.deepEqual(b, {event: 'TECH_PHASE_CHECKOUT_CLOSED', reason: 'unknown', source: 'unknown', provider: 'unknown', previousState: 'unknown',
    period: 'unknown', currency: 'unknown', ageMinutes: null});
  assert.deepEqual(c, {event: 'TECH_PHASE_CHECKOUT_CREATED', provider: 'paypal', period: 'year', currency: 'JPY', resumed: false});
  assert.deepEqual(d, {event: 'TECH_PHASE_CHECKOUT_CREATED', provider: 'robotpayment', period: 'month', currency: 'JPY', resumed: false});
  assert.doesNotMatch(out.join('\n'), /user_|I-[A-Z]|https|ba_token|row-id/);
  // A failing logger never breaks the checkout.
  assert.doesNotThrow(() => logCheckoutClosed({reason: 'never-attached'}, () => { throw Error('stdout closed'); }));
  assert.equal(lapsedReason({error: notFound()}), 'paypal-not-found');
  assert.equal(lapsedReason({remote: {status: 'CANCELLED'}}), 'paypal-cancelled');
  assert.equal(lapsedReason({remote: {status: 'EXPIRED'}}), 'paypal-expired');
  assert.equal(lapsedReason({error: Error('PAYPAL_UNAVAILABLE')}), null);
});

test('PayPal 404 / CANCELLED / EXPIRED: the old checkout is CLOSED with its reason, plan and age, then a new one is CREATED (resumed:false)', async t => {
  const {db, store} = await ledger(t);
  const log = capture(t);
  const secrets = [];
  for (const [n, status, reason] of [[1, 'missing', 'paypal-not-found'], [2, 'CANCELLED', 'paypal-cancelled'], [3, 'EXPIRED', 'paypal-expired']]) {
    const user = 'user_Lapsed' + n, paypalId = OLD.slice(0, -1) + n;
    const old = await insertRow(db, user, {paypalId, created: hoursAgo(10)});
    const paypal = paypalDouble({[paypalId]: status === 'missing' ? 'missing' : {id: paypalId, custom_id: old, status}});
    const started = await checkoutService({store, paypal, termsVersion: 'pro-live-v1'}).start(user, 'USD', 'pro-live-v1', 'year', CONSENT);
    assert.equal(await stateOf(db, old), 'expired');
    secrets.push(user, old, paypalId, started.id, started.approvalUrl);
    const [closed] = log.closed().slice(-1), [created] = log.created().slice(-1);
    nearly(closed.ageMinutes, 600);
    assert.deepEqual({...closed, ageMinutes: 600}, {event: 'TECH_PHASE_CHECKOUT_CLOSED', reason, source: 'checkout', provider: 'paypal',
      previousState: 'approval_pending', period: 'month', currency: 'JPY', ageMinutes: 600});
    assert.deepEqual(created, {event: 'TECH_PHASE_CHECKOUT_CREATED', provider: 'paypal', period: 'year', currency: 'USD', resumed: false});
  }
  assert.equal(log.closed().length, 3); assert.equal(log.created().length, 3);
  allowed(log, secrets);
});

test('PayPal still APPROVAL_PENDING: nothing is closed; the same plan is CREATED with resumed:true', async t => {
  const {db, store} = await ledger(t);
  const log = capture(t);
  const user = 'user_Pending', old = await insertRow(db, user, {created: hoursAgo(2)});
  const paypal = paypalDouble({[OLD]: {id: OLD, custom_id: old, status: 'APPROVAL_PENDING',
    links: [{rel: 'approve', href: 'https://www.paypal.com/webapps/billing/subscriptions?ba_token=BA-SECRETTOKEN1'}]}});
  const result = await checkoutService({store, paypal, termsVersion: 'pro-live-v1'}).start(user, 'JPY', 'pro-live-v1', 'month', CONSENT);
  assert.equal(result.id, old); assert.ok(result.approvalUrl);
  assert.deepEqual(log.closed(), []);
  assert.deepEqual(log.created(), [{event: 'TECH_PHASE_CHECKOUT_CREATED', provider: 'paypal', period: 'month', currency: 'JPY', resumed: true}]);
  // Another plan is refused as before: no CLOSED, no CREATED.
  await assert.rejects(checkoutService({store, paypal, termsVersion: 'pro-live-v1'}).start(user, 'USD', 'pro-live-v1', 'month', CONSENT), /EXISTING_SUBSCRIPTION/);
  assert.equal(log.lines.length, 1);
  allowed(log, [user, old, OLD, result.approvalUrl, 'SECRETTOKEN1']);
});

test('never-attached (#1203): reserve closes the failed create and logs it once committed; a refusal that rolls back logs nothing', async t => {
  const {db, store} = await ledger(t);
  const log = capture(t);
  const user = 'user_Failed', failed = await insertRow(db, user, {state: 'creating', paypalId: null, minor: 29800, created: hoursAgo(1)});
  const paypal = paypalDouble();
  const started = await checkoutService({store, paypal, termsVersion: 'pro-live-v1'}).start(user, 'JPY', 'pro-live-v1', 'month', CONSENT);
  assert.equal(await stateOf(db, failed), 'expired');
  const [closed] = log.closed();
  nearly(closed.ageMinutes, 60);
  assert.deepEqual({...closed, ageMinutes: 60}, {event: 'TECH_PHASE_CHECKOUT_CLOSED', reason: 'never-attached', source: 'checkout', provider: 'paypal',
    previousState: 'creating', period: 'year', currency: 'JPY', ageMinutes: 60});
  assert.deepEqual(log.created(), [{event: 'TECH_PHASE_CHECKOUT_CREATED', provider: 'paypal', period: 'month', currency: 'JPY', resumed: false}]);
  // Yearly after a paid contract: YEARLY_FIRST_TIME_ONLY rolls the close back, so no CLOSED line is written.
  const paidUser = 'user_PaidBefore', paidRow = await insertRow(db, paidUser, {state: 'cancelled', paypalId: 'I-PAIDBEFORE01', created: hoursAgo(900)});
  await db.query(`INSERT INTO ${S}.payments(transaction_id,subscription_id,currency,minor,paid_at) VALUES ('TX-PAID1',$1,'JPY',2980,now()-interval '30 days')`, [paidRow]);
  const stuck = await insertRow(db, paidUser, {state: 'creating', paypalId: null, created: hoursAgo(1)});
  await assert.rejects(store.reserve(paidUser, 'JPY', 'pro-live-v1', 'year', CONSENT), /YEARLY_FIRST_TIME_ONLY/);
  assert.equal(await stateOf(db, stuck), 'creating');
  assert.equal(log.closed().length, 1); assert.equal(log.created().length, 1);
  allowed(log, [user, failed, started.id, started.approvalUrl, paidUser, paidRow, stuck]);
});

test('card checkout: a never-attached PayPal row is CLOSED (source card-checkout); the card checkout is CREATED, then resumed', async t => {
  const {db, store, cards} = await ledger(t);
  const log = capture(t);
  const ON = {ROBOT_PAYMENT_ENABLED: 'true', ROBOT_PAYMENT_STORE_ID: '135796'};
  const card = cardService({cards, store, config: rp.robotPaymentConfig(ON), api: {available: false}, termsVersion: 'pro-live-v1'});
  const user = 'user_CardMember', failed = await insertRow(db, user, {state: 'creating', paypalId: null, created: hoursAgo(3)});
  const first = await card.start(user, 'month', 'pro-live-v1', CONSENT, {email: 'member@example.com'});
  assert.equal(await stateOf(db, failed), 'expired');
  const again = await card.start(user, 'month', 'pro-live-v1', CONSENT, {email: 'member@example.com'});
  assert.equal(again.id, first.id);
  const [closed] = log.closed();
  nearly(closed.ageMinutes, 180);
  assert.deepEqual({...closed, ageMinutes: 180}, {event: 'TECH_PHASE_CHECKOUT_CLOSED', reason: 'never-attached', source: 'card-checkout', provider: 'paypal',
    previousState: 'creating', period: 'month', currency: 'JPY', ageMinutes: 180});
  assert.deepEqual(log.created(), [
    {event: 'TECH_PHASE_CHECKOUT_CREATED', provider: 'robotpayment', period: 'month', currency: 'JPY', resumed: false},
    {event: 'TECH_PHASE_CHECKOUT_CREATED', provider: 'robotpayment', period: 'month', currency: 'JPY', resumed: true}]);
  // The resumed marker is not part of the row (nothing that spreads or serialises a row sees it).
  const row = await cards.reserve(user, 'month', 'pro-live-v1', CONSENT);
  assert.equal(row.resumed, true); assert.equal(Object.keys(row).includes('resumed'), false); assert.equal('resumed' in JSON.parse(JSON.stringify(row)), false);
  allowed(log, [user, failed, first.id, '135796', 'example.com']);
});

test('recovery job: an abandoned 72h+ checkout PayPal no longer knows is CLOSED with reason paypal-not-found (source recovery)', async t => {
  const {db, pool, store} = await ledger(t, ['006_live_recovery.sql']);
  const log = capture(t);
  const env = {TECH_PHASE_PAYPAL_ENV: 'live', TECH_PHASE_BILLING_RUNTIME: 'railway-live', TECH_PHASE_BILLING_LIVE_BRANCH: 'codex/research-preview',
    RAILWAY_GIT_BRANCH: 'codex/research-preview', TECH_PHASE_BILLING_LIVE_RECOVERY_ENABLED: 'true', TECH_PHASE_BILLING_LIVE_RECOVERY_LIMIT: '2'};
  const user = 'user_Abandoned', reserved = await store.reserve(user, 'USD', 'pro-live-v1', 'month', CONSENT);
  await store.attach(user, reserved.id, 'I-ABANDONED0001');
  await db.query(`UPDATE ${S}.subscriptions SET created_at=now()-interval '80 hours' WHERE id=$1`, [reserved.id]);
  const queue = liveRecoveryQueue(pool), time = Date.now() + 1000;
  const services = async () => ({recoveryQueue: queue, reconciliation: {async reconcile() { throw notFound(); }}});
  const result = await runLiveRecovery({env, services, now: () => time, wait: async () => {}});
  assert.equal(result.abandoned, 1); assert.equal(await stateOf(db, reserved.id), 'expired');
  const [closed] = log.closed();
  nearly(closed.ageMinutes, 80 * 60);
  assert.deepEqual({...closed, ageMinutes: 4800}, {event: 'TECH_PHASE_CHECKOUT_CLOSED', reason: 'paypal-not-found', source: 'recovery', provider: 'paypal',
    previousState: 'approval_pending', period: 'month', currency: 'USD', ageMinutes: 4800});
  allowed(log, [user, reserved.id, 'I-ABANDONED0001']);
});

test('recovery job: PayPal unreachable or a row that is not abandoned writes no CLOSED line', async t => {
  const log = capture(t);
  const env = {TECH_PHASE_PAYPAL_ENV: 'live', TECH_PHASE_BILLING_RUNTIME: 'railway-live', TECH_PHASE_BILLING_LIVE_BRANCH: 'b', RAILWAY_GIT_BRANCH: 'b',
    TECH_PHASE_BILLING_LIVE_RECOVERY_ENABLED: 'true', TECH_PHASE_BILLING_LIVE_RECOVERY_LIMIT: '5'};
  const items = [[{abandoned: true, state: 'approval_pending', has_payments: false}, 'PAYPAL_UNAVAILABLE'],
    [{abandoned: false, state: 'approval_pending', has_payments: false}, 'PAYPAL_SUBSCRIPTION_NOT_FOUND'],
    [{abandoned: true, state: 'approval_pending', has_payments: false}, 'PAYPAL_SUBSCRIPTION_NOT_FOUND']]; // the last one loses the SQL re-check
  let n = 0;
  const services = async () => ({recoveryQueue: {async claim() { const r = items[n++]; return r ? {id: 'fixture-' + n, user_id: 'user_Secret', token: 'LEASE', currency: 'JPY', minor: 2980, created_at: hoursAgo(80), ...r[0]} : null; },
    async closeAbandoned() { return false; }, async finish() { return true; }},
  reconciliation: {async reconcile() { throw Error(items[n - 1][1]); }}});
  await runLiveRecovery({env, services, wait: async () => {}});
  assert.deepEqual(log.closed(), []);
});
