import { createHash } from 'node:crypto';
import { periodOfMinor } from './paypal.mjs';
import { bankRenewal } from './pro-renewal.mjs';

// Tech Phase PRO signup confirmation (owner, Dec 5): one email from Tech Phase when a member's first PRO payment is recorded,
// monthly or yearly, card (ROBOT PAYMENT) or PayPal. ROBOT PAYMENT and PayPal send their own payment notices; this is ours.
// Queue: <schema>.signup_mails (db/tech-phase/015_signup_mail.sql), one row per subscription, written by the database when
// the subscription's first payment row is inserted, so a repeated kickback or webhook can never queue a second email.
// The address is the member's verified Clerk primary address, read at send time and never stored (only its hash).
// Off unless TECH_PHASE_SIGNUP_MAIL_ENABLED is exactly "true" (live-runtime.mjs).
const hash = s => createHash('sha256').update(s).digest('hex');
const email = s => typeof s === 'string' && s.length <= 254 && /^[A-Za-z0-9.!#$%&'*+/=?^_`{|}~-]+@[A-Za-z0-9.-]+\.[A-Za-z]{2,}$/.test(s);
const uuid = s => typeof s === 'string' && /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/.test(s);
const bad = new Set(['bounced', 'complained', 'failed', 'suppressed']);
const events = new Set(['sent', 'delivered', 'delivery_delayed', ...bad]);
export const SIGNUP_MAIL_WINDOW = 7 * 86400000;
const JST = 9 * 3600000;
const MONTHS = ['January','February','March','April','May','June','July','August','September','October','November','December'];
const day = (iso, en) => { const d = new Date(Date.parse(iso) + JST);
  return en ? `${MONTHS[d.getUTCMonth()]} ${d.getUTCDate()}, ${d.getUTCFullYear()}` : `${d.getUTCFullYear()}年${d.getUTCMonth() + 1}月${d.getUTCDate()}日`; };

/** The email. Yen payments get Japanese, dollar payments English (a subscription keeps no page language). */
export function signupMail(row, origin) {
  const u = new URL(origin);
  if (u.protocol !== 'https:' || u.origin !== origin || u.username || u.password) throw Error('Public origin required');
  const en = row.currency === 'USD', year = periodOfMinor(row.currency, row.minor) === 'year', card = /^RP\d+$/.test(row.transaction_id);
  // PRO yearly by bank transfer (owner, Dec 11; transaction RB<gid>): sent once the money is confirmed. One year, no automatic renewal:
  // the mail says the last day and 自動更新：なし, and points to the account page only for checking (nothing to cancel).
  if (!en && /^RB\d+$/.test(row.transaction_id) && year && typeof row.period_end === 'string') return { subject: 'Tech Phase PROのお申し込みありがとうございます', text:
    `Tech Phase PROにお申し込みいただき、ありがとうございます。お振り込みを確認しました。今日からPROのすべての機能を使えます。\n\n` +
    `プラン：Tech Phase PRO 年額\n金額：${row.minor.toLocaleString('en-US')}円 税込\nお支払い：銀行振込\n入金確認日：${day(row.paid_at, false)}\n` +
    `有効期限：${day(new Date(Date.parse(row.period_end) - 1).toISOString(), false)}まで\n自動更新：なし\n\n` +
    `自動で更新されることはありません。契約の確認は、アカウント画面からできます。\n${origin}/research/account/billing` };
  const amount = row.currency === 'JPY' ? (en ? `¥${row.minor.toLocaleString('en-US')} tax incl.` : `${row.minor.toLocaleString('en-US')}円 税込`)
    : `$${Number.isInteger(row.minor / 100) ? row.minor / 100 : (row.minor / 100).toFixed(2)}`;
  const link = `${origin}/research/account/billing${en ? '?lang=en' : ''}`;
  if (en) return { subject: 'Thank you for joining Tech Phase PRO', text:
    `Thank you for joining Tech Phase PRO. You now have access to all PRO features.\n\n` +
    `Plan: Tech Phase PRO ${year ? 'yearly' : 'monthly'}\nAmount: ${amount}\nPayment method: ${card ? 'Card' : 'PayPal'}\nPayment date: ${day(row.paid_at, true)}\n\n` +
    `You can view or cancel your plan on your account page.\n${link}` };
  return { subject: 'Tech Phase PROのお申し込みありがとうございます', text:
    `Tech Phase PROにお申し込みいただき、ありがとうございます。今日からPROのすべての機能を使えます。\n\n` +
    `プラン：Tech Phase PRO ${year ? '年額' : '月額'}\n金額：${amount}\nお支払い：${card ? 'カード' : 'PayPal'}\n決済日：${day(row.paid_at, false)}\n\n` +
    `契約の確認や解約は、アカウント画面からできます。\n${link}` };
}

/** Verified primary address from Clerk's Backend API user object (GET /v1/users/{id}). */
export function clerkPrimaryEmail(user) {
  const e = user?.email_addresses?.find(x => x.id === user.primary_email_address_id && x.verification?.status === 'verified');
  return email(e?.email_address) ? e.email_address : null;
}
/** Fixed Clerk Backend API read: one user by id. The secret never leaves the Authorization header. */
export function clerkUsers({ secretKey }, request = fetch) {
  if (typeof secretKey !== 'string' || !secretKey.startsWith('sk_live_')) throw Error('Signup mail unavailable');
  return async id => {
    if (!/^user_[A-Za-z0-9]{1,128}$/.test(id)) throw Error('Invalid member');
    const response = await request(`https://api.clerk.com/v1/users/${id}`, { cache: 'no-store', redirect: 'error', signal: AbortSignal.timeout(10000),
      headers: { Authorization: `Bearer ${secretKey}` } });
    if (!response.ok) { await response.body?.cancel(); throw Error('Member unavailable'); }
    return response.json();
  };
}
/** Fixed Resend API, as the RESOLUTE receipts (services/resolute-api/payments/receipt-mail.mjs). The subscription id is the idempotency key. */
export function signupMailProvider({ apiKey, from }, request = fetch) {
  if (!/^re_[A-Za-z0-9_-]{10,200}$/.test(apiKey ?? '') || !email(from)) throw Error('Signup mail unavailable');
  async function api(path, body, key) {
    const response = await request('https://api.resend.com' + path, { method: body ? 'POST' : 'GET', cache: 'no-store', redirect: 'error', signal: AbortSignal.timeout(15000),
      headers: { Authorization: 'Bearer ' + apiKey, 'Content-Type': 'application/json', ...(key ? { 'Idempotency-Key': key } : {}) }, ...(body ? { body: JSON.stringify(body) } : {}) });
    if (!response.ok) { await response.body?.cancel(); throw Error('Signup mail unavailable'); }
    return response.json();
  }
  return { from,
    // tag: which mail (the signup by default; techphase_card_payment for the card payment emails). The id is the row's own uuid
    // and, with the tag, the Resend idempotency key.
    async send(id, to, mail, tag = SIGNUP_TAG) {
      if (!uuid(id) || !email(to) || !TAGS.has(tag)) throw Error('Invalid signup mail');
      const data = await api('/emails', { from, to: [to], subject: mail.subject, text: mail.text, tags: [{ name: tag, value: id }] }, tag.replaceAll('_', '-') + '-' + id);
      if (!uuid(data?.id)) throw Error('Invalid signup mail');
      return data.id;
    },
    async inspect(row, tag = SIGNUP_TAG, id = row.subscription_id) {
      const data = await api('/emails/' + row.provider_id);
      if (data?.id !== row.provider_id || hash(data.from ?? '') !== row.from_hash || !Array.isArray(data.to) || data.to.length !== 1 || hash(data.to[0]) !== row.recipient_hash ||
        !Array.isArray(data.tags) || !data.tags.some(t => t.name === tag && t.value === id)) throw Error('Signup mail mismatch');
      return events.has(data.last_event) ? data.last_event : 'unknown';
    },
  };
}

const SIGNUP_TAG = 'techphase_pro_signup', CARD_TAG = 'techphase_card_payment', BANK_NOTICE_TAG = 'techphase_pro_bank_notice', RENEWAL_TAG = 'techphase_pro_renewal';
// techphase_pro_guest: the guest buyer's mail with the claim link (guest.mjs guestMailWorker, owner Dec 12).
const TAGS = new Set([SIGNUP_TAG, CARD_TAG, BANK_NOTICE_TAG, RENEWAL_TAG, 'techphase_pro_guest']);
const member = id => typeof id === 'string' && /^user_[A-Za-z0-9]{1,128}$/.test(id) && !id.startsWith('user_erased');
/**
 * HQ's test accounts get no email (owner, Dec 6: three signup emails to HQ test members bounced and stayed in needsReview).
 * A fixed list, not ROBOT_PAYMENT_TESTER_IDS: that list also holds the owner's own test account, which must keep receiving the
 * purchase emails. Their mails are closed unsent, so they never count as blocked or needsReview. Everyone else is emailed.
 */
export const HQ_TEST_IDS = Object.freeze([
  'user_3Ml5gAiMzyr1GsYSq7BMzSqErb3', // HQ audit account (lib/membership/entitlements.ts HQ_AUDIT_ACCOUNT_ID)
  'user_3N4v7S8twEtEuE57YgsDxNqTKC6', 'user_3N4v7at226WGwdX29tofRfpdDzY', 'user_3N4v7dnLAfioJImzSkyzxXKMkOi',
  'user_3N4v7ZvMK2sGnh8mvG00G1W3pI4', 'user_3N4v7hRMEAbWz3lKXbi6zftLTAr', // HQ test members (hq-test-member-job, Dec 6)
]);
const hqTest = id => HQ_TEST_IDS.includes(id);
/**
 * One run. Exactly once: claimed (ready → attempting, compare-and-set) before the send; an answer lost after the send
 * stays 'uncertain' for review and is never sent again automatically.
 */
export function signupMailWorker({ pool, mode = 'live', provider, getUser, origin, enabled = false, now = Date.now }) {
  if (!['sandbox', 'live'].includes(mode)) throw Error('BILLING_DISABLED');
  const S = `tech_phase_billing_${mode}`;
  return async () => {
    const report = { enabled, accepted: 0, delivered: 0, uncertain: 0, blocked: 0, closed: 0, errors: 0 };
    if (!enabled) return report;
    const time = now(), later = new Date(time + 10 * 60000);
    await pool.query(`UPDATE ${S}.signup_mails SET state='uncertain' WHERE state='attempting' AND checked_at<$1 AND provider_id IS NULL`, [new Date(time - 10 * 60000)]);
    const rows = (await pool.query(`SELECT m.*,s.user_id,p.currency,p.minor,p.paid_at,g.period_end FROM ${S}.signup_mails m
      JOIN ${S}.subscriptions s ON s.id=m.subscription_id JOIN ${S}.payments p ON p.transaction_id=m.transaction_id
      LEFT JOIN ${S}.periods g ON g.transaction_id=m.transaction_id
      WHERE m.state IN ('ready','accepted','attempting') AND m.next_check_at<=$1 ORDER BY m.created_at LIMIT 10`, [new Date(time)])).rows;
    for (const raw of rows) {
      const row = Object.fromEntries(Object.entries(raw).map(([k, v]) => [k, v instanceof Date ? v.toISOString() : v]));
      try {
        if (row.state === 'ready' && (!member(row.user_id) || hqTest(row.user_id) || time >= Date.parse(row.paid_at) + SIGNUP_MAIL_WINDOW)) {
          await pool.query(`UPDATE ${S}.signup_mails SET state='closed' WHERE subscription_id=$1 AND state='ready'`, [row.subscription_id]);
          report.closed++; continue;
        }
        if (row.provider_id) {
          const event = await provider.inspect(row), state = bad.has(event) ? 'blocked' : event === 'delivered' ? 'delivered' : 'accepted';
          await pool.query(`UPDATE ${S}.signup_mails SET state=$2,last_event=$3,checked_at=$4,next_check_at=$5 WHERE subscription_id=$1 AND state IN ('accepted','attempting') AND provider_id=$6`,
            [row.subscription_id, state, event, new Date(time), later, row.provider_id]);
          if (state === 'delivered') report.delivered++; if (state === 'blocked') report.blocked++; continue;
        }
        if (row.state !== 'ready') { report.uncertain++; continue; }
        const to = clerkPrimaryEmail(await getUser(row.user_id));
        if (!to) throw Error('Verified primary address unavailable');
        const recipientHash = hash(to), fromHash = hash(provider.from);
        const suppressed = await pool.query(`SELECT 1 FROM ${S}.signup_mails WHERE recipient_hash=$1 AND last_event IN ('bounced','complained','suppressed') LIMIT 1`, [recipientHash]);
        if (suppressed.rows.length) { await pool.query(`UPDATE ${S}.signup_mails SET state='blocked' WHERE subscription_id=$1 AND state='ready'`, [row.subscription_id]); report.blocked++; continue; }
        const mail = signupMail(row, origin);
        const claim = await pool.query(`UPDATE ${S}.signup_mails m SET state='attempting',recipient_hash=$2,from_hash=$3,attempts=attempts+1,checked_at=$4,next_check_at=$5
          WHERE subscription_id=$1 AND state='ready' AND EXISTS(SELECT 1 FROM ${S}.subscriptions s WHERE s.id=m.subscription_id AND s.user_id=$6) RETURNING subscription_id`,
          [row.subscription_id, recipientHash, fromHash, new Date(time), later, row.user_id]);
        if (!claim.rows.length) continue;
        try {
          const id = await provider.send(row.subscription_id, to, mail);
          const bound = await pool.query(`UPDATE ${S}.signup_mails SET provider_id=$2,state='accepted' WHERE subscription_id=$1 AND state='attempting' AND provider_id IS NULL RETURNING subscription_id`, [row.subscription_id, id]);
          if (!bound.rows.length) throw Error('Signup mail not recorded');
          report.accepted++;
        } catch {
          await pool.query(`UPDATE ${S}.signup_mails SET state='uncertain' WHERE subscription_id=$1 AND state='attempting' AND provider_id IS NULL`, [row.subscription_id]); report.uncertain++;
        }
      } catch {
        await pool.query(`UPDATE ${S}.signup_mails SET next_check_at=$2,attempts=attempts+1,state=CASE WHEN attempts>=11 AND state='ready' THEN 'blocked' ELSE state END WHERE subscription_id=$1`, [row.subscription_id, later]);
        report.errors++;
      }
    }
    const unresolved = await pool.query(`SELECT count(*)::int AS n FROM ${S}.signup_mails WHERE state IN ('uncertain','blocked')`);
    return { ...report, needsReview: unresolved.rows[0].n };
  };
}

// ---- Card payment emails (owner, Dec 5), Tech Phase PRO paid by ROBOT PAYMENT. Queue: <schema>.card_payment_mails
// (db/tech-phase/016_card_payment_mails.sql), one row per failure / final-failure kickback, written by the database.
// failed: the automatic charge failed and ROBOT PAYMENT retries about 7 days later; PRO stays meanwhile (store.mjs grace()).
// stopped: the retry failed too; billing stopped and the member is FREE again.
/** Where the card is changed: お支払いと履歴, whose 「変更」 opens ROBOT PAYMENT's card-change form with the two numbers it asks for. */
export const CARD_CHANGE_PATH = '/research/account/billing';
export const SIGNUP_AGAIN_PATH = '/research/pro';
export function cardPaymentMail(kind, language, origin) {
  const u = new URL(origin);
  if (u.protocol !== 'https:' || u.origin !== origin || u.username || u.password) throw Error('Public origin required');
  const en = language === 'en', q = en ? '?lang=en' : '';
  if (kind === 'failed') return en
    ? { subject: 'Your card payment did not go through', text: `Your card payment didn't go through. Please use a different card.\n\nUpdate your payment card here:\n${origin}${CARD_CHANGE_PATH}${q}` }
    : { subject: 'カードのお支払いができませんでした', text: `カードのお支払いができませんでした。カードを変更してください。\n\nカードの変更はこちらから\n${origin}${CARD_CHANGE_PATH}` };
  if (kind === 'stopped') return en
    ? { subject: 'Your Tech Phase PRO access has ended', text: `We couldn't process your payment, so your PRO access has ended.\n\nTo subscribe again:\n${origin}${SIGNUP_AGAIN_PATH}${q}` }
    : { subject: 'Tech Phase PROを停止しました', text: `お支払いができなかったため、PROを停止しました。\n\nもう一度申し込む場合はこちらから\n${origin}${SIGNUP_AGAIN_PATH}` };
  throw Error('Unknown card payment mail');
}
/**
 * One run, same rules as the signup email: claimed before the send, an answer lost after the send is never resent. A mail whose
 * moment has passed is closed unsent: the failure email once the notice is gone (card changed and paid), the stop email if the
 * contract is no longer stopped after a failure.
 */
export function cardPaymentMailWorker({ pool, mode = 'live', provider, getUser, origin, enabled = false, now = Date.now }) {
  if (!['sandbox', 'live'].includes(mode)) throw Error('BILLING_DISABLED');
  const S = `tech_phase_billing_${mode}`;
  return async () => {
    const report = { enabled, accepted: 0, delivered: 0, uncertain: 0, blocked: 0, closed: 0, errors: 0 };
    if (!enabled) return report;
    const time = now(), later = new Date(time + 10 * 60000);
    await pool.query(`UPDATE ${S}.card_payment_mails SET state='uncertain' WHERE state='attempting' AND checked_at<$1 AND provider_id IS NULL`, [new Date(time - 10 * 60000)]);
    const rows = (await pool.query(`SELECT m.*,s.user_id,s.currency,s.state AS sub_state,s.card_notice FROM ${S}.card_payment_mails m
      JOIN ${S}.subscriptions s ON s.id=m.subscription_id
      WHERE m.state IN ('ready','accepted','attempting') AND m.next_check_at<=$1 ORDER BY m.created_at LIMIT 10`, [new Date(time)])).rows;
    for (const raw of rows) {
      const row = Object.fromEntries(Object.entries(raw).map(([k, v]) => [k, v instanceof Date ? v.toISOString() : v]));
      try {
        const current = row.kind === 'failed' ? row.sub_state === 'suspended' && row.card_notice === 'retrying'
          : row.sub_state === 'cancelled' && row.card_notice === 'stopped-after-failure';
        if (row.state === 'ready' && (!current || !member(row.user_id) || hqTest(row.user_id) || time >= Date.parse(row.created_at) + SIGNUP_MAIL_WINDOW)) {
          await pool.query(`UPDATE ${S}.card_payment_mails SET state='closed' WHERE event_id=$1 AND state='ready'`, [row.event_id]);
          report.closed++; continue;
        }
        if (row.provider_id) {
          const event = await provider.inspect(row, CARD_TAG, row.mail_id), state = bad.has(event) ? 'blocked' : event === 'delivered' ? 'delivered' : 'accepted';
          await pool.query(`UPDATE ${S}.card_payment_mails SET state=$2,last_event=$3,checked_at=$4,next_check_at=$5 WHERE event_id=$1 AND state IN ('accepted','attempting') AND provider_id=$6`,
            [row.event_id, state, event, new Date(time), later, row.provider_id]);
          if (state === 'delivered') report.delivered++; if (state === 'blocked') report.blocked++; continue;
        }
        if (row.state !== 'ready') { report.uncertain++; continue; }
        const to = clerkPrimaryEmail(await getUser(row.user_id));
        if (!to) throw Error('Verified primary address unavailable');
        const recipientHash = hash(to), fromHash = hash(provider.from);
        // Same language rule as the signup email: yen in Japanese, dollars in English (card payments are always yen).
        const mail = cardPaymentMail(row.kind, row.currency === 'USD' ? 'en' : 'ja', origin);
        const claim = await pool.query(`UPDATE ${S}.card_payment_mails m SET state='attempting',recipient_hash=$2,from_hash=$3,attempts=attempts+1,checked_at=$4,next_check_at=$5
          WHERE event_id=$1 AND state='ready' AND EXISTS(SELECT 1 FROM ${S}.subscriptions s WHERE s.id=m.subscription_id AND s.user_id=$6) RETURNING event_id`,
          [row.event_id, recipientHash, fromHash, new Date(time), later, row.user_id]);
        if (!claim.rows.length) continue;
        try {
          const id = await provider.send(row.mail_id, to, mail, CARD_TAG);
          const bound = await pool.query(`UPDATE ${S}.card_payment_mails SET provider_id=$2,state='accepted' WHERE event_id=$1 AND state='attempting' AND provider_id IS NULL RETURNING event_id`, [row.event_id, id]);
          if (!bound.rows.length) throw Error('Card payment mail not recorded');
          report.accepted++;
        } catch {
          await pool.query(`UPDATE ${S}.card_payment_mails SET state='uncertain' WHERE event_id=$1 AND state='attempting' AND provider_id IS NULL`, [row.event_id]); report.uncertain++;
        }
      } catch {
        await pool.query(`UPDATE ${S}.card_payment_mails SET next_check_at=$2,attempts=attempts+1,state=CASE WHEN attempts>=11 AND state='ready' THEN 'blocked' ELSE state END WHERE event_id=$1`, [row.event_id, later]);
        report.errors++;
      }
    }
    const unresolved = await pool.query(`SELECT count(*)::int AS n FROM ${S}.card_payment_mails WHERE state IN ('uncertain','blocked')`);
    return { ...report, needsReview: unresolved.rows[0].n };
  };
}

// ---- 「お振り込みは不要になりました」 for Tech Phase PRO (owner, Dec 11; the same mail as RESOLUTE's, resolute-bank-1209 §3-3). A member
// whose PRO bank order still waited for money got PRO another way (card or PayPal): the database cancelled the bank order in the same
// transaction as that payment (db/tech-phase/018 trigger) and set notice_state='ready' when ROBOT PAYMENT had already mailed the
// account. One mail, once, with the same exactly-once rules as the signup mail. ROBOT PAYMENT's own order cannot be cancelled from
// here; a transfer made anyway is reported by ROBOT PAYMENT, granted after the current PRO ends and flagged for the owner.
export function proBankNoticeMail(order, origin) {
  const u = new URL(origin);
  if (u.protocol !== 'https:' || u.origin !== origin || u.username || u.password) throw Error('Public origin required');
  return { subject: 'お振り込みは不要になりました', text:
    'お振り込みは不要になりました\n\n' +
    'Tech Phase PROのお支払いが別の方法で完了したため、銀行振込のご注文は取り消しました。こちらのご注文へのお振り込みは不要です。\n\n' +
    `注文番号：${order.id}\n\nTech Phase PROはこちらから\n${origin}/research/account` };
}
export function proBankNoticeWorker({ pool, mode = 'live', provider, getUser, origin, enabled = false, now = Date.now }) {
  if (!['sandbox', 'live'].includes(mode)) throw Error('BILLING_DISABLED');
  const S = `tech_phase_billing_${mode}`;
  return async () => {
    const report = { enabled, accepted: 0, delivered: 0, uncertain: 0, blocked: 0, closed: 0, errors: 0 };
    if (!enabled) return report;
    const ready = await pool.query('SELECT to_regclass($1) IS NOT NULL AS ok', [`${S}.bank_orders`]);
    if (ready.rows[0]?.ok !== true) return { ...report, applied: false };
    const time = now(), later = new Date(time + 10 * 60000);
    await pool.query(`UPDATE ${S}.bank_orders SET notice_state='uncertain' WHERE notice_state='attempting' AND notice_checked_at<$1 AND notice_provider_id IS NULL`, [new Date(time - 10 * 60000)]);
    const rows = (await pool.query(`SELECT id,user_id,state,notice_state,notice_provider_id,notice_recipient_hash,notice_from_hash FROM ${S}.bank_orders
      WHERE notice_state IN ('ready','accepted','attempting') AND notice_next_check_at<=$1 ORDER BY cancelled_at NULLS LAST,id LIMIT 10`, [new Date(time)])).rows;
    for (const row of rows) {
      try {
        if (row.notice_state === 'ready' && (row.state !== 'cancelled' || !member(row.user_id) || hqTest(row.user_id))) {
          await pool.query(`UPDATE ${S}.bank_orders SET notice_state='closed' WHERE id=$1 AND notice_state='ready'`, [row.id]); report.closed++; continue;
        }
        if (row.notice_provider_id) {
          const event = await provider.inspect({ provider_id: row.notice_provider_id, from_hash: row.notice_from_hash, recipient_hash: row.notice_recipient_hash }, BANK_NOTICE_TAG, row.id);
          const state = bad.has(event) ? 'blocked' : event === 'delivered' ? 'delivered' : 'accepted';
          await pool.query(`UPDATE ${S}.bank_orders SET notice_state=$2,notice_last_event=$3,notice_checked_at=$4,notice_next_check_at=$5
            WHERE id=$1 AND notice_state IN ('accepted','attempting') AND notice_provider_id=$6`, [row.id, state, event, new Date(time), later, row.notice_provider_id]);
          if (state === 'delivered') report.delivered++; if (state === 'blocked') report.blocked++; continue;
        }
        if (row.notice_state !== 'ready') { report.uncertain++; continue; }
        const to = clerkPrimaryEmail(await getUser(row.user_id));
        if (!to) throw Error('Verified primary address unavailable');
        const recipientHash = hash(to), fromHash = hash(provider.from);
        const suppressed = await pool.query(`SELECT 1 FROM ${S}.signup_mails WHERE recipient_hash=$1 AND last_event IN ('bounced','complained','suppressed') LIMIT 1`, [recipientHash]);
        if (suppressed.rows.length) { await pool.query(`UPDATE ${S}.bank_orders SET notice_state='blocked' WHERE id=$1 AND notice_state='ready'`, [row.id]); report.blocked++; continue; }
        const mail = proBankNoticeMail(row, origin);
        const claim = await pool.query(`UPDATE ${S}.bank_orders SET notice_state='attempting',notice_recipient_hash=$2,notice_from_hash=$3,notice_attempts=notice_attempts+1,
          notice_checked_at=$4,notice_next_check_at=$5 WHERE id=$1 AND notice_state='ready' AND state='cancelled' AND user_id=$6 RETURNING id`,
          [row.id, recipientHash, fromHash, new Date(time), later, row.user_id]);
        if (!claim.rows.length) continue;
        try {
          const id = await provider.send(row.id, to, mail, BANK_NOTICE_TAG);
          const bound = await pool.query(`UPDATE ${S}.bank_orders SET notice_provider_id=$2,notice_state='accepted' WHERE id=$1 AND notice_state='attempting' AND notice_provider_id IS NULL RETURNING id`, [row.id, id]);
          if (!bound.rows.length) throw Error('Notice not recorded');
          report.accepted++;
        } catch {
          await pool.query(`UPDATE ${S}.bank_orders SET notice_state='uncertain' WHERE id=$1 AND notice_state='attempting' AND notice_provider_id IS NULL`, [row.id]); report.uncertain++;
        }
      } catch {
        await pool.query(`UPDATE ${S}.bank_orders SET notice_next_check_at=$2,notice_attempts=notice_attempts+1,
          notice_state=CASE WHEN notice_attempts>=11 AND notice_state='ready' THEN 'blocked' ELSE notice_state END WHERE id=$1`, [row.id, later]);
        report.errors++;
      }
    }
    const unresolved = await pool.query(`SELECT count(*)::int AS n FROM ${S}.bank_orders WHERE notice_state IN ('uncertain','blocked')`);
    return { ...report, needsReview: unresolved.rows[0].n };
  };
}

// ---- Renewal reminders for PRO yearly paid by bank transfer (owner, Dec 11). A bank-paid year never renews by itself, so about 30 days
// and about 7 days before it ends the member gets one email each, pointing to 「PROを続ける（年額 ¥29,800）」 on the account page.
// Queue: <schema>.pro_renewal_mails (db/tech-phase/019), one row per bank-paid subscription and kind (unique), queued here by the same
// runner that sends the other PRO emails (server.mjs, every few minutes) and sent with the same exactly-once rules. A reminder is only
// for a member still due (pro-renewal.mjs: latest payment is that bank-paid year, its access ends within the window and has not
// ended): once they renewed (any way), the access lapsed, or the 7-day point came first, a queued reminder is closed unsent. HQ test
// accounts and erased members get none.
export const RENEWAL_REMINDERS = Object.freeze([{ kind: '7d', within: 7 * 86400000 }, { kind: '30d', within: 30 * 86400000 }]);
/** Which reminder is due for an access ending at `until` (ISO), or null: '7d' within 7 days, '30d' within 30 days, nothing after the end. */
export function renewalReminderKind(until, now) {
  const left = Date.parse(until) - now;
  if (!Number.isFinite(left) || left <= 0) return null;
  return RENEWAL_REMINDERS.find(r => left <= r.within)?.kind ?? null;
}
export function proRenewalMail(kind, accessUntil, origin) {
  const u = new URL(origin);
  if (u.protocol !== 'https:' || u.origin !== origin || u.username || u.password) throw Error('Public origin required');
  if (!['30d', '7d'].includes(kind)) throw Error('Unknown renewal mail');
  const last = day(new Date(Date.parse(accessUntil) - 1).toISOString(), false);
  return { subject: kind === '7d' ? 'Tech Phase PROの有効期限まであと7日です' : 'Tech Phase PROの有効期限が近づいています', text:
    `銀行振込でお支払いいただいたTech Phase PRO 年額の有効期限は、${last}までです。自動更新はありません。\n\n` +
    `続けてご利用いただく場合は、アカウント画面の「PROを続ける（年額 ¥29,800）」からお申し込みください。銀行振込のほか、カードやPayPalでもお支払いいただけます。カードとPayPalは毎年の自動更新になります。\n\n` +
    `有効期限の前にお支払いいただいた場合も、残りの日数はそのままで、新しい1年は今の有効期限から始まります。\n\n` +
    `アカウント画面はこちら\n${origin}/research/account` };
}
export function proRenewalMailWorker({ pool, mode = 'live', provider, getUser, origin, enabled = false, now = Date.now }) {
  if (!['sandbox', 'live'].includes(mode)) throw Error('BILLING_DISABLED');
  const S = `tech_phase_billing_${mode}`;
  /** Still due: the same bank-paid subscription is the member's latest payment, the window is open and the access ends at the same time. */
  const due = async (userId, subscriptionId, time) => {
    const r = await bankRenewal(pool, mode, userId, time);
    return r.open && r.subscriptionId === subscriptionId && r.accessUntil !== null && Date.parse(r.accessUntil) > time ? r.accessUntil : null;
  };
  return async () => {
    const report = { enabled, queued: 0, accepted: 0, delivered: 0, uncertain: 0, blocked: 0, closed: 0, errors: 0 };
    if (!enabled) return report;
    const ready = await pool.query('SELECT to_regclass($1) IS NOT NULL AS ok', [`${S}.pro_renewal_mails`]);
    if (ready.rows[0]?.ok !== true) return { ...report, applied: false };
    const time = now(), later = new Date(time + 10 * 60000);
    // Queue: members whose latest payment is a bank-paid year with access ending within 30 days (the exact end is re-read per member).
    const candidates = (await pool.query(`WITH latest AS (
        SELECT DISTINCT ON (s.user_id) s.user_id,s.id,coalesce(to_jsonb(s)->>'provider','paypal') AS provider
        FROM ${S}.payments p JOIN ${S}.subscriptions s ON s.id=p.subscription_id ORDER BY s.user_id,p.paid_at DESC,p.transaction_id DESC)
      SELECT l.user_id,l.id FROM latest l WHERE l.provider='robotpayment-bank'
        AND EXISTS (SELECT 1 FROM ${S}.entitlement_periods e WHERE e.user_id=l.user_id AND e.period_end>$1 AND e.period_end<=$1+interval '30 days')
      ORDER BY l.id LIMIT 200`, [new Date(time)])).rows;
    for (const c of candidates) {
      try {
        if (!member(c.user_id) || hqTest(c.user_id)) continue;
        const until = await due(c.user_id, c.id, time), kind = until && renewalReminderKind(until, time);
        if (!kind) continue;
        const added = await pool.query(`INSERT INTO ${S}.pro_renewal_mails(subscription_id,kind,access_until,next_check_at) VALUES ($1,$2,$3,$4) ON CONFLICT (subscription_id,kind) DO NOTHING RETURNING mail_id`,
          [c.id, kind, new Date(until), new Date(time)]);
        report.queued += added.rows.length;
        // The 7-day point came before the 30-day reminder went out: only the 7-day one is sent.
        if (kind === '7d') report.closed += (await pool.query(`UPDATE ${S}.pro_renewal_mails SET state='closed' WHERE subscription_id=$1 AND kind='30d' AND state='ready' RETURNING mail_id`, [c.id])).rows.length;
      } catch { report.errors++; }
    }
    await pool.query(`UPDATE ${S}.pro_renewal_mails SET state='uncertain' WHERE state='attempting' AND checked_at<$1 AND provider_id IS NULL`, [new Date(time - 10 * 60000)]);
    const rows = (await pool.query(`SELECT m.*,s.user_id FROM ${S}.pro_renewal_mails m JOIN ${S}.subscriptions s ON s.id=m.subscription_id
      WHERE m.state IN ('ready','accepted','attempting') AND m.next_check_at<=$1 ORDER BY m.created_at LIMIT 10`, [new Date(time)])).rows;
    for (const raw of rows) {
      const row = Object.fromEntries(Object.entries(raw).map(([k, v]) => [k, v instanceof Date ? v.toISOString() : v]));
      try {
        if (row.state === 'ready') {
          const until = member(row.user_id) && !hqTest(row.user_id) ? await due(row.user_id, row.subscription_id, time) : null;
          if (!until || Date.parse(until) !== Date.parse(row.access_until) || renewalReminderKind(until, time) === null) {
            await pool.query(`UPDATE ${S}.pro_renewal_mails SET state='closed' WHERE mail_id=$1 AND state='ready'`, [row.mail_id]);
            report.closed++; continue;
          }
        }
        if (row.provider_id) {
          const event = await provider.inspect(row, RENEWAL_TAG, row.mail_id), state = bad.has(event) ? 'blocked' : event === 'delivered' ? 'delivered' : 'accepted';
          await pool.query(`UPDATE ${S}.pro_renewal_mails SET state=$2,last_event=$3,checked_at=$4,next_check_at=$5 WHERE mail_id=$1 AND state IN ('accepted','attempting') AND provider_id=$6`,
            [row.mail_id, state, event, new Date(time), later, row.provider_id]);
          if (state === 'delivered') report.delivered++; if (state === 'blocked') report.blocked++; continue;
        }
        if (row.state !== 'ready') { report.uncertain++; continue; }
        const to = clerkPrimaryEmail(await getUser(row.user_id));
        if (!to) throw Error('Verified primary address unavailable');
        const recipientHash = hash(to), fromHash = hash(provider.from);
        const suppressed = await pool.query(`SELECT 1 FROM ${S}.signup_mails WHERE recipient_hash=$1 AND last_event IN ('bounced','complained','suppressed') LIMIT 1`, [recipientHash]);
        if (suppressed.rows.length) { await pool.query(`UPDATE ${S}.pro_renewal_mails SET state='blocked' WHERE mail_id=$1 AND state='ready'`, [row.mail_id]); report.blocked++; continue; }
        const mail = proRenewalMail(row.kind, row.access_until, origin);
        const claim = await pool.query(`UPDATE ${S}.pro_renewal_mails m SET state='attempting',recipient_hash=$2,from_hash=$3,attempts=attempts+1,checked_at=$4,next_check_at=$5
          WHERE mail_id=$1 AND state='ready' AND EXISTS(SELECT 1 FROM ${S}.subscriptions s WHERE s.id=m.subscription_id AND s.user_id=$6) RETURNING mail_id`,
          [row.mail_id, recipientHash, fromHash, new Date(time), later, row.user_id]);
        if (!claim.rows.length) continue;
        try {
          const id = await provider.send(row.mail_id, to, mail, RENEWAL_TAG);
          const bound = await pool.query(`UPDATE ${S}.pro_renewal_mails SET provider_id=$2,state='accepted' WHERE mail_id=$1 AND state='attempting' AND provider_id IS NULL RETURNING mail_id`, [row.mail_id, id]);
          if (!bound.rows.length) throw Error('Renewal mail not recorded');
          report.accepted++;
        } catch {
          await pool.query(`UPDATE ${S}.pro_renewal_mails SET state='uncertain' WHERE mail_id=$1 AND state='attempting' AND provider_id IS NULL`, [row.mail_id]); report.uncertain++;
        }
      } catch {
        await pool.query(`UPDATE ${S}.pro_renewal_mails SET next_check_at=$2,attempts=attempts+1,state=CASE WHEN attempts>=11 AND state='ready' THEN 'blocked' ELSE state END WHERE mail_id=$1`, [row.mail_id, later]);
        report.errors++;
      }
    }
    const unresolved = await pool.query(`SELECT count(*)::int AS n FROM ${S}.pro_renewal_mails WHERE state IN ('uncertain','blocked')`);
    return { ...report, needsReview: unresolved.rows[0].n };
  };
}
