-- RESOLUTE buyer list for the owner's private Google spreadsheet (owner, Dec 10: buyer lists before the 12/13 launch).
-- resolute-api serves it at GET /internal/v1/buyers (services/resolute-api/buyer-list.mjs) through the existing read-only role
-- resolute_api_reader (ENTITLEMENT_DB_URL). That role gets SELECT on this one view only: no table, no INSERT/UPDATE/DELETE, no
-- new role and no credentials. The view runs with its owner's rights, so the reader never sees orders, grants, bank_orders or
-- guest_card_buyers themselves.
-- What the view leaves out on purpose: card data (none is stored; ROBOT PAYMENT keeps it), PayPal / ROBOT PAYMENT ids (paypal_id,
-- capture_id, gid), the bank collection account (bank_*, account_*), guest ids, hashes and quotes. The only address it carries is
-- the one a guest card buyer typed on ROBOT PAYMENT's form (037); members' addresses stay in Clerk.
-- A row = a RESOLUTE order that was paid or reached a payment state (capturing, paid, held, suspended, revoked, declined), plus
-- every bank transfer order (awaiting deposit included). Checkouts that never reached payment are left out.
-- Explicit migration only (owner approval for the live database). Needs 014, 016, 021, 025, 036 and 037. Safe to run twice.
BEGIN;
DO $$ BEGIN
  IF current_database() <> 'resolute' THEN RAISE EXCEPTION 'Dedicated resolute database required'; END IF;
  IF to_regclass('resolute_payments_live.renewal_plans') IS NULL THEN RAISE EXCEPTION 'Migration 025 required'; END IF;
  IF to_regclass('resolute_payments_live.bank_orders') IS NULL THEN RAISE EXCEPTION 'Migration 036 required'; END IF;
  IF to_regclass('resolute_payments_live.guest_card_buyers') IS NULL THEN RAISE EXCEPTION 'Migration 037 required'; END IF;
  IF NOT EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'resolute_api_reader') THEN RAISE EXCEPTION 'API reader is unavailable'; END IF;
END $$;
CREATE OR REPLACE VIEW resolute_payments_live.buyer_list AS
 SELECT o.id AS order_id,
        CASE WHEN o.user_id ~ '^user_' THEN o.user_id END AS member_id,
        (o.guest_id IS NOT NULL) AS bought_as_guest,
        o.quote->>'kind' AS kind,
        o.quote->>'priceClass' AS price_class,
        o.quote->>'currency' AS currency,
        CASE WHEN o.quote->>'minor' ~ '^[0-9]{1,9}$' THEN (o.quote->>'minor')::integer END AS minor,
        coalesce(o.quote->>'provider', 'paypal') AS provider,
        o.state AS order_state,
        o.created_at,
        o.paid_at,
        g.expires_at AS access_until,
        g.state AS grant_state,
        b.state AS bank_state,
        coalesce(b.pay_by, b.requested_pay_by) AS pay_by,
        b.deposited,
        b.overpaid,
        b.late,
        gc.email AS guest_email,
        r.state AS renewal_state
 FROM resolute_payments_live.orders o
 LEFT JOIN resolute_payments_live.grants g ON g.order_id = o.id
 LEFT JOIN resolute_payments_live.bank_orders b ON b.order_id = o.id
 LEFT JOIN resolute_payments_live.guest_card_buyers gc ON gc.order_id = o.id
 LEFT JOIN resolute_payments_live.renewal_plans r ON r.user_id = o.user_id AND o.quote->>'kind' = 'initial'
 WHERE o.quote->>'product' = 'resolute_v1'
   AND (o.state IN ('capturing','paid','held','suspended','revoked','declined') OR b.order_id IS NOT NULL);
REVOKE ALL ON resolute_payments_live.buyer_list FROM PUBLIC;
GRANT SELECT ON resolute_payments_live.buyer_list TO resolute_api_reader;
COMMIT;
