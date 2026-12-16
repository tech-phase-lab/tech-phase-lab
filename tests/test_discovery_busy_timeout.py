"""Dec 16: the discovery cycle waits for another connection's write instead of restarting on SQLITE_BUSY.

Since the Dec 15 launch the cycle logged `research-monitor-restarting OperationalError sqlite=SQLITE_BUSY` at save_discovery,
add_source, save_discovery_source_cache, record_discovery_poll_batch and save_source_check (22 on Dec 15, 31 on Dec 16): its
connection gave up after monitor.connect's five seconds while another writer of the same file (one of the threads that do not
take the shared db_lock) held the write lock. Each restart set ready=False and the site showed 「遅れています」.
"""
import ast
import importlib.util
import inspect
from contextlib import ExitStack
from concurrent.futures import ThreadPoolExecutor
from pathlib import Path
import socket
import sqlite3
import sys
import tempfile
import textwrap
import threading
import time
import unittest
from unittest.mock import patch

ROOT = Path(__file__).resolve().parents[1]
sys.path.insert(0, str(ROOT / 'scripts/research'))
spec = importlib.util.spec_from_file_location('discovery_busy_service', ROOT / 'scripts/research/service.py')
service = importlib.util.module_from_spec(spec)
spec.loader.exec_module(service)
monitor = service.monitor


def busy_timeout(db):
    return db.execute('PRAGMA busy_timeout').fetchone()[0]


class BusyTimeoutSettingTests(unittest.TestCase):
    def setUp(self):
        self.folder = tempfile.TemporaryDirectory()
        self.addCleanup(self.folder.cleanup)
        self.path = Path(self.folder.name) / 'monitor.sqlite'

    def test_monitor_connect_keeps_five_seconds_by_default(self):
        db = monitor.connect(self.path)
        self.addCleanup(db.close)
        self.assertEqual(monitor.BUSY_TIMEOUT_MS, 5000)
        self.assertEqual(busy_timeout(db), 5000)

    def test_monitor_connect_takes_a_longer_wait(self):
        db = monitor.connect(self.path, busy_timeout_ms=30_000)
        self.addCleanup(db.close)
        self.assertEqual(busy_timeout(db), 30_000)

    def test_monitor_connect_refuses_an_invalid_wait(self):
        for value in (0, -1, 120_001, 5.0, '5000', None, True):
            with self.subTest(value=value), self.assertRaises(ValueError):
                monitor.connect(self.path, busy_timeout_ms=value)

    def test_discovery_connection_waits_thirty_seconds(self):
        app = service.AutomaticMonitor(self.path, Path(self.folder.name) / 'snapshot.json')
        self.assertEqual(service.DISCOVERY_BUSY_TIMEOUT_MS, 30_000)
        db = app.discovery_connect()
        self.addCleanup(db.close)
        self.assertEqual(busy_timeout(db), 30_000)
        # Same schema as monitor.connect: the cycle reads and writes the monitor tables.
        self.assertIsNotNone(db.execute("SELECT 1 FROM sqlite_master WHERE name='discovery_runs'").fetchone())

    def test_every_cycle_connection_uses_the_discovery_wait(self):
        tree = ast.parse(textwrap.dedent(inspect.getsource(service.AutomaticMonitor.run)))
        calls = [ast.unparse(node.func) for node in ast.walk(tree) if isinstance(node, ast.Call)]
        self.assertNotIn('monitor.connect', calls)
        self.assertNotIn('sqlite3.connect', calls)
        self.assertEqual(calls.count('self.discovery_connect'), 3)  # start-up load, metrics flush, each completed discovery

    def test_a_write_waits_for_a_lock_held_longer_than_its_old_limit(self):
        monitor.connect(self.path).close()
        holder = sqlite3.connect(self.path, isolation_level=None, check_same_thread=False)
        self.addCleanup(holder.close)
        holder.execute('BEGIN IMMEDIATE')
        released = threading.Timer(0.8, lambda: holder.execute('COMMIT'))
        released.start()
        self.addCleanup(released.join)
        short = monitor.connect(self.path, busy_timeout_ms=200)
        self.addCleanup(short.close)
        with self.assertRaises(sqlite3.OperationalError) as caught:
            monitor.add_source(short, 'MU', monitor.INDEXES['MU'].split('?')[0].rstrip('/') + '/busy-short')
        self.assertEqual(caught.exception.sqlite_errorcode, sqlite3.SQLITE_BUSY)
        app = service.AutomaticMonitor(self.path, Path(self.folder.name) / 'snapshot.json')
        db = app.discovery_connect()
        self.addCleanup(db.close)
        url = monitor.add_source(db, 'MU', monitor.INDEXES['MU'].split('?')[0].rstrip('/') + '/busy-waited')
        self.assertIsNotNone(db.execute('SELECT 1 FROM sources WHERE url=?', (url,)).fetchone())


class DiscoveryCycleUnderLockTests(unittest.TestCase):
    """The production failure end to end: another connection holds the write lock past five seconds while a discovery completes."""

    HOLD_SECONDS = monitor.BUSY_TIMEOUT_MS / 1000 + 0.7

    def setUp(self):
        self.stack = ExitStack()
        self.addCleanup(self.stack.close)
        folder = self.stack.enter_context(tempfile.TemporaryDirectory())
        self.app = service.AutomaticMonitor(Path(folder) / 'db.sqlite', Path(folder) / 'snapshot.json')
        self.app.tickers = ['MU']
        self.app.workers = 1
        self.app.pacing = service.off_hours.Pacing(env={'RESEARCH_OFF_HOURS_ENABLED': 'false'})
        self.pools = []

        def pool(*args, **kwargs):
            executor = ThreadPoolExecutor(*args, **kwargs)
            self.pools.append(executor)
            return executor
        self.stack.enter_context(patch.object(service, 'ThreadPoolExecutor', new=pool))
        self.stack.enter_context(patch.object(socket, 'create_connection', side_effect=AssertionError('network forbidden')))
        self.stack.enter_context(patch.object(monitor, 'fetch', side_effect=AssertionError('live fetch forbidden')))
        self.stack.enter_context(patch.object(self.app, 'persist_priority_source_coverage_if_due'))
        self.stack.enter_context(patch.object(self.app, 'begin_body_batch', return_value=None))
        self.stack.enter_context(patch.object(self.app, 'interval_for', return_value=60))

    def test_cycle_saves_its_discovery_after_a_long_foreign_write(self):
        holder = sqlite3.connect(self.app.db_path, isolation_level=None, check_same_thread=False)
        self.addCleanup(holder.close)
        held = threading.Event()
        released = []

        def release():
            holder.execute('COMMIT')
            released.append(time.monotonic())

        def collect(ticker, *_):
            if not held.is_set():
                holder.execute('BEGIN IMMEDIATE')  # e.g. a writer outside the shared db_lock
                held.set()
                timer = threading.Timer(self.HOLD_SECONDS, release)
                timer.start()
                self.addCleanup(timer.join)
            return ({'ticker': ticker, 'status': 'ok', 'route': 'primary', 'sourceUrl': monitor.INDEXES[ticker],
                     'candidates': 0, 'error': None}, {}, 7)
        self.stack.enter_context(patch.object(self.app, 'collect_discovery_timed', side_effect=collect))
        errors = []

        def run():
            try:
                self.app.run()
            except Exception as error:  # the old five-second wait raised SQLITE_BUSY here and run_supervised restarted
                errors.append(error)
        thread = threading.Thread(target=run)
        thread.start()

        def saved():
            with self.app.db_lock, monitor.connect(self.app.db_path) as db:
                return db.execute("SELECT count(*) FROM discovery_runs WHERE ticker='MU'").fetchone()[0]
        deadline = time.monotonic() + self.HOLD_SECONDS + 10
        while time.monotonic() < deadline and not errors and not saved():
            time.sleep(0.05)
        self.app.stop_event.set()
        thread.join(15)
        for executor in self.pools:
            executor.shutdown(wait=True, cancel_futures=True)
        self.assertFalse(thread.is_alive())
        self.assertEqual(errors, [])
        self.assertTrue(held.is_set())
        self.assertEqual(len(released), 1)
        self.assertGreaterEqual(saved(), 1)


if __name__ == '__main__':
    unittest.main()
