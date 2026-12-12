// Tech Phase PRO buyer list for the owner's private Google spreadsheet (owner, Dec 10: two buyer lists before the 12/13 launch).
// Read only: one READ ONLY, REPEATABLE READ transaction, so the writer pool this service has cannot change anything here.
// Holds no card data and no provider ids: never rp_code / rp_acid / gids / PayPal ids / transaction ids. The member's e-mail and
// name are added on the web side from Clerk (app/api/research/member/buyers/pro); this service knows only the Clerk user id.
// A purchase = a contract with at least one recorded payment, or one that is active/suspended now. Checkouts that never paid
// are left out (they are not buyers).
import { periodOfMinor } from './paypal.mjs';

const GUEST = /^guest_[a-f0-9]{64}$/;
const METHOD = { paypal: 'PayPal', robotpayment: 'カード', 'robotpayment-bank': '銀行振込' };
const jstDay = v => new Date(Date.parse(v) + 9 * 3600000).toISOString().slice(0, 10);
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
  // PRO yearly paid by bank transfer (018): one year, never renews.
  if (row.provider === 'robotpayment-bank') {
    const extra = [row.overpaid > 0 ? '過入金あり（要確認）' : '', row.late ? '期限後の入金' : '', row.paid_after_cancel ? '取消後の入金（要確認）' : ''].filter(Boolean);
    return `${open ? '有効' : '期限切れ'}（${['自動更新なし', ...extra].join('・')}）`;
  }
  if (row.state === 'active' && row.cancel_requested_at) return open ? '解約予約（期限まで利用可）' : '解約予約';
  if (row.state === 'active') return row.card_notice === 'declined' ? '有効（カード決済失敗）' : '有効';
  if (row.state === 'suspended') return row.card_notice === 'retrying' ? '停止中（カード再決済待ち）' : '停止中';
  if (row.state === 'cancelled') return open ? '解約済み（期限まで利用可）' : '解約済み';
  if (row.state === 'expired') return '期限切れ';
  return '手続き中';
}

/** A PRO bank order that has not become PRO (yet): the same words as RESOLUTE's buyer sheet (services/resolute-api/buyer-list.mjs). */
export function proBankStatus(row, now = Date.now()) {
  const today = jstDay(new Date(now).toISOString()), payBy = row.pay_by ? String(row.pay_by).slice(0, 10) : null;
  const asked = row.requested_pay_by ? String(row.requested_pay_by).slice(0, 10) : null;
  if (row.state === 'opened') return asked && asked < today ? '振込：期限切れ（受付前）' : '振込：受付前（振込先の発行待ち）';
  if (row.state === 'pending') return payBy && payBy < today ? '振込：期限切れ（入金なし）' : `入金待ち（期限 ${payBy ?? '不明'}）`;
  if (row.state === 'underpaid') return '入金不足（要確認）';
  if (row.state === 'refused') return '振込：受付失敗';
  if (row.state === 'cancelled') return '振込：取消（別の方法で購入済み）';
  return '手続き中';
}
const day = v => v instanceof Date ? v.toISOString().slice(0, 10) : v ? String(v).slice(0, 10) : null;

export async function proBuyerList(pool, now = Date.now()) {
  const client = await pool.connect();
  let failed = false;
  try {
    await client.query('BEGIN ISOLATION LEVEL REPEATABLE READ READ ONLY');
    await client.query("SET LOCAL statement_timeout = '8s'");
    // provider / cancel_requested_at / card_notice come from 014 (ROBOT PAYMENT); read through to_jsonb so a database without
    // 014 still answers (every contract is then PayPal).
    const { rows } = await client.query(`SELECT s.id,s.user_id,s.currency,s.minor,s.state,s.created_at,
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
    // PRO bank orders (018; absent before it is applied): flags for the paid ones, and the orders that have not become PRO. An order
    // replaced by a newer one before ROBOT PAYMENT's 受付 (no account was ever shown) is not a purchase and is left out.
    const bankReady = (await client.query('SELECT to_regclass($1) IS NOT NULL AS ok', ['tech_phase_billing_live.bank_orders'])).rows[0]?.ok === true;
    const bank = bankReady ? (await client.query(`SELECT id,user_id,state,cancel_reason,requested_pay_by,pay_by,overpaid,late,paid_after_cancel,subscription_id,created_at
      FROM tech_phase_billing_live.bank_orders WHERE NOT (state='cancelled' AND cancel_reason='superseded') ORDER BY created_at,id`)).rows : [];
    // PRO bought without logging in (020; absent before it is applied): the address the guest typed, for rows not claimed yet. A claimed
    // purchase is the member's (its rows now carry the member's Clerk id) and reads as 会員 on the web side.
    const guestReady = (await client.query('SELECT to_regclass($1) IS NOT NULL AS ok', ['tech_phase_billing_live.guest_buyers'])).rows[0]?.ok === true;
    const guests = new Map(guestReady ? (await client.query(`SELECT guest_id,email FROM tech_phase_billing_live.guest_buyers WHERE claimed_at IS NULL`)).rows
      .map(g => [g.guest_id, g.email]) : []);
    await client.query('COMMIT');
    // Guest rows: no member id (the web side reads 区分 ゲスト and takes this address), and the status says the claim is still open.
    const who = id => GUEST.test(id ?? '') ? { memberId: null, email: guests.get(id) ?? '' } : { memberId: id };
    const unclaimed = (status, id) => GUEST.test(id ?? '') ? `${status}・アカウント未連携` : status;
    const paidBank = new Map(bank.filter(b => b.subscription_id).map(b => [b.subscription_id, b]));
    const list = rows.map(row => ({
      ...(row.provider === 'robotpayment-bank' ? { orderId: row.id, autoRenewal: '自動更新なし' } : {}),
      ...who(row.user_id),
      purchasedAt: iso(row.first_paid_at ?? row.created_at),
      lastPaidAt: iso(row.last_paid_at),
      plan: plan(row.currency, row.minor),
      method: METHOD[row.provider] ?? 'その他',
      status: unclaimed(proStatus({ ...row, ...(paidBank.get(row.id) ?? {}), state: row.state, access_until: iso(row.access_until) }, now), row.user_id),
      accessUntil: iso(row.access_until),
      payments: row.payments ?? 0,
    }));
    for (const b of bank.filter(b => !b.subscription_id)) list.push({ orderId: b.id, ...who(b.user_id), purchasedAt: iso(b.created_at), lastPaidAt: null,
      plan: plan('JPY', 29800), method: '銀行振込', status: unclaimed(proBankStatus({ ...b, pay_by: day(b.pay_by), requested_pay_by: day(b.requested_pay_by) }, now), b.user_id),
      accessUntil: null, payments: 0, autoRenewal: '自動更新なし' });
    return { version: 1, complete: true, total: list.length, generatedAt: new Date(now).toISOString(), rows: list };
  } catch (error) {
    failed = true;
    await client.query('ROLLBACK').catch(() => {});
    throw error;
  } finally {
    client.release(failed);
  }
}
