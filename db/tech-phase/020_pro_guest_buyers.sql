-- Tech Phase PRO without logging in (owner order Dec 11-12: about 40% of sales were lost at the sign-in step).
-- A signed-out buyer types one e-mail address in the pay sheet, then pays by card, PayPal or (yearly) bank transfer exactly as a member
-- does. The contract, its payments and its paid periods are the same rows as every PRO purchase (subscriptions / payments / periods /
-- bank_orders), held under a guest id (guest_<sha256 of a random browser token>) instead of a Clerk user id. A guest id never reaches
-- the site's membership check, so nothing is unlocked until the buyer claims the purchase:
--   guest_buyers  one row per guest: the address they typed (needed: the only way to reach them), page language, and the current
--                 claim link's sha256 and expiry. When the purchase is claimed (attached to a Clerk account), the address is removed
--                 (Clerk holds the member's own address from then on) and only the sha256 of the claiming account id is kept, so a
--                 repeated press by the same account answers "already claimed" and any other account is refused (single use).
--   guest_mails   the one e-mail 「Tech Phase PROのお申し込みありがとうございます」 with the claim link. 'paid' is queued by the database
--                 when the guest contract's FIRST payment row is inserted (trigger below; renewals never queue one), 'resend' by the
--                 billing service when the buyer asks for a new link. Same exactly-once states as signup_mails (015). The link itself
--                 is never stored: only its sha256 (guest_buyers.claim_hash), replaced by every new mail.
-- A paid guest who never claims is never lost: the contract keeps billing and stays in the owner's buyer sheet (区分 ゲスト).
-- Claiming moves the guest's rows to the account (subscriptions.user_id, bank_orders.user_id): renewals (card auto-charge, PayPal
-- subscription) then extend that account. Existing rows are never touched by this file. Additive and idempotent; one transaction.
-- Needs 005, 014 and 015 (018 when bank orders exist). Member erasure needs no change: a claimed guest row holds no address and no
-- account id, and an unclaimed one belongs to no member.
-- NOTE: applying this to the live database is a production change that needs the owner's approval
-- (scripts/tech-phase/apply-pro-guest-buyers.mjs). Until it is applied the billing service refuses every guest purchase.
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
    EXECUTE format($f$CREATE TABLE IF NOT EXISTS %1$I.guest_buyers (
      guest_id text PRIMARY KEY CHECK (guest_id ~ '^guest_[a-f0-9]{64}$'),
      email text CHECK (email IS NULL OR (char_length(email) BETWEEN 6 AND 254 AND email !~ '[[:space:][:cntrl:]<>"(),;:\\]'
        AND email ~ '^[^@]+@[^@]+\.[A-Za-z]{2,63}$')),
      email_key text NOT NULL CHECK (email_key ~ '^[a-f0-9]{64}$'),
      language text NOT NULL DEFAULT 'ja' CHECK (language IN ('ja','en')),
      claim_hash text UNIQUE CHECK (claim_hash ~ '^[a-f0-9]{64}$'),
      claim_expires_at timestamptz,
      claimed_by_hash text CHECK (claimed_by_hash ~ '^[a-f0-9]{64}$'),
      claimed_at timestamptz,
      created_at timestamptz NOT NULL DEFAULT now(),
      updated_at timestamptz NOT NULL DEFAULT now(),
      CHECK ((claimed_at IS NULL) = (claimed_by_hash IS NULL)),
      CHECK (claimed_at IS NOT NULL OR email IS NOT NULL),
      CHECK ((claim_hash IS NULL) = (claim_expires_at IS NULL))
    )$f$, s);
    EXECUTE format('CREATE INDEX IF NOT EXISTS guest_buyers_email_key ON %I.guest_buyers(email_key) WHERE claimed_at IS NULL', s);
    EXECUTE format($f$CREATE TABLE IF NOT EXISTS %1$I.guest_mails (
      mail_id uuid PRIMARY KEY,
      guest_id text NOT NULL REFERENCES %1$I.guest_buyers(guest_id),
      subscription_id uuid NOT NULL REFERENCES %1$I.subscriptions(id) ON DELETE CASCADE,
      reason text NOT NULL CHECK (reason IN ('paid','resend')),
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
    EXECUTE format($f$CREATE UNIQUE INDEX IF NOT EXISTS guest_mails_paid ON %I.guest_mails(subscription_id) WHERE reason='paid'$f$, s);
    EXECUTE format($f$CREATE INDEX IF NOT EXISTS guest_mails_due ON %I.guest_mails(next_check_at) WHERE state IN ('ready','attempting','accepted')$f$, s);
    EXECUTE format('CREATE INDEX IF NOT EXISTS guest_mails_guest ON %I.guest_mails(guest_id, created_at)', s);
    -- The first payment of a guest contract queues the guest mail (mail_id = the subscription id). Members are not affected.
    EXECUTE format($f$CREATE OR REPLACE FUNCTION %1$I.queue_guest_mail() RETURNS trigger LANGUAGE plpgsql AS $q$
      BEGIN
        INSERT INTO %1$I.guest_mails(mail_id, guest_id, subscription_id, reason)
          SELECT s.id, s.user_id, s.id, 'paid' FROM %1$I.subscriptions s JOIN %1$I.guest_buyers g ON g.guest_id = s.user_id
          WHERE s.id = NEW.subscription_id AND s.user_id ~ '^guest_[a-f0-9]{64}$' AND g.claimed_at IS NULL
            AND NOT EXISTS (SELECT 1 FROM %1$I.payments p WHERE p.subscription_id = NEW.subscription_id AND p.transaction_id <> NEW.transaction_id)
          ON CONFLICT DO NOTHING;
        RETURN NEW;
      END $q$ $f$, s);
    EXECUTE format('DROP TRIGGER IF EXISTS queue_guest_mail ON %I.payments', s);
    EXECUTE format('CREATE TRIGGER queue_guest_mail AFTER INSERT ON %1$I.payments FOR EACH ROW EXECUTE FUNCTION %1$I.queue_guest_mail()', s);
    EXECUTE format('REVOKE ALL ON %I.guest_buyers FROM PUBLIC', s);
    EXECUTE format('REVOKE ALL ON %I.guest_mails FROM PUBLIC', s);
    EXECUTE format('REVOKE ALL ON FUNCTION %I.queue_guest_mail() FROM PUBLIC', s);
    IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = s || '_writer') THEN
      EXECUTE format('GRANT SELECT,INSERT,UPDATE ON %I.guest_buyers TO %I', s, s || '_writer');
      EXECUTE format('GRANT SELECT,INSERT,UPDATE ON %I.guest_mails TO %I', s, s || '_writer');
    END IF;
  END LOOP;
END $$;
COMMIT;
