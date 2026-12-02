import { randomUUID } from 'node:crypto';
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

  };
  return store;
}
