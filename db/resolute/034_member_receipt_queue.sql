-- Purchase confirmation email for signed-in members (owner, Dec 5: 「ログインするとなぜメールが届かないんだ？」).
-- Same shape as guest_receipts (022): one row per paid member order, queued by the database itself when the order becomes
-- paid, so a repeated PayPal webhook, capture or ROBOT PAYMENT kickback can never queue a second email (primary key).
-- No address, name or text is stored: only hashes and counts. The address is read from Clerk at send time.
-- Not queued: guest orders (they get the guest receipt), claimed guest orders (guest_id is set), automatic renewal charges
-- (renewal_charges row), erased members. No backfill: orders paid before this migration are not emailed.
-- Explicit migration only (owner approval for the live database). Needs 014, 021, 022, 023 and 025 first.
BEGIN;
DO $$ BEGIN
  IF current_database() <> 'resolute' THEN RAISE EXCEPTION 'Dedicated resolute database required'; END IF;
  IF to_regclass('resolute_payments_live.renewal_charges') IS NULL THEN RAISE EXCEPTION 'Migration 025 required'; END IF;
  IF NOT EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'resolute_guest_mail_sender') THEN RAISE EXCEPTION 'Migration 023 required'; END IF;
END $$;
CREATE TABLE IF NOT EXISTS resolute_payments_live.member_receipts (
  order_id uuid PRIMARY KEY REFERENCES resolute_payments_live.orders(id) ON DELETE CASCADE,
  state text NOT NULL DEFAULT 'ready' CHECK(state IN ('ready','attempting','accepted','delivered','uncertain','blocked','closed')),
  provider_id uuid UNIQUE,
  recipient_hash text CHECK(recipient_hash ~ '^[a-f0-9]{64}$'),
  from_hash text CHECK(from_hash ~ '^[a-f0-9]{64}$'),
  attempts integer NOT NULL DEFAULT 0,
  checked_at timestamptz,
  created_at timestamptz NOT NULL DEFAULT CURRENT_TIMESTAMP,
  next_check_at timestamptz NOT NULL DEFAULT CURRENT_TIMESTAMP,
  last_event text CHECK(last_event IN ('sent','delivered','delivery_delayed','bounced','complained','failed','suppressed','unknown'))
);
CREATE OR REPLACE FUNCTION resolute_payments_live.queue_member_receipt() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  IF NEW.state='paid' AND NEW.guest_id IS NULL AND NEW.user_id ~ '^user_[A-Za-z0-9]{1,128}$' AND NEW.user_id !~ '^user_erased'
    AND NEW.capture_id IS NOT NULL AND NEW.paid_at IS NOT NULL AND NEW.quote->>'kind' IN ('initial','renewal')
    AND NOT EXISTS (SELECT 1 FROM resolute_payments_live.renewal_charges c WHERE c.order_id=NEW.id) THEN
    INSERT INTO resolute_payments_live.member_receipts(order_id) VALUES(NEW.id) ON CONFLICT DO NOTHING;
  END IF;
  RETURN NEW;
END $$;
DROP TRIGGER IF EXISTS queue_member_receipt ON resolute_payments_live.orders;
CREATE TRIGGER queue_member_receipt AFTER INSERT OR UPDATE OF state ON resolute_payments_live.orders
  FOR EACH ROW EXECUTE FUNCTION resolute_payments_live.queue_member_receipt();
REVOKE ALL ON resolute_payments_live.member_receipts FROM PUBLIC;
REVOKE ALL ON FUNCTION resolute_payments_live.queue_member_receipt() FROM PUBLIC;
GRANT SELECT,INSERT ON resolute_payments_live.member_receipts TO resolute_payment_live_writer;
GRANT SELECT,UPDATE ON resolute_payments_live.member_receipts TO resolute_guest_mail_sender;
COMMIT;
