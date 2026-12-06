// Dec 5: a member paying PRO by card (ROBOT PAYMENT) saw 「PROの契約の状態を確認できませんでした」 on the delete sheet. The deletion
// check asked PayPal about every contract, and a card contract has no PayPal id, so it was always "unknown". Card contracts are now
// read from the ledger: an active one blocks deletion with a clear message (only the member can stop it, through 「PROを解約する」 and
// ROBOT PAYMENT's stop form); once the stop has arrived, deletion goes ahead.
import test from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import {PGlite} from '@electric-sql/pglite';
import {accountDeletionCheck, cardContractState, CARD_ABANDONED_MS} from '../services/tech-phase-billing/account-deletion-check.mjs';
import {billingStore} from '../services/tech-phase-billing/store.mjs';
import {deleteOwnAccount, deletionEligibility, CONFIRM_WORD} from '../lib/account/self-deletion.ts';

const read = path => readFileSync(new URL(path, import.meta.url), 'utf8');
const user = 'user_CardBuyer';
const NOW = Date.parse('2026-12-05T14:00:00Z');
const card = (over = {}) => ({id: 'c1', user_id: user, paypal_id: null, currency: 'JPY', minor: 2980, state: 'active', updated_at: '2026-12-05',
  created_at: '2026-12-05T13:40:00Z', provider: 'robotpayment', rp_first_gid: '123456', ...over});
const paypalRow = (over = {}) => ({id: 'p1', user_id: user, paypal_id: 'I-PAYPAL1', currency: 'JPY', minor: 2980, state: 'cancelled', updated_at: '2026-10-01', provider: 'paypal', rp_first_gid: null, ...over});
function fixture(rows, paypalStatus = 'CANCELLED', review = false) {
  return {plans: {JPY: 'plan'}, now: () => NOW,
    store: {deletionContracts: async () => rows, summary: async () => ({proExpiresAt: '2027-01-05T00:00:00Z', reviewRequired: review})},
    paypal: {get: async id => ({id, custom_id: rows.find(r => r.paypal_id === id).id, plan_id: 'plan', status: paypalStatus})}};
}

test('card contract states come from the ledger, never from PayPal', () => {
  assert.equal(cardContractState(card(), NOW), 'CARD_ACTIVE');
  assert.equal(cardContractState(card({state: 'suspended'}), NOW), 'CARD_ACTIVE');
  assert.equal(cardContractState(card({state: 'cancelled'}), NOW), 'CANCELLED');
  assert.equal(cardContractState(card({state: 'expired'}), NOW), 'CANCELLED');
  // A checkout whose first charge has not arrived: wait (the kickback may still come); abandoned after a day.
  assert.equal(cardContractState(card({state: 'creating', rp_first_gid: null}), NOW), 'unknown');
  assert.equal(cardContractState(card({state: 'creating', rp_first_gid: null, created_at: new Date(NOW - CARD_ABANDONED_MS - 1000)}), NOW), 'CANCELLED');
  assert.equal(cardContractState(card({state: 'creating', rp_first_gid: null, created_at: null}), NOW), 'unknown');
  assert.equal(cardContractState(card({state: 'creating'}), NOW), 'unknown');
});

test('an active card contract gives card-stop-required; a stopped one lets deletion go ahead', async () => {
  let paypalCalls = 0;
  const active = fixture([card()]); active.paypal.get = async () => { paypalCalls++; throw Error('no'); };
  assert.deepEqual(await accountDeletionCheck(active, user), {verification: 'verified', autoRenew: true, reason: 'card-stop-required', proAccessLostAtDeletion: '2027-01-05T00:00:00.000Z'});
  assert.equal(paypalCalls, 0);
  // 「解約する」 pressed but ROBOT PAYMENT's stop not arrived yet: still active, still blocked.
  assert.equal((await accountDeletionCheck(fixture([card({cancel_requested_at: '2026-12-05T13:55:00Z'})]), user)).reason, 'card-stop-required');
  const stopped = await accountDeletionCheck(fixture([card({state: 'cancelled'}), paypalRow()]), user);
  assert.equal(stopped.verification, 'verified'); assert.equal(stopped.autoRenew, false); assert.equal(stopped.reason, 'no-renewing-contract');
  // The answer never carries ids or numbers.
  assert.doesNotMatch(JSON.stringify(await accountDeletionCheck(active, user)), /123456|user_CardBuyer|c1/);
});

test('a card contract with an unclear PayPal row, a fresh card checkout or a review hold stays unverified', async () => {
  for (const f of [fixture([card(), paypalRow()], 'SUSPENDED'), fixture([card({state: 'creating', rp_first_gid: null})]), fixture([card()], 'CANCELLED', true)]) {
    const result = await accountDeletionCheck(f, user);
    assert.equal(result.verification, 'unavailable'); assert.equal(result.autoRenew, null);
  }
  // PayPal rows behave as before.
  assert.equal((await accountDeletionCheck(fixture([paypalRow({state: 'active'})], 'ACTIVE'), user)).reason, 'auto-renew-active');
});

test('the ledger query returns provider and first charge with 014, and still answers without it', async () => {
  const db = new PGlite();
  try {
    await db.exec('CREATE ROLE tech_phase_billing_live_writer');
    await db.exec(read('../db/tech-phase/005_billing_live.sql'));
    const store = billingStore({query: (...args) => db.query(...args)}, 'live');
    await db.query("INSERT INTO tech_phase_billing_live.subscriptions(id,user_id,currency,minor,terms_version,state) VALUES ('00000000-0000-4000-8000-000000000001',$1,'JPY',2980,'pro-live-v1','active')", [user]);
    const before = await store.deletionContracts(user);
    assert.equal(before.length, 1); assert.equal(before[0].provider, null); assert.equal(before[0].rp_first_gid, null);
    await db.exec(read('../db/tech-phase/014_robot_payment.sql'));
    await db.query("UPDATE tech_phase_billing_live.subscriptions SET provider='robotpayment', rp_first_gid='777' WHERE user_id=$1", [user]);
    const after = await store.deletionContracts(user);
    assert.equal(after[0].provider, 'robotpayment'); assert.equal(after[0].rp_first_gid, '777'); assert.ok(after[0].created_at);
  } finally { await db.close(); }
});

function ports(contract) {
  const trace = [];
  return {trace, ports: {env: {MEMBER_ERASURE_ENABLED: 'true'}, monitorConfigured: () => true,
    async contract() { trace.push('contract'); return contract; },
    async proSubscription() { trace.push('status'); return {id: 'c1', state: 'active'}; },
    async cancelPro() { trace.push('cancel'); return false; },
    async resoluteRenewal() { trace.push('renewal'); return 'none'; }, async stopResoluteRenewal() { trace.push('stop'); return true; },
    async eraseMonitor() { trace.push('erase'); return 'erased'; }, async primaryEmail() { return null; },
    async deleteIdentity() { trace.push('clerk'); return 'deleted'; }, sendConfirmation: null, log() {}}};
}
const CARD = {verification: 'verified', autoRenew: true, reason: 'card-stop-required', proAccessLostAtDeletion: '2027-01-05T00:00:00.000Z'};

test('the account screen says why, and a delete request stops before touching anything', async () => {
  const view = await deletionEligibility('user_CardBuyer1', ports(CARD).ports);
  assert.equal(view.canDelete, false); assert.equal(view.reason, 'card-stop-required'); assert.equal(view.proWillBeCancelled, false);
  const {ports: p, trace} = ports(CARD);
  const result = await deleteOwnAccount('user_CardBuyer1', CONFIRM_WORD, p);
  assert.deepEqual(result, {status: 409, body: {ok: false, error: 'card-stop-required'}});
  assert.deepEqual(trace, ['contract']);
  // After ROBOT PAYMENT's stop: the usual path.
  const done = ports({verification: 'verified', autoRenew: false, reason: 'no-renewing-contract', proAccessLostAtDeletion: null});
  assert.equal((await deleteOwnAccount('user_CardBuyer1', CONFIRM_WORD, done.ports)).status, 200);
});

test('the web accepts the new reason from the billing service, and the sheet words it', () => {
  assert.match(read('../lib/account/deletion.ts'), /value\.autoRenew\?\['auto-renew-active','card-stop-required'\]:\['no-renewing-contract','checkout-pending'\]/);
  const sheets = read('../app/research/account/account-sheets.tsx');
  assert.ok(sheets.includes('"card-stop-required": ["カード決済のPROの自動課金が続いています。先に「PROを解約する」から自動課金を止めてください。止まったことを確認できると、アカウントを削除できます。"'));
  assert.ok(sheets.includes('"Your PRO card payments are still active. Cancel them first from Cancel PRO. Once we confirm they have stopped, you can delete your account."'));
});
