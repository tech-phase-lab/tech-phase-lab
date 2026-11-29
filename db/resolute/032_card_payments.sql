-- RESOLUTE card payments (PayPal Expanded Checkout: card fields, in-page PayPal, Google Pay, Apple Pay).
-- Explicit migration only; safe to run twice. NOT applied by this change: the owner applies it before turning on
-- RESOLUTE_CARD_FIELDS_ENABLED. Needs 025_auto_renewal.sql first (renewal_plans, the 'declined' order state).
-- Applying it changes nothing for buyers: every existing plan stays a PayPal plan, and no order is a card order until
-- the flag is on.
-- Holds no card number, expiry or security code: only PayPal's saved-card token (token_id, as for PayPal), the card
-- brand and last four digits PayPal reports, and the card network's reference for the first payment (needed to charge
-- the renewals that follow it as stored-credential payments).
BEGIN;
DO $$ BEGIN
  IF current_database() <> 'resolute' THEN RAISE EXCEPTION 'Dedicated resolute database required'; END IF;
END $$;
DO $migration$
DECLARE s text;
BEGIN
  FOREACH s IN ARRAY ARRAY['resolute_payments_live','resolute_payments_sandbox'] LOOP
    IF to_regnamespace(s) IS NULL THEN CONTINUE; END IF;
    IF to_regclass(s || '.renewal_plans') IS NULL THEN RAISE EXCEPTION 'Apply 025_auto_renewal.sql first (%)', s; END IF;
    EXECUTE format($q$ALTER TABLE %I.renewal_plans ADD COLUMN IF NOT EXISTS payment_method text NOT NULL DEFAULT 'paypal'$q$, s);
    EXECUTE format('ALTER TABLE %I.renewal_plans ADD COLUMN IF NOT EXISTS card_brand text', s);
    EXECUTE format('ALTER TABLE %I.renewal_plans ADD COLUMN IF NOT EXISTS card_last4 text', s);
    EXECUTE format('ALTER TABLE %I.renewal_plans ADD COLUMN IF NOT EXISTS network_reference_id text', s);
    EXECUTE format('ALTER TABLE %I.renewal_plans ADD COLUMN IF NOT EXISTS network_reference_network text', s);
    EXECUTE format('ALTER TABLE %I.renewal_plans ADD COLUMN IF NOT EXISTS network_reference_date text', s);
    EXECUTE format('ALTER TABLE %I.renewal_plans DROP CONSTRAINT IF EXISTS renewal_plans_payment_method_check', s);
    EXECUTE format($q$ALTER TABLE %I.renewal_plans ADD CONSTRAINT renewal_plans_payment_method_check CHECK (
      payment_method IN ('paypal','card')
      AND (card_brand IS NULL OR card_brand ~ '^[A-Z_]{1,32}$')
      AND (card_last4 IS NULL OR card_last4 ~ '^[0-9]{4}$')
      AND (network_reference_id IS NULL OR network_reference_id ~ '^[A-Za-z0-9_-]{1,64}$')
      AND (network_reference_network IS NULL OR network_reference_network ~ '^[A-Z_]{1,32}$')
      AND (network_reference_date IS NULL OR network_reference_date ~ '^[0-9]{4}$')
      AND (payment_method = 'card' OR (card_brand IS NULL AND card_last4 IS NULL AND network_reference_id IS NULL
        AND network_reference_network IS NULL AND network_reference_date IS NULL)))$q$, s);
    -- An in-page payment PayPal refused (no liability shift, declined card) closes its order as 'declined', the state
    -- 025 added for declined renewals. Re-asserted here so this migration alone is enough for card payments.
    EXECUTE format('ALTER TABLE %I.orders DROP CONSTRAINT IF EXISTS orders_state_check', s);
    EXECUTE format($q$ALTER TABLE %I.orders ADD CONSTRAINT orders_state_check
      CHECK (state IN ('creating','created','capturing','paid','held','suspended','revoked','declined'))$q$, s);
    -- The refused-tries limit (store.mjs DECLINED_LIMIT) counts a buyer's declined in-page orders of the last hour.
    EXECUTE format($q$CREATE INDEX IF NOT EXISTS orders_declined_in_page ON %I.orders(user_id, created_at)
      WHERE state = 'declined' AND quote ? 'method'$q$, s);
  END LOOP;
END $migration$;
COMMIT;
