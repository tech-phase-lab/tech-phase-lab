// Owner decision, Dec 7: the yearly PRO plan is for first-time PRO members only. Any recorded Tech Phase PRO payment (PayPal or
// card, monthly or yearly, active or ended) refuses a new yearly checkout with 409 yearly-first-time-only; monthly stays open.
// A running yearly contract keeps renewing; abandoned, never-paid checkouts do not count. The account response carries yearlyEligible.
import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { PGlite } from '@electric-sql/pglite';
import { billingStore } from '../services/tech-phase-billing/store.mjs';
import { cardStore } from '../services/tech-phase-billing/card-store.mjs';
import { checkoutService } from '../services/tech-phase-billing/checkout.mjs';
import { accountContract } from '../services/tech-phase-billing/account-view.mjs';
import { sandboxHandler } from '../services/tech-phase-billing/http.mjs';
import { liveHandler } from '../services/tech-phase-billing/live-http.mjs';
import { OWNER_ACCOUNT_ID, PRODUCTION_OWNER_ACCOUNT_ID, isOwnerAccount } from '../lib/membership/entitlements.ts';

const CONSENT = '2025-01-01T00:00:00.000Z';
const S = 'tech_phase_billing_live';
const read = path => readFileSync(new URL(path, import.meta.url), 'utf8');

async function ledger(t) {
  const db = new PGlite(); t.after(() => db.close());
  await db.exec('CREATE ROLE tech_phase_billing_live_writer');
  await db.exec(read('../db/tech-phase/005_billing_live.sql'));
  for (const file of ['008_yearly_plans.sql', '010_terms_consent.sql', '014_robot_payment.sql']) await db.exec(read('../db/tech-phase/' + file));
  const pool = { query: (...a) => db.query(...a), connect: async () => ({ query: (...a) => db.query(...a), release() {} }) };
  const store = billingStore(pool, 'live'), cards = cardStore(pool, 'live');
  let tx = 0;
  // A recorded payment on a contract (as the webhook / kickback leaves it), then the contract closed or kept open.
  const pay = async (row, { state = 'cancelled', paidAt = '2026-09-01T00:00:00Z' } = {}) => {
    await db.query(`INSERT INTO ${S}.payments(transaction_id,subscription_id,currency,minor,paid_at) VALUES ($1,$2,$3,$4,$5)`,
      [`TX-HIST-${++tx}`, row.id, row.currency, row.minor, paidAt]);
    await db.query(`UPDATE ${S}.subscriptions SET state=$2 WHERE id=$1`, [row.id, state]);
  };
  const close = id => db.query(`UPDATE ${S}.subscriptions SET state='expired' WHERE id=$1`, [id]);
  return { db, store, cards, pay, close };
}

test('no PRO history: yearly is open by PayPal and by card, and the account says eligible', async t => {
  const { store, cards } = await ledger(t);
  assert.equal(await store.yearlyEligible('user_New1'), true);
  const row = await store.reserve('user_New1', 'JPY', 'pro-live-v1', 'year', CONSENT);
  assert.equal(row.minor, 29800);
  const usd = await store.reserve('user_New2', 'USD', 'pro-live-v1', 'year', CONSENT);
  assert.equal(usd.minor, 20000);
  assert.equal((await cards.reserve('user_New3', 'year', 'pro-live-v1', CONSENT)).minor, 29800);
});

test('paid monthly history (PayPal, ended): yearly refused by PayPal and card, monthly still allowed', async t => {
  const { store, cards, pay } = await ledger(t);
  const user = 'user_Paid1';
  await pay(await store.reserve(user, 'JPY', 'pro-live-v1', 'month', CONSENT));
  assert.equal(await store.yearlyEligible(user), false);
  for (const currency of ['JPY', 'USD'])
    await assert.rejects(store.reserve(user, currency, 'pro-live-v1', 'year', CONSENT), /YEARLY_FIRST_TIME_ONLY/);
  await assert.rejects(cards.reserve(user, 'year', 'pro-live-v1', CONSENT), /YEARLY_FIRST_TIME_ONLY/);
  // The refusal left nothing behind: the next monthly checkout opens normally (PayPal), and by card.
  assert.equal((await store.reserve(user, 'JPY', 'pro-live-v1', 'month', CONSENT)).minor, 2980);
  const other = 'user_Paid2';
  await pay(await store.reserve(other, 'USD', 'pro-live-v1', 'month', CONSENT));
  assert.equal((await cards.reserve(other, 'month', 'pro-live-v1', CONSENT)).minor, 2980);
});

test('a refunded payment and an ended yearly plan still count as PRO history', async t => {
  const { db, store, pay } = await ledger(t);
  const refunded = await store.reserve('user_Ref1', 'JPY', 'pro-live-v1', 'month', CONSENT);
  await pay(refunded);
  await db.query(`INSERT INTO ${S}.adverse_transactions(transaction_id,reason) SELECT transaction_id,'REFUNDED' FROM ${S}.payments WHERE subscription_id=$1`, [refunded.id]);
  await assert.rejects(store.reserve('user_Ref1', 'JPY', 'pro-live-v1', 'year', CONSENT), /YEARLY_FIRST_TIME_ONLY/);
  await pay(await store.reserve('user_Year1', 'JPY', 'pro-live-v1', 'year', CONSENT), { state: 'expired' });
  await assert.rejects(store.reserve('user_Year1', 'JPY', 'pro-live-v1', 'year', CONSENT), /YEARLY_FIRST_TIME_ONLY/);
  assert.equal((await store.reserve('user_Year1', 'JPY', 'pro-live-v1', 'month', CONSENT)).minor, 2980);
});

test('abandoned, never-paid checkouts do not count: still a first-time member', async t => {
  const { store, cards, close } = await ledger(t);
  const user = 'user_Aband1';
  await close((await store.reserve(user, 'JPY', 'pro-live-v1', 'month', CONSENT)).id);
  await close((await cards.reserve(user, 'month', 'pro-live-v1', CONSENT)).id);
  await close((await store.reserve(user, 'USD', 'pro-live-v1', 'year', CONSENT)).id);
  assert.equal(await store.yearlyEligible(user), true);
  assert.equal((await store.reserve(user, 'JPY', 'pro-live-v1', 'year', CONSENT)).minor, 29800);
  // An open, unpaid card checkout for another period is replaced by the yearly one, as before.
  const other = 'user_Aband2';
  await cards.reserve(other, 'month', 'pro-live-v1', CONSENT);
  assert.equal((await cards.reserve(other, 'year', 'pro-live-v1', CONSENT)).minor, 29800);
});

test('card (ROBOT PAYMENT) paid history refuses yearly by card and by PayPal', async t => {
  const { store, cards, pay, db } = await ledger(t);
  const user = 'user_CardPaid1';
  await pay(await cards.reserve(user, 'month', 'pro-live-v1', CONSENT));
  assert.equal(await store.yearlyEligible(user), false);
  await assert.rejects(cards.reserve(user, 'year', 'pro-live-v1', CONSENT), /YEARLY_FIRST_TIME_ONLY/);
  await assert.rejects(store.reserve(user, 'JPY', 'pro-live-v1', 'year', CONSENT), /YEARLY_FIRST_TIME_ONLY/);
  // An unpaid yearly card checkout opened before the member had PRO history is not resumed once there is one.
  const early = 'user_CardEarly1';
  const open = await cards.reserve(early, 'year', 'pro-live-v1', CONSENT);
  await db.query(`INSERT INTO ${S}.subscriptions(id,user_id,currency,minor,terms_version,state) VALUES (gen_random_uuid(),$1,'JPY',2980,'pro-live-v1','cancelled')`, [early]);
  await db.query(`INSERT INTO ${S}.payments(transaction_id,subscription_id,currency,minor,paid_at)
    SELECT 'TX-EARLY-1',id,'JPY',2980,'2026-08-01T00:00:00Z' FROM ${S}.subscriptions WHERE user_id=$1 AND state='cancelled'`, [early]);
  await assert.rejects(cards.reserve(early, 'year', 'pro-live-v1', CONSENT), /YEARLY_FIRST_TIME_ONLY/);
  assert.equal((await cards.get(early, open.id)).state, 'creating'); // refused without touching it; monthly replaces it as before
  assert.equal((await cards.reserve(early, 'month', 'pro-live-v1', CONSENT)).minor, 2980);
});

test('a running yearly contract is not a new purchase: resuming it and its renewals are unaffected', async t => {
  const { store, pay } = await ledger(t);
  const user = 'user_Yearly1';
  const row = await store.reserve(user, 'JPY', 'pro-live-v1', 'year', CONSENT);
  await store.attach(user, row.id, 'I-YEARLYRUNNING01');
  await pay(row, { state: 'active', paidAt: '2026-01-10T00:00:00Z' });
  // The checkout call for the same plan returns the running contract (never a refusal).
  assert.equal((await store.reserve(user, 'JPY', 'pro-live-v1', 'year', CONSENT)).id, row.id);
  // The yearly renewal is recorded on the same contract at the yearly price.
  assert.equal(await store.recordPayment({ eventId: 'WH-RENEW-1', eventType: 'PAYMENT.SALE.COMPLETED', id: row.id, transactionId: 'TX-RENEW-1',
    currency: 'JPY', minor: 29800, paidAt: '2027-01-10T00:00:00Z' }), true);
  assert.equal((await store.reserve(user, 'JPY', 'pro-live-v1', 'year', CONSENT)).id, row.id);
  // Its member is no longer first-time for a new yearly purchase later.
  assert.equal(await store.yearlyEligible(user), false);
});

test('checkout service: the refusal comes before PayPal is called', async t => {
  const { store, pay } = await ledger(t);
  const user = 'user_Svc1';
  await pay(await store.reserve(user, 'JPY', 'pro-live-v1', 'month', CONSENT));
  const svc = checkoutService({ store, paypal: { create: async () => { throw Error('PayPal must not be called'); } }, termsVersion: 'pro-live-v1' });
  await assert.rejects(svc.start(user, 'JPY', 'pro-live-v1', 'year', CONSENT), /YEARLY_FIRST_TIME_ONLY/);
});

test('HTTP: YEARLY_FIRST_TIME_ONLY is a 409 yearly-first-time-only (sandbox, live PayPal create and live card-create)', async () => {
  const refuse = async () => { throw Error('YEARLY_FIRST_TIME_ONLY'); };
  const sandbox = sandboxHandler({ env: { VERCEL_ENV: 'preview', TECH_PHASE_BILLING_SANDBOX_ENABLED: 'true', TECH_PHASE_PAYPAL_ENV: 'sandbox' },
    identity: async () => 'user_owner', ownerId: 'user_owner', services: async () => ({ checkout: { start: refuse }, store: {} }) });
  const sreq = new Request('https://example.test/api/create', { method: 'POST', headers: { origin: 'https://example.test', 'content-type': 'application/json' },
    body: JSON.stringify({ currency: 'JPY', acceptedTerms: 'sandbox-v1', consentAt: CONSENT, period: 'year' }) });
  const s = await sandbox(sreq, 'create');
  assert.equal(s.status, 409); assert.deepEqual(await s.json(), { error: 'yearly-first-time-only' });
  const env = { VERCEL_ENV: 'production', TECH_PHASE_PAYPAL_ENV: 'live', TECH_PHASE_BILLING_LIVE_ENABLED: 'true', TECH_PHASE_BILLING_LIVE_ENTITLEMENTS_ENABLED: 'true',
    TECH_PHASE_BILLING_LIVE_SALES_ENABLED: 'true', TECH_PHASE_BILLING_LIVE_ORIGIN: 'https://techphase.example.com', ROBOT_PAYMENT_ENABLED: 'true', ROBOT_PAYMENT_STORE_ID: '123456' };
  const live = liveHandler({ env, identity: async () => 'user_abc123',
    services: async () => ({ abuse: null, checkout: { start: refuse }, card: { releaseUnpaid: async () => {}, service: { start: refuse } } }) });
  const lreq = body => new Request('https://techphase.example.com/api/x', { method: 'POST', headers: { origin: 'https://techphase.example.com', 'content-type': 'application/json' }, body: JSON.stringify(body) });
  const error = console.error; console.error = () => {};
  try {
    const p = await live(lreq({ currency: 'USD', acceptedTerms: 'pro-live-v1', consentAt: CONSENT, period: 'year' }), 'create');
    assert.equal(p.status, 409); assert.deepEqual(await p.json(), { error: 'yearly-first-time-only' });
    const c = await live(lreq({ period: 'year', acceptedTerms: 'pro-live-v1', consentAt: CONSENT }), 'card-create');
    assert.equal(c.status, 409); assert.deepEqual(await c.json(), { error: 'yearly-first-time-only' });
  } finally { console.error = error; }
});

test('account response: yearlyEligible true / false from the ledger, null when it cannot be read', async t => {
  const { store, pay } = await ledger(t);
  const fresh = await accountContract({ store, paypal: {}, plans: {} }, 'user_Acct1');
  assert.equal(fresh.status, 'none'); assert.equal(fresh.yearlyEligible, true);
  await pay(await store.reserve('user_Acct2', 'JPY', 'pro-live-v1', 'month', CONSENT), { state: 'expired' });
  const past = await accountContract({ store, paypal: {}, plans: {} }, 'user_Acct2');
  assert.equal(past.yearlyEligible, false);
  const broken = { ...store, summary: store.summary, payments: store.payments, yearlyEligible: async () => { throw Error('db'); } };
  assert.equal((await accountContract({ store: broken, paypal: {}, plans: {} }, 'user_Acct1')).yearlyEligible, null);
  const older = { summary: async () => ({ plan: 'free', subscription: null, proExpiresAt: null }), payments: async () => [] };
  assert.equal((await accountContract({ store: older, paypal: {}, plans: {} }, 'user_Acct1')).yearlyEligible, null);
});

test('owner accounts: the rule only touches new yearly checkouts; owner access and its ledger are unchanged', async t => {
  const { store, pay } = await ledger(t);
  for (const owner of [OWNER_ACCOUNT_ID, PRODUCTION_OWNER_ACCOUNT_ID]) {
    // Full access comes from the membership layer for these accounts (every feature, every environment), never from billing.
    assert.equal(isOwnerAccount(owner), true);
    assert.equal(await store.yearlyEligible(owner), true); // no purchase history: nothing differs from before
    const row = await store.reserve(owner, 'JPY', 'pro-live-v1', 'month', CONSENT);
    await pay(row, { state: 'cancelled' });
    const before = { entitlement: await store.entitlement(owner), summary: await store.summary(owner), payments: await store.payments(owner) };
    await assert.rejects(store.reserve(owner, 'JPY', 'pro-live-v1', 'year', CONSENT), /YEARLY_FIRST_TIME_ONLY/);
    assert.deepEqual({ entitlement: await store.entitlement(owner), summary: await store.summary(owner), payments: await store.payments(owner) }, before);
  }
});
