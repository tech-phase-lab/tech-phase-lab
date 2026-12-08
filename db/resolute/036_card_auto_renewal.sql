-- RESOLUTE automatic renewal by card (owner, audit-fixes-1208 E): a card buyer renews every year through ROBOT PAYMENT's
-- automatic billing (自動課金, yearly), the same as a PayPal buyer. Explicit migration only; safe to run twice; needs 025.
-- Applying it changes nothing for buyers: card orders exist only while ROBOT_PAYMENT_ENABLED=true (card review pending), and a
-- card order asks for automatic billing only while RESOLUTE_AUTO_RENEWAL_ENABLED=true as well.
-- A card plan holds no PayPal token: ROBOT PAYMENT charges it on its own schedule and tells us by kickback. It keeps the
-- 決済番号 (rp_gid) and 自動課金番号 (rp_acid) the member enters on ROBOT PAYMENT's stop form, and the fixed renewal fee (card_minor).
BEGIN;
DO $$ BEGIN
  IF current_database() <> 'resolute' THEN RAISE EXCEPTION 'Dedicated resolute database required'; END IF;
END $$;
DO $migration$
DECLARE s text;
BEGIN
  FOREACH s IN ARRAY ARRAY['resolute_payments_live','resolute_payments_sandbox'] LOOP
    IF to_regnamespace(s) IS NULL OR to_regclass(s || '.renewal_plans') IS NULL THEN CONTINUE; END IF;
    EXECUTE format($q$ALTER TABLE %I.renewal_plans ADD COLUMN IF NOT EXISTS provider text NOT NULL DEFAULT 'paypal'$q$, s);
    EXECUTE format('ALTER TABLE %I.renewal_plans ALTER COLUMN token_id DROP NOT NULL', s);
    EXECUTE format('ALTER TABLE %I.renewal_plans ADD COLUMN IF NOT EXISTS rp_gid text', s);
    EXECUTE format('ALTER TABLE %I.renewal_plans ADD COLUMN IF NOT EXISTS rp_acid text', s);
    EXECUTE format('ALTER TABLE %I.renewal_plans ADD COLUMN IF NOT EXISTS card_minor integer', s);
    -- The member pressed stop, but ROBOT PAYMENT has not confirmed the stop yet (link method: the member finishes on its stop form).
    EXECUTE format('ALTER TABLE %I.renewal_plans ADD COLUMN IF NOT EXISTS stop_requested_at timestamptz', s);
    EXECUTE format('ALTER TABLE %I.renewal_plans DROP CONSTRAINT IF EXISTS renewal_plans_provider_shape', s);
    EXECUTE format($q$ALTER TABLE %I.renewal_plans ADD CONSTRAINT renewal_plans_provider_shape CHECK (
      (provider = 'paypal' AND token_id IS NOT NULL AND rp_gid IS NULL AND rp_acid IS NULL AND card_minor IS NULL)
      OR (provider = 'card' AND token_id IS NULL AND rp_gid ~ '^[0-9]{1,20}$' AND rp_acid ~ '^[0-9]{1,20}$'
          AND card_minor BETWEEN 1 AND 9999999))$q$, s);
    EXECUTE format('CREATE UNIQUE INDEX IF NOT EXISTS renewal_plans_rp_acid ON %I.renewal_plans(rp_acid) WHERE rp_acid IS NOT NULL', s);
  END LOOP;
END $migration$;
COMMIT;
