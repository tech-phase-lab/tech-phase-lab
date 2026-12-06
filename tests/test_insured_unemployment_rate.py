"""Dec 6 (production): a PRO 経済指標の深掘り分析 titled UNEMPLOYMENT RATE said 「失業率1.1%」; November's unemployment rate is 4.0%.

Its source was Wall St Engine's weekly jobless claims post of Nov 19 (x.com/wallstengine/status/2123408832772571306), whose last line is
"Insured unemployment rate: 1.1% (unchanged)": the insured rate (continuing claims over covered employment), read as the unemployment rate.
"""
import hashlib
import json
import sqlite3
import sys
import tempfile
import unittest
from datetime import datetime, timezone
from pathlib import Path

sys.path.insert(0, str(Path(__file__).resolve().parents[1] / 'scripts/research'))
import deep_analysis  # noqa: E402
import market_results
import monitor
import signals

CLAIMS = ('US \U0001F1FA\U0001F1F8 INITIAL JOBLESS CLAIMS (WEEK ENDING NOV 14): 203K\n\nConsensus: 197K\nPrior: 202K\n'
          '4-week average: 197.75K\nInsured unemployment rate: 1.1% (unchanged)')
JOBS = 'US UNEMPLOYMENT RATE 4.0% (Est. 4.1%)'
NOW = datetime(2026, 12, 6, 12, 0, tzinfo=timezone.utc)


class InsuredRate(unittest.TestCase):
    def test_the_insured_rate_is_never_the_unemployment_rate(self):
        self.assertIsNone(market_results.projection(CLAIMS, ['ECON']))
        self.assertIsNone(market_results.projection('Insured Unemployment Rate 1.1%', ['ECON']))
        item = market_results.projection(JOBS, ['ECON'])
        self.assertEqual((item['period'], item['titleJa'], item['facts'][0]['value']), ('UNEMPLOYMENT RATE', '失業率：結果 4.0%', '4.0%'))


class StoredAnalysis(unittest.TestCase):
    def setUp(self):
        tmp = tempfile.TemporaryDirectory()
        self.addCleanup(tmp.cleanup)
        self.path = str(Path(tmp.name) / 'db.sqlite')
        with monitor.connect(self.path) as db:
            signals.schema(db)
            market_results.schema(db)
            deep_analysis.schema(db)

    def store(self, db, event_id, body, written_from):
        url = 'https://x.com/wallstengine/status/%d' % event_id
        sha = hashlib.sha256(body.encode()).hexdigest()
        db.execute('INSERT INTO signal_documents VALUES(?,?,?,?,?,?,?)', ('x-wallstengine', url, sha, 't', body, NOW.isoformat(), NOW.isoformat()))
        db.execute('INSERT INTO signal_events(id,source_id,url,sha,title,tickers_json,matches_json,event_kind,observed_at,excerpt,diff,truncated) '
                   'VALUES(?,?,?,?,?,?,?,?,?,?,?,?)', (event_id, 'x-wallstengine', url, sha, 't', '["ECON"]', '[]', 'post', NOW.isoformat(), '', '', 0))
        db.execute('INSERT INTO market_result_publications VALUES(?,?,?,?,?,?,?)', (event_id, 'x-wallstengine', url, sha, '{}', NOW.isoformat(), 1))
        payload = {'headline': {'ja': '失業率1.1%', 'en': 'Unemployment rate 1.1%'}, 'sections': [], 'points': []}
        db.execute('INSERT INTO deep_analyses(source_ref,kind,subject,source_sha,state,created_at,published_at,payload,source_url,source_title) '
                   'VALUES(?,?,?,?,?,?,?,?,?,?)', ('flash:%d' % event_id, 'indicator', written_from['period'], 'sha', 'done', NOW.isoformat(),
                                                    NOW.isoformat(), json.dumps(payload, ensure_ascii=False), url, written_from['titleEn']))

    def test_an_analysis_written_from_a_reading_the_parser_no_longer_gives_is_not_shown(self):
        # what the Nov 19 post was read as before the fix (the analysis's own source text)
        wrong = {'kind': 'economic', 'period': 'UNEMPLOYMENT RATE', 'titleEn': 'Unemployment rate: actual 1.1%',
                 'facts': [{'key': 'actual', 'ja': '結果', 'en': 'Actual', 'value': '1.1%'}]}
        with monitor.connect(self.path) as db:
            self.store(db, 5305, CLAIMS, wrong)
            self.store(db, 7036, JOBS, market_results.projection(JOBS, ['ECON']))
            shown = deep_analysis.member_view(db, reference=NOW, kind='indicator')
            self.assertEqual([item['subject'] for item in shown], ['UNEMPLOYMENT RATE'])
            self.assertEqual(len(shown), 1)
            self.assertFalse(deep_analysis.indicator_still_read(db, 'flash:5305', 'Unemployment rate: actual 1.1%'))
            # a reworded title with the same figures still stands; other figures do not
            self.assertTrue(deep_analysis.indicator_still_read(db, 'flash:7036', 'Unemployment rate 4.0%'))
            self.assertFalse(deep_analysis.indicator_still_read(db, 'flash:7036', 'Unemployment rate: actual 4.1%'))
            self.assertIsNone(deep_analysis.indicator_still_read(db, 'flash:999', 'x'), 'a post no longer stored keeps its analysis')
            self.assertIsNone(deep_analysis.indicator_still_read(db, 'source:abc', 'x'))
        with sqlite3.connect(self.path) as db:
            refs = [r[0] for r in db.execute("SELECT source_ref FROM deep_analyses WHERE state='done'")]
        self.assertEqual(sorted(refs), ['flash:5305', 'flash:7036'], 'nothing is deleted: the analysis is only not shown')


if __name__ == '__main__':
    unittest.main()
