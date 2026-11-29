import { createHash, randomUUID } from 'node:crypto';
import { offer, periodOfMinor } from './paypal.mjs';
import { cardPeriod } from './settlement.mjs';
// Card contracts (db/tech-phase/011_card_billing.sql). A pg Pool-compatible dependency, like billingStore.
// Card payments are written to the same ledger as PayPal Subscriptions (payments, events, periods), so access,
// refund and dispute holds, payment history, backups and erasure all read one source of truth.
// Every write that can move a contract runs in one transaction with the subscription row locked (FOR UPDATE).
export const CARD_CONSENT_VERSION = 'pro-card-v1';
/** First-period card attempts per contract per 24 hours (a mistyped card, a failed 3-D Secure). Then RATE_LIMITED. */
export const FIRST_ATTEMPTS_PER_DAY = 6;
const OPEN = ['capturing', 'pending', 'uncertain'];
const iso = row => row && Object.fromEntries(Object.entries(row).map(([k, v]) => [k, v instanceof Date ? v.toISOString() : v]));
const code = value => typeof value === 'string' && /^[A-Z][A-Z_]{1,40}$/.test(value) ? value : null;
export function cardStore(pool, mode = 'sandbox') {
  if (!['sandbox', 'live'].includes(mode)) throw Error('BILLING_DISABLED');
  const S = mode === 'live' ? 'tech_phase_billing_live' : 'tech_phase_billing_sandbox';
  async function transaction(work) {
    const client = await pool.connect();
    let discard = false;
    try { await client.query('BEGIN'); const value = await work(client); await client.query('COMMIT'); return value; }
    catch (error) { try { await client.query('ROLLBACK'); } catch { discard = true; } throw error; }
    finally { client.release(discard ? Error('BILLING_TRANSACTION_FAILED') : undefined); }
  }
  const one = async (db, sql, args) => iso((await db.query(sql, args)).rows[0]) ?? null;
  const lockAll = async (db, orderId) => {
    const order = await one(db, `SELECT * FROM ${S}.card_orders WHERE id=$1`, [orderId]);
    if (!order) throw Error('CARD_ORDER_NOT_FOUND');
    const sub = await one(db, `SELECT * FROM ${S}.subscriptions WHERE id=$1 FOR UPDATE`, [order.subscription_id]);
    const contract = await one(db, `SELECT * FROM ${S}.card_contracts WHERE subscription_id=$1 FOR UPDATE`, [order.subscription_id]);
    const locked = await one(db, `SELECT * FROM ${S}.card_orders WHERE id=$1 FOR UPDATE`, [orderId]);
    if (!sub || sub.kind !== 'card' || !contract) throw Error('SETTLEMENT_REVIEW_REQUIRED');
    return { order: locked, sub, contract };
  };
  const store = {
    schema: S,
    /**
     * Start (or resume) a card checkout for a signed-in member: the subscription row (kind 'card', state 'creating'), its
     * contract (pending) and a new first-period order. An open PayPal Subscriptions checkout, a paid card contract or a
     * first payment that may still be moving keeps the member on that one (EXISTING_SUBSCRIPTION). Before any money
     * moved, a member may switch currency or period: nothing was charged, so the open row simply takes the new price.
     */
    async reserve(userId, currency, termsVersion, period, consentAt, now = Date.now()) {
      const q = offer(currency, period);
      if (typeof userId !== 'string' || !/^user_[A-Za-z0-9]{1,120}$/.test(userId) || typeof termsVersion !== 'string' || !termsVersion ||
          termsVersion.length > 128 || typeof consentAt !== 'string' || !Number.isFinite(Date.parse(consentAt)) || !Number.isFinite(now)) throw Error('INVALID_CHECKOUT');
      return transaction(async db => {
        await db.query(`INSERT INTO ${S}.subscriptions(id,user_id,currency,minor,terms_version,terms_consent_at,kind)
          VALUES ($1,$2,$3,$4,$5,$6,'card') ON CONFLICT (user_id) WHERE state NOT IN ('cancelled','expired') DO NOTHING`,
          [randomUUID(), userId, q.currency, q.minor, termsVersion, new Date(consentAt)]);
        let sub = await one(db, `SELECT * FROM ${S}.subscriptions WHERE user_id=$1 AND state NOT IN ('cancelled','expired') FOR UPDATE`, [userId]);
        if (!sub || sub.kind !== 'card' || sub.state !== 'creating') throw Error('EXISTING_SUBSCRIPTION');
        const moving = await one(db, `SELECT count(*)::int AS n FROM ${S}.card_orders WHERE subscription_id=$1 AND state IN ('capturing','pending','uncertain','paid','review')`, [sub.id]);
        if (moving.n) throw Error('EXISTING_SUBSCRIPTION');
        const recent = await one(db, `SELECT count(*)::int AS n FROM ${S}.card_orders WHERE subscription_id=$1 AND created_at > $2`, [sub.id, new Date(now - 86400000)]);
        if (recent.n >= FIRST_ATTEMPTS_PER_DAY) { const e = Error('RATE_LIMITED'); e.retryAfter = 600; throw e; }
        if (sub.currency !== q.currency || sub.minor !== q.minor || sub.terms_version !== termsVersion) {
          sub = await one(db, `UPDATE ${S}.subscriptions SET currency=$2,minor=$3,terms_version=$4,terms_consent_at=$5,updated_at=$6
            WHERE id=$1 RETURNING *`, [sub.id, q.currency, q.minor, termsVersion, new Date(consentAt), new Date(now)]);
        }
        await db.query(`INSERT INTO ${S}.card_contracts(subscription_id,consent_at,consent_version) VALUES ($1,$2,$3)
          ON CONFLICT (subscription_id) DO UPDATE SET consent_at=EXCLUDED.consent_at,updated_at=now()
          WHERE ${S}.card_contracts.state='pending'`, [sub.id, new Date(consentAt), CARD_CONSENT_VERSION]);
        // Earlier unpaid orders of this checkout can no longer be captured through us.
        await db.query(`UPDATE ${S}.card_orders SET state='abandoned',failure='SUPERSEDED',updated_at=$2
          WHERE subscription_id=$1 AND state IN ('creating','created')`, [sub.id, new Date(now)]);
        const attempts = await one(db, `SELECT count(*)::int AS n FROM ${S}.card_orders WHERE subscription_id=$1`, [sub.id]);
        const order = await one(db, `INSERT INTO ${S}.card_orders(id,subscription_id,purpose,period_index,attempt,currency,minor,capture_key,state,created_at,updated_at)
          VALUES ($1,$2,'first',0,$3,$4,$5,$6,'creating',$7,$7) RETURNING *`,
          [randomUUID(), sub.id, attempts.n + 1, sub.currency, sub.minor, randomUUID(), new Date(now)]);
        return { subscription: sub, order };
      });
    },
    /** Close this member's open card checkout if no money moved on it (they chose PayPal instead). True when closed. */
    async release(userId, now = Date.now()) {
      return transaction(async db => {
        const sub = await one(db, `SELECT * FROM ${S}.subscriptions WHERE user_id=$1 AND state NOT IN ('cancelled','expired') FOR UPDATE`, [userId]);
        if (!sub || sub.kind !== 'card' || sub.state !== 'creating') return false;
        const moving = await one(db, `SELECT count(*)::int AS n FROM ${S}.card_orders WHERE subscription_id=$1 AND state IN ('capturing','pending','uncertain','paid','review')`, [sub.id]);
        if (moving.n) return false;
        await db.query(`UPDATE ${S}.card_orders SET state='abandoned',failure='SWITCHED_TO_PAYPAL',updated_at=$2 WHERE subscription_id=$1 AND state IN ('creating','created')`, [sub.id, new Date(now)]);
        await db.query(`UPDATE ${S}.card_contracts SET state='ended',end_reason='SWITCHED_TO_PAYPAL',updated_at=$2 WHERE subscription_id=$1 AND state='pending'`, [sub.id, new Date(now)]);
        await db.query(`UPDATE ${S}.subscriptions SET state='expired',updated_at=$2 WHERE id=$1`, [sub.id, new Date(now)]);
        return true;
      });
    },
    async bind(order, paypalOrderId, now = Date.now()) {
      if (!/^[A-Z0-9]{8,32}$/.test(paypalOrderId ?? '')) throw Error('PAYMENT_MISMATCH');
      const row = await one(pool, `UPDATE ${S}.card_orders SET paypal_order_id=$2,state=CASE WHEN state='creating' THEN 'created' ELSE state END,updated_at=$3
        WHERE id=$1 AND (paypal_order_id IS NULL OR paypal_order_id=$2) RETURNING *`, [order.id, paypalOrderId, new Date(now)]);
      if (!row) throw Error('PAYMENT_MISMATCH');
      return row;
    },
    /** The member's own first-period order, by the PayPal order id the browser returns. Never another member's. */
    async firstOrder(userId, subscriptionId, paypalOrderId) {
      return one(pool, `SELECT o.* FROM ${S}.card_orders o JOIN ${S}.subscriptions s ON s.id=o.subscription_id
        WHERE s.user_id=$1 AND s.id=$2 AND s.kind='card' AND o.paypal_order_id=$3 AND o.purpose='first'`, [userId, subscriptionId, paypalOrderId]);
    },
    async order(id) { return one(pool, `SELECT * FROM ${S}.card_orders WHERE id=$1`, [id]); },
    async orderByPaypal(paypalOrderId) { return one(pool, `SELECT * FROM ${S}.card_orders WHERE paypal_order_id=$1`, [paypalOrderId]); },
    async orderByCapture(captureId) { return one(pool, `SELECT * FROM ${S}.card_orders WHERE capture_id=$1`, [captureId]); },
    async contract(subscriptionId) { return one(pool, `SELECT * FROM ${S}.card_contracts WHERE subscription_id=$1`, [subscriptionId]); },
    async contractByVault(vaultId) { return one(pool, `SELECT * FROM ${S}.card_contracts WHERE vault_id=$1`, [vaultId]); },
    async subscription(id) { return one(pool, `SELECT * FROM ${S}.subscriptions WHERE id=$1`, [id]); },
    /** Orders of this member's card contract whose answer is not final yet (lost capture answer, PENDING capture). */
    async openOrders(subscriptionId) {
      return (await pool.query(`SELECT * FROM ${S}.card_orders WHERE subscription_id=$1 AND state = ANY($2) ORDER BY created_at`, [subscriptionId, OPEN])).rows.map(iso);
    },
    /** Only one capture request per order: 'created' -> 'capturing'. A second click or tab gets false. */
    async claimCapture(order, now = Date.now()) {
      const row = await one(pool, `UPDATE ${S}.card_orders SET state='capturing',updated_at=$2 WHERE id=$1 AND state='created' RETURNING id`, [order.id, new Date(now)]);
      return Boolean(row);
    },
    /** Move an order whose answer is not final (or that ended without money moving). Never touches a paid order. */
    async mark(order, state, failure = null, now = Date.now()) {
      if (!['created', 'capturing', 'pending', 'uncertain', 'declined', 'abandoned'].includes(state)) throw Error('INVALID_CARD_STATE');
      await pool.query(`UPDATE ${S}.card_orders SET state=$2,failure=COALESCE($3,failure),updated_at=$4
        WHERE id=$1 AND state IN ('creating','created','capturing','pending','uncertain')`, [order.id, state, code(failure), new Date(now)]);
    },
    /** An answer that cannot be settled safely: the order and its contract go to review, which stops every charge. */
    async review(order, failure, now = Date.now()) {
      return transaction(async db => {
        const { order: o, contract } = await lockAll(db, order.id);
        if (o.state !== 'paid') await db.query(`UPDATE ${S}.card_orders SET state='review',failure=$2,updated_at=$3 WHERE id=$1`, [o.id, code(failure) ?? 'REVIEW', new Date(now)]);
        if (contract.state !== 'ended') await db.query(`UPDATE ${S}.card_contracts SET state='review',end_reason=$2,updated_at=$3 WHERE subscription_id=$1`,
          [contract.subscription_id, code(failure) ?? 'REVIEW', new Date(now)]);
        return 'review';
      });
    },
    /**
     * Record a completed capture (first period or renewal) and grant exactly its period. Idempotent per capture id:
     * the same capture settles once whichever path (capture answer, webhook, scheduler) sees it first.
     * First period: the anchor is the capture time. Renewal n: period n from the original anchor, and the capture must
     * fall inside it. A second paid capture for a period that is already paid is recorded (money moved) but grants
     * nothing; that order and the contract go to review for a refund.
     */
    async settle(orderId, outcome, now = Date.now()) {
      if (!['paid', 'adverse'].includes(outcome?.state) || !/^[A-Za-z0-9-]{3,50}$/.test(outcome.captureId ?? '')) throw Error('INVALID_PAYMENT');
      return transaction(async db => {
        const { order, sub, contract } = await lockAll(db, orderId);
        if (order.currency !== sub.currency || order.minor !== sub.minor || outcome.currency !== sub.currency || outcome.minor !== sub.minor) throw Error('PAYMENT_MISMATCH');
        if (order.state === 'paid') {
          if (order.capture_id !== outcome.captureId) throw Error('PAYMENT_CONFLICT');
          return 'already-paid';
        }
        const at = new Date(now), period = periodOfMinor(sub.currency, sub.minor);
        const paid = await db.query(`INSERT INTO ${S}.payments(transaction_id,subscription_id,currency,minor,paid_at) VALUES ($1,$2,$3,$4,$5)
          ON CONFLICT DO NOTHING RETURNING transaction_id`, [outcome.captureId, sub.id, sub.currency, sub.minor, new Date(outcome.paidAt)]);
        if (!paid.rows.length) {
          const old = await one(db, `SELECT * FROM ${S}.payments WHERE transaction_id=$1`, [outcome.captureId]);
          if (old.subscription_id !== sub.id || old.currency !== sub.currency || old.minor !== sub.minor || Date.parse(old.paid_at) !== Date.parse(outcome.paidAt)) throw Error('PAYMENT_CONFLICT');
        }
        await db.query(`INSERT INTO ${S}.events(event_id,event_type,subscription_id,transaction_id) VALUES ($1,'PAYMENT.CAPTURE.COMPLETED',$2,$3)
          ON CONFLICT DO NOTHING`, [`card.${outcome.captureId}`, sub.id, outcome.captureId]);
        const duplicate = await one(db, `SELECT id FROM ${S}.card_orders WHERE subscription_id=$1 AND period_index=$2 AND state='paid' AND id<>$3`,
          [sub.id, order.period_index, order.id]);
        const first = order.purpose === 'first';
        const anchor = first ? outcome.paidAt : contract.anchor_at;
        const { periodStart, periodEnd } = cardPeriod(anchor, order.period_index, period);
        const inside = Date.parse(outcome.paidAt) >= Date.parse(periodStart) && Date.parse(outcome.paidAt) < Date.parse(periodEnd);
        const expected = first ? contract.state === 'pending' && contract.periods_paid === 0 : contract.periods_paid === order.period_index;
        if (duplicate || !inside || !expected) {
          await db.query(`UPDATE ${S}.card_orders SET state='review',capture_id=$2,failure=$3,updated_at=$4 WHERE id=$1`,
            [order.id, outcome.captureId, duplicate ? 'DUPLICATE_CHARGE' : 'PERIOD_MISMATCH', at]);
          await db.query(`UPDATE ${S}.card_contracts SET state='review',end_reason=$2,updated_at=$3 WHERE subscription_id=$1`,
            [sub.id, duplicate ? 'DUPLICATE_CHARGE' : 'PERIOD_MISMATCH', at]);
          return 'review';
        }
        await db.query(`INSERT INTO ${S}.periods(transaction_id,period_start,period_end) VALUES ($1,$2,$3) ON CONFLICT DO NOTHING`,
          [outcome.captureId, new Date(periodStart), new Date(periodEnd)]);
        const granted = await one(db, `SELECT * FROM ${S}.periods WHERE transaction_id=$1`, [outcome.captureId]);
        if (Date.parse(granted.period_start) !== Date.parse(periodStart) || Date.parse(granted.period_end) !== Date.parse(periodEnd)) throw Error('PERIOD_CONFLICT');
        await db.query(`UPDATE ${S}.card_orders SET state='paid',capture_id=$2,failure=NULL,updated_at=$3 WHERE id=$1`, [order.id, outcome.captureId, at]);
        if (first) {
          // The card is saved when PayPal says VAULTED with an id. APPROVED means PayPal is still saving it: the id comes
          // with VAULT.PAYMENT-TOKEN.CREATED. Anything else: this period is paid, but nothing can renew it.
          const saved = outcome.vault?.status === 'VAULTED' && outcome.vault.id, saving = outcome.vault?.status === 'APPROVED';
          const renewable = Boolean(saved || saving);
          await db.query(`UPDATE ${S}.card_contracts SET state=$2,anchor_at=$3,periods_paid=1,current_period_end=$4,vault_id=$5,customer_id=$6,
            brand=$7,last4=$8,expiry=$9,network_reference_id=$10,network_reference_date=$11,network=$12,end_reason=$13,
            stopped_at=$14,updated_at=$15 WHERE subscription_id=$1`,
            [sub.id, renewable ? 'active' : 'stopped', new Date(anchor), new Date(periodEnd), saved ? outcome.vault.id : null,
              outcome.vault?.customerId ?? null, outcome.card?.brand ?? null, outcome.card?.last4 ?? null, outcome.card?.expiry ?? null,
              outcome.network?.id ?? null, outcome.network?.date ?? null, outcome.network?.network ?? null,
              renewable ? null : 'NOT_VAULTED', renewable ? null : at, at]);
          await db.query(`UPDATE ${S}.subscriptions SET state=$2,updated_at=$3 WHERE id=$1`, [sub.id, renewable ? 'active' : 'cancelled', at]);
        } else {
          await db.query(`UPDATE ${S}.card_contracts SET periods_paid=$2,current_period_end=$3,failures=0,next_attempt_at=NULL,
            state=CASE WHEN state IN ('active','past_due') THEN 'active' ELSE state END,updated_at=$4 WHERE subscription_id=$1`,
            [sub.id, order.period_index + 1, new Date(periodEnd), at]);
          await db.query(`UPDATE ${S}.subscriptions SET state='active',updated_at=$2 WHERE id=$1 AND state='suspended'`, [sub.id, at]);
        }
        return 'paid';
      });
    },

    // ---- renewals (card-renewal.mjs)
    /** Contracts whose period has ended (plus a minute of clock margin) and that may be charged now: a saved card, no
     * review, no refund/reversal/dispute hold and no retry waiting. */
    async due(now, limit = 50) {
      return (await pool.query(`SELECT c.*,s.user_id,s.currency,s.minor FROM ${S}.card_contracts c JOIN ${S}.subscriptions s ON s.id=c.subscription_id
        WHERE c.state IN ('active','past_due') AND c.vault_id IS NOT NULL AND c.current_period_end <= $1
          AND (c.next_attempt_at IS NULL OR c.next_attempt_at <= $2) AND s.kind='card' AND s.state IN ('active','suspended')
          AND NOT EXISTS (SELECT 1 FROM ${S}.review_holds h WHERE h.subscription_id=s.id)
          AND NOT EXISTS (SELECT 1 FROM ${S}.payments p JOIN ${S}.adverse_transactions a USING(transaction_id) WHERE p.subscription_id=s.id)
        ORDER BY c.current_period_end LIMIT $3`, [new Date(now - RENEWAL_MARGIN), new Date(now), limit])).rows.map(iso);
    },
    /** Card orders whose answer is not final yet (both purposes), oldest first. */
    async openCharges(limit = 50) {
      return (await pool.query(`SELECT * FROM ${S}.card_orders WHERE state = ANY($1) ORDER BY created_at LIMIT $2`, [OPEN, limit])).rows.map(iso);
    },
    /**
     * Start renewal attempt n (= periods paid so far) under the contract lock. The partial unique index allows one live
     * charge per period, so a second worker cannot charge again; after MAX_RENEWAL_ATTEMPTS declines, nothing more.
     */
    async begin(row, now = Date.now()) {
      return transaction(async db => {
        const sub = await one(db, `SELECT * FROM ${S}.subscriptions WHERE id=$1 FOR UPDATE`, [row.subscription_id]);
        const c = await one(db, `SELECT * FROM ${S}.card_contracts WHERE subscription_id=$1 FOR UPDATE`, [row.subscription_id]);
        if (!sub || !c || !['active', 'past_due'].includes(c.state) || !c.vault_id || c.current_period_end !== row.current_period_end ||
            !['active', 'suspended'].includes(sub.state)) return { skip: 'changed' };
        if (Date.parse(c.current_period_end) > now - RENEWAL_MARGIN) return { skip: 'not-due' };
        const n = c.periods_paid;
        const live = await one(db, `SELECT id FROM ${S}.card_orders WHERE subscription_id=$1 AND period_index=$2 AND state IN ('capturing','pending','uncertain','paid','review')`, [sub.id, n]);
        if (live) return { skip: 'in-flight' };
        const tries = (await one(db, `SELECT count(*)::int AS n FROM ${S}.card_orders WHERE subscription_id=$1 AND period_index=$2`, [sub.id, n])).n;
        if (tries >= MAX_RENEWAL_ATTEMPTS) return { skip: 'exhausted' };
        const order = await one(db, `INSERT INTO ${S}.card_orders(id,subscription_id,purpose,period_index,attempt,currency,minor,capture_key,state,created_at,updated_at)
          VALUES ($1,$2,'renewal',$3,$4,$5,$6,$7,'capturing',$8,$8) RETURNING *`,
          [randomUUID(), sub.id, n, tries + 1, sub.currency, sub.minor, randomUUID(), new Date(now)]);
        return { order, contract: c, subscription: sub };
      });
    },
    async bindRenewal(order, paypalOrderId, now = Date.now()) {
      if (!/^[A-Z0-9]{8,32}$/.test(paypalOrderId ?? '')) throw Error('PAYMENT_MISMATCH');
      const row = await one(pool, `UPDATE ${S}.card_orders SET paypal_order_id=$2,updated_at=$3 WHERE id=$1 AND (paypal_order_id IS NULL OR paypal_order_id=$2) RETURNING *`,
        [order.id, paypalOrderId, new Date(now)]);
      if (!row) throw Error('PAYMENT_MISMATCH');
      return row;
    },
    /** PayPal refused a renewal: nothing was taken. Retry one day, then two more days later (by day 3, as for RESOLUTE);
     * after the last refusal the contract ends, the saved card is deleted and access ends with the paid period. */
    async declined(order, failure, now = Date.now()) {
      return transaction(async db => {
        const { order: o, contract } = await lockAll(db, order.id);
        if (o.state === 'paid' || o.purpose !== 'renewal') return 'ignored';
        await db.query(`UPDATE ${S}.card_orders SET state='declined',failure=COALESCE($2,failure),updated_at=$3 WHERE id=$1`, [o.id, code(failure) ?? 'DECLINED', new Date(now)]);
        if (!['active', 'past_due'].includes(contract.state) || contract.periods_paid !== o.period_index) return 'ignored';
        const last = o.attempt >= MAX_RENEWAL_ATTEMPTS;
        await db.query(`UPDATE ${S}.card_contracts SET failures=$2,state=$3,end_reason=$4,next_attempt_at=$5,token_delete_pending=$6,updated_at=$7 WHERE subscription_id=$1`,
          [contract.subscription_id, Math.min(o.attempt, MAX_RENEWAL_ATTEMPTS), last ? 'ended' : 'past_due', last ? 'DECLINED' : null,
            last ? null : new Date(now + RETRY_DELAYS[o.attempt - 1]), last && Boolean(contract.vault_id), new Date(now)]);
        await db.query(`UPDATE ${S}.subscriptions SET state=$2,updated_at=$3 WHERE id=$1 AND state IN ('active','suspended')`,
          [contract.subscription_id, last ? 'expired' : 'suspended', new Date(now)]);
        return last ? 'ended' : 'retry';
      });
    },
    /** End a contract that can no longer renew (expired card, no saved card, account gone). Charges nothing; access
     * stays until the paid period ends. The saved card, if any, is deleted at PayPal by the next run. */
    async end(subscriptionId, reason, now = Date.now()) {
      return transaction(async db => {
        const c = await one(db, `SELECT * FROM ${S}.card_contracts WHERE subscription_id=$1 FOR UPDATE`, [subscriptionId]);
        if (!c || !['active', 'past_due'].includes(c.state)) return false;
        await db.query(`UPDATE ${S}.card_contracts SET state='ended',end_reason=$2,next_attempt_at=NULL,token_delete_pending=$3,updated_at=$4 WHERE subscription_id=$1`,
          [subscriptionId, code(reason) ?? 'ENDED', Boolean(c.vault_id), new Date(now)]);
        await db.query(`UPDATE ${S}.subscriptions SET state=$2,updated_at=$3 WHERE id=$1 AND state IN ('active','suspended')`,
          [subscriptionId, Date.parse(c.current_period_end) > now ? 'cancelled' : 'expired', new Date(now)]);
        return true;
      });
    },
    /** A newer expiry PayPal reports for the saved card (card updater). */
    async updateExpiry(subscriptionId, expiry, now = Date.now()) {
      if (!/^[0-9]{4}-(0[1-9]|1[0-2])$/.test(expiry ?? '')) return;
      await pool.query(`UPDATE ${S}.card_contracts SET expiry=$2,updated_at=$3 WHERE subscription_id=$1 AND (expiry IS NULL OR expiry < $2)`, [subscriptionId, expiry, new Date(now)]);
    },

    // ---- cancellation, saved-card lifecycle
    /** Auto-renew off (the member's cancel): stop scheduling at once, keep access until the paid period ends, and mark
     * the saved card for deletion at PayPal. Idempotent. Returns the contract as it was, or null when there is none. */
    async stop(userId, subscriptionId, now = Date.now()) {
      return transaction(async db => {
        const sub = await one(db, `SELECT * FROM ${S}.subscriptions WHERE id=$1 AND user_id=$2 AND kind='card' FOR UPDATE`, [subscriptionId, userId]);
        if (!sub) return null;
        const c = await one(db, `SELECT * FROM ${S}.card_contracts WHERE subscription_id=$1 FOR UPDATE`, [sub.id]);
        if (!c) return null;
        if (['active', 'past_due'].includes(c.state)) {
          await db.query(`UPDATE ${S}.card_contracts SET state='stopped',stopped_at=$2,end_reason='MEMBER_CANCELLED',next_attempt_at=NULL,
            token_delete_pending=$3,updated_at=$2 WHERE subscription_id=$1`, [sub.id, new Date(now), Boolean(c.vault_id)]);
        } else if (c.state === 'review') {
          // Already charges nothing; the member's cancel still removes the saved card. The review itself stays.
          await db.query(`UPDATE ${S}.card_contracts SET token_delete_pending=$2,stopped_at=COALESCE(stopped_at,$3),updated_at=$3 WHERE subscription_id=$1`,
            [sub.id, Boolean(c.vault_id), new Date(now)]);
        } else if (c.state === 'pending') {
          await db.query(`UPDATE ${S}.card_contracts SET state='ended',end_reason='MEMBER_CANCELLED',updated_at=$2 WHERE subscription_id=$1`, [sub.id, new Date(now)]);
          await db.query(`UPDATE ${S}.card_orders SET state='abandoned',failure='MEMBER_CANCELLED',updated_at=$2 WHERE subscription_id=$1 AND state IN ('creating','created')`, [sub.id, new Date(now)]);
        }
        if (['active', 'suspended', 'creating'].includes(sub.state)) {
          await db.query(`UPDATE ${S}.subscriptions SET state=$2,updated_at=$3 WHERE id=$1`, [sub.id, sub.state === 'creating' ? 'expired' : 'cancelled', new Date(now)]);
        }
        return c;
      });
    },
    async tokensToDelete(limit = 25) {
      return (await pool.query(`SELECT subscription_id,vault_id FROM ${S}.card_contracts WHERE token_delete_pending AND vault_id IS NOT NULL
        ORDER BY updated_at LIMIT $1`, [limit])).rows.map(iso);
    },
    /** PayPal deleted the saved card (our DELETE, or the member removed it at PayPal): forget the token. The brand and
     * last 4 stay for the payment history. A renewing contract stops; access stays until the paid period ends. */
    async tokenGone(vaultId, reason, now = Date.now()) {
      if (!/^[A-Za-z0-9_-]{1,64}$/.test(vaultId ?? '')) throw Error('INVALID_EVENT');
      return transaction(async db => {
        const c = await one(db, `SELECT * FROM ${S}.card_contracts WHERE vault_id=$1 FOR UPDATE`, [vaultId]);
        if (!c) return 'unknown';
        const renewing = ['active', 'past_due'].includes(c.state);
        await db.query(`UPDATE ${S}.card_contracts SET vault_id=NULL,token_delete_pending=false,token_deleted_at=$2,
          state=CASE WHEN state IN ('active','past_due') THEN 'stopped' ELSE state END,
          end_reason=CASE WHEN state IN ('active','past_due') THEN $3 ELSE end_reason END,
          stopped_at=CASE WHEN state IN ('active','past_due') THEN $2 ELSE stopped_at END,updated_at=$2 WHERE subscription_id=$1`,
          [c.subscription_id, new Date(now), code(reason) ?? 'TOKEN_DELETED']);
        if (renewing) await db.query(`UPDATE ${S}.subscriptions SET state='cancelled',updated_at=$2 WHERE id=$1 AND state IN ('active','suspended')`, [c.subscription_id, new Date(now)]);
        return renewing ? 'stopped' : 'forgotten';
      });
    },
    /** VAULT.PAYMENT-TOKEN.CREATED after PayPal said APPROVED at capture: attach the token to the paid first order's contract. */
    async tokenCreated(paypalOrderId, vault, now = Date.now()) {
      if (!/^[A-Za-z0-9_-]{1,64}$/.test(vault?.id ?? '') || !/^[A-Z0-9]{8,32}$/.test(paypalOrderId ?? '')) throw Error('INVALID_EVENT');
      const row = await one(pool, `UPDATE ${S}.card_contracts c SET vault_id=$2,customer_id=COALESCE($3,customer_id),updated_at=$4
        FROM ${S}.card_orders o WHERE o.subscription_id=c.subscription_id AND o.paypal_order_id=$1 AND o.purpose='first' AND o.state='paid'
          AND c.vault_id IS NULL AND c.token_deleted_at IS NULL AND c.state IN ('active','past_due') RETURNING c.subscription_id`,
        [paypalOrderId, vault.id, /^[A-Za-z0-9_-]{1,64}$/.test(vault.customerId ?? '') ? vault.customerId : null, new Date(now)]);
      return row ? 'attached' : 'ignored';
    },
    /** Refund, reversal or dispute on a card payment: no further charges until the operator has reviewed it. */
    async holdContract(subscriptionId, reason, now = Date.now()) {
      await pool.query(`UPDATE ${S}.card_contracts SET state='review',end_reason=$2,next_attempt_at=NULL,updated_at=$3
        WHERE subscription_id=$1 AND state IN ('pending','active','past_due')`, [subscriptionId, code(reason) ?? 'REVIEW', new Date(now)]);
    },

    // ---- receipts and notices: a hash key and a state; never the address or the text
    async noticesDue(now, { upcomingDays = { year: 30 } } = {}) {
      const at = new Date(now), since = new Date(now - NOTICE_LOOKBACK);
      const receipts = (await pool.query(`SELECT o.id AS order_id,o.subscription_id,s.user_id,'receipt' AS kind,NULL::timestamptz AS period_end
        FROM ${S}.card_orders o JOIN ${S}.subscriptions s ON s.id=o.subscription_id
        WHERE o.state='paid' AND o.updated_at > $1 AND NOT EXISTS (SELECT 1 FROM ${S}.card_notices n WHERE n.order_id=o.id AND n.state IN ('mail','skipped'))
        ORDER BY o.updated_at LIMIT 50`, [since])).rows;
      const upcoming = [];
      for (const [period, days] of Object.entries(upcomingDays)) {
        if (!Number.isInteger(days) || days < 1 || days > 60) continue;
        const minor = period === 'year' ? [29800, 20000] : [2980, 2000];
        upcoming.push(...(await pool.query(`SELECT NULL::uuid AS order_id,c.subscription_id,s.user_id,'upcoming' AS kind,c.current_period_end AS period_end
          FROM ${S}.card_contracts c JOIN ${S}.subscriptions s ON s.id=c.subscription_id
          WHERE c.state='active' AND c.vault_id IS NOT NULL AND s.minor = ANY($3) AND c.current_period_end > $1 AND c.current_period_end <= $2
          LIMIT 50`, [at, new Date(now + days * 86400000), minor])).rows);
      }
      const ended = (await pool.query(`SELECT NULL::uuid AS order_id,c.subscription_id,s.user_id,
          CASE WHEN c.end_reason='CARD_EXPIRED' THEN 'card_expired' WHEN c.end_reason='NOT_VAULTED' THEN 'not_saved' ELSE 'failed' END AS kind,c.current_period_end AS period_end
        FROM ${S}.card_contracts c JOIN ${S}.subscriptions s ON s.id=c.subscription_id
        WHERE ((c.state='ended' AND c.end_reason IN ('DECLINED','CARD_EXPIRED','NO_SAVED_CARD')) OR (c.state='stopped' AND c.end_reason='NOT_VAULTED'))
          AND c.updated_at > $1 LIMIT 50`, [since])).rows;
      return [...receipts, ...upcoming, ...ended].map(iso).map(n => ({ ...n, key: noticeKey(n) }));
    },
    /** Claim before sending. A notice already sent (or skipped) is never sent again; a failed one is retried a few times. */
    async claimNotice(n, now = Date.now()) {
      const row = await one(pool, `INSERT INTO ${S}.card_notices(notice_key,subscription_id,order_id,kind,period_end,state,attempts,created_at,updated_at)
        VALUES ($1,$2,$3,$4,$5,'claimed',1,$6,$6) ON CONFLICT (notice_key) DO UPDATE SET state='claimed',attempts=${S}.card_notices.attempts+1,updated_at=$6
        WHERE ${S}.card_notices.state='failed' AND ${S}.card_notices.attempts<3 RETURNING notice_key`,
        [n.key, n.subscription_id, n.order_id ?? null, n.kind, n.period_end ? new Date(n.period_end) : null, new Date(now)]);
      return Boolean(row);
    },
    async finishNotice(n, state, now = Date.now()) {
      if (!['mail', 'failed', 'skipped'].includes(state)) throw Error('INVALID_NOTICE');
      await pool.query(`UPDATE ${S}.card_notices SET state=$2,updated_at=$3 WHERE notice_key=$1 AND state='claimed'`, [n.key, state, new Date(now)]);
    },
    /** What a receipt prints: amount, date, period and the card's brand / last 4. Never the token. */
    async receipt(orderId) {
      return one(pool, `SELECT o.id,o.currency,o.minor,o.purpose,p.paid_at,g.period_start,g.period_end,c.brand,c.last4
        FROM ${S}.card_orders o JOIN ${S}.payments p ON p.transaction_id=o.capture_id JOIN ${S}.periods g ON g.transaction_id=o.capture_id
        JOIN ${S}.card_contracts c ON c.subscription_id=o.subscription_id WHERE o.id=$1 AND o.state='paid'`, [orderId]);
    },
  };
  return store;
}
export const MAX_RENEWAL_ATTEMPTS = 3;
/** Declined renewals: the period-end day, one day later, then two more days later (day 3); then the contract ends. */
export const RETRY_DELAYS = Object.freeze([86400000, 2 * 86400000]);
/** Charge a minute after the period ends, so the capture always falls inside the new period whatever the clock skew. */
export const RENEWAL_MARGIN = 60000;
const NOTICE_LOOKBACK = 30 * 86400000;
export const noticeKey = n => createHash('sha256').update(`tech-phase-card-notice-v1\n${n.subscription_id}\n${n.kind}\n${n.order_id ?? ''}\n${n.period_end ? new Date(n.period_end).toISOString() : ''}`).digest('hex').slice(0, 32);
