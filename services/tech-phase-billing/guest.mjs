import { createHash, randomBytes, randomUUID } from 'node:crypto';
import { periodOfMinor } from './paypal.mjs';
// Tech Phase PRO without logging in (owner order Dec 11-12). Ledger: db/tech-phase/020_pro_guest_buyers.sql.
// A signed-out buyer gets a random browser token (web side, an httpOnly cookie); its sha256 is the guest id under which the buyer's
// PRO contract is held, in the same tables as every member's (subscriptions / payments / periods / bank_orders). A guest id is never
// a Clerk user id, so the site's membership check never sees it: PRO works on the site only once the purchase is claimed.
// Claim: the e-mail (one per paid contract, 「Tech Phase PROのお申し込みありがとうございます」) carries a random link (#fragment, never
// stored: only its sha256). Opening it, then signing in or creating an account, attaches every guest row to that account in one
// transaction. The link is single use (a second account is refused; the same account answers "already claimed"), expires after
// CLAIM_LIFETIME, and is replaced by each new mail (a lost or expired link is re-sent to the same address: guest-resend).
export const CLAIM_LIFETIME = 30 * 86400000;
export const RESEND_INTERVAL = 10 * 60000;
export const isProGuest = id => typeof id === 'string' && /^guest_[a-f0-9]{64}$/.test(id);
const member = id => typeof id === 'string' && /^user_[A-Za-z0-9]{1,128}$/.test(id) && !id.startsWith('user_erased');
const sha = value => createHash('sha256').update(value).digest('hex');
/** The same address rules as the database check (020) and RESOLUTE's guest card buyers (037). */
export function guestEmail(value) {
  if (typeof value !== 'string') return null;
  const v = value.trim();
  return v.length >= 6 && v.length <= 254 && !/[\s<>"(),;:\\]/.test(v) && /^[^@]+@[^@]+\.[A-Za-z]{2,63}$/.test(v)
    && /^[A-Za-z0-9.!#$%&'*+/=?^_`{|}~-]+@[A-Za-z0-9.-]+\.[A-Za-z]{2,}$/.test(v) ? v : null;
}
export const emailKey = address => sha(address.toLowerCase());
/** A claim link token: 32 random bytes, base64url (43 characters). */
export const CLAIM_TOKEN = /^[A-Za-z0-9_-]{43}$/;
const claimHash = token => sha(`tech-phase-pro-claim-v1\n${token}`);

export function guestStore(pool, mode = 'sandbox') {
  if (!['sandbox', 'live'].includes(mode)) throw Error('BILLING_DISABLED');
  const S = `tech_phase_billing_${mode}`;
  async function transaction(work) {
    const client = await pool.connect();
    let discard = false;
    try { await client.query('BEGIN'); const value = await work(client); await client.query('COMMIT'); return value; }
    catch (error) { try { await client.query('ROLLBACK'); } catch { discard = true; } throw error; }
    finally { client.release(discard ? Error('BILLING_TRANSACTION_FAILED') : undefined); }
  }
  const one = async (db, sql, args) => (await db.query(sql, args)).rows[0] ?? null;
  const table = async (db, name) => (await one(db, 'SELECT to_regclass($1) IS NOT NULL AS ok', [`${S}.${name}`]))?.ok === true;
  return {
    /** Whether 020 is applied. Without it every guest purchase is refused (GUEST_DISABLED). */
    async ready() { try { return await table(pool, 'guest_buyers'); } catch { return false; } },
    /** The address typed in the pay sheet (before any payment). Changing it is allowed until the purchase is claimed. */
    async remember(guestId, address, language = 'ja') {
      const email = guestEmail(address);
      if (!isProGuest(guestId) || !email || !['ja', 'en'].includes(language)) throw Error('INVALID_INPUT');
      const row = await one(pool, `INSERT INTO ${S}.guest_buyers(guest_id,email,email_key,language) VALUES ($1,$2,$3,$4)
        ON CONFLICT (guest_id) DO UPDATE SET email=EXCLUDED.email,email_key=EXCLUDED.email_key,language=EXCLUDED.language,updated_at=now()
          WHERE ${S}.guest_buyers.claimed_at IS NULL RETURNING guest_id`, [guestId, email, emailKey(email), language]);
      if (!row) throw Error('GUEST_CLAIMED');
      return { ok: true };
    },
    /** The guest's row, or null. A claimed guest cannot buy again under the same id (the web side gives a new browser token). */
    async buyer(guestId) {
      if (!isProGuest(guestId)) return null;
      return one(pool, `SELECT guest_id,email,language,claimed_at FROM ${S}.guest_buyers WHERE guest_id=$1`, [guestId]);
    },
    /** What the claim page shows for a link (no account needed): the address (to prefill sign-up) and whether it can be claimed now. */
    async preview(token, now = Date.now()) {
      if (typeof token !== 'string' || !CLAIM_TOKEN.test(token)) return { state: 'invalid' };
      const g = await one(pool, `SELECT g.*,EXISTS (SELECT 1 FROM ${S}.payments p JOIN ${S}.subscriptions s ON s.id=p.subscription_id WHERE s.user_id=g.guest_id) AS paid
        FROM ${S}.guest_buyers g WHERE g.claim_hash=$1`, [claimHash(token)]);
      if (!g) return { state: 'invalid' };
      if (g.claimed_at) return { state: 'claimed' };
      if (new Date(g.claim_expires_at).getTime() <= now) return { state: 'expired' };
      return { state: g.paid ? 'ready' : 'waiting', email: g.email, language: g.language };
    },
    /**
     * Attach the guest's PRO to this account. One transaction, the guest row locked: the link must match, be unexpired and unclaimed;
     * the guest must have a recorded payment. The account's own checkouts never attached to a provider are closed; an account
     * that already has a running paid contract while the guest's contract also runs is refused (ALREADY_SUBSCRIBED: two automatic
     * renewals must never run for one account; the owner sorts it out). Then subscriptions and bank orders move to the account, the
     * account's own waiting bank order (if any) is cancelled like any other purchase does, the address is removed and only the
     * claiming account's sha256 is kept. 'claimed' | 'already-claimed'.
     */
    async claim(token, userId, now = Date.now()) {
      if (!member(userId)) throw Error('AUTH_REQUIRED');
      if (typeof token !== 'string' || !CLAIM_TOKEN.test(token)) throw Error('INVALID_CLAIM_LINK');
      return transaction(async db => {
        const g = await one(db, `SELECT * FROM ${S}.guest_buyers WHERE claim_hash=$1 FOR UPDATE`, [claimHash(token)]);
        if (!g) throw Error('INVALID_CLAIM_LINK');
        if (g.claimed_at) { if (g.claimed_by_hash === sha(userId)) return 'already-claimed'; throw Error('INVALID_CLAIM_LINK'); }
        if (new Date(g.claim_expires_at).getTime() <= now) throw Error('CLAIM_EXPIRED');
        // The same per-member lock as a bank order (bank.mjs), so a claim and a purchase by this account never interleave.
        await db.query('SELECT pg_advisory_xact_lock(hashtextextended($1, 0))', [`tech-phase-pro-bank:${userId}`]);
        if (!(await one(db, `SELECT 1 FROM ${S}.payments p JOIN ${S}.subscriptions s ON s.id=p.subscription_id WHERE s.user_id=$1 LIMIT 1`, [g.guest_id])))
          throw Error('CLAIM_NOT_PAID');
        const guestOpen = await one(db, `SELECT id FROM ${S}.subscriptions WHERE user_id=$1 AND state NOT IN ('cancelled','expired') FOR UPDATE`, [g.guest_id]);
        const own = (await db.query(`SELECT s.*,EXISTS (SELECT 1 FROM ${S}.payments p WHERE p.subscription_id=s.id) AS paid
          FROM ${S}.subscriptions s WHERE s.user_id=$1 AND s.state NOT IN ('cancelled','expired') FOR UPDATE`, [userId])).rows;
        for (const sub of own) {
          // Never attached to a provider (no PayPal subscription, no card payment): nothing can be approved or charged on it.
          const unpaid = !sub.paid && sub.state === 'creating' && !sub.paypal_id && !sub.rp_first_gid;
          if (guestOpen && !unpaid) throw Error('ALREADY_SUBSCRIBED');
          // An unpaid checkout of the account (card form left, PayPal never approved) is closed so the guest contract can move in.
          if (guestOpen && unpaid) await db.query(`UPDATE ${S}.subscriptions SET state='expired',updated_at=now() WHERE id=$1`, [sub.id]);
        }
        await db.query(`UPDATE ${S}.subscriptions SET user_id=$2,updated_at=now() WHERE user_id=$1`, [g.guest_id, userId]);
        if (await table(db, 'bank_orders')) {
          // The account's own bank order still waiting for money is no longer needed (PRO is now paid): the same rule as 018's trigger.
          await db.query(`UPDATE ${S}.bank_orders SET state='cancelled',cancel_reason='other-purchase',cancelled_at=now(),updated_at=now(),
            notice_state=CASE WHEN state IN ('pending','underpaid') AND pay_by >= (now() AT TIME ZONE 'Asia/Tokyo')::date THEN 'ready' ELSE 'none' END
            WHERE user_id=$1 AND state IN ('opened','pending','underpaid')`, [userId]);
          await db.query(`UPDATE ${S}.bank_orders SET user_id=$2,updated_at=now() WHERE user_id=$1`, [g.guest_id, userId]);
        }
        await db.query(`UPDATE ${S}.guest_buyers SET email=NULL,claimed_by_hash=$2,claimed_at=$3,updated_at=now() WHERE guest_id=$1`,
          [g.guest_id, sha(userId), new Date(now)]);
        await db.query(`UPDATE ${S}.guest_mails SET state='closed' WHERE guest_id=$1 AND state='ready'`, [g.guest_id]);
        return 'claimed';
      });
    },
    /**
     * A new link for a paid, unclaimed guest with this address (the claim page and the link-expired screen). Queues one 'resend' mail
     * per guest, at most one every RESEND_INTERVAL. The answer never says whether the address bought anything.
     */
    async resend(address, now = Date.now()) {
      const email = guestEmail(address);
      if (!email) throw Error('INVALID_INPUT');
      const rows = (await pool.query(`SELECT g.guest_id,(SELECT s.id FROM ${S}.subscriptions s WHERE s.user_id=g.guest_id
          AND EXISTS (SELECT 1 FROM ${S}.payments p WHERE p.subscription_id=s.id) ORDER BY s.created_at DESC LIMIT 1) AS subscription_id
        FROM ${S}.guest_buyers g WHERE g.email_key=$1 AND g.claimed_at IS NULL LIMIT 5`, [emailKey(email)])).rows;
      let queued = 0;
      for (const r of rows) {
        if (!r.subscription_id) continue;
        const inserted = await pool.query(`INSERT INTO ${S}.guest_mails(mail_id,guest_id,subscription_id,reason,created_at,next_check_at)
          SELECT $1,$2,$3,'resend',$5,$5 WHERE NOT EXISTS (SELECT 1 FROM ${S}.guest_mails WHERE guest_id=$2 AND created_at > $4) RETURNING mail_id`,
          [randomUUID(), r.guest_id, r.subscription_id, new Date(now - RESEND_INTERVAL), new Date(now)]);
        queued += inserted.rows.length;
      }
      return { ok: true, queued };
    },
    /** For the mail runner: a new link for this guest (replaces the previous one). Returns the raw token, never stored. */
    async issueLink(db, guestId, now = Date.now()) {
      const token = randomBytes(32).toString('base64url');
      const row = await one(db, `UPDATE ${S}.guest_buyers SET claim_hash=$2,claim_expires_at=$3,updated_at=now() WHERE guest_id=$1 AND claimed_at IS NULL RETURNING guest_id`,
        [guestId, claimHash(token), new Date(now + CLAIM_LIFETIME)]);
      if (!row) throw Error('GUEST_CLAIMED');
      return token;
    },
  };
}

const JST = 9 * 3600000;
const MONTHS = ['January','February','March','April','May','June','July','August','September','October','November','December'];
const day = (iso, en) => { const d = new Date(Date.parse(iso) + JST);
  return en ? `${MONTHS[d.getUTCMonth()]} ${d.getUTCDate()}, ${d.getUTCFullYear()}` : `${d.getUTCFullYear()}年${d.getUTCMonth() + 1}月${d.getUTCDate()}日`; };
/** The one e-mail to a guest buyer (owner order Dec 12): thanks, what was bought, and the link that attaches PRO to an account. */
export function guestMail(row, token, origin) {
  const u = new URL(origin);
  if (u.protocol !== 'https:' || u.origin !== origin || u.username || u.password) throw Error('Public origin required');
  if (!CLAIM_TOKEN.test(token ?? '')) throw Error('Invalid link');
  const en = row.language === 'en', year = periodOfMinor(row.currency, row.minor) === 'year';
  const method = /^RB\d+$/.test(row.transaction_id ?? '') ? 'bank' : /^RP\d+$/.test(row.transaction_id ?? '') ? 'card' : 'paypal';
  const amount = row.currency === 'JPY' ? (en ? `¥${row.minor.toLocaleString('en-US')} tax incl.` : `${row.minor.toLocaleString('en-US')}円 税込`)
    : `$${Number.isInteger(row.minor / 100) ? row.minor / 100 : (row.minor / 100).toFixed(2)}`;
  // The fragment is never sent in requests, access logs or referrers.
  const link = `${origin}/research/pro/claim${en ? '?lang=en' : ''}#${token}`;
  if (en) return { subject: 'Thank you for joining Tech Phase PRO', text:
    `Thank you for joining Tech Phase PRO.\n\nOne last step: open the link below and sign in, or create an account with this e-mail address. ` +
    `PRO is then added to that account and works across the whole site.\n\n${link}\n\n` +
    `Plan: Tech Phase PRO ${year ? 'yearly' : 'monthly'}\nAmount: ${amount}\nPayment method: ${method === 'card' ? 'Card' : method === 'bank' ? 'Bank transfer' : 'PayPal'}\n` +
    `Payment date: ${day(row.paid_at, true)}\n\nThe link works for 30 days and only once. Keep it private. If it has expired, request a new one on the same page. ` +
    `Please do not purchase again.` };
  return { subject: 'Tech Phase PROのお申し込みありがとうございます', text:
    `Tech Phase PROにお申し込みいただき、ありがとうございます。${method === 'bank' ? 'お振り込みを確認しました。' : ''}\n\n` +
    `最後にひとつだけ、下のリンクを開いて、このメールアドレスでログインまたはアカウントを作成してください。そのアカウントにPROが付き、サイトのすべての機能を使えるようになります。\n\n${link}\n\n` +
    `プラン：Tech Phase PRO ${year ? '年額' : '月額'}\n金額：${amount}\nお支払い：${method === 'card' ? 'カード' : method === 'bank' ? '銀行振込' : 'PayPal'}\n` +
    `${method === 'bank' ? '入金確認日' : '決済日'}：${day(row.paid_at, false)}\n${method === 'bank' ? '自動更新：なし\n' : ''}\n` +
    `リンクの有効期限は30日間で、1回だけ使えます。他の人には共有しないでください。期限が切れた場合は、同じページから新しいリンクを受け取れます。再購入はしないでください。` };
}

/** HQ's test addresses get no mail (the same rule as RESOLUTE's member receipts, services/resolute-api/payments/member-receipt-mail.mjs). */
export const HQ_TEST_ADDRESS = /^hq-member-\d{1,3}@techphase\.app$/i;
const bad = new Set(['bounced', 'complained', 'failed', 'suppressed']);
export const GUEST_MAIL_TAG = 'techphase_pro_guest';
/** Mails for a payment are sent within this window (as the signup mail); a resend within a day of the request. */
export const GUEST_MAIL_WINDOW = 7 * 86400000;
/**
 * One run of the guest mails (live-runtime.mjs, with the signup mail flag). Exactly once, as signupMailWorker: claimed (ready →
 * attempting) before the send; an answer lost after the send stays 'uncertain' for review and is never sent again by itself (the
 * buyer can ask for a new link). Closed unsent: claimed already, an HQ test address, or past the window.
 */
export function guestMailWorker({ pool, mode = 'live', provider, origin, guests, enabled = false, now = Date.now }) {
  if (!['sandbox', 'live'].includes(mode)) throw Error('BILLING_DISABLED');
  const S = `tech_phase_billing_${mode}`;
  return async () => {
    const report = { enabled, accepted: 0, delivered: 0, uncertain: 0, blocked: 0, closed: 0, errors: 0 };
    if (!enabled || !(await guests.ready())) return report;
    const time = now(), later = new Date(time + 10 * 60000);
    await pool.query(`UPDATE ${S}.guest_mails SET state='uncertain' WHERE state='attempting' AND checked_at<$1 AND provider_id IS NULL`, [new Date(time - 10 * 60000)]);
    const rows = (await pool.query(`SELECT m.*,g.email,g.language,g.claimed_at,s.user_id,s.currency,s.minor,p.transaction_id,p.paid_at
      FROM ${S}.guest_mails m JOIN ${S}.guest_buyers g ON g.guest_id=m.guest_id JOIN ${S}.subscriptions s ON s.id=m.subscription_id
      LEFT JOIN LATERAL (SELECT transaction_id,paid_at FROM ${S}.payments WHERE subscription_id=s.id ORDER BY paid_at LIMIT 1) p ON true
      WHERE m.state IN ('ready','accepted','attempting') AND m.next_check_at<=$1 ORDER BY m.created_at LIMIT 10`, [new Date(time)])).rows;
    for (const raw of rows) {
      const row = Object.fromEntries(Object.entries(raw).map(([k, v]) => [k, v instanceof Date ? v.toISOString() : v]));
      try {
        const window = row.reason === 'paid' ? GUEST_MAIL_WINDOW : 86400000, since = row.reason === 'paid' ? Date.parse(row.paid_at) : Date.parse(row.created_at);
        if (row.state === 'ready' && (row.claimed_at || !row.email || !row.paid_at || row.user_id !== row.guest_id || HQ_TEST_ADDRESS.test(row.email) || time >= since + window)) {
          await pool.query(`UPDATE ${S}.guest_mails SET state='closed' WHERE mail_id=$1 AND state='ready'`, [row.mail_id]);
          report.closed++; continue;
        }
        if (row.provider_id) {
          const event = await provider.inspect(row, GUEST_MAIL_TAG, row.mail_id), state = bad.has(event) ? 'blocked' : event === 'delivered' ? 'delivered' : 'accepted';
          await pool.query(`UPDATE ${S}.guest_mails SET state=$2,last_event=$3,checked_at=$4,next_check_at=$5 WHERE mail_id=$1 AND state IN ('accepted','attempting') AND provider_id=$6`,
            [row.mail_id, state, event, new Date(time), later, row.provider_id]);
          if (state === 'delivered') report.delivered++; if (state === 'blocked') report.blocked++; continue;
        }
        if (row.state !== 'ready') { report.uncertain++; continue; }
        const to = row.email, recipientHash = sha(to), fromHash = sha(provider.from);
        const suppressed = await pool.query(`SELECT 1 FROM ${S}.guest_mails WHERE recipient_hash=$1 AND last_event IN ('bounced','complained','suppressed') LIMIT 1`, [recipientHash]);
        if (suppressed.rows.length) { await pool.query(`UPDATE ${S}.guest_mails SET state='blocked' WHERE mail_id=$1 AND state='ready'`, [row.mail_id]); report.blocked++; continue; }
        // Claim the row and issue the new link in one transaction: the link exists only if this run is the one sending it.
        const client = await pool.connect();
        let token = null, discard = false;
        try {
          await client.query('BEGIN');
          const claimed = await client.query(`UPDATE ${S}.guest_mails m SET state='attempting',recipient_hash=$2,from_hash=$3,attempts=attempts+1,checked_at=$4,next_check_at=$5
            WHERE mail_id=$1 AND state='ready' AND EXISTS (SELECT 1 FROM ${S}.guest_buyers g WHERE g.guest_id=m.guest_id AND g.claimed_at IS NULL) RETURNING mail_id`,
            [row.mail_id, recipientHash, fromHash, new Date(time), later]);
          if (claimed.rows.length) token = await guests.issueLink(client, row.guest_id, time);
          await client.query('COMMIT');
        } catch (error) { try { await client.query('ROLLBACK'); } catch { discard = true; } throw error; }
        finally { client.release(discard ? Error('BILLING_TRANSACTION_FAILED') : undefined); }
        if (!token) continue;
        try {
          const id = await provider.send(row.mail_id, to, guestMail(row, token, origin), GUEST_MAIL_TAG);
          const bound = await pool.query(`UPDATE ${S}.guest_mails SET provider_id=$2,state='accepted' WHERE mail_id=$1 AND state='attempting' AND provider_id IS NULL RETURNING mail_id`, [row.mail_id, id]);
          if (!bound.rows.length) throw Error('Guest mail not recorded');
          report.accepted++;
        } catch {
          await pool.query(`UPDATE ${S}.guest_mails SET state='uncertain' WHERE mail_id=$1 AND state='attempting' AND provider_id IS NULL`, [row.mail_id]); report.uncertain++;
        }
      } catch {
        await pool.query(`UPDATE ${S}.guest_mails SET next_check_at=$2,attempts=attempts+1,state=CASE WHEN attempts>=11 AND state='ready' THEN 'blocked' ELSE state END WHERE mail_id=$1`, [row.mail_id, later]);
        report.errors++;
      }
    }
    const unresolved = await pool.query(`SELECT count(*)::int AS n FROM ${S}.guest_mails WHERE state IN ('uncertain','blocked')`);
    return { ...report, needsReview: unresolved.rows[0].n };
  };
}
