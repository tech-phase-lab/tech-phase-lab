-- Restored from the previous local audit after workspace maintenance.
-- Dedicated Sandbox DB only. Inspection, not migration or PayPal verification.
BEGIN TRANSACTION ISOLATION LEVEL REPEATABLE READ READ ONLY;
SET LOCAL statement_timeout = '5s';
SET LOCAL lock_timeout = '1s';
SELECT current_database() = 'tech_phase_billing_sandbox' AS expected_database,
       current_setting('transaction_read_only') AS read_only;
SELECT 'multiple_open_contracts' AS check_name, count(*) AS violations
FROM (SELECT user_id FROM tech_phase_billing_sandbox.subscriptions
      WHERE state NOT IN ('cancelled','expired') GROUP BY user_id HAVING count(*) > 1) duplicates
UNION ALL
SELECT 'payment_price_mismatch', count(*) FROM tech_phase_billing_sandbox.payments p
JOIN tech_phase_billing_sandbox.subscriptions s ON s.id=p.subscription_id
WHERE p.currency<>s.currency OR p.minor<>s.minor
UNION ALL
SELECT 'payment_outside_granted_period', count(*) FROM tech_phase_billing_sandbox.periods g
JOIN tech_phase_billing_sandbox.payments p USING(transaction_id)
WHERE p.paid_at<g.period_start OR p.paid_at>=g.period_end
UNION ALL
SELECT 'entitlement_member_mismatch', count(*) FROM tech_phase_billing_sandbox.entitlement_periods e
JOIN tech_phase_billing_sandbox.payments p USING(transaction_id)
JOIN tech_phase_billing_sandbox.subscriptions s ON s.id=p.subscription_id WHERE e.user_id<>s.user_id
UNION ALL
SELECT 'held_contract_grants_access', count(*) FROM tech_phase_billing_sandbox.entitlement_periods e
JOIN tech_phase_billing_sandbox.payments p USING(transaction_id)
WHERE EXISTS (SELECT 1 FROM tech_phase_billing_sandbox.review_holds h WHERE h.subscription_id=p.subscription_id)
OR EXISTS (SELECT 1 FROM tech_phase_billing_sandbox.adverse_transactions a
           JOIN tech_phase_billing_sandbox.payments affected USING(transaction_id)
           WHERE affected.subscription_id=p.subscription_id);
-- Missing periods may be pending or held. Never grant access from this count.
SELECT count(*) AS payments_without_verified_period FROM tech_phase_billing_sandbox.payments p
LEFT JOIN tech_phase_billing_sandbox.periods g USING(transaction_id) WHERE g.transaction_id IS NULL;
-- Card contracts (db/tech-phase/011_card_billing.sql). Before 011 is applied these lines fail with "relation does not
-- exist"; the checks above have already printed. Every count must be 0 except the last two, which list work in flight.
SELECT 'card_paid_order_without_own_payment' AS check_name, count(*) AS violations
FROM tech_phase_billing_sandbox.card_orders o LEFT JOIN tech_phase_billing_sandbox.payments p ON p.transaction_id=o.capture_id
WHERE o.state='paid' AND (p.transaction_id IS NULL OR p.subscription_id<>o.subscription_id OR p.currency<>o.currency OR p.minor<>o.minor)
UNION ALL
SELECT 'card_two_paid_orders_same_period', count(*) FROM (SELECT subscription_id,period_index FROM tech_phase_billing_sandbox.card_orders
  WHERE state='paid' GROUP BY 1,2 HAVING count(*)>1) twice
UNION ALL
SELECT 'card_periods_paid_mismatch', count(*) FROM tech_phase_billing_sandbox.card_contracts c
WHERE c.periods_paid <> (SELECT count(*) FROM tech_phase_billing_sandbox.card_orders o WHERE o.subscription_id=c.subscription_id AND o.state='paid')
UNION ALL
SELECT 'card_contract_end_not_latest_period', count(*) FROM tech_phase_billing_sandbox.card_contracts c
WHERE c.periods_paid > 0 AND c.current_period_end IS DISTINCT FROM (SELECT max(g.period_end) FROM tech_phase_billing_sandbox.card_orders o
  JOIN tech_phase_billing_sandbox.periods g ON g.transaction_id=o.capture_id WHERE o.subscription_id=c.subscription_id AND o.state='paid')
UNION ALL
SELECT 'card_row_with_subscriptions_id', count(*) FROM tech_phase_billing_sandbox.subscriptions WHERE kind='card' AND paypal_id IS NOT NULL
UNION ALL
SELECT 'card_renewing_while_held', count(*) FROM tech_phase_billing_sandbox.card_contracts c
WHERE c.state IN ('active','past_due') AND (EXISTS (SELECT 1 FROM tech_phase_billing_sandbox.review_holds h WHERE h.subscription_id=c.subscription_id)
  OR EXISTS (SELECT 1 FROM tech_phase_billing_sandbox.payments p JOIN tech_phase_billing_sandbox.adverse_transactions a USING(transaction_id) WHERE p.subscription_id=c.subscription_id))
UNION ALL
SELECT 'card_stopped_with_saved_card_not_queued', count(*) FROM tech_phase_billing_sandbox.card_contracts
WHERE state IN ('stopped','ended') AND vault_id IS NOT NULL AND NOT token_delete_pending;
-- In flight (not violations): charges whose answer is not final, and contracts in review for the operator.
SELECT state, count(*) AS open_card_orders FROM tech_phase_billing_sandbox.card_orders WHERE state IN ('capturing','pending','uncertain','review') GROUP BY state;
SELECT end_reason, count(*) AS card_contracts_in_review FROM tech_phase_billing_sandbox.card_contracts WHERE state='review' GROUP BY end_reason;
ROLLBACK;
