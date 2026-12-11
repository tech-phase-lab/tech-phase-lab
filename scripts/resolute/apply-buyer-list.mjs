/** Explicit one-time operator job (needs the owner's approval for the live database; approved Dec 11). Never exposed through HTTP or any worker.
 * Applies db/resolute/039_buyer_list_reader.sql (the RESOLUTE buyer list view for the owner's private spreadsheet, read by
 * resolute_api_reader through resolute-api) to the dedicated `resolute` database. Same shape as apply-guest-card-buyers.mjs.
 * Inert unless RESOLUTE_APPLY_BUYER_LIST is exactly `apply`. The connection comes from RESOLUTE_APPLY_DB_URL and must point to
 * postgres.railway.internal and to the database named resolute, with an admin role (the migration creates a view and a grant).
 * No row is written. The migration is one transaction: a failure leaves the database as it was. Re-running it is harmless.
 * Output is one JSON line of names, booleans and short codes only (step + SQLSTATE / network code): never a URL, credential,
 * message text or row data.
 */
import pg from 'pg';
import {readFileSync} from 'node:fs';
import {pathToFileURL} from 'node:url';
const S = 'resolute_payments_live';
const READER = 'resolute_api_reader';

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

export async function applyBuyerList(client, sql = readFileSync(new URL('../../db/resolute/039_buyer_list_reader.sql', import.meta.url), 'utf8')) {
  // Precheck: the ledger exists (014), this role may create objects in its schema, and the API reader role exists (016).
  const owner = await at('precheck', () => client.query(`SELECT pg_has_role(current_user, c.relowner, 'USAGE') AS owner
    FROM pg_class c WHERE c.oid = to_regclass($1)`, [`${S}.orders`]));
  if (!owner.rows.length) throw new ApplyError('precheck', 'TABLE_MISSING');
  if (owner.rows[0].owner !== true) throw new ApplyError('precheck', 'NOT_TABLE_OWNER');
  const reader = await at('precheck', () => client.query('SELECT EXISTS(SELECT 1 FROM pg_roles WHERE rolname = $1) AS ok', [READER]));
  if (reader.rows[0]?.ok !== true) throw new ApplyError('precheck', 'READER_MISSING');
  await at('settings', async () => { await client.query("SET lock_timeout = '5s'"); await client.query("SET statement_timeout = '20s'"); });
  await at('migrate', async () => {
    try { await client.query(sql); }
    catch (error) { try { await client.query('ROLLBACK'); } catch { /* connection already reset the transaction */ } throw error; }
  });
  const view = await at('verify', () => client.query('SELECT to_regclass($1) IS NOT NULL AS ok', [`${S}.buyer_list`]));
  const checks = {buyerList: view.rows[0]?.ok === true, readerGrant: false, readerWrite: true};
  if (checks.buyerList) {
    const grant = await at('verify', () => client.query(`SELECT has_table_privilege($1, $2, 'SELECT') AS ok,
      has_table_privilege($1, $2, 'INSERT') OR has_table_privilege($1, $2, 'UPDATE') OR has_table_privilege($1, $2, 'DELETE') AS write`,
    [READER, `${S}.buyer_list`]));
    checks.readerGrant = grant.rows[0]?.ok === true;
    checks.readerWrite = grant.rows[0]?.write === true;
  }
  if (!checks.buyerList || !checks.readerGrant || checks.readerWrite) throw new ApplyError('verify', 'NOT_APPLIED');
  return checks;
}

const NETWORK = new Set(['ENOTFOUND', 'EAI_AGAIN', 'ECONNREFUSED', 'ECONNRESET', 'ETIMEDOUT', 'EHOSTUNREACH', 'ENETUNREACH']);
export async function main(env = process.env, makeClient = config => new pg.Client(config), wait = ms => new Promise(r => setTimeout(r, ms))) {
  if (env.RESOLUTE_APPLY_BUYER_LIST !== 'apply') return {event: 'RESOLUTE_BUYER_LIST_APPLY_DISABLED'};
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
  try { return {event: 'RESOLUTE_BUYER_LIST_APPLY_OK', checks: await applyBuyerList(client)}; }
  finally { await client.end().catch(() => {}); }
}
/** The failure line: step and code only. */
export const failureLine = error => ({event: 'RESOLUTE_BUYER_LIST_APPLY_FAILED', step: error instanceof ApplyError ? error.step : 'unknown', code: safeCode(error)});
if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  main().then(r => console.log(JSON.stringify(r))).catch(error => { console.error(JSON.stringify(failureLine(error))); process.exitCode = 1; });
}
