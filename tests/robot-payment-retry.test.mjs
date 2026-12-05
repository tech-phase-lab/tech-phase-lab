// ROBOT PAYMENT automatic charge failure and retry (自動課金の失敗通知と再課金) for Tech Phase PRO by card.
import test from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import {PGlite} from '@electric-sql/pglite';
import * as rp from '../services/tech-phase-billing/robot-payment.mjs';
import {cardStore} from '../services/tech-phase-billing/card-store.mjs';
import {cardService, RETRY_DAYS} from '../services/tech-phase-billing/card.mjs';
import {billingStore} from '../services/tech-phase-billing/store.mjs';
import {accountContract} from '../services/tech-phase-billing/account-view.mjs';
import {OWNER_ACCOUNT_ID, PRODUCTION_OWNER_ACCOUNT_ID, isOwnerAccount, resolveAdmin} from '../lib/membership/entitlements.ts';

const ON = {ROBOT_PAYMENT_ENABLED: 'true', ROBOT_PAYMENT_STORE_ID: '135796'};
const CONSENT = '2026-12-01T00:00:00.000Z';
const read = path => readFileSync(new URL(path, import.meta.url), 'utf8');
const kick = fields => new URLSearchParams(fields).toString();
async function ledger() {
  const db = new PGlite();
  await db.exec('CREATE ROLE tech_phase_billing_live_writer');
  await db.exec(read('../db/tech-phase/005_billing_live.sql'));
  for (const file of ['008_yearly_plans.sql', '010_terms_consent.sql', '014_robot_payment.sql']) await db.exec(read('../db/tech-phase/' + file));
  const pool = {query: (...a) => db.query(...a), connect: async () => ({query: (...a) => db.query(...a), release() {}})};
  return {db, store: billingStore(pool, 'live', {cardGrace: true}), cards: cardStore(pool, 'live')};
}
async function subscribed(user, period, first) {
  const {db, store, cards} = await ledger();
  let clock = Date.parse(first);
  const card = cardService({cards, store, config: rp.robotPaymentConfig(ON), api: {available: false}, termsVersion: 'pro-live-v1', now: () => clock});
  const started = await card.start(user, period, 'pro-live-v1', CONSENT);
  const minor = String(rp.PRO_CARD_OFFERS[period].minor);
  assert.equal(await card.kickback('payment', kick({gid: '100', rst: '1', cod: started.form.fields.cod, am: minor, tx: '0', sf: '0', ta: minor,
    actp: rp.PRO_CARD_OFFERS[period].actp, acam: minor, acid: '9000'})), 'processed');
  const auto = (gid, rst, extra = {}) => card.kickback('auto', kick({gid, rst, cod: started.form.fields.cod, acid: '9000', ec: '', ...extra}));
  const contract = () => accountContract({store, paypal: {}, plans: {}, card: {service: card}}, user);
  return {db, store, cards, card, started, auto, contract, at: iso => { clock = Date.parse(iso); }, plan: async iso => store.entitlement(user, Date.parse(iso))};
}

test('monthly: a failed charge, then ROBOT PAYMENT\'s retry succeeds: PRO comes back, the period keeps the contract day', async t => {
  const s = await subscribed('user_Retry', 'month', '2027-01-10T04:00:00Z'); t.after(() => s.db.close());
  // First automatic charge on time (Feb 10, 05:10 JST).
  s.at('2027-02-09T20:10:00Z'); assert.equal(await s.auto('200', '1'), 'processed');
  assert.equal((await s.plan('2027-02-20T00:00:00Z')).proExpiresAt, '2027-03-10T03:00:00.000Z');
  // Mar 10, 05:10 JST: the charge fails (failure notice, rst=3). ROBOT PAYMENT retries 7 days later.
  s.at('2027-03-09T20:10:00Z'); assert.equal(await s.auto('201', '3', {ec: 'G12'}), 'processed');
  assert.equal(await s.auto('201', '3', {ec: 'G12'}), 'duplicate'); // the same failure notice again changes nothing
  let sub = await s.cards.get('user_Retry', s.started.id);
  assert.equal(sub.state, 'suspended'); assert.equal(sub.card_notice, 'retrying'); assert.equal(sub.cancel_requested_at, null);
  // Between the failure and the retry the member keeps PRO (owner, Dec 5: card-failure grace, to one day after the retry day).
  // The contract is not cancelled: the billing page shows the card notice and the retry day as next billing.
  assert.equal((await s.plan('2027-03-10T02:59:00Z')).plan, 'pro');
  assert.equal((await s.plan('2027-03-12T00:00:00Z')).plan, 'pro');
  assert.equal((await s.plan('2027-03-12T00:00:00Z')).paymentNotice, 'card-failed');
  let view = await s.contract();
  assert.equal(view.status, 'active'); assert.equal(view.autoRenew, true); assert.equal(view.card.notice, 'retrying');
  assert.equal(view.nextBillingAt, '2027-03-17T03:00:00.000Z'); assert.equal(RETRY_DAYS, 7);
  assert.notEqual(view.card.changeUrl, null); // the member can change the card before the retry
  // Mar 17, 05:10 JST: the retry succeeds. PRO again, for the cycle that failed: Mar 10 noon → Apr 10 noon (no days lost,
  // no drift to the 17th).
  s.at('2027-03-16T20:10:00Z'); assert.equal(await s.auto('202', '1'), 'processed');
  assert.equal(await s.auto('202', '1'), 'duplicate');
  sub = await s.cards.get('user_Retry', s.started.id);
  assert.equal(sub.state, 'active'); assert.equal(sub.card_notice, null);
  const now = await s.plan('2027-03-17T00:00:00Z');
  assert.equal(now.plan, 'pro'); assert.equal(now.proExpiresAt, '2027-04-10T03:00:00.000Z');
  view = await s.contract();
  assert.equal(view.status, 'active'); assert.equal(view.card.notice, null); assert.equal(view.nextBillingAt, '2027-04-10T03:00:00.000Z');
  const period = (await s.db.query(`SELECT period_start,period_end FROM tech_phase_billing_live.periods WHERE transaction_id='RP202'`)).rows[0];
  assert.equal(period.period_start.toISOString(), '2027-03-10T03:00:00.000Z'); assert.equal(period.period_end.toISOString(), '2027-04-10T03:00:00.000Z');
  // The next regular charge (Apr 10) continues normally.
  s.at('2027-04-09T20:10:00Z'); assert.equal(await s.auto('203', '1'), 'processed');
  assert.equal((await s.plan('2027-04-20T00:00:00Z')).proExpiresAt, '2027-05-10T03:00:00.000Z');
  assert.equal((await s.db.query(`SELECT count(*)::int AS n FROM tech_phase_billing_live.payments`)).rows[0].n, 4);
});

test('monthly: the schedule moving to the retry day still gives a full, valid period', async t => {
  const s = await subscribed('user_Drift', 'month', '2027-01-10T04:00:00Z'); t.after(() => s.db.close());
  s.at('2027-02-09T20:10:00Z'); await s.auto('300', '3', {ec: 'G12'});
  s.at('2027-02-16T20:10:00Z'); await s.auto('301', '1');
  assert.equal((await s.plan('2027-02-17T00:00:00Z')).proExpiresAt, '2027-03-10T03:00:00.000Z');
  // Next charge a month after the retry (Mar 17): covers Mar 10 → Apr 10.
  s.at('2027-03-16T20:10:00Z'); await s.auto('302', '1');
  assert.equal((await s.plan('2027-03-17T00:00:00Z')).proExpiresAt, '2027-04-10T03:00:00.000Z');
});

test('yearly: a failed charge and a successful retry keep the yearly day', async t => {
  const s = await subscribed('user_RetryYear', 'year', '2027-01-10T04:00:00Z'); t.after(() => s.db.close());
  assert.equal((await s.plan('2027-06-01T00:00:00Z')).proExpiresAt, '2028-01-10T03:00:00.000Z');
  s.at('2028-01-09T20:10:00Z'); await s.auto('400', '5', {ec: 'G12'});
  assert.equal((await s.contract()).nextBillingAt, '2028-01-17T03:00:00.000Z');
  s.at('2028-01-16T20:10:00Z'); assert.equal(await s.auto('401', '1'), 'processed');
  const now = await s.plan('2028-01-17T00:00:00Z');
  assert.equal(now.plan, 'pro'); assert.equal(now.proExpiresAt, '2029-01-10T03:00:00.000Z');
});

test('monthly: a failed charge, then the final failure: billing stops, paid days stay, the member can subscribe again', async t => {
  const s = await subscribed('user_Final', 'month', '2027-01-10T04:00:00Z'); t.after(() => s.db.close());
  s.at('2027-02-09T20:10:00Z'); await s.auto('500', '3', {ec: 'G12'});
  assert.equal((await s.cards.get('user_Final', s.started.id)).state, 'suspended');
  // The retry fails too: ROBOT PAYMENT stops automatic billing (rst=2).
  s.at('2027-02-16T20:10:00Z'); assert.equal(await s.auto('501', '2', {ec: 'G12'}), 'processed');
  assert.equal(await s.auto('501', '2', {ec: 'G12'}), 'duplicate');
  const sub = await s.cards.get('user_Final', s.started.id);
  assert.equal(sub.state, 'cancelled'); assert.equal(sub.card_notice, 'stopped-after-failure'); assert.equal(sub.next_billing_at, null);
  // Nothing paid after Feb 10 noon: FREE now, the paid month stays in the history.
  assert.equal((await s.plan('2027-02-17T00:00:00Z')).plan, 'free');
  assert.equal((await s.plan('2027-02-01T00:00:00Z')).plan, 'pro');
  const view = await s.contract();
  assert.equal(view.status, 'none'); assert.equal(view.autoRenew, false); assert.equal(view.card.notice, 'stopped-after-failure');
  assert.equal(view.payments.length, 1);
  // Not blocked for good: a new card (or PayPal) subscription can start.
  const again = await s.card.start('user_Final', 'month', 'pro-live-v1', CONSENT);
  assert.notEqual(again.id, s.started.id);
});

test('a failure notice never takes away a paid period', async t => {
  const s = await subscribed('user_Order', 'month', '2027-01-10T04:00:00Z'); t.after(() => s.db.close());
  s.at('2027-01-20T00:00:00Z'); await s.auto('600', '3', {ec: 'G12'}); // a stray early failure notice
  assert.equal((await s.plan('2027-01-20T00:00:00Z')).plan, 'pro');
  assert.equal((await s.plan('2027-01-20T00:00:00Z')).proExpiresAt, '2027-02-10T03:00:00.000Z');
});

test('owner accounts keep full access whatever the card contract says', () => {
  for (const owner of [OWNER_ACCOUNT_ID, PRODUCTION_OWNER_ACCOUNT_ID]) { assert.equal(isOwnerAccount(owner), true); assert.equal(resolveAdmin(owner, {}), true); }
});
