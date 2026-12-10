-- Additive, RESOLUTE database only. Apply using the migration owner, never at web startup (owner approval for the live database).
-- Shock Gauge edits (owner, Dec 10): every edit of a day's edition, by the owner (the owner page) or by the operator (Claude, HQ,
-- scripts/resolute/edit-shock-edition.mjs as a one-shot job), is recorded: who, when, the revision it produced, and which fields of which
-- story changed (field names and story ids only, never the text). Until this table exists the edits still work and are logged.
BEGIN;
CREATE TABLE IF NOT EXISTS resolute.shock_edit_audit (
 id bigserial PRIMARY KEY,
 day date NOT NULL,
 at timestamptz NOT NULL DEFAULT now(),
 actor text NOT NULL CHECK(actor IN('owner','operator')),
 revision integer NOT NULL,
 -- [{id, fields:['title','summary','rizel','stars','delete','order']}]
 changes jsonb NOT NULL CHECK(jsonb_typeof(changes)='array'));
CREATE INDEX IF NOT EXISTS shock_edit_audit_day ON resolute.shock_edit_audit(day);
GRANT SELECT,INSERT ON resolute.shock_edit_audit TO resolute_risk_writer, resolute_rizel_writer;
GRANT USAGE ON SEQUENCE resolute.shock_edit_audit_id_seq TO resolute_risk_writer, resolute_rizel_writer;
COMMIT;
