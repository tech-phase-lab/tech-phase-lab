/** Explicit one-time operator job (needs the owner's approval for the live database). Never exposed through HTTP or any worker.
 * Applies db/tech-phase/018_pro_bank_orders.sql (Tech Phase PRO yearly by bank transfer, owner Dec 11) and then
 * 019_pro_renewal_mails.sql (the renewal reminders, owner Dec 11) to exactly ONE billing database.
 * Inert unless TECH_PHASE_APPLY_PRO_BANK is exactly `live` or `sandbox`. Same scope rules as apply-robot-payment.mjs /
 * apply-signup-mail.mjs: TECH_PHASE_APPLY_DB_URL must point to postgres.railway.internal and to the database tech_phase_billing_<mode>,
 * with a role that owns the billing tables. Existing rows are untouched; the migration is one transaction; re-running it is harmless.
 * Output is one JSON line of names, booleans and short codes only (never a URL, credential, message text or row data).
 * erasureCoversBank=false (live) only means this role does not own erase_member: run the member-erasure apply job with 018 then.
 */
import pg from 'pg';
import {readFileSync} from 'node:fs';
import {pathToFileURL} from 'node:url';
import {ApplyError, safeCode} from './apply-robot-payment.mjs';
const MODES = ['live', 'sandbox'];
const at = (step, work) => work().catch(error => { throw error instanceof ApplyError ? error : new ApplyError(step, safeCode(error)); });
const ok = async (client, sql, params) => (await at('verify', () => client.query(sql, params))).rows[0]?.ok === true;

const migration = file => readFileSync(new URL(`../../db/tech-phase/${file}`, import.meta.url), 'utf8');
export async function applyProBankOrders(client, mode, sqls = [migration('018_pro_bank_orders.sql'), migration('019_pro_renewal_mails.sql')]) {
  if (!MODES.includes(mode)) throw new ApplyError('scope', 'INVALID_MODE');
  const schema = `tech_phase_billing_${mode}`;
  const owner = await at('precheck', () => client.query(`SELECT pg_has_role(current_user, c.relowner, 'USAGE') AS owner
    FROM pg_class c WHERE c.oid = to_regclass($1)`, [`${schema}.subscriptions`]));
  if (!owner.rows.length) throw new ApplyError('precheck', 'TABLE_MISSING');
  if (owner.rows[0].owner !== true) throw new ApplyError('precheck', 'NOT_TABLE_OWNER');
  if (!await ok(client, 'SELECT to_regclass($1) IS NOT NULL AS ok', [`${schema}.signup_mails`])) throw new ApplyError('precheck', 'MIGRATION_015_MISSING');
  await at('settings', async () => { await client.query("SET lock_timeout = '5s'"); await client.query("SET statement_timeout = '20s'"); });
  for (const sql of [sqls].flat()) await at('migrate', async () => {
    try { await client.query(sql); }
    catch (error) { try { await client.query('ROLLBACK'); } catch { /* already reset */ } throw error; }
  });
  const checks = {
    bankTable: await ok(client, 'SELECT to_regclass($1) IS NOT NULL AS ok', [`${schema}.bank_orders`]),
    cancelTrigger: await ok(client, `SELECT EXISTS(SELECT 1 FROM pg_trigger WHERE tgrelid = to_regclass($1) AND tgname = 'cancel_waiting_bank_orders') AS ok`, [`${schema}.payments`]),
    bankProvider: await ok(client, `SELECT EXISTS(SELECT 1 FROM pg_constraint WHERE conrelid = to_regclass($1) AND conname = 'subscriptions_provider_check'
      AND pg_get_constraintdef(oid) LIKE '%robotpayment-bank%') AS ok`, [`${schema}.subscriptions`]),
    writerGrant: await ok(client, `SELECT NOT EXISTS(SELECT 1 FROM pg_roles WHERE rolname = $2) OR (has_table_privilege($2, $1, 'SELECT')
      AND has_table_privilege($2, $1, 'INSERT') AND has_table_privilege($2, $1, 'UPDATE')) AS ok`, [`${schema}.bank_orders`, `${schema}_writer`]),
    renewalMailTable: await ok(client, 'SELECT to_regclass($1) IS NOT NULL AS ok', [`${schema}.pro_renewal_mails`]),
  };
  if (!Object.values(checks).every(Boolean)) throw new ApplyError('verify', 'NOT_APPLIED');
  // Live only: whether member erasure (009/017) now covers bank orders (needs erase_member's owner; reported, not fatal).
  const erasure = await ok(client, 'SELECT to_regprocedure($1) IS NOT NULL AS ok', [`${schema}.erase_member(text)`]);
  return {...checks, erasureCoversBank: erasure ? await ok(client, `SELECT prosrc LIKE '%bank_orders%' AS ok FROM pg_proc WHERE oid = to_regprocedure($1)`, [`${schema}.erase_member(text)`]) : null};
}

export async function main(env = process.env, makeClient = config => new pg.Client(config)) {
  const mode = env.TECH_PHASE_APPLY_PRO_BANK;
  if (!MODES.includes(mode)) return {event: 'TECH_PHASE_PRO_BANK_APPLY_DISABLED'};
  let url;
  try { url = new URL(env.TECH_PHASE_APPLY_DB_URL ?? ''); } catch { throw new ApplyError('scope', 'URL_UNREADABLE'); }
  if (!['postgres:', 'postgresql:'].includes(url.protocol)) throw new ApplyError('scope', 'URL_PROTOCOL');
  if (url.hostname !== 'postgres.railway.internal') throw new ApplyError('scope', 'URL_HOST');
  if (decodeURIComponent(url.pathname) !== `/tech_phase_billing_${mode}`) throw new ApplyError('scope', 'URL_DATABASE');
  const client = makeClient({connectionString: url.toString(), ssl: false, connectionTimeoutMillis: 10000, statement_timeout: 30000, query_timeout: 40000});
  try { await client.connect(); } catch (error) { await client.end().catch(() => {}); throw new ApplyError('connect', safeCode(error)); }
  try { return {event: 'TECH_PHASE_PRO_BANK_APPLY_OK', mode, checks: await applyProBankOrders(client, mode)}; }
  finally { await client.end().catch(() => {}); }
}
export const failureLine = error => ({event: 'TECH_PHASE_PRO_BANK_APPLY_FAILED', step: error instanceof ApplyError ? error.step : 'unknown', code: safeCode(error)});
if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  main().then(r => console.log(JSON.stringify(r))).catch(error => { console.error(JSON.stringify(failureLine(error))); process.exitCode = 1; });
}
