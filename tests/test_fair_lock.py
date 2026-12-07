"""Dec 2 (JST 06:10 onward): members saw the 「遅れ」 notice because the monitor's discovery worker waited tens of seconds for the shared
database lock behind threads that take it again right after releasing it (discovery-poll-stale on /health). These tests fix the
lock's order of service, its slow-hold log line, the incident watch's split, and /health's shared build."""
import io
import json
import os
import sys
from contextlib import redirect_stdout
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
            # The monitor's own checks, then (Dec 8) one hold per module check and the home news check: waiting threads go in between.
            self.assertEqual(len(holds), 2 + len(self.MODULES) + 1)

    def test_a_slow_module_check_is_named(self):
        with tempfile.TemporaryDirectory() as folder:
            app = service.AutomaticMonitor(Path(folder) / "monitor.sqlite", Path(folder) / "snapshot.json")
            clock = [1000.0]
            app.company_wire_watch_at = clock[0]  # the home news check is not due

            def slow(_db):
                clock[0] += 3.5
                return "official-research-stale"

            for name in self.MODULES:
                item = patch.object(getattr(service, name), "sync_incident",
                                    side_effect=slow if name == "official_research" else (lambda _db: None))
                item.start()
                self.addCleanup(item.stop)
            out = io.StringIO()
            with patch.object(service.time, "monotonic", side_effect=lambda: clock[0]), redirect_stdout(out):
                issues = app.sync_health_incidents()
            self.assertIn("official-research-stale", issues)
            lines = [json.loads(line) for line in out.getvalue().splitlines() if "incident-module-slow" in line]
            self.assertEqual(lines, [{"event": "incident-module-slow", "module": "official-research", "ms": 3500}])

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

            def counted(**kwargs):
                builds.append(kwargs)
                return real(**kwargs)

            with patch.object(app, "public_state", side_effect=counted):
                first = app.health_state()  # the first read after a start waits for the first build
                first["newsPipeline"] = {"added": "by the handler"}
                second = app.health_state()
                self.assertEqual(builds, [{"detail_max_age": service.STATE_DETAIL_MAX_AGE_SECONDS}])
                self.assertNotIn("newsPipeline", second)  # each caller gets its own copy
                app.health_cache = (app.health_cache[0] - service.HEALTH_STATE_MAX_AGE_SECONDS - 1, app.health_cache[1])
                old = app.health_cache
                app.health_state()
                wait_for(lambda: app.health_cache is not old and app.health_refresh_thread is None)
                self.assertEqual(len(builds), 2)
            self.assertIn("health", second)


class HealthNeverWaitsTests(unittest.TestCase):
    """Dec 8: the daily production watch's /health read timed out at 25 s on Dec 7 22:34 UTC (and was 16-20 s on Dec 1-4) while
    public_state held the shared database lock for 22 s. /health answers the last build at once and rebuilds in the background;
    public_state reads off the lock."""

    def app(self, folder):
        app = service.AutomaticMonitor(Path(folder) / "monitor.sqlite", Path(folder) / "snapshot.json")
        with redirect_stdout(io.StringIO()):
            app.public_state()  # creates the tables, as in production
        return app

    def test_health_answers_at_once_while_the_lock_is_held_and_a_rebuild_is_slow(self):
        with tempfile.TemporaryDirectory() as folder:
            app = self.app(folder)
            self.assertIsNotNone(app.health_state())
            app.health_cache = (app.health_cache[0] - service.HEALTH_STATE_MAX_AGE_SECONDS - 1, app.health_cache[1])
            release = threading.Event()
            real = app.public_state

            def slow(**kwargs):
                release.wait(WAIT)
                return real(**kwargs)

            with patch.object(app, "public_state", side_effect=slow):
                app.db_lock.acquire()
                try:
                    started = time.monotonic()
                    state = app.health_state()
                    again = app.health_state()
                    self.assertLess(time.monotonic() - started, 1.0)
                finally:
                    app.db_lock.release()
                    release.set()
                wait_for(lambda: app.health_refresh_thread is None)
            for answer in (state, again):
                self.assertIn("ready", answer)
                self.assertIn("health", answer)
                self.assertIn("lastCycleAgeSeconds", answer)

    def test_public_state_does_not_take_the_lock(self):
        with tempfile.TemporaryDirectory() as folder:
            app = self.app(folder)
            out = io.StringIO()
            done = threading.Event()
            app.db_lock.acquire()
            try:
                with redirect_stdout(out):
                    threading.Thread(target=lambda: (app.public_state(), done.set()), daemon=True).start()
                    self.assertTrue(done.wait(WAIT))
            finally:
                app.db_lock.release()
            self.assertNotIn("state-read-fallback", out.getvalue())

    def test_reads_that_fail_off_the_lock_are_read_again_under_it(self):
        with tempfile.TemporaryDirectory() as folder:
            app = self.app(folder)
            seen = []

            def read(db):
                seen.append(app.db_lock.locked())
                if len(seen) == 1:
                    raise service.sqlite3.OperationalError("attempt to write a readonly database")
                return "ok"

            out = io.StringIO()
            with redirect_stdout(out):
                self.assertEqual(app.read_state(read), "ok")
            self.assertEqual(seen, [False, True])
            self.assertEqual(json.loads(out.getvalue()), {"event": "state-read-fallback", "error": "OperationalError"})

    def test_a_stale_build_is_an_issue_and_the_cycle_age_is_current(self):
        with tempfile.TemporaryDirectory() as folder:
            app = self.app(folder)
            state = app.health_state()
            self.assertNotIn("health-state-stale", state["health"]["issues"])
            built = dict(app.health_cache[1], lastCycleAt="2020-01-01T00:00:00+00:00")
            app.health_cache = (time.monotonic() - service.HEALTH_STATE_STALE_SECONDS - 1, built)
            with patch.object(app, "start_health_refresh"):  # a rebuild that never finishes
                with app.state_lock:
                    app.state["lastCycleAt"] = service.utc_now()
                stale = app.health_state()
            self.assertIn("health-state-stale", stale["health"]["issues"])
            self.assertEqual(stale["health"]["status"], "degraded")
            self.assertLess(stale["lastCycleAgeSeconds"], 60)

    def test_no_build_yet_answers_none_after_the_wait(self):
        with tempfile.TemporaryDirectory() as folder:
            app = self.app(folder)
            with patch.object(service, "HEALTH_FIRST_BUILD_WAIT_SECONDS", 0.05), \
                    patch.object(app, "public_state", side_effect=RuntimeError("boom")), redirect_stdout(io.StringIO()) as out:
                self.assertIsNone(app.health_state())
                wait_for(lambda: app.health_refresh_thread is None)
            self.assertIn('"health-refresh-failed"', out.getvalue())

    def test_health_news_part_is_built_in_the_background(self):
        with tempfile.TemporaryDirectory() as folder:
            app = self.app(folder)
            calls = []
            state = app.health_state(news=lambda: calls.append(1) or {"stages": 1})
            self.assertEqual(state["newsPipeline"], {"stages": 1})
            self.assertEqual(app.health_state()["newsPipeline"], {"stages": 1})
            self.assertEqual(len(calls), 1)


class SnapshotWriterTests(unittest.TestCase):
    """Dec 2, after #1097: db-lock-slow named persist_completion (3-10 s) and save_body_completion (4-5 s), which rebuilt the full public
    snapshot under the lock after every body and every changed discovery. The snapshot is now written off the lock."""

    def app(self, folder):
        app = service.AutomaticMonitor(Path(folder) / "monitor.sqlite", Path(folder) / "snapshot.json")
        service.monitor.connect(app.db_path).close()
        return app

    def test_snapshot_is_written_on_a_read_only_connection_without_the_lock(self):
        with tempfile.TemporaryDirectory() as folder:
            app = self.app(folder)
            seen = {}
            real = service.monitor.write_snapshot

            def check(db, output):
                seen["locked"] = app.db_lock.locked()
                with self.assertRaises(service.sqlite3.OperationalError):
                    db.execute("CREATE TABLE written(x)")
                return real(db, output)

            app.snapshot_dirty.set()
            with patch.object(service.monitor, "write_snapshot", side_effect=check):
                self.assertTrue(app.flush_snapshot())
            self.assertEqual(seen, {"locked": False})
            self.assertFalse(app.snapshot_dirty.is_set())
            self.assertIn("sources", json.loads(app.snapshot_path.read_text()))

    def test_a_failed_write_stays_due(self):
        with tempfile.TemporaryDirectory() as folder:
            app = self.app(folder)
            app.snapshot_dirty.set()
            with patch.object(service.monitor, "write_snapshot", side_effect=OSError("disk")), \
                    patch("builtins.print") as printed:
                self.assertFalse(app.flush_snapshot())
            self.assertTrue(app.snapshot_dirty.is_set())
            self.assertEqual(json.loads(printed.call_args[0][0]), {"event": "snapshot-write-failed", "error": "OSError"})

    def test_writer_writes_only_after_a_change_and_at_most_every_interval(self):
        with tempfile.TemporaryDirectory() as folder:
            app = self.app(folder)
            waits, flushes = [], []

            def wait(seconds):
                waits.append(seconds)
                if len(waits) == 2:
                    app.snapshot_dirty.set()
                return len(waits) > 3

            with patch.object(app.stop_event, "wait", side_effect=wait), \
                    patch.object(app, "flush_snapshot", side_effect=lambda: flushes.append(len(waits)) or app.snapshot_dirty.clear()):
                app.run_snapshot_writer()
            self.assertEqual(waits, [service.SNAPSHOT_WRITE_SECONDS] * 4)
            self.assertEqual(flushes, [2])

    def test_live_snapshot_is_read_without_the_lock(self):
        with tempfile.TemporaryDirectory() as folder:
            app = self.app(folder)
            seen = []
            real = service.monitor.bounded_live_snapshot

            def check(db):
                seen.append(app.db_lock.locked())
                return real(db)

            with patch.object(service.monitor, "bounded_live_snapshot", side_effect=check):
                payload = app.build_live(full=True)
            self.assertEqual(seen, [False])
            self.assertIn("sources", payload["snapshot"])

    def test_discovery_and_body_saves_do_not_build_the_snapshot(self):
        source = (ROOT / "scripts/research/service.py").read_text()
        for name in ("def save_body_completion", "def persist_completion"):
            start = source.index(name)
            body = source[start:source.index("\n    def ", start + 10)]
            self.assertNotIn("write_snapshot", body, name)
            self.assertIn("self.snapshot_dirty.set()", body, name)


class StateDetailTests(unittest.TestCase):
    """Dec 2, after #1097: public_state held the shared lock 5-15 s every 15 s. The lanes' diagnostics are reused for a minute by the
    background builds and /health; the monitor's own health (discovery-poll-stale and the rest) is read on every build."""

    def test_background_builds_reuse_lane_diagnostics_but_read_health_every_time(self):
        with tempfile.TemporaryDirectory() as folder:
            app = service.AutomaticMonitor(Path(folder) / "monitor.sqlite", Path(folder) / "snapshot.json")
            with redirect_stdout(io.StringIO()):
                app.public_state()  # creates the tables, as in production; later reads go off the lock (Dec 8)
            app.state_detail_cache = None
            details, cores = [], []
            real_detail, real_core = app.public_state_detail, app.public_state_core
            with patch.object(app, "public_state_detail", side_effect=lambda db: details.append(1) or real_detail(db)), \
                    patch.object(app, "public_state_core", side_effect=lambda state, db: cores.append(1) or real_core(state, db)):
                first = app.public_state(detail_max_age=60)
                second = app.public_state(detail_max_age=60)
                self.assertEqual((len(cores), len(details)), (2, 1))
                self.assertIn("headlineTranslation", second["signalIntake"])
                self.assertIn("discoveryRuns", second)
                self.assertEqual(first["signalIntake"], second["signalIntake"])
                app.public_state()  # tests and direct readers: everything now
                self.assertEqual((len(cores), len(details)), (3, 2))
                app.state_detail_cache = (app.state_detail_cache[0] - 61, app.state_detail_cache[1])
                app.public_state(detail_max_age=60)
                self.assertEqual((len(cores), len(details)), (4, 3))

    def test_health_issues_are_not_taken_from_the_reused_part(self):
        source = (ROOT / "scripts/research/service.py").read_text()
        start = source.index("    def derive_health")
        body = source[start:source.index("\n    def ", start + 10)]
        for key in ("signalIntake", "secEvidence", "releaseWatch", "earningsPatrol", "companyWireTranslation", "muEarningsMeasurement"):
            self.assertNotIn(key, body)


class ThreadCpuTests(unittest.TestCase):
    def test_thread_cpu_seconds_reads_proc_and_busiest_lists_the_top_threads(self):
        import thread_supervisor
        with tempfile.TemporaryDirectory() as root:
            os.makedirs(f"{root}/42")
            ticks = os.sysconf("SC_CLK_TCK")
            fields = ["S"] + ["0"] * 10 + [str(30 * ticks), str(5 * ticks)] + ["0"] * 20
            Path(f"{root}/42/stat").write_text("42 (web push) " + " ".join(fields))
            self.assertEqual(thread_supervisor.thread_cpu_seconds(42, root=root), 35.0)
            self.assertIsNone(thread_supervisor.thread_cpu_seconds(7, root=root))
        stop = threading.Event()
        sup = thread_supervisor.Supervisor(stop, log=lambda line: None)
        status = {name: {"state": "running", "restarts": 0, "consecutiveFailures": 0, "cpuSeconds": cpu}
                  for name, cpu in (("a", 1.0), ("b", 9.0), ("c", 3.0))}
        status["d"] = {"state": "running", "restarts": 0, "consecutiveFailures": 0}
        self.assertEqual(sup.summary(status)["busiest"],
                         [{"thread": "b", "cpuSeconds": 9.0}, {"thread": "c", "cpuSeconds": 3.0}, {"thread": "a", "cpuSeconds": 1.0}])
        live = threading.Thread(target=stop.wait, name="live")
        sup.threads["live"] = live
        sup.state["live"] = {"state": "running", "restarts": 0, "consecutiveFailures": 0}
        live.start()
        try:
            cpu = sup.status()["live"].get("cpuSeconds")
            if os.path.isdir("/proc/self/task"):
                self.assertIsInstance(cpu, float)
        finally:
            stop.set()
            live.join(WAIT)


if __name__ == "__main__":
    unittest.main()
