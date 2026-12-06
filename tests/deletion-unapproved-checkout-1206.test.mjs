// Dec 6 (production, after release #1204): HQ test member 03 (FREE) could not delete the account: 「PROの契約の状態を確認できませんでした」.
// The member had opened a PayPal checkout and never approved it, so PayPal reported the subscription as APPROVAL_PENDING and the
// deletion check counted that as "unconfirmed". PayPal's Cancel endpoint does not take an APPROVAL_PENDING subscription, so nothing
// can be stopped. Rule: opened at PayPal, never approved, nothing paid, no review hold:
//   - older than the approval window (72 hours, owner decision; the same constant as the recovery job's abandonment threshold): not the member's contract; deletion goes ahead and erase_member closes it (017);
//   - inside the window: deletion waits with its own reason 'checkout-pending' (the member can still approve it on PayPal).
// The account card shows such a checkout as an interrupted checkout ('pending'), not as an unconfirmed contract.
import test from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import {PGlite} from '@electric-sql/pglite';
import {accountDeletionCheck} from '../services/tech-phase-billing/account-deletion-check.mjs';
import {accountContract} from '../services/tech-phase-billing/account-view.mjs';
import {APPROVAL_WINDOW_MS, unapprovedCheckout} from '../services/tech-phase-billing/stale-checkout.mjs';
import {ABANDON_AFTER_MS} from '../services/tech-phase-billing/live-recovery.mjs';
import {billingStore} from '../services/tech-phase-billing/store.mjs';
import {deleteOwnAccount, deletionEligibility, CONFIRM_WORD} from '../lib/account/self-deletion.ts';
import {OWNER_ACCOUNT_ID, PRODUCTION_OWNER_ACCOUNT_ID} from '../lib/membership/entitlements.ts';

const read = path => readFileSync(new URL(path, import.meta.url), 'utf8');
const user = 'user_HqTest03';
const NOW = Date.parse('2026-12-06T18:00:00Z');
const at = hoursAgo => new Date(NOW - hoursAgo * 3600000).toISOString();
const row = (over = {}) => ({id: 'p1', user_id: user, paypal_id: 'I-PENDING01', currency: 'JPY', minor: 2980, state: 'approval_pending',
  updated_at: at(73), created_at: at(73), provider: null, rp_first_gid: null, has_payments: false, held: false, ...over});
const failedCreate = (id, hours) => ({id, user_id: user, paypal_id: null, currency: 'JPY', minor: 29800, state: 'expired', updated_at: at(hours),
  created_at: at(hours), provider: null, rp_first_gid: null, has_payments: false, held: false});
function fixture(rows, remote = {status: 'APPROVAL_PENDING'}, review = false) {
  return {plans: {JPY: 'plan'}, now: () => NOW,
    store: {deletionContracts: async () => rows, summary: async () => ({proExpiresAt: null, reviewRequired: review})},
    paypal: {get: async id => ({id, custom_id: rows.find(r => r.paypal_id === id).id, plan_id: 'plan', ...remote})}};
}

test('the rule: only an APPROVAL_PENDING, never-paid, unheld PayPal checkout; abandoned after the 72-hour window', () => {
  assert.equal(APPROVAL_WINDOW_MS, 72 * 3600000);
  assert.equal(ABANDON_AFTER_MS, APPROVAL_WINDOW_MS);
  const remote = {status: 'APPROVAL_PENDING'};
  assert.equal(unapprovedCheckout(row(), remote, NOW), 'abandoned');
  assert.equal(unapprovedCheckout(row({created_at: at(1)}), remote, NOW), 'pending');
  assert.equal(unapprovedCheckout(row({created_at: at(4)}), remote, NOW), 'pending');
  assert.equal(unapprovedCheckout(row({created_at: at(71.99)}), remote, NOW), 'pending');
  for (const [r, rem] of [
    [row({has_payments: true}), remote], [row({held: true}), remote], [row({has_payments: undefined}), remote],
    [row(), {status: 'APPROVAL_PENDING', billing_info: {last_payment: {time: at(1)}}}], [row(), {status: 'APPROVED'}], [row(), {status: 'ACTIVE'}],
    [row({paypal_id: null}), remote], [row({state: 'active'}), remote], [row({created_at: null}), remote],
  ]) assert.equal(unapprovedCheckout(r, rem, NOW), null);
});

test('production case: failed creates plus a checkout left on the PayPal approval page no longer block deletion after the window', async () => {
  const rows = [failedCreate('f1', 6), failedCreate('f2', 5), row()];
  assert.deepEqual(await accountDeletionCheck(fixture(rows), user), {verification: 'verified', autoRenew: false, reason: 'no-renewing-contract', proAccessLostAtDeletion: null});
  // Failed creates that #1203 closed ('expired', no PayPal id) were 'unknown' on their own too: nothing to stop.
  assert.equal((await accountDeletionCheck(fixture([failedCreate('f1', 6), failedCreate('f2', 5)]), user)).reason, 'no-renewing-contract');
  // A still-'creating' failed create next to it: nothing to stop either (Dec 6 rule, unchanged).
  const creating = {...failedCreate('f3', 2), state: 'creating'};
  assert.equal((await accountDeletionCheck(fixture([creating, row()]), user)).reason, 'no-renewing-contract');
});

test('inside the window the member is told to finish or leave the checkout; anything unclear stays unverified', async () => {
  assert.deepEqual(await accountDeletionCheck(fixture([row({created_at: at(0.5)})]), user),
    {verification: 'verified', autoRenew: false, reason: 'checkout-pending', proAccessLostAtDeletion: null});
  for (const f of [
    fixture([row({has_payments: true})]), fixture([row({held: true})]), fixture([row()], {status: 'APPROVED'}), fixture([row()], {status: 'SUSPENDED'}),
    fixture([row()], {status: 'APPROVAL_PENDING', billing_info: {last_payment: {time: at(1)}}}), fixture([row()], {status: 'APPROVAL_PENDING'}, true),
    // An older ledger read without the payment columns keeps the old, cautious answer.
    fixture([row({has_payments: undefined, held: undefined})]),
  ]) {
    const result = await accountDeletionCheck(f, user);
    assert.equal(result.verification, 'unavailable', JSON.stringify(f.store)); assert.equal(result.reason, 'contract-unverified');
  }
  // A real contract is unchanged.
  assert.equal((await accountDeletionCheck(fixture([row({state: 'active'})], {status: 'ACTIVE'}), user)).reason, 'auto-renew-active');
  // PayPal unreachable: unverified, never "nothing to stop".
  const down = fixture([row()]); down.paypal.get = async () => { throw Error('PAYPAL_UNAVAILABLE'); };
  assert.equal((await accountDeletionCheck(down, user)).reason, 'contract-unverified');
});

function ports(contract) {
  const trace = [];
  return {trace, ports: {env: {MEMBER_ERASURE_ENABLED: 'true'}, monitorConfigured: () => true,
    async contract() { trace.push('contract'); return contract; },
    async proSubscription() { trace.push('status'); return null; }, async cancelPro() { trace.push('cancel'); return false; },
    async resoluteRenewal() { trace.push('renewal'); return 'none'; }, async stopResoluteRenewal() { return true; },
    async eraseMonitor() { trace.push('erase'); return 'erased'; }, async primaryEmail() { return null; },
    async deleteIdentity() { trace.push('clerk'); return 'deleted'; }, sendConfirmation: null, log() {}}};
}
const PENDING = {verification: 'verified', autoRenew: false, reason: 'checkout-pending', proAccessLostAtDeletion: null};

test('checkout-pending: the sheet explains it and a delete request stops before anything changes', async () => {
  const view = await deletionEligibility('user_HqTest03', ports(PENDING).ports);
  assert.equal(view.canDelete, false); assert.equal(view.reason, 'checkout-pending');
  const {ports: p, trace} = ports(PENDING);
  assert.deepEqual(await deleteOwnAccount('user_HqTest03', CONFIRM_WORD, p), {status: 409, body: {ok: false, error: 'checkout-pending'}});
  assert.deepEqual(trace, ['contract']);
  const sheets = read('../app/research/account/account-sheets.tsx');
  assert.ok(sheets.includes('"checkout-pending": ["PayPalでのPROのお申し込み手続きが途中のため、いまは削除できません。'));
  assert.match(read('../lib/account/deletion.ts'), /\['no-renewing-contract','checkout-pending'\]/);
});

test('the owner accounts are never deletable, whatever the checkout state', async () => {
  for (const owner of [OWNER_ACCOUNT_ID, PRODUCTION_OWNER_ACCOUNT_ID]) {
    for (const contract of [PENDING, {verification: 'verified', autoRenew: false, reason: 'no-renewing-contract', proAccessLostAtDeletion: null}]) {
      assert.equal((await deletionEligibility(owner, ports(contract).ports)).reason, 'owner-account');
      const {ports: p, trace} = ports(contract);
      assert.equal((await deleteOwnAccount(owner, CONFIRM_WORD, p)).status, 403);
      assert.deepEqual(trace, []);
    }
  }
});

test('the account card shows an unapproved PayPal checkout as an interrupted checkout, not as an unconfirmed contract', async () => {
  const local = row();
  const deps = remote => ({plans: {JPY: 'plan'},
    store: {summary: async () => ({plan: 'free', proExpiresAt: null, reviewRequired: false, subscription: {id: 'p1', state: 'approval_pending'}}),
      get: async () => local, payments: async () => []},
    paypal: {getDetails: async id => ({id, custom_id: 'p1', plan_id: 'plan', ...remote})}});
  const pending = await accountContract(deps({status: 'APPROVAL_PENDING'}), user);
  assert.equal(pending.verification, 'pending'); assert.equal(pending.reason, 'approval-pending'); assert.equal(pending.accessPlan, 'free');
  assert.equal(pending.status, null); assert.equal(pending.autoRenew, null); assert.deepEqual(pending.payments, []);
  // A payment PayPal already reports keeps the cautious path.
  const paid = await accountContract(deps({status: 'APPROVAL_PENDING', billing_info: {last_payment: {time: at(1)}}}), user);
  assert.equal(paid.verification, 'unavailable');
});

test('the ledger read carries payment and hold flags; erase_member (017) closes only an abandoned unapproved checkout', async () => {
  const db = new PGlite();
  try {
    for (const role of ['tech_phase_billing_live_writer', 'tech_phase_member_erasure']) await db.exec(`CREATE ROLE ${role}`);
    for (const f of ['005_billing_live', '006_live_recovery', '009_member_erasure', '013_member_erasure_protected', '017_member_erasure_unapproved_checkout'])
      await db.exec(read(`../db/tech-phase/${f}.sql`));
    // 017 can be applied again.
    await db.exec(read('../db/tech-phase/017_member_erasure_unapproved_checkout.sql'));
    const S = 'tech_phase_billing_live';
    const add = (id, member, paypal, hours) => db.query(`INSERT INTO ${S}.subscriptions(id,user_id,currency,minor,terms_version,paypal_id,state,created_at)
      VALUES ($1,$2,'JPY',2980,'pro-live-v1',$3,'approval_pending',now() - make_interval(hours => $4))`, [id, member, paypal, hours]);
    await add('00000000-0000-4000-8000-00000000000a', 'user_Abandoned', 'I-ABANDONED1', 73);
    await add('00000000-0000-4000-8000-00000000000b', 'user_Young', 'I-YOUNGCHK01', 1);
    await add('00000000-0000-4000-8000-00000000000d', 'user_Day2', 'I-DAY2CHK001', 48);
    await add('00000000-0000-4000-8000-00000000000c', 'user_Paid', 'I-PAIDCHK001', 73);
    await db.query(`INSERT INTO ${S}.payments(transaction_id,subscription_id,currency,minor,paid_at) VALUES ('TX-1','00000000-0000-4000-8000-00000000000c','JPY',2980,now())`);
    const store = billingStore({query: (...args) => db.query(...args)}, 'live');
    const [abandoned] = await store.deletionContracts('user_Abandoned');
    assert.equal(abandoned.has_payments, false); assert.equal(abandoned.held, false);
    assert.equal((await store.deletionContracts('user_Paid'))[0].has_payments, true);
    const erase = member => db.query(`SELECT ${S}.erase_member($1) AS result`, [member]).then(r => r.rows[0].result, e => e.message);
    assert.equal(await erase('user_Abandoned'), 'erased');
    const closed = (await db.query(`SELECT user_id,state FROM ${S}.subscriptions WHERE paypal_id='I-ABANDONED1'`)).rows[0];
    assert.equal(closed.state, 'expired'); assert.match(closed.user_id, /^user_erased/);
    assert.match(await erase('user_Young'), /open-contract/);
    assert.match(await erase('user_Day2'), /open-contract/);
    assert.match(await erase('user_Paid'), /open-contract/);
    for (const owner of [OWNER_ACCOUNT_ID, PRODUCTION_OWNER_ACCOUNT_ID]) assert.match(await erase(owner), /owner-account/);
  } finally { await db.close(); }
});

test('the SQL window and the code window are the same', () => {
  const sql = read('../db/tech-phase/017_member_erasure_unapproved_checkout.sql');
  assert.ok(sql.includes(`interval '${APPROVAL_WINDOW_MS / 3600000} hours'`));
  assert.ok(sql.includes("interval '72 hours'") && !sql.includes("interval '3 hours'"));
  assert.match(read('../services/tech-phase-billing/live-recovery.mjs'), /export const ABANDON_AFTER_MS=APPROVAL_WINDOW_MS;/);
  const sheets = read('../app/research/account/account-sheets.tsx');
  assert.ok(sheets.includes('PayPalの画面を閉じて3日ほどたってからもう一度お試しください。') && sheets.includes('try again in about 3 days.'));
  assert.ok(!sheets.includes('3時間ほど'));
  assert.match(sql, /FILE ONLY/);
});
