import { createHash } from 'node:crypto';
import { periodOfMinor } from './paypal.mjs';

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

const SIGNUP_TAG = 'techphase_pro_signup', CARD_TAG = 'techphase_card_payment', TAGS = new Set([SIGNUP_TAG, CARD_TAG]);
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
    const rows = (await pool.query(`SELECT m.*,s.user_id,p.currency,p.minor,p.paid_at FROM ${S}.signup_mails m
      JOIN ${S}.subscriptions s ON s.id=m.subscription_id JOIN ${S}.payments p ON p.transaction_id=m.transaction_id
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
