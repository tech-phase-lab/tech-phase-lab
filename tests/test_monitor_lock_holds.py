"""Dec 10: the monitor's diagnostics and incident modules take the shared database lock one part at a time.

Dec 9 21:00-22:40 UTC: db-lock-slow named public_state (76 holds over 10 s) and sync_health_incidents (56 holds over 10 s) as the
longest holders; the discovery worker waited behind them until /health said discovery-poll-stale, the site's freshness answered
"delayed" and /health took 20.8 s for the daily production watch. Each part now holds the lock on its own, so waiting threads go in
between; what is read and written is unchanged."""
import sys
import tempfile
import threading
import unittest
from pathlib import Path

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
        self.assertGreaterEqual(self.app.db_lock.holds, 15, "one hold for the monitor's own state, then one per diagnostic")
        for key in ("secEvidence", "releaseWatch", "earningsPatrol", "companyWireTranslation"):
            self.assertIn(key, whole)
        for key in ("issuerFlash", "analystNews", "dart", "resultPublication"):
            self.assertIn(key, whole["signalIntake"])

    def test_incident_modules_are_checked_one_hold_each(self):
        self.app.db_lock = CountingLock()
        self.app.sync_health_incidents()
        self.assertGreaterEqual(self.app.db_lock.holds, 7, "the monitor's own checks, then one hold per module")


if __name__ == "__main__":
    unittest.main()
