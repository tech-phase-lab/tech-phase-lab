-- Self-service account deletion (owner request, Nov 30): refinements to resolute.erase_member (026).
-- FILE ONLY: applying this to any real database is a production change that needs the owner's approval.
-- Apply to the resolute database with the migration owner, right after 026_member_erasure.sql (and after 027/028),
-- in the same session. Idempotent (CREATE OR REPLACE / GRANT). Numbered 033 because 032 is taken by an open
-- card-payments branch; a later replacement of erase_member must keep everything below.
--
-- Changes against 026:
--   * The HQ audit account (HQ_AUDIT_ACCOUNT_ID, lib/membership/entitlements.ts) is refused like the two owner accounts.
--   * An abandoned checkout no longer blocks erasure forever: only an order that can still be captured blocks
--     ('capturing', or 'creating'/'created' before its expires_at; the capture path refuses an expired order).
--     Expired, never-paid orders are kept and detached like any other order (no money moved; no personal data in them).
--   * A renewal charge still in flight (charging / pending / uncertain) blocks erasure ('open-renewal') until it settles,
--     even when the plan itself was stopped.
--   * The member's daily plans (027) and evening check-ins (028) are deleted directly, not only through the plan trigger,
--     so they go even when no saved plan exists any more.
BEGIN;
DO $$ BEGIN
  IF current_database() <> 'resolute' THEN RAISE EXCEPTION 'Dedicated resolute database required'; END IF;
  IF to_regclass('resolute.member_erasures') IS NULL THEN RAISE EXCEPTION 'Apply 026_member_erasure.sql first'; END IF;
END $$;

CREATE OR REPLACE FUNCTION resolute.erase_member(p_user_id text) RETURNS text
LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog AS $$
DECLARE
  v_pseudonym text;
  v_last timestamptz;
  v_revision bigint;
  v_schema text;
  v_count bigint;
  v_paid boolean := false;
BEGIN
  IF p_user_id IS NULL OR p_user_id !~ '^user_[A-Za-z0-9]{1,128}$' OR p_user_id ~ '^user_erased' THEN
    RAISE EXCEPTION 'invalid-member';
  END IF;
  -- OWNER_ACCOUNT_ID / PRODUCTION_OWNER_ACCOUNT_ID / HQ_AUDIT_ACCOUNT_ID (lib/membership/entitlements.ts): never erased.
  IF p_user_id IN ('user_3JulL4D07KtVl5Eg2zdY1iczKbC', 'user_3LHR1K8f8zwyDcVzMg7ud6KB9Wb', 'user_3Ml5gAiMzyr1GsYSq7BMzSqErb3') THEN
    RAISE EXCEPTION 'owner-account';
  END IF;
  -- The same subject lock the plan, entitlement and notification writers take.
  PERFORM pg_advisory_xact_lock(hashtextextended(p_user_id, 0));

  -- Anything that can still charge must be stopped first (and its vault token removed at PayPal by a person).
  FOREACH v_schema IN ARRAY ARRAY['resolute_payments_live', 'resolute_payments_sandbox'] LOOP
    IF to_regclass(v_schema || '.renewal_plans') IS NOT NULL THEN
      EXECUTE format('SELECT count(*) FROM %I.renewal_plans WHERE user_id = $1 AND state IN (''active'', ''review'')', v_schema)
        INTO v_count USING p_user_id;
      IF v_count > 0 THEN RAISE EXCEPTION 'open-renewal'; END IF;
    END IF;
    IF to_regclass(v_schema || '.renewal_charges') IS NOT NULL THEN
      EXECUTE format('SELECT count(*) FROM %I.renewal_charges WHERE user_id = $1 AND state IN (''charging'', ''pending'', ''uncertain'')', v_schema)
        INTO v_count USING p_user_id;
      IF v_count > 0 THEN RAISE EXCEPTION 'open-renewal'; END IF;
    END IF;
    IF to_regclass(v_schema || '.orders') IS NOT NULL THEN
      EXECUTE format('SELECT count(*) FROM %I.orders WHERE user_id = $1 AND (state = ''capturing''
          OR (state IN (''creating'', ''created'') AND expires_at > statement_timestamp()))', v_schema)
        INTO v_count USING p_user_id;
      IF v_count > 0 THEN RAISE EXCEPTION 'open-order'; END IF;
    END IF;
  END LOOP;

  -- Diagnosis plan: same convention as the plan API's DELETE (tombstone row, plan_deletions -> protection_outbox).
  IF to_regclass('resolute.plans') IS NOT NULL THEN
    SELECT revision INTO v_revision FROM resolute.plans WHERE clerk_user_id = p_user_id FOR UPDATE;
    IF FOUND AND EXISTS (SELECT 1 FROM resolute.plans WHERE clerk_user_id = p_user_id AND plan IS NOT NULL) THEN
      UPDATE resolute.plans SET revision = v_revision + 1, plan = NULL, created_at = NULL, updated_at = NULL,
        deleted_at = statement_timestamp() WHERE clerk_user_id = p_user_id;
      INSERT INTO resolute.plan_deletions(clerk_user_id, revision, deleted_at)
        VALUES (p_user_id, v_revision + 1, statement_timestamp());
    END IF;
  END IF;
  IF to_regclass('resolute.today_plans') IS NOT NULL THEN
    DELETE FROM resolute.today_plans WHERE clerk_user_id = p_user_id;
  END IF;
  IF to_regclass('resolute.tonight_nights') IS NOT NULL THEN
    DELETE FROM resolute.tonight_nights WHERE clerk_user_id = p_user_id;
  END IF;
  IF to_regclass('resolute.tonight_questions') IS NOT NULL THEN
    DELETE FROM resolute.tonight_questions WHERE clerk_user_id = p_user_id;
  END IF;

  -- Notifications: record the stop (suppression trigger -> protection_outbox), then remove the settings.
  IF to_regclass('resolute.notification_settings') IS NOT NULL THEN
    UPDATE resolute.notification_settings
       SET settings = settings || '{"alertsEnabled": false, "morningEnabled": false}'::jsonb,
           revision = revision + 1, updated_at = statement_timestamp()
     WHERE clerk_user_id = p_user_id
       AND (settings->>'alertsEnabled' = 'true' OR settings->>'morningEnabled' = 'true');
    DELETE FROM resolute.notification_settings WHERE clerk_user_id = p_user_id;
  END IF;
  IF to_regclass('resolute.notification_state') IS NOT NULL THEN
    DELETE FROM resolute.notification_state WHERE clerk_user_id = p_user_id;
  END IF;
  IF to_regclass('resolute.notification_outbox') IS NOT NULL THEN
    DELETE FROM resolute.notification_outbox WHERE clerk_user_id = p_user_id;
  END IF;
  IF to_regclass('resolute.entitlements') IS NOT NULL THEN
    DELETE FROM resolute.entitlements WHERE clerk_user_id = p_user_id;
  END IF;

  -- Payment evidence: keep, detached from the identity.
  v_pseudonym := 'user_erased' || replace(gen_random_uuid()::text, '-', '');
  FOREACH v_schema IN ARRAY ARRAY['resolute_payments_live', 'resolute_payments_sandbox'] LOOP
    IF to_regclass(v_schema || '.orders') IS NULL THEN CONTINUE; END IF;
    IF to_regclass(v_schema || '.renewal_notices') IS NOT NULL THEN
      EXECUTE format('DELETE FROM %I.renewal_notices WHERE user_id = $1', v_schema) USING p_user_id;
    END IF;
    IF to_regclass(v_schema || '.renewal_plans') IS NOT NULL THEN
      -- Stopped/ended/failed plans only (checked above). The vault reference is not a payment record.
      EXECUTE format('DELETE FROM %I.renewal_plans WHERE user_id = $1', v_schema) USING p_user_id;
    END IF;
    EXECUTE format('SELECT max(greatest(created_at, paid_at)) FROM %I.orders WHERE user_id = $1', v_schema)
      INTO v_last USING p_user_id;
    IF v_last IS NOT NULL THEN
      v_paid := true;
      IF NOT EXISTS (SELECT 1 FROM resolute.member_erasures WHERE pseudonym = v_pseudonym) THEN
        INSERT INTO resolute.member_erasures(pseudonym, retain_until)
          VALUES (v_pseudonym, date_trunc('year', v_last AT TIME ZONE 'Asia/Tokyo') AT TIME ZONE 'Asia/Tokyo' + interval '8 years 6 months');
      ELSE
        UPDATE resolute.member_erasures SET retain_until = greatest(retain_until,
          date_trunc('year', v_last AT TIME ZONE 'Asia/Tokyo') AT TIME ZONE 'Asia/Tokyo' + interval '8 years 6 months')
         WHERE pseudonym = v_pseudonym;
      END IF;
    END IF;
    IF to_regclass(v_schema || '.renewal_charges') IS NOT NULL THEN
      EXECUTE format('UPDATE %I.renewal_charges SET user_id = $2 WHERE user_id = $1', v_schema) USING p_user_id, v_pseudonym;
    END IF;
    EXECUTE format('UPDATE %I.grants SET user_id = $2 WHERE user_id = $1', v_schema) USING p_user_id, v_pseudonym;
    EXECUTE format('UPDATE %I.orders SET user_id = $2 WHERE user_id = $1', v_schema) USING p_user_id, v_pseudonym;
  END LOOP;
  RETURN CASE WHEN v_paid THEN 'erased' ELSE 'erased-no-payments' END;
END $$;
REVOKE ALL ON FUNCTION resolute.erase_member(text) FROM PUBLIC;

DO $$ BEGIN
  IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'resolute_member_erasure') THEN
    GRANT EXECUTE ON FUNCTION resolute.erase_member(text) TO resolute_member_erasure;
  END IF;
END $$;
COMMIT;
