/** Explicit one-time operator job (needs the owner's approval for the live database; approved Dec 11). Never exposed through HTTP or any worker.
 * Applies db/resolute/040_owner_rizel_line.sql (the owner's per-edition RIZEL line and the global 「リゼルの一言 オン／オフ」 switch)
 * to the dedicated `resolute` database. Same shape as apply-bank-orders.mjs / apply-guest-card-buyers.mjs.
 * Inert unless RESOLUTE_APPLY_OWNER_RIZEL_LINE is exactly `apply`. The connection comes from RESOLUTE_APPLY_DB_URL and must point to
 * postgres.railway.internal and to the database named resolute, with an admin role (the migration creates tables and grants).
 * Existing rows are untouched. The migration is one transaction: a failure leaves the database as it was. Re-running it is harmless.
 * Output is one JSON line of names, booleans and short codes only (step + SQLSTATE / network code): never a URL, credential,
 * message text or row data.
 */
import pg from 'pg';
import {readFileSync} from 'node:fs';
import {pathToFileURL} from 'node:url';
const S = 'resolute';
const WRITER = 'resolute_risk_writer';

/** An error tagged with the step it happened in; the code is a fixed word, a 5-character SQLSTATE or a Node network code. */
export class ApplyError extends Error {
  constructor(step, code) { super(`${step}:${code}`); this.step = step; this.code = code; }
}
export function safeCode(error) {
  const code = error?.code;
  if (typeof code === 'string' && (/^[0-9A-Z]{5}$/.test(code) || /^E[A-Z_]{2,30}$/.test(code))) return code;
  return error instanceof ApplyError ? error.code : 'UNKNOWN';
}
const at = (step, work) => work().catch(error => { throw error instanceof ApplyError ? error : new ApplyError(step, safeCode(error)); });
const one = async (step, client, sql, params) => (await at(step, () => client.query(sql, params))).rows[0]?.ok === true;

export async function applyOwnerRizelLine(client, sql = readFileSync(new URL('../../db/resolute/040_owner_rizel_line.sql', import.meta.url), 'utf8')) {
  // Precheck: the schema (001) and the writer role (009) exist, and this role may create objects in the schema.
  const schema = await at('precheck', () => client.query(`SELECT has_schema_privilege(current_user, n.oid, 'CREATE') AS ok
    FROM pg_namespace n WHERE n.nspname = $1`, [S]));
  if (!schema.rows.length) throw new ApplyError('precheck', 'SCHEMA_MISSING');
  if (schema.rows[0].ok !== true) throw new ApplyError('precheck', 'NO_CREATE');
  if (!await one('precheck', client, 'SELECT EXISTS(SELECT 1 FROM pg_roles WHERE rolname = $1) AS ok', [WRITER])) throw new ApplyError('precheck', 'WRITER_MISSING');
  await at('settings', async () => { await client.query("SET lock_timeout = '5s'"); await client.query("SET statement_timeout = '20s'"); });
  await at('migrate', async () => {
    try { await client.query(sql); }
    catch (error) { try { await client.query('ROLLBACK'); } catch { /* connection already reset the transaction */ } throw error; }
  });
  const table = name => one('verify', client, 'SELECT to_regclass($1) IS NOT NULL AS ok', [`${S}.${name}`]);
  const grant = name => one('verify', client, `SELECT has_table_privilege($1, $2, 'SELECT') AND has_table_privilege($1, $2, 'INSERT')
    AND has_table_privilege($1, $2, 'UPDATE') AS ok`, [WRITER, `${S}.${name}`]);
  const checks = {ownerLine: await table('shock_owner_line'), ownerSwitch: await table('shock_owner_switch')};
  checks.switchRow = checks.ownerSwitch && await one('verify', client, `SELECT count(*) = 1 AS ok FROM ${S}.shock_owner_switch`);
  checks.writerGrant = checks.ownerLine && checks.ownerSwitch && await grant('shock_owner_line') && await grant('shock_owner_switch');
  if (!Object.values(checks).every(Boolean)) throw new ApplyError('verify', 'NOT_APPLIED');
  return checks;
}

const NETWORK = new Set(['ENOTFOUND', 'EAI_AGAIN', 'ECONNREFUSED', 'ECONNRESET', 'ETIMEDOUT', 'EHOSTUNREACH', 'ENETUNREACH']);
export async function main(env = process.env, makeClient = config => new pg.Client(config), wait = ms => new Promise(r => setTimeout(r, ms))) {
  if (env.RESOLUTE_APPLY_OWNER_RIZEL_LINE !== 'apply') return {event: 'RESOLUTE_OWNER_RIZEL_LINE_APPLY_DISABLED'};
  let url;
  try { url = new URL(env.RESOLUTE_APPLY_DB_URL ?? ''); } catch { throw new ApplyError('scope', 'URL_UNREADABLE'); }
  if (!['postgres:', 'postgresql:'].includes(url.protocol)) throw new ApplyError('scope', 'URL_PROTOCOL');
  if (url.hostname !== 'postgres.railway.internal') throw new ApplyError('scope', 'URL_HOST');
  if (decodeURIComponent(url.pathname) !== '/resolute') throw new ApplyError('scope', 'URL_DATABASE');
  if (decodeURIComponent(url.username).startsWith('resolute_')) throw new ApplyError('scope', 'SCOPED_ROLE');
  // Railway's private network can lag a moment behind a fresh container: retry the connection only, a few times.
  let client;
  for (let attempt = 1; ; attempt++) {
    client = makeClient({connectionString: url.toString(), ssl: false, connectionTimeoutMillis: 10000, statement_timeout: 30000, query_timeout: 40000});
    try { await client.connect(); break; }
    catch (error) {
      await client.end().catch(() => {});
      if (attempt >= 4 || !NETWORK.has(error?.code)) throw new ApplyError('connect', safeCode(error));
      await wait(2000 * attempt);
    }
  }
  try { return {event: 'RESOLUTE_OWNER_RIZEL_LINE_APPLY_OK', checks: await applyOwnerRizelLine(client)}; }
  finally { await client.end().catch(() => {}); }
}
/** The failure line: step and code only. */
export const failureLine = error => ({event: 'RESOLUTE_OWNER_RIZEL_LINE_APPLY_FAILED', step: error instanceof ApplyError ? error.step : 'unknown', code: safeCode(error)});
if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  main().then(r => console.log(JSON.stringify(r))).catch(error => { console.error(JSON.stringify(failureLine(error))); process.exitCode = 1; });
}
