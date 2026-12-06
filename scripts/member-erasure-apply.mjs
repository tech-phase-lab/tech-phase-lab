/** Explicit one-off operator job for member erasure (docs/DATA-RETENTION-2026-11-20.md §8.3). Never exposed through HTTP, API
 * startup or any worker. Inert unless MEMBER_ERASURE_APPLY is exactly `check`, `billing` or `resolute`.
 *
 * check:    read-only session (BEGIN READ ONLY, always rolled back). Reports, as booleans, whether the erasure migrations and the
 *           dedicated erasure login are in place on the database named by MEMBER_ERASURE_APPLY_DB_URL. Changes nothing.
 * billing:  database tech_phase_billing_live. Runs the check, then 009_member_erasure.sql → 013_member_erasure_protected.sql →
 *           017_member_erasure_unapproved_checkout.sql (each in
 *           its own transaction with short timeouts), then creates the login tech_phase_member_erasure (or sets its password when it
 *           already exists) with EXECUTE on erase_member/purge_expired only, then runs the check again.
 * resolute: database resolute. The same with 026_member_erasure.sql → 033_member_erasure_protected.sql and resolute_member_erasure.
 *
 * Every step can be repeated: the migrations are CREATE IF NOT EXISTS / CREATE OR REPLACE / GRANT, and the login is created once and
 * afterwards only has its password set to the same variable. Every input is validated before the first change.
 *
 * The connection comes from MEMBER_ERASURE_APPLY_DB_URL: host postgres.railway.internal, the database of the mode, an admin user that
 * is superuser or CREATEROLE and a member of the schema owner (never one of the scoped application logins). The password of the login
 * comes from MEMBER_ERASURE_BILLING_DB_PASSWORD / MEMBER_ERASURE_RESOLUTE_DB_PASSWORD and must be 64 lowercase hex characters (so an
 * unexpanded Railway template such as `${{secret(64, "abcdef0123456789")}}` stops the job before anything changes). It is never
 * generated, stored or printed here.
 * Output is one JSON line of names, booleans and short codes (step + SQLSTATE): never a URL, password, message text or row data.
 */
import pg from 'pg';
import {readFileSync} from 'node:fs';
import {pathToFileURL} from 'node:url';

const HEX64 = /^[a-f0-9]{64}$/;
// HQ_AUDIT_ACCOUNT_ID in lib/membership/entitlements.ts (a test keeps them equal).
export const HQ_AUDIT_ACCOUNT_ID = 'user_3Ml5gAiMzyr1GsYSq7BMzSqErb3';
export const TARGETS = {
  billing: {
    database: 'tech_phase_billing_live', schema: 'tech_phase_billing_live', role: 'tech_phase_member_erasure',
    passwordVar: 'MEMBER_ERASURE_BILLING_DB_PASSWORD', files: [['009', 'tech-phase/009_member_erasure.sql'], ['013', 'tech-phase/013_member_erasure_protected.sql'],
      ['017', 'tech-phase/017_member_erasure_unapproved_checkout.sql', 'unapproved-checkout-closed']],
    functions: ['erase_member(text)', 'purge_expired(timestamptz)'], backupReader: 'tech_phase_billing_live_backup', dataSchemas: ['tech_phase_billing_live'],
  },
  resolute: {
    database: 'resolute', schema: 'resolute', role: 'resolute_member_erasure',
    passwordVar: 'MEMBER_ERASURE_RESOLUTE_DB_PASSWORD', files: [['026', 'resolute/026_member_erasure.sql'], ['033', 'resolute/033_member_erasure_protected.sql']],
    functions: ['erase_member(text)', 'purge_expired(timestamptz)'], backupReader: null, dataSchemas: ['resolute', 'resolute_payments_live', 'resolute_payments_sandbox'],
  },
};
const MODES = ['check', 'billing', 'resolute'];

export class ApplyError extends Error {
  constructor(step, code) { super(step); this.step = step; this.code = typeof code === 'string' && /^([0-9A-Z]{5}|E[A-Z_]{2,30})$/.test(code) ? code : undefined; }
}

/** Each file wraps itself in exactly one BEGIN;/COMMIT;. The job owns the transaction instead, to set its timeouts first. */
export function loadMigrations(target, read = file => readFileSync(new URL(`../db/${file}`, import.meta.url), 'utf8')) {
  return target.files.map(([id, file]) => {
    const sql = read(file);
    if (sql.match(/^BEGIN;$/gm)?.length !== 1 || sql.match(/^COMMIT;$/gm)?.length !== 1) throw new ApplyError(`migration-${id}-shape`);
    return {id, body: sql.replace(/^BEGIN;$/m, '').replace(/^COMMIT;$/m, '')};
  });
}

/** A quoted SQL literal for CREATE/ALTER ROLE … PASSWORD, which cannot take bind parameters. Only 64 lowercase hex characters are
 * accepted, so the literal can never contain a quote or a backslash. */
export function passwordLiteral(password) {
  if (typeof password !== 'string' || !HEX64.test(password)) throw new ApplyError('password-format');
  return `'${password}'`;
}

/** The admin connection for the mode's database. Everything else is refused before connecting. */
export function applyUrl(env, target) {
  let url;
  try { url = new URL(env.MEMBER_ERASURE_APPLY_DB_URL ?? ''); } catch { throw new ApplyError('invalid-scope'); }
  const user = decodeURIComponent(url.username);
  if (!['postgres:', 'postgresql:'].includes(url.protocol) || url.hostname !== 'postgres.railway.internal' ||
      decodeURIComponent(url.pathname) !== `/${target.database}` || !user || !url.password || url.search || url.hash ||
      user === target.role || /^(resolute_|tech_phase_)/.test(user)) throw new ApplyError('invalid-scope');
  return url.toString();
}

const one = async (client, sql, params = []) => (await client.query(sql, params)).rows[0] ?? {};

/** Catalog check. Booleans only; reads nothing from the tables. */
export async function checkTarget(client, target) {
  const s = target.schema;
  const db = await one(client, 'SELECT current_database() AS name');
  const admin = await one(client, `SELECT (r.rolsuper OR r.rolcreaterole) AND COALESCE(pg_has_role(current_user, n.nspowner, 'USAGE'), false) AS ok
    FROM pg_roles r LEFT JOIN pg_namespace n ON n.nspname = $1 WHERE r.rolname = current_user`, [s]);
  const table = await one(client, 'SELECT to_regclass($1) IS NOT NULL AS ok', [`${s}.member_erasures`]);
  const fns = {};
  for (const fn of target.functions) fns[fn] = (await one(client, 'SELECT to_regprocedure($1) IS NOT NULL AS ok', [`${s}.${fn}`])).ok === true;
  // 013 / 033: erase_member also refuses the HQ audit account.
  const protectedHq = fns['erase_member(text)'] ? (await one(client, 'SELECT position($1 in pg_get_functiondef(to_regprocedure($2))) > 0 AS ok',
    [HQ_AUDIT_ACCOUNT_ID, `${s}.erase_member(text)`])).ok === true : false;
  // Later files (017): erase_member carries the file's marker text.
  const later = {};
  for (const [id, , marker] of target.files.slice(2)) later[id] = fns['erase_member(text)'] ? (await one(client, 'SELECT position($1 in pg_get_functiondef(to_regprocedure($2))) > 0 AS ok',
    [marker, `${s}.erase_member(text)`])).ok === true : false;
  const role = await one(client, 'SELECT rolcanlogin, rolsuper, rolcreaterole, rolcreatedb, rolbypassrls FROM pg_roles WHERE rolname = $1', [target.role]);
  const exists = role.rolcanlogin !== undefined;
  let execute = false, connect = false, noTables = false;
  if (exists) {
    connect = (await one(client, "SELECT has_database_privilege($1, current_database(), 'CONNECT') AS ok", [target.role])).ok === true;
    execute = fns['erase_member(text)'] && fns['purge_expired(timestamptz)'] &&
      (await one(client, `SELECT has_function_privilege($1, to_regprocedure($2), 'EXECUTE') AND has_function_privilege($1, to_regprocedure($3), 'EXECUTE') AS ok`,
        [target.role, `${s}.erase_member(text)`, `${s}.purge_expired(timestamptz)`])).ok === true;
    noTables = (await one(client, `SELECT NOT EXISTS (SELECT 1 FROM pg_class c JOIN pg_namespace n ON n.oid = c.relnamespace
      WHERE c.relkind IN ('r','p','v','m') AND n.nspname = ANY($2::text[])
      AND (has_table_privilege($1, c.oid, 'SELECT') OR has_table_privilege($1, c.oid, 'INSERT') OR has_table_privilege($1, c.oid, 'UPDATE')
        OR has_table_privilege($1, c.oid, 'DELETE'))) AS ok`, [target.role, target.dataSchemas])).ok === true;
  }
  const result = {
    database: db.name === target.database,
    adminConnection: admin.ok === true,
    migrations: {[target.files[0][0]]: table.ok === true && Object.values(fns).every(Boolean), [target.files[1][0]]: protectedHq, ...later},
    login: {exists, canLogin: role.rolcanlogin === true, limited: exists && !role.rolsuper && !role.rolcreaterole && !role.rolcreatedb && !role.rolbypassrls,
      connect, execute, noTableAccess: noTables},
  };
  if (target.backupReader) {
    const reader = await one(client, 'SELECT 1 AS ok FROM pg_roles WHERE rolname = $1', [target.backupReader]);
    result.backupReaderCanRead = reader.ok === 1 && table.ok === true
      ? (await one(client, "SELECT has_table_privilege($1, $2, 'SELECT') AS ok", [target.backupReader, `${s}.member_erasures`])).ok === true : null;
  }
  if (target.database === 'resolute') {
    // 033 also deletes the member's daily plans (027) and evening check-ins (028) when those tables exist.
    result.todayPlans = (await one(client, 'SELECT to_regclass($1) IS NOT NULL AS ok', ['resolute.today_plans'])).ok === true;
    result.tonight = (await one(client, 'SELECT to_regclass($1) IS NOT NULL AS ok', ['resolute.tonight_nights'])).ok === true;
  }
  return result;
}

export const ready = check => check.database && check.migrations && Object.values(check.migrations).every(Boolean) &&
  check.login.exists && check.login.canLogin && check.login.limited && check.login.connect && check.login.execute && check.login.noTableAccess &&
  check.backupReaderCanRead !== false;

/** The read-only check, in a transaction that is always rolled back. */
export async function readOnlyCheck(client, target) {
  await client.query('BEGIN READ ONLY');
  try { return await checkTarget(client, target); }
  finally { await client.query('ROLLBACK').catch(() => {}); }
}

async function inTransaction(client, step, work) {
  try {
    await client.query('BEGIN');
    await client.query("SET LOCAL lock_timeout = '5s'");
    await client.query("SET LOCAL statement_timeout = '30s'");
    await client.query('SELECT pg_advisory_xact_lock(7180520)');
    await work();
    await client.query('COMMIT');
  } catch (error) {
    try { await client.query('ROLLBACK'); } catch { /* the connection already ended the transaction */ }
    throw error instanceof ApplyError ? error : new ApplyError(step, error?.code);
  }
}

/** Applies the two migrations, creates or updates the login, and returns the before/after check. */
export async function applyTarget(client, target, env, migrations = loadMigrations(target)) {
  // Every input is checked before the first change.
  const password = passwordLiteral(env[target.passwordVar]);
  const other = Object.values(TARGETS).find(t => t !== target);
  if (env[other.passwordVar] && env[other.passwordVar] === env[target.passwordVar]) throw new ApplyError('password-reuse');
  const before = await readOnlyCheck(client, target);
  if (!before.database) throw new ApplyError('wrong-database');
  if (!before.adminConnection) throw new ApplyError('admin-required');
  for (const {id, body} of migrations) await inTransaction(client, `migration-${id}`, () => client.query(body));
  const r = target.role, s = target.schema;
  await inTransaction(client, 'login', async () => {
    const existing = (await client.query('SELECT 1 FROM pg_roles WHERE rolname = $1', [r])).rows.length > 0;
    await client.query(existing
      ? `ALTER ROLE ${r} LOGIN PASSWORD ${password} NOSUPERUSER NOCREATEDB NOCREATEROLE NOREPLICATION NOBYPASSRLS NOINHERIT`
      : `CREATE ROLE ${r} LOGIN PASSWORD ${password} NOSUPERUSER NOCREATEDB NOCREATEROLE NOREPLICATION NOBYPASSRLS NOINHERIT`);
    await client.query(`ALTER ROLE ${r} SET search_path = pg_catalog`);
    await client.query(`GRANT CONNECT ON DATABASE ${target.database} TO ${r}`);
    await client.query(`GRANT USAGE ON SCHEMA ${s} TO ${r}`);
    for (const fn of target.functions) await client.query(`GRANT EXECUTE ON FUNCTION ${s}.${fn} TO ${r}`);
  });
  const after = await readOnlyCheck(client, target);
  if (!ready(after)) throw new ApplyError('verify');
  return {before, applied: migrations.map(m => m.id), loginPasswordSet: true, after};
}

const NETWORK = new Set(['ENOTFOUND', 'EAI_AGAIN', 'ECONNREFUSED', 'ECONNRESET', 'ETIMEDOUT', 'EHOSTUNREACH', 'ENETUNREACH']);
export async function main(env = process.env, makeClient = config => new pg.Client(config), wait = ms => new Promise(r => setTimeout(r, ms))) {
  const mode = env.MEMBER_ERASURE_APPLY;
  if (!MODES.includes(mode)) return {event: 'MEMBER_ERASURE_APPLY_DISABLED'};
  // check: the database in the URL picks the target.
  let target = TARGETS[mode];
  if (mode === 'check') {
    let name = '';
    try { name = decodeURIComponent(new URL(env.MEMBER_ERASURE_APPLY_DB_URL ?? '').pathname); } catch { /* refused below */ }
    target = Object.values(TARGETS).find(t => `/${t.database}` === name);
    if (!target) throw new ApplyError('invalid-scope');
  }
  const connectionString = applyUrl(env, target);
  if (mode !== 'check') { passwordLiteral(env[target.passwordVar]); loadMigrations(target); }
  let client;
  for (let attempt = 1; ; attempt++) {
    client = makeClient({connectionString, ssl: false, connectionTimeoutMillis: 10000, statement_timeout: 30000, query_timeout: 40000});
    try { await client.connect(); break; }
    catch (error) {
      await client.end().catch(() => {});
      if (attempt >= 4 || !NETWORK.has(error?.code)) throw new ApplyError('connect', error?.code);
      await wait(2000 * attempt);
    }
  }
  try {
    if (mode === 'check') {
      const check = await readOnlyCheck(client, target);
      return {event: 'MEMBER_ERASURE_APPLY_CHECK', database: target.database, ready: ready(check), ...check};
    }
    return {event: 'MEMBER_ERASURE_APPLY_OK', mode, database: target.database, ...(await applyTarget(client, target, env))};
  } finally { await client.end().catch(() => {}); }
}

export const failureLine = error => ({event: 'MEMBER_ERASURE_APPLY_FAILED', step: error instanceof ApplyError ? error.step : 'unexpected',
  ...(error instanceof ApplyError && error.code ? {code: error.code} : {})});
if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  main().then(r => console.log(JSON.stringify(r))).catch(error => { console.error(JSON.stringify(failureLine(error))); process.exitCode = 1; });
}
