import { randomUUID } from 'node:crypto';
import { PRO_CARD_OFFERS, bankFormFields, bankPayBy, cardPeriod, noticeKey } from './robot-payment.mjs';
import { consentTime } from './checkout.mjs';
import { logCheckoutCreated } from './checkout-log.mjs';
import { accessChainEnd, bankRenewal } from './pro-renewal.mjs';
// Tech Phase PRO yearly by bank transfer (ROBOT PAYMENT バンクチェック, HTML link method; owner order Dec 11). Ledger:
// db/tech-phase/018_pro_bank_orders.sql. The same rules as RESOLUTE's bank transfer (services/resolute-api/payments/engine.mjs
// settleBank / bankView): the 受付 notice (ap=BANK) only records ROBOT PAYMENT's account and deadline and never grants; the 入金 notice
// (ap=BAN_SAL) grants on mf=1 (match) or mf=3 (more than asked, flagged), mf=2 (less) records only. Granting = one transaction that
// writes a subscription (provider 'robotpayment-bank', state 'cancelled': it never renews), its payment RB<gid> and one year of access
// from the payment: the same entitlement source as every PRO purchase, and the payment row queues the PRO receipt mail (015) once.
// Yearly only, yen only, members (and, since Dec 12, signed-out buyers held under a guest id until they claim it: guest.mjs),
// Japanese page. No automatic renewal: the member buys the next year themselves, from 30 days
// before the access ends or after it lapsed (owner, Dec 11; pro-renewal.mjs), and a year paid before the end starts at that end.
export const BANK_OFFER = PRO_CARD_OFFERS.year;
const DAY = 86400000, JST = 9 * DAY / 24;
const jstToday = now => new Date(now + JST).toISOString().slice(0, 10);
const ymd = iso => iso ? iso.replaceAll('-', '') : null;
const dateOf = v => v instanceof Date ? v.toISOString().slice(0, 10) : typeof v === 'string' ? v.slice(0, 10) : null;
const isoOf = v => v ? new Date(v).toISOString() : null;
const row = r => r ? { ...r, created_at: isoOf(r.created_at), paid_at: isoOf(r.paid_at), pay_by: dateOf(r.pay_by), requested_pay_by: dateOf(r.requested_pay_by) } : null;

export function bankStore(pool, mode = 'sandbox') {
  if (!['sandbox', 'live'].includes(mode)) throw Error('BILLING_DISABLED');
  const S = mode === 'live' ? 'tech_phase_billing_live' : 'tech_phase_billing_sandbox';
  async function transaction(work) {
    const client = await pool.connect();
    let discard = false;
    try { await client.query('BEGIN'); const value = await work(client); await client.query('COMMIT'); return value; }
    catch (error) { try { await client.query('ROLLBACK'); } catch { discard = true; } throw error; }
    finally { client.release(discard ? Error('BILLING_TRANSACTION_FAILED') : undefined); }
  }
  const one = async (db, sql, args) => (await db.query(sql, args)).rows[0] ?? null;
  /** The end of the member's current access chain (the same rule as store.entitlement), or null. */
  const accessUntil = (db, userId, now) => accessChainEnd(db, mode, userId, now);
  return {
    /** Whether 018 is applied. Without it the PRO bank option stays closed and every bank call is refused. */
    async ready() {
      try { return (await pool.query('SELECT to_regclass($1) IS NOT NULL AS ok', [`${S}.bank_orders`])).rows[0]?.ok === true; } catch { return false; }
    },
    /**
     * Open a new bank order for this member, after the same refusals as the card checkout: an open contract (paid card, PayPal, an
     * open PayPal checkout) → EXISTING_SUBSCRIPTION; any recorded PRO payment → YEARLY_FIRST_TIME_ONLY (yearly is first-time only),
     * unless the member is renewing a bank-paid year inside its window (pro-renewal.mjs);
     * a bank order still waiting for money → { waiting } (the page sends the member to お振込のご案内). An unpaid card checkout is closed
     * (the member moved on to the bank), and earlier bank orders whose 受付 never came are replaced (no account was ever shown).
     */
    async open(userId, termsVersion, consentAt, now) {
      if (typeof userId !== 'string' || !(/^user_[A-Za-z0-9]{1,128}$/.test(userId) || /^guest_[a-f0-9]{64}$/.test(userId)) || !termsVersion || !Number.isFinite(Date.parse(consentAt))) throw Error('INVALID_CHECKOUT');
      return transaction(async db => {
        await db.query('SELECT pg_advisory_xact_lock(hashtextextended($1, 0))', [`tech-phase-pro-bank:${userId}`]);
        const open = (await db.query(`SELECT * FROM ${S}.subscriptions WHERE user_id=$1 AND state NOT IN ('cancelled','expired') FOR UPDATE`, [userId])).rows;
        for (const sub of open) {
          if (sub.provider === 'robotpayment' && sub.state === 'creating' && !sub.rp_first_gid) {
            await db.query(`UPDATE ${S}.subscriptions SET state='expired',updated_at=now() WHERE id=$1 AND state='creating'`, [sub.id]);
          } else throw Error('EXISTING_SUBSCRIPTION');
        }
        if (await one(db, `SELECT 1 FROM ${S}.payments p JOIN ${S}.subscriptions s ON s.id=p.subscription_id WHERE s.user_id=$1 LIMIT 1`, [userId])
          && !(await bankRenewal(db, mode, userId, now)).open)
          throw Error('YEARLY_FIRST_TIME_ONLY');
        const waiting = await one(db, `SELECT id FROM ${S}.bank_orders WHERE user_id=$1 AND state IN ('pending','underpaid')
          AND account_number IS NOT NULL AND pay_by >= $2::date ORDER BY created_at DESC LIMIT 1`, [userId, jstToday(now)]);
        if (waiting) return { waiting: waiting.id };
        await db.query(`UPDATE ${S}.bank_orders SET state='cancelled',cancel_reason='superseded',cancelled_at=now(),updated_at=now(),notice_state='closed'
          WHERE user_id=$1 AND state='opened'`, [userId]);
        const id = randomUUID(), payBy = bankPayBy(now).replace(/^(\d{4})(\d{2})(\d{2})$/, '$1-$2-$3');
        return row(await one(db, `INSERT INTO ${S}.bank_orders(id,user_id,minor,terms_version,terms_consent_at,requested_pay_by,created_at,updated_at)
          VALUES ($1,$2,$3,$4,$5,$6,$7,$7) RETURNING *`, [id, userId, BANK_OFFER.minor, termsVersion, new Date(consentAt), payBy, new Date(now)]));
      });
    },
    /** Renewing a bank-paid year (pro-renewal.mjs): { open, accessUntil, subscriptionId }. */
    async renewal(userId, now) { return bankRenewal(pool, mode, userId, now); },
    async get(userId, id) { return row(await one(pool, `SELECT * FROM ${S}.bank_orders WHERE user_id=$1 AND id=$2`, [userId, id])); },
    async byId(id) { return row(await one(pool, `SELECT * FROM ${S}.bank_orders WHERE id=$1`, [id])); },
    /** The member's bank order still waiting for money (受付 in, deadline not passed, JST), newest first; null when none. */
    async waiting(userId, now) {
      return row(await one(pool, `SELECT * FROM ${S}.bank_orders WHERE user_id=$1 AND state IN ('pending','underpaid') AND account_number IS NOT NULL
        AND pay_by >= $2::date ORDER BY created_at DESC LIMIT 1`, [userId, jstToday(now)]));
    },
    /** 受付 (ap=BANK, rst=1): keep ROBOT PAYMENT's account and deadline. Never grants. 'processed' | 'duplicate' | 'review-required'. */
    async accepted(id, k, now) {
      return transaction(async db => {
        const b = await one(db, `SELECT * FROM ${S}.bank_orders WHERE id=$1 FOR UPDATE`, [id]);
        if (!b) throw Error('SUBSCRIPTION_NOT_FOUND');
        if (b.gid && b.gid !== k.gid) return 'review-required';
        if (b.gid === k.gid && b.account_number) return 'duplicate';
        const payBy = `${k.exp.slice(0, 4)}-${k.exp.slice(4, 6)}-${k.exp.slice(6)}`, a = k.bank;
        // Cancelled before the account arrived (PRO bought another way meanwhile): ROBOT PAYMENT has now mailed the account, so
        // 「お振り込みは不要になりました」 is queued if the deadline is still ahead. A superseded order stays closed, never mailed.
        await db.query(`UPDATE ${S}.bank_orders SET state=CASE WHEN state='opened' THEN 'pending' ELSE state END,gid=$2,bank_code=$3,bank_name=$4,branch_code=$5,
          branch_name=$6,account_type=$7,account_number=$8,account_holder=$9,pay_by=$10,accepted_at=$11,updated_at=now(),
          notice_state=CASE WHEN state='cancelled' AND cancel_reason='other-purchase' AND notice_state='none' AND $10::date>=$12::date THEN 'ready' ELSE notice_state END
          WHERE id=$1`, [id, k.gid, a.bankCode, a.bankName, a.branchCode, a.branchName, a.type, a.number, a.holder, payBy, new Date(now), jstToday(now)]);
        return b.state === 'cancelled' && b.cancel_reason === 'superseded' ? 'review-required' : 'processed';
      });
    },
    async refused(id) {
      await pool.query(`UPDATE ${S}.bank_orders SET state='refused',updated_at=now() WHERE id=$1 AND state='opened'`, [id]);
      return 'processed';
    },
    /**
     * 入金 (ap=BAN_SAL, rst=1). mf=2: recorded, no access ('underpaid'). mf=1 / mf=3: one transaction writes the subscription, the payment
     * (RB<gid>; the 015 trigger queues the receipt mail, the 018 trigger cancels any other waiting bank order) and one year of access from
     * the payment, or from the end of PRO the member already has (paid after buying another way: flagged, never lost). Repeated → 'duplicate'.
     */
    async deposit(id, k, now) {
      return transaction(async db => {
        const b = await one(db, `SELECT *,to_char(pay_by,'YYYYMMDD') AS pay_by_ymd FROM ${S}.bank_orders WHERE id=$1 FOR UPDATE`, [id]);
        if (!b) throw Error('SUBSCRIPTION_NOT_FOUND');
        if (b.gid && b.gid !== k.gid) throw Error('PAYMENT_CONFLICT');
        const transactionId = `RB${k.gid}`;
        if (b.state === 'paid') {
          if (await one(db, `SELECT 1 FROM ${S}.payments WHERE transaction_id=$1 AND subscription_id=$2`, [transactionId, b.subscription_id])) return 'duplicate';
          throw Error('PAYMENT_CONFLICT');
        }
        const paying = k.mf === 1 || k.mf === 3, payBy = b.pay_by_ymd ?? k.exp ?? null, late = Boolean(payBy && k.depositedOn > payBy);
        const depositedOn = `${k.depositedOn.slice(0, 4)}-${k.depositedOn.slice(4, 6)}-${k.depositedOn.slice(6)}`;
        const fields = [id, k.gid, k.mf, k.deposited, depositedOn, k.mf === 3 ? Math.max(0, k.deposited - k.total) : null, late];
        if (!paying) {
          await db.query(`UPDATE ${S}.bank_orders SET gid=COALESCE(gid,$2),matching=$3,deposited=$4,deposited_on=$5,overpaid=$6,late=$7,updated_at=now(),
            state=CASE WHEN state IN ('opened','pending','underpaid','refused') THEN 'underpaid' ELSE state END WHERE id=$1`, fields);
          return 'underpaid';
        }
        const paidAt = new Date(now).toISOString(), until = await accessUntil(db, b.user_id, now);
        const startAt = until && Date.parse(until) > now ? until : paidAt;
        const span = cardPeriod(startAt, startAt, 'year');
        await db.query(`INSERT INTO ${S}.subscriptions(id,user_id,currency,minor,terms_version,terms_consent_at,provider,rp_code,rp_first_gid,rp_anchor_at,state)
          VALUES ($1,$2,'JPY',$3,$4,$5,'robotpayment-bank',$6,$7,$8,'cancelled')`,
          [id, b.user_id, b.minor, b.terms_version, b.terms_consent_at, `P${id.replaceAll('-', '')}`, k.gid, new Date(startAt)]);
        await db.query(`UPDATE ${S}.bank_orders SET subscription_id=$1 WHERE id=$1`, [id]);
        await db.query(`INSERT INTO ${S}.payments(transaction_id,subscription_id,currency,minor,paid_at) VALUES ($1,$2,'JPY',$3,$4)`, [transactionId, id, b.minor, new Date(paidAt)]);
        await db.query(`INSERT INTO ${S}.periods(transaction_id,period_start,period_end) VALUES ($1,$2,$3)`, [transactionId, new Date(span.periodStart), new Date(span.periodEnd)]);
        await db.query(`INSERT INTO ${S}.events(event_id,event_type,subscription_id,transaction_id) VALUES ($1,$2,$3,$4) ON CONFLICT DO NOTHING`,
          [noticeKey(k), k.mf === 3 ? 'ROBOT_PAYMENT.BANK_OVERPAID' : 'ROBOT_PAYMENT.BANK_PAID', id, transactionId]);
        await db.query(`UPDATE ${S}.bank_orders SET gid=COALESCE(gid,$2),matching=$3,deposited=$4,deposited_on=$5,overpaid=$6,late=$7,updated_at=now(),
          paid_after_cancel=(state='cancelled'),cancel_reason=NULL,state='paid',paid_at=$8 WHERE id=$1`, [...fields, new Date(paidAt)]);
        return 'processed';
      });
    },
  };
}

/** What お振込のご案内 shows. Expired is read from the deadline (JST day), never written by a job. Mirrors RESOLUTE's bankView. */
export function bankView(b, now = Date.now()) {
  const today = jstToday(now).replaceAll('-', '');
  let status;
  if (b.state === 'paid') status = 'paid';
  else if (b.state === 'cancelled' || b.state === 'refused') status = b.state;
  else if (b.state === 'opened') status = ymd(b.requested_pay_by) >= today ? 'preparing' : 'expired';
  else status = ymd(b.pay_by) >= today ? (b.state === 'underpaid' ? 'underpaid' : 'waiting') : 'expired';
  const account = b.account_number && ['waiting', 'underpaid'].includes(status) ? { bankCode: b.bank_code, bankName: b.bank_name, branchCode: b.branch_code,
    branchName: b.branch_name, type: b.account_type, number: b.account_number, holder: b.account_holder } : null;
  return { status, amount: b.minor, payBy: account ? ymd(b.pay_by) : null, account };
}

/** The PRO bank service. config: robotPaymentConfig(env) (bank flag + the PRO kill switch); bank: bankStore(); store: billingStore(). */
export function bankService({ bank, store, config, termsVersion, now = Date.now }) {
  const on = () => Boolean(config?.enabled && config.bank && config.proBank && config.mode !== 'token');
  const ready = async () => { if (!on() || !(await bank.ready())) throw Error('BANK_DISABLED'); };
  const answer = b => ({ orderId: b.id, provider: 'bank', sandbox: false, bank: bankView(b, now()) });
  return {
    /** Create the order and the form to post to ROBOT PAYMENT, or { state: 'waiting', orderId } for an order that still waits. */
    async create(userId, acceptedTerms, consentAt) {
      await ready();
      if (!termsVersion || acceptedTerms !== termsVersion) throw Error('TERMS_REQUIRED');
      const at = now(), agreed = consentTime(consentAt, at);
      const current = await store.entitlement(userId, at);
      // Already PRO (any paid source): nothing to buy twice, except the next year of a bank-paid year inside its renewal window
      // (owner, Dec 11); that year starts where the current access ends (deposit below).
      if (current.plan === 'pro' && !(await bank.renewal(userId, at)).open) throw Error('EXISTING_SUBSCRIPTION');
      const b = await bank.open(userId, termsVersion, agreed, at);
      if (b.waiting) return { state: 'waiting', orderId: b.waiting };
      logCheckoutCreated({ provider: 'robotpayment-bank', period: 'year', currency: 'JPY', resumed: false });
      return { state: 'created', orderId: b.id, form: bankFormFields(config, { id: b.id, minor: b.minor, now: Date.parse(b.created_at), line: 'P' }) };
    },
    /** One of the member's own bank orders, for お振込のご案内. Read only; readable while the flag is off (an order may still wait). */
    async order(userId, id) {
      if (!(await bank.ready())) throw Error('BANK_DISABLED');
      const b = await bank.get(userId, id);
      if (!b) throw Error('SUBSCRIPTION_NOT_FOUND');
      return answer(b);
    },
    /** available: the PRO bank option may be shown; orderId: the order still waiting for money (sent to 案内), or null. */
    async pending(userId) {
      const isReady = await bank.ready();
      const waiting = isReady ? await bank.waiting(userId, now()) : null;
      return { available: Boolean(isReady && on()), orderId: waiting?.id ?? null };
    },
    /** One バンクチェック notice for a P code (already parsed). The amount ROBOT PAYMENT reports must be the amount we priced. */
    async kickback(k) {
      if (!(await bank.ready())) throw Error('BANK_DISABLED');
      const b = await bank.byId(k.order.id);
      if (!b) throw Error('SUBSCRIPTION_NOT_FOUND');
      if (k.stage === 'accepted' && k.rst === 2) return bank.refused(b.id);
      if (k.rst !== 1) return 'review-required';
      if (k.total !== b.minor) throw Error('PAYMENT_MISMATCH');
      if (k.stage === 'accepted') return bank.accepted(b.id, k, now());
      return bank.deposit(b.id, k, now());
    },
  };
}
