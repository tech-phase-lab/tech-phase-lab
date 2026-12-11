// One-off migration job for db/resolute/039 (RESOLUTE buyer list view for the owner's spreadsheet, owner Dec 11): off by default,
// scope checks, prechecks, verify (reader may SELECT the view and nothing else), re-run harmless.
import test from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import {PGlite} from '@electric-sql/pglite';
import * as apply from '../scripts/resolute/apply-buyer-list.mjs';

const clientFor = db => ({query: (sql, params) => params ? db.query(sql, params) : db.exec(sql).then(r => r.at(-1) ?? {rows: []})});
const OK = {buyerList: true, readerGrant: true, readerWrite: false};
async function resoluteDb(t) {
  const boot = new PGlite(); await boot.exec('CREATE DATABASE resolute'); const data = await boot.dumpDataDir(); await boot.close();
  const d = new PGlite({database: 'resolute', loadDataDir: data}); t.after(() => d.close());
  return d;
}
// Only the columns the view reads (014, 016, 021, 025, 036, 037).
const LEDGER = `CREATE SCHEMA resolute_payments_live;
CREATE TABLE resolute_payments_live.orders(id text PRIMARY KEY, user_id text, guest_id text, quote jsonb, state text, created_at timestamptz, paid_at timestamptz);
CREATE TABLE resolute_payments_live.grants(order_id text, expires_at timestamptz, state text);
CREATE TABLE resolute_payments_live.renewal_plans(user_id text, state text);
CREATE TABLE resolute_payments_live.bank_orders(order_id text, state text, pay_by date, requested_pay_by date, deposited integer, overpaid boolean, late boolean);
CREATE TABLE resolute_payments_live.guest_card_buyers(order_id text, email text);`;

test('apply-buyer-list: inert unless the exact flag, and only the internal resolute database with an admin role', async () => {
  assert.deepEqual(await apply.main({}), {event: 'RESOLUTE_BUYER_LIST_APPLY_DISABLED'});
  assert.deepEqual(await apply.main({RESOLUTE_APPLY_BUYER_LIST: 'yes', RESOLUTE_APPLY_DB_URL: 'postgres://a@postgres.railway.internal/resolute'}),
    {event: 'RESOLUTE_BUYER_LIST_APPLY_DISABLED'});
  for (const [url, code] of [['', 'URL_UNREADABLE'], ['mysql://admin@postgres.railway.internal/resolute', 'URL_PROTOCOL'],
    ['postgres://admin@example.com/resolute', 'URL_HOST'], ['postgres://admin@postgres.railway.internal/railway', 'URL_DATABASE'],
    ['postgres://resolute_api_reader@postgres.railway.internal/resolute', 'SCOPED_ROLE']])
    await assert.rejects(apply.main({RESOLUTE_APPLY_BUYER_LIST: 'apply', RESOLUTE_APPLY_DB_URL: url}), e => e.step === 'scope' && e.code === code);
  let made = 0;
  const failing = () => ({connect: async () => { made++; throw Object.assign(new Error('postgres://secret@x'), {code: 'ECONNREFUSED'}); }, end: async () => {}});
  await assert.rejects(apply.main({RESOLUTE_APPLY_BUYER_LIST: 'apply', RESOLUTE_APPLY_DB_URL: 'postgres://admin:pw@postgres.railway.internal/resolute'}, failing, async () => {}),
    e => e.step === 'connect' && e.code === 'ECONNREFUSED');
  assert.equal(made, 4);
  assert.equal(JSON.stringify(apply.failureLine(new Error('postgres://admin:pw@host/resolute'))),
    '{"event":"RESOLUTE_BUYER_LIST_APPLY_FAILED","step":"unknown","code":"UNKNOWN"}');
});

test('apply-buyer-list: prechecks, applies 039 once, the reader may only SELECT the view; re-run harmless, rows untouched', async t => {
  const db = await resoluteDb(t), client = clientFor(db);
  await assert.rejects(apply.applyBuyerList(client), e => e.step === 'precheck' && e.code === 'TABLE_MISSING');
  await db.exec(LEDGER);
  await assert.rejects(apply.applyBuyerList(client), e => e.step === 'precheck' && e.code === 'READER_MISSING');
  await db.exec('CREATE ROLE resolute_api_reader NOLOGIN; GRANT USAGE ON SCHEMA resolute_payments_live TO resolute_api_reader');
  await assert.rejects(apply.applyBuyerList(client, 'BEGIN; CREATE VIEW resolute_payments_live.buyer_list AS SELECT 1 AS x; SELECT 1/0; COMMIT;'),
    e => e.step === 'migrate' && e.code === '22012');
  assert.equal((await db.query("SELECT to_regclass('resolute_payments_live.buyer_list') IS NULL AS gone")).rows[0].gone, true);
  await db.exec(`INSERT INTO resolute_payments_live.orders VALUES
    ('o1', 'user_1', NULL, '{"product":"resolute_v1","kind":"initial","minor":"9800","currency":"JPY"}', 'paid', now(), now()),
    ('o2', 'user_2', NULL, '{"product":"resolute_v1","kind":"initial"}', 'created', now(), NULL)`);
  assert.deepEqual(await apply.applyBuyerList(client), OK);
  assert.deepEqual(await apply.applyBuyerList(client), OK, 're-running is harmless');
  const rows = (await db.query('SELECT order_id, member_id, minor, provider FROM resolute_payments_live.buyer_list')).rows;
  assert.deepEqual(rows, [{order_id: 'o1', member_id: 'user_1', minor: 9800, provider: 'paypal'}], 'checkouts that never paid are left out');
  assert.equal((await db.query('SELECT count(*)::int AS n FROM resolute_payments_live.orders')).rows[0].n, 2);
  assert.equal((await db.query("SELECT has_table_privilege('resolute_api_reader', 'resolute_payments_live.orders', 'SELECT') AS ok")).rows[0].ok, false);
});

test('apply-buyer-list: the DB setup image carries the script and 039; its default start stays the inert setup', () => {
  const docker = readFileSync(new URL('../services/resolute-live-db-setup/Dockerfile', import.meta.url), 'utf8');
  assert.match(docker, /scripts\/resolute\/apply-buyer-list\.mjs/);
  assert.match(docker, /db\/resolute\/039_buyer_list_reader\.sql/);
  assert.match(docker, /CMD \["timeout", "--signal=TERM", "--kill-after=10s", "180s", "node", "scripts\/resolute\/live-db-setup\.mjs"\]/);
  const script = readFileSync(new URL('../scripts/resolute/apply-buyer-list.mjs', import.meta.url), 'utf8');
  assert.doesNotMatch(script, /console\.(log|error)\((?!JSON\.stringify)/, 'output is JSON only');
});
