"""Owner, Dec 7: an instant phone alert when a feed members see stops during the hours it should move (scripts/research/feed_watchdog.py)."""
import sys
import tempfile
import unittest
from datetime import datetime, timedelta, timezone
from pathlib import Path
from zoneinfo import ZoneInfo

sys.path.insert(0, str(Path(__file__).resolve().parents[1] / "scripts/research"))
import feed_watchdog as watchdog  # noqa: E402
import incident_delivery as delivery  # noqa: E402
import monitor  # noqa: E402

ET = ZoneInfo("America/New_York")
SITE = "https://techphase.app"


def et(*args):
    return datetime(*args, tzinfo=ET).timestamp()


def iso(ts):
    return datetime.fromtimestamp(ts, timezone.utc).isoformat()


def site(now, quotes_age=60, fx_age=60, freshness="ok", ticket=True, broken=()):
    def fetch(url, timeout, token=None):
        path = url[len(SITE):].split("?")[0]
        if path in broken:
            return 503, None, 10, "http-error"
        if path == "/api/research/market/quotes":
            return 200, {"ok": True, "quotes": {t: {"asOf": iso(now - quotes_age), "price": 1} for t in watchdog.QUOTE_TICKERS}}, 10, None
        if path == "/api/research/market/snapshot":
            return 200, {"ok": True, "quotes": {"USD/JPY": {"asOf": iso(now - fx_age)}}}, 10, None
        if path == "/api/research/freshness":
            return 200, {"ok": True, "status": freshness}, 10, None
        if path == "/api/research/price-targets/stream":
            return 200, ({"ok": True, "url": "https://m.example/price-targets/events", "ticket": "x.y"} if ticket else {"ok": False}), 10, None
        raise AssertionError(path)
    return fetch


class CalendarTests(unittest.TestCase):
    def test_quotes_are_expected_only_in_the_regular_session(self):
        self.assertEqual(watchdog.regular_minutes(et(2026, 12, 7, 10, 0)), 30)        # Monday 10:00 ET
        self.assertIsNone(watchdog.regular_minutes(et(2026, 12, 7, 8, 0)))            # pre-market
        self.assertIsNone(watchdog.regular_minutes(et(2026, 12, 7, 18, 0)))           # after hours (no overnight session either)
        self.assertIsNone(watchdog.regular_minutes(et(2026, 12, 5, 11, 0)))           # Saturday
        self.assertIsNone(watchdog.regular_minutes(et(2026, 12, 25, 11, 0)))          # Christmas
        self.assertIsNone(watchdog.regular_minutes(et(2026, 12, 24, 13, 30)))         # early close at 13:00

    def test_fx_hours(self):
        self.assertTrue(watchdog.fx_hours(et(2026, 12, 7, 3, 0)))
        self.assertFalse(watchdog.fx_hours(et(2026, 12, 5, 12, 0)))                   # Saturday
        self.assertFalse(watchdog.fx_hours(et(2026, 12, 6, 17, 0)))                   # Sunday before the first quotes
        self.assertTrue(watchdog.fx_hours(et(2026, 12, 6, 18, 0)))
        self.assertFalse(watchdog.fx_hours(et(2026, 12, 4, 17, 30)))                  # Friday after the close


class EvaluateTests(unittest.TestCase):
    def test_healthy_session(self):
        now = et(2026, 12, 7, 11, 0)
        self.assertEqual(watchdog.evaluate(now, site(now), SITE), {"quotes": "", "fx": "", "site-monitor": "", "pt-stream": ""})

    def test_stale_and_broken_feeds_have_fixed_codes(self):
        now = et(2026, 12, 7, 11, 0)
        verdicts = watchdog.evaluate(now, site(now, quotes_age=25 * 60, fx_age=40 * 60, freshness="unreachable", ticket=False), SITE)
        self.assertEqual(verdicts, {"quotes": "feed-stale:quotes", "fx": "feed-stale:fx", "site-monitor": "feed-unreachable:site-monitor",
                                    "pt-stream": "feed-unavailable:pt-stream"})
        broken = watchdog.evaluate(now, site(now, broken=("/api/research/market/quotes",)), SITE)
        self.assertEqual(broken["quotes"], "feed-unavailable:quotes")

    def test_a_closed_market_never_reads_quotes(self):
        now = et(2026, 12, 5, 11, 0)  # Saturday
        verdicts = watchdog.evaluate(now, site(now, quotes_age=86400 * 2, fx_age=86400), SITE)
        self.assertEqual((verdicts["quotes"], verdicts["fx"]), (None, None))
        # A delayed monitor is the monitor's own alert (monitor-stale), not this one.
        self.assertEqual(watchdog.evaluate(now, site(now, freshness="delayed"), SITE)["site-monitor"], "")

    def test_off_unless_asked_and_https_only(self):
        self.assertFalse(watchdog.enabled({}))
        self.assertTrue(watchdog.enabled({"FEED_WATCHDOG": "true"}))
        self.assertEqual(watchdog.site({"FEED_WATCHDOG_SITE_URL": "http://evil.example"}), "https://techphase.app")
        self.assertEqual(watchdog.site({"FEED_WATCHDOG_SITE_URL": "https://preview.example/"}), "https://preview.example")


class IncidentTests(unittest.TestCase):
    def setUp(self):
        self.dir = tempfile.TemporaryDirectory()
        self.addCleanup(self.dir.cleanup)
        self.path = Path(self.dir.name) / "monitor.sqlite3"

    def test_two_bad_reads_open_one_incident_and_two_good_reads_resolve_it(self):
        w = watchdog.Watchdog()
        bad = {"quotes": "feed-stale:quotes", "fx": "", "site-monitor": "", "pt-stream": ""}
        good = {**bad, "quotes": ""}
        with monitor.connect(self.path) as db:
            self.assertEqual(w.apply(db, bad, monitor), ([], []), "one bad read is not an alert")
            self.assertEqual(w.apply(db, good, monitor), ([], []))
            self.assertEqual(w.apply(db, bad, monitor), ([], []))
            self.assertEqual(w.apply(db, bad, monitor)[0], ["quotes"])
            self.assertEqual(w.apply(db, bad, monitor)[0], ["quotes"])  # still open: not opened again
            self.assertEqual(w.apply(db, good, monitor), ([], []))
            self.assertEqual(w.apply(db, good, monitor), ([], ["quotes"]))
            row = db.execute("SELECT category,subject,severity,last_error_code FROM operational_incidents").fetchone()
            transitions = [r[0] for r in db.execute("SELECT transition FROM incident_notification_outbox ORDER BY id")]
        self.assertEqual(tuple(row), ("site-feed", "quotes", "critical", "feed-stale:quotes"))
        self.assertEqual(transitions, ["opened", "resolved"])

    def test_a_market_close_resolves_at_once(self):
        w = watchdog.Watchdog()
        bad = {"quotes": "feed-stale:quotes"}
        with monitor.connect(self.path) as db:
            w.apply(db, bad, monitor)
            w.apply(db, bad, monitor)
            self.assertEqual(w.apply(db, {"quotes": None}, monitor)[1], ["quotes"])

    def test_the_owner_phone_gets_a_japanese_reason(self):
        claim = {"key": "feed:quotes", "category": "site-feed", "subject": "quotes", "transition": "opened", "severity": "critical",
                 "errorCode": "feed-stale:quotes"}
        self.assertTrue(delivery.urgent(claim))
        self.assertIn("株価", delivery.push_message(claim)["title"])
        resolved = delivery.push_message({**claim, "transition": "resolved", "errorCode": None, "lastErrorCode": "feed-stale:quotes"})
        self.assertTrue(resolved["title"].startswith("【復旧】"))
        for code in ("feed-unavailable:quotes", "feed-stale:fx", "feed-unavailable:fx", "feed-unreachable:site-monitor",
                     "feed-unavailable:site-monitor", "feed-unavailable:pt-stream"):
            self.assertIn(code, delivery.PUSH_TEXT)
            self.assertIn(code, delivery.RESOLVED_TEXT)


if __name__ == "__main__":
    unittest.main()
