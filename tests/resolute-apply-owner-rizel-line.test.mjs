// One-off migration job for db/resolute/040 (owner's RIZEL line + on/off switch, owner Dec 11): off by default, scope checks, verify.
import test from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import {PGlite} from '@electric-sql/pglite';
import * as apply from '../scripts/resolute/apply-owner-rizel-line.mjs';

const clientFor = db => ({query: (sql, params) => params ? db.query(sql, params) : db.exec(sql).then(r => r.at(-1) ?? {rows: []})});
const OK = {ownerLine: true, ownerSwitch: true, switchRow: true, writerGrant: true};

test('apply-owner-rizel-line: inert unless the exact flag, and only the internal resolute database with an admin role', async () => {
  assert.deepEqual(await apply.main({}), {event: 'RESOLUTE_OWNER_RIZEL_LINE_APPLY_DISABLED'});
  assert.deepEqual(await apply.main({RESOLUTE_APPLY_OWNER_RIZEL_LINE: 'yes', RESOLUTE_APPLY_DB_URL: 'postgres://a@postgres.railway.internal/resolute'}),
    {event: 'RESOLUTE_OWNER_RIZEL_LINE_APPLY_DISABLED'});
  for (const [url, code] of [['', 'URL_UNREADABLE'], ['mysql://admin@postgres.railway.internal/resolute', 'URL_PROTOCOL'],
    ['postgres://admin@example.com/resolute', 'URL_HOST'], ['postgres://admin@postgres.railway.internal/railway', 'URL_DATABASE'],
    ['postgres://resolute_risk_writer@postgres.railway.internal/resolute', 'SCOPED_ROLE']])
    await assert.rejects(apply.main({RESOLUTE_APPLY_OWNER_RIZEL_LINE: 'apply', RESOLUTE_APPLY_DB_URL: url}), e => e.step === 'scope' && e.code === code);
  // A connection failure is retried a few times for network codes only, and reported as a code, never the URL.
  let made = 0;
  const failing = () => ({connect: async () => { made++; throw Object.assign(new Error('postgres://secret@x'), {code: 'ECONNREFUSED'}); }, end: async () => {}});
  await assert.rejects(apply.main({RESOLUTE_APPLY_OWNER_RIZEL_LINE: 'apply', RESOLUTE_APPLY_DB_URL: 'postgres://admin:pw@postgres.railway.internal/resolute'}, failing, async () => {}),
    e => e.step === 'connect' && e.code === 'ECONNREFUSED');
  assert.equal(made, 4);
  const line = JSON.stringify(apply.failureLine(new Error('postgres://admin:pw@host/resolute')));
  assert.equal(line, '{"event":"RESOLUTE_OWNER_RIZEL_LINE_APPLY_FAILED","step":"unknown","code":"UNKNOWN"}');
});

test('apply-owner-rizel-line: prechecks, applies 040 once, verifies the tables, the switch row and the writer grants; re-run harmless', async t => {
  const db = new PGlite(); t.after(() => db.close());
  const client = clientFor(db);
  await assert.rejects(apply.applyOwnerRizelLine(client), e => e.step === 'precheck' && e.code === 'SCHEMA_MISSING');
  await db.exec('CREATE SCHEMA resolute');
  await assert.rejects(apply.applyOwnerRizelLine(client), e => e.step === 'precheck' && e.code === 'WRITER_MISSING');
  await db.exec('CREATE ROLE resolute_risk_writer NOLOGIN; GRANT USAGE ON SCHEMA resolute TO resolute_risk_writer');
  // A failing migration leaves nothing behind.
  await assert.rejects(apply.applyOwnerRizelLine(client, 'BEGIN; CREATE TABLE resolute.shock_owner_line(day date); SELECT 1/0; COMMIT;'), e => e.step === 'migrate' && e.code === '22012');
  assert.equal((await db.query("SELECT to_regclass('resolute.shock_owner_line') IS NULL AS gone")).rows[0].gone, true);
  assert.deepEqual(await apply.applyOwnerRizelLine(client), OK);
  await db.exec("UPDATE resolute.shock_owner_switch SET story_lines = false; INSERT INTO resolute.shock_owner_line(day, ja) VALUES ('2026-12-11', 'テスト')");
  assert.deepEqual(await apply.applyOwnerRizelLine(client), OK, 're-running is harmless');
  assert.equal((await db.query('SELECT story_lines FROM resolute.shock_owner_switch')).rows[0].story_lines, false, 'existing rows untouched');
  assert.equal((await db.query('SELECT count(*)::int AS n FROM resolute.shock_owner_line')).rows[0].n, 1);
});

test('apply-owner-rizel-line: the DB setup image carries the script and 040; its default start stays the inert setup', () => {
  const docker = readFileSync(new URL('../services/resolute-live-db-setup/Dockerfile', import.meta.url), 'utf8');
  assert.match(docker, /scripts\/resolute\/apply-owner-rizel-line\.mjs/);
  assert.match(docker, /db\/resolute\/040_owner_rizel_line\.sql/);
  assert.match(docker, /CMD \["timeout", "--signal=TERM", "--kill-after=10s", "180s", "node", "scripts\/resolute\/live-db-setup\.mjs"\]/);
  const script = readFileSync(new URL('../scripts/resolute/apply-owner-rizel-line.mjs', import.meta.url), 'utf8');
  assert.doesNotMatch(script, /console\.(log|error)\((?!JSON\.stringify)/, 'output is JSON only');
});
