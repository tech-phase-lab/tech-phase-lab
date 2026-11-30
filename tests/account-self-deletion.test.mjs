import test from 'node:test';
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { randomUUID } from 'node:crypto';
import { spawnSync } from 'node:child_process';
import { PGlite } from '@electric-sql/pglite';
import { deleteOwnAccount, deletionEligibility, CONFIRM_WORD } from '../lib/account/self-deletion.ts';
import { requestMonitorErasure, memberKeys } from '../lib/account/member-erasure.ts';
import { deletionMailConfig, sendDeletionMail } from '../lib/account/deletion-mail.ts';
import { runErasureJob } from '../scripts/member-erasure-job.mjs';
import { HQ_AUDIT_ACCOUNT_ID, OWNER_ACCOUNT_ID, PRODUCTION_OWNER_ACCOUNT_ID } from '../lib/membership/entitlements.ts';

// Self-service deletion (owner request, Nov 30): orchestration with fixture ports, then the Postgres erasure end to end
// on PGlite with the real migrations (db/tech-phase 009 + 013, db/resolute 026 + 033) and the real erasure job.
const PROTECTED = [OWNER_ACCOUNT_ID, PRODUCTION_OWNER_ACCOUNT_ID, HQ_AUDIT_ACCOUNT_ID];
const MEMBER = 'user_departingMember1', EMAIL = 'member@example.test';
const VERIFIED = (autoRenew = false) => ({ verification: 'verified', autoRenew, reason: autoRenew ? 'auto-renew-active' : 'no-renewing-contract', proAccessLostAtDeletion: '2026-12-31T00:00:00.000Z' });

function fixture(over = {}) {
  const trace = [], logs = [];
  const state = { autoRenew: false, renewal: 'none', erase: 'erased', identity: 'deleted', ...over.state };
  const ports = {
    env: { MEMBER_ERASURE_ENABLED: 'true' }, monitorConfigured: () => true,
    async contract() { trace.push('contract'); return state.contract ?? VERIFIED(state.autoRenew); },
    async proSubscription() { trace.push('status'); return state.autoRenew ? { id: 'sub-1', state: 'active' } : null; },
    async cancelPro(id) { trace.push('cancel:' + id); if (state.cancelWorks !== false) state.autoRenew = false; return state.cancelWorks !== false; },
    async resoluteRenewal() { trace.push('renewal'); return state.renewal; },
    async stopResoluteRenewal() { trace.push('stop'); if (state.stopWorks !== false) state.renewal = 'stopped'; return state.stopWorks !== false; },
    async eraseMonitor() { trace.push('erase'); return state.erase; },
    async primaryEmail() { trace.push('email'); return EMAIL; },
    async deleteIdentity() { trace.push('clerk'); if (state.identity === 'throw') throw Object.assign(Error('clerk down'), { status: 500 }); return state.identity; },
    sendConfirmation: async to => { trace.push('mail'); assert.equal(to, EMAIL); return state.mail !== false; },
    log: line => logs.push(line),
    ...over.ports,
  };
  return { ports, trace, logs, state };
}

test('protected accounts (two owners, HQ audit) are refused before any step, even with confirmation', async () => {
  for (const id of PROTECTED) {
    const { ports, trace } = fixture();
    const result = await deleteOwnAccount(id, CONFIRM_WORD, ports);
    assert.equal(result.status, 403);
    assert.equal(result.body.error, 'owner-account');
    assert.deepEqual(trace, []);
    const view = await deletionEligibility(id, ports);
    assert.equal(view.canDelete, false);
    assert.equal(view.reason, 'owner-account');
    assert.deepEqual(trace, []);
  }
});

test('plain member: confirmation required, then monitor erase, Clerk delete and mail, in that order; logs carry no PII', async () => {
  const { ports, trace, logs } = fixture();
  assert.equal((await deleteOwnAccount(MEMBER, 'yes', ports)).status, 400);
  assert.deepEqual(trace, []);
  const view = await deletionEligibility(MEMBER, ports);
  assert.deepEqual([view.canDelete, view.reason, view.proWillBeCancelled, view.resoluteRenewalWillStop], [true, 'ready', false, false]);
  trace.length = 0;
  const result = await deleteOwnAccount(MEMBER, CONFIRM_WORD, ports);
  assert.equal(result.status, 200);
  assert.deepEqual(result.body, { ok: true, status: 'deleted', mail: true });
  assert.deepEqual(trace, ['contract', 'renewal', 'erase', 'email', 'clerk', 'mail']);
  const text = JSON.stringify(logs);
  for (const secret of [MEMBER, EMAIL, 'sub-1']) assert.equal(text.includes(secret), false);
  assert.ok(logs.every(line => line.event === 'account-deletion'));
});

test('active PRO subscription: cancelled through the existing cancel path first, re-checked, then deletion continues', async () => {
  const { ports, trace } = fixture({ state: { autoRenew: true } });
  const view = await deletionEligibility(MEMBER, ports);
  assert.equal(view.proWillBeCancelled, true);
  trace.length = 0;
  const result = await deleteOwnAccount(MEMBER, CONFIRM_WORD, ports);
  assert.equal(result.status, 200);
  assert.deepEqual(trace.slice(0, 4), ['contract', 'status', 'cancel:sub-1', 'contract']);
  assert.ok(trace.indexOf('cancel:sub-1') < trace.indexOf('erase'));
});

test('PRO that cannot be confirmed cancelled, or an unverified contract, blocks with nothing erased or deleted', async () => {
  for (const state of [{ autoRenew: true, cancelWorks: false }, { contract: { verification: 'unavailable', autoRenew: null, reason: 'contract-unverified', proAccessLostAtDeletion: null } }]) {
    const { ports, trace } = fixture({ state });
    const result = await deleteOwnAccount(MEMBER, CONFIRM_WORD, ports);
    assert.equal(result.status, 409);
    assert.match(result.body.error, /^(pro-cancel-unverified|contract-unverified)$/);
    assert.equal(trace.includes('erase') || trace.includes('clerk'), false);
  }
});

test('RESOLUTE automatic renewal: active is stopped first; a failed stop, review or unreadable state blocks', async () => {
  const ok = fixture({ state: { renewal: 'active' } });
  assert.equal((await deletionEligibility(MEMBER, ok.ports)).resoluteRenewalWillStop, true);
  ok.trace.length = 0;
  assert.equal((await deleteOwnAccount(MEMBER, CONFIRM_WORD, ok.ports)).status, 200);
  assert.deepEqual(ok.trace.slice(0, 4), ['contract', 'renewal', 'stop', 'renewal']);
  for (const [state, error] of [[{ renewal: 'active', stopWorks: false }, 'resolute-stop-unverified'], [{ renewal: 'review' }, 'resolute-renewal-review'], [{ renewal: 'unverified' }, 'resolute-unverified']]) {
    const { ports, trace } = fixture({ state });
    const result = await deleteOwnAccount(MEMBER, CONFIRM_WORD, ports);
    assert.equal(result.status, 409);
    assert.equal(result.body.error, error);
    assert.equal(trace.includes('erase') || trace.includes('clerk'), false);
  }
  // A stopped or ended plan never blocks.
  for (const renewal of ['stopped', 'ended', 'failed', 'none']) assert.equal((await deleteOwnAccount(MEMBER, CONFIRM_WORD, fixture({ state: { renewal } }).ports)).status, 200);
});

test('idempotent: a failed step keeps the account; repeating finishes; an already deleted Clerk user counts as done', async () => {
  const monitorDown = fixture({ state: { erase: 'failed' } });
  assert.equal((await deleteOwnAccount(MEMBER, CONFIRM_WORD, monitorDown.ports)).status, 503);
  assert.equal(monitorDown.trace.includes('clerk'), false);
  const clerkDown = fixture({ state: { identity: 'throw' } });
  assert.equal((await deleteOwnAccount(MEMBER, CONFIRM_WORD, clerkDown.ports)).body.error, 'identity-delete-failed');
  clerkDown.state.identity = 'deleted';
  assert.equal((await deleteOwnAccount(MEMBER, CONFIRM_WORD, clerkDown.ports)).status, 200);
  const again = fixture({ state: { identity: 'already-deleted' } });
  assert.equal((await deleteOwnAccount(MEMBER, CONFIRM_WORD, again.ports)).status, 200);
  // Mail failure or no mail sender never fails the deletion.
  assert.deepEqual((await deleteOwnAccount(MEMBER, CONFIRM_WORD, fixture({ state: { mail: false } }).ports)).body, { ok: true, status: 'deleted', mail: false });
  const silent = fixture({ ports: { sendConfirmation: null } });
  assert.equal((await deleteOwnAccount(MEMBER, CONFIRM_WORD, silent.ports)).status, 200);
  assert.equal(silent.trace.includes('email'), false);
});

test('disabled or unconfigured erasure: the screen says so and DELETE changes nothing', async () => {
  for (const over of [{ env: {} }, { monitorConfigured: () => false }]) {
    const { ports, trace } = fixture({ ports: over });
    assert.equal((await deletionEligibility(MEMBER, ports)).reason, 'deletion-unavailable');
    assert.equal((await deleteOwnAccount(MEMBER, CONFIRM_WORD, ports)).status, 503);
    assert.deepEqual(trace, []);
  }
});

test('monitor erasure request: derived keys, bearer token, protected accounts never sent, failures reported', async () => {
  const env = { RESEARCH_MONITOR_URL: 'https://monitor.fixture.test', RESEARCH_MONITOR_TOKEN: 'fixture-token' }, calls = [];
  const fetchImpl = async (url, init) => { calls.push({ url, init }); return Response.json({ ok: true, status: 'erased', pushDevices: 1, receipt: 'r' }); };
  assert.equal(await requestMonitorErasure(env, MEMBER, fetchImpl, 'self-service'), 'erased');
  assert.equal(calls[0].url, 'https://monitor.fixture.test/member/erase');
  assert.equal(calls[0].init.headers.Authorization, 'Bearer fixture-token');
  assert.deepEqual(JSON.parse(calls[0].init.body), { memberId: MEMBER, keys: memberKeys('fixture-token', MEMBER) });
  for (const id of PROTECTED) assert.equal(await requestMonitorErasure(env, id, fetchImpl, 'self-service'), 'failed');
  assert.equal(calls.length, 1);
  assert.equal(await requestMonitorErasure({}, MEMBER, fetchImpl, 'self-service'), 'unconfigured');
  assert.equal(await requestMonitorErasure(env, MEMBER, async () => new Response('x', { status: 503 }), 'self-service'), 'failed');
});

test('confirmation mail: off unless fully configured; one Resend call; never throws', async () => {
  assert.equal(deletionMailConfig({}), null);
  assert.equal(deletionMailConfig({ ACCOUNT_DELETION_MAIL_ENABLED: 'true', ACCOUNT_DELETION_RESEND_API_KEY: 'bad', ACCOUNT_DELETION_MAIL_FROM: 'a@b.test' }), null);
  const config = deletionMailConfig({ ACCOUNT_DELETION_MAIL_ENABLED: 'true', ACCOUNT_DELETION_RESEND_API_KEY: 're_fixture_key_123', ACCOUNT_DELETION_MAIL_FROM: 'Tech Phase <no-reply@mail.example.test>' });
  assert.ok(config);
  const calls = [];
  assert.equal(await sendDeletionMail(config, EMAIL, async (url, init) => { calls.push({ url, init }); return Response.json({ id: 'mail-1' }); }), true);
  assert.equal(calls[0].url, 'https://api.resend.com/emails');
  assert.deepEqual(JSON.parse(calls[0].init.body).to, [EMAIL]);
  assert.equal(await sendDeletionMail(config, EMAIL, async () => { throw Error('down'); }), false);
  assert.equal(await sendDeletionMail(config, 'not-an-address', async () => Response.json({ id: 'x' })), false);
});

// ---- Postgres end to end (PGlite) -----------------------------------------------------------------------------------
const ROLES = ['resolute_plan_writer', 'resolute_notification_writer', 'tech_phase_billing_live_writer', 'resolute_member_erasure', 'tech_phase_member_erasure',
  'tech_phase_billing_live_backup', 'resolute_payment_live_writer', 'resolute_payment_sandbox_writer'];
const RESOLUTE = ['001_entitlements', '002_plans', '003_plan_answers_fx', '004_notification_settings', '005_notification_outbox', '010_payments_sandbox',
  '014_payments_live', '017_notification_suppressions', '018_protection_outbox', '021_guest_payments', '022_guest_receipt_queue', '025_auto_renewal', '026_member_erasure'];
const BILLING = ['005_billing_live', '006_live_recovery', '007_billing_security', '008_yearly_plans', '009_member_erasure', '010_terms_consent'];
const sql = name => readFile(new URL(`../db/${name}.sql`, import.meta.url), 'utf8');

async function database() {
  const boot = new PGlite(); await boot.exec('CREATE DATABASE resolute'); const data = await boot.dumpDataDir(); await boot.close();
  const db = new PGlite({ database: 'resolute', loadDataDir: data });
  for (const role of ROLES) await db.exec(`CREATE ROLE ${role} NOLOGIN`);
  for (const name of RESOLUTE) await db.exec(await sql(`resolute/${name}`));
  // Stand-ins for 027/028 (their own prerequisites are out of scope here): the columns erase_member touches.
  await db.exec(`CREATE TABLE resolute.today_plans(clerk_user_id text NOT NULL, market_date date NOT NULL);
    CREATE TABLE resolute.tonight_nights(clerk_user_id text NOT NULL, night_date date NOT NULL);
    CREATE TABLE resolute.tonight_questions(clerk_user_id text NOT NULL, night_date date NOT NULL)`);
  for (const name of BILLING) await db.exec(await sql(`tech-phase/${name}`));
  await db.exec(await sql('resolute/033_member_erasure_protected'));
  await db.exec(await sql('tech-phase/013_member_erasure_protected'));
  // Idempotent re-application.
  await db.exec(await sql('resolute/033_member_erasure_protected'));
  await db.exec(await sql('tech-phase/013_member_erasure_protected'));
  return db;
}

async function seed(db, user, { renewal = 'active', pro = 'active' } = {}) {
  const order = randomUUID(), at = '2026-03-10T00:00:00Z', sub = randomUUID(), tx = 'TX' + sub.slice(0, 8);
  await db.query(`INSERT INTO resolute.entitlements VALUES ($1,'resolute_v1','use',$2,NULL,NULL,'purchase',now(),now())`, [user, at]);
  await db.query(`INSERT INTO resolute.plans VALUES ($1,1,'{"answersVersion":1,"answers":{},"fx":{}}',now(),now(),NULL)`, [user]);
  await db.query(`INSERT INTO resolute.notification_settings VALUES ($1,'{"deliveryHourJst":"8","morningEnabled":true,"alertsEnabled":true,"watchItems":[]}',1,now())`, [user]);
  await db.query(`INSERT INTO resolute.today_plans VALUES ($1,'2026-11-27')`, [user]);
  await db.query(`INSERT INTO resolute.tonight_questions VALUES ($1,'2026-11-27')`, [user]);
  await db.query(`INSERT INTO resolute_payments_live.orders(id,user_id,request_key,capture_key,quote,paypal_id,capture_id,state,created_at,expires_at,paid_at)
    VALUES ($1,$2,$3,$4,'{"kind":"initial","product":"resolute_v1"}',$5,$6,'paid',$7,$7::timestamptz + interval '1 hour',$7)`,
  [order, user, randomUUID(), randomUUID(), 'P' + order.slice(0, 8), 'C' + order.slice(0, 8), at]);
  await db.query(`INSERT INTO resolute_payments_live.grants VALUES ($1,$2,'initial',$3,$3::timestamptz + interval '1 year','active')`, [order, user, at]);
  await db.query(`INSERT INTO resolute_payments_live.renewal_plans(user_id,source_order_id,token_id,language,state,consent_at,consent_version,next_renewal_at)
    VALUES ($1,$2,$3,'ja',$4,now(),'v1',now() + interval '1 year')`, [user, order, 'tok' + order.slice(0, 8), renewal]);
  await db.query(`INSERT INTO tech_phase_billing_live.subscriptions(id,user_id,currency,minor,terms_version,paypal_id,state)
    VALUES ($1,$2,'JPY',2980,'2026-10',$3,$4)`, [sub, user, 'I-' + sub.slice(0, 8), pro]);
  await db.query(`INSERT INTO tech_phase_billing_live.payments VALUES ($1,$2,'JPY',2980,'2026-04-01T00:00:00Z',now())`, [tx, sub]);
  return { order, sub, tx };
}

const count = async (db, text, args) => (await db.query(text, args)).rows[0].n;
/** Every row anywhere that still names the member, except the deliberate tombstones (restore protection; the plans row
 * is kept as an empty tombstone by the plan API's own DELETE convention and is checked separately). */
async function rowsNaming(db, user) {
  const columns = (await db.query(`SELECT table_schema, table_name, column_name FROM information_schema.columns
    WHERE column_name IN ('user_id','clerk_user_id') AND table_schema IN ('resolute','resolute_payments_live','resolute_payments_sandbox','tech_phase_billing_live')
      AND table_name NOT IN ('plans','plan_deletions','notification_suppressions','protection_outbox','entitlement_periods')`)).rows;
  const found = {};
  for (const c of columns) {
    const n = await count(db, `SELECT count(*)::int AS n FROM ${c.table_schema}.${c.table_name} WHERE ${c.column_name}=$1`, [user]);
    if (n) found[`${c.table_schema}.${c.table_name}`] = n;
  }
  return found;
}

test('end to end on PGlite: cancel first, erase, detach payments, owners refused, repeat is harmless, backup inventory accepted', async t => {
  const db = await database(); t.after(() => db.close());
  const { order, sub, tx } = await seed(db, MEMBER);
  for (const id of PROTECTED) await seed(db, id, { renewal: 'stopped', pro: 'cancelled' });

  // The monitor's queue (scripts/research/member_data_retention.py) after the web asked for the erasure. Protected ids
  // would never be queued; they are listed here to show the job and the SQL refuse them anyway.
  const acks = [], queue = [{ memberId: MEMBER, pending: ['billing', 'resolute'] }, ...PROTECTED.map(memberId => ({ memberId, pending: ['billing', 'resolute'] }))];
  const monitor = { async pending() { return queue.filter(r => r.pending.length); }, async acknowledge(member, step) { acks.push(step); const r = queue.find(x => x.memberId === member); r.pending = r.pending.filter(s => s !== step); } };
  const databases = { billing: db, resolute: db };
  const env = { MEMBER_ERASURE_ENABLED: 'true' }, lines = [];

  // Before the self-service steps ran: open PRO contract and active RESOLUTE renewal both block (nothing erased).
  const blocked = await runErasureJob({ env, monitor, databases, log: l => lines.push(l) });
  assert.deepEqual(blocked.blocked, { 'billing:open-contract': 1, 'resolute:open-renewal': 1 });
  assert.equal(blocked.skippedOwner, 3);
  assert.equal(await count(db, `SELECT count(*)::int AS n FROM resolute.plans WHERE clerk_user_id=$1 AND plan IS NOT NULL`, [MEMBER]), 1);

  // What the self-service path does first: PRO cancelled (existing cancel path) and RESOLUTE renewal stopped (existing stop path).
  await db.query(`UPDATE tech_phase_billing_live.subscriptions SET state='cancelled' WHERE id=$1`, [sub]);
  await db.query(`UPDATE resolute_payments_live.renewal_plans SET state='stopped' WHERE user_id=$1`, [MEMBER]);
  // A charge still in flight blocks even a stopped plan, until it settles.
  const charge = randomUUID();
  await db.query(`INSERT INTO resolute_payments_live.orders(id,user_id,request_key,capture_key,quote,state,created_at,expires_at)
    VALUES ($1,$2,$3,$4,'{"kind":"renewal"}','capturing',now() - interval '2 days',now() - interval '1 day')`, [charge, MEMBER, randomUUID(), randomUUID()]);
  await db.query(`INSERT INTO resolute_payments_live.renewal_charges(order_id,user_id,period_end,attempt,state) VALUES ($1,$2,now(),1,'charging')`, [charge, MEMBER]);
  const inflight = await runErasureJob({ env, monitor, databases, log: l => lines.push(l) });
  assert.deepEqual(inflight.blocked, { 'resolute:open-renewal': 1 });
  assert.deepEqual(acks, ['billing']);
  await db.query(`UPDATE resolute_payments_live.renewal_charges SET state='declined' WHERE order_id=$1`, [charge]);
  await db.query(`UPDATE resolute_payments_live.orders SET state='declined' WHERE id=$1`, [charge]);
  // An abandoned checkout that already expired does not block; one that can still be captured does.
  const fresh = randomUUID();
  await db.query(`INSERT INTO resolute_payments_live.orders(id,user_id,request_key,capture_key,quote,state,created_at,expires_at)
    VALUES ($1,$2,$3,$4,'{"kind":"initial"}','created',now(),now() + interval '1 hour')`, [fresh, MEMBER, randomUUID(), randomUUID()]);
  await assert.rejects(db.query('SELECT resolute.erase_member($1)', [MEMBER]), /open-order/);
  await db.query(`UPDATE resolute_payments_live.orders SET created_at=now() - interval '2 days', expires_at=now() - interval '1 day' WHERE id=$1`, [fresh]);

  const done = await runErasureJob({ env, monitor, databases, log: l => lines.push(l) });
  assert.deepEqual(done.blocked, {});
  assert.equal(done.failed, 0);
  assert.deepEqual(acks, ['billing', 'resolute']);
  assert.deepEqual(await rowsNaming(db, MEMBER), {});
  assert.equal(await count(db, `SELECT count(*)::int AS n FROM resolute.plans WHERE clerk_user_id=$1 AND (plan IS NOT NULL OR deleted_at IS NULL)`, [MEMBER]), 0);
  const [{ user_id: pseudonym }] = (await db.query(`SELECT user_id FROM resolute_payments_live.orders WHERE id=$1`, [order])).rows;
  assert.match(pseudonym, /^user_erased[a-f0-9]{32}$/);
  assert.equal(await count(db, `SELECT count(*)::int AS n FROM resolute_payments_live.renewal_plans WHERE source_order_id=$1`, [order]), 0);
  assert.match((await db.query(`SELECT user_id FROM tech_phase_billing_live.subscriptions WHERE id=$1`, [sub])).rows[0].user_id, /^user_erased[a-f0-9]{32}$/);
  assert.equal(await count(db, `SELECT count(*)::int AS n FROM tech_phase_billing_live.payments WHERE transaction_id=$1`, [tx]), 1, 'payment evidence kept');
  assert.equal(await count(db, `SELECT count(*)::int AS n FROM resolute.plan_deletions WHERE clerk_user_id=$1`, [MEMBER]), 1, 'restore tombstone');

  // Protected accounts: refused by the SQL itself, untouched.
  for (const id of PROTECTED) {
    await assert.rejects(db.query('SELECT resolute.erase_member($1)', [id]), /owner-account/);
    await assert.rejects(db.query('SELECT tech_phase_billing_live.erase_member($1)', [id]), /owner-account/);
    assert.equal(await count(db, `SELECT count(*)::int AS n FROM resolute.plans WHERE clerk_user_id=$1 AND plan IS NOT NULL`, [id]), 1);
    assert.equal(await count(db, `SELECT count(*)::int AS n FROM tech_phase_billing_live.subscriptions WHERE user_id=$1`, [id]), 1);
  }

  // Repeating (a second webhook delivery, a retried request) is harmless.
  queue[0].pending = ['billing', 'resolute'];
  const again = await runErasureJob({ env, monitor, databases, log: l => lines.push(l) });
  assert.equal(again.failed, 0);
  assert.equal((await db.query('SELECT tech_phase_billing_live.erase_member($1) AS r', [MEMBER])).rows[0].r, 'nothing-to-erase');
  assert.equal((await db.query('SELECT resolute.erase_member($1) AS r', [MEMBER])).rows[0].r, 'erased-no-payments');
  assert.equal(JSON.stringify(lines).includes(MEMBER), false);

  // The live backup's inventory check accepts the schema once 009 is applied (and only with reviewed tables).
  const tables = (await db.query(`SELECT tablename FROM pg_tables WHERE schemaname='tech_phase_billing_live' ORDER BY tablename`)).rows.map(r => r.tablename);
  assert.ok(tables.includes('member_erasures'));
  const check = spawnSync('python3', ['-I', '-c', `import importlib.util,json,sys
spec=importlib.util.spec_from_file_location('b',sys.argv[1]);b=importlib.util.module_from_spec(spec);spec.loader.exec_module(b)
print(json.dumps(b.expected_inventory(json.loads(sys.argv[2]))))`, new URL('../services/tech-phase-live-backup/backup.py', import.meta.url).pathname, JSON.stringify(tables)], { encoding: 'utf8' });
  assert.equal(check.status, 0, check.stderr);
  assert.deepEqual(JSON.parse(check.stdout), tables);
  // 013 lets the SELECT-only backup login read the new table.
  assert.equal((await db.query(`SELECT has_table_privilege('tech_phase_billing_live_backup','tech_phase_billing_live.member_erasures','SELECT') AS ok`)).rows[0].ok, true);
});
