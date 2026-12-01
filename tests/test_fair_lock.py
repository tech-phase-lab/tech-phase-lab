"""Dec 2 (JST 06:10 onward): members saw the 「遅れ」 notice because the monitor's discovery worker waited tens of seconds for the shared
database lock behind threads that take it again right after releasing it (discovery-poll-stale on /health). These tests fix the
lock's order of service, its slow-hold log line, the incident watch's split, and /health's shared build."""
import json
import os
import sys
import tempfile
import threading
import time
import unittest
from pathlib import Path
from unittest.mock import patch

ROOT = Path(__file__).resolve().parents[1]
sys.path.insert(0, str(ROOT / "scripts/research"))

import fair_lock  # noqa: E402
import service  # noqa: E402

WAIT = 5  # coordination bound for a busy test runner, not a latency target


def wait_for(predicate):
    deadline = time.monotonic() + WAIT
    while not predicate():
        if time.monotonic() > deadline:
            raise AssertionError("condition not reached")
        time.sleep(0.005)


class FairLockTests(unittest.TestCase):
    def test_waiters_are_served_in_the_order_they_asked(self):
        lock = fair_lock.FairLock("test", log=lambda line: None)
        order = []
        lock.acquire()
        threads = []
        for name in ("discovery", "push", "watch"):
            thread = threading.Thread(target=lambda name=name: (lock.acquire(), order.append(name), lock.release()))
            thread.start()
            threads.append(thread)
            wait_for(lambda count=len(threads): len(lock._waiters) == count)
        lock.release()
        for thread in threads:
            thread.join(WAIT)
        self.assertEqual(order, ["discovery", "push", "watch"])

    def test_a_thread_that_releases_cannot_take_the_lock_back_ahead_of_a_waiter(self):
        # The Dec 1 pattern: the push worker and the incident watch release and ask again at once; the discovery worker kept waiting.
        lock = fair_lock.FairLock("test", log=lambda line: None)
        got = threading.Event()
        lock.acquire()
        waiter = threading.Thread(target=lambda: (lock.acquire(), got.set(), lock.release()))
        waiter.start()
        wait_for(lambda: len(lock._waiters) == 1)
        lock.release()
        self.assertFalse(lock.acquire(blocking=False))  # queued behind the waiter, never ahead of it
        self.assertTrue(got.wait(WAIT))
        waiter.join(WAIT)
        self.assertTrue(lock.acquire(blocking=False))
        lock.release()

    def test_a_timed_out_waiter_leaves_the_queue_and_the_next_one_goes(self):
        lock = fair_lock.FairLock("test", log=lambda line: None)
        lock.acquire()
        self.assertFalse(lock.acquire(timeout=0.05))
        self.assertEqual(len(lock._waiters), 0)
        got = threading.Event()
        waiter = threading.Thread(target=lambda: (lock.acquire(), got.set(), lock.release()))
        waiter.start()
        wait_for(lambda: len(lock._waiters) == 1)
        lock.release()
        self.assertTrue(got.wait(WAIT))
        waiter.join(WAIT)
        self.assertFalse(lock.locked())

    def test_behaves_like_threading_lock(self):
        lock = fair_lock.FairLock("test", log=lambda line: None)
        self.assertFalse(lock.locked())
        with lock:
            self.assertTrue(lock.locked())
            self.assertFalse(lock.acquire(blocking=False))
        self.assertFalse(lock.locked())
        with self.assertRaises(RuntimeError):
            lock.release()
        with self.assertRaises(ValueError):
            with lock:
                raise ValueError("inside")
        self.assertFalse(lock.locked())  # released on an exception

    def test_a_slow_hold_is_logged_with_its_holder_only(self):
        lines = []
        clock = [100.0]
        lock = fair_lock.FairLock("db", log=lines.append, clock=lambda: clock[0])

        def slow_holder():
            with lock:
                clock[0] += 4.2

        def quick_holder():
            lock.acquire()
            clock[0] += 0.5
            lock.release()

        slow_holder()
        quick_holder()
        self.assertEqual(len(lines), 1)
        line = json.loads(lines[0])
        self.assertEqual(line["event"], "db-lock-slow")
        self.assertTrue(line["holder"].startswith("slow_holder:"), line)
        self.assertEqual(line["heldMs"], 4200)
        self.assertEqual(set(line), {"event", "holder", "heldMs", "waitedMs", "queued"})

    def test_the_monitor_database_lock_is_fair(self):
        with tempfile.TemporaryDirectory() as folder:
            app = service.AutomaticMonitor(Path(folder) / "monitor.sqlite", Path(folder) / "snapshot.json")
            self.assertIsInstance(app.db_lock, fair_lock.FairLock)


class IncidentWatchSplitTests(unittest.TestCase):
    MODULES = ("headline_translation", "official_research", "deep_analysis", "generic_results", "translation_health", "llm_cost")

    def test_module_checks_run_only_when_asked_and_in_their_own_hold(self):
        with tempfile.TemporaryDirectory() as folder:
            app = service.AutomaticMonitor(Path(folder) / "monitor.sqlite", Path(folder) / "snapshot.json")
            calls = []
            holds = []
            original = app.db_lock.acquire

            def counting_acquire(*args, **kwargs):
                holds.append(1)
                return original(*args, **kwargs)

            patches = [patch.object(getattr(service, name), "sync_incident",
                                    side_effect=lambda *a, name=name, **k: calls.append(name) or None)
                       for name in self.MODULES]
            for item in patches:
                item.start()
                self.addCleanup(item.stop)
            with patch.object(app.db_lock, "acquire", side_effect=counting_acquire):
                app.sync_health_incidents(modules=False)
                self.assertEqual(calls, [])
                self.assertEqual(len(holds), 1)
                app.sync_health_incidents()
            self.assertEqual(sorted(set(calls)), sorted(self.MODULES))
            self.assertEqual(len(holds), 3)  # the monitor's own checks, then the module checks after a release

    def test_watch_loop_runs_module_checks_every_thirty_seconds(self):
        with tempfile.TemporaryDirectory() as folder:
            app = service.AutomaticMonitor(Path(folder) / "monitor.sqlite", Path(folder) / "snapshot.json")
            clock = [1000.0]
            seen = []

            def once(modules=True):
                seen.append(modules)
                return True

            def wait(_seconds):
                clock[0] += 5
                return len(seen) >= 8

            with patch.object(app, "check_incident_watch_once", side_effect=once), \
                    patch.object(service.time, "monotonic", side_effect=lambda: clock[0]), \
                    patch.object(app.stop_event, "is_set", side_effect=lambda: len(seen) >= 8), \
                    patch.object(app.stop_event, "wait", side_effect=wait):
                app.run_incident_watch()
            self.assertEqual(service.INCIDENT_MODULE_SYNC_SECONDS, 30)
            self.assertEqual(seen, [True, False, False, False, False, False, True, False])


class HealthStateTests(unittest.TestCase):
    def test_health_reads_share_one_recent_build(self):
        with tempfile.TemporaryDirectory() as folder:
            app = service.AutomaticMonitor(Path(folder) / "monitor.sqlite", Path(folder) / "snapshot.json")
            builds = []
            real = app.public_state

            def counted():
                builds.append(1)
                return real()

            with patch.object(app, "public_state", side_effect=counted):
                first = app.health_state()
                first["newsPipeline"] = {"added": "by the handler"}
                second = app.health_state()
                self.assertEqual(len(builds), 1)
                self.assertNotIn("newsPipeline", second)  # each caller gets its own copy
                app.health_cache = (app.health_cache[0] - service.HEALTH_STATE_MAX_AGE_SECONDS - 1, app.health_cache[1])
                app.health_state()
                self.assertEqual(len(builds), 2)
            self.assertIn("health", second)


if __name__ == "__main__":
    unittest.main()
