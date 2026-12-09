import { createHash } from 'node:crypto';
import { primaryEmail } from './renewal.mjs';

// 「お振り込みは不要になりました」 (owner pack resolute-bank-1209 §3-3): a member whose bank order was still waiting for money bought RESOLUTE
// another way (card, PayPal, a claimed guest purchase). The database cancels the bank order in the same transaction as the new use right
// (db/resolute/036_bank_orders.sql trigger) and marks notice_state='ready' when ROBOT PAYMENT had already mailed the account. This worker
// sends that one mail, once, through the same Resend provider and the same exactly-once rules as the member receipt
// (member-receipt-mail.mjs). ROBOT PAYMENT's own order cannot be cancelled from here (its cancel API needs a registered fixed IP), so the
// account simply receives no money; a transfer made anyway is reported by ROBOT PAYMENT and flagged for the owner.
const hash = s => createHash('sha256').update(s).digest('hex');
const S = 'resolute_payments_live';
const bad = new Set(['bounced', 'complained', 'failed', 'suppressed']);

export function bankNoticeMail(order, origin) {
  const u = new URL(origin);
  if (u.protocol !== 'https:' || u.origin !== origin || u.username || u.password) throw Error('Public origin required');
  return { subject: 'お振り込みは不要になりました', text:
    'お振り込みは不要になりました\n\n' +
    'RESOLUTEのお支払いが別の方法で完了したため、銀行振込のご注文は取り消しました。こちらのご注文へのお振り込みは不要です。\n\n' +
    `注文番号：${order.id}\n\nRESOLUTEはこちらから\n${origin}/resolute` };
}

const member = id => typeof id === 'string' && /^user_[A-Za-z0-9]{1,128}$/.test(id) && !id.startsWith('user_erased');
/** One run. Same exactly-once rules as the member receipt: claim (ready → attempting) before sending; a lost answer is 'uncertain'. */
export function bankNoticeWorker({ pool, provider, getUser, origin, enabled = false, now = Date.now }) {
  return async () => {
    const report = { enabled, accepted: 0, delivered: 0, uncertain: 0, blocked: 0, closed: 0, errors: 0 };
    if (!enabled) return report;
    const ready = await pool.query('SELECT to_regclass($1) IS NOT NULL AS ok', [`${S}.bank_orders`]);
    if (ready.rows[0]?.ok !== true) return { ...report, applied: false };
    const time = now(), later = new Date(time + 10 * 60000);
    await pool.query(`UPDATE ${S}.bank_orders SET notice_state='uncertain' WHERE notice_state='attempting' AND notice_checked_at<$1 AND notice_provider_id IS NULL`, [new Date(time - 10 * 60000)]);
    const rows = (await pool.query(`SELECT b.order_id,b.state,b.notice_state,b.notice_provider_id,b.notice_recipient_hash,b.notice_from_hash,b.cancelled_at,o.user_id,o.id
      FROM ${S}.bank_orders b JOIN ${S}.orders o ON o.id=b.order_id
      WHERE b.notice_state IN ('ready','accepted','attempting') AND b.notice_next_check_at<=$1 ORDER BY b.cancelled_at LIMIT 10`, [new Date(time)])).rows;
    for (const row of rows) {
      try {
        if (row.state !== 'cancelled' || !member(row.user_id)) {
          if (row.notice_state === 'ready') { await pool.query(`UPDATE ${S}.bank_orders SET notice_state='closed' WHERE order_id=$1 AND notice_state='ready'`, [row.order_id]); report.closed++; continue; }
        }
        if (row.notice_provider_id) {
          const event = await provider.inspect({ order_id: row.order_id, provider_id: row.notice_provider_id, from_hash: row.notice_from_hash, recipient_hash: row.notice_recipient_hash });
          const state = bad.has(event) ? 'blocked' : event === 'delivered' ? 'delivered' : 'accepted';
          await pool.query(`UPDATE ${S}.bank_orders SET notice_state=$2,notice_last_event=$3,notice_checked_at=$4,notice_next_check_at=$5
            WHERE order_id=$1 AND notice_state IN ('accepted','attempting') AND notice_provider_id=$6`, [row.order_id, state, event, new Date(time), later, row.notice_provider_id]);
          if (state === 'delivered') report.delivered++; if (state === 'blocked') report.blocked++; continue;
        }
        if (row.notice_state !== 'ready') { report.uncertain++; continue; }
        const to = primaryEmail(await getUser(row.user_id));
        if (!to) throw Error('Verified primary address unavailable');
        const recipientHash = hash(to), fromHash = hash(provider.from);
        const suppressed = await pool.query(`SELECT 1 FROM ${S}.member_receipts WHERE recipient_hash=$1 AND last_event IN ('bounced','complained','suppressed')
          UNION ALL SELECT 1 FROM ${S}.guest_receipts WHERE recipient_hash=$1 AND last_event IN ('bounced','complained','suppressed') LIMIT 1`, [recipientHash]);
        if (suppressed.rows.length) { await pool.query(`UPDATE ${S}.bank_orders SET notice_state='blocked' WHERE order_id=$1 AND notice_state='ready'`, [row.order_id]); report.blocked++; continue; }
        const mail = bankNoticeMail(row, origin);
        const claim = await pool.query(`UPDATE ${S}.bank_orders SET notice_state='attempting',notice_recipient_hash=$2,notice_from_hash=$3,notice_attempts=notice_attempts+1,
          notice_checked_at=$4,notice_next_check_at=$5 WHERE order_id=$1 AND notice_state='ready' AND state='cancelled' RETURNING order_id`, [row.order_id, recipientHash, fromHash, new Date(time), later]);
        if (!claim.rows.length) continue;
        try {
          const id = await provider.send(row.order_id, to, mail);
          const bound = await pool.query(`UPDATE ${S}.bank_orders SET notice_provider_id=$2,notice_state='accepted' WHERE order_id=$1 AND notice_state='attempting' AND notice_provider_id IS NULL RETURNING order_id`, [row.order_id, id]);
          if (!bound.rows.length) throw Error('Notice not recorded');
          report.accepted++;
        } catch {
          await pool.query(`UPDATE ${S}.bank_orders SET notice_state='uncertain' WHERE order_id=$1 AND notice_state='attempting' AND notice_provider_id IS NULL`, [row.order_id]); report.uncertain++;
        }
      } catch {
        await pool.query(`UPDATE ${S}.bank_orders SET notice_next_check_at=$2,notice_attempts=notice_attempts+1,
          notice_state=CASE WHEN notice_attempts>=11 AND notice_state='ready' THEN 'blocked' ELSE notice_state END WHERE order_id=$1`, [row.order_id, later]);
        report.errors++;
      }
    }
    const unresolved = await pool.query(`SELECT count(*)::int AS n FROM ${S}.bank_orders WHERE notice_state IN ('uncertain','blocked')`);
    return { ...report, needsReview: unresolved.rows[0].n };
  };
}
