import { createHash, randomUUID } from 'node:crypto';
import { addYear, reject } from './policy.mjs';
import { isGuest } from './guest.mjs';
import { PENDING_LIMIT, NOTICE_WINDOW } from './renewal-store.mjs';

// RESOLUTE bought by card renews every year through ROBOT PAYMENT's automatic billing (自動課金, owner order Dec 13;
// db/resolute/041_card_renewal.sql). ROBOT PAYMENT charges the card on the renewal day by itself and tells us by its
// automatic-billing notice (自動課金結果通知URL); this ledger only records what it did. Nothing here charges a card.
// The buyer is always the first order's user_id (a member, or a guest until the purchase is received into an account), so a claim or
// an erasure needs no change here. Every write runs inside the payment store's per-member lock (store.tx), like renewal-store.mjs.
export const CARD_RENEWAL_CONSENT_VERSION = 'resolute-card-auto-renewal-v1';
/** A renewal day this long ago with no notice from ROBOT PAYMENT is flagged for the owner (its charge runs from 05:00 JST). */
export const CARD_NOTICE_GRACE = 2 * 86400000;
/** Plans whose charge failed and ROBOT PAYMENT retries (7 days later) or stopped after failures: the member is told within this. */
const FAILED_WINDOW = 30 * 86400000;
/** Plan states that ROBOT PAYMENT can still charge. stop_requested: the member pressed stop, ROBOT PAYMENT has not confirmed it yet. */
export const CARD_PLAN_OPEN = Object.freeze(['active', 'retrying', 'stop_requested']);
const iso = row => row && Object.fromEntries(Object.entries(row).map(([k, v]) => [k, v instanceof Date ? v.toISOString() : v]));
export const cardNoticeKey = (orderId, periodEnd, kind) =>
  createHash('sha256').update(`resolute-card-renewal-notice-v1\n${orderId}\n${new Date(periodEnd).toISOString()}\n${kind}`).digest('hex').slice(0, 32);
const digits = v => typeof v === 'string' && /^\d{1,20}$/.test(v);

export function cardRenewalStore(pool, store) {
  const S = 'resolute_payments_live';
  let known = false;
  const planOf = async (db, orderId, lock = false) => iso((await db.query(`SELECT * FROM ${S}.card_renewal_plans WHERE order_id=$1${lock ? ' FOR UPDATE' : ''}`, [orderId])).rows[0]);
  const ownerOf = async (db, orderId) => (await db.query(`SELECT user_id FROM ${S}.orders WHERE id=$1`, [orderId])).rows[0]?.user_id ?? null;
  return {
    /** Whether 041 is applied. Without it a RESOLUTE card order is refused while card automatic renewal is switched on. */
    async ready() {
      if (known) return true;
      try { known = (await pool.query('SELECT to_regclass($1) IS NOT NULL AS ok', [`${S}.card_renewal_plans`])).rows[0]?.ok === true; }
      catch { known = false; }
      return known;
    },
    /**
     * Keep ROBOT PAYMENT's numbers for a paid card first purchase that asked for the yearly automatic billing. Once per order.
     * The renewal day is the end of the first year: the grant's end for a member, a year from the payment for a guest (the
     * same date the grant gets when the purchase is received). Returns 'enrolled' | 'already-enrolled' | 'not-eligible'.
     */
    async enroll(orderId, { gid, acid, acam = null }, now) {
      if (!digits(gid) || !digits(acid)) reject('INVALID_KICKBACK', 400);
      const user = await ownerOf(pool, orderId);
      if (!user) reject('ORDER_NOT_FOUND', 404);
      return store.tx(user, async db => {
        const order = iso((await db.query(`SELECT * FROM ${S}.orders WHERE id=$1 FOR UPDATE`, [orderId])).rows[0]);
        const wanted = order?.quote?.cardRenewal;
        if (!order || order.state !== 'paid' || order.quote.provider !== 'robotpayment' || order.quote.kind !== 'initial' || !wanted ||
            !Number.isInteger(wanted.minor) || order.capture_id !== `RP${gid}`) return 'not-eligible';
        const existing = await planOf(db, orderId, true);
        if (existing) return existing.rp_acid === acid ? 'already-enrolled' : 'not-eligible';
        const grant = (await db.query(`SELECT expires_at FROM ${S}.grants WHERE order_id=$1`, [orderId])).rows[0];
        const renewalAt = grant ? new Date(grant.expires_at) : new Date(addYear(order.paid_at));
        const language = (order.quote.pageLanguage ?? order.quote.language) === 'en' ? 'en' : 'ja';
        await db.query(`INSERT INTO ${S}.card_renewal_plans(order_id,rp_gid,rp_acid,card_minor,language,consent_at,consent_version,next_renewal_at,created_at,updated_at)
          VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$9)`, [orderId, gid, acid, Number.isInteger(acam) ? acam : wanted.minor, language,
          new Date(order.quote.termsConsentAt ?? order.created_at), CARD_RENEWAL_CONSENT_VERSION, renewalAt, new Date(now)]);
        await store.audit(db, orderId, 'CARD_AUTO_RENEWAL_ENROLLED');
        return 'enrolled';
      });
    },
    /** The plan for a first card order (ROBOT PAYMENT's notices name it by its order code), with its buyer. */
    async byOrder(orderId) {
      const row = iso((await pool.query(`SELECT p.*, o.user_id FROM ${S}.card_renewal_plans p JOIN ${S}.orders o ON o.id=p.order_id WHERE p.order_id=$1`, [orderId])).rows[0]);
      return row ?? null;
    },
    /** The member's newest card plan (a member has one RESOLUTE first purchase). */
    async ofUser(user) {
      return iso((await pool.query(`SELECT p.*, o.user_id FROM ${S}.card_renewal_plans p JOIN ${S}.orders o ON o.id=p.order_id
        WHERE o.user_id=$1 ORDER BY p.created_at DESC LIMIT 1`, [user])).rows[0]) ?? null;
    },
    /** Whether this automatic-billing notice was already recorded. */
    async seen(key) {
      return (await pool.query(`SELECT 1 FROM ${S}.card_renewal_events WHERE notice_key=$1`, [key])).rows.length > 0;
    },
    /**
     * A yearly charge that ROBOT PAYMENT reports as made: the renewal order for it (one per 決済番号, so a repeated notice finds the
     * same order). Members: 'capturing', then the engine grants the year with store.paid. A guest who has not received the purchase
     * into an account has no access to extend: nothing is created ({ guest:true }), the engine records it for the owner.
     */
    async renewalOrder(plan, gid, makeQuote, now) {
      if (isGuest(plan.user_id)) return { guest: true };
      return store.tx(plan.user_id, async db => {
        const found = iso((await db.query(`SELECT * FROM ${S}.orders WHERE user_id=$1 AND quote->>'renewalOf'=$2 AND quote->>'rpGid'=$3`, [plan.user_id, plan.order_id, gid])).rows[0]);
        if (found) return { order: found, repeated: true };
        const q = { ...makeQuote(), provider: 'robotpayment', pageLanguage: plan.language, renewalOf: plan.order_id, rpGid: gid };
        const { rows } = await db.query(`INSERT INTO ${S}.orders(id,user_id,request_key,capture_key,quote,state,created_at,expires_at,capture_checked_at)
          VALUES ($1,$2,$3,$4,$5,'capturing',$6,$7,$6) RETURNING *`, [randomUUID(), plan.user_id, randomUUID(), randomUUID(), q, new Date(now), new Date(now + PENDING_LIMIT)]);
        await store.audit(db, rows[0].id, 'CARD_AUTO_RENEWAL_CHARGED');
        return { order: iso(rows[0]), repeated: false };
      });
    },
    /**
     * Record one automatic-billing notice once (notice key rp:auto:<gid>:<rst>) and move the plan.
     * renewed: next renewal = the renewal order's grant end (or a year on, for a guest); a stop the member asked for but ROBOT PAYMENT
     * did not apply in time stays asked, and the owner is told. retrying: ROBOT PAYMENT tries again 7 days later. stopped-after-failure:
     * no more charges (failed). stopped: ROBOT PAYMENT confirmed the stop.
     */
    async record(plan, key, outcome, { renewalOrderId = null, amount = null, review = null } = {}, now) {
      return store.tx(plan.user_id, async db => {
        const done = await db.query(`INSERT INTO ${S}.card_renewal_events(notice_key,order_id,outcome,renewal_order_id,created_at) VALUES ($1,$2,$3,$4,$5)
          ON CONFLICT (notice_key) DO NOTHING RETURNING notice_key`, [key, plan.order_id, outcome, renewalOrderId, new Date(now)]);
        if (!done.rows.length) return 'duplicate';
        const p = await planOf(db, plan.order_id, true), at = new Date(now);
        if (outcome === 'renewed') {
          let next = null;
          if (renewalOrderId) next = (await db.query(`SELECT expires_at FROM ${S}.grants WHERE order_id=$1`, [renewalOrderId])).rows[0]?.expires_at ?? null;
          if (!next) next = new Date(addYear(p.next_renewal_at));
          const state = review ? 'review' : p.state === 'stop_requested' ? 'stop_requested' : ['stopped', 'failed'].includes(p.state) ? p.state : 'active';
          await db.query(`UPDATE ${S}.card_renewal_plans SET next_renewal_at=$2,state=$3,end_reason=CASE WHEN $4::text IS NULL THEN end_reason ELSE $4 END,
            card_minor=CASE WHEN $5::int IS NULL THEN card_minor ELSE $5 END,updated_at=$6 WHERE order_id=$1`, [p.order_id, next, state, review, amount, at]);
          if (review) await store.audit(db, p.order_id, review, true, `${p.order_id}:${review}:${key}`);
          if (['stop_requested', 'stopped', 'failed'].includes(p.state)) await store.audit(db, p.order_id, 'CARD_RENEWAL_CHARGED_AFTER_STOP', true, `${p.order_id}:CARD_RENEWAL_CHARGED_AFTER_STOP:${key}`);
          return 'processed';
        }
        if (outcome === 'retrying') {
          if (CARD_PLAN_OPEN.includes(p.state)) await db.query(`UPDATE ${S}.card_renewal_plans SET state=CASE WHEN state='stop_requested' THEN state ELSE 'retrying' END,updated_at=$2 WHERE order_id=$1`, [p.order_id, at]);
          await store.audit(db, p.order_id, 'CARD_AUTO_RENEWAL_DECLINED');
          return 'processed';
        }
        if (outcome === 'stopped-after-failure') {
          await db.query(`UPDATE ${S}.card_renewal_plans SET state='failed',end_reason='CARD_DECLINED',stopped_at=$2,updated_at=$2 WHERE order_id=$1 AND state<>'stopped'`, [p.order_id, at]);
          await store.audit(db, p.order_id, 'CARD_AUTO_RENEWAL_FAILED', true, `${p.order_id}:CARD_AUTO_RENEWAL_FAILED:${key}`);
          return 'processed';
        }
        await db.query(`UPDATE ${S}.card_renewal_plans SET state='stopped',stopped_at=$2,updated_at=$2,
          end_reason=CASE WHEN stop_requested_at IS NULL THEN 'STOPPED_AT_PROVIDER' ELSE 'STOPPED_BY_MEMBER' END WHERE order_id=$1 AND state<>'failed'`, [p.order_id, at]);
        await store.audit(db, p.order_id, 'CARD_AUTO_RENEWAL_STOPPED');
        return 'processed';
      });
    },
    /** The member pressed stop and ROBOT PAYMENT's stop API is not available: they finish on its stop form; its notice ends the plan. */
    async requestStop(plan, now) {
      return store.tx(plan.user_id, async db => {
        const { rows } = await db.query(`UPDATE ${S}.card_renewal_plans SET state='stop_requested',stop_requested_at=COALESCE(stop_requested_at,$2),updated_at=$2
          WHERE order_id=$1 AND state IN ('active','retrying') RETURNING order_id`, [plan.order_id, new Date(now)]);
        if (rows.length) await store.audit(db, plan.order_id, 'CARD_AUTO_RENEWAL_STOP_REQUESTED');
        return rows.length > 0;
      });
    },
    /** The member changed their mind before finishing on ROBOT PAYMENT's stop form: the plan simply stays on. */
    async keep(plan, now) {
      return store.tx(plan.user_id, async db => {
        await db.query(`UPDATE ${S}.card_renewal_plans SET state='active',stop_requested_at=NULL,updated_at=$2 WHERE order_id=$1 AND state='stop_requested'`, [plan.order_id, new Date(now)]);
      });
    },
    /** ROBOT PAYMENT's stop API answered OK: the plan is stopped now. */
    async stoppedNow(plan, now) {
      return store.tx(plan.user_id, async db => {
        await db.query(`UPDATE ${S}.card_renewal_plans SET state='stopped',stopped_at=$2,stop_requested_at=COALESCE(stop_requested_at,$2),end_reason='STOPPED_BY_MEMBER',updated_at=$2
          WHERE order_id=$1 AND state IN ('active','retrying','stop_requested')`, [plan.order_id, new Date(now)]);
        await store.audit(db, plan.order_id, 'CARD_AUTO_RENEWAL_STOPPED');
      });
    },

    // ---- renewal job: e-mails and the owner's check
    /**
     * E-mails due: 30 days before the renewal day (upcoming_card, also while a stop is asked but not confirmed: ROBOT PAYMENT would
     * still charge), after a failed charge that ROBOT PAYMENT retries (retrying_card), and after it stopped trying (failed_card).
     * Each row carries the buyer (member id, or the guest's address from 037) and ROBOT PAYMENT's two numbers for its stop form.
     */
    async noticesDue(now) {
      const at = new Date(now), window = new Date(now + NOTICE_WINDOW), since = new Date(now - FAILED_WINDOW);
      const { rows } = await pool.query(`SELECT p.order_id, p.rp_gid, p.rp_acid, p.card_minor, p.language, p.next_renewal_at AS period_end, p.state, o.user_id,
          (SELECT b.email FROM ${S}.guest_card_buyers b WHERE b.order_id=p.order_id) AS guest_email,
          CASE WHEN p.state IN ('active','stop_requested') THEN 'upcoming_card' WHEN p.state='retrying' THEN 'retrying_card' ELSE 'failed_card' END AS kind
        FROM ${S}.card_renewal_plans p JOIN ${S}.orders o ON o.id=p.order_id
        WHERE (p.state IN ('active','stop_requested') AND p.next_renewal_at > $1 AND p.next_renewal_at <= $2)
           OR (p.state IN ('retrying','failed') AND p.updated_at > $3)
        ORDER BY p.next_renewal_at LIMIT 200`, [at, window, since]);
      return rows.map(iso).map(r => ({ ...r, key: cardNoticeKey(r.order_id, r.period_end, r.kind) }));
    },
    async claimNotice(n, now) {
      const { rows } = await pool.query(`INSERT INTO ${S}.card_renewal_notices(notice_key,order_id,period_end,kind,state,attempts,created_at,updated_at)
        VALUES ($1,$2,$3,$4,'claimed',1,$5,$5) ON CONFLICT (notice_key) DO UPDATE SET state='claimed',attempts=${S}.card_renewal_notices.attempts+1,updated_at=$5
        WHERE ${S}.card_renewal_notices.state='failed' AND ${S}.card_renewal_notices.attempts<3 RETURNING notice_key`,
        [n.key, n.order_id, new Date(n.period_end), n.kind, new Date(now)]);
      return rows.length > 0;
    },
    async finishNotice(n, state, now) {
      await pool.query(`UPDATE ${S}.card_renewal_notices SET state=$2,updated_at=$3 WHERE notice_key=$1 AND state='claimed'`, [n.key, state, new Date(now)]);
    },
    /** Renewal days passed CARD_NOTICE_GRACE ago with no notice from ROBOT PAYMENT: flagged once per plan and year for the owner. */
    async overdue(now) {
      const { rows } = await pool.query(`SELECT p.order_id, p.next_renewal_at, o.user_id FROM ${S}.card_renewal_plans p JOIN ${S}.orders o ON o.id=p.order_id
        WHERE p.state IN ('active','stop_requested') AND p.next_renewal_at < $1 LIMIT 50`, [new Date(now - CARD_NOTICE_GRACE)]);
      let flagged = 0;
      for (const r of rows.map(iso)) {
        await store.tx(r.user_id, db => store.audit(db, r.order_id, 'CARD_RENEWAL_NOT_NOTIFIED', true, `${r.order_id}:CARD_RENEWAL_NOT_NOTIFIED:${r.next_renewal_at}`));
        flagged++;
      }
      return flagged;
    },
    /** The registered fee differs from what the terms say for this buyer now (PRO status changed): flagged once per plan and year. */
    async priceDiffers(n) {
      await store.tx(n.user_id, db => store.audit(db, n.order_id, 'CARD_RENEWAL_PRICE_DIFFERS', true, `${n.order_id}:CARD_RENEWAL_PRICE_DIFFERS:${n.period_end}`));
    },
  };
}
