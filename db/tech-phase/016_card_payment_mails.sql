-- Card payment emails for Tech Phase PRO paid by ROBOT PAYMENT (owner, Dec 5): one email when an automatic charge fails
-- (「カードのお支払いができませんでした。カードを変更してください。」) and one when the retry fails too and PRO stops
-- (「お支払いができなかったため、PROを停止しました。」). Queued by the database when the kickback's event row is inserted
-- (events: ROBOT_PAYMENT.RETRYING / ROBOT_PAYMENT.STOPPED_AFTER_FAILURE), so a repeated kickback can never queue a second
-- email (the event id is the primary key), and a second failure notice of the same cycle (within 20 days) queues none.
-- No address or text is stored: hashes and counts only. Rows go with their event or subscription (ON DELETE CASCADE).
-- Needs 014 and 015 first. Idempotent. One transaction.
-- NOTE: applying this to the live database is a production change that needs the owner's approval
-- (scripts/tech-phase/apply-signup-mail.mjs applies 015 and 016).
BEGIN;
DO $$
DECLARE s text;
BEGIN
  FOREACH s IN ARRAY ARRAY['tech_phase_billing_sandbox','tech_phase_billing_live'] LOOP
    IF to_regclass(s || '.events') IS NULL THEN CONTINUE; END IF;
    EXECUTE format($f$CREATE TABLE IF NOT EXISTS %1$I.card_payment_mails (
      event_id text PRIMARY KEY REFERENCES %1$I.events(event_id) ON DELETE CASCADE,
      mail_id uuid NOT NULL UNIQUE DEFAULT gen_random_uuid(),
      subscription_id uuid NOT NULL REFERENCES %1$I.subscriptions(id) ON DELETE CASCADE,
      kind text NOT NULL CHECK (kind IN ('failed','stopped')),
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
    EXECUTE format($f$CREATE OR REPLACE FUNCTION %1$I.queue_card_payment_mail() RETURNS trigger LANGUAGE plpgsql AS $q$
      DECLARE k text;
      BEGIN
        k := CASE NEW.event_type WHEN 'ROBOT_PAYMENT.RETRYING' THEN 'failed' WHEN 'ROBOT_PAYMENT.STOPPED_AFTER_FAILURE' THEN 'stopped' END;
        IF k IS NOT NULL AND NOT EXISTS (SELECT 1 FROM %1$I.card_payment_mails m WHERE m.subscription_id = NEW.subscription_id
            AND m.kind = k AND m.created_at > now() - interval '20 days') THEN
          INSERT INTO %1$I.card_payment_mails(event_id, subscription_id, kind) VALUES (NEW.event_id, NEW.subscription_id, k) ON CONFLICT DO NOTHING;
        END IF;
        RETURN NEW;
      END $q$ $f$, s);
    EXECUTE format('DROP TRIGGER IF EXISTS queue_card_payment_mail ON %I.events', s);
    EXECUTE format('CREATE TRIGGER queue_card_payment_mail AFTER INSERT ON %1$I.events FOR EACH ROW EXECUTE FUNCTION %1$I.queue_card_payment_mail()', s);
    EXECUTE format('REVOKE ALL ON %I.card_payment_mails FROM PUBLIC', s);
    EXECUTE format('REVOKE ALL ON FUNCTION %I.queue_card_payment_mail() FROM PUBLIC', s);
    IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = s || '_writer') THEN
      EXECUTE format('GRANT SELECT,INSERT,UPDATE ON %I.card_payment_mails TO %I', s, s || '_writer');
    END IF;
  END LOOP;
END $$;
COMMIT;
