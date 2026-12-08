// Dec 8 (production, owner's purchase test): a FREE member whose old monthly PayPal checkout had been closed ('expired', never paid)
// saw 「契約の状態を確認できませんでした。再確認」 on /research/pro and could not subscribe: /live/account asked PayPal about the closed
// row, PayPal no longer answered for it, and the answer was 'unavailable'. A closed, never-paid row is no contract.
import test from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import {PGlite} from '@electric-sql/pglite';
import {billingStore} from '../services/tech-phase-billing/store.mjs';
import {accountContract} from '../services/tech-phase-billing/account-view.mjs';

const S = 'tech_phase_billing_live';
const read = path => readFileSync(new URL(path, import.meta.url), 'utf8');
const PLANS = {JPY: 'P-' + 'J'.repeat(24), USD: 'P-' + 'U'.repeat(24), JPY_YEAR: 'P-' + 'Y'.repeat(24), USD_YEAR: 'P-' + 'V'.repeat(24)};

async function ledger(t) {
  const db = new PGlite(); t.after(() => db.close());
  await db.exec('CREATE ROLE tech_phase_billing_live_writer');
  await db.exec(read('../db/tech-phase/005_billing_live.sql'));
  for (const file of ['008_yearly_plans.sql', '010_terms_consent.sql', '014_robot_payment.sql']) await db.exec(read('../db/tech-phase/' + file));
  const pool = {query: (...a) => db.query(...a), connect: async () => ({query: (...a) => db.query(...a), release() {}})};
  return {db, store: billingStore(pool, 'live')};
}
async function row(db, user, state) {
  const id = crypto.randomUUID(), at = new Date(Date.now() - 30 * 3600000);
  await db.query(`INSERT INTO ${S}.subscriptions(id,user_id,paypal_id,currency,minor,terms_version,terms_consent_at,state,created_at,updated_at)
    VALUES ($1,$2,'I-OLDCHECKOUT01','JPY',2980,'pro-live-v1',$3,$4,$3,$3)`, [id, user, at, state]);
  return id;
}
const paypalGone = {environment: 'live', async getDetails() { throw Error('PAYPAL_SUBSCRIPTION_NOT_FOUND'); }, async get() { throw Error('PAYPAL_SUBSCRIPTION_NOT_FOUND'); }};

test('a closed (expired), never-paid checkout reads as no contract, so the member can subscribe', async t => {
  const {db, store} = await ledger(t);
  await row(db, 'user_expired', 'expired');
  const view = await accountContract({store, paypal: paypalGone, plans: PLANS}, 'user_expired');
  assert.equal(view.verification, 'verified');
  assert.equal(view.status, 'none');
  assert.equal(view.accessPlan, 'free');
  assert.deepEqual(view.payments, []);
});

test('an open checkout PayPal cannot confirm is still not shown as "no contract"', async t => {
  const {db, store} = await ledger(t);
  await row(db, 'user_open', 'active');
  const view = await accountContract({store, paypal: paypalGone, plans: PLANS}, 'user_open');
  assert.notEqual(view.status, 'none');
});
