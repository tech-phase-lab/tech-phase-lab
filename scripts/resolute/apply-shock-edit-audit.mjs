/** Explicit one-time operator job (owner approved, Dec 10 go-live). Never exposed through HTTP or any worker.
 * Applies db/resolute/038_shock_edit_audit.sql (the Shock Gauge edit audit: who edited a day's edition, when, which fields of which
 * story; never the text) to the dedicated `resolute` database. Same shape as apply-guest-card-buyers.mjs.
 * Inert unless RESOLUTE_APPLY_SHOCK_EDIT_AUDIT is exactly `apply`. The connection comes from RESOLUTE_APPLY_DB_URL and must point to
 * postgres.railway.internal and to the database named resolute, with an admin role (the migration creates a table and grants).
 * The migration is one transaction: a failure leaves the database as it was. Re-running it is harmless (IF NOT EXISTS).
 * Output is one JSON line of names, booleans and short codes only: never a URL, credential, message text or row data.
 */
import pg from 'pg';
import {readFileSync} from 'node:fs';
import {pathToFileURL} from 'node:url';

export class ApplyError extends Error {
  constructor(step, code) { super(`${step}:${code}`); this.step = step; this.code = code; }
}
export function safeCode(error) {
  const code = error?.code;
  if (typeof code === 'string' && (/^[0-9A-Z]{5}$/.test(code) || /^E[A-Z_]{2,30}$/.test(code))) return code;
  return error instanceof ApplyError ? error.code : 'UNKNOWN';
}
const at = (step, work) => work().catch(error => { throw error instanceof ApplyError ? error : new ApplyError(step, safeCode(error)); });

export async function applyShockEditAudit(client, sql = readFileSync(new URL('../../db/resolute/038_shock_edit_audit.sql', import.meta.url), 'utf8')) {
  // Precheck: the resolute schema exists (the Shock Gauge's tables live there).
  const schema = await at('precheck', () => client.query("SELECT to_regnamespace('resolute') IS NOT NULL AS ok"));
  if (schema.rows[0]?.ok !== true) throw new ApplyError('precheck', 'SCHEMA_MISSING');
  await at('settings', async () => { await client.query("SET lock_timeout = '5s'"); await client.query("SET statement_timeout = '20s'"); });
  await at('migrate', async () => {
    try { await client.query(sql); }
    catch (error) { try { await client.query('ROLLBACK'); } catch { /* connection already reset the transaction */ } throw error; }
  });
  const table = await at('verify', () => client.query("SELECT to_regclass('resolute.shock_edit_audit') IS NOT NULL AS ok"));
  const grant = role => at('verify', () => client.query("SELECT has_table_privilege($1, 'resolute.shock_edit_audit', 'INSERT') AS ok", [role]));
  const risk = await grant('resolute_risk_writer'), rizel = await grant('resolute_rizel_writer');
  const checks = {shockEditAudit: table.rows[0]?.ok === true, riskWriterGrant: risk.rows[0]?.ok === true, rizelWriterGrant: rizel.rows[0]?.ok === true};
  if (!checks.shockEditAudit || !checks.riskWriterGrant || !checks.rizelWriterGrant) throw new ApplyError('verify', 'NOT_APPLIED');
  return checks;
}

const NETWORK = new Set(['ENOTFOUND', 'EAI_AGAIN', 'ECONNREFUSED', 'ECONNRESET', 'ETIMEDOUT', 'EHOSTUNREACH', 'ENETUNREACH']);
export async function main(env = process.env, makeClient = config => new pg.Client(config), wait = ms => new Promise(r => setTimeout(r, ms))) {
  if (env.RESOLUTE_APPLY_SHOCK_EDIT_AUDIT !== 'apply') return {event: 'RESOLUTE_SHOCK_EDIT_AUDIT_APPLY_DISABLED'};
  let url;
  try { url = new URL(env.RESOLUTE_APPLY_DB_URL ?? ''); } catch { throw new ApplyError('scope', 'URL_UNREADABLE'); }
  if (!['postgres:', 'postgresql:'].includes(url.protocol)) throw new ApplyError('scope', 'URL_PROTOCOL');
  if (url.hostname !== 'postgres.railway.internal') throw new ApplyError('scope', 'URL_HOST');
  if (decodeURIComponent(url.pathname) !== '/resolute') throw new ApplyError('scope', 'URL_DATABASE');
  if (decodeURIComponent(url.username).startsWith('resolute_')) throw new ApplyError('scope', 'SCOPED_ROLE');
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
  try { return {event: 'RESOLUTE_SHOCK_EDIT_AUDIT_APPLY_OK', checks: await applyShockEditAudit(client)}; }
  finally { await client.end().catch(() => {}); }
}
export const failureLine = error => ({event: 'RESOLUTE_SHOCK_EDIT_AUDIT_APPLY_FAILED', step: error instanceof ApplyError ? error.step : 'unknown', code: safeCode(error)});
if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  main().then(r => console.log(JSON.stringify(r))).catch(error => { console.error(JSON.stringify(failureLine(error))); process.exitCode = 1; });
}
