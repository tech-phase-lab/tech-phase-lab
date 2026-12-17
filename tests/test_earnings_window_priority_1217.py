"""Dec 17 (MU fiscal Q1 2027): SEC accepted Micron's 8-K at 21:02:00, the monitor found it at 21:06:35 and the figures reached the site at
21:08:53. The discovery and body worker had waited in line for the shared database lock behind archive_economic_results (10.8 s),
body_candidates (4-12 s), check_signal_source (3-4 s), snapshot and the push reads, five to eight waiters deep; one body batch took 124 s.

While a company's results are due (off_hours.hot_tickers):
- the worker that finds the release and reads its body asks for the lock ahead of the ordinary queue (FairLock.urgent), and the ordinary
  waiters still get every fourth turn;
- a just-detected release of that company has its body read at once by a small query of its own, ahead of the 2,000-body backlog;
- the economic-results archive waits until the window has passed.
"""
import sys
import tempfile
import threading
import time
import unittest
from datetime import datetime, timezone
from pathlib import Path

ROOT = Path(__file__).resolve().parents[1]
sys.path.insert(0, str(ROOT / "scripts/research"))

import fair_lock  # noqa: E402
import monitor  # noqa: E402
import off_hours  # noqa: E402
import service  # noqa: E402

MU_CALL = {"id": "mu-fq1-2027-call", "kind": "earnings", "ticker": "MU", "phase": "call", "at": "2026-12-17T21:30:00.000Z"}
CPI = {"id": "cpi", "kind": "economic", "phase": "release", "at": "2026-12-17T21:30:00.000Z"}


def utc(*args):
    return datetime(*args, tzinfo=timezone.utc).timestamp()


def pacing(at, events=(MU_CALL, CPI)):
    return off_hours.Pacing(env={}, clock=lambda: at, events=list(events))


class HotWindow(unittest.TestCase):
    def test_from_ninety_minutes_before_the_call_to_an_hour_after(self):
        self.assertEqual(off_hours.hot_tickers(utc(2026, 12, 17, 19, 59), [MU_CALL, CPI]), frozenset())
        self.assertEqual(off_hours.hot_tickers(utc(2026, 12, 17, 20, 0), [MU_CALL, CPI]), {"MU"})
        self.assertEqual(off_hours.hot_tickers(utc(2026, 12, 17, 21, 2), [MU_CALL, CPI]), {"MU"}, "the release at 21:02")
        self.assertEqual(off_hours.hot_tickers(utc(2026, 12, 17, 22, 30), [MU_CALL, CPI]), {"MU"})
        self.assertEqual(off_hours.hot_tickers(utc(2026, 12, 17, 22, 31), [MU_CALL, CPI]), frozenset())
        self.assertEqual(pacing(utc(2026, 12, 17, 21, 2)).status()["hotEarningsTickers"], ["MU"])
        # the wider "earnings today" set is unchanged
        self.assertIn("MU", off_hours.earnings_tickers(utc(2026, 12, 17, 12, 0), [MU_CALL]))
        self.assertNotIn("MU", off_hours.hot_tickers(utc(2026, 12, 17, 12, 0), [MU_CALL]))


class UrgentLock(unittest.TestCase):
    def queue(self, lock, kinds):
        """Hold the lock, queue waiters of the given kinds in order, then release; return the order they were served."""
        served, threads = [], []
        lock.acquire()
        for i, kind in enumerate(kinds):
            def take(i=i, kind=kind):
                if kind == "urgent":
                    with lock.urgent():
                        served.append(f"{kind}{i}")
                else:
                    with lock:
                        served.append(f"{kind}{i}")
            t = threading.Thread(target=take)
            t.start()
            threads.append(t)
            deadline = time.monotonic() + 5
            while len(lock._waiters) + len(lock._urgent) < i + 1:
                if time.monotonic() > deadline:
                    raise AssertionError("waiter not queued")
                time.sleep(0.002)
        lock.release()
        for t in threads:
            t.join(5)
        return served

    def test_an_urgent_waiter_goes_ahead_of_the_ordinary_queue(self):
        lock = fair_lock.FairLock("test", log=lambda line: None)
        self.assertEqual(self.queue(lock, ["plain", "plain", "plain", "urgent"]), ["urgent3", "plain0", "plain1", "plain2"])

    def test_ordinary_waiters_still_get_every_fourth_turn(self):
        lock = fair_lock.FairLock("test", log=lambda line: None)
        served = self.queue(lock, ["plain", "urgent", "urgent", "urgent", "urgent", "urgent"])
        self.assertEqual(served, ["urgent1", "urgent2", "urgent3", "plain0", "urgent4", "urgent5"])

    def test_urgent_waiters_keep_their_own_order_and_the_lock_still_logs_slow_holds(self):
        lines = []
        clock = [0.0]
        lock = fair_lock.FairLock("db", log=lines.append, clock=lambda: clock[0])
        with lock.urgent():
            clock[0] = 4.0
        self.assertIn('"holder": "test_urgent_waiters_keep_their_own_order_and_the_lock_still_logs_slow_holds:', lines[0])
        lock2 = fair_lock.FairLock("test", log=lambda line: None)
        self.assertEqual(self.queue(lock2, ["urgent", "urgent", "plain"]), ["urgent0", "urgent1", "plain2"])

    def test_synthetic_contention_like_tonight(self):
        """Six ordinary holders take the lock again right after releasing it, each hold 40 ms (tonight: 3-12 s). An urgent waiter is
        served after the current hold; an ordinary one after the whole queue."""
        hold = 0.04
        lock = fair_lock.FairLock("test", log=lambda line: None)
        stop = threading.Event()

        def busy():
            while not stop.is_set():
                with lock:
                    time.sleep(hold)

        workers = [threading.Thread(target=busy) for _ in range(6)]
        for w in workers:
            w.start()
        try:
            time.sleep(0.3)
            waits = {"urgent": [], "plain": []}
            for _ in range(5):
                for kind in ("urgent", "plain"):
                    started = time.monotonic()
                    with (lock.urgent() if kind == "urgent" else lock):
                        waits[kind].append(time.monotonic() - started)
        finally:
            stop.set()
            for w in workers:
                w.join(5)
        urgent, plain = max(waits["urgent"]), sorted(waits["plain"])[len(waits["plain"]) // 2]
        self.assertLess(urgent, hold * 2.5, waits)        # one hold in progress, at most
        self.assertGreater(plain, hold * 4, waits)         # the whole ordinary queue
        print(f"synthetic contention: urgent max {urgent * 1000:.0f} ms, ordinary median {plain * 1000:.0f} ms (hold {hold * 1000:.0f} ms)")


class Service(unittest.TestCase):
    def setUp(self):
        self.temp = tempfile.TemporaryDirectory()
        self.addCleanup(self.temp.cleanup)
        self.app = service.AutomaticMonitor(Path(self.temp.name) / "a.sqlite", Path(self.temp.name) / "s.json")
        with monitor.connect(self.app.db_path) as db:
            for url, ticker, sha, detected, next_fetch in [
                ("https://www.sec.gov/Archives/edgar/data/723125/000072312526000042/mu-20261217.htm", "MU", None, "2026-12-17T21:06:35+00:00", None),
                ("https://investors.micron.com/news/press-release/2026/old/default.aspx", "MU", None, "2026-12-17T17:00:00+00:00", None),  # 4 h old
                ("https://www.sec.gov/Archives/edgar/data/723125/000072312526000041/x.htm", "MU", "done", "2026-12-17T21:05:00+00:00", None),  # read
                ("https://www.sec.gov/Archives/edgar/data/723125/000072312526000040/y.htm", "MU", None, "2026-12-17T21:05:30+00:00", "2026-12-17T21:20:00+00:00"),  # retry wait
                ("https://www.sec.gov/Archives/edgar/data/1045810/000104581026000099/n.htm", "NVDA", None, "2026-12-17T21:06:00+00:00", None),  # not due
            ]:
                db.execute("INSERT INTO sources(url,ticker,discovered_at,sha256,next_fetch_at) VALUES(?,?,?,?,?)",
                           (url, ticker, detected, sha, next_fetch))
                db.execute("INSERT INTO release_events(url,ticker,detected_at) VALUES(?,?,?)", (url, ticker, detected))

    def test_the_release_just_found_is_read_ahead_of_the_backlog(self):
        now = datetime(2026, 12, 17, 21, 6, 40, tzinfo=timezone.utc)
        rows = self.app.earnings_body_rows({"MU"}, now=now)
        self.assertEqual([row["url"] for row in rows], ["https://www.sec.gov/Archives/edgar/data/723125/000072312526000042/mu-20261217.htm"])
        self.assertEqual(rows[0]["release_detected_at"], "2026-12-17T21:06:35+00:00")
        self.assertEqual(self.app.earnings_body_rows({"MU"}, excluded_urls={rows[0]["url"]}, now=now), [])
        self.assertEqual(self.app.earnings_body_rows(frozenset(), now=now), [])
        # the same row shape as the ordinary batch (SELECT s.*, e.detected_at AS release_detected_at)
        with monitor.connect(self.app.db_path) as db:
            columns = {c[1] for c in db.execute("PRAGMA table_info(sources)")}
        self.assertEqual(set(rows[0].keys()), columns | {"release_detected_at"})

    def test_the_worker_asks_urgently_only_while_results_are_due(self):
        self.app.pacing = pacing(utc(2026, 12, 17, 21, 2))
        self.assertEqual(self.app.hot_tickers(), {"MU"})
        self.assertIsInstance(self.app.loop_lock(), fair_lock._Urgent)
        self.app.pacing = pacing(utc(2026, 12, 17, 15, 0))
        self.assertEqual(self.app.hot_tickers(), frozenset())
        self.assertIs(self.app.loop_lock(), self.app.db_lock)

    def test_the_economic_archive_waits_while_results_are_due(self):
        self.app.pacing = pacing(utc(2026, 12, 17, 21, 2))
        source = Path(service.__file__).read_text()
        self.assertIn('>= 300 and not self.hot_tickers():', source)
        self.assertTrue(self.app.hot_tickers())


if __name__ == "__main__":
    unittest.main()
