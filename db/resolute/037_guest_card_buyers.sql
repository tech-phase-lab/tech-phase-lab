-- RESOLUTE card purchase without an account (owner pack resolute-paysheet-1209 §3).
-- A guest pays by card on ROBOT PAYMENT's own form and types an e-mail address there. ROBOT PAYMENT sends that address back in
-- the payment notice (em); it is the only address we ever get for that buyer, so it is kept here, one row per guest card order:
--   - the existing guest receipt (022 guest_receipts, recovery link to connect the purchase to an account) is sent to it;
--   - a second purchase with the same address is flagged for the owner (the payment itself is always recorded).
-- PayPal guests are unchanged (their address is read from PayPal at send time and never stored). Members are unchanged (their
-- address is read from Clerk). Nothing else about the buyer is stored.
-- Explicit migration only (owner approval for the live database): scripts/resolute/apply-guest-card-buyers.mjs. Needs 014, 015, 021,
-- 022 and 023. Until it is applied, card purchase without an account stays closed (the payment service checks for this table).
BEGIN;
DO $$ BEGIN
  IF current_database() <> 'resolute' THEN RAISE EXCEPTION 'Dedicated resolute database required'; END IF;
  IF to_regclass('resolute_payments_live.guest_receipts') IS NULL THEN RAISE EXCEPTION 'Migration 022 required'; END IF;
  IF NOT EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'resolute_payment_live_writer') THEN RAISE EXCEPTION 'Migration 015 required'; END IF;
  IF NOT EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'resolute_guest_mail_sender') THEN RAISE EXCEPTION 'Migration 023 required'; END IF;
END $$;
CREATE TABLE IF NOT EXISTS resolute_payments_live.guest_card_buyers (
  order_id uuid PRIMARY KEY REFERENCES resolute_payments_live.orders(id),
  email text NOT NULL CHECK (char_length(email) BETWEEN 6 AND 254 AND email !~ '[[:space:][:cntrl:]<>"(),;:\\]' AND email ~ '^[^@]+@[^@]+\.[A-Za-z]{2,63}$'),
  email_key text NOT NULL CHECK (email_key ~ '^[a-f0-9]{64}$'),
  created_at timestamptz NOT NULL DEFAULT CURRENT_TIMESTAMP
);
-- email_key: sha256 of the lower-cased address, for the same-address check without reading addresses.
CREATE INDEX IF NOT EXISTS guest_card_buyers_key ON resolute_payments_live.guest_card_buyers(email_key);
REVOKE ALL ON resolute_payments_live.guest_card_buyers FROM PUBLIC;
GRANT SELECT,INSERT ON resolute_payments_live.guest_card_buyers TO resolute_payment_live_writer;
GRANT SELECT ON resolute_payments_live.guest_card_buyers TO resolute_guest_mail_sender;
COMMIT;
