import { createHash } from 'node:crypto';
import { primaryEmail } from './renewal.mjs';
import { addYear } from './policy.mjs';

// Purchase confirmation for signed-in members (owner, Dec 5: 「ログインするとなぜメールが届かないんだ？」). Guests already get
// the receipt with the link to receive their purchase (receipt-mail.mjs); members get this one, for PayPal and for card.
// Queue: resolute_payments_live.member_receipts (db/resolute/034_member_receipt_queue.sql), one row per paid order, written
// by the database when the order becomes paid. The address is the member's verified Clerk primary address, read at send
// time and never stored (only its hash, for the bounce check). Sent through the same fixed Resend provider as the guest
// receipt (receiptProvider), whose Idempotency-Key is the order id.
const hash = s => createHash('sha256').update(s).digest('hex');
const S = 'resolute_payments_live';
export const HQ_TEST_ADDRESS = /^hq-member-\d{1,3}@techphase\.app$/i;
const bad = new Set(['bounced', 'complained', 'failed', 'suppressed']);
/** Older paid orders are not emailed any more (e.g. the sender was switched on long after the purchase). */
export const MEMBER_RECEIPT_WINDOW = 7 * 86400000;
const JST = 9 * 3600000;
const MONTHS = ['January','February','March','April','May','June','July','August','September','October','November','December'];
function day(iso, en) {
  const d = new Date(Date.parse(iso) + JST);
  return en ? `${MONTHS[d.getUTCMonth()]} ${d.getUTCDate()}, ${d.getUTCFullYear()}` : `${d.getUTCFullYear()}年${d.getUTCMonth() + 1}月${d.getUTCDate()}日`;
}
function price(q, en) {
  if (q.currency === 'JPY') { const n = Number(q.value).toLocaleString('en-US'); return en ? `¥${n} tax incl.` : `${n}円 税込`; }
  return `$${q.value.endsWith('.00') ? q.value.slice(0, -3) : q.value}`;
}

/**
 * How the notification features renew, for a first purchase (owner order Dec 13). Card with the yearly automatic billing: the next
 * renewal day, the fee and how to stop. PayPal and bank transfer: no automatic renewal, an e-mail 30 days before the expiry.
 */
export function renewalLine(order, en) {
  const q = order.quote;
  if (q.kind !== 'initial') return '';
  if (q.provider === 'robotpayment' && Number.isInteger(q.cardRenewal?.minor)) {
    const date = day(addYear(order.paid_at), en), fee = Number(q.cardRenewal.minor).toLocaleString('en-US');
    return en ? `You paid by card, so your alerts renew automatically on the same card on ${date}. The renewal payment is ¥${fee}. We'll email you 30 days before. You can stop it on your account page until the day before:\nhttps://techphase.app/research/account?lang=en\n\n`
      : `カードでお支払いいただいたので、${date}に同じカードで自動的に更新されます。更新時のお支払いは${fee}円です。更新日の30日前にメールでご案内します。更新日の前日まで、アカウントページから止められます。\nhttps://techphase.app/research/account\n\n`;
  }
  if (q.provider === 'robotpayment') return en ? "Your alerts don't renew automatically. We'll email you at least 30 days before they expire.\n\n"
    : '自動では更新されません。期限の30日前までにメールでご案内します。\n\n';
  return en ? "You paid with PayPal, so your alerts don't renew automatically. We'll email you at least 30 days before they expire.\n\n"
    : 'PayPal・銀行振込でお支払いの場合、自動では更新されません。期限の30日前までにメールでご案内します。\n\n';
}

/**
 * The email. Plain and short; the language is the page the member bought on (a card order is priced in yen for everyone,
 * so its page language is kept in quote.pageLanguage).
 */
export function memberReceiptMail(order, origin) {
  const u = new URL(origin);
  if (u.protocol !== 'https:' || u.origin !== origin || u.username || u.password) throw Error('Public origin required');
  const q = order.quote, en = (q.pageLanguage ?? q.language) === 'en', renewal = q.kind === 'renewal';
  const card = q.provider === 'robotpayment';
  const link = `${origin}/resolute${en ? '?lang=en' : ''}`;
  // Bank transfer (Japanese only; owner pack resolute-bank-1209 §4): the money arrived, RESOLUTE is open, and the link to open it.
  if (q.provider === 'robotpayment-bank') {
    return { subject: '入金を確認しました。RESOLUTEが使えるようになりました', text:
      `入金を確認しました。RESOLUTEが使えるようになりました\n\n` +
      `商品：RESOLUTE\n金額：${price(q, false)}\nお支払い：銀行振込\n入金確認日：${day(order.paid_at, false)}\n注文番号：${order.id}\n\n` +
      renewalLine(order, false) + `RESOLUTEはこちらから\n${origin}/resolute` };
  }
  if (en) {
    return { subject: renewal ? 'Your RESOLUTE alerts have been renewed' : 'Thank you for purchasing RESOLUTE', text:
      `${renewal ? 'Thank you for renewing your RESOLUTE alerts. We\'ve extended them for another year.' : 'Thank you for purchasing RESOLUTE. You can start using it today.'}\n\n` +
      `Product: ${renewal ? 'RESOLUTE alerts renewal' : 'RESOLUTE'}\nAmount: ${price(q, true)}\nPayment method: ${card ? 'Card' : 'PayPal'}\nPayment date: ${day(order.paid_at, true)}\nOrder number: ${order.id}\n\n` +
      renewalLine(order, true) + `Open RESOLUTE:\n${link}` };
  }
  return { subject: renewal ? 'RESOLUTE 通知機能の更新ありがとうございます' : 'RESOLUTEのご購入ありがとうございます', text:
    `${renewal ? 'RESOLUTEの通知機能を更新いただき、ありがとうございます。通知機能を1年間延長しました。' : 'RESOLUTEをご購入いただき、ありがとうございます。今日からRESOLUTEを使えます。'}\n\n` +
    `商品：${renewal ? 'RESOLUTE 通知機能の更新' : 'RESOLUTE'}\n金額：${price(q, false)}\nお支払い：${card ? 'カード' : 'PayPal'}\n決済日：${day(order.paid_at, false)}\n注文番号：${order.id}\n\n` +
    renewalLine(order, false) + `RESOLUTEはこちらから\n${link}` };
}

const member = id => typeof id === 'string' && /^user_[A-Za-z0-9]{1,128}$/.test(id) && !id.startsWith('user_erased');
/**
 * One run. Exactly once: the row is claimed (ready → attempting, compare-and-set) before the send, so two runs cannot both
 * send; an answer lost after the send leaves it 'uncertain' for review and it is never sent again automatically.
 */
export function memberReceiptWorker({ pool, provider, getUser, origin, enabled = false, now = Date.now }) {
  return async () => {
    const report = { enabled, accepted: 0, delivered: 0, uncertain: 0, blocked: 0, closed: 0, errors: 0 };
    if (!enabled) return report;
    const time = now(), later = new Date(time + 10 * 60000);
    await pool.query(`UPDATE ${S}.member_receipts SET state='uncertain' WHERE state='attempting' AND checked_at<$1 AND provider_id IS NULL`, [new Date(time - 10 * 60000)]);
    const rows = (await pool.query(`SELECT r.*,o.id,o.user_id,o.guest_id,o.state AS order_state,o.paid_at,o.quote FROM ${S}.member_receipts r
      JOIN ${S}.orders o ON o.id=r.order_id WHERE r.state IN ('ready','accepted','attempting') AND r.next_check_at<=$1
      ORDER BY r.created_at LIMIT 10`, [new Date(time)])).rows;
    for (const raw of rows) {
      const row = Object.fromEntries(Object.entries(raw).map(([k, v]) => [k, v instanceof Date ? v.toISOString() : v]));
      try {
        if (row.order_state !== 'paid' || row.guest_id !== null || !member(row.user_id) || time >= Date.parse(row.paid_at) + MEMBER_RECEIPT_WINDOW) {
          if (row.state === 'ready') {
            await pool.query(`UPDATE ${S}.member_receipts SET state='closed' WHERE order_id=$1 AND state='ready'`, [row.order_id]);
            report.closed++; continue;
          }
        }
        if (row.provider_id) {
          const event = await provider.inspect(row), state = bad.has(event) ? 'blocked' : event === 'delivered' ? 'delivered' : 'accepted';
          await pool.query(`UPDATE ${S}.member_receipts SET state=$2,last_event=$3,checked_at=$4,next_check_at=$5 WHERE order_id=$1 AND state IN ('accepted','attempting') AND provider_id=$6`,
            [row.order_id, state, event, new Date(time), later, row.provider_id]);
          if (state === 'delivered') report.delivered++; if (state === 'blocked') report.blocked++; continue;
        }
        if (row.state !== 'ready') { report.uncertain++; continue; }
        const to = primaryEmail(await getUser(row.user_id));
        if (!to) throw Error('Verified primary address unavailable');
        // HQ test accounts (hq-member-NN@techphase.app) have no mailbox: a receipt to them bounces and the job then fails every run
        // until someone reviews it (Dec 9: a test purchase caused crash mails every 10 minutes). Close those receipts without sending.
        if (HQ_TEST_ADDRESS.test(to)) { await pool.query(`UPDATE ${S}.member_receipts SET state='closed' WHERE order_id=$1 AND state='ready'`, [row.order_id]); report.closed++; continue; }
        const recipientHash = hash(to), fromHash = hash(provider.from);
        const suppressed = await pool.query(`SELECT 1 FROM ${S}.member_receipts WHERE recipient_hash=$1 AND last_event IN ('bounced','complained','suppressed')
          UNION ALL SELECT 1 FROM ${S}.guest_receipts WHERE recipient_hash=$1 AND last_event IN ('bounced','complained','suppressed') LIMIT 1`, [recipientHash]);
        if (suppressed.rows.length) { await pool.query(`UPDATE ${S}.member_receipts SET state='blocked' WHERE order_id=$1 AND state='ready'`, [row.order_id]); report.blocked++; continue; }
        const mail = memberReceiptMail(row, origin);
        // Durable compare-and-set BEFORE sending: workers cannot both send this order.
        const claim = await pool.query(`UPDATE ${S}.member_receipts r SET state='attempting',recipient_hash=$2,from_hash=$3,attempts=attempts+1,checked_at=$4,next_check_at=$5
          WHERE order_id=$1 AND state='ready' AND EXISTS(SELECT 1 FROM ${S}.orders o WHERE o.id=r.order_id AND o.state='paid' AND o.guest_id IS NULL AND o.user_id=$6)
          RETURNING order_id`, [row.order_id, recipientHash, fromHash, new Date(time), later, row.user_id]);
        if (!claim.rows.length) continue;
        try {
          const id = await provider.send(row.order_id, to, mail);
          const bound = await pool.query(`UPDATE ${S}.member_receipts SET provider_id=$2,state='accepted' WHERE order_id=$1 AND state='attempting' AND provider_id IS NULL RETURNING order_id`, [row.order_id, id]);
          if (!bound.rows.length) throw Error('Receipt not recorded');
          report.accepted++;
        } catch {
          await pool.query(`UPDATE ${S}.member_receipts SET state='uncertain' WHERE order_id=$1 AND state='attempting' AND provider_id IS NULL`, [row.order_id]); report.uncertain++;
        }
      } catch {
        // Failures before the send (Clerk or Resend status unreachable) are retried on later runs; a few, then review.
        await pool.query(`UPDATE ${S}.member_receipts SET next_check_at=$2,attempts=attempts+1,state=CASE WHEN attempts>=11 AND state='ready' THEN 'blocked' ELSE state END WHERE order_id=$1`, [row.order_id, later]);
        report.errors++;
      }
    }
    const unresolved = await pool.query(`SELECT count(*)::int AS n FROM ${S}.member_receipts WHERE state IN ('uncertain','blocked')`);
    return { ...report, needsReview: unresolved.rows[0].n };
  };
}
