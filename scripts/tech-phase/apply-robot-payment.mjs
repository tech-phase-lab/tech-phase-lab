/** Explicit one-time operator job (needs the owner's approval for the live database). Never exposed through HTTP or any worker.
 * Applies db/tech-phase/014_robot_payment.sql (ROBOT PAYMENT card columns + card_notices) to exactly ONE billing database.
 * Inert unless TECH_PHASE_APPLY_ROBOT_PAYMENT is exactly `live` or `sandbox`. The connection comes from TECH_PHASE_APPLY_DB_URL and
 * must point to postgres.railway.internal and to the database named tech_phase_billing_<mode>. Existing rows are untouched
 * (PayPal rows become provider='paypal'). Output is names and booleans only: no URL, credential or row data.
 */
import pg from 'pg';
import {readFileSync} from 'node:fs';
import {pathToFileURL} from 'node:url';
const MODES = ['live', 'sandbox'];

export async function applyRobotPayment(client, mode, sql = readFileSync(new URL('../../db/tech-phase/014_robot_payment.sql', import.meta.url), 'utf8')) {
  if (!MODES.includes(mode)) throw Error('Invalid apply scope');
  const schema = `tech_phase_billing_${mode}`;
  const found = await client.query('SELECT to_regclass($1) AS name', [`${schema}.subscriptions`]);
  if (!found.rows[0].name) throw Error('Required table missing');
  await client.query("SET lock_timeout = '5s'");
  await client.query("SET statement_timeout = '20s'");
  try { await client.query(sql); }
  catch (error) { try { await client.query('ROLLBACK'); } catch { /* already reset */ } throw error; }
  const columns = await client.query(`SELECT column_name FROM information_schema.columns WHERE table_schema=$1 AND table_name='subscriptions'
    AND column_name IN ('provider','rp_code','rp_acid','rp_first_gid','rp_anchor_at','next_billing_at','cancel_requested_at','card_notice')`, [schema]);
  const notices = await client.query('SELECT to_regclass($1) AS name', [`${schema}.card_notices`]);
  const checks = {cardColumns: columns.rows.length === 8, noticeTable: Boolean(notices.rows[0].name)};
  if (!checks.cardColumns || !checks.noticeTable) throw Error('Verification failed');
  return checks;
}

export async function main(env = process.env) {
  const mode = env.TECH_PHASE_APPLY_ROBOT_PAYMENT;
  if (!MODES.includes(mode)) return {event: 'TECH_PHASE_ROBOT_PAYMENT_APPLY_DISABLED'};
  const url = new URL(env.TECH_PHASE_APPLY_DB_URL ?? '');
  if (!['postgres:', 'postgresql:'].includes(url.protocol) || url.hostname !== 'postgres.railway.internal' || decodeURIComponent(url.pathname) !== `/tech_phase_billing_${mode}`) throw Error('Invalid apply scope');
  const client = new pg.Client({connectionString: url.toString(), ssl: false, connectionTimeoutMillis: 10000, statement_timeout: 30000, query_timeout: 40000});
  try {
    await client.connect();
    return {event: 'TECH_PHASE_ROBOT_PAYMENT_APPLY_OK', mode, checks: await applyRobotPayment(client, mode)};
  } finally { await client.end(); }
}
if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  main().then(r => console.log(JSON.stringify(r))).catch(() => { console.error('TECH_PHASE_ROBOT_PAYMENT_APPLY_FAILED'); process.exitCode = 1; });
}
