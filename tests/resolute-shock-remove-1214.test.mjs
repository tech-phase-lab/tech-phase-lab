// One-off removal of the week-ahead piece from the 2026-12-14 Shock Gauge edition (owner approval, Dec 14): inert by default, read-only
// dry run, removes only that story of that day (the other two unchanged, in order), marks it ownerRemoved, counts only in the output.
import test from 'node:test';
import assert from 'node:assert/strict';
import {PGlite} from '@electric-sql/pglite';
import {DAY, STORY_ID, fixMode, fixUrl, main, REMOVE_SQL, MARK_SQL} from '../scripts/resolute-shock-remove-1214.mjs';

const URL_OK = 'postgresql://postgres:adminsecret@postgres.railway.internal:5432/resolute';
const A = {id: 'a'.repeat(64), stars: 3, ja: {title: '一本目の見出し', content: '一本目の内容です。'}, rizel: {ja: '一本目の一言', en: 'x', by: 'ai'}};
const B = {id: 'b'.repeat(64), stars: 3, ja: {title: '二本目の見出し', content: '二本目の内容です。'}, rizel: {ja: '二本目の一言', en: 'x', by: 'ai'}};
const W = {id: STORY_ID, stars: 3, ja: {title: 'インフレ、住宅販売、オラクル、マイクロン、ナイキなど', content: '「…」と報じられています。'}};

async function database(articles = [A, W, B]) {
  const db = new PGlite();
  await db.exec(`CREATE SCHEMA resolute;
   CREATE TABLE resolute.risk_days (day date PRIMARY KEY, state text NOT NULL, articles jsonb NOT NULL DEFAULT '[]', updated_at timestamptz);
   CREATE TABLE resolute.shock_candidates (day date PRIMARY KEY, candidates jsonb NOT NULL DEFAULT '[]');`);
  await db.query(`INSERT INTO resolute.risk_days(day,state,articles) VALUES ($1,'ready',$2), ('2026-12-13','ready',$3)`, [DAY, JSON.stringify(articles), JSON.stringify([W])]);
  await db.query(`INSERT INTO resolute.shock_candidates VALUES ($1,$2), ('2026-12-13',$3)`, [DAY, JSON.stringify([{id: A.id}, {id: W.id, rank: 3}, {id: B.id}]), JSON.stringify([{id: W.id}])]);
  return db;
}
const client = db => ({async connect() {}, async end() {}, async query(sql, params) {
  if (/^SELECT current_database\(\)/.test(sql)) return {rows: [{name: 'resolute'}]};
  const r = await db.query(sql, params); return {rows: r.rows, rowCount: r.affectedRows ?? r.rows.length};
}});
const articlesOf = async (db, day = DAY) => (await db.query('SELECT articles FROM resolute.risk_days WHERE day=$1', [day])).rows[0].articles;

test('inert without the switch; only the admin URL of database resolute on the private host', async () => {
  assert.deepEqual(await main({}, []), {state: 'DISABLED'});
  assert.equal(fixMode({RESOLUTE_SHOCK_REMOVE_1214: 'yes'}, []), null);
  assert.equal(fixMode({}, ['--apply']), 'apply');
  assert.equal(fixMode({RESOLUTE_SHOCK_REMOVE_1214: 'dry-run'}, []), 'dry-run');
  assert.equal(fixMode({RESOLUTE_SHOCK_REMOVE_1214: 'apply'}, []), 'apply');
  assert.equal(fixUrl({RESOLUTE_SHOCK_REMOVE_1214_DB_URL: URL_OK}), URL_OK);
  for (const bad of ['', 'postgresql://postgres:x@db.example.com/resolute', 'postgresql://postgres:x@postgres.railway.internal/tech_phase_billing_live',
    'postgresql://resolute_notification_writer:x@postgres.railway.internal/resolute', 'postgresql://postgres@postgres.railway.internal/resolute'])
    assert.throws(() => fixUrl({RESOLUTE_SHOCK_REMOVE_1214_DB_URL: bad}), /invalid-scope/);
});

test('the SQL is bound to the story id and the day', () => {
  for (const sql of [REMOVE_SQL, MARK_SQL]) { assert.match(sql, /WHERE day = \$1::date/); assert.match(sql, /->>'id' (?:<>|=) \$2/); }
  assert.match(REMOVE_SQL, /jsonb_array_length\(articles\) = 3/);assert.match(REMOVE_SQL, /LIKE '%など%'/);assert.match(REMOVE_SQL, /ORDER BY i/);
  assert.equal(DAY, '2026-12-14');assert.match(STORY_ID, /^[a-f0-9]{64}$/);
});

test('dry run changes nothing and reports counts only', async () => {
  const db = await database();
  const r = await main({RESOLUTE_SHOCK_REMOVE_1214: 'dry-run', RESOLUTE_SHOCK_REMOVE_1214_DB_URL: URL_OK}, [], () => client(db));
  assert.deepEqual(r, {state: 'DRY_RUN', day: DAY, before: {days: 1, stories: 3, target: 1, targetNado: 1, candidate: 1, marked: 0}});
  assert.equal((await articlesOf(db)).length, 3);
  assert.doesNotMatch(JSON.stringify(r), /など|見出し|adminsecret/);
});

test('apply removes only that story; the other two stay exactly as published, in order; marked; repeatable', async () => {
  const db = await database();
  const env = {RESOLUTE_SHOCK_REMOVE_1214: 'apply', RESOLUTE_SHOCK_REMOVE_1214_DB_URL: URL_OK};
  const r = await main(env, [], () => client(db));
  assert.equal(r.state, 'APPLIED');assert.equal(r.removed, 1);assert.equal(r.marked, 1);
  assert.deepEqual(r.after, {days: 1, stories: 2, target: 0, targetNado: 0, candidate: 1, marked: 1});
  assert.deepEqual(await articlesOf(db), [A, B]);
  assert.deepEqual(await articlesOf(db, '2026-12-13'), [W], 'another day untouched');
  const cands = (await db.query('SELECT candidates FROM resolute.shock_candidates WHERE day=$1', [DAY])).rows[0].candidates;
  assert.deepEqual(cands, [{id: A.id}, {id: W.id, rank: 3, ownerRemoved: true}, {id: B.id}]);
  const other = (await db.query("SELECT candidates FROM resolute.shock_candidates WHERE day='2026-12-13'")).rows[0].candidates;
  assert.deepEqual(other, [{id: W.id}]);
  const again = await main(env, [], () => client(db));
  assert.equal(again.state, 'NOTHING_TO_DO');assert.deepEqual(await articlesOf(db), [A, B]);
});

test('apply rolls back when the edition is not the expected one (not 3 stories, or the headline has no 「など」)', async () => {
  for (const articles of [[A, W], [A, {...W, ja: {...W.ja, title: '別の見出し'}}, B]]) {
    const db = await database(articles);
    await assert.rejects(main({RESOLUTE_SHOCK_REMOVE_1214: 'apply', RESOLUTE_SHOCK_REMOVE_1214_DB_URL: URL_OK}, [], () => client(db)), /remove/);
    assert.deepEqual(await articlesOf(db), articles);
    const cands = (await db.query('SELECT candidates FROM resolute.shock_candidates WHERE day=$1', [DAY])).rows[0].candidates;
    assert.ok(!cands.some(c => c.ownerRemoved));
  }
});
