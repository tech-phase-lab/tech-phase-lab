-- Additive, RESOLUTE database only. Apply using the migration owner, never at web startup.
-- The owner's RIZEL line settings (owner, Dec 11). Per Shock Gauge edition (owner, Dec 11), set on the owner page (/resolute/news/owner):
-- - ja / en: one line for the whole edition (optional). When written, members see only this line, once, and no story's own line;
--   ja NULL = none written (the stories' own lines are shown again);
-- - hidden_ids: the stories whose own RIZEL line is not shown (「リゼルの一言を入れる」 unticked). The line's text stays in the picks,
--   so ticking it again shows it again.
-- Kept apart from risk_days and shock_candidates and applied when the feed is read (services/resolute-api/risk-store.mjs dayFeed),
-- so no publish, retry or republish of the day can drop it, and a save shows at once.
BEGIN;
CREATE TABLE IF NOT EXISTS resolute.shock_owner_line (
 day date PRIMARY KEY,
 ja text CHECK(ja IS NULL OR char_length(ja) BETWEEN 1 AND 200),
 en text NOT NULL DEFAULT '' CHECK(char_length(en)<=300),
 en_by text CHECK(en_by IS NULL OR en_by IN('ai','owner')),
 hidden_ids text[] NOT NULL DEFAULT '{}' CHECK(cardinality(hidden_ids)<=10),
 updated_at timestamptz NOT NULL DEFAULT now());
-- 「リゼルの一言 オン／オフ」 (owner, Dec 11): one switch for every edition, kept until the owner changes it. Off: no story's own line is
-- shown on any edition (the edition line above still is). On (the default, as before): the stories' lines and the ticks above apply.
CREATE TABLE IF NOT EXISTS resolute.shock_owner_switch (
 id boolean PRIMARY KEY DEFAULT true CHECK(id),
 story_lines boolean NOT NULL DEFAULT true,
 updated_at timestamptz NOT NULL DEFAULT now());
INSERT INTO resolute.shock_owner_switch(id) VALUES(true) ON CONFLICT DO NOTHING;
GRANT SELECT,INSERT,UPDATE ON resolute.shock_owner_line,resolute.shock_owner_switch TO resolute_risk_writer;
COMMIT;
