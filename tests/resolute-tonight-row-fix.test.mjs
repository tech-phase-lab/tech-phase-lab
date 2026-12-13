// One-off removal of the owner's bogus 2026-11-25 ★5 「これまでのあなた」 row (owner approval, Dec 13): inert by default, read-only dry
// run, deletes only the owner rows of that night without an alert, counts only in the output, repeatable.
import test from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import {PGlite} from '@electric-sql/pglite';
import {OWNER_IDS, NIGHT, fixMode, fixUrl, main} from '../scripts/resolute-tonight-row-fix.mjs';
import {OWNER_ACCOUNT_ID, PRODUCTION_OWNER_ACCOUNT_ID} from '../lib/membership/entitlements.ts';

const read = path => readFileSync(new URL(path, import.meta.url), 'utf8');
const URL_OK = 'postgresql://postgres:adminsecret@postgres.railway.internal:5432/resolute';
const OTHER = 'user_someoneElse1';

async function database() {
  const db = new PGlite();
  await db.exec(`CREATE SCHEMA resolute;
   CREATE TABLE resolute.tonight_nights (clerk_user_id text NOT NULL, night_date date NOT NULL, stars smallint, alert boolean NOT NULL DEFAULT false,
    opened_at timestamptz NOT NULL DEFAULT statement_timestamp(), answer text, answered_at timestamptz, PRIMARY KEY (clerk_user_id, night_date));
   CREATE TABLE resolute.tonight_questions (clerk_user_id text NOT NULL, night_date date NOT NULL, state text NOT NULL, PRIMARY KEY (clerk_user_id, night_date));
   CREATE TABLE resolute.risk_days (day date PRIMARY KEY, state text NOT NULL, articles jsonb NOT NULL DEFAULT '[]');`);
  // The published edition after the night had ★3 at most.
  await db.query(`INSERT INTO resolute.risk_days VALUES ('2026-11-26','ready','[{"stars":3},{"stars":null}]'), ('2026-12-02','ready','[{"stars":5}]')`);
  await db.query(`INSERT INTO resolute.tonight_nights(clerk_user_id,night_date,stars,alert,opened_at) VALUES
   ($1,'2026-11-25',5,false,'2026-11-26T03:00:00Z'), ($1,'2026-12-01',5,false,'2026-12-02T03:00:00Z'),
   ($2,'2026-11-25',4,false,'2026-11-26T05:00:00Z'), ($2,'2026-12-01',5,false,'2026-12-02T05:00:00Z'), ($2,'2026-12-09',null,true,'2026-12-10T05:00:00Z')`, [OWNER_IDS[1], OTHER]);
  await db.query(`INSERT INTO resolute.tonight_questions VALUES ($1,'2026-11-25','ready')`, [OWNER_IDS[1]]);
  return db;
}
/** pg.Client over PGlite (the job only uses query/connect/end and rowCount). */
const client = db => ({async connect() {}, async end() {}, async query(sql, params) {
  if (/^SELECT current_database\(\)/.test(sql)) return {rows: [{name: 'resolute'}]};
  const r = await db.query(sql, params); return {rows: r.rows, rowCount: r.affectedRows ?? r.rows.length};
}});
const count = async (db, sql, params = []) => (await db.query(sql, params)).rows[0].n;

test('the owner ids are the ones in lib/membership/entitlements.ts', () => {
  assert.deepEqual(OWNER_IDS, [OWNER_ACCOUNT_ID, PRODUCTION_OWNER_ACCOUNT_ID]);
  assert.equal(NIGHT, '2026-11-25');
});

test('inert without the switch; only the admin URL of database resolute on the private host', async () => {
  assert.deepEqual(await main({}, []), {state: 'DISABLED'});
  assert.equal(fixMode({RESOLUTE_TONIGHT_ROW_FIX: 'yes'}, []), null);
  assert.equal(fixMode({}, ['--apply']), 'apply');
  assert.equal(fixMode({RESOLUTE_TONIGHT_ROW_FIX: 'dry-run'}, []), 'dry-run');
  assert.equal(fixUrl({RESOLUTE_TONIGHT_ROW_FIX_DB_URL: URL_OK}), URL_OK);
  for (const bad of ['', 'postgresql://postgres:x@db.example.com/resolute', 'postgresql://postgres:x@postgres.railway.internal/tech_phase_billing_live',
    'postgresql://resolute_notification_writer:x@postgres.railway.internal/resolute', 'postgresql://postgres@postgres.railway.internal/resolute'])
    assert.throws(() => fixUrl({RESOLUTE_TONIGHT_ROW_FIX_DB_URL: bad}), /invalid-scope/);
});

test('dry run changes nothing and reports counts only', async () => {
  const db = await database();
  const r = await main({RESOLUTE_TONIGHT_ROW_FIX: 'dry-run', RESOLUTE_TONIGHT_ROW_FIX_DB_URL: URL_OK}, [], () => client(db));
  assert.equal(r.state, 'DRY_RUN');
  assert.deepEqual(r.owner, {rows: 1, deletable: 1, unsupportedStars: 1, deleted: 0, remainingDeletable: 1});
  assert.deepEqual(r.others, {rows: 3, members: 1, openedBeforeFix: 2, onNight: 1, unsupportedStars: 1, unsupportedMembers: 1});
  assert.equal(await count(db, 'SELECT count(*)::int AS n FROM resolute.tonight_nights'), 5);
  assert.doesNotMatch(JSON.stringify(r), /user_|2026-12|adminsecret/);
});

test('apply deletes only the owner row of 2026-11-25 (not other nights, not other members, not the questions); a second run deletes nothing', async () => {
  const db = await database();
  const env = {RESOLUTE_TONIGHT_ROW_FIX: 'apply', RESOLUTE_TONIGHT_ROW_FIX_DB_URL: URL_OK};
  const r = await main(env, [], () => client(db));
  assert.equal(r.state, 'APPLIED'); assert.equal(r.owner.deleted, 1); assert.equal(r.owner.remainingDeletable, 0);
  assert.equal(await count(db, 'SELECT count(*)::int AS n FROM resolute.tonight_nights WHERE clerk_user_id=$1', [OWNER_IDS[1]]), 1);
  assert.equal(await count(db, 'SELECT count(*)::int AS n FROM resolute.tonight_nights WHERE clerk_user_id=$1', [OTHER]), 3);
  assert.equal(await count(db, 'SELECT count(*)::int AS n FROM resolute.tonight_questions'), 1);
  const again = await main(env, [], () => client(db));
  assert.equal(again.owner.deleted, 0); assert.equal(again.owner.rows, 0);
});

test('an alert night of the owner on 2026-11-25 is kept', async () => {
  const db = await database();
  await db.query(`UPDATE resolute.tonight_nights SET alert=true WHERE clerk_user_id=$1 AND night_date='2026-11-25'`, [OWNER_IDS[1]]);
  const r = await main({RESOLUTE_TONIGHT_ROW_FIX: 'apply', RESOLUTE_TONIGHT_ROW_FIX_DB_URL: URL_OK}, [], () => client(db));
  assert.equal(r.owner.rows, 1); assert.equal(r.owner.deleted, 0);
  assert.equal(await count(db, `SELECT count(*)::int AS n FROM resolute.tonight_nights WHERE night_date='2026-11-25'`), 2);
});

test('Dockerfile: only this script and pg; inert at build', () => {
  const docker = read('../services/resolute-tonight-row-fix/Dockerfile');
  assert.match(docker, /COPY scripts\/resolute-tonight-row-fix\.mjs \.\/scripts\/resolute-tonight-row-fix\.mjs/);
  assert.match(docker, /RUN node scripts\/resolute-tonight-row-fix\.mjs/);
  assert.match(docker, /CMD \["timeout", "--signal=TERM", "--kill-after=10s", "120s", "node", "scripts\/resolute-tonight-row-fix\.mjs"\]/);
  assert.doesNotMatch(docker, /COPY \. /);
});
