-- RESOLUTE bank transfer (ROBOT PAYMENT バンクチェック, HTML link method; owner pack resolute-bank-1209).
-- One row per bank order (orders.quote->>'provider' = 'robotpayment-bank'). The order itself stays in orders ('created' until the
-- money arrives, then 'paid' through the usual paid() path, which grants RESOLUTE and queues the member receipt (034)).
--   opened     the buyer was sent to ROBOT PAYMENT's form; no 受付 notice yet
--   pending    受付 notice (ap=BANK) arrived: account (bank_*), 支払期限 (pay_by); no money, no access
--   underpaid  入金 notice with mf=2 (less than the amount); no access until a later notice reports the full total
--   paid       入金 notice with mf=1 (match) or mf=3 (more than asked; overpaid holds the difference for the owner)
--   refused    受付 failed (rst=2)
--   cancelled  the member bought RESOLUTE another way while this order waited (trigger below); notice_state queues the
--              「お振り込みは不要になりました」 mail when the account had already been shown (pending)
-- An order whose pay_by has passed without money is treated as expired when read (no job needed); ROBOT PAYMENT sends no
-- expiry notice. A late 入金 that ROBOT PAYMENT still reports as a match is recorded with late=true.
-- No buyer's personal data is stored: the account is ROBOT PAYMENT's collection account shown to the buyer.
-- Explicit migration only (owner approval for the live database): scripts/resolute/apply-bank-orders.mjs. Needs 014, 015, 023, 025.
-- Until it is applied, the bank option stays hidden (the payment service checks for this table).
BEGIN;
DO $$ BEGIN
  IF current_database() <> 'resolute' THEN RAISE EXCEPTION 'Dedicated resolute database required'; END IF;
  IF to_regclass('resolute_payments_live.renewal_charges') IS NULL THEN RAISE EXCEPTION 'Migration 025 required'; END IF;
  IF NOT EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'resolute_payment_live_writer') THEN RAISE EXCEPTION 'Migration 015 required'; END IF;
  IF NOT EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'resolute_guest_mail_sender') THEN RAISE EXCEPTION 'Migration 023 required'; END IF;
END $$;
CREATE TABLE IF NOT EXISTS resolute_payments_live.bank_orders (
  order_id uuid PRIMARY KEY REFERENCES resolute_payments_live.orders(id),
  state text NOT NULL DEFAULT 'opened' CHECK (state IN ('opened','pending','underpaid','paid','refused','cancelled')),
  requested_pay_by date NOT NULL,
  gid text CHECK (gid ~ '^\d{1,20}$'),
  bank_code text CHECK (bank_code ~ '^\d{4}$'),
  bank_name text CHECK (char_length(bank_name) BETWEEN 1 AND 80),
  branch_code text CHECK (branch_code ~ '^\d{3}$'),
  branch_name text CHECK (char_length(branch_name) BETWEEN 1 AND 80),
  account_type text CHECK (char_length(account_type) BETWEEN 1 AND 80),
  account_number text CHECK (account_number ~ '^\d{1,8}$'),
  account_holder text CHECK (char_length(account_holder) BETWEEN 1 AND 80),
  pay_by date,
  matching smallint CHECK (matching IN (1,2,3)),
  deposited integer CHECK (deposited >= 0),
  deposited_on date,
  overpaid integer CHECK (overpaid >= 0),
  late boolean NOT NULL DEFAULT false,
  created_at timestamptz NOT NULL DEFAULT CURRENT_TIMESTAMP,
  accepted_at timestamptz,
  paid_at timestamptz,
  cancelled_at timestamptz,
  notice_state text NOT NULL DEFAULT 'none' CHECK (notice_state IN ('none','ready','attempting','accepted','delivered','uncertain','blocked','closed')),
  notice_provider_id uuid UNIQUE,
  notice_recipient_hash text CHECK (notice_recipient_hash ~ '^[a-f0-9]{64}$'),
  notice_from_hash text CHECK (notice_from_hash ~ '^[a-f0-9]{64}$'),
  notice_attempts integer NOT NULL DEFAULT 0,
  notice_checked_at timestamptz,
  notice_next_check_at timestamptz NOT NULL DEFAULT CURRENT_TIMESTAMP,
  notice_last_event text CHECK (notice_last_event IN ('sent','delivered','delivery_delayed','bounced','complained','failed','suppressed','unknown')),
  CHECK (state <> 'pending' OR (gid IS NOT NULL AND pay_by IS NOT NULL AND account_number IS NOT NULL))
);
CREATE UNIQUE INDEX IF NOT EXISTS bank_orders_gid ON resolute_payments_live.bank_orders(gid) WHERE gid IS NOT NULL;
CREATE INDEX IF NOT EXISTS bank_orders_open ON resolute_payments_live.bank_orders(state) WHERE state IN ('opened','pending','underpaid');
CREATE INDEX IF NOT EXISTS bank_orders_notice ON resolute_payments_live.bank_orders(notice_next_check_at) WHERE notice_state IN ('ready','attempting','accepted');
-- Bought another way (card, PayPal, a claimed guest purchase) while a bank order waits: that bank order is cancelled at once, in the
-- same transaction as the new use right, so the member is never asked to transfer for something they already own. The mail is
-- queued only when ROBOT PAYMENT had already given the account (pending) and the deadline has not passed.
CREATE OR REPLACE FUNCTION resolute_payments_live.cancel_waiting_bank_orders() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  IF NEW.kind = 'initial' AND NEW.state = 'active' THEN
    UPDATE resolute_payments_live.bank_orders b SET state='cancelled', cancelled_at=CURRENT_TIMESTAMP,
      notice_state=CASE WHEN b.state='pending' AND b.pay_by >= (CURRENT_TIMESTAMP AT TIME ZONE 'Asia/Tokyo')::date THEN 'ready' ELSE 'none' END
      FROM resolute_payments_live.orders o
      WHERE o.id=b.order_id AND o.user_id=NEW.user_id AND b.order_id<>NEW.order_id AND b.state IN ('opened','pending','underpaid');
  END IF;
  RETURN NEW;
END $$;
DROP TRIGGER IF EXISTS cancel_waiting_bank_orders ON resolute_payments_live.grants;
CREATE TRIGGER cancel_waiting_bank_orders AFTER INSERT ON resolute_payments_live.grants
  FOR EACH ROW EXECUTE FUNCTION resolute_payments_live.cancel_waiting_bank_orders();
REVOKE ALL ON resolute_payments_live.bank_orders FROM PUBLIC;
REVOKE ALL ON FUNCTION resolute_payments_live.cancel_waiting_bank_orders() FROM PUBLIC;
GRANT SELECT,INSERT,UPDATE ON resolute_payments_live.bank_orders TO resolute_payment_live_writer;
GRANT EXECUTE ON FUNCTION resolute_payments_live.cancel_waiting_bank_orders() TO resolute_payment_live_writer;
GRANT SELECT,UPDATE ON resolute_payments_live.bank_orders TO resolute_guest_mail_sender;
COMMIT;
