-- Additive, RESOLUTE database only. Apply using the migration owner, never at web startup.
-- The owner's own RIZEL line for one Shock Gauge edition (owner, Dec 11: most days none; sometimes one line for the whole edition).
-- Kept apart from risk_days and shock_candidates and joined to the feed when it is read, so no publish, retry or republish can drop
-- it (services/resolute-api/owner-line.mjs). ja NULL = no line (deleted). revoked_before: the mail links issued before it are refused.
BEGIN;
CREATE TABLE IF NOT EXISTS resolute.shock_owner_line (
 day date PRIMARY KEY,
 ja text CHECK(ja IS NULL OR char_length(ja) BETWEEN 1 AND 200),
 en text NOT NULL DEFAULT '' CHECK(char_length(en)<=300),
 en_by text CHECK(en_by IS NULL OR en_by IN('ai','owner')),
 updated_at timestamptz NOT NULL DEFAULT now(),
 revoked_before timestamptz);
GRANT SELECT,INSERT,UPDATE ON resolute.shock_owner_line TO resolute_risk_writer;
COMMIT;
