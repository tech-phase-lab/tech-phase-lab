"""Dec 1: Nov 30 15:17 UTC, right after a deploy, the brief-generator thread raised "database is locked" (SQLITE_BUSY) while it
recovered interrupted jobs, and stayed dead until the next restart with nothing on /health. Every long-running monitor thread is now
supervised: a failure is logged (code only), backed off and restarted, and a dead or repeatedly failing thread is a health issue."""
import json
import sqlite3
import sys
import tempfile
import threading
import unittest
from pathlib import Path
from unittest.mock import patch

sys.path.insert(0, str(Path(__file__).resolve().parents[1] / 'scripts/research'))
import thread_supervisor as ts


class FakeStop:
    """A stop event whose wait() returns at once (no real back-off sleep) and records the delays asked for."""
    def __init__(self, stop_after=None):
        self.waits, self.flag, self.stop_after = [], False, stop_after

    def is_set(self):
        return self.flag

    def wait(self, seconds):
        self.waits.append(seconds)
        if self.stop_after is not None and len(self.waits) >= self.stop_after:
            self.flag = True
        return self.flag


class SupervisorTests(unittest.TestCase):
    def make(self, stop, clock=None):
        lines = []
        sup = ts.Supervisor(stop, detail=lambda exc: 'sqlite=SQLITE_BUSY' if isinstance(exc, sqlite3.OperationalError) else '',
                            clock=clock or (lambda: 1_796_000_000.0), log=lines.append)
        return sup, lines

    def test_a_locked_database_at_start_is_retried_and_the_thread_keeps_working(self):
        stop = FakeStop()
        sup, lines = self.make(stop)
        calls = []

        def generation():
            calls.append(1)
            if len(calls) == 1:
                raise sqlite3.OperationalError('database is locked')   # the 11/30 15:17 failure
            stop.flag = True   # the second run works until the service stops

        worker = sup.thread('brief-generator', generation)
        worker.start(); worker.join(5)
        self.assertEqual(len(calls), 2)
        self.assertEqual(stop.waits, [2])
        entry = sup.status()['brief-generator']
        self.assertEqual((entry['state'], entry['restarts'], entry['lastError'], entry['lastErrorDetail']),
                         ('ended', 1, 'OperationalError', 'sqlite=SQLITE_BUSY'))
        line = json.loads(lines[0])
        self.assertEqual(line, {'event': 'thread-restart', 'thread': 'brief-generator', 'error': 'OperationalError',
                                'detail': 'sqlite=SQLITE_BUSY', 'failures': 1, 'backoffSeconds': 2})
        self.assertNotIn('locked', lines[0])   # never the message

    def test_the_back_off_doubles_up_to_five_minutes(self):
        self.assertEqual([ts.backoff_seconds(n) for n in range(1, 11)], [2, 4, 8, 16, 32, 64, 128, 256, 300, 300])

    def test_a_thread_that_keeps_failing_is_a_health_issue(self):
        stop = FakeStop(stop_after=4)
        sup, _ = self.make(stop)

        def broken():
            raise RuntimeError('boom')

        worker = sup.thread('release-watch', broken)
        worker.start(); worker.join(5)
        self.assertEqual(stop.waits, [2, 4, 8, 16])
        self.assertEqual(sup.state['release-watch']['consecutiveFailures'], 4)
        # Stopped now; while it was restarting (alive, between runs) the summary named it.
        status = {'release-watch': {**sup.state['release-watch'], 'state': 'restarting', 'alive': True}}
        self.assertEqual(sup.summary(status)['failing'], ['release-watch'])
        self.assertEqual(sup.issues(status), ['worker-thread-failing'])

    def test_a_long_healthy_run_resets_the_failure_count(self):
        now = [1_796_000_000.0]
        stop = FakeStop()
        sup, lines = self.make(stop, clock=lambda: now[0])
        runs = []

        def flaky():
            runs.append(1)
            if len(runs) <= 2:
                raise RuntimeError('x')
            if len(runs) == 3:
                now[0] += ts.STABLE_RUN_SECONDS   # ran well for ten minutes, then failed once
                raise RuntimeError('x')
            stop.flag = True

        worker = sup.thread('web-push-pilot', flaky)
        worker.start(); worker.join(5)
        self.assertEqual([json.loads(line)['failures'] for line in lines], [1, 2, 1])

    def test_a_target_that_returns_is_not_restarted(self):
        stop = FakeStop()
        sup, lines = self.make(stop)
        worker = sup.thread('note-translation', lambda: None)   # not configured: returns at once
        worker.start(); worker.join(5)
        self.assertEqual((sup.status()['note-translation']['state'], stop.waits, lines), ('ended', [], []))
        self.assertEqual(sup.issues(), [])

    def test_one_shot_work_is_never_run_twice(self):
        stop = FakeStop()
        sup, lines = self.make(stop)
        calls = []

        def trial():
            calls.append(1)
            raise RuntimeError('x')

        worker = sup.thread('x-receive-only-trial', trial, restart=False)
        worker.start(); worker.join(5)
        self.assertEqual((len(calls), stop.waits), (1, []))
        self.assertEqual(sup.summary()['failed'], ['x-receive-only-trial'])
        self.assertEqual(json.loads(lines[0])['event'], 'thread-failed')

    def test_a_thread_killed_by_a_base_exception_shows_as_dead(self):
        stop = FakeStop()
        sup, lines = self.make(stop)

        def exits():
            raise SystemExit(1)

        worker = sup.thread('database-backup', exits)
        with patch.object(threading, 'excepthook', lambda args: None):
            worker.start(); worker.join(5)
        self.assertEqual(sup.status()['database-backup']['state'], 'dead')
        self.assertEqual(sup.summary()['dead'], ['database-backup'])
        self.assertIn('worker-thread-dead', sup.issues())

    def test_a_thread_not_started_yet_is_not_dead(self):
        sup, _ = self.make(FakeStop())
        sup.thread('compare-values', lambda: None)
        self.assertEqual(sup.status()['compare-values']['state'], 'created')
        self.assertEqual(sup.issues(), [])

    def test_start_all_starts_every_registered_thread_once_and_join_all_waits_for_them(self):
        stop = threading.Event()
        sup, _ = self.make(stop)
        ran = []
        for name in ('a', 'b', 'c'):
            sup.thread(name, lambda name=name: ran.append(name) or stop.wait(5))
        self.assertEqual(sup.start_all(), ['a', 'b', 'c'])
        self.assertEqual(sup.start_all(), [])   # a second call starts nothing twice
        stop.set()
        self.assertEqual(sup.join_all({'a': 5}, default=5), [])
        self.assertEqual(sorted(ran), ['a', 'b', 'c'])

    def test_dec_7_a_thread_left_unstarted_after_start_all_is_a_health_issue(self):
        """Dec 7: feed-watchdog sat in "created" (alive false) on /health with FEED_WATCHDOG=true and nothing flagged it."""
        stop = threading.Event()
        sup, _ = self.make(stop)
        sup.thread('started', lambda: stop.wait(5))
        sup.start_all()
        sup.thread('feed-watchdog', lambda: None)   # created after the service started its threads, never started
        status = sup.status()
        self.assertEqual(status['feed-watchdog']['state'], 'not-started')
        self.assertIn('worker-thread-not-started', sup.issues(status))
        self.assertEqual(sup.summary(status)['notStarted'], ['feed-watchdog'])
        stop.set()
        sup.join_all(default=5)


class ServiceWiringTests(unittest.TestCase):
    def started_names(self, env):
        """Thread names AutomaticMonitor.start() starts (Thread.start patched: nothing runs)."""
        import service
        with tempfile.TemporaryDirectory() as folder, patch.dict('os.environ', env):
            app = service.AutomaticMonitor(Path(folder) / 'monitor.sqlite', Path(folder) / 'snapshot.json')
            started = []
            with patch.object(threading.Thread, 'start', lambda thread: started.append(thread.name)):
                app.start()
            return app, started

    def test_dec_7_every_created_worker_thread_is_started(self):
        """Dec 7 (PR #1228's feed watchdog was created but never started): whatever threads the registry holds, with the optional
        ones switched on too, start() starts each exactly once. A thread added to __init__ cannot be left out again."""
        for env in ({'FEED_WATCHDOG': 'true'},
                    {'FEED_WATCHDOG': 'true', 'X_FILTERED_STREAM_ENABLED': 'true'}):
            with self.subTest(env=sorted(env)):
                app, started = self.started_names(env)
                registry = list(app.supervisor.threads)
                self.assertIn('feed-watchdog', registry)
                self.assertCountEqual(started, registry)
                self.assertEqual(len(started), len(set(started)))
                for attribute, value in vars(app).items():   # every *_thread attribute is in the registry
                    if attribute.endswith('_thread') and isinstance(value, threading.Thread):
                        self.assertIs(app.supervisor.threads.get(value.name), value, attribute)
                    if attribute.endswith('_threads') and isinstance(value, list):
                        for worker in value:
                            self.assertIs(app.supervisor.threads.get(worker.name), worker, attribute)

    def test_dec_7_the_feed_watchdog_runs_when_switched_on_and_stop_joins_it(self):
        import service
        with tempfile.TemporaryDirectory() as folder, patch.dict('os.environ', {'FEED_WATCHDOG': 'true'}):
            app = service.AutomaticMonitor(Path(folder) / 'monitor.sqlite', Path(folder) / 'snapshot.json')
            entered = threading.Event()
            def watchdog():
                entered.set()
                app.stop_event.wait(30)
            with patch.object(app.supervisor, 'start_all', lambda: app.feed_watchdog_thread.start()), \
                    patch.object(app, 'run_feed_watchdog', watchdog):
                # Only the watchdog is started here; the real start_all is covered above.
                app.feed_watchdog_thread = app.supervisor.thread('feed-watchdog', app.run_feed_watchdog)
                app.start()
                self.assertTrue(entered.wait(5))
                state = app.public_state()['workerThreads']['threads']['feed-watchdog']
                self.assertEqual((state['state'], state['alive']), ('running', True))
                app.stop()
            self.assertFalse(app.feed_watchdog_thread.is_alive())
    def test_every_monitor_thread_is_supervised_and_on_health(self):
        import service
        with tempfile.TemporaryDirectory() as folder:
            app = service.AutomaticMonitor(Path(folder) / 'monitor.sqlite', Path(folder) / 'snapshot.json')
            names = set(app.supervisor.threads)
            for expected in ('brief-generator', 'research-monitor', 'database-backup', 'web-push-pilot', 'incident-watch',
                             'research-signals', 'headline-translation-0'):
                self.assertIn(expected, names)
            self.assertIs(app.supervisor.threads['brief-generator'], app.generation_thread)
            state = app.public_state()
            self.assertEqual(state['workerThreads']['total'], len(names))
            self.assertNotIn('worker-thread-dead', state['health']['issues'])
            # A dead brief-generator turns /health degraded with its own issue.
            with app.supervisor.lock:
                app.supervisor.state['brief-generator']['state'] = 'running'
            with patch.object(app.generation_thread, 'is_alive', return_value=False), \
                    patch.object(type(app.generation_thread), 'ident', new=12345):
                degraded = app.public_state()
            self.assertIn('worker-thread-dead', degraded['health']['issues'])
            self.assertEqual(degraded['health']['status'], 'degraded')
            self.assertEqual(degraded['workerThreads']['dead'], ['brief-generator'])

    def test_the_owner_alert_has_words_for_both_issues(self):
        import incident_delivery
        for code in ('worker-thread-dead', 'worker-thread-failing', 'worker-thread-not-started'):
            message = incident_delivery.push_message({'errorCode': code, 'transition': 'opened', 'key': 'k'})
            self.assertNotEqual(message['title'], '🚨 監視で異常を検知しました')


if __name__ == '__main__':
    unittest.main()
