import { neverAttached } from './stale-checkout.mjs';
import { logCheckoutClosed } from './checkout-log.mjs';
import { randomUUID } from 'node:crypto';
import { orderCode, PRO_CARD_OFFERS } from './robot-payment.mjs';
import { bankRenewal } from './pro-renewal.mjs';
// Ledger writes for ROBOT PAYMENT card subscriptions (db/tech-phase/014_robot_payment.sql). Same tables as PayPal:
// subscriptions (provider='robotpayment'), payments, periods; the existing events table records each kickback once
// (event_id rp:<kind>:<gid>:<rst>, event_type ROBOT_PAYMENT.<OUTCOME>), so member erasure needs no change.
// Only used while ROBOT_PAYMENT_ENABLED=true, so a database without 014 is never queried for these columns.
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
  const one = async (db, sql, args) => (await db.query(sql, args)).rows[0] ?? null;
  return {
    /** Open (or resume) the member's card checkout. Refuses while another contract (e.g. PayPal) is open. */
    async reserve(userId, period, termsVersion, consentAt) {
      const offer = PRO_CARD_OFFERS[period];
      if (!offer || typeof userId !== 'string' || !userId || userId.length > 128 || !termsVersion || !Number.isFinite(Date.parse(consentAt))) throw Error('INVALID_CHECKOUT');
      const at = Date.now();
      let closed = null;
      const row = await transaction(async db => {
        let open = await one(db, `SELECT * FROM ${S}.subscriptions WHERE user_id=$1 AND state NOT IN ('cancelled','expired') FOR UPDATE`, [userId]);
        // A PayPal checkout that never got a PayPal subscription (create failed, e.g. PayPal refused it) is not a contract: the member
        // never saw an approval link, so nothing can be approved or charged. It must not block the card (owner, Dec 6).
        if (open && open.provider !== 'robotpayment' && neverAttached(open, at, 0)) {
          await db.query(`UPDATE ${S}.subscriptions SET state='expired',updated_at=now() WHERE id=$1 AND state='creating' AND paypal_id IS NULL`, [open.id]);
          closed = open;
          open = null;
        }
        // An unpaid card checkout is replaced or resumed below; anything else open (paid card, PayPal) is a contract.
        if (open && (open.provider !== 'robotpayment' || open.state !== 'creating')) throw Error('EXISTING_SUBSCRIPTION');
        // Yearly is for first-time PRO members only (owner, Dec 7): any recorded Tech Phase PRO payment (PayPal or card) refuses it,
        // also when resuming an unpaid yearly card checkout opened before this rule.
        // Renewing a bank-paid year inside its window (owner, Dec 11; pro-renewal.mjs) is the one exception.
        if (offer.period === 'year' && await one(db, `SELECT 1 FROM ${S}.payments p JOIN ${S}.subscriptions s ON s.id=p.subscription_id WHERE s.user_id=$1 LIMIT 1`, [userId])
          && !(await bankRenewal(db, mode, userId, at)).open)
          throw Error('YEARLY_FIRST_TIME_ONLY');
        if (open) {
          // An unpaid card checkout for another period is replaced.
          // Whether the open card checkout was resumed (TECH_PHASE_CHECKOUT_CREATED). Not enumerable: the row itself is unchanged.
          if (open.minor === offer.minor) return Object.defineProperty(open, 'resumed', { value: true, enumerable: false });
          await db.query(`UPDATE ${S}.subscriptions SET state='expired',updated_at=now() WHERE id=$1 AND state='creating'`, [open.id]);
        }
        const id = randomUUID();
        return one(db, `INSERT INTO ${S}.subscriptions(id,user_id,currency,minor,terms_version,terms_consent_at,provider,rp_code)
          VALUES ($1,$2,'JPY',$3,$4,$5,'robotpayment',$6) RETURNING *`, [id, userId, offer.minor, termsVersion, new Date(consentAt), orderCode('P', id)]);
      });
      // Logged only once committed: YEARLY_FIRST_TIME_ONLY / EXISTING_SUBSCRIPTION above roll the close back.
      if (closed) logCheckoutClosed({ reason: 'never-attached', source: 'card-checkout', provider: 'paypal', previousState: closed.state,
        currency: closed.currency, minor: closed.minor, createdAt: closed.created_at, now: at });
      return row;
    },
    /** Before a PayPal checkout: an abandoned, unpaid card checkout must not block it. */
    async releaseUnpaid(userId) {
      await pool.query(`UPDATE ${S}.subscriptions SET state='expired',updated_at=now()
        WHERE user_id=$1 AND provider='robotpayment' AND state='creating' AND rp_first_gid IS NULL`, [userId]);
    },
    async byCode(code) { return one(pool, `SELECT * FROM ${S}.subscriptions WHERE rp_code=$1 AND provider='robotpayment'`, [code]); },
    async byAcid(acid) { return one(pool, `SELECT * FROM ${S}.subscriptions WHERE rp_acid=$1 AND provider='robotpayment'`, [acid]); },
    async get(userId, id) { return one(pool, `SELECT * FROM ${S}.subscriptions WHERE user_id=$1 AND id=$2 AND provider='robotpayment'`, [userId, id]); },
    async latest(userId) {
      // An abandoned card form (never charged) is not the contract: a paid contract comes first, then open ones (owner, Dec 6).
      return one(pool, `SELECT * FROM ${S}.subscriptions WHERE user_id=$1 AND provider='robotpayment'
        ORDER BY (rp_first_gid IS NOT NULL) DESC, (state NOT IN ('cancelled','expired')) DESC, created_at DESC, id DESC LIMIT 1`, [userId]);
    },
    /**
     * Apply one kickback exactly once. apply(db, sub) runs inside the same transaction, after the notice row is written
     * and with the subscription row locked. A repeated kickback (same key) returns { duplicate: true } and changes nothing.
     */
    async notice(key, subscriptionId, outcome, apply) {
      return transaction(async db => {
        const sub = await one(db, `SELECT * FROM ${S}.subscriptions WHERE id=$1 AND provider='robotpayment' FOR UPDATE`, [subscriptionId]);
        if (!sub) throw Error('SUBSCRIPTION_NOT_FOUND');
        const type = `ROBOT_PAYMENT.${outcome.toUpperCase().replaceAll('-', '_')}`, transactionId = `RP${key.split(':')[2]}`;
        const inserted = await db.query(`INSERT INTO ${S}.events(event_id,event_type,subscription_id,transaction_id) VALUES ($1,$2,$3,$4)
          ON CONFLICT DO NOTHING RETURNING event_id`, [key, type, subscriptionId, transactionId]);
        if (!inserted.rows.length) {
          const old = await one(db, `SELECT * FROM ${S}.events WHERE event_id=$1`, [key]);
          if (old.subscription_id !== subscriptionId || old.event_type !== type) throw Error('EVENT_CONFLICT');
          return { duplicate: true, subscription: sub };
        }
        return { duplicate: false, subscription: await apply(db, sub) };
      });
    },
    /** Inside notice(): record a paid charge and the access it buys (immutable rows keyed by ROBOT PAYMENT's gid). */
    async pay(db, sub, { gid, paidAt, periodStart, periodEnd }) {
      const transactionId = `RP${gid}`;
      await db.query(`INSERT INTO ${S}.payments(transaction_id,subscription_id,currency,minor,paid_at) VALUES ($1,$2,'JPY',$3,$4)`,
        [transactionId, sub.id, sub.minor, new Date(paidAt)]);
      await db.query(`INSERT INTO ${S}.periods(transaction_id,period_start,period_end) VALUES ($1,$2,$3)`,
        [transactionId, new Date(periodStart), new Date(periodEnd)]);
    },
    /** Inside notice(): the end of the latest paid period of this subscription (null before the first payment). */
    async lastPeriodEnd(db, id) {
      const row = await one(db, `SELECT max(r.period_end) AS until FROM ${S}.periods r JOIN ${S}.payments p ON p.transaction_id=r.transaction_id
        WHERE p.subscription_id=$1`, [id]);
      return row?.until ? new Date(row.until).toISOString() : null;
    },
    async update(db, id, fields) {
      const allowed = ['state', 'rp_acid', 'rp_first_gid', 'rp_anchor_at', 'next_billing_at', 'cancel_requested_at', 'card_notice'];
      const keys = Object.keys(fields);
      if (!keys.length || keys.some(k => !allowed.includes(k))) throw Error('INVALID_UPDATE');
      const sets = keys.map((k, i) => `${k}=$${i + 2}`).join(',');
      return one(db, `UPDATE ${S}.subscriptions SET ${sets},updated_at=now() WHERE id=$1 RETURNING *`, [id, ...keys.map(k => fields[k])]);
    },
    async hasOtherOpen(db, userId, id) {
      return Boolean(await one(db, `SELECT 1 FROM ${S}.subscriptions WHERE user_id=$1 AND id<>$2 AND state NOT IN ('cancelled','expired')`, [userId, id]));
    },
    async requestCancel(userId, id) {
      return one(pool, `UPDATE ${S}.subscriptions SET cancel_requested_at=COALESCE(cancel_requested_at,now()),updated_at=now()
        WHERE user_id=$1 AND id=$2 AND provider='robotpayment' RETURNING *`, [userId, id]);
    },
    async stopped(userId, id) {
      return one(pool, `UPDATE ${S}.subscriptions SET state='cancelled',cancel_requested_at=COALESCE(cancel_requested_at,now()),updated_at=now()
        WHERE user_id=$1 AND id=$2 AND provider='robotpayment' RETURNING *`, [userId, id]);
    },
  };
}
