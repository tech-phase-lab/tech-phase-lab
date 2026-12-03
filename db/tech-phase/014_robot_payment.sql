-- ROBOT PAYMENT card subscriptions for Tech Phase PRO (link method, JPY only; owner pack 2026-12-03).
-- Adds the provider marker and ROBOT PAYMENT's numbers to the existing subscription ledger, plus one table that records
-- each kickback once (idempotency and audit). Payments and paid periods keep using the existing payments/periods tables,
-- so entitlement_periods (and everything that reads PRO access) needs no change. Existing PayPal rows become
-- provider='paypal' and are otherwise untouched. Idempotent. Apply to the live (and sandbox) billing database BEFORE a
-- billing service with ROBOT_PAYMENT_ENABLED=true runs; the service never touches these columns while the flag is off.
-- NOTE: applying this to the live database is a production change that needs the owner's approval.
BEGIN;
DO $$
DECLARE s text;
BEGIN
  FOREACH s IN ARRAY ARRAY['tech_phase_billing_sandbox','tech_phase_billing_live'] LOOP
    IF to_regclass(s || '.subscriptions') IS NULL THEN CONTINUE; END IF;
    EXECUTE format($f$ALTER TABLE %I.subscriptions
      ADD COLUMN IF NOT EXISTS provider text NOT NULL DEFAULT 'paypal',
      ADD COLUMN IF NOT EXISTS rp_code text,
      ADD COLUMN IF NOT EXISTS rp_acid text,
      ADD COLUMN IF NOT EXISTS rp_first_gid text,
      ADD COLUMN IF NOT EXISTS rp_anchor_at timestamptz,
      ADD COLUMN IF NOT EXISTS next_billing_at timestamptz,
      ADD COLUMN IF NOT EXISTS cancel_requested_at timestamptz,
      ADD COLUMN IF NOT EXISTS card_notice text$f$, s);
    EXECUTE format('ALTER TABLE %I.subscriptions DROP CONSTRAINT IF EXISTS subscriptions_provider_check', s);
    EXECUTE format($f$ALTER TABLE %I.subscriptions ADD CONSTRAINT subscriptions_provider_check CHECK (
      provider IN ('paypal','robotpayment')
      AND (provider = 'paypal' OR (currency = 'JPY' AND paypal_id IS NULL AND rp_code ~ '^P[0-9a-f]{32}$'))
      AND (rp_acid IS NULL OR rp_acid ~ '^[0-9]{1,20}$') AND (rp_first_gid IS NULL OR rp_first_gid ~ '^[0-9]{1,20}$')
      AND (card_notice IS NULL OR card_notice IN ('declined','retrying','stopped-after-failure','stopped','charged-after-cancel')))$f$, s);
    EXECUTE format('CREATE UNIQUE INDEX IF NOT EXISTS subscriptions_rp_code ON %I.subscriptions(rp_code) WHERE rp_code IS NOT NULL', s);
    EXECUTE format('CREATE UNIQUE INDEX IF NOT EXISTS subscriptions_rp_acid ON %I.subscriptions(rp_acid) WHERE rp_acid IS NOT NULL', s);
    -- One row per kickback (rp:<kind>:<gid>:<rst>). No payer data: ROBOT PAYMENT's id/ps, e-mail and phone are never stored.
    EXECUTE format($f$CREATE TABLE IF NOT EXISTS %I.card_notices (
      notice_key text PRIMARY KEY CHECK (notice_key ~ '^rp:(payment|auto):[0-9]{1,20}:[1-5]$'),
      subscription_id uuid NOT NULL REFERENCES %I.subscriptions(id),
      outcome text NOT NULL CHECK (outcome IN ('paid','declined','renewed','retrying','stopped-after-failure','stopped')),
      error_code text CHECK (error_code IS NULL OR error_code ~ '^[A-Za-z0-9]{1,20}$'),
      received_at timestamptz NOT NULL DEFAULT now())$f$, s, s);
    IF s = 'tech_phase_billing_live' AND EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'tech_phase_billing_live_writer') THEN
      EXECUTE 'GRANT SELECT,INSERT ON tech_phase_billing_live.card_notices TO tech_phase_billing_live_writer';
    END IF;
  END LOOP;
END $$;
COMMIT;
