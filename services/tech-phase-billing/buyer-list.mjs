// Tech Phase PRO buyer list for the owner's private Google spreadsheet (owner, Dec 10: two buyer lists before the 12/13 launch).
// Read only: one READ ONLY, REPEATABLE READ transaction, so the writer pool this service has cannot change anything here.
// Holds no card data and no provider ids: never rp_code / rp_acid / gids / PayPal ids / transaction ids. The member's e-mail and
// name are added on the web side from Clerk (app/api/research/member/buyers/pro); this service knows only the Clerk user id.
// A purchase = a contract with at least one recorded payment, or one that is active/suspended now. Checkouts that never paid
// are left out (they are not buyers).
import { periodOfMinor } from './paypal.mjs';

const METHOD = { paypal: 'PayPal', robotpayment: 'カード' };
const iso = value => value ? new Date(value).toISOString() : null;
const yen = (currency, minor) => currency === 'JPY' ? `¥${Number(minor).toLocaleString('en-US')}` : `$${(minor / 100).toFixed(2)}`;
function plan(currency, minor) {
  let period; try { period = periodOfMinor(currency, minor); } catch { period = null; }
  return `PRO ${period === 'year' ? '年額' : period === 'month' ? '月額' : '不明'} ${yen(currency, minor)}`;
}
/** The status words the owner reads in the sheet. Pure; exported for tests. */
export function proStatus(row, now = Date.now()) {
  const until = row.access_until ? Date.parse(row.access_until) : NaN, open = Number.isFinite(until) && until > now;
  if (row.held) return '返金・異議あり（要確認）';
  if (row.state === 'active' && row.cancel_requested_at) return open ? '解約予約（期限まで利用可）' : '解約予約';
  if (row.state === 'active') return row.card_notice === 'declined' ? '有効（カード決済失敗）' : '有効';
  if (row.state === 'suspended') return row.card_notice === 'retrying' ? '停止中（カード再決済待ち）' : '停止中';
  if (row.state === 'cancelled') return open ? '解約済み（期限まで利用可）' : '解約済み';
  if (row.state === 'expired') return '期限切れ';
  return '手続き中';
}

export async function proBuyerList(pool, now = Date.now()) {
  const client = await pool.connect();
  let failed = false;
  try {
    await client.query('BEGIN ISOLATION LEVEL REPEATABLE READ READ ONLY');
    await client.query("SET LOCAL statement_timeout = '8s'");
    // provider / cancel_requested_at / card_notice come from 014 (ROBOT PAYMENT); read through to_jsonb so a database without
    // 014 still answers (every contract is then PayPal).
    const { rows } = await client.query(`SELECT s.user_id,s.currency,s.minor,s.state,s.created_at,
        coalesce(to_jsonb(s)->>'provider','paypal') AS provider,
        to_jsonb(s)->>'cancel_requested_at' AS cancel_requested_at,
        to_jsonb(s)->>'card_notice' AS card_notice,
        pay.first_paid_at,pay.last_paid_at,pay.payments,
        (SELECT max(g.period_end) FROM tech_phase_billing_live.periods g JOIN tech_phase_billing_live.payments p USING(transaction_id)
          WHERE p.subscription_id=s.id) AS access_until,
        (EXISTS (SELECT 1 FROM tech_phase_billing_live.review_holds h WHERE h.subscription_id=s.id) OR
         EXISTS (SELECT 1 FROM tech_phase_billing_live.payments p JOIN tech_phase_billing_live.adverse_transactions a USING(transaction_id)
          WHERE p.subscription_id=s.id)) AS held
      FROM tech_phase_billing_live.subscriptions s
      LEFT JOIN LATERAL (SELECT min(p.paid_at) AS first_paid_at,max(p.paid_at) AS last_paid_at,count(*)::int AS payments
        FROM tech_phase_billing_live.payments p WHERE p.subscription_id=s.id) pay ON true
      WHERE pay.payments>0 OR s.state IN ('active','suspended')
      ORDER BY coalesce(pay.first_paid_at,s.created_at),s.id`);
    await client.query('COMMIT');
    const list = rows.map(row => ({
      memberId: row.user_id,
      purchasedAt: iso(row.first_paid_at ?? row.created_at),
      lastPaidAt: iso(row.last_paid_at),
      plan: plan(row.currency, row.minor),
      method: METHOD[row.provider] ?? 'その他',
      status: proStatus({ ...row, access_until: iso(row.access_until) }, now),
      accessUntil: iso(row.access_until),
      payments: row.payments ?? 0,
    }));
    return { version: 1, complete: true, total: list.length, generatedAt: new Date(now).toISOString(), rows: list };
  } catch (error) {
    failed = true;
    await client.query('ROLLBACK').catch(() => {});
    throw error;
  } finally {
    client.release(failed);
  }
}
