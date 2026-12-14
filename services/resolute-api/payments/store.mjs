import { randomUUID } from 'node:crypto';
import { addYear, reject } from './policy.mjs';
import { sandboxAccess } from './access.mjs';
import { isGuest } from './guest.mjs';
export const ORDER_MINUTES = 60;
const iso = row => row && Object.fromEntries(Object.entries(row).map(([k,v]) => [k,v instanceof Date ? v.toISOString() : v]));
export function paymentStore(pool, { environment = 'sandbox' } = {}) {
  if (!['sandbox', 'live'].includes(environment)) throw Error('Invalid payment ledger');
  // Selected by server wiring only; never interpolate request input as a schema.
  const S = environment === 'live' ? 'resolute_payments_live' : 'resolute_payments_sandbox';
  const grantAudit = environment === 'live' ? 'LIVE_ACCESS_GRANTED' : 'SANDBOX_ACCESS_GRANTED';
  async function tx(user, fn) {
    const db = await pool.connect();
    try {
      await db.query('BEGIN');
      await db.query("SET LOCAL lock_timeout = '2s'");
      await db.query('SELECT pg_advisory_xact_lock(hashtextextended($1, $2))', [user, environment === 'live' ? 0 : 617]);
      const result = await fn(db); await db.query('COMMIT'); return result;
    } catch (e) { await db.query('ROLLBACK'); throw e; } finally { db.release(); }
  }
  async function audit(db, orderId, code, alert = false, dedupKey = null) {
    const { rows } = await db.query(`INSERT INTO ${S}.audit(order_id,code,dedup_key) VALUES ($1,$2,$3) ON CONFLICT (dedup_key) DO NOTHING RETURNING id`, [orderId, code, dedupKey]);
    if (alert && rows.length) await db.query(`INSERT INTO ${S}.alert_outbox(audit_id) VALUES ($1)`, [rows[0].id]);
  }
  async function rights(db, user, now, includeScheduled = false) {
    // Purchase eligibility must require the same verified ledger relationship as access.
    // An active grant alone cannot override a held/refunded or mismatched order.
    const { rows } = await db.query(`SELECT g.kind, g.starts_at, g.expires_at
      FROM ${S}.grants g JOIN ${S}.orders o ON o.id=g.order_id
      WHERE g.user_id=$1 AND o.user_id=$1 AND g.state='active' AND o.state='paid'
        AND o.quote->>'product'='resolute_v1' AND o.quote->>'kind'=g.kind
        AND o.capture_id IS NOT NULL AND o.paid_at IS NOT NULL`, [user]);
    return { use: rows.some(r => r.kind === 'initial' && (includeScheduled || Date.parse(r.starts_at) <= now)),
      until: rows.reduce((max,r) => Math.max(max, Date.parse(r.expires_at)), 0) };
  }
  async function get(id) {
    const { rows } = await pool.query(`SELECT * FROM ${S}.orders WHERE id=$1`, [id]); return iso(rows[0]);
  }
  async function bankReady() {
    if (environment !== 'live') return false;
    try { const { rows } = await pool.query('SELECT to_regclass($1) IS NOT NULL AS ok', [`${S}.bank_orders`]); return rows[0]?.ok === true; }
    catch { return false; }
  }
  return { tx, audit, rights, get,
    async access(user) {
      if (environment !== 'sandbox') throw Error('Use the live entitlement reader');
      if (!/^user_[A-Za-z0-9]{1,128}$/.test(user)) reject('AUTH_REQUIRED',401);
      // One statement gives a consistent clock and snapshot across refund/capture commits.
      const { rows } = await pool.query(`SELECT statement_timestamp() AS as_of,
        g.kind,g.state,g.starts_at,g.expires_at,o.state AS order_state
        FROM (SELECT $1::text AS user_id) subject
        LEFT JOIN ${S}.grants g ON g.user_id=subject.user_id
        LEFT JOIN ${S}.orders o ON o.id=g.order_id AND o.user_id=subject.user_id
          AND o.quote->>'product'='resolute_v1' AND o.quote->>'kind'=g.kind
          AND o.capture_id IS NOT NULL AND o.paid_at IS NOT NULL`, [user]);
      if (!rows.length) throw Error('Missing access snapshot');
      return sandboxAccess(rows.filter(row=>row.kind !== null),new Date(rows[0].as_of).toISOString());
    },
    async create(user, key, makeQuote, now) {
      return tx(user, async db => {
        const existing = await db.query(`SELECT * FROM ${S}.orders WHERE ${isGuest(user) && environment === 'live' ? '(user_id=$1 OR guest_id=$1)' : 'user_id=$1'} AND request_key=$2`, [user,key]);
        if (existing.rows.length) return iso(existing.rows[0]);
        const pending = await db.query(`SELECT count(*)::int AS n FROM ${S}.orders WHERE user_id=$1 AND state IN ('creating','created','capturing') AND expires_at>$2`, [user,new Date(now)]);
        if (pending.rows[0].n >= 3) reject('TOO_MANY_ORDERS', 429);
        const q = await makeQuote(await rights(db,user,now));
        // 60 minutes (owner, Nov 24): a first-time buyer may sign up to PayPal and register a bank account before paying.
        const { rows } = await db.query(`INSERT INTO ${S}.orders(id,user_id,request_key,capture_key,quote,state,created_at,expires_at)
          VALUES ($1,$2,$3,$4,$5,'creating',$6,$7) RETURNING *`, [randomUUID(),user,key,randomUUID(),q,new Date(now),new Date(now+ORDER_MINUTES*60000)]);
        if (isGuest(user)) {
          if (environment !== 'live') reject('AUTH_REQUIRED',401);
          await db.query(`UPDATE ${S}.orders SET guest_id=$2 WHERE id=$1`,[rows[0].id,user]);
          rows[0].guest_id=user;
        }
        await audit(db,rows[0].id,'ORDER_CREATED'); return iso(rows[0]);
      });
    },
    async bind(order, paypalId) {
      return tx(order.user_id, async db => {
        await db.query(`UPDATE ${S}.orders SET paypal_id=$2,state='created' WHERE id=$1 AND state='creating' AND (paypal_id IS NULL OR paypal_id=$2)`, [order.id,paypalId]);
        const { rows } = await db.query(`SELECT * FROM ${S}.orders WHERE id=$1`,[order.id]);
        if (rows[0]?.paypal_id !== paypalId) reject('PAYMENT_MISMATCH'); return iso(rows[0]);
      });
    },
    // consentAt: the time the buyer ticked the consent box on the final button; kept in the quote next to the order's own.
    async prepare(order, member, now, verifyQuote, consentAt = null) {
      return tx(order.user_id, async db => {
        const { rows } = await db.query(`SELECT * FROM ${S}.orders WHERE id=$1 FOR UPDATE`,[order.id]);
        const current=iso(rows[0]);
        if(current.state !== 'created') reject('ORDER_NOT_CAPTURABLE');
        if(Date.parse(current.expires_at) <= now) reject('ORDER_EXPIRED');
        await verifyQuote(current, await rights(db,order.user_id,now,current.quote.kind === 'initial'));
        await db.query(`UPDATE ${S}.orders SET state='capturing',capture_checked_at=$2,capture_pro_until=$3,
          quote=CASE WHEN $4::text IS NULL THEN quote ELSE quote || jsonb_build_object('captureConsentAt',$4::text) END WHERE id=$1`,[order.id,new Date(now),member.proUntil,consentAt]);
        await audit(db,order.id,'CAPTURE_AUTHORIZED');
        return { ...current,quote:consentAt ? { ...current.quote,captureConsentAt:consentAt } : current.quote,state:'capturing',capture_checked_at:new Date(now).toISOString(),capture_pro_until:member.proUntil };
      });
    },
    async refreshCapture(order, member, now) {
      return tx(order.user_id, async db => {
        const { rows } = await db.query(`UPDATE ${S}.orders SET capture_checked_at=$2,capture_pro_until=$3
          WHERE id=$1 AND state='capturing' AND expires_at>$2 RETURNING *`,[order.id,new Date(now),member.proUntil]);
        if(!rows.length) reject('ORDER_NOT_CAPTURABLE');
        return iso(rows[0]);
      });
    },
    async paid(order, payment) {
      return tx(order.user_id, async db => {
        const { rows } = await db.query(`SELECT * FROM ${S}.orders WHERE id=$1 FOR UPDATE`,[order.id]);
        const current=rows[0];
        if(current.state === 'paid') { if(current.capture_id !== payment.captureId) reject('PAYMENT_MISMATCH'); return 'already-paid'; }
        // A late success must NEVER undo a refund, hold or dispute.
        if(current.state !== 'capturing') return 'review-required';
        // A guest payment is verified money, not yet an account entitlement.
        if (isGuest(current.user_id)) {
          if (environment !== 'live' || current.quote.kind !== 'initial') reject('PAYMENT_MISMATCH');
          await db.query(`UPDATE ${S}.orders SET state='paid',capture_id=$2,paid_at=$3 WHERE id=$1`,[order.id,payment.captureId,payment.paidAt]);
          await audit(db,order.id,'GUEST_PAYMENT_VERIFIED'); return 'paid';
        }
        const now=Date.parse(payment.paidAt), r=await rights(db,order.user_id,now,order.quote.kind === 'initial');
        if(order.quote.kind === 'renewal' && !r.use || order.quote.kind === 'initial' && r.use) {
          await db.query(`UPDATE ${S}.orders SET state='held',capture_id=$2,paid_at=$3 WHERE id=$1`,[order.id,payment.captureId,payment.paidAt]);
          await audit(db,order.id,'ELIGIBILITY_CHANGED',true); return 'review-required';
        }
        const start=order.quote.kind === 'renewal' ? Math.max(now,r.until) : now;
        await db.query(`INSERT INTO ${S}.grants(order_id,user_id,kind,starts_at,expires_at) VALUES ($1,$2,$3,$4,$5)`,
          [order.id,order.user_id,order.quote.kind,new Date(start),addYear(start)]);
        await db.query(`UPDATE ${S}.orders SET state='paid',capture_id=$2,paid_at=$3 WHERE id=$1`,[order.id,payment.captureId,payment.paidAt]);
        await audit(db,order.id,grantAudit); return 'paid';
      });
    },
    // ROBOT PAYMENT card orders (quote.provider='robotpayment'): no PayPal id. created -> (kickback) capturing -> paid() as usual.
    async cardOpen(order) {
      return tx(order.user_id, async db => {
        await db.query(`UPDATE ${S}.orders SET state='created' WHERE id=$1 AND state='creating' AND paypal_id IS NULL AND quote->>'provider'='robotpayment'`, [order.id]);
        const { rows } = await db.query(`SELECT * FROM ${S}.orders WHERE id=$1`, [order.id]);
        if (rows[0]?.quote?.provider !== 'robotpayment' || rows[0].paypal_id !== null) reject('PAYMENT_MISMATCH');
        return iso(rows[0]);
      });
    },
    /** A successful card kickback: move the order to capturing (once), then paid() grants as for PayPal. */
    async cardCapture(order, now) {
      return tx(order.user_id, async db => {
        const { rows } = await db.query(`UPDATE ${S}.orders SET state='capturing',capture_checked_at=$2
          WHERE id=$1 AND state IN ('created','declined') AND quote->>'provider'='robotpayment' RETURNING *`, [order.id, new Date(now)]);
        if (rows.length) await audit(db, order.id, 'CARD_PAYMENT_NOTIFIED');
        const current = rows[0] ?? (await db.query(`SELECT * FROM ${S}.orders WHERE id=$1`, [order.id])).rows[0];
        return iso(current);
      });
    },
    async cardDeclined(order) {
      return tx(order.user_id, async db => {
        const { rows } = await db.query(`UPDATE ${S}.orders SET state='declined' WHERE id=$1 AND state='created' AND quote->>'provider'='robotpayment' RETURNING id`, [order.id]);
        if (rows.length) await audit(db, order.id, 'CARD_DECLINED');
        return rows.length > 0;
      });
    },
    // ---- Bank transfer (ROBOT PAYMENT バンクチェック; db/resolute/036_bank_orders.sql). orders.quote.provider='robotpayment-bank'.
    // The order stays 'created' until money arrives; the 受付 notice only fills bank_orders (account, 支払期限). Nothing here grants:
    // a matching 入金 moves the order to 'capturing' and the engine then calls paid(), exactly like a card payment.
    /** Whether 036 is applied. Without it the bank option stays hidden and every bank call is refused. */
    bankReady,
    async bankOpen(order, requestedPayBy) {
      return tx(order.user_id, async db => {
        const opened = await db.query(`UPDATE ${S}.orders SET state='created' WHERE id=$1 AND state='creating' AND paypal_id IS NULL AND quote->>'provider'='robotpayment-bank' RETURNING id`, [order.id]);
        await db.query(`INSERT INTO ${S}.bank_orders(order_id,requested_pay_by) VALUES ($1,$2) ON CONFLICT (order_id) DO NOTHING`, [order.id, requestedPayBy]);
        // A new bank order replaces the member's earlier ones whose 受付 never came (ROBOT PAYMENT's form abandoned): no account was
        // ever shown, so they are closed without the 「お振り込みは不要になりました」 mail (notice 'closed'). The order leaves 'created',
        // so a late 受付 or 入金 for it is recorded and flagged, never moves it to capturing and never grants.
        if (opened.rows.length) {
          const old = await db.query(`UPDATE ${S}.orders o SET state='declined' FROM ${S}.bank_orders b
            WHERE b.order_id=o.id AND o.user_id=$1 AND o.id<>$2 AND o.state='created' AND o.quote->>'provider'='robotpayment-bank' AND b.state='opened'
            RETURNING o.id`, [order.user_id, order.id]);
          for (const { id } of old.rows) {
            await db.query(`UPDATE ${S}.bank_orders SET state='cancelled',cancelled_at=CURRENT_TIMESTAMP,notice_state='closed' WHERE order_id=$1 AND state='opened'`, [id]);
            await audit(db, id, 'BANK_ORDER_SUPERSEDED');
          }
        }
        const { rows } = await db.query(`SELECT * FROM ${S}.orders WHERE id=$1`, [order.id]);
        if (rows[0]?.quote?.provider !== 'robotpayment-bank' || rows[0].paypal_id !== null) reject('PAYMENT_MISMATCH');
        return iso(rows[0]);
      });
    },
    async bankRow(id) {
      const { rows } = await pool.query(`SELECT *,to_char(pay_by,'YYYYMMDD') AS pay_by_ymd,to_char(deposited_on,'YYYYMMDD') AS deposited_on_ymd
        FROM ${S}.bank_orders WHERE order_id=$1`, [id]);
      return iso(rows[0]);
    },
    /** The member's bank order still waiting for money: its 受付 is in (account and deadline stored) and the deadline has not passed
     * (JST calendar day). An order whose 受付 has not come (ROBOT PAYMENT's form may have been abandoned) never counts: it blocks
     * nothing and sends nobody to 案内. Newest first. null when none, or when 036 is not applied. */
    async bankWaiting(user, now) {
      if (!(await bankReady())) return null;
      const today = new Date(now + 9 * 3600000).toISOString().slice(0, 10);
      const { rows } = await pool.query(`SELECT o.id,o.request_key,b.state FROM ${S}.orders o JOIN ${S}.bank_orders b ON b.order_id=o.id
        WHERE o.user_id=$1 AND o.state='created' AND o.quote->>'provider'='robotpayment-bank'
          AND b.state IN ('pending','underpaid') AND b.account_number IS NOT NULL AND b.pay_by>=$2::date
        ORDER BY o.created_at DESC LIMIT 1`, [user, today]);
      return rows[0] ? { id: rows[0].id, requestKey: rows[0].request_key, state: rows[0].state } : null;
    },
    /** 受付 (ap=BANK, rst=1): keep ROBOT PAYMENT's account and deadline. Never grants. A second 受付 with another gid is flagged. */
    async bankAccepted(order, k, now) {
      return tx(order.user_id, async db => {
        const { rows } = await db.query(`SELECT * FROM ${S}.bank_orders WHERE order_id=$1 FOR UPDATE`, [order.id]);
        const row = rows[0];
        if (!row) reject('ORDER_NOT_FOUND', 404);
        const closed = (await db.query(`SELECT state FROM ${S}.orders WHERE id=$1`, [order.id])).rows[0]?.state === 'declined';
        if (row.gid && row.gid !== k.gid) { await audit(db, order.id, 'BANK_SECOND_ACCEPT', true, `${order.id}:BANK_SECOND_ACCEPT:${k.gid}`); return 'review-required'; }
        if (row.gid === k.gid && row.account_number) return 'duplicate';
        const payBy = `${k.exp.slice(0, 4)}-${k.exp.slice(4, 6)}-${k.exp.slice(6)}`, b = k.bank;
        // Cancelled before the account arrived (bought another way in the meantime): ROBOT PAYMENT has now mailed the account, so the
        // 「お振り込みは不要になりました」 mail is queued if the deadline is still ahead.
        const today = new Date(now + 9 * 3600000).toISOString().slice(0, 10);
        await db.query(`UPDATE ${S}.bank_orders SET state=CASE WHEN state='opened' THEN 'pending' ELSE state END,gid=$2,bank_code=$3,bank_name=$4,branch_code=$5,
          branch_name=$6,account_type=$7,account_number=$8,account_holder=$9,pay_by=$10,accepted_at=$11,
          notice_state=CASE WHEN state='cancelled' AND notice_state='none' AND $10::date>=$12::date THEN 'ready' ELSE notice_state END WHERE order_id=$1`,
          [order.id, k.gid, b.bankCode, b.bankName, b.branchCode, b.branchName, b.type, b.number, b.holder, payBy, new Date(now), today]);
        // The order stays open until the end of the deadline day (JST), so it is not counted as abandoned before then.
        await db.query(`UPDATE ${S}.orders SET expires_at=GREATEST(expires_at,($2::date + 1)::timestamp AT TIME ZONE 'Asia/Tokyo') WHERE id=$1 AND state='created'`, [order.id, payBy]);
        await audit(db, order.id, 'BANK_TRANSFER_ACCEPTED');
        // Replaced by a newer bank order before its 受付 came: recorded, flagged for the owner, the order stays closed (never grants).
        if (closed) { await audit(db, order.id, 'BANK_ACCEPTED_AFTER_SUPERSEDE', true, `${order.id}:BANK_ACCEPTED_AFTER_SUPERSEDE:${k.gid}`); return 'review-required'; }
        return 'processed';
      });
    },
    async bankRefused(order) {
      return tx(order.user_id, async db => {
        const { rows } = await db.query(`UPDATE ${S}.bank_orders SET state='refused' WHERE order_id=$1 AND state='opened' RETURNING order_id`, [order.id]);
        if (rows.length) await audit(db, order.id, 'BANK_TRANSFER_REFUSED');
        return 'processed';
      });
    },
    /**
     * 入金 (ap=BAN_SAL, rst=1). Records what ROBOT PAYMENT reports. mf=2 (less than asked): no access, flagged for the owner.
     * mf=1 / mf=3: the order moves to 'capturing' (the engine then calls paid()); more than asked and paid after the deadline are
     * flagged for the owner. No refund is started here. Returns { outcome, order }.
     */
    async bankDeposit(order, k, now) {
      return tx(order.user_id, async db => {
        const { rows } = await db.query(`SELECT *,to_char(pay_by,'YYYYMMDD') AS pay_by_ymd FROM ${S}.bank_orders WHERE order_id=$1 FOR UPDATE`, [order.id]);
        const row = rows[0];
        if (!row) reject('ORDER_NOT_FOUND', 404);
        if (row.gid && row.gid !== k.gid) { await audit(db, order.id, 'BANK_DEPOSIT_OTHER_PAYMENT', true, `${order.id}:BANK_DEPOSIT_OTHER_PAYMENT:${k.gid}`); reject('PAYMENT_MISMATCH'); }
        const payBy = row.pay_by_ymd ?? k.exp ?? null, late = Boolean(payBy && k.depositedOn > payBy);
        const paying = k.mf === 1 || k.mf === 3, overpaid = k.mf === 3 ? Math.max(0, k.deposited - k.total) : null;
        const depositedOn = `${k.depositedOn.slice(0, 4)}-${k.depositedOn.slice(4, 6)}-${k.depositedOn.slice(6)}`;
        await db.query(`UPDATE ${S}.bank_orders SET gid=COALESCE(gid,$2),matching=$3,deposited=$4,deposited_on=$5,overpaid=$6,late=$7,
          state=CASE WHEN state IN ('opened','pending','underpaid','refused') THEN $8 ELSE state END,paid_at=CASE WHEN $9 THEN COALESCE(paid_at,$10) ELSE paid_at END
          WHERE order_id=$1`, [order.id, k.gid, k.mf, k.deposited, depositedOn, overpaid, late, paying ? 'paid' : 'underpaid', paying, new Date(now)]);
        const key = code => `${order.id}:${code}:${k.mf}:${k.deposited}`;
        if (!paying) { await audit(db, order.id, 'BANK_UNDERPAID', true, key('BANK_UNDERPAID')); return { outcome: 'underpaid', order: iso((await db.query(`SELECT * FROM ${S}.orders WHERE id=$1`, [order.id])).rows[0]) }; }
        if (k.mf === 3) await audit(db, order.id, 'BANK_OVERPAID', true, key('BANK_OVERPAID'));
        if (late) await audit(db, order.id, 'BANK_PAID_LATE', true, key('BANK_PAID_LATE'));
        if (row.state === 'cancelled') await audit(db, order.id, 'BANK_PAID_AFTER_CANCEL', true, key('BANK_PAID_AFTER_CANCEL'));
        const moved = await db.query(`UPDATE ${S}.orders SET state='capturing',capture_checked_at=$2
          WHERE id=$1 AND state='created' AND quote->>'provider'='robotpayment-bank' RETURNING *`, [order.id, new Date(now)]);
        if (moved.rows.length) await audit(db, order.id, 'BANK_DEPOSIT_NOTIFIED');
        const current = moved.rows[0] ?? (await db.query(`SELECT * FROM ${S}.orders WHERE id=$1`, [order.id])).rows[0];
        return { outcome: 'paying', order: iso(current) };
      });
    },
    // ---- Card purchase without an account (owner pack resolute-paysheet-1209 §3; db/resolute/037_guest_card_buyers.sql).
    /** Whether 037 is applied. Without it a guest card order is refused (card stays members only, as before). */
    async guestCardReady() {
      if (environment !== 'live') return false;
      try { const { rows } = await pool.query('SELECT to_regclass($1) IS NOT NULL AS ok', [`${S}.guest_card_buyers`]); return rows[0]?.ok === true; }
      catch { return false; }
    },
    /** Keep the address ROBOT PAYMENT's form was filled with, once per guest card order (the first notice wins). Never logged.
     * A guest bank order (owner order Dec 12) keeps the address from the sheet's e-mail step here too, when the order is opened. */
    async guestCardBuyer(order, email, emailKey) {
      if (environment !== 'live' || !isGuest(order?.guest_id) || !['robotpayment', 'robotpayment-bank'].includes(order.quote?.provider)) reject('PAYMENT_MISMATCH');
      const { rows } = await pool.query(`INSERT INTO ${S}.guest_card_buyers(order_id,email,email_key) VALUES ($1,$2,$3) ON CONFLICT (order_id) DO NOTHING RETURNING order_id`,
        [order.id, email, emailKey]);
      return rows.length > 0;
    },
    /** The address kept for a guest order (read only; pay-screens-1214 §2, the bank guide's 送信先 row), or null. */
    async guestCardEmail(orderId) {
      if (environment !== 'live') return null;
      const { rows } = await pool.query(`SELECT email FROM ${S}.guest_card_buyers WHERE order_id=$1`, [orderId]);
      return typeof rows[0]?.email === 'string' ? rows[0].email : null;
    },
    /**
     * Another RESOLUTE purchase with the same address (bank-pl-1209 A-5 idea): a paid guest card order with the same address, or a
     * paid order whose receipt went to it (guest receipt: PayPal guests; member receipt: members, when 034 is applied). Compared by
     * sha256 only (exact and lower-cased address): receipts never store the address itself.
     */
    async sameBuyerPaid(orderId, emailKey, hashes) {
      const member = (await pool.query('SELECT to_regclass($1) IS NOT NULL AS ok', [`${S}.member_receipts`])).rows[0]?.ok === true;
      const { rows } = await pool.query(`SELECT 1 FROM ${S}.guest_card_buyers b JOIN ${S}.orders o ON o.id=b.order_id
          WHERE b.email_key=$2 AND b.order_id<>$1 AND o.state IN ('paid','held')
        UNION ALL SELECT 1 FROM ${S}.guest_receipts r JOIN ${S}.orders o ON o.id=r.order_id
          WHERE r.recipient_hash=ANY($3::text[]) AND r.order_id<>$1 AND o.state IN ('paid','held')
        ${member ? `UNION ALL SELECT 1 FROM ${S}.member_receipts m JOIN ${S}.orders o ON o.id=m.order_id
          WHERE m.recipient_hash=ANY($3::text[]) AND m.order_id<>$1 AND o.state IN ('paid','held')` : ''} LIMIT 1`, [orderId, emailKey, hashes]);
      return rows.length > 0;
    },
    /** Members with a bank order still waiting for money, 受付 in (for the same-address check against their Clerk address). At most `limit`. */
    async bankWaitingUsers(now, limit = 10) {
      if (!(await bankReady())) return [];
      const today = new Date(now + 9 * 3600000).toISOString().slice(0, 10);
      const { rows } = await pool.query(`SELECT DISTINCT o.user_id FROM ${S}.orders o JOIN ${S}.bank_orders b ON b.order_id=o.id
        WHERE o.state='created' AND o.quote->>'provider'='robotpayment-bank' AND o.user_id ~ '^user_'
          AND b.state IN ('pending','underpaid') AND b.account_number IS NOT NULL AND b.pay_by>=$1::date LIMIT $2`, [today, limit]);
      return rows.map(r => r.user_id);
    },
    async claim(guest, user, id, now) {
      if (environment !== 'live' || !isGuest(guest) || !/^user_[A-Za-z0-9]{1,128}$/.test(user)) reject('AUTH_REQUIRED',401);
      // Account lock serializes this claim with normal purchases and other claims.
      // The order row lock serializes it with captures and adverse webhook updates.
      return tx(user, async db => {
        const {rows}=await db.query(`SELECT * FROM ${S}.orders WHERE id=$1 FOR UPDATE`,[id]);
        const current=rows[0];
        if (!current || current.guest_id !== guest || ![guest,user].includes(current.user_id)) reject('ORDER_NOT_FOUND',404);
        if (current.state !== 'paid' || !current.capture_id || !current.paid_at ||
            current.quote.product !== 'resolute_v1' || current.quote.kind !== 'initial') reject('PAYMENT_REVIEW_REQUIRED');
        if (current.user_id === user) return 'already-claimed';
        if ((await rights(db,user,now,true)).use) reject('ALREADY_PURCHASED');
        // Keep the paid date: claiming later never restarts the first year.
        const start=new Date(current.paid_at);
        await db.query(`UPDATE ${S}.orders SET user_id=$2 WHERE id=$1`,[id,user]);
        await db.query(`INSERT INTO ${S}.grants(order_id,user_id,kind,starts_at,expires_at) VALUES ($1,$2,'initial',$3,$4)`,
          [id,user,start,addYear(start)]);
        await audit(db,id,grantAudit); return 'claimed';
      });
    },
    async adverse(paypalId, state, code, eventId) {
      const { rows }=await pool.query(`SELECT * FROM ${S}.orders WHERE paypal_id=$1`,[paypalId]);
      if(!rows.length) reject('UNKNOWN_PAYMENT',503);
      const order=rows[0];
      return tx(order.user_id,async db=>{
        // Revocation is terminal; suspension requires an explicit reviewed restoration.
        await db.query(`UPDATE ${S}.orders SET state=$2 WHERE id=$1 AND state<>'revoked'`,[order.id,state]);
        await db.query(`UPDATE ${S}.grants SET state=$2 WHERE order_id=$1 AND state<>'revoked'`,[order.id,state]);
        await audit(db,order.id,code,true,`${eventId}:${order.id}`);
      });
    },
    async findPaypal(paypalId) {
      const {rows}=await pool.query(`SELECT * FROM ${S}.orders WHERE paypal_id=$1`,[paypalId]);return iso(rows[0]);
    },
    async findCapture(captureId) {
      const {rows}=await pool.query(`SELECT * FROM ${S}.orders WHERE capture_id=$1`,[captureId]);return iso(rows[0]);
    },
    async eventSeen(eventId,digest) {
      const {rows}=await pool.query(`SELECT digest FROM ${S}.events WHERE id=$1`,[eventId]);
      if(rows.length && rows[0].digest !== digest) reject('EVENT_COLLISION',400);
      return Boolean(rows.length);
    },
    async eventDone(eventId,digest) {
      await pool.query(`INSERT INTO ${S}.events(id,digest) VALUES ($1,$2) ON CONFLICT DO NOTHING`,[eventId,digest]);
    },
    async flag(order,code) { await tx(order?.user_id ?? 'unmatched',db=>audit(db,order?.id ?? null,code,true,`${order?.id ?? 'unmatched'}:${code}:${Math.floor(Date.now()/60000)}`)); },
    async auditList() { return (await pool.query(`SELECT a.id,a.order_id,a.code,a.created_at,o.delivered_at FROM ${S}.audit a
      LEFT JOIN ${S}.alert_outbox o ON o.audit_id=a.id ORDER BY a.id DESC LIMIT 100`)).rows; },
  };
}
