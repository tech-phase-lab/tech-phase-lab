/** One-off operator job (owner approval, Dec 14: 「確実に直して」): takes IBD's week-ahead piece (「インフレ、住宅販売、オラクル、マイクロン、
 * ナイキなど」, a headline-only summary, ★3 from the 06:00 rescue) out of the 2026-12-14 Shock Gauge edition. The other two stories stay
 * exactly as published (the same jsonb elements, in the same order: title, summary, ★ and RIZEL line untouched), and the story is marked
 * ownerRemoved in the day's candidates, as the owner's own removal is, so no later run of the day brings it back.
 * Never exposed through HTTP, API startup or any worker. Inert unless RESOLUTE_SHOCK_REMOVE_1214 (or the first argument) is exactly
 * `dry-run` / `--dry-run` or `apply` / `--apply`.
 *
 * dry-run: read-only transaction (BEGIN READ ONLY, always rolled back). Counts only.
 * apply:   one transaction: the edition without the story (only when it has exactly 3 stories and the story's Japanese headline contains
 *          「など」), then the mark in the candidates. Anything but exactly one updated edition row rolls everything back. Repeatable: a
 *          second run finds no story and changes nothing.
 *
 * The connection comes from RESOLUTE_SHOCK_REMOVE_1214_DB_URL: host postgres.railway.internal, database resolute, an admin login (not a
 * resolute_ application login). Output is one JSON line of counts and short codes: never a URL, a headline or any row data.
 */
import pg from 'pg';
import {pathToFileURL} from 'node:url';

export const DAY = '2026-12-14';
export const STORY_ID = '31db2fe833d69c4fce6f4404487def3ea8396263711b5cecc6907ee67d290824';

export class FixError extends Error {
  constructor(step, code) { super(step); this.step = step; this.code = typeof code === 'string' && /^([0-9A-Z]{5}|E[A-Z_]{2,30})$/.test(code) ? code : undefined; }
}
export function fixMode(env = process.env, argv = process.argv.slice(2)) {
  const raw = argv[0] ?? env.RESOLUTE_SHOCK_REMOVE_1214 ?? '';
  return {'dry-run': 'dry-run', '--dry-run': 'dry-run', apply: 'apply', '--apply': 'apply'}[raw] ?? null;
}
export function fixUrl(env = process.env) {
  let url;
  try { url = new URL(env.RESOLUTE_SHOCK_REMOVE_1214_DB_URL ?? ''); } catch { throw new FixError('invalid-scope'); }
  const user = decodeURIComponent(url.username);
  if (!['postgres:', 'postgresql:'].includes(url.protocol) || url.hostname !== 'postgres.railway.internal' ||
      decodeURIComponent(url.pathname) !== '/resolute' || !user || !url.password || url.search || url.hash ||
      user.startsWith('resolute_')) throw new FixError('invalid-scope');
  return url.toString();
}

export const COUNT_SQL = `SELECT count(*)::int AS days,
  COALESCE(max(jsonb_array_length(d.articles)),0)::int AS stories,
  (SELECT count(*)::int FROM resolute.risk_days x, jsonb_array_elements(x.articles) a WHERE x.day = $1::date AND a->>'id' = $2) AS target,
  (SELECT count(*)::int FROM resolute.risk_days x, jsonb_array_elements(x.articles) a WHERE x.day = $1::date AND a->>'id' = $2 AND a->'ja'->>'title' LIKE '%など%') AS target_nado,
  (SELECT count(*)::int FROM resolute.shock_candidates s, jsonb_array_elements(s.candidates) c WHERE s.day = $1::date AND c->>'id' = $2) AS candidate,
  (SELECT count(*)::int FROM resolute.shock_candidates s, jsonb_array_elements(s.candidates) c WHERE s.day = $1::date AND c->>'id' = $2 AND c->>'ownerRemoved' = 'true') AS marked
  FROM resolute.risk_days d WHERE d.day = $1::date`;
export const REMOVE_SQL = `UPDATE resolute.risk_days
  SET articles = (SELECT COALESCE(jsonb_agg(a ORDER BY i), '[]'::jsonb) FROM jsonb_array_elements(articles) WITH ORDINALITY t(a, i) WHERE a->>'id' <> $2),
      updated_at = now()
  WHERE day = $1::date AND jsonb_array_length(articles) = 3
    AND EXISTS (SELECT 1 FROM jsonb_array_elements(articles) a WHERE a->>'id' = $2 AND a->'ja'->>'title' LIKE '%など%')`;
export const MARK_SQL = `UPDATE resolute.shock_candidates
  SET candidates = (SELECT jsonb_agg(CASE WHEN c->>'id' = $2 THEN c || '{"ownerRemoved":true}'::jsonb ELSE c END ORDER BY i)
                    FROM jsonb_array_elements(candidates) WITH ORDINALITY t(c, i))
  WHERE day = $1::date AND EXISTS (SELECT 1 FROM jsonb_array_elements(candidates) c WHERE c->>'id' = $2)`;

const counts = r => ({days: r.days, stories: r.stories, target: r.target, targetNado: r.target_nado, candidate: r.candidate, marked: r.marked});
export async function runFix(client, mode) {
  let step = 'begin';
  try {
    await client.query(mode === 'apply' ? 'BEGIN' : 'BEGIN READ ONLY');
    await client.query("SET LOCAL lock_timeout = '5s'"); await client.query("SET LOCAL statement_timeout = '30s'");
    step = 'database';
    if ((await client.query('SELECT current_database() AS name')).rows[0]?.name !== 'resolute') throw new FixError('wrong-database');
    step = 'count';
    const before = counts((await client.query(COUNT_SQL, [DAY, STORY_ID])).rows[0]);
    if (mode !== 'apply') { await client.query('ROLLBACK'); return {state: 'DRY_RUN', day: DAY, before}; }
    if (!before.target) { await client.query('ROLLBACK'); return {state: 'NOTHING_TO_DO', day: DAY, before}; }
    step = 'remove';
    const removed = (await client.query(REMOVE_SQL, [DAY, STORY_ID])).rowCount ?? 0;
    if (removed !== 1) throw new FixError('remove-mismatch');
    step = 'mark';
    const marked = (await client.query(MARK_SQL, [DAY, STORY_ID])).rowCount ?? 0;
    step = 'finish';
    const after = counts((await client.query(COUNT_SQL, [DAY, STORY_ID])).rows[0]);
    if (after.stories !== 2 || after.target !== 0) throw new FixError('after-mismatch');
    await client.query('COMMIT');
    return {state: 'APPLIED', day: DAY, before, removed, marked, after};
  } catch (e) {
    try { await client.query('ROLLBACK'); } catch { /* connection gone */ }
    throw e instanceof FixError ? e : new FixError(step, e?.code);
  }
}

export async function main(env = process.env, argv = process.argv.slice(2), makeClient = url => new pg.Client({connectionString: url})) {
  const mode = fixMode(env, argv);
  if (!mode) return {state: 'DISABLED'};
  const client = makeClient(fixUrl(env));
  await client.connect();
  try { return await runFix(client, mode); } finally { await client.end().catch(() => {}); }
}

if (import.meta.url === pathToFileURL(process.argv[1] ?? '').href) {
  main().then(result => { console.log(JSON.stringify({job: 'resolute-shock-remove-1214', ...result})); },
    e => { console.log(JSON.stringify({job: 'resolute-shock-remove-1214', state: 'FAILED', step: e?.step ?? 'unknown', ...(e?.code ? {code: e.code} : {})})); process.exitCode = 1; });
}
