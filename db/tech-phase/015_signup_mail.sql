-- Tech Phase PRO signup confirmation email queue (owner, Dec 5). One row per subscription, written by the database when the
-- subscription's FIRST payment row is inserted (PayPal or ROBOT PAYMENT card), so a repeated webhook or kickback can never
-- queue a second email (primary key) and renewals never queue one. No address or text is stored: hashes and counts only.
-- No backfill: members who paid before this migration are not emailed. Rows go with their subscription (ON DELETE CASCADE),
-- so member erasure (009/013) keeps working. Idempotent. One transaction.
-- NOTE: applying this to the live database is a production change that needs the owner's approval
-- (scripts/tech-phase/apply-signup-mail.mjs).
BEGIN;
DO $$
DECLARE s text;
BEGIN
  FOREACH s IN ARRAY ARRAY['tech_phase_billing_sandbox','tech_phase_billing_live'] LOOP
    IF to_regclass(s || '.payments') IS NULL THEN CONTINUE; END IF;
    EXECUTE format($f$CREATE TABLE IF NOT EXISTS %1$I.signup_mails (
      subscription_id uuid PRIMARY KEY REFERENCES %1$I.subscriptions(id) ON DELETE CASCADE,
      transaction_id text NOT NULL REFERENCES %1$I.payments(transaction_id) ON DELETE CASCADE,
      state text NOT NULL DEFAULT 'ready' CHECK (state IN ('ready','attempting','accepted','delivered','uncertain','blocked','closed')),
      provider_id uuid UNIQUE,
      recipient_hash text CHECK (recipient_hash ~ '^[a-f0-9]{64}$'),
      from_hash text CHECK (from_hash ~ '^[a-f0-9]{64}$'),
      attempts integer NOT NULL DEFAULT 0,
      checked_at timestamptz,
      created_at timestamptz NOT NULL DEFAULT now(),
      next_check_at timestamptz NOT NULL DEFAULT now(),
      last_event text CHECK (last_event IN ('sent','delivered','delivery_delayed','bounced','complained','failed','suppressed','unknown'))
    )$f$, s);
    EXECUTE format($f$CREATE OR REPLACE FUNCTION %1$I.queue_signup_mail() RETURNS trigger LANGUAGE plpgsql AS $q$
      BEGIN
        IF NOT EXISTS (SELECT 1 FROM %1$I.payments p WHERE p.subscription_id = NEW.subscription_id AND p.transaction_id <> NEW.transaction_id) THEN
          INSERT INTO %1$I.signup_mails(subscription_id, transaction_id) VALUES (NEW.subscription_id, NEW.transaction_id) ON CONFLICT DO NOTHING;
        END IF;
        RETURN NEW;
      END $q$ $f$, s);
    EXECUTE format('DROP TRIGGER IF EXISTS queue_signup_mail ON %I.payments', s);
    EXECUTE format('CREATE TRIGGER queue_signup_mail AFTER INSERT ON %1$I.payments FOR EACH ROW EXECUTE FUNCTION %1$I.queue_signup_mail()', s);
    EXECUTE format('REVOKE ALL ON %I.signup_mails FROM PUBLIC', s);
    EXECUTE format('REVOKE ALL ON FUNCTION %I.queue_signup_mail() FROM PUBLIC', s);
    IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = s || '_writer') THEN
      EXECUTE format('GRANT SELECT,INSERT,UPDATE ON %I.signup_mails TO %I', s, s || '_writer');
    END IF;
  END LOOP;
END $$;
COMMIT;
