"""Stocks opened without a logo tile (scripts/research/logo_requests.py; owner, Dec 6)."""
import sys
import tempfile
import unittest
from pathlib import Path

sys.path.insert(0, str(Path(__file__).resolve().parents[1] / 'scripts' / 'research'))
import logo_requests as lr  # noqa: E402


class LogoRequestsTest(unittest.TestCase):
    def setUp(self):
        self.dir = tempfile.TemporaryDirectory()
        self.db = lr.connect(lr.path_for(Path(self.dir.name) / 'monitor.sqlite'))

    def tearDown(self):
        self.db.close()
        self.dir.cleanup()

    def test_kept_beside_the_monitor_database(self):
        self.assertEqual(lr.path_for('/data/monitor.sqlite'), Path('/data/logo-requests.sqlite'))

    def test_want_and_list_most_asked_first(self):
        self.assertEqual(lr.want(self.db, {'tickers': ['zzzq']}, now=1000), 1)
        lr.want(self.db, {'tickers': ['AAAB', 'ZZZQ']}, now=1001)
        self.assertEqual(lr.listed(self.db, now=1002), ['ZZZQ', 'AAAB'])

    def test_invalid_requests_are_refused(self):
        for payload in ({}, {'tickers': []}, {'tickers': ['bad ticker!']}, {'tickers': ['A'] * 11}, []):
            with self.assertRaises(ValueError):
                lr.want(self.db, payload, now=1000)

    def test_old_requests_are_dropped(self):
        lr.want(self.db, {'tickers': ['OLDT']}, now=1000)
        later = 1000 + lr.KEEP_SECONDS + 1
        self.assertEqual(lr.listed(self.db, now=later), [])
        lr.want(self.db, {'tickers': ['NEWT']}, now=later)
        self.assertEqual(self.db.execute('SELECT ticker FROM wanted').fetchall(), [('NEWT',)])


if __name__ == '__main__':
    unittest.main()
