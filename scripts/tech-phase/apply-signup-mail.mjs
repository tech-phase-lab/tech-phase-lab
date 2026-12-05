/** Explicit one-time operator job (needs the owner's approval for the live database). Never exposed through HTTP or any worker.
 * Applies db/tech-phase/015_signup_mail.sql (the PRO signup confirmation email queue) to exactly ONE billing database.
 * Inert unless TECH_PHASE_APPLY_SIGNUP_MAIL is exactly `live` or `sandbox`. Same scope rules as apply-robot-payment.mjs:
 * TECH_PHASE_APPLY_DB_URL must point to postgres.railway.internal and to the database tech_phase_billing_<mode>.
 * Output is one JSON line of names, booleans and short codes only.
 */
import pg from 'pg';
import {readFileSync} from 'node:fs';
import {pathToFileURL} from 'node:url';
import {ApplyError, safeCode} from './apply-robot-payment.mjs';
const MODES = ['live', 'sandbox'];
const at = (step, work) => work().catch(error => { throw error instanceof ApplyError ? error : new ApplyError(step, safeCode(error)); });

export async function applySignupMail(client, mode, sql = readFileSync(new URL('../../db/tech-phase/015_signup_mail.sql', import.meta.url), 'utf8')) {
  if (!MODES.includes(mode)) throw new ApplyError('scope', 'INVALID_MODE');
  const schema = `tech_phase_billing_${mode}`;
  const owner = await at('precheck', () => client.query(`SELECT pg_has_role(current_user, c.relowner, 'USAGE') AS owner
    FROM pg_class c WHERE c.oid = to_regclass($1)`, [`${schema}.payments`]));
  if (!owner.rows.length) throw new ApplyError('precheck', 'TABLE_MISSING');
  if (owner.rows[0].owner !== true) throw new ApplyError('precheck', 'NOT_TABLE_OWNER');
  await at('settings', async () => { await client.query("SET lock_timeout = '5s'"); await client.query("SET statement_timeout = '20s'"); });
  await at('migrate', async () => {
    try { await client.query(sql); }
    catch (error) { try { await client.query('ROLLBACK'); } catch { /* already reset */ } throw error; }
  });
  const table = await at('verify', () => client.query('SELECT to_regclass($1) IS NOT NULL AS ok', [`${schema}.signup_mails`]));
  const trigger = await at('verify', () => client.query(`SELECT 1 FROM pg_trigger WHERE tgrelid = to_regclass($1) AND tgname = 'queue_signup_mail'`, [`${schema}.payments`]));
  const checks = {queueTable: table.rows[0]?.ok === true, firstPaymentTrigger: trigger.rows.length === 1};
  if (!checks.queueTable || !checks.firstPaymentTrigger) throw new ApplyError('verify', 'NOT_APPLIED');
  return checks;
}

export async function main(env = process.env, makeClient = config => new pg.Client(config)) {
  const mode = env.TECH_PHASE_APPLY_SIGNUP_MAIL;
  if (!MODES.includes(mode)) return {event: 'TECH_PHASE_SIGNUP_MAIL_APPLY_DISABLED'};
  let url;
  try { url = new URL(env.TECH_PHASE_APPLY_DB_URL ?? ''); } catch { throw new ApplyError('scope', 'URL_UNREADABLE'); }
  if (!['postgres:', 'postgresql:'].includes(url.protocol)) throw new ApplyError('scope', 'URL_PROTOCOL');
  if (url.hostname !== 'postgres.railway.internal') throw new ApplyError('scope', 'URL_HOST');
  if (decodeURIComponent(url.pathname) !== `/tech_phase_billing_${mode}`) throw new ApplyError('scope', 'URL_DATABASE');
  const client = makeClient({connectionString: url.toString(), ssl: false, connectionTimeoutMillis: 10000, statement_timeout: 30000, query_timeout: 40000});
  try { await client.connect(); } catch (error) { await client.end().catch(() => {}); throw new ApplyError('connect', safeCode(error)); }
  try { return {event: 'TECH_PHASE_SIGNUP_MAIL_APPLY_OK', mode, checks: await applySignupMail(client, mode)}; }
  finally { await client.end().catch(() => {}); }
}
export const failureLine = error => ({event: 'TECH_PHASE_SIGNUP_MAIL_APPLY_FAILED', step: error instanceof ApplyError ? error.step : 'unknown', code: safeCode(error)});
if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  main().then(r => console.log(JSON.stringify(r))).catch(error => { console.error(JSON.stringify(failureLine(error))); process.exitCode = 1; });
}
