"""Dec 15 (owner approval): the Trade The News route also reads its US results lines, without ever listing a result twice.

The earlier query required "Reports", which only the foreign-issuer line has ("$TSM Reports Q3 (NT$) Net ..."). The US line
("$ORCL Oracle Q2 Adj EPS $1.47 v $1.48e; Rev $14.10B v $14.12Be") never matched, so release_consensus.py, which was written for
it, never received one. The query now reads both, and the owner's condition (「前みたいに決算結果に2つ並ぶとかになるのは絶対にやめて
ください」, and 「決算だけじゃなくて指標もだからね」) is kept at the source: a post without the company result header
("$TSM Reports Q3 ...") stays private acquisition evidence; indicator lines (no cashtag) included. It never becomes a signal event, so it
cannot become a result (x-result-), an original-language preview card, or a replayed event, and every screen that lists results
(決算の結果, home, ハイテク速報, the notebook) reads only those feeds. It only fills the estimate of the result another route published.

Synthetic posts only; no X request is made."""
from datetime import datetime, timedelta, timezone
import json
import os
from pathlib import Path
import sys
import tempfile
import unittest
from unittest.mock import patch

sys.path.insert(0, str(Path(__file__).resolve().parents[1] / 'scripts/research'))
import market_results as results  # noqa: E402
import monitor  # noqa: E402
import original_preview_news as preview  # noqa: E402
import release_consensus  # noqa: E402
import signals  # noqa: E402
import x_api  # noqa: E402
import x_replay  # noqa: E402

SOURCES = {s['id']: s for s in json.loads((Path(__file__).resolve().parents[1] / 'scripts/research/signal_sources.json').read_text())}
TTN = SOURCES['x-tradethenews']
WSE = SOURCES['x-wallstengine']
REFERENCE = datetime(2026, 12, 14, 21, 30, tzinfo=timezone.utc)
RELEASED = '2026-12-14T21:05:51.000Z'
# The result another route already published (production: x-result-8412, Wall St Engine, 21:05:51 UTC).
WSE_POST = ('$ORCL Oracle Q2 FY27 earnings highlights\nRevenue: $14.10B (Est $14.12B)\nAdjusted EPS: $1.47 (Est $1.48)\n'
            'Adjusted gross margin: 70.1%')
# Trade The News, US format: no "Reports". Each would have been admitted by the wider query.
TTN_US = [
    '$ORCL Oracle Q2 Adj EPS $1.47 v $1.48e; Rev $14.10B v $14.12Be',
    'Sees Q3 Rev +14-16% v +15.2%e $ORCL',
    '$ORCL Oracle Q2 earnings: Adj EPS $1.47 v $1.48e; quarterly results beat on cloud',
]
TTN_FOREIGN = '$TSM Reports Q4 (NT$) Net 763.1B v 746.3Be (v 452.3B y/y), Op 876.5B v 850.0Be, Rev 1.05T v 1.04Te'
# Owner, Dec 15: 「決算だけじゃなくて指標もだからね」. Indicator lines the wider query can match ("Q3" with "Rev" or "Reports"), and one
# written to pass the monitor's own indicator reader (market_results.projection(text, ['ECON'])) if it were ever a candidate.
TTN_INDICATORS = [
    'US Q3 GDP Third Estimate Q/Q Annualized: 4.3% v 4.3%e; Rev prior 3.8%',
    'Japan Reports Q3 GDP Q/Q -0.4% v -0.6%e; Annualized -1.8% v -2.5%e',
    'US Reports Q3 GDP 4.3% v 4.3%e; Core PCE Q/Q 2.9% v 2.9%e; Sees Q4 growth slowing',
    'NOVEMBER U.S. JOBS REPORT Reports Q4 hiring\nNONFARM PAYROLLS +64K, (Est. +50K)\nUNEMPLOYMENT RATE 4.6%, (Est. 4.5%)',
]
WSE_JOBS = 'NOVEMBER U.S. JOBS REPORT\nNONFARM PAYROLLS +64K, (Est. +50K)\nUNEMPLOYMENT RATE 4.6%, (Est. 4.5%)\nAVG. HOURLY EARNINGS YoY 3.5%, (Est. 3.6%)'


def payload(texts, account='Trade_The_News', first_id=9000):
    return {'data': [{'id': str(first_id + i), 'author_id': '1', 'text': text, 'created_at': RELEASED}
                     for i, text in enumerate(texts)],
            'includes': {'users': [{'id': '1', 'username': account}]}}


class TradeTheNewsQueryDec15(unittest.TestCase):
    def setUp(self):
        self.enterContext(patch.dict(sys.modules, {'signals': signals, 'monitor': monitor}))
        self.enterContext(patch.object(preview, 'signals', signals))
        self.enterContext(patch.dict(os.environ, {'RESEARCH_ORIGINAL_PREVIEW': '1'}))
        self.tmp = tempfile.TemporaryDirectory()
        self.addCleanup(self.tmp.cleanup)
        self.path = Path(self.tmp.name) / 'monitor.sqlite'
        with monitor.connect(self.path) as db:
            signals.schema(db)

    def count(self, sql, *args):
        with monitor.connect(self.path) as db:
            return db.execute(sql, args).fetchone()[0]

    def ingest(self, source, texts, account, first_id, observed):
        body = payload(texts, account, first_id)
        items = x_api.parse_response(source, body, source['tickers'])
        with monitor.connect(self.path) as db:
            signals.save_evidence(db, source, items, {'_acquired_posts': x_api.acquired_posts(source, body)}, observed)
        return items

    def publish_wse_result(self):
        # The other route's result, through the same pipeline as production: event, then market_results.run_once.
        url = 'https://x.com/wallstengine/status/8412'
        with monitor.connect(self.path) as db:
            db.execute('''INSERT INTO signal_events (id,source_id,url,sha,title,tickers_json,matches_json,event_kind,
                          published_at,observed_at,excerpt,diff,truncated) VALUES(8412,'x-wallstengine',?,'s8412',?,'["ORCL"]','{}','new',?,?,'','',0)''',
                       (url, WSE_POST[:500], RELEASED, '2026-12-14T21:06:15.910+00:00'))
            db.execute('INSERT INTO signal_documents VALUES(?,?,?,?,?,?,?)',
                       ('x-wallstengine', url, 's8412', WSE_POST[:500], WSE_POST, '2026-12-14T21:06:15.910+00:00', '2026-12-14T21:06:15.910+00:00'))
        results.run_once(self.path, list(SOURCES.values()), REFERENCE)
        with monitor.connect(self.path) as db:
            feed = results.public_feed(db, REFERENCE)
        self.assertEqual([(item['researchId'], item['ticker']) for item in feed], [('x-result-8412', 'ORCL')])

    def test_indicator_lines_are_never_candidates_and_an_existing_indicator_stays_single(self):
        self.assertIsNotNone(results.projection(TTN_INDICATORS[-1], ['ECON']), 'the reader would take it, so the gate must stop it')
        self.assertEqual(len(x_api.acquired_posts(TTN, payload(TTN_INDICATORS))), 4)
        self.assertEqual(x_api.parse_response(TTN, payload(TTN_INDICATORS), TTN['tickers']), [])
        # The same indicator from another route (Wall St Engine, as in production), published first.
        url = 'https://x.com/wallstengine/status/7001'
        with monitor.connect(self.path) as db:
            db.execute('''INSERT INTO signal_events (id,source_id,url,sha,title,tickers_json,matches_json,event_kind,
                          published_at,observed_at,excerpt,diff,truncated) VALUES(7001,'x-wallstengine',?,'s7001',?,'["ECON"]','{}','new',?,?,'','',0)''',
                       (url, WSE_JOBS[:500], RELEASED, '2026-12-14T21:06:00+00:00'))
            db.execute('INSERT INTO signal_documents VALUES(?,?,?,?,?,?,?)',
                       ('x-wallstengine', url, 's7001', WSE_JOBS[:500], WSE_JOBS, '2026-12-14T21:06:00+00:00', '2026-12-14T21:06:00+00:00'))
        results.run_once(self.path, list(SOURCES.values()), REFERENCE)
        self.assertEqual(self.count('SELECT count(*) FROM market_result_publications'), 1)
        events = self.count('SELECT count(*) FROM signal_events')
        self.ingest(TTN, TTN_INDICATORS, 'Trade_The_News', 9100, '2026-12-14T21:06:30.000+00:00')
        results.run_once(self.path, list(SOURCES.values()), REFERENCE + timedelta(minutes=1))
        with monitor.connect(self.path) as db:
            self.assertEqual(x_replay.replay_acquired(db, list(SOURCES.values()), TTN['tickers'], REFERENCE)['recovered'], 0)
            feed = results.public_feed(db, REFERENCE + timedelta(minutes=1))
            cards = [row['item']['sourceUrl'] for row in preview.candidates(db, REFERENCE, list(SOURCES.values()))]
            # The estimate reader takes only $TICKER posts, so an indicator line fills nothing either.
            self.assertEqual(release_consensus.x_posts(db, 'ECON', datetime(2026, 12, 14, 21, 5, tzinfo=timezone.utc)), [])
        self.assertEqual(self.count('SELECT count(*) FROM signal_events'), events)
        # One indicator result, so one row on the calendar and 速報 and one notification (both are made from published results only).
        self.assertEqual(self.count('SELECT count(*) FROM market_result_publications'), 1)
        self.assertEqual([(item['researchId'], item['kind']) for item in feed], [('x-result-7001', 'economic')])
        self.assertFalse([u for u in cards if '/Trade_The_News/' in u], cards)

    def test_the_query_is_the_approved_one_and_fits_the_limit(self):
        self.assertEqual(TTN['query'], 'from:Trade_The_News (Q1 OR Q2 OR Q3 OR Q4) (Reports OR EPS OR Rev OR Sees) -is:retweet -is:reply')
        self.assertLessEqual(len(TTN['query']), 512)
        self.assertEqual(TTN['candidateRequires'], r'^\s*\$[A-Z]{1,5}(?:\.[A-Z])?\s+Reports\b')
        self.assertTrue(TTN['streamExcluded'])
        # Only this route is gated; no other route changes what it admits.
        self.assertEqual([s['id'] for s in SOURCES.values() if s.get('candidateRequires')], ['x-tradethenews'])

    def test_a_us_line_is_kept_as_evidence_but_never_becomes_a_candidate(self):
        acquired = x_api.acquired_posts(TTN, payload(TTN_US))
        self.assertEqual(len(acquired), 3, 'the wider query keeps every post as private evidence')
        self.assertEqual(x_api.parse_response(TTN, payload(TTN_US), TTN['tickers']), [])
        # The foreign-issuer line, the only one the earlier query admitted, is read exactly as before.
        self.assertEqual(len(x_api.parse_response(TTN, payload([TTN_FOREIGN]), TTN['tickers'])), 1)
        # Other routes are untouched by the gate.
        self.assertTrue(x_api.candidate_allowed(WSE, 'anything at all'))

    def test_orcl_is_listed_once_after_the_trade_the_news_lines_arrive(self):
        self.publish_wse_result()
        events = self.count('SELECT count(*) FROM signal_events')
        self.assertEqual(self.ingest(TTN, TTN_US, 'Trade_The_News', 9000, '2026-12-14T21:06:40.000+00:00'), [])
        self.assertEqual(self.count("SELECT count(*) FROM signal_x_acquisition WHERE source_id='x-tradethenews'"), 3)
        self.assertEqual(self.count('SELECT count(*) FROM signal_events'), events, 'no new event, so no new result or article')
        # Results: the publication worker runs again and the parser is repaired later (replay): still one ORCL result.
        results.run_once(self.path, list(SOURCES.values()), REFERENCE)
        results.run_once(self.path, list(SOURCES.values()), REFERENCE + timedelta(minutes=5))
        with monitor.connect(self.path) as db:
            replayed = x_replay.replay_acquired(db, list(SOURCES.values()), TTN['tickers'], REFERENCE)
        self.assertEqual(replayed['recovered'], 0)
        self.assertEqual(self.count('SELECT count(*) FROM signal_events'), events)
        self.assertEqual(self.count('SELECT count(*) FROM market_result_publications'), 1)
        with monitor.connect(self.path) as db:
            for hours in (24, 24 * 7):
                feed = results.public_feed(db, REFERENCE, earnings_hours=hours)
                self.assertEqual([item['researchId'] for item in feed if item['ticker'] == 'ORCL'], ['x-result-8412'])
            # Home / news original-language previews: no Trade The News card either.
            names = [row['item']['sourceUrl'] for row in preview.candidates(db, REFERENCE, list(SOURCES.values()))]
        self.assertFalse([url for url in names if '/Trade_The_News/' in url], names)

    def test_a_us_line_only_fills_the_estimate_of_the_existing_result(self):
        with monitor.connect(self.path) as db:
            self.ingest(TTN, TTN_US[:1], 'Trade_The_News', 9000, '2026-12-14T21:06:40.000+00:00')
            flash = {'ticker': 'ORCL', 'publishedAt': '2026-12-14T21:05:00+00:00', 'period': 'Q2 FY2027',
                     'facts': [{'key': 'revenue', 'value': '$14.10B'}, {'key': 'adjusted-eps', 'value': '$1.47'},
                               {'key': 'operating-income', 'value': '$4.20B'}]}
            out = release_consensus.attach(db, flash)
        self.assertEqual([f['key'] for f in out['facts']], ['revenue', 'adjusted-eps', 'operating-income'], 'same result, same figures')
        self.assertEqual([(f.get('comparisons') or {}).get('consensus') for f in out['facts']], ['$14.12B', '$1.48', None])
        self.assertNotIn('trade', json.dumps(out).lower(), 'the post is never named or linked as a second source')


if __name__ == '__main__':
    unittest.main()
