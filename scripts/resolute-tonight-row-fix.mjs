/** One-off operator job (owner approval, Dec 13): removes the owner's bogus 「これまでのあなた」 row — the 2026-11-25 ★5 night recorded
 * on the owner's own account while 今夜のひと息 was opened in the owner review workspace, whose sample Shock Gauge feed (★4〜5 scenario)
 * sent its stars (fixed in #1207 on Dec 7: the review workspace never records a night, and a previous edition's stars are not sent).
 * Never exposed through HTTP, API startup or any worker. Inert unless RESOLUTE_TONIGHT_ROW_FIX (or the first argument) is exactly
 * `dry-run` / `--dry-run` or `apply` / `--apply`.
 *
 * dry-run: read-only transaction (BEGIN READ ONLY, always rolled back). Counts only.
 * apply:   the same counts, then DELETE of resolute.tonight_nights rows WHERE clerk_user_id is one of the two owner accounts AND
 *          night_date = 2026-11-25 AND NOT alert (a night with a delivered alert is a real rough night and is kept). More than two
 *          matching rows stops the job before anything changes. Repeatable: a second run finds nothing and deletes nothing.
 * Nothing else is touched (not tonight_questions, not any other user's row, not any other night).
 *
 * The check for other members (count only): rows of anyone but the owners opened before the Dec 7 fix, and rows whose stars are
 * higher than any story in the Shock Gauge editions published from the night to four days after it (the window in which the page
 * can record that night). Such a row could only come from a sample or an outdated edition.
 *
 * The connection comes from RESOLUTE_TONIGHT_ROW_FIX_DB_URL: host postgres.railway.internal, database resolute, an admin login (the
 * scoped application logins cannot delete from this table). Output is one JSON line of counts and short codes: never a URL, a user
 * id, a date of anyone's row or any row data.
 */
import pg from 'pg';
import {pathToFileURL} from 'node:url';

// OWNER_ACCOUNT_ID and PRODUCTION_OWNER_ACCOUNT_ID in lib/membership/entitlements.ts (a test keeps them equal).
export const OWNER_IDS = ['user_3JulL4D07KtVl5Eg2zdY1iczKbC', 'user_3LHR1K8f8zwyDcVzMg7ud6KB9Wb'];
export const NIGHT = '2026-11-25';
// Merge of #1207 (2026-12-07 00:10 JST): rows opened before it may carry review-sample or previous-edition stars.
export const FIX_AT = '2026-12-06T15:10:06Z';

export class FixError extends Error {
  constructor(step, code) { super(step); this.step = step; this.code = typeof code === 'string' && /^([0-9A-Z]{5}|E[A-Z_]{2,30})$/.test(code) ? code : undefined; }
}
export function fixMode(env = process.env, argv = process.argv.slice(2)) {
  const raw = argv[0] ?? env.RESOLUTE_TONIGHT_ROW_FIX ?? '';
  return {'dry-run': 'dry-run', '--dry-run': 'dry-run', apply: 'apply', '--apply': 'apply'}[raw] ?? null;
}
export function fixUrl(env = process.env) {
  let url;
  try { url = new URL(env.RESOLUTE_TONIGHT_ROW_FIX_DB_URL ?? ''); } catch { throw new FixError('invalid-scope'); }
  const user = decodeURIComponent(url.username);
  if (!['postgres:', 'postgresql:'].includes(url.protocol) || url.hostname !== 'postgres.railway.internal' ||
      decodeURIComponent(url.pathname) !== '/resolute' || !user || !url.password || url.search || url.hash ||
      user.startsWith('resolute_')) throw new FixError('invalid-scope');
  return url.toString();
}

const OWNER_ROWS = `SELECT count(*)::int AS rows,
  count(*) FILTER (WHERE NOT alert)::int AS deletable,
  count(*) FILTER (WHERE NOT alert AND stars > COALESCE((SELECT max((a->>'stars')::int) FROM resolute.risk_days d, jsonb_array_elements(d.articles) a
    WHERE d.state='ready' AND d.day BETWEEN n.night_date AND n.night_date + 4 AND jsonb_typeof(a->'stars')='number'), 0))::int AS unsupported
  FROM resolute.tonight_nights n WHERE clerk_user_id = ANY($1::text[]) AND night_date = $2::date`;
const OTHERS = `SELECT count(*)::int AS rows,
  count(DISTINCT clerk_user_id)::int AS members,
  count(*) FILTER (WHERE opened_at < $2::timestamptz)::int AS before_fix,
  count(*) FILTER (WHERE night_date = $3::date)::int AS on_night,
  count(*) FILTER (WHERE NOT alert AND stars > COALESCE((SELECT max((a->>'stars')::int) FROM resolute.risk_days d, jsonb_array_elements(d.articles) a
    WHERE d.state='ready' AND d.day BETWEEN n.night_date AND n.night_date + 4 AND jsonb_typeof(a->'stars')='number'), 0))::int AS unsupported,
  count(DISTINCT clerk_user_id) FILTER (WHERE NOT alert AND stars > COALESCE((SELECT max((a->>'stars')::int) FROM resolute.risk_days d, jsonb_array_elements(d.articles) a
    WHERE d.state='ready' AND d.day BETWEEN n.night_date AND n.night_date + 4 AND jsonb_typeof(a->'stars')='number'), 0))::int AS unsupported_members
  FROM resolute.tonight_nights n WHERE clerk_user_id <> ALL($1::text[])`;
export const DELETE_SQL = `DELETE FROM resolute.tonight_nights WHERE clerk_user_id = ANY($1::text[]) AND night_date = $2::date AND NOT alert`;

export async function runFix(client, mode) {
  let step = 'begin';
  try {
    await client.query(mode === 'apply' ? 'BEGIN' : 'BEGIN READ ONLY');
    await client.query("SET LOCAL lock_timeout = '5s'"); await client.query("SET LOCAL statement_timeout = '30s'");
    step = 'database';
    if ((await client.query('SELECT current_database() AS name')).rows[0]?.name !== 'resolute') throw new FixError('wrong-database');
    if ((await client.query("SELECT to_regclass('resolute.tonight_nights') IS NOT NULL AS ok")).rows[0]?.ok !== true) throw new FixError('table-missing');
    step = 'count';
    const owner = (await client.query(OWNER_ROWS, [OWNER_IDS, NIGHT])).rows[0];
    const others = (await client.query(OTHERS, [OWNER_IDS, FIX_AT, NIGHT])).rows[0];
    if (owner.rows > OWNER_IDS.length) throw new FixError('too-many-rows');
    let deleted = 0;
    if (mode === 'apply' && owner.deletable > 0) {
      step = 'delete';
      deleted = (await client.query(DELETE_SQL, [OWNER_IDS, NIGHT])).rowCount ?? 0;
      if (deleted !== owner.deletable) throw new FixError('delete-mismatch');
    }
    step = 'finish';
    const after = mode === 'apply' ? (await client.query(OWNER_ROWS, [OWNER_IDS, NIGHT])).rows[0].deletable : owner.deletable;
    await client.query(mode === 'apply' ? 'COMMIT' : 'ROLLBACK');
    return {state: mode === 'apply' ? 'APPLIED' : 'DRY_RUN', night: NIGHT,
      owner: {rows: owner.rows, deletable: owner.deletable, unsupportedStars: owner.unsupported, deleted, remainingDeletable: after},
      others: {rows: others.rows, members: others.members, openedBeforeFix: others.before_fix, onNight: others.on_night,
        unsupportedStars: others.unsupported, unsupportedMembers: others.unsupported_members}};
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
  main().then(result => { console.log(JSON.stringify({job: 'resolute-tonight-row-fix', ...result})); },
    e => { console.log(JSON.stringify({job: 'resolute-tonight-row-fix', state: 'FAILED', step: e?.step ?? 'unknown', ...(e?.code ? {code: e.code} : {})})); process.exitCode = 1; });
}
