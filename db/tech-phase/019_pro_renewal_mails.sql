-- Renewal reminders for Tech Phase PRO yearly paid by bank transfer (owner order Dec 11). A bank-paid year never renews by itself;
-- about 30 days and about 7 days before it ends the member gets one email each: 「PROを続ける（年額 ¥29,800）」 on the account page
-- (bank transfer, card or PayPal; a year paid before the end starts where the current access ends). One row per bank-paid
-- subscription and kind (the unique key), queued by the billing service's mail runner (signup-mail.mjs proRenewalMailWorker) and sent
-- with the same exactly-once rules as the signup email. No address or text is stored: hashes and counts only. Rows go with their
-- subscription (ON DELETE CASCADE); member erasure needs no change (the subscription's user_id becomes the pseudonym, and a mail
-- for a pseudonym is closed unsent).
-- Needs 018 first. Additive and idempotent. One transaction.
-- NOTE: applying this to the live database is a production change that needs the owner's approval
-- (scripts/tech-phase/apply-pro-bank-orders.mjs applies 018 and 019). Until it is applied no reminder is queued or sent.
BEGIN;
DO $$
DECLARE s text;
BEGIN
  FOREACH s IN ARRAY ARRAY['tech_phase_billing_sandbox','tech_phase_billing_live'] LOOP
    IF to_regclass(s || '.subscriptions') IS NULL THEN CONTINUE; END IF;
    IF to_regclass(s || '.bank_orders') IS NULL THEN RAISE EXCEPTION 'Migration 018 required'; END IF;
    EXECUTE format($f$CREATE TABLE IF NOT EXISTS %1$I.pro_renewal_mails (
      mail_id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
      subscription_id uuid NOT NULL REFERENCES %1$I.subscriptions(id) ON DELETE CASCADE,
      kind text NOT NULL CHECK (kind IN ('30d','7d')),
      access_until timestamptz NOT NULL,
      state text NOT NULL DEFAULT 'ready' CHECK (state IN ('ready','attempting','accepted','delivered','uncertain','blocked','closed')),
      provider_id uuid UNIQUE,
      recipient_hash text CHECK (recipient_hash ~ '^[a-f0-9]{64}$'),
      from_hash text CHECK (from_hash ~ '^[a-f0-9]{64}$'),
      attempts integer NOT NULL DEFAULT 0,
      checked_at timestamptz,
      created_at timestamptz NOT NULL DEFAULT now(),
      next_check_at timestamptz NOT NULL DEFAULT now(),
      last_event text CHECK (last_event IN ('sent','delivered','delivery_delayed','bounced','complained','failed','suppressed','unknown')),
      UNIQUE (subscription_id, kind)
    )$f$, s);
    EXECUTE format($f$CREATE INDEX IF NOT EXISTS pro_renewal_mails_due ON %I.pro_renewal_mails(next_check_at) WHERE state IN ('ready','attempting','accepted')$f$, s);
    EXECUTE format('REVOKE ALL ON %I.pro_renewal_mails FROM PUBLIC', s);
    IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = s || '_writer') THEN
      EXECUTE format('GRANT SELECT,INSERT,UPDATE ON %I.pro_renewal_mails TO %I', s, s || '_writer');
    END IF;
  END LOOP;
END $$;
COMMIT;
