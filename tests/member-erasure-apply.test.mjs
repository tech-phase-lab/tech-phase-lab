// The one-off member-erasure apply job (scripts/member-erasure-apply.mjs) and the two Dockerfiles: fail safe, check first, repeatable,
// never prints a URL or password. docs/DATA-RETENTION-2026-11-20.md §8.3.
import test from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import {TARGETS, HQ_AUDIT_ACCOUNT_ID, applyTarget, applyUrl, failureLine, loadMigrations, main, passwordLiteral, ready} from '../scripts/member-erasure-apply.mjs';
import {HQ_AUDIT_ACCOUNT_ID as ENTITLEMENT_HQ} from '../lib/membership/entitlements.ts';

const read = path => readFileSync(new URL(path, import.meta.url), 'utf8');
const PW = 'a'.repeat(64), PW2 = 'b'.repeat(64);
const billingUrl = 'postgresql://postgres:adminsecret@postgres.railway.internal:5432/tech_phase_billing_live';
const resoluteUrl = 'postgresql://postgres:adminsecret@postgres.railway.internal:5432/resolute';
const MARKER = 'unapproved-checkout-closed';
const migrations = target => target.files.map(([id]) => ({id, body: `-- MIGRATION ${id}`}));

/** A fake catalog: which migrations ran, whether the login exists. Records every statement. */
function fakeClient({database = 'tech_phase_billing_live', admin = true, applied = [], role = false, failOn = null} = {}) {
  const state = {applied: new Set(applied), role, statements: [], connected: false, ended: false};
  const target = Object.values(TARGETS).find(t => t.database === database);
  const [first, second] = target.files.map(([id]) => id);
  const rows = r => ({rows: r === null ? [] : [r]});
  return {
    state,
    async connect() { state.connected = true; },
    async end() { state.ended = true; },
    async query(sql, params = []) {
      state.statements.push(sql);
      if (failOn && sql.includes(failOn)) throw Object.assign(new Error('boom with secret detail'), {code: '42501'});
      const m = sql.match(/^-- MIGRATION (\d+)$/);
      if (m) { state.applied.add(m[1]); return rows(null); }
      // The real files (main loads them): 009/026 create member_erasures; 013/033 carry the HQ refusal.
      if (/CREATE TABLE IF NOT EXISTS \w+\.member_erasures/.test(sql)) { state.applied.add(first); return rows(null); }
      if (sql.includes('CREATE OR REPLACE FUNCTION') && sql.includes(MARKER)) { state.applied.add('017'); return rows(null); }
      if (sql.includes('CREATE OR REPLACE FUNCTION') && sql.includes(HQ_AUDIT_ACCOUNT_ID)) { state.applied.add(second); return rows(null); }
      if (/^CREATE ROLE/.test(sql)) { state.role = true; return rows(null); }
      if (sql.includes('current_database() AS name')) return rows({name: database});
      if (sql.includes('rolsuper OR r.rolcreaterole')) return rows({ok: admin});
      if (sql.includes('to_regclass($1)') && String(params[0]).endsWith('.member_erasures')) return rows({ok: state.applied.has(first)});
      if (sql.includes('to_regclass($1)')) return rows({ok: true});
      if (sql.includes('to_regprocedure($1) IS NOT NULL')) return rows({ok: state.applied.has(first)});
      if (sql.includes('pg_get_functiondef') && params[0] === MARKER) return rows({ok: state.applied.has('017')});
      if (sql.includes('pg_get_functiondef')) { assert.equal(params[0], HQ_AUDIT_ACCOUNT_ID); return rows({ok: state.applied.has(second)}); }
      if (sql.includes('rolcanlogin, rolsuper')) return rows(state.role ? {rolcanlogin: true, rolsuper: false, rolcreaterole: false, rolcreatedb: false, rolbypassrls: false} : null);
      if (sql.includes('has_database_privilege') || sql.includes('has_function_privilege')) return rows({ok: state.role});
      if (sql.includes('NOT EXISTS (SELECT 1 FROM pg_class')) return rows({ok: true});
      if (sql.includes('SELECT 1 AS ok FROM pg_roles')) return rows({ok: 1});
      if (sql.includes("has_table_privilege($1, $2, 'SELECT')")) return rows({ok: state.applied.has(second)});
      if (sql.includes('SELECT 1 FROM pg_roles WHERE rolname = $1')) return rows(state.role ? {'?column?': 1} : null);
      return rows(null);
    },
  };
}

test('does nothing unless a mode is set', async () => {
  for (const env of [{}, {MEMBER_ERASURE_APPLY: 'yes'}, {MEMBER_ERASURE_APPLY: 'live'}]) assert.deepEqual(await main(env, () => assert.fail('no connection')), {event: 'MEMBER_ERASURE_APPLY_DISABLED'});
});

test('refuses a wrong host, database, scoped user or bad password before connecting', async () => {
  const never = () => assert.fail('must not connect');
  const bad = [
    {MEMBER_ERASURE_APPLY: 'billing', MEMBER_ERASURE_APPLY_DB_URL: billingUrl.replace('postgres.railway.internal', 'example.com'), MEMBER_ERASURE_BILLING_DB_PASSWORD: PW},
    {MEMBER_ERASURE_APPLY: 'billing', MEMBER_ERASURE_APPLY_DB_URL: resoluteUrl, MEMBER_ERASURE_BILLING_DB_PASSWORD: PW},
    {MEMBER_ERASURE_APPLY: 'resolute', MEMBER_ERASURE_APPLY_DB_URL: billingUrl, MEMBER_ERASURE_RESOLUTE_DB_PASSWORD: PW},
    {MEMBER_ERASURE_APPLY: 'billing', MEMBER_ERASURE_APPLY_DB_URL: billingUrl.replace('postgres:adminsecret', 'tech_phase_member_erasure:x'), MEMBER_ERASURE_BILLING_DB_PASSWORD: PW},
    {MEMBER_ERASURE_APPLY: 'resolute', MEMBER_ERASURE_APPLY_DB_URL: resoluteUrl.replace('postgres:adminsecret', 'resolute_api_reader:x'), MEMBER_ERASURE_RESOLUTE_DB_PASSWORD: PW},
    {MEMBER_ERASURE_APPLY: 'billing', MEMBER_ERASURE_APPLY_DB_URL: billingUrl + '?sslmode=disable', MEMBER_ERASURE_BILLING_DB_PASSWORD: PW},
    {MEMBER_ERASURE_APPLY: 'check', MEMBER_ERASURE_APPLY_DB_URL: billingUrl.replace('tech_phase_billing_live', 'railway')},
  ];
  for (const env of bad) await assert.rejects(main(env, never), e => e.step === 'invalid-scope');
  // An unexpanded Railway template, a short or upper-case value: refused, nothing connects.
  for (const value of [undefined, '', '${{secret(64, "abcdef0123456789")}}', 'a'.repeat(63), 'A'.repeat(64), `${'a'.repeat(63)}'`]) {
    await assert.rejects(main({MEMBER_ERASURE_APPLY: 'billing', MEMBER_ERASURE_APPLY_DB_URL: billingUrl, MEMBER_ERASURE_BILLING_DB_PASSWORD: value}, never), e => e.step === 'password-format');
  }
  assert.equal(passwordLiteral(PW), `'${PW}'`);
  assert.equal(applyUrl({MEMBER_ERASURE_APPLY_DB_URL: billingUrl}, TARGETS.billing), billingUrl);
});

test('check mode is read only and always rolled back', async () => {
  const client = fakeClient({applied: ['009', '013', '017'], role: true});
  const out = await main({MEMBER_ERASURE_APPLY: 'check', MEMBER_ERASURE_APPLY_DB_URL: billingUrl}, () => client);
  assert.equal(out.event, 'MEMBER_ERASURE_APPLY_CHECK');
  assert.equal(out.ready, true);
  assert.deepEqual(out.migrations, {'009': true, '013': true, '017': true});
  assert.equal(client.state.statements[0], 'BEGIN READ ONLY');
  assert.equal(client.state.statements.at(-1), 'ROLLBACK');
  assert.ok(!client.state.statements.some(s => /^(CREATE|ALTER|GRANT|-- MIGRATION|COMMIT)/.test(s)));
  assert.ok(client.state.ended);
  const fresh = await main({MEMBER_ERASURE_APPLY: 'check', MEMBER_ERASURE_APPLY_DB_URL: resoluteUrl}, () => fakeClient({database: 'resolute'}));
  assert.equal(fresh.ready, false);
  assert.deepEqual(fresh.migrations, {'026': false, '033': false});
  assert.equal(fresh.login.exists, false);
  assert.equal(typeof fresh.todayPlans, 'boolean');
});

test('billing: 009 then 013 then 017 then the login with EXECUTE only; a second run only sets the same password again', async () => {
  const client = fakeClient();
  const out = await applyTarget(client, TARGETS.billing, {MEMBER_ERASURE_BILLING_DB_PASSWORD: PW}, migrations(TARGETS.billing));
  assert.deepEqual(out.applied, ['009', '013', '017']);
  assert.equal(out.before.login.exists, false);
  assert.equal(ready(out.after), true);
  const s = client.state.statements;
  const at = needle => s.findIndex(x => x.startsWith(needle));
  assert.ok(at('-- MIGRATION 009') < at('-- MIGRATION 013') && at('-- MIGRATION 013') < at('-- MIGRATION 017') && at('-- MIGRATION 017') < at('CREATE ROLE tech_phase_member_erasure LOGIN'));
  assert.ok(s.includes("SET LOCAL lock_timeout = '5s'"));
  assert.ok(s.includes('GRANT EXECUTE ON FUNCTION tech_phase_billing_live.erase_member(text) TO tech_phase_member_erasure'));
  assert.ok(s.includes('GRANT EXECUTE ON FUNCTION tech_phase_billing_live.purge_expired(timestamptz) TO tech_phase_member_erasure'));
  assert.ok(s.includes('GRANT CONNECT ON DATABASE tech_phase_billing_live TO tech_phase_member_erasure'));
  assert.ok(!s.some(x => /GRANT (SELECT|INSERT|UPDATE|DELETE|ALL)/.test(x)), 'no table rights');
  assert.ok(s.find(x => x.startsWith('CREATE ROLE')).includes('NOSUPERUSER NOCREATEDB NOCREATEROLE NOREPLICATION NOBYPASSRLS NOINHERIT'));
  // The password appears only in the one role statement, never in the result.
  assert.equal(s.filter(x => x.includes(PW)).length, 1);
  assert.ok(!JSON.stringify(out).includes(PW));
  const again = fakeClient({applied: ['009', '013', '017'], role: true});
  const second = await applyTarget(again, TARGETS.billing, {MEMBER_ERASURE_BILLING_DB_PASSWORD: PW}, migrations(TARGETS.billing));
  assert.equal(second.before.login.exists, true);
  assert.ok(again.state.statements.some(x => x.startsWith('ALTER ROLE tech_phase_member_erasure LOGIN PASSWORD')));
  assert.ok(!again.state.statements.some(x => x.startsWith('CREATE ROLE')));
});

test('resolute: 026 then 033 then resolute_member_erasure; the two logins never share a password', async () => {
  const client = fakeClient({database: 'resolute'});
  const out = await applyTarget(client, TARGETS.resolute, {MEMBER_ERASURE_RESOLUTE_DB_PASSWORD: PW2, MEMBER_ERASURE_BILLING_DB_PASSWORD: PW}, migrations(TARGETS.resolute));
  assert.deepEqual(out.applied, ['026', '033']);
  assert.ok(client.state.statements.includes('GRANT EXECUTE ON FUNCTION resolute.erase_member(text) TO resolute_member_erasure'));
  await assert.rejects(applyTarget(fakeClient({database: 'resolute'}), TARGETS.resolute, {MEMBER_ERASURE_RESOLUTE_DB_PASSWORD: PW, MEMBER_ERASURE_BILLING_DB_PASSWORD: PW}, migrations(TARGETS.resolute)),
    e => e.step === 'password-reuse');
});

test('stops before any change without admin rights; a failed migration rolls back and leaves no login', async () => {
  const weak = fakeClient({admin: false});
  await assert.rejects(applyTarget(weak, TARGETS.billing, {MEMBER_ERASURE_BILLING_DB_PASSWORD: PW}, migrations(TARGETS.billing)), e => e.step === 'admin-required');
  assert.ok(!weak.state.statements.some(x => /^(-- MIGRATION|CREATE|ALTER|GRANT)/.test(x)));
  const broken = fakeClient({failOn: '-- MIGRATION 013'});
  await assert.rejects(applyTarget(broken, TARGETS.billing, {MEMBER_ERASURE_BILLING_DB_PASSWORD: PW}, migrations(TARGETS.billing)), e => {
    assert.deepEqual(failureLine(e), {event: 'MEMBER_ERASURE_APPLY_FAILED', step: 'migration-013', code: '42501'});
    assert.ok(!JSON.stringify(failureLine(e)).includes('secret detail'));
    return true;
  });
  assert.equal(broken.state.statements.at(-1), 'ROLLBACK');
  assert.ok(!broken.state.statements.some(x => /^(CREATE|ALTER) ROLE/.test(x)));
});

test('the whole run prints one line with no URL or password', async () => {
  const out = await main({MEMBER_ERASURE_APPLY: 'billing', MEMBER_ERASURE_APPLY_DB_URL: billingUrl, MEMBER_ERASURE_BILLING_DB_PASSWORD: PW}, () => fakeClient());
  assert.equal(out.event, 'MEMBER_ERASURE_APPLY_OK');
  const line = JSON.stringify(out);
  for (const secret of [PW, 'adminsecret', 'postgres.railway.internal']) assert.ok(!line.includes(secret), secret);
});

test('the real migration files load, and the HQ account matches entitlements', () => {
  for (const target of Object.values(TARGETS)) {
    const loaded = loadMigrations(target);
    assert.equal(loaded.length, target === TARGETS.billing ? 3 : 2);
    for (const m of loaded) { assert.doesNotMatch(m.body, /^BEGIN;$/m); assert.doesNotMatch(m.body, /^COMMIT;$/m); }
  }
  assert.equal(HQ_AUDIT_ACCOUNT_ID, ENTITLEMENT_HQ);
  assert.ok(read('../db/tech-phase/013_member_erasure_protected.sql').includes(HQ_AUDIT_ACCOUNT_ID));
  // 017 keeps 013's refusal of the protected accounts and carries the marker the check looks for.
  const sql017 = read('../db/tech-phase/017_member_erasure_unapproved_checkout.sql');
  assert.ok(sql017.includes(HQ_AUDIT_ACCOUNT_ID) && sql017.includes(MARKER));
  assert.ok(read('../db/resolute/033_member_erasure_protected.sql').includes(HQ_AUDIT_ACCOUNT_ID));
});

test('Dockerfiles: the apply image holds the four migrations; the job image holds only the job and pg; both are inert by default', () => {
  const apply = read('../services/member-erasure-apply/Dockerfile');
  for (const file of ['scripts/member-erasure-apply.mjs', '009_member_erasure.sql', '013_member_erasure_protected.sql', '017_member_erasure_unapproved_checkout.sql', '026_member_erasure.sql', '033_member_erasure_protected.sql']) assert.ok(apply.includes(file), file);
  assert.match(apply, /^USER node$/m);
  assert.match(apply, /^RUN node scripts\/member-erasure-apply\.mjs$/m);
  const job = read('../services/member-erasure-job/Dockerfile');
  assert.match(job, /^COPY scripts\/member-erasure-job\.mjs \.\/scripts\/member-erasure-job\.mjs$/m);
  assert.match(job, /^USER node$/m);
  assert.match(job, /^RUN node scripts\/member-erasure-job\.mjs$/m);
  assert.match(job, /"node", "scripts\/member-erasure-job\.mjs"\]$/m);
  assert.doesNotMatch(job, /COPY \. /);
});
