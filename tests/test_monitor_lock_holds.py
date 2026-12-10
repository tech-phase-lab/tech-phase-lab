"""Dec 10: the monitor's diagnostics and incident modules take the shared database lock one part at a time.

Dec 9 21:00-22:40 UTC: db-lock-slow named public_state (76 holds over 10 s) and sync_health_incidents (56 holds over 10 s) as the
longest holders; the discovery worker waited behind them until /health said discovery-poll-stale, the site's freshness answered
"delayed" and /health took 20.8 s for the daily production watch. Each part now holds the lock on its own, so waiting threads go in
between; what is read and written is unchanged."""
import sys
import tempfile
import threading
import time
import unittest
from datetime import datetime, timedelta, timezone
from pathlib import Path
from unittest import mock

sys.path.insert(0, str(Path(__file__).resolve().parents[1] / "scripts/research"))
import service  # noqa: E402


class CountingLock:
    def __init__(self):
        self.lock, self.holds, self.depth = threading.Lock(), 0, 0

    def __enter__(self):
        self.lock.acquire()
        self.holds += 1
        return self

    def __exit__(self, *exc):
        self.lock.release()
        return False

    def acquire(self, *a, **k):
        got = self.lock.acquire(*a, **k)
        self.holds += bool(got)
        return got

    def release(self):
        self.lock.release()

    def locked(self):
        return self.lock.locked()


class LockHoldTests(unittest.TestCase):
    def setUp(self):
        folder = tempfile.TemporaryDirectory()
        self.addCleanup(folder.cleanup)
        self.app = service.AutomaticMonitor(Path(folder.name) / "monitor.sqlite", Path(folder.name) / "snapshot.json")

    def test_state_diagnostics_are_read_part_by_part(self):
        whole = self.app.public_state()  # the same content as before
        self.app.db_lock = CountingLock()
        self.app.public_state()
        # Dec 10: one hold for the monitor's own state, then three for the diagnostics (17 single holds queued for ~2 minutes)
        self.assertEqual(self.app.db_lock.holds, 4)
        for key in ("secEvidence", "releaseWatch", "earningsPatrol", "companyWireTranslation"):
            self.assertIn(key, whole)
        for key in ("issuerFlash", "analystNews", "dart", "resultPublication"):
            self.assertIn(key, whole["signalIntake"])

    def test_incident_modules_are_checked_one_hold_each(self):
        self.app.db_lock = CountingLock()
        self.app.sync_health_incidents()
        self.assertGreaterEqual(self.app.db_lock.holds, 7, "the monitor's own checks, then one hold per module")


class FreshnessWithoutBuildTests(unittest.TestCase):
    """Dec 10, 23:35-23:45 UTC: members saw 「更新が遅れています」 while the monitor's cycle ran. Each freshness read that found no recent
    build built one behind the database lock (~2 minutes), the site's 13 s read timed out, and its kept answer aged into "delayed"."""

    def setUp(self):
        folder = tempfile.TemporaryDirectory()
        self.addCleanup(folder.cleanup)
        self.app = service.AutomaticMonitor(Path(folder.name) / "monitor.sqlite", Path(folder.name) / "snapshot.json")
        self.app.live_payload(view="freshness")  # one build exists
        at, build = self.app.live_state_cache
        old = (datetime.now(timezone.utc) - timedelta(minutes=9)).isoformat(timespec="milliseconds")
        monitor_state = {**build["monitor"], "ready": True, "lastCycleAt": old,
                         "health": {"status": "degraded", "issues": ["discovery-poll-stale", "monitor-stale"]}}
        self.app.live_state_cache = (time.monotonic() - 600, {**build, "monitor": monitor_state})
        self.app.live_cache = None

    def now(self, **delta):
        return (datetime.now(timezone.utc) - timedelta(**delta)).isoformat(timespec="milliseconds")

    def test_an_old_build_is_answered_with_the_live_cycle_and_the_watch_issues_without_building(self):
        with self.app.state_lock:
            self.app.state.update(ready=True, lastCycleAt=self.now(seconds=3))
        self.app.health_issues_seen = (time.monotonic(), ["web-push-stale", "priority-source-pending"])
        with mock.patch.object(self.app, "build_live", side_effect=AssertionError("a freshness read built the state")):
            answer = self.app.live_payload(view="freshness")["monitor"]
        self.assertLess(answer["lastCycleAgeSeconds"], 10)
        self.assertEqual(answer["health"]["issues"], ["web-push-stale", "priority-source-pending"])

    def test_a_real_stall_still_reads_stale(self):
        with self.app.state_lock:
            self.app.state.update(ready=True, lastCycleAt=self.now(minutes=5))
        self.app.health_issues_seen = (time.monotonic(), ["discovery-poll-stale"])
        with mock.patch.object(self.app, "build_live", side_effect=AssertionError("a freshness read built the state")):
            issues = self.app.live_payload(view="freshness")["monitor"]["health"]["issues"]
        self.assertEqual(issues, ["discovery-poll-stale", "monitor-stale"])
        # an old watch reading is not used: the build's own issues stay (monitor-stale decided now)
        self.app.health_issues_seen = (time.monotonic() - service.FRESHNESS_ISSUES_MAX_AGE_SECONDS - 1, [])
        with mock.patch.object(self.app, "build_live", side_effect=AssertionError("a freshness read built the state")):
            issues = self.app.live_payload(view="freshness")["monitor"]["health"]["issues"]
        self.assertEqual(issues, ["discovery-poll-stale", "monitor-stale"])

    def test_a_recent_build_that_measured_monitor_stale_while_waiting_does_not_say_delayed(self):
        # 23:49 UTC: lastCycleAt 4 s old and the answer still "delayed": the build had measured the cycle age while it waited
        at, build = self.app.live_state_cache
        self.app.live_state_cache = (time.monotonic(), build)  # recent: served as it is
        with self.app.state_lock:
            self.app.state.update(ready=True, lastCycleAt=self.now(seconds=4))
        self.app.health_issues_seen = (time.monotonic() - 300, ["discovery-poll-stale"])  # older than the build: not used
        answer = self.app.live_payload(view="freshness")["monitor"]
        self.assertEqual(answer["health"]["issues"], ["discovery-poll-stale"])
        self.app.health_issues_seen = (time.monotonic(), [])  # the watch read after the build: used
        answer = self.app.live_payload(view="freshness")["monitor"]
        self.assertEqual((answer["health"]["issues"], answer["health"]["status"]), ([], "ready"))
        self.assertLess(answer["lastCycleAgeSeconds"], 10)

    def test_the_incident_watch_records_what_the_freshness_view_uses(self):
        self.app.sync_health_incidents(modules=False)
        at, issues = self.app.health_issues_seen
        self.assertLess(time.monotonic() - at, 5)
        self.assertIsInstance(issues, list)


if __name__ == "__main__":
    unittest.main()
