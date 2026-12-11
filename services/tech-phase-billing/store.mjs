import { NEVER_ATTACHED_SQL, LAPSED_ROW_SQL } from './stale-checkout.mjs';
import { randomUUID } from 'node:crypto';
import { offer, periodOfMinor } from './paypal.mjs';
import { logCheckoutClosed } from './checkout-log.mjs';
import { bankRenewal } from './pro-renewal.mjs';
// A pg Pool-compatible dependency. No process-global pool or fallback database.
// cardGrace: true only while ROBOT PAYMENT card payments are on (the 014 columns exist then). See grace() below.
export function billingStore(pool, mode = 'sandbox', { cardGrace = false } = {}) {
  if(!['sandbox','live'].includes(mode))throw Error('BILLING_DISABLED');
  const S=mode==='live'?'tech_phase_billing_live':'tech_phase_billing_sandbox';
  /**
   * Card-failure grace (owner, Dec 5): from a failed automatic card charge until ROBOT PAYMENT's retry about 7 days later, the
   * member keeps PRO. The contract is 'suspended' with card_notice 'retrying' and next_billing_at = the retry day (card.mjs);
   * access runs to one day after that, so a retry answered a little late does not drop PRO. The retry's success ('renewed')
   * clears the notice and pays the period; its final failure cancels the contract, which ends the grace at once (FREE).
   * Refunds, reversals and disputes still remove access. Never used for PayPal contracts.
   */
  async function grace(db, userId, at) {
    if (!cardGrace) return { until: null, notice: false };
    const row = (await db.query(`SELECT max(s.next_billing_at + interval '1 day') AS until FROM ${S}.subscriptions s
      WHERE s.user_id=$1 AND s.provider='robotpayment' AND s.state='suspended' AND s.card_notice='retrying' AND s.next_billing_at IS NOT NULL
        AND s.next_billing_at + interval '1 day' > $2 AND s.next_billing_at <= $2 + interval '10 days'
        AND NOT EXISTS (SELECT 1 FROM ${S}.review_holds h WHERE h.subscription_id=s.id)
        AND NOT EXISTS (SELECT 1 FROM ${S}.payments p JOIN ${S}.adverse_transactions a USING(transaction_id) WHERE p.subscription_id=s.id)`,
      [userId, at])).rows[0];
    return row?.until ? { until: new Date(row.until).toISOString(), notice: true } : { until: null, notice: false };
  }
  /** Whether the member has any recorded Tech Phase PRO payment (this schema's payments table: PayPal and card). RESOLUTE
   * payments live in other tables and are never counted. Refunded or disputed payments still count: the member has been PRO. */
  async function paidHistory(db, userId) {
    return (await db.query(`SELECT EXISTS (SELECT 1 FROM ${S}.payments p JOIN ${S}.subscriptions s ON s.id=p.subscription_id
      WHERE s.user_id=$1) AS paid`, [userId])).rows[0]?.paid === true;
  }
  /** Paid history on any contract but this one, unless this one is itself paid (resuming or renewing a running contract). */
  async function paidElsewhere(db, userId, id) {
    const row = (await db.query(`SELECT
      EXISTS (SELECT 1 FROM ${S}.payments p JOIN ${S}.subscriptions s ON s.id=p.subscription_id WHERE s.user_id=$1 AND s.id<>$2) AS other,
      EXISTS (SELECT 1 FROM ${S}.payments p WHERE p.subscription_id=$2) AS own`, [userId, id])).rows[0];
    return row?.other === true && row?.own !== true;
  }
  const later = (a, b) => !a ? b : !b ? a : (Date.parse(a) >= Date.parse(b) ? a : b);
  async function transaction(work) {
    const client = await pool.connect();
    let discard=false;
    try { await client.query('BEGIN'); const value = await work(client); await client.query('COMMIT'); return value; }
    catch(error){try{await client.query('ROLLBACK');}catch{discard=true;}throw error;}
    finally{client.release(discard?Error('BILLING_TRANSACTION_FAILED'):undefined);}
  }
  return {
    /** Yearly plan eligibility (owner, Dec 7): true for a member with no recorded Tech Phase PRO payment, and (owner, Dec 11) for a
     * member renewing a bank-paid year inside its renewal window (pro-renewal.mjs). */
    async yearlyEligible(userId, now = Date.now()) {
      if (typeof userId !== 'string' || !userId) throw Error('INVALID_INPUT');
      return !(await paidHistory(pool, userId)) || (await bankRenewal(pool, mode, userId, now)).open;
    },
    /** Renewing a bank-paid year (owner, Dec 11): { open, accessUntil, subscriptionId }. Read only. */
    async bankRenewal(userId, now = Date.now()) {
      if (typeof userId !== 'string' || !userId) throw Error('INVALID_INPUT');
      return bankRenewal(pool, mode, userId, now);
    },
    async deletionContracts(userId) {
      // No state filter: a historical row must not conceal a still-live provider contract.
      // The extra row makes truncation detectable. This is not a deletion authority.
      // provider / rp_first_gid come from 014 (ROBOT PAYMENT card); read through to_jsonb so a database without 014 still answers.
      return (await pool.query(`SELECT id,user_id,paypal_id,currency,minor,state,updated_at,created_at,
        to_jsonb(s)->>'provider' AS provider,to_jsonb(s)->>'rp_first_gid' AS rp_first_gid,
        EXISTS (SELECT 1 FROM ${S}.payments p WHERE p.subscription_id=s.id) AS has_payments,
        (EXISTS (SELECT 1 FROM ${S}.review_holds h WHERE h.subscription_id=s.id) OR
         EXISTS (SELECT 1 FROM ${S}.payments p JOIN ${S}.adverse_transactions a USING(transaction_id) WHERE p.subscription_id=s.id)) AS held
        FROM ${S}.subscriptions s WHERE user_id=$1 ORDER BY id LIMIT 21`,[userId])).rows;
    },
    async summary(userId, now = Date.now()) {
      if (!Number.isFinite(now)) throw Error('INVALID_TIME');
      // One statement gives access, selected contract and review state the same
      // database snapshot, even if a refund arrives while this request runs.
      const row=(await pool.query(`WITH selected AS (
        SELECT id,currency,minor,state FROM ${S}.subscriptions WHERE user_id=$1 AND NOT ${NEVER_ATTACHED_SQL(S)}
        ORDER BY (state NOT IN ('cancelled','expired')) DESC,created_at DESC,id DESC LIMIT 1
      ), access AS (
        SELECT max(period_end) AS until FROM ${S}.entitlement_periods
        WHERE user_id=$1 AND period_start <= $2 AND period_end > $2
      ) SELECT s.id,s.currency,s.minor,s.state,a.until,EXISTS (
        SELECT 1 FROM selected chosen WHERE
          EXISTS (SELECT 1 FROM ${S}.review_holds h WHERE h.subscription_id=chosen.id) OR
          EXISTS (SELECT 1 FROM ${S}.payments p JOIN ${S}.adverse_transactions adverse USING(transaction_id)
            WHERE p.subscription_id=chosen.id)
      ) AS review_required FROM access a LEFT JOIN selected s ON true`,[userId,new Date(now)])).rows[0];
      const until=later(row.until ? new Date(row.until).toISOString() : null,(await grace(pool,userId,new Date(now))).until);
      return {environment:mode,plan:until ? 'pro' : 'free',proExpiresAt:until,
        subscription:row.id ? {id:row.id,currency:row.currency,period:row.minor===undefined ? undefined : periodOfMinor(row.currency,row.minor),state:row.state} : null,
        reviewRequired:row.review_required === true};
    },
    async reserve(userId, currency, termsVersion, period = 'month', consentAt) {
      const q = offer(currency, period);
      if (typeof userId !== 'string' || !userId || userId.length > 128 ||
          typeof termsVersion !== 'string' || !termsVersion || termsVersion.length > 128 ||
          typeof consentAt !== 'string' || !Number.isFinite(Date.parse(consentAt))) throw Error('INVALID_CHECKOUT');
      const at = Date.now();
      let closed = [];
      const row = await transaction(async db => {
        // A PayPal checkout whose create failed (no PayPal subscription id, no payment, past the create window) is not a contract:
        // the member never saw an approval link. It must not block a new checkout for another plan or currency (production, Dec 6:
        // 409 existing-subscription after a failed monthly create). Closed the way the card checkout closes it ('expired').
        // A row still inside the window, or with a PayPal id, keeps today's behaviour (resume / EXISTING_SUBSCRIPTION).
        // Card rows are left to the card store (releaseUnpaid); provider is read through to_jsonb so a database without 014 works.
        // RETURNING feeds the TECH_PHASE_CHECKOUT_CLOSED line (plan and age only), written after the commit.
        closed = (await db.query(`UPDATE ${S}.subscriptions SET state='expired',updated_at=now()
          WHERE user_id=$1 AND ${NEVER_ATTACHED_SQL(S)} AND coalesce(to_jsonb(subscriptions)->>'provider','paypal')<>'robotpayment'
          RETURNING currency,minor,created_at`,
          [userId,new Date(at)])).rows;
        // The partial unique index also protects different keys and concurrent requests.
        // terms_consent_at needs db/tech-phase/010_terms_consent.sql applied first (scripts/tech-phase/apply-terms-consent.mjs).
        const inserted = (await db.query(`INSERT INTO ${S}.subscriptions(id,user_id,currency,minor,terms_version,terms_consent_at)
          VALUES ($1,$2,$3,$4,$5,$6) ON CONFLICT (user_id) WHERE state NOT IN ('cancelled','expired') DO NOTHING RETURNING id`,
          [randomUUID(),userId,q.currency,q.minor,termsVersion,new Date(consentAt)])).rows.length === 1;
        // Resuming an open checkout keeps its first consent; a row from before the column existed gets this one.
        await db.query(`UPDATE ${S}.subscriptions SET terms_consent_at=$2 WHERE user_id=$1 AND state NOT IN ('cancelled','expired') AND terms_consent_at IS NULL`,
          [userId,new Date(consentAt)]);
        const row = (await db.query(`SELECT * FROM ${S}.subscriptions WHERE user_id=$1 AND state NOT IN ('cancelled','expired')`,[userId])).rows[0];
        if (!row || row.currency !== currency || row.minor !== q.minor || row.terms_version !== termsVersion) throw Error('EXISTING_SUBSCRIPTION');
        // Yearly is for first-time PRO members only (owner, Dec 7): any recorded Tech Phase PRO payment (PayPal or card, monthly or
        // yearly, active or ended) on another contract refuses a yearly checkout. Resuming this same contract when it is itself paid
        // (a running yearly plan) is not a new purchase. Throwing here rolls back the row just reserved.
        // Renewing a bank-paid year inside its window (owner, Dec 11; pro-renewal.mjs) is the one exception.
        if (q.period === 'year' && await paidElsewhere(db, userId, row.id) && !(await bankRenewal(db, mode, userId, at)).open) throw Error('YEARLY_FIRST_TIME_ONLY');
        // Whether an open checkout row was resumed (TECH_PHASE_CHECKOUT_CREATED). Not enumerable: the row itself is unchanged.
        Object.defineProperty(row, 'resumed', { value: !inserted, enumerable: false });
        return row;
      });
      // Logged only once committed: a refusal above (EXISTING_SUBSCRIPTION, YEARLY_FIRST_TIME_ONLY) rolls the close back.
      for (const old of closed) logCheckoutClosed({ reason: 'never-attached', source: 'checkout', provider: 'paypal', previousState: 'creating',
        currency: old.currency, minor: old.minor, createdAt: old.created_at, now: at });
      return row;
    },
    /** The member's open PayPal checkout (our PayPal id, still creating / approval_pending), with the ledger facts lapsedCheckout()
     * needs: any payment row, any webhook event, any review hold. null when there is none. Read only. */
    async openPaypalCheckout(userId) {
      if (typeof userId !== 'string' || !userId) throw Error('INVALID_INPUT');
      return (await pool.query(`SELECT s.id,s.user_id,s.paypal_id,s.currency,s.minor,s.state,s.created_at,
        EXISTS (SELECT 1 FROM ${S}.payments p WHERE p.subscription_id=s.id) AS has_payments,
        EXISTS (SELECT 1 FROM ${S}.events e WHERE e.subscription_id=s.id) AS has_events,
        EXISTS (SELECT 1 FROM ${S}.review_holds h WHERE h.subscription_id=s.id) AS held
        FROM ${S}.subscriptions s WHERE s.user_id=$1 AND s.paypal_id IS NOT NULL AND s.state IN ('creating','approval_pending')
        AND coalesce(to_jsonb(s)->>'provider','paypal')<>'robotpayment' LIMIT 1`, [userId])).rows[0] ?? null;
    },
    /** Close that checkout after PayPal said it can no longer be approved (lapsedCheckout). Every row condition is re-checked in the same
     * statement; only state / updated_at change, nothing is deleted or granted. true when it was closed. */
    async closeLapsedCheckout(userId, id, paypalId, now = Date.now()) {
      if (!Number.isFinite(now)) throw Error('INVALID_TIME');
      const result = await pool.query(`UPDATE ${S}.subscriptions SET state='expired',updated_at=now() WHERE ${LAPSED_ROW_SQL(S)} RETURNING id`,
        [userId, id, paypalId, new Date(now)]);
      return result.rows.length === 1;
    },
    /** The member's own payment history, newest first (at most 12): read only, from the recorded payments.
     * A refunded, reversed or disputed payment keeps its row and says so; nothing is invented or hidden. */
    async payments(userId, limit = 12) {
      if (typeof userId !== 'string' || !userId || !Number.isInteger(limit) || limit < 1 || limit > 12) throw Error('INVALID_INPUT');
      const rows = (await pool.query(`SELECT p.paid_at,p.currency,p.minor,a.reason FROM ${S}.payments p
        JOIN ${S}.subscriptions s ON s.id=p.subscription_id
        LEFT JOIN ${S}.adverse_transactions a ON a.transaction_id=p.transaction_id
        WHERE s.user_id=$1 ORDER BY p.paid_at DESC,p.transaction_id DESC LIMIT $2`,[userId,limit])).rows;
      return rows.map(row => ({paidAt:new Date(row.paid_at).toISOString(),currency:row.currency,minor:row.minor,
        adverse:['REFUNDED','REVERSED','DISPUTED'].includes(row.reason) ? row.reason : null}));
    },
    async findSubscription(paypalId) {
      return (await pool.query(`SELECT * FROM ${S}.subscriptions WHERE paypal_id=$1`,[paypalId])).rows[0] ?? null;
    },
    async findPayment(transactionId) {
      return (await pool.query(`SELECT s.* FROM ${S}.payments p JOIN ${S}.subscriptions s ON s.id=p.subscription_id
        WHERE p.transaction_id=$1`,[transactionId])).rows[0] ?? null;
    },
    async get(userId, id) {
      return (await pool.query(`SELECT * FROM ${S}.subscriptions WHERE user_id=$1 AND id=$2`,[userId,id])).rows[0] ?? null;
    },
    async paidPeriod(userId, id, transactionId) {
      const row = (await pool.query(`SELECT r.period_start,r.period_end FROM ${S}.periods r
        JOIN ${S}.payments p ON p.transaction_id=r.transaction_id
        JOIN ${S}.subscriptions s ON s.id=p.subscription_id
        WHERE s.user_id=$1 AND s.id=$2 AND p.transaction_id=$3`,[userId,id,transactionId])).rows[0];
      return row ? { periodStart:new Date(row.period_start).toISOString(), periodEnd:new Date(row.period_end).toISOString() } : null;
    },
    async providerState(userId, id, state) {
      const states={ACTIVE:'active',SUSPENDED:'suspended',CANCELLED:'cancelled',EXPIRED:'expired',
        APPROVAL_PENDING:'approval_pending',APPROVED:'approval_pending'};
      if (!Object.hasOwn(states,state)) throw Error('INVALID_SUBSCRIPTION_STATE');
      await pool.query(`UPDATE ${S}.subscriptions SET state=$3,updated_at=now()
        WHERE user_id=$1 AND id=$2 AND state NOT IN ('cancelled','expired')`,[userId,id,states[state]]);
    },
    async holdTransaction(transactionId, reason) {
      if (!/^[A-Za-z0-9-]{3,50}$/.test(transactionId ?? '') || !['REFUNDED','REVERSED','DISPUTED'].includes(reason)) throw Error('INVALID_HOLD');
      await pool.query(`INSERT INTO ${S}.adverse_transactions(transaction_id,reason) VALUES ($1,$2)
        ON CONFLICT DO NOTHING`,[transactionId,reason]);
    },
    async entitlement(userId, now = Date.now()) {
      if (!Number.isFinite(now)) throw Error('INVALID_TIME');
      // A paid period that starts where the current one ends (a plan resumed after stopping, owner Dec 6) continues the access:
      // follow the chain, so the screens say the real last day, not the end of the current period.
      const rows = (await pool.query(`SELECT period_start, period_end FROM ${S}.entitlement_periods
        WHERE user_id=$1 AND period_end > $2 ORDER BY period_start`,[userId,new Date(now)])).rows;
      let current = null;
      for (const r of rows) {
        const start = new Date(r.period_start).getTime(), end = new Date(r.period_end).getTime();
        if (start <= now || (current !== null && start <= current)) current = Math.max(current ?? 0, end);
      }
      const extra = await grace(pool, userId, new Date(now));
      const until = later(current !== null ? new Date(current).toISOString() : null, extra.until);
      // paymentNotice: the PRO screens show 「カードのお支払いができませんでした。…」 while a failed card charge awaits its retry.
      return { environment:mode, plan:until ? 'pro' : 'free', proExpiresAt:until, ...(cardGrace ? { paymentNotice:extra.notice ? 'card-failed' : null } : {}) };
    },
    async hasReviewHold(userId, id) {
      const row = (await pool.query(`SELECT EXISTS (
        SELECT 1 FROM ${S}.subscriptions s WHERE s.user_id=$1 AND s.id=$2 AND (
          EXISTS (SELECT 1 FROM ${S}.review_holds h WHERE h.subscription_id=s.id) OR
          EXISTS (SELECT 1 FROM ${S}.payments p JOIN ${S}.adverse_transactions a USING(transaction_id)
            WHERE p.subscription_id=s.id)
        )) AS held`,[userId,id])).rows[0];
      return row?.held === true;
    },
    async hold(userId, id, reason) {
      if (!['REFUNDED','PARTIALLY_REFUNDED','REVERSED','DISPUTED'].includes(reason)) throw Error('INVALID_HOLD');
      const row = await this.get(userId,id);
      if (!row) throw Error('SUBSCRIPTION_NOT_FOUND');
      await pool.query(`INSERT INTO ${S}.review_holds(subscription_id,reason) VALUES ($1,$2) ON CONFLICT DO NOTHING`,[id,reason]);
      // Sticky until reviewed; a late completion must never remove this hold.
    },
    async grantPeriod(userId, id, {transactionId, periodStart, periodEnd}) {
      const start=Date.parse(periodStart), end=Date.parse(periodEnd);
      if (!Number.isFinite(start) || !Number.isFinite(end) || end <= start) throw Error('INVALID_PERIOD');
      return transaction(async db => {
        const paid = (await db.query(`SELECT p.* FROM ${S}.payments p JOIN ${S}.subscriptions s ON s.id=p.subscription_id
          WHERE p.transaction_id=$1 AND p.subscription_id=$2 AND s.user_id=$3 FOR UPDATE OF s`,[transactionId,id,userId])).rows[0];
        if (!paid || new Date(paid.paid_at).getTime() < start || new Date(paid.paid_at).getTime() >= end) throw Error('PAYMENT_MISMATCH');
        await db.query(`INSERT INTO ${S}.periods(transaction_id,period_start,period_end) VALUES ($1,$2,$3)
          ON CONFLICT DO NOTHING`,[transactionId,new Date(start),new Date(end)]);
        const old=(await db.query(`SELECT * FROM ${S}.periods WHERE transaction_id=$1`,[transactionId])).rows[0];
        if (new Date(old.period_start).getTime() !== start || new Date(old.period_end).getTime() !== end) throw Error('PERIOD_CONFLICT');
      });
    },
    async attach(userId, id, paypalId) {
      if (!/^I-[A-Z0-9]{8,32}$/.test(paypalId)) throw Error('INVALID_SUBSCRIPTION');
      const result = await pool.query(`UPDATE ${S}.subscriptions SET paypal_id=$3,state='approval_pending',updated_at=now()
        WHERE user_id=$1 AND id=$2 AND state='creating' AND paypal_id IS NULL RETURNING *`,[userId,id,paypalId]);
      if (result.rows[0]) return result.rows[0];
      const row = await this.get(userId,id);
      if (!row || row.paypal_id !== paypalId) throw Error('SUBSCRIPTION_CONFLICT');
      return row;
    },
    async cancelled(userId, id) {
      const result = await pool.query(`UPDATE ${S}.subscriptions SET state='cancelled',updated_at=now()
        WHERE user_id=$1 AND id=$2 AND paypal_id IS NOT NULL RETURNING *`,[userId,id]);
      if (!result.rows[0]) throw Error('SUBSCRIPTION_NOT_FOUND');
      return result.rows[0]; // Never delete payment history or paid access on cancellation.
    },
    // Caller must first verify webhook signature AND independently reconcile the payment
    // with PayPal. This persistence method alone is never an entitlement authority.
    async recordPayment({ eventId, eventType, id, transactionId, currency, minor, paidAt }) {
      if (![eventId,eventType,transactionId].every(v => typeof v === 'string' && /^[A-Za-z0-9_.-]{1,128}$/.test(v)) ||
          !Number.isFinite(Date.parse(paidAt))) throw Error('INVALID_PAYMENT');
      return transaction(async db => {
        const sub = (await db.query(`SELECT * FROM ${S}.subscriptions WHERE id=$1 FOR UPDATE`,[id])).rows[0];
        if (!sub || sub.currency !== currency || sub.minor !== minor) throw Error('PAYMENT_MISMATCH');
        const event = await db.query(`INSERT INTO ${S}.events(event_id,event_type,subscription_id,transaction_id) VALUES ($1,$2,$3,$4)
          ON CONFLICT DO NOTHING RETURNING event_id`,[eventId,eventType,id,transactionId]);
        if (!event.rows.length) {
          const old = (await db.query(`SELECT * FROM ${S}.events WHERE event_id=$1`,[eventId])).rows[0];
          if (old.subscription_id !== id || old.event_type !== eventType || old.transaction_id !== transactionId) throw Error('EVENT_CONFLICT');
          const oldPayment = (await db.query(`SELECT * FROM ${S}.payments WHERE transaction_id=$1`,[transactionId])).rows[0];
          if (!oldPayment || oldPayment.currency !== currency || oldPayment.minor !== minor ||
              new Date(oldPayment.paid_at).getTime() !== Date.parse(paidAt)) throw Error('PAYMENT_CONFLICT');
          return false;
        }
        const paid = await db.query(`INSERT INTO ${S}.payments(transaction_id,subscription_id,currency,minor,paid_at)
          VALUES ($1,$2,$3,$4,$5) ON CONFLICT DO NOTHING RETURNING transaction_id`,[transactionId,id,currency,minor,paidAt]);
        if (!paid.rows.length) {
          const old = (await db.query(`SELECT * FROM ${S}.payments WHERE transaction_id=$1`,[transactionId])).rows[0];
          if (old.subscription_id !== id || old.currency !== currency || old.minor !== minor ||
              new Date(old.paid_at).getTime() !== Date.parse(paidAt)) throw Error('PAYMENT_CONFLICT');
        }
        return Boolean(paid.rows.length);
      });
    },
  };
}
