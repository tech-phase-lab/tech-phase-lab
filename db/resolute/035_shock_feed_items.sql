-- Additive, RESOLUTE database only. Apply using the migration owner, never at web startup.
-- Shock Gauge headline feeds (owner, Dec 7): Bloomberg's public RSS items, polled every 15 minutes (services/resolute-api/
-- shock-feed-store.mjs). Only what the feed itself carries: headline, one-sentence description, link, date. Kept 7 days.
BEGIN;
CREATE TABLE IF NOT EXISTS resolute.shock_feed_items (
 url text PRIMARY KEY CHECK(url LIKE 'https://%' AND length(url)<=2048),
 source text NOT NULL CHECK(length(source)<=64),
 publisher text CHECK(publisher IS NULL OR length(publisher)<=100),
 title text NOT NULL CHECK(length(title)<=300),
 summary text NOT NULL DEFAULT '' CHECK(length(summary)<=1200),
 published_at timestamptz NOT NULL,
 seen_at timestamptz NOT NULL DEFAULT now());
CREATE INDEX IF NOT EXISTS shock_feed_items_published_at ON resolute.shock_feed_items(published_at);
GRANT SELECT,INSERT,DELETE ON resolute.shock_feed_items TO resolute_risk_writer;
COMMIT;
