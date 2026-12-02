"""TSMC's monthly revenue card (owner, Dec 2, earnings-card-1202): read from the report's own table, kept apart from the quarterly results
so the deep-analysis delay alert never fires for it."""
import json
import sqlite3
import sys
import tempfile
import unittest
from datetime import datetime, timedelta, timezone
from pathlib import Path
from unittest.mock import patch

sys.path.insert(0, str(Path(__file__).resolve().parents[1] / 'scripts/research'))
import deep_analysis  # noqa: E402
import monitor  # noqa: E402
import monthly_revenue  # noqa: E402
import release_watch  # noqa: E402
import web_push  # noqa: E402

TEXT = (Path(__file__).parent / 'fixtures' / 'tsmc-revenue-2026-10.txt').read_text()
URL = 'https://www.sec.gov/Archives/edgar/data/1046179/000104617926000796/tsm-revenue20261110.htm'
ENV = {'OPENAI_API_KEY': 'sk-test-' + 'x' * 30, 'RESEARCH_DEEP_MODEL': 'gpt-6-astra'}


class MonthlyRevenue(unittest.TestCase):
    def test_the_october_2026_report(self):
        parsed = monthly_revenue.parse(TEXT)
        self.assertEqual(parsed['period'], '2026-10')
        self.assertEqual([f[:3] for f in parsed['facts']], [('revenue', 'NT$586.89B', 'NT$367.473B'), ('revenue-mom', '+14.7%', None),
                                                            ('revenue-ytd', 'NT$4485.617B', 'NT$3130.437B')])
        self.assertEqual((parsed['facts'][0][4], parsed['facts'][2][4]), ('+59.7%', '+43.3%'))

    def test_a_change_that_does_not_match_its_figures_is_not_published(self):
        with self.assertRaises(ValueError):
            monthly_revenue.parse(' '.join(TEXT.split()).replace('586,890 511,857 14.7', '586,890 511,857 24.7'))
        with self.assertRaises(ValueError):
            monthly_revenue.parse('TSMC Third Quarter Earnings')

    def stored(self, path):
        with monitor.connect(path) as db:
            columns = {r[1]: r for r in db.execute('PRAGMA table_info(sources)')}
            row = {'url': URL, 'ticker': 'TSM', 'sha256': 'h', 'status': 'new', 'discovered_at': '2026-11-10T08:31:00+00:00'}
            for name, info in columns.items():  # any other NOT NULL column of the monitor's schema gets a plain value
                if info[3] and info[4] is None and name not in row:
                    row[name] = 0 if 'INT' in (info[2] or '').upper() else 'x'
            db.execute('INSERT INTO sources(%s) VALUES(%s)' % (','.join(row), ','.join('?' for _ in row)), tuple(row.values()))
            rev = {r[1]: r for r in db.execute('PRAGMA table_info(source_revisions)')}
            vals = {'url': URL, 'sha256': 'h', 'extracted_text': TEXT}
            for name, info in rev.items():
                if info[3] and info[4] is None and name not in vals:
                    vals[name] = 0 if 'INT' in (info[2] or '').upper() else 'x'
            db.execute('INSERT INTO source_revisions(%s) VALUES(%s)' % (','.join(vals), ','.join('?' for _ in vals)), tuple(vals.values()))

    def test_published_as_its_own_card_and_never_as_a_results_release(self):
        with tempfile.TemporaryDirectory() as folder:
            path = str(Path(folder) / 'm.sqlite3')
            self.stored(path)
            reference = datetime(2026, 11, 10, 9, 0, tzinfo=timezone.utc)
            self.assertEqual(monthly_revenue.run_once(path, reference), 1)
            self.assertEqual(monthly_revenue.run_once(path, reference), 0, 'the same report once')
            with monitor.connect(path) as db:
                items = monthly_revenue.public_feed(db, '2026-11-01T00:00:00+00:00')
                self.assertEqual([(i['researchId'][:11], i['kind'], i['period']) for i in items], [('ir-monthly-', 'earnings', '2026-10')])
                self.assertIsNone(db.execute("SELECT 1 FROM sqlite_master WHERE name='issuer_result_publications'").fetchone())
                # the deep-analysis delay alert (roster_silent: a roster company with a results release and no analysis by the next
                # morning) reads the results releases only: nothing for TSMC the next morning, or later
                deep_analysis.schema(db)
                with patch.object(release_watch, 'load_schedule', return_value=[]):
                    for hours in (12, 30):
                        late = deep_analysis.roster_silent(db, (reference + timedelta(hours=hours)).timestamp(), ENV)
                        self.assertEqual([i for i in late if i['subject'] == 'TSM'], [])
                # control: the same report stored as a results release would raise it (so the check above is meaningful)
                import issuer_result_flash
                issuer_result_flash.schema(db)
                db.execute("INSERT INTO issuer_result_publications VALUES('k','TSM',?,'2026-10','{}','2026-11-10T08:31:00+00:00','2026-11-10T08:31:00+00:00',0,'v')", (URL,))
                with patch.object(release_watch, 'load_schedule', return_value=[]):
                    late = deep_analysis.roster_silent(db, (reference + timedelta(hours=30)).timestamp(), ENV)
                self.assertEqual([i['subject'] for i in late], ['TSM'])
            # and no results alert to phones
            self.assertIsNone(web_push.normalize_result(items[0]))


if __name__ == '__main__':
    unittest.main()
