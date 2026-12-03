-- ROBOT PAYMENT card subscriptions for Tech Phase PRO (link method, JPY only; owner pack 2026-12-03).
-- Adds the provider marker and ROBOT PAYMENT's numbers to the existing subscription ledger. Nothing else: no new table, no
-- grant, no schema-level CREATE (only the same table-owner rights 008/010 used). Each kickback is recorded once in the
-- existing events table (event_id rp:<kind>:<gid>:<rst>), so member erasure (009/013) keeps working unchanged.
-- Existing PayPal rows become provider='paypal' and are otherwise untouched. Idempotent: every step checks first.
-- One transaction: a failure anywhere rolls everything back (the apply job also issues ROLLBACK).
-- Apply to the live (and sandbox) billing database BEFORE a billing service with ROBOT_PAYMENT_ENABLED=true runs; the
-- service never reads these columns while the flag is off.
-- NOTE: applying this to the live database is a production change that needs the owner's approval.
BEGIN;
DO $$
DECLARE s text;
BEGIN
  FOREACH s IN ARRAY ARRAY['tech_phase_billing_sandbox','tech_phase_billing_live'] LOOP
    IF to_regclass(s || '.subscriptions') IS NULL THEN CONTINUE; END IF;
    EXECUTE format('ALTER TABLE %I.subscriptions ADD COLUMN IF NOT EXISTS provider text NOT NULL DEFAULT %L', s, 'paypal');
    EXECUTE format('ALTER TABLE %I.subscriptions ADD COLUMN IF NOT EXISTS rp_code text', s);
    EXECUTE format('ALTER TABLE %I.subscriptions ADD COLUMN IF NOT EXISTS rp_acid text', s);
    EXECUTE format('ALTER TABLE %I.subscriptions ADD COLUMN IF NOT EXISTS rp_first_gid text', s);
    EXECUTE format('ALTER TABLE %I.subscriptions ADD COLUMN IF NOT EXISTS rp_anchor_at timestamptz', s);
    EXECUTE format('ALTER TABLE %I.subscriptions ADD COLUMN IF NOT EXISTS next_billing_at timestamptz', s);
    EXECUTE format('ALTER TABLE %I.subscriptions ADD COLUMN IF NOT EXISTS cancel_requested_at timestamptz', s);
    EXECUTE format('ALTER TABLE %I.subscriptions ADD COLUMN IF NOT EXISTS card_notice text', s);
    IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conrelid = (s || '.subscriptions')::regclass AND conname = 'subscriptions_provider_check') THEN
      EXECUTE format($f$ALTER TABLE %I.subscriptions ADD CONSTRAINT subscriptions_provider_check CHECK (
        provider IN ('paypal','robotpayment')
        AND (provider = 'paypal' OR (currency = 'JPY' AND paypal_id IS NULL AND rp_code ~ '^P[0-9a-f]{32}$'))
        AND (rp_acid IS NULL OR rp_acid ~ '^[0-9]{1,20}$') AND (rp_first_gid IS NULL OR rp_first_gid ~ '^[0-9]{1,20}$')
        AND (card_notice IS NULL OR card_notice IN ('declined','retrying','stopped-after-failure','stopped','charged-after-cancel')))$f$, s);
    END IF;
    EXECUTE format('CREATE UNIQUE INDEX IF NOT EXISTS subscriptions_rp_code ON %I.subscriptions(rp_code) WHERE rp_code IS NOT NULL', s);
    EXECUTE format('CREATE UNIQUE INDEX IF NOT EXISTS subscriptions_rp_acid ON %I.subscriptions(rp_acid) WHERE rp_acid IS NOT NULL', s);
  END LOOP;
END $$;
COMMIT;
