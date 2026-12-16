// One-off, READ ONLY: RESOLUTE card orders around 2026-12-16 03:50-03:56 UTC (owner request, 12/16).
// Prints states only; the user id is shown as a short hash. Runs in a READ ONLY transaction.
import pg from 'pg';
import {createHash} from 'node:crypto';
const raw = process.env.RESOLUTE_ORDER_CHECK_DB_URL;
if (!raw) { console.log('DISABLED'); process.exit(0); }
const h = s => createHash('sha256').update(String(s)).digest('hex').slice(0, 8);
const pool = new pg.Pool({connectionString: raw, max: 1});
const db = await pool.connect();
try {
  await db.query('BEGIN TRANSACTION READ ONLY');
  const S = 'resolute_payments_live';
  const {rows: around} = await db.query(`SELECT DISTINCT user_id FROM ${S}.orders WHERE created_at BETWEEN '2026-12-16T03:40:00Z' AND '2026-12-16T04:00:00Z'`);
  for (const {user_id} of around) {
    const {rows: orders} = await db.query(`SELECT id,state,quote->>'product' product,quote->>'kind' kind,quote->>'provider' provider,created_at,capture_checked_at,paid_at,capture_id IS NOT NULL has_capture FROM ${S}.orders WHERE user_id=$1 ORDER BY created_at`, [user_id]);
    const {rows: grants} = await db.query(`SELECT order_id,kind,state,starts_at,expires_at FROM ${S}.grants WHERE user_id=$1`, [user_id]);
    const ids = orders.map(o => o.id);
    const {rows: audits} = await db.query(`SELECT a.order_id,a.code,a.created_at,x.delivered_at alert_delivered FROM ${S}.audit a LEFT JOIN ${S}.alert_outbox x ON x.audit_id=a.id WHERE a.order_id = ANY($1::uuid[]) ORDER BY a.created_at`, [ids]);
    console.log(JSON.stringify({event: 'ORDER_CHECK', user: h(user_id), orders: orders.map(o => ({...o, id: o.id.slice(0, 8)})), grants: grants.map(g => ({...g, order_id: g.order_id.slice(0, 8)})), audits: audits.map(a => ({...a, order_id: a.order_id?.slice(0, 8)}))}));
  }
  console.log(JSON.stringify({event: 'ORDER_CHECK_DONE', users: around.length}));
  await db.query('ROLLBACK');
} finally { db.release(); await pool.end(); }
