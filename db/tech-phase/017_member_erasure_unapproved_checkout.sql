-- Account deletion with an unapproved PayPal checkout (production, Dec 6: HQ test member 03).
-- FILE ONLY: applying this to any real database is a production change that needs the owner's approval.
-- Apply to tech_phase_billing_live with the existing migration role after 013_member_erasure_protected.sql (the member-erasure-apply
-- job runs 009 → 013 → 017). Idempotent (CREATE OR REPLACE).
--
-- Change against 013: erase_member first closes a PayPal checkout the member opened but never approved: state approval_pending,
-- a PayPal subscription id, created more than 72 hours ago, no payment, no webhook event and no review hold. Before this,
-- such a row made erase_member refuse with 'open-contract' for ever (PayPal's Cancel endpoint does not take APPROVAL_PENDING).
-- The same rule and window as services/tech-phase-billing/stale-checkout.mjs (APPROVAL_WINDOW_MS, 72 hours, shared with the live
-- recovery job's abandonment threshold ABANDON_AFTER_MS; a test keeps them equal).
-- Everything else (protected accounts, never-attached checkouts removed, open contracts block, payment evidence kept) is unchanged.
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
  -- 017: a PayPal checkout opened but never approved (services/tech-phase-billing/stale-checkout.mjs unapprovedCheckout): PayPal
  -- created the subscription, nothing was paid, no webhook event or review hold, and the 72-hour approval window has passed.
  -- PayPal cannot cancel an APPROVAL_PENDING subscription, and the self-service deletion check has just confirmed it at PayPal.
  -- It is closed ('expired', marker unapproved-checkout-closed), never deleted: it is pseudonymised with the rest below.
  UPDATE tech_phase_billing_live.subscriptions s SET state = 'expired', updated_at = now()
   WHERE s.user_id = p_user_id AND s.state = 'approval_pending' AND s.paypal_id IS NOT NULL
     AND s.created_at < now() - interval '72 hours'
     AND NOT EXISTS (SELECT 1 FROM tech_phase_billing_live.payments p WHERE p.subscription_id = s.id)
     AND NOT EXISTS (SELECT 1 FROM tech_phase_billing_live.events e WHERE e.subscription_id = s.id)
     AND NOT EXISTS (SELECT 1 FROM tech_phase_billing_live.review_holds h WHERE h.subscription_id = s.id);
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
END $$;
COMMIT;
