-- Tech Phase PRO card payments (PayPal Expanded Checkout card fields), next to the existing PayPal Subscriptions.
-- FILE ONLY: applying this to the live database is a production change that needs the owner's approval.
-- Apply after 001-004 (sandbox) / 005-008 and 010 (live). Idempotent; safe to run twice.
--
-- Why a separate card path: PayPal Subscriptions v1 accepts card-fields cards only for US/AU merchants and without
-- 3-D Secure, and Japan requires 3-D Secure. So a card contract is charged with Orders v2:
--   first period  - the member is present, 3-D Secure (SCA_ALWAYS), the card is saved in the PayPal vault (ON_SUCCESS)
--                   as a customer-initiated FIRST recurring transaction;
--   later periods - merchant-initiated SUBSEQUENT recurring charges on the saved card (vault id), scheduled by us.
--
-- Nothing changes for buyers when this is applied: the existing ledger keeps working as before (every existing row
-- becomes kind 'paypal_subscription'), and no card order is created or charged until TECH_PHASE_CARD_BILLING_ENABLED
-- (sales) and TECH_PHASE_CARD_RENEWALS_ENABLED (scheduler) are set to "true" with the owner's approval.
--
-- Card payments use the same ledger as Subscriptions: payments (transaction_id = PayPal capture id), events, periods,
-- review_holds and adverse_transactions, so the entitlement view, refund/dispute holds, payment history, backups and
-- member erasure keep one source of truth. The new tables hold only the schedule and the saved-card reference:
--   card_contracts - one per card subscription row: saved-card reference (vault id), brand/last 4/expiry for display,
--                    the network reference of the first charge, the period anchor and the renewal schedule.
--   card_orders    - one row per PayPal order (first period or a renewal attempt). The partial unique index allows
--                    at most one live (capturing/pending/uncertain/paid/review) order per contract period.
--   card_notices   - receipts and notices: a hash key, kind and delivery state only; no address or text.
-- No card number, CVV or full card data is ever stored: PayPal holds the card.
BEGIN;
DO $migration$
DECLARE s text;
BEGIN
  FOREACH s IN ARRAY ARRAY['tech_phase_billing_sandbox','tech_phase_billing_live'] LOOP
    IF to_regclass(s || '.subscriptions') IS NULL THEN CONTINUE; END IF;
    EXECUTE format($q$ALTER TABLE %I.subscriptions ADD COLUMN IF NOT EXISTS kind text NOT NULL DEFAULT 'paypal_subscription'$q$, s);
    EXECUTE format('ALTER TABLE %I.subscriptions DROP CONSTRAINT IF EXISTS subscriptions_kind_check', s);
    -- A card contract never carries a Subscriptions id, so the Subscriptions recovery queue never picks it up.
    EXECUTE format($q$ALTER TABLE %I.subscriptions ADD CONSTRAINT subscriptions_kind_check
      CHECK (kind IN ('paypal_subscription','card') AND (kind <> 'card' OR paypal_id IS NULL))$q$, s);

    EXECUTE format($q$CREATE TABLE IF NOT EXISTS %I.card_contracts (
      subscription_id uuid PRIMARY KEY REFERENCES %I.subscriptions(id),
      state text NOT NULL DEFAULT 'pending' CHECK (state IN ('pending','active','past_due','stopped','ended','review')),
      vault_id text UNIQUE CHECK (vault_id ~ '^[A-Za-z0-9_-]{1,64}$'),
      customer_id text CHECK (customer_id ~ '^[A-Za-z0-9_-]{1,64}$'),
      brand text CHECK (brand ~ '^[A-Z][A-Z_]{1,24}$'),
      last4 text CHECK (last4 ~ '^[0-9]{4}$'),
      expiry text CHECK (expiry ~ '^[0-9]{4}-(0[1-9]|1[0-2])$'),
      network_reference_id text CHECK (network_reference_id ~ '^[A-Za-z0-9_.:-]{1,64}$'),
      network_reference_date text CHECK (network_reference_date ~ '^[0-9]{4}$'),
      network text CHECK (network ~ '^[A-Z][A-Z_]{1,24}$'),
      anchor_at timestamptz,
      periods_paid integer NOT NULL DEFAULT 0 CHECK (periods_paid BETWEEN 0 AND 1200),
      current_period_end timestamptz,
      failures integer NOT NULL DEFAULT 0 CHECK (failures BETWEEN 0 AND 3),
      next_attempt_at timestamptz,
      token_delete_pending boolean NOT NULL DEFAULT false,
      token_deleted_at timestamptz,
      stopped_at timestamptz,
      end_reason text CHECK (end_reason ~ '^[A-Z][A-Z_]{1,40}$'),
      consent_at timestamptz NOT NULL,
      consent_version text NOT NULL CHECK (length(consent_version) BETWEEN 1 AND 64),
      created_at timestamptz NOT NULL DEFAULT now(),
      updated_at timestamptz NOT NULL DEFAULT now(),
      CHECK (periods_paid = 0 OR (anchor_at IS NOT NULL AND current_period_end IS NOT NULL)),
      CHECK (state NOT IN ('active','past_due','stopped') OR periods_paid >= 1)
    )$q$, s, s);

    EXECUTE format($q$CREATE TABLE IF NOT EXISTS %I.card_orders (
      id uuid PRIMARY KEY,
      subscription_id uuid NOT NULL REFERENCES %I.subscriptions(id),
      purpose text NOT NULL CHECK (purpose IN ('first','renewal')),
      period_index integer NOT NULL CHECK (period_index BETWEEN 0 AND 1200),
      attempt integer NOT NULL CHECK (attempt BETWEEN 1 AND 1000),
      currency text NOT NULL CHECK (currency IN ('JPY','USD')),
      minor integer NOT NULL CHECK (minor > 0),
      paypal_order_id text UNIQUE CHECK (paypal_order_id ~ '^[A-Z0-9]{8,32}$'),
      capture_id text UNIQUE CHECK (capture_id ~ '^[A-Za-z0-9-]{3,50}$'),
      capture_key uuid NOT NULL UNIQUE,
      state text NOT NULL DEFAULT 'creating'
        CHECK (state IN ('creating','created','capturing','pending','uncertain','paid','declined','review','abandoned')),
      failure text CHECK (failure ~ '^[A-Z][A-Z_]{1,40}$'),
      created_at timestamptz NOT NULL DEFAULT now(),
      updated_at timestamptz NOT NULL DEFAULT now(),
      CHECK ((purpose = 'first') = (period_index = 0)),
      CHECK (state <> 'paid' OR capture_id IS NOT NULL)
    )$q$, s, s);
    -- At most one charge that can still move (or has moved) money per contract period. An order in 'review' is outside
    -- the index on purpose: a second capture that PayPal completed anyway must still be recorded (and refunded by the
    -- operator); the contract itself goes to 'review', which stops every further charge.
    EXECUTE format($q$CREATE UNIQUE INDEX IF NOT EXISTS card_charge_once ON %I.card_orders(subscription_id, period_index)
      WHERE state IN ('capturing','pending','uncertain','paid')$q$, s);
    EXECUTE format($q$CREATE INDEX IF NOT EXISTS card_orders_open ON %I.card_orders(created_at)
      WHERE state IN ('capturing','pending','uncertain')$q$, s);
    EXECUTE format($q$CREATE INDEX IF NOT EXISTS card_contracts_due ON %I.card_contracts(current_period_end)
      WHERE state IN ('active','past_due')$q$, s);

    EXECUTE format($q$CREATE TABLE IF NOT EXISTS %I.card_notices (
      notice_key text PRIMARY KEY CHECK (notice_key ~ '^[a-f0-9]{32}$'),
      subscription_id uuid NOT NULL REFERENCES %I.subscriptions(id),
      order_id uuid REFERENCES %I.card_orders(id),
      kind text NOT NULL CHECK (kind IN ('receipt','upcoming','failed','card_expired','not_saved')),
      period_end timestamptz,
      state text NOT NULL CHECK (state IN ('claimed','mail','failed','skipped')),
      attempts integer NOT NULL DEFAULT 1 CHECK (attempts BETWEEN 0 AND 10),
      created_at timestamptz NOT NULL DEFAULT now(),
      updated_at timestamptz NOT NULL DEFAULT now(),
      CHECK ((kind = 'receipt') = (order_id IS NOT NULL))
    )$q$, s, s, s);

    EXECUTE format('REVOKE ALL ON %I.card_contracts, %I.card_orders, %I.card_notices FROM PUBLIC', s, s, s);
    IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = s || '_writer') THEN
      EXECUTE format('GRANT SELECT,INSERT,UPDATE ON %I.card_contracts, %I.card_orders, %I.card_notices TO %I', s, s, s, s || '_writer');
    END IF;
    IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = s || '_backup') THEN
      EXECUTE format('GRANT SELECT ON %I.card_contracts, %I.card_orders, %I.card_notices TO %I', s, s, s, s || '_backup');
    END IF;
  END LOOP;
END $migration$;
COMMIT;
