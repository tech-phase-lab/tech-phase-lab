-- Self-service account deletion (owner request, Nov 30): protected accounts and the backup reader.
-- FILE ONLY: applying this to any real database is a production change that needs the owner's approval.
-- Apply to tech_phase_billing_live with the existing migration role, right after 009_member_erasure.sql, in the same
-- session. Idempotent (CREATE OR REPLACE / GRANT). Numbered 013 because 011 and 012 are taken by the open card-billing
-- branch; if that branch's 012_card_member_erasure.sql replaces erase_member later, it must keep the three refusals below.
--
-- Changes against 009:
--   * erase_member also refuses the HQ audit account (HQ_AUDIT_ACCOUNT_ID, lib/membership/entitlements.ts), like the
--     two owner accounts. Reason code stays 'owner-account' in every layer.
--   * The SELECT-only backup login can read member_erasures (services/tech-phase-live-backup), so pg_dump keeps working.
-- Everything else (payment evidence kept under a random pseudonym until retain_until; open contracts block) is unchanged.
BEGIN;
DO $$ BEGIN
  IF to_regclass('tech_phase_billing_live.member_erasures') IS NULL THEN
    RAISE EXCEPTION 'Apply 009_member_erasure.sql first';
  END IF;
END $$;

CREATE OR REPLACE FUNCTION tech_phase_billing_live.erase_member(p_user_id text) RETURNS text
LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog AS $$
DECLARE
  v_pseudonym text;
  v_last timestamptz;
BEGIN
  IF p_user_id IS NULL OR p_user_id !~ '^user_[A-Za-z0-9]{1,128}$' OR p_user_id ~ '^user_erased' THEN
    RAISE EXCEPTION 'invalid-member';
  END IF;
  -- OWNER_ACCOUNT_ID / PRODUCTION_OWNER_ACCOUNT_ID / HQ_AUDIT_ACCOUNT_ID (lib/membership/entitlements.ts): never erased.
  IF p_user_id IN ('user_3JulL4D07KtVl5Eg2zdY1iczKbC', 'user_3LHR1K8f8zwyDcVzMg7ud6KB9Wb', 'user_3Ml5gAiMzyr1GsYSq7BMzSqErb3') THEN
    RAISE EXCEPTION 'owner-account';
  END IF;
  PERFORM pg_advisory_xact_lock(hashtextextended('tech-phase-member-erasure:' || p_user_id, 0));
  -- Abandoned checkouts that never reached the provider and hold no evidence are simply removed.
  DELETE FROM tech_phase_billing_live.subscriptions s
   WHERE s.user_id = p_user_id AND s.state = 'creating' AND s.paypal_id IS NULL
     AND NOT EXISTS (SELECT 1 FROM tech_phase_billing_live.payments p WHERE p.subscription_id = s.id)
     AND NOT EXISTS (SELECT 1 FROM tech_phase_billing_live.events e WHERE e.subscription_id = s.id)
     AND NOT EXISTS (SELECT 1 FROM tech_phase_billing_live.review_holds h WHERE h.subscription_id = s.id)
     AND NOT EXISTS (SELECT 1 FROM tech_phase_billing_live.recovery_queue q WHERE q.subscription_id = s.id);
  -- A contract that can still charge must be cancelled at PayPal first; the job retries later.
  IF EXISTS (SELECT 1 FROM tech_phase_billing_live.subscriptions
             WHERE user_id = p_user_id AND state NOT IN ('cancelled', 'expired')) THEN
    RAISE EXCEPTION 'open-contract';
  END IF;
  IF NOT EXISTS (SELECT 1 FROM tech_phase_billing_live.subscriptions WHERE user_id = p_user_id) THEN
    RETURN 'nothing-to-erase';
  END IF;
  SELECT greatest(max(s.updated_at), max(p.paid_at)) INTO v_last
    FROM tech_phase_billing_live.subscriptions s
    LEFT JOIN tech_phase_billing_live.payments p ON p.subscription_id = s.id
   WHERE s.user_id = p_user_id;
  v_pseudonym := 'user_erased' || replace(gen_random_uuid()::text, '-', '');
  INSERT INTO tech_phase_billing_live.member_erasures(pseudonym, retain_until)
    VALUES (v_pseudonym, date_trunc('year', v_last AT TIME ZONE 'Asia/Tokyo') AT TIME ZONE 'Asia/Tokyo' + interval '8 years 6 months');
  DELETE FROM tech_phase_billing_live.recovery_queue q
   USING tech_phase_billing_live.subscriptions s WHERE q.subscription_id = s.id AND s.user_id = p_user_id;
  UPDATE tech_phase_billing_live.subscriptions SET user_id = v_pseudonym, updated_at = now() WHERE user_id = p_user_id;
  RETURN 'erased';
END $$;
REVOKE ALL ON FUNCTION tech_phase_billing_live.erase_member(text) FROM PUBLIC;

DO $$ BEGIN
  IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'tech_phase_member_erasure') THEN
    GRANT EXECUTE ON FUNCTION tech_phase_billing_live.erase_member(text) TO tech_phase_member_erasure;
  END IF;
  -- The live backup (services/tech-phase-live-backup) dumps the whole schema with a SELECT-only login.
  IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'tech_phase_billing_live_backup') THEN
    GRANT SELECT ON tech_phase_billing_live.member_erasures TO tech_phase_billing_live_backup;
  END IF;
END $$;
COMMIT;
