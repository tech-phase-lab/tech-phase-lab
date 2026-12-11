-- Tech Phase PRO yearly by bank transfer (ROBOT PAYMENT バンクチェック, HTML link method; owner order Dec 11 「大至急作って」).
-- Same flow as RESOLUTE's bank transfer (db/resolute/036_bank_orders.sql), in the PRO billing ledger next to the card checkouts.
-- One row per bank order (bank_orders). Nothing here grants by itself: when ROBOT PAYMENT reports the money (入金, mf=1 or 3) the
-- billing service writes, in ONE transaction, a subscription row (provider 'robotpayment-bank', state 'cancelled' = never renews,
-- id = the bank order id), its payment (transaction RB<gid>) and one paid period of one year. That is the same entitlement source
-- as every other PRO purchase (entitlement_periods), and the payment row queues the PRO receipt mail (015) exactly once.
--   opened     the buyer was sent to ROBOT PAYMENT's form; no 受付 notice yet
--   pending    受付 notice (ap=BANK): ROBOT PAYMENT's collection account (bank_*) and 支払期限 (pay_by); no money, no access
--   underpaid  入金 notice with mf=2 (less than the amount): no access until a later notice reports the full total
--   paid       入金 notice with mf=1 (match) or mf=3 (more than asked; overpaid holds the difference for the owner)
--   refused    受付 failed (rst=2)
--   cancelled  cancel_reason 'other-purchase': the member got PRO another way (card / PayPal payment) while it waited (trigger
--              below; notice_state queues 「お振り込みは不要になりました」 when the account had been shown and the deadline is ahead);
--              'superseded': a newer bank order replaced it before ROBOT PAYMENT's 受付 came (no account was ever shown, no mail)
-- An order whose pay_by has passed without money is read as expired (no job needed). No buyer personal data is stored: the account
-- is ROBOT PAYMENT's collection account shown to the buyer. Member erasure (009/013/017) is extended at the end of this file.
-- Additive and idempotent: a new table, a widened provider check (adds 'robotpayment-bank'), a new trigger on payments and the
-- erase_member function re-created with the bank lines. One transaction. Needs 005, 008, 010, 014, 015 (and 009/017 on live).
-- NOTE: applying this to the live database is a production change that needs the owner's approval
-- (scripts/tech-phase/apply-pro-bank-orders.mjs). Until it is applied the PRO bank option stays closed (the service checks this table).
BEGIN;
DO $$
DECLARE s text;
BEGIN
  FOREACH s IN ARRAY ARRAY['tech_phase_billing_sandbox','tech_phase_billing_live'] LOOP
    IF to_regclass(s || '.subscriptions') IS NULL THEN CONTINUE; END IF;
    IF to_regclass(s || '.signup_mails') IS NULL THEN RAISE EXCEPTION 'Migration 015 required'; END IF;
    IF NOT EXISTS (SELECT 1 FROM information_schema.columns WHERE table_schema = s AND table_name = 'subscriptions' AND column_name = 'rp_code') THEN
      RAISE EXCEPTION 'Migration 014 required';
    END IF;
    -- 014's provider check, widened to the bank provider (same rules as the card: yen, no PayPal id, a P order code).
    EXECUTE format('ALTER TABLE %I.subscriptions DROP CONSTRAINT IF EXISTS subscriptions_provider_check', s);
    EXECUTE format($f$ALTER TABLE %I.subscriptions ADD CONSTRAINT subscriptions_provider_check CHECK (
      provider IN ('paypal','robotpayment','robotpayment-bank')
      AND (provider = 'paypal' OR (currency = 'JPY' AND paypal_id IS NULL AND rp_code ~ '^P[0-9a-f]{32}$'))
      AND (rp_acid IS NULL OR rp_acid ~ '^[0-9]{1,20}$') AND (rp_first_gid IS NULL OR rp_first_gid ~ '^[0-9]{1,20}$')
      AND (card_notice IS NULL OR card_notice IN ('declined','retrying','stopped-after-failure','stopped','charged-after-cancel'))
      AND (provider <> 'robotpayment-bank' OR (minor = 29800 AND state IN ('cancelled','expired') AND rp_acid IS NULL)))$f$, s);
    EXECUTE format($f$CREATE TABLE IF NOT EXISTS %1$I.bank_orders (
      id uuid PRIMARY KEY,
      user_id text NOT NULL CHECK (length(user_id) BETWEEN 1 AND 128),
      currency text NOT NULL DEFAULT 'JPY' CHECK (currency = 'JPY'),
      minor integer NOT NULL CHECK (minor = 29800),
      terms_version text NOT NULL CHECK (length(terms_version) BETWEEN 1 AND 128),
      terms_consent_at timestamptz NOT NULL,
      state text NOT NULL DEFAULT 'opened' CHECK (state IN ('opened','pending','underpaid','paid','refused','cancelled')),
      cancel_reason text CHECK (cancel_reason IN ('other-purchase','superseded')),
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
      paid_after_cancel boolean NOT NULL DEFAULT false,
      subscription_id uuid UNIQUE REFERENCES %1$I.subscriptions(id),
      created_at timestamptz NOT NULL DEFAULT now(),
      updated_at timestamptz NOT NULL DEFAULT now(),
      accepted_at timestamptz,
      paid_at timestamptz,
      cancelled_at timestamptz,
      notice_state text NOT NULL DEFAULT 'none' CHECK (notice_state IN ('none','ready','attempting','accepted','delivered','uncertain','blocked','closed')),
      notice_provider_id uuid UNIQUE,
      notice_recipient_hash text CHECK (notice_recipient_hash ~ '^[a-f0-9]{64}$'),
      notice_from_hash text CHECK (notice_from_hash ~ '^[a-f0-9]{64}$'),
      notice_attempts integer NOT NULL DEFAULT 0,
      notice_checked_at timestamptz,
      notice_next_check_at timestamptz NOT NULL DEFAULT now(),
      notice_last_event text CHECK (notice_last_event IN ('sent','delivered','delivery_delayed','bounced','complained','failed','suppressed','unknown')),
      CHECK (state <> 'pending' OR (gid IS NOT NULL AND pay_by IS NOT NULL AND account_number IS NOT NULL)),
      CHECK (state <> 'paid' OR subscription_id IS NOT NULL),
      CHECK ((state = 'cancelled') = (cancel_reason IS NOT NULL))
    )$f$, s);
    EXECUTE format('CREATE UNIQUE INDEX IF NOT EXISTS bank_orders_gid ON %I.bank_orders(gid) WHERE gid IS NOT NULL', s);
    EXECUTE format($f$CREATE INDEX IF NOT EXISTS bank_orders_open ON %I.bank_orders(user_id) WHERE state IN ('opened','pending','underpaid')$f$, s);
    EXECUTE format($f$CREATE INDEX IF NOT EXISTS bank_orders_notice ON %I.bank_orders(notice_next_check_at) WHERE notice_state IN ('ready','attempting','accepted')$f$, s);
    -- PRO bought another way (a card or PayPal payment recorded for this member) while a bank order waits: that bank order is cancelled
    -- in the same transaction, so the member is never asked to transfer for PRO they already have. The bank order's own payment is
    -- skipped (its subscription is the bank order). The mail is queued only when ROBOT PAYMENT had already given the account
    -- (pending / underpaid) and the deadline has not passed.
    EXECUTE format($f$CREATE OR REPLACE FUNCTION %1$I.cancel_waiting_bank_orders() RETURNS trigger LANGUAGE plpgsql AS $q$
      BEGIN
        UPDATE %1$I.bank_orders b SET state='cancelled', cancel_reason='other-purchase', cancelled_at=now(), updated_at=now(),
          notice_state=CASE WHEN b.state IN ('pending','underpaid') AND b.pay_by >= (now() AT TIME ZONE 'Asia/Tokyo')::date THEN 'ready' ELSE 'none' END
          FROM %1$I.subscriptions s
          WHERE s.id=NEW.subscription_id AND b.user_id=s.user_id AND b.state IN ('opened','pending','underpaid')
            AND (b.subscription_id IS NULL OR b.subscription_id<>NEW.subscription_id) AND b.id<>NEW.subscription_id;
        RETURN NEW;
      END $q$ $f$, s);
    EXECUTE format('DROP TRIGGER IF EXISTS cancel_waiting_bank_orders ON %I.payments', s);
    EXECUTE format('CREATE TRIGGER cancel_waiting_bank_orders AFTER INSERT ON %1$I.payments FOR EACH ROW EXECUTE FUNCTION %1$I.cancel_waiting_bank_orders()', s);
    EXECUTE format('REVOKE ALL ON %I.bank_orders FROM PUBLIC', s);
    EXECUTE format('REVOKE ALL ON FUNCTION %I.cancel_waiting_bank_orders() FROM PUBLIC', s);
    IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = s || '_writer') THEN
      EXECUTE format('GRANT SELECT,INSERT,UPDATE ON %I.bank_orders TO %I', s, s || '_writer');
    END IF;
  END LOOP;
END $$;

-- Member erasure (live only, where 009/017 exist): the same function as 017 plus bank orders. A bank order still waiting for money
-- (受付 in, deadline not passed) is an open contract; a never-accepted or closed unpaid order (no money, no 受付 numbers kept) is
-- removed; every other bank order is kept under the same pseudonym as the member's subscriptions (accounting retention).
DO $$ BEGIN
  IF to_regclass('tech_phase_billing_live.member_erasures') IS NULL OR to_regclass('tech_phase_billing_live.bank_orders') IS NULL THEN RETURN; END IF;
  -- Only the owner of erase_member (the member-erasure apply job's role) may replace it. Another role leaves 017's function as it is
  -- (the apply job then reports erasureCoversBank=false and the member-erasure apply job re-runs this file); the bank table stays.
  BEGIN
  EXECUTE $f$
CREATE OR REPLACE FUNCTION tech_phase_billing_live.erase_member(p_user_id text) RETURNS text
LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog AS $e$
DECLARE
  v_pseudonym text;
  v_last timestamptz;
BEGIN
  IF p_user_id IS NULL OR p_user_id !~ '^user_[A-Za-z0-9]{1,128}$' OR p_user_id ~ '^user_erased' THEN
    RAISE EXCEPTION 'invalid-member';
  END IF;
  IF p_user_id IN ('user_3JulL4D07KtVl5Eg2zdY1iczKbC', 'user_3LHR1K8f8zwyDcVzMg7ud6KB9Wb', 'user_3Ml5gAiMzyr1GsYSq7BMzSqErb3') THEN
    RAISE EXCEPTION 'owner-account';
  END IF;
  PERFORM pg_advisory_xact_lock(hashtextextended('tech-phase-member-erasure:' || p_user_id, 0));
  DELETE FROM tech_phase_billing_live.subscriptions s
   WHERE s.user_id = p_user_id AND s.state = 'creating' AND s.paypal_id IS NULL
     AND NOT EXISTS (SELECT 1 FROM tech_phase_billing_live.payments p WHERE p.subscription_id = s.id)
     AND NOT EXISTS (SELECT 1 FROM tech_phase_billing_live.events e WHERE e.subscription_id = s.id)
     AND NOT EXISTS (SELECT 1 FROM tech_phase_billing_live.review_holds h WHERE h.subscription_id = s.id)
     AND NOT EXISTS (SELECT 1 FROM tech_phase_billing_live.recovery_queue q WHERE q.subscription_id = s.id);
  UPDATE tech_phase_billing_live.subscriptions s SET state = 'expired', updated_at = now()
   WHERE s.user_id = p_user_id AND s.state = 'approval_pending' AND s.paypal_id IS NOT NULL
     AND s.created_at < now() - interval '72 hours'
     AND NOT EXISTS (SELECT 1 FROM tech_phase_billing_live.payments p WHERE p.subscription_id = s.id)
     AND NOT EXISTS (SELECT 1 FROM tech_phase_billing_live.events e WHERE e.subscription_id = s.id)
     AND NOT EXISTS (SELECT 1 FROM tech_phase_billing_live.review_holds h WHERE h.subscription_id = s.id);
  IF EXISTS (SELECT 1 FROM tech_phase_billing_live.subscriptions
             WHERE user_id = p_user_id AND state NOT IN ('cancelled', 'expired')) THEN
    RAISE EXCEPTION 'open-contract';
  END IF;
  IF EXISTS (SELECT 1 FROM tech_phase_billing_live.bank_orders
             WHERE user_id = p_user_id AND state IN ('pending', 'underpaid') AND pay_by >= (now() AT TIME ZONE 'Asia/Tokyo')::date) THEN
    RAISE EXCEPTION 'open-contract';
  END IF;
  DELETE FROM tech_phase_billing_live.bank_orders
   WHERE user_id = p_user_id AND gid IS NULL AND subscription_id IS NULL AND state IN ('opened', 'cancelled', 'refused');
  IF NOT EXISTS (SELECT 1 FROM tech_phase_billing_live.subscriptions WHERE user_id = p_user_id)
     AND NOT EXISTS (SELECT 1 FROM tech_phase_billing_live.bank_orders WHERE user_id = p_user_id) THEN
    RETURN 'nothing-to-erase';
  END IF;
  SELECT greatest(
      (SELECT greatest(max(s.updated_at), max(p.paid_at)) FROM tech_phase_billing_live.subscriptions s
        LEFT JOIN tech_phase_billing_live.payments p ON p.subscription_id = s.id WHERE s.user_id = p_user_id),
      (SELECT max(b.updated_at) FROM tech_phase_billing_live.bank_orders b WHERE b.user_id = p_user_id)) INTO v_last;
  v_pseudonym := 'user_erased' || replace(gen_random_uuid()::text, '-', '');
  INSERT INTO tech_phase_billing_live.member_erasures(pseudonym, retain_until)
    VALUES (v_pseudonym, date_trunc('year', v_last AT TIME ZONE 'Asia/Tokyo') AT TIME ZONE 'Asia/Tokyo' + interval '8 years 6 months');
  DELETE FROM tech_phase_billing_live.recovery_queue q
   USING tech_phase_billing_live.subscriptions s WHERE q.subscription_id = s.id AND s.user_id = p_user_id;
  UPDATE tech_phase_billing_live.subscriptions SET user_id = v_pseudonym, updated_at = now() WHERE user_id = p_user_id;
  UPDATE tech_phase_billing_live.bank_orders SET user_id = v_pseudonym, updated_at = now() WHERE user_id = p_user_id;
  RETURN 'erased';
END $e$;
$f$;
  REVOKE ALL ON FUNCTION tech_phase_billing_live.erase_member(text) FROM PUBLIC;
  IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'tech_phase_member_erasure') THEN
    GRANT EXECUTE ON FUNCTION tech_phase_billing_live.erase_member(text) TO tech_phase_member_erasure;
  END IF;
  EXCEPTION WHEN insufficient_privilege THEN RAISE NOTICE 'erase_member not replaced (not its owner)';
  END;
END $$;
COMMIT;
