/** Explicit one-time operator job (needs the owner's approval for the live database). Never exposed through HTTP or any worker.
 * Applies db/tech-phase/014_robot_payment.sql (ROBOT PAYMENT card columns on subscriptions) to exactly ONE billing database.
 * Inert unless TECH_PHASE_APPLY_ROBOT_PAYMENT is exactly `live` or `sandbox`. The connection comes from TECH_PHASE_APPLY_DB_URL and
 * must point to postgres.railway.internal and to the database named tech_phase_billing_<mode>. Existing rows are untouched
 * (PayPal rows become provider='paypal'). The migration is one transaction: a failure leaves the database as it was.
 * Output is one JSON line of names, booleans and short codes only (step + SQLSTATE / network code): never a URL, credential,
 * message text or row data.
 */
import pg from 'pg';
import {readFileSync} from 'node:fs';
import {pathToFileURL} from 'node:url';
const MODES = ['live', 'sandbox'];
const COLUMNS = ['provider', 'rp_code', 'rp_acid', 'rp_first_gid', 'rp_anchor_at', 'next_billing_at', 'cancel_requested_at', 'card_notice'];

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

export async function applyRobotPayment(client, mode, sql = readFileSync(new URL('../../db/tech-phase/014_robot_payment.sql', import.meta.url), 'utf8')) {
  if (!MODES.includes(mode)) throw new ApplyError('scope', 'INVALID_MODE');
  const schema = `tech_phase_billing_${mode}`;
  // Precheck: the table exists and this role owns it, is a member of its owner, or is a superuser (ALTER TABLE / CREATE INDEX
  // need the owner's rights, like 008 and 010).
  const owner = await at('precheck', () => client.query(`SELECT pg_has_role(current_user, c.relowner, 'USAGE') AS owner
    FROM pg_class c WHERE c.oid = to_regclass($1)`, [`${schema}.subscriptions`]));
  if (!owner.rows.length) throw new ApplyError('precheck', 'TABLE_MISSING');
  if (owner.rows[0].owner !== true) throw new ApplyError('precheck', 'NOT_TABLE_OWNER');
  await at('settings', async () => { await client.query("SET lock_timeout = '5s'"); await client.query("SET statement_timeout = '20s'"); });
  await at('migrate', async () => {
    try { await client.query(sql); }
    catch (error) { try { await client.query('ROLLBACK'); } catch { /* connection already reset the transaction */ } throw error; }
  });
  const columns = await at('verify', () => client.query(`SELECT column_name FROM information_schema.columns WHERE table_schema=$1 AND table_name='subscriptions'
    AND column_name = ANY($2::text[])`, [schema, COLUMNS]));
  const constraint = await at('verify', () => client.query(`SELECT 1 FROM pg_constraint WHERE conrelid = to_regclass($1) AND conname = 'subscriptions_provider_check'`, [`${schema}.subscriptions`]));
  const checks = {cardColumns: columns.rows.length === COLUMNS.length, providerCheck: constraint.rows.length === 1};
  if (!checks.cardColumns || !checks.providerCheck) throw new ApplyError('verify', 'NOT_APPLIED');
  return checks;
}

const NETWORK = new Set(['ENOTFOUND', 'EAI_AGAIN', 'ECONNREFUSED', 'ECONNRESET', 'ETIMEDOUT', 'EHOSTUNREACH', 'ENETUNREACH']);
export async function main(env = process.env, makeClient = config => new pg.Client(config), wait = ms => new Promise(r => setTimeout(r, ms))) {
  const mode = env.TECH_PHASE_APPLY_ROBOT_PAYMENT;
  if (!MODES.includes(mode)) return {event: 'TECH_PHASE_ROBOT_PAYMENT_APPLY_DISABLED'};
  let url;
  try { url = new URL(env.TECH_PHASE_APPLY_DB_URL ?? ''); } catch { throw new ApplyError('scope', 'URL_UNREADABLE'); }
  if (!['postgres:', 'postgresql:'].includes(url.protocol)) throw new ApplyError('scope', 'URL_PROTOCOL');
  if (url.hostname !== 'postgres.railway.internal') throw new ApplyError('scope', 'URL_HOST');
  if (decodeURIComponent(url.pathname) !== `/tech_phase_billing_${mode}`) throw new ApplyError('scope', 'URL_DATABASE');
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
  try { return {event: 'TECH_PHASE_ROBOT_PAYMENT_APPLY_OK', mode, checks: await applyRobotPayment(client, mode)}; }
  finally { await client.end().catch(() => {}); }
}
/** The failure line: step and code only. */
export const failureLine = error => ({event: 'TECH_PHASE_ROBOT_PAYMENT_APPLY_FAILED', step: error instanceof ApplyError ? error.step : 'unknown', code: safeCode(error)});
if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  main().then(r => console.log(JSON.stringify(r))).catch(error => { console.error(JSON.stringify(failureLine(error))); process.exitCode = 1; });
}
