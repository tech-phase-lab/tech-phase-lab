-- RESOLUTE bought by card renews every year by ROBOT PAYMENT's automatic billing (自動課金, owner order Dec 13). PayPal and bank
-- transfer stay without automatic renewal. Replaces the unapplied 036_card_auto_renewal of PR #1255 (036 is bank_orders in production).
-- - card_renewal_plans: one row per card first purchase that registered the yearly automatic billing at ROBOT PAYMENT. The buyer is
--   the order's user_id (a member, or a guest until the purchase is received into an account), so a claim or an erasure needs no
--   change here. It keeps ROBOT PAYMENT's 決済番号 (rp_gid) and 自動課金番号 (rp_acid), which the buyer enters on ROBOT PAYMENT's stop
--   form, and the yearly fee registered there (card_minor). No card data: ROBOT PAYMENT keeps it.
-- - card_renewal_events: one row per automatic-billing notice (rp:auto:<gid>:<rst>), so a repeated notice changes nothing.
-- - card_renewal_notices: the e-mails of the renewal job (30 days before, a failed charge, renewal stopped after failures). A hash
--   key and counts; no address or text.
-- - buyer_list (039): renewal_state also shows the card plan (card_active, card_retrying, card_stop_requested, card_stopped,
--   card_failed, card_review), so the owner's buyer sheet shows the status. Same columns as before.
-- Explicit migration only (owner approval for the live database): scripts/resolute/apply-card-renewal.mjs. Needs 014, 015, 025 and
-- 039. Safe to run twice. Until it is applied, card orders stay one-time payments and RESOLUTE card checkout refuses while
-- RESOLUTE_CARD_AUTO_RENEWAL_ENABLED=true (the payment service checks for these tables).
BEGIN;
DO $$ BEGIN
  IF current_database() <> 'resolute' THEN RAISE EXCEPTION 'Dedicated resolute database required'; END IF;
  IF to_regclass('resolute_payments_live.orders') IS NULL THEN RAISE EXCEPTION 'Migration 014 required'; END IF;
  IF NOT EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'resolute_payment_live_writer') THEN RAISE EXCEPTION 'Migration 015 required'; END IF;
  IF to_regclass('resolute_payments_live.renewal_plans') IS NULL THEN RAISE EXCEPTION 'Migration 025 required'; END IF;
END $$;
CREATE TABLE IF NOT EXISTS resolute_payments_live.card_renewal_plans (
  order_id uuid PRIMARY KEY REFERENCES resolute_payments_live.orders(id),
  rp_gid text NOT NULL CHECK (rp_gid ~ '^[0-9]{1,20}$'),
  rp_acid text NOT NULL UNIQUE CHECK (rp_acid ~ '^[0-9]{1,20}$'),
  card_minor integer NOT NULL CHECK (card_minor BETWEEN 1 AND 9999999),
  language text NOT NULL CHECK (language IN ('ja','en')),
  state text NOT NULL DEFAULT 'active' CHECK (state IN ('active','retrying','stop_requested','stopped','failed','review')),
  consent_at timestamptz NOT NULL,
  consent_version text NOT NULL,
  next_renewal_at timestamptz NOT NULL,
  stop_requested_at timestamptz,
  stopped_at timestamptz,
  end_reason text CHECK (end_reason IS NULL OR end_reason ~ '^[A-Z_]{3,60}$'),
  created_at timestamptz NOT NULL DEFAULT CURRENT_TIMESTAMP,
  updated_at timestamptz NOT NULL DEFAULT CURRENT_TIMESTAMP
);
CREATE TABLE IF NOT EXISTS resolute_payments_live.card_renewal_events (
  notice_key text PRIMARY KEY CHECK (notice_key ~ '^rp:auto:[0-9]{1,20}:[1-5]$'),
  order_id uuid NOT NULL REFERENCES resolute_payments_live.card_renewal_plans(order_id),
  outcome text NOT NULL CHECK (outcome IN ('renewed','retrying','stopped-after-failure','stopped')),
  renewal_order_id uuid REFERENCES resolute_payments_live.orders(id),
  created_at timestamptz NOT NULL DEFAULT CURRENT_TIMESTAMP
);
CREATE TABLE IF NOT EXISTS resolute_payments_live.card_renewal_notices (
  notice_key text PRIMARY KEY CHECK (notice_key ~ '^[a-f0-9]{32}$'),
  order_id uuid NOT NULL REFERENCES resolute_payments_live.card_renewal_plans(order_id),
  period_end timestamptz NOT NULL,
  kind text NOT NULL CHECK (kind IN ('upcoming_card','retrying_card','failed_card')),
  state text NOT NULL CHECK (state IN ('claimed','mail','failed','skipped')),
  attempts integer NOT NULL DEFAULT 1 CHECK (attempts BETWEEN 0 AND 10),
  created_at timestamptz NOT NULL DEFAULT CURRENT_TIMESTAMP,
  updated_at timestamptz NOT NULL DEFAULT CURRENT_TIMESTAMP
);
CREATE INDEX IF NOT EXISTS card_renewal_plans_due ON resolute_payments_live.card_renewal_plans(next_renewal_at) WHERE state IN ('active','retrying','stop_requested');
REVOKE ALL ON resolute_payments_live.card_renewal_plans, resolute_payments_live.card_renewal_events,
  resolute_payments_live.card_renewal_notices FROM PUBLIC;
GRANT SELECT,INSERT,UPDATE ON resolute_payments_live.card_renewal_plans, resolute_payments_live.card_renewal_events,
  resolute_payments_live.card_renewal_notices TO resolute_payment_live_writer;
-- The guest receipt (receipt-mail.mjs) names the two numbers for ROBOT PAYMENT's stop form.
DO $$ BEGIN
  IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'resolute_guest_mail_sender') THEN
    GRANT SELECT ON resolute_payments_live.card_renewal_plans TO resolute_guest_mail_sender;
  END IF;
END $$;
-- The buyer list (039): the same columns; renewal_state now also carries the card plan's state.
DO $view$ BEGIN
  IF to_regclass('resolute_payments_live.buyer_list') IS NOT NULL THEN
    EXECUTE $q$CREATE OR REPLACE VIEW resolute_payments_live.buyer_list AS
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
        coalesce('card_' || cp.state, r.state) AS renewal_state
 FROM resolute_payments_live.orders o
 LEFT JOIN resolute_payments_live.grants g ON g.order_id = o.id
 LEFT JOIN resolute_payments_live.bank_orders b ON b.order_id = o.id
 LEFT JOIN resolute_payments_live.guest_card_buyers gc ON gc.order_id = o.id
 LEFT JOIN resolute_payments_live.renewal_plans r ON r.user_id = o.user_id AND o.quote->>'kind' = 'initial'
 LEFT JOIN resolute_payments_live.card_renewal_plans cp ON cp.order_id = o.id
 WHERE o.quote->>'product' = 'resolute_v1'
   AND (o.state IN ('capturing','paid','held','suspended','revoked','declined') OR b.order_id IS NOT NULL)$q$;
    REVOKE ALL ON resolute_payments_live.buyer_list FROM PUBLIC;
    GRANT SELECT ON resolute_payments_live.buyer_list TO resolute_api_reader;
  END IF;
END $view$;
COMMIT;
