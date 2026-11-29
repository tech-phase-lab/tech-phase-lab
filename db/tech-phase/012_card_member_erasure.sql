-- Member erasure and retention purge, extended to card contracts (db/tech-phase/011_card_billing.sql).
-- FILE ONLY: applying this to any real database is a production change that needs the owner's approval.
-- Apply after 009_member_erasure.sql and 011_card_billing.sql (live schema). Idempotent: it replaces the two functions
-- of 009 with the same signatures, results and privileges, and adds only the card rules below.
--
-- erase_member, in addition to 009:
--   * an unpaid card checkout (state 'creating', no order that is capturing/pending/uncertain/paid/review) is closed
--     ('expired'), like an abandoned PayPal checkout, so it does not block the erasure;
--   * a card contract whose saved card has not yet been deleted at PayPal blocks it ('open-contract'; the erasure job
--     retries later, after the member's cancel or the renewal job has deleted the token);
--   * the card display details and network reference are cleared (brand, last 4, expiry, customer id, network
--     reference). Amounts, dates and capture ids stay with the payment evidence until retain_until, as in 009.
-- purge_expired, in addition to 009: card_notices, card_orders and card_contracts of purged members go first.
BEGIN;
CREATE OR REPLACE FUNCTION tech_phase_billing_live.erase_member(p_user_id text) RETURNS text
LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog AS $$
DECLARE
  v_pseudonym text;
  v_last timestamptz;
BEGIN
  IF p_user_id IS NULL OR p_user_id !~ '^user_[A-Za-z0-9]{1,128}$' OR p_user_id ~ '^user_erased' THEN
    RAISE EXCEPTION 'invalid-member';
  END IF;
  -- OWNER_ACCOUNT_ID / PRODUCTION_OWNER_ACCOUNT_ID (lib/membership/entitlements.ts): never erased automatically.
  IF p_user_id IN ('user_3JulL4D07KtVl5Eg2zdY1iczKbC', 'user_3LHR1K8f8zwyDcVzMg7ud6KB9Wb') THEN
    RAISE EXCEPTION 'owner-account';
  END IF;
  PERFORM pg_advisory_xact_lock(hashtextextended('tech-phase-member-erasure:' || p_user_id, 0));
  -- Card checkouts that never moved money are closed, not deleted (their orders may exist at PayPal, unapproved).
  UPDATE tech_phase_billing_live.card_orders o SET state = 'abandoned', failure = 'MEMBER_ERASED', updated_at = now()
    FROM tech_phase_billing_live.subscriptions s
   WHERE o.subscription_id = s.id AND s.user_id = p_user_id AND s.kind = 'card' AND s.state = 'creating'
     AND o.state IN ('creating', 'created')
     AND NOT EXISTS (SELECT 1 FROM tech_phase_billing_live.card_orders m WHERE m.subscription_id = s.id
                     AND m.state IN ('capturing', 'pending', 'uncertain', 'paid', 'review'));
  UPDATE tech_phase_billing_live.subscriptions s SET state = 'expired', updated_at = now()
   WHERE s.user_id = p_user_id AND s.kind = 'card' AND s.state = 'creating'
     AND NOT EXISTS (SELECT 1 FROM tech_phase_billing_live.card_orders m WHERE m.subscription_id = s.id
                     AND m.state IN ('capturing', 'pending', 'uncertain', 'paid', 'review'));
  -- Abandoned PayPal checkouts that never reached the provider and hold no evidence are simply removed (as in 009).
  DELETE FROM tech_phase_billing_live.subscriptions s
   WHERE s.user_id = p_user_id AND s.state = 'creating' AND s.paypal_id IS NULL AND s.kind <> 'card'
     AND NOT EXISTS (SELECT 1 FROM tech_phase_billing_live.payments p WHERE p.subscription_id = s.id)
     AND NOT EXISTS (SELECT 1 FROM tech_phase_billing_live.events e WHERE e.subscription_id = s.id)
     AND NOT EXISTS (SELECT 1 FROM tech_phase_billing_live.review_holds h WHERE h.subscription_id = s.id)
     AND NOT EXISTS (SELECT 1 FROM tech_phase_billing_live.recovery_queue q WHERE q.subscription_id = s.id);
  -- A contract that can still charge must be cancelled first; the job retries later.
  IF EXISTS (SELECT 1 FROM tech_phase_billing_live.subscriptions
             WHERE user_id = p_user_id AND state NOT IN ('cancelled', 'expired')) THEN
    RAISE EXCEPTION 'open-contract';
  END IF;
  -- A saved card that PayPal still holds must be deleted there first (DELETE /v3/vault/payment-tokens/{id}).
  IF EXISTS (SELECT 1 FROM tech_phase_billing_live.card_contracts c JOIN tech_phase_billing_live.subscriptions s ON s.id = c.subscription_id
             WHERE s.user_id = p_user_id AND c.vault_id IS NOT NULL) THEN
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
  -- Kept until 1 July of the 8th year after the last record: the tax year, its filing deadline and 7 years.
  INSERT INTO tech_phase_billing_live.member_erasures(pseudonym, retain_until)
    VALUES (v_pseudonym, date_trunc('year', v_last AT TIME ZONE 'Asia/Tokyo') AT TIME ZONE 'Asia/Tokyo' + interval '8 years 6 months');
  DELETE FROM tech_phase_billing_live.recovery_queue q
   USING tech_phase_billing_live.subscriptions s WHERE q.subscription_id = s.id AND s.user_id = p_user_id;
  UPDATE tech_phase_billing_live.card_contracts c SET customer_id = NULL, brand = NULL, last4 = NULL, expiry = NULL,
         network_reference_id = NULL, network_reference_date = NULL, network = NULL, updated_at = now()
    FROM tech_phase_billing_live.subscriptions s WHERE c.subscription_id = s.id AND s.user_id = p_user_id;
  UPDATE tech_phase_billing_live.subscriptions SET user_id = v_pseudonym, updated_at = now() WHERE user_id = p_user_id;
  RETURN 'erased';
END $$;
REVOKE ALL ON FUNCTION tech_phase_billing_live.erase_member(text) FROM PUBLIC;

CREATE OR REPLACE FUNCTION tech_phase_billing_live.purge_expired(p_now timestamptz DEFAULT now()) RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog AS $$
DECLARE
  v_windows bigint; v_alerts bigint; v_members bigint; v_ids uuid[];
BEGIN
  DELETE FROM tech_phase_billing_live.security_windows WHERE window_start < p_now - interval '2 days';
  GET DIAGNOSTICS v_windows = ROW_COUNT;
  DELETE FROM tech_phase_billing_live.security_alerts
   WHERE delivered_at IS NOT NULL AND created_at < p_now - interval '400 days';
  GET DIAGNOSTICS v_alerts = ROW_COUNT;
  v_ids := ARRAY(SELECT s.id FROM tech_phase_billing_live.subscriptions s
    JOIN tech_phase_billing_live.member_erasures m ON m.pseudonym = s.user_id
   WHERE m.retain_until < p_now);
  DELETE FROM tech_phase_billing_live.card_notices WHERE subscription_id = ANY(v_ids);
  DELETE FROM tech_phase_billing_live.card_orders WHERE subscription_id = ANY(v_ids);
  DELETE FROM tech_phase_billing_live.card_contracts WHERE subscription_id = ANY(v_ids);
  DELETE FROM tech_phase_billing_live.adverse_transactions a USING tech_phase_billing_live.payments p
   WHERE a.transaction_id = p.transaction_id AND p.subscription_id = ANY(v_ids);
  DELETE FROM tech_phase_billing_live.periods g USING tech_phase_billing_live.payments p
   WHERE g.transaction_id = p.transaction_id AND p.subscription_id = ANY(v_ids);
  DELETE FROM tech_phase_billing_live.events WHERE subscription_id = ANY(v_ids);
  DELETE FROM tech_phase_billing_live.payments WHERE subscription_id = ANY(v_ids);
  DELETE FROM tech_phase_billing_live.review_holds WHERE subscription_id = ANY(v_ids);
  DELETE FROM tech_phase_billing_live.recovery_queue WHERE subscription_id = ANY(v_ids);
  DELETE FROM tech_phase_billing_live.subscriptions WHERE id = ANY(v_ids);
  DELETE FROM tech_phase_billing_live.member_erasures m WHERE m.retain_until < p_now
    AND NOT EXISTS (SELECT 1 FROM tech_phase_billing_live.subscriptions s WHERE s.user_id = m.pseudonym);
  GET DIAGNOSTICS v_members = ROW_COUNT;
  RETURN jsonb_build_object('securityWindows', v_windows, 'securityAlerts', v_alerts, 'erasedMembersPurged', v_members);
END $$;
REVOKE ALL ON FUNCTION tech_phase_billing_live.purge_expired(timestamptz) FROM PUBLIC;

DO $$ BEGIN
  IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'tech_phase_member_erasure') THEN
    GRANT USAGE ON SCHEMA tech_phase_billing_live TO tech_phase_member_erasure;
    GRANT EXECUTE ON FUNCTION tech_phase_billing_live.erase_member(text) TO tech_phase_member_erasure;
    GRANT EXECUTE ON FUNCTION tech_phase_billing_live.purge_expired(timestamptz) TO tech_phase_member_erasure;
  END IF;
END $$;
COMMIT;
