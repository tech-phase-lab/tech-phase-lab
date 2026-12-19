"""Dec 19 (owner: Research Notes showed nothing newer than Dec 16). The newsrooms added on Dec 18-19 were baselined on their first read,
so no release of theirs became a release event and the Research Note (which reads release events) had none; the article lane wrote
old rejected drafts again before new releases; and a newsroom failing beside a healthy SEC route left no log line."""
from contextlib import redirect_stdout
import io
from pathlib import Path
import sys
import tempfile
import unittest
from unittest import mock

sys.path.insert(0, str(Path(__file__).resolve().parents[1] / 'scripts/research'))
import monitor  # noqa: E402
import official_research as research  # noqa: E402
import research_note_article as article  # noqa: E402
import service  # noqa: E402

BODY = ('Super Micro Computer, Inc. today announced a new line of liquid-cooled rack scale systems for AI data centers. ' * 20).strip()
NEWS = 'https://ir.supermicro.com/news/news-details/2026/Supermicro-Launches-Liquid-Cooled-Racks/default.aspx'


class BackfillTests(unittest.TestCase):
    def setUp(self):
        self.tmp = tempfile.TemporaryDirectory()
        self.addCleanup(self.tmp.cleanup)
        self.path = Path(self.tmp.name) / 'db.sqlite'
        self.reference = article.datetime(2026, 12, 19, 6, tzinfo=article.timezone.utc)

    def add(self, db, ticker, url, title, published_on, event=False):
        sha = 'sha-' + url[-16:]
        db.execute('INSERT INTO sources(url,ticker,title,published_on,discovered_at,sha256,status) VALUES(?,?,?,?,?,?,?)',
                   (url, ticker, title, published_on, '2026-12-18T03:00:00+00:00', sha, 'new'))
        db.execute('INSERT INTO source_revisions(url,sha256,observed_at,extracted_text,extracted_chars) VALUES(?,?,?,?,?)',
                   (url, sha, '2026-12-18T03:00:00+00:00', BODY, len(BODY)))
        if event:
            db.execute('INSERT INTO release_events(url,ticker,detected_at) VALUES(?,?,?)', (url, ticker, '2026-12-18T03:00:00+00:00'))

    def test_a_baselined_recent_newsroom_release_becomes_a_note_source_but_nothing_else_does(self):
        with research.connect(self.path) as db:
            self.add(db, 'SMCI', NEWS, 'Supermicro Launches Liquid-Cooled Rack Scale Systems for AI Data Centers', '2026-12-17')
            # an SEC filing, an earnings release, an old release and an undated one stay baselined
            self.add(db, 'SMCI', 'https://www.sec.gov/Archives/edgar/data/1375365/000137536526000001/x.htm', 'Form 8-K', '2026-12-17')
            self.add(db, 'SMCI', 'https://ir.supermicro.com/news/news-details/2026/Supermicro-Announces-Q2-Results/default.aspx',
                     'Supermicro Announces Second Quarter Fiscal 2027 Financial Results', '2026-12-17')
            self.add(db, 'SMCI', 'https://ir.supermicro.com/news/news-details/2026/Supermicro-Old-Release/default.aspx',
                     'Supermicro Expands Manufacturing in Malaysia', '2026-12-01')
            self.add(db, 'SMCI', 'https://ir.supermicro.com/news/news-details/2026/Supermicro-Undated/default.aspx',
                     'Supermicro Expands Manufacturing in Taiwan', None)
            self.assertEqual(article.collected_releases(db, self.reference), [])
            self.assertEqual(article.backfill_note_events(db, self.reference), {'SMCI': 1})
            self.assertEqual(article.backfill_note_events(db, self.reference), {})  # once
            stats = {}
            waiting = []
            article.collected_releases(db, self.reference, stats, waiting)
            self.assertEqual(stats['SMCI']['rows'], 1)
            self.assertEqual(stats['SMCI']['afterWindow'], 1)
            [url] = [row[0] for row in db.execute('SELECT url FROM release_events')]
        self.assertEqual(url, NEWS)

    def test_a_release_that_already_has_its_event_is_left_alone(self):
        with research.connect(self.path) as db:
            self.add(db, 'SMCI', NEWS, 'Supermicro Launches Liquid-Cooled Rack Scale Systems', '2026-12-17', event=True)
            self.assertEqual(article.backfill_note_events(db, self.reference), {})
            self.assertEqual(db.execute('SELECT COUNT(*) FROM release_events').fetchone()[0], 1)


class FreshFirstTests(unittest.TestCase):
    def test_new_releases_of_the_last_three_days_come_before_older_ones_and_retries(self):
        reference = article.datetime(2026, 12, 19, 6, tzinfo=article.timezone.utc)
        with tempfile.TemporaryDirectory() as tmp, research.connect(Path(tmp) / 'db.sqlite') as db:
            article.schema(db)

            def source(note_id, published_on):
                return {'id': note_id, 'body': 'x', 'meta': {'publishedOn': published_on}}

            retry = source('ir-release-2238', '2026-12-18')
            db.execute("INSERT INTO research_note_articles(note_id,source_sha,state,checked_at,model) VALUES(?,?,?,?,?)",
                       (retry['id'], 'old', 'rejected', '2026-12-17T00:00:00+00:00', 'm'))
            sources = [retry, source('ir-release-10', '2026-12-05'), source('ir-release-11', '2026-12-17'),
                       source('ir-release-12', '2026-12-18'), {'id': 'curated', 'body': 'x', 'meta': None}]
            ordered = [s['id'] for s in article.prioritized(db, sources, reference)]
        self.assertEqual(ordered, ['ir-release-12', 'ir-release-11', 'ir-release-10', 'curated', 'ir-release-2238'])


class SourceStatusTests(unittest.TestCase):
    def test_each_source_outcome_is_logged_once_an_hour_per_company(self):
        clock = [0.0]
        lines = []
        log = service.SourceStatusLog(clock=lambda: clock[0], interval=3600, emit=lines.append)
        log.record('SMCI', [('primary', 'www.sec.gov', 'ok', 40), ('supplemental-parallel', 'ir.supermicro.com', 'timeout', 0)],
                   new_events=0, baselined=20, status='ok')
        log.record('SMCI', [('primary', 'www.sec.gov', 'cached', 40), ('supplemental-parallel', 'ir.supermicro.com', 'ok', 20)],
                   new_events=1, status='ok')
        self.assertEqual(log.emit_if_due(), 0)
        clock[0] = 3600
        self.assertEqual(log.emit_if_due(), 1)
        [line] = lines
        self.assertEqual(line['event'], 'discovery-source-status')
        self.assertEqual((line['ticker'], line['polls'], line['newEvents'], line['baselined']), ('SMCI', 2, 1, 20))
        self.assertEqual(line['sources']['supplemental-parallel@ir.supermicro.com'],
                         {'ok': 1, 'cached': 0, 'failed': 1, 'lastFailure': 'timeout', 'candidates': 20})
        self.assertEqual(log.emit_if_due(), 0)  # nothing more until the next hour

    def test_the_monitor_reports_a_newsroom_failure_beside_a_healthy_sec_route(self):
        sec = 'https://www.sec.gov/Archives/edgar/data/1375365/000137536526000001/x.htm'

        def transport(url, ticker):
            if 'supermicro' in url:
                raise TimeoutError('timed out')
            return b'{}', 'application/json'

        with mock.patch.object(monitor, 'discover_links', return_value={sec: {'title': 'Form 8-K'}}), \
                redirect_stdout(io.StringIO()):
            result, links = monitor.collect_discovery('SMCI', transport=transport, automatic=True)
        self.assertNotEqual(result['status'], 'degraded')
        outcomes = result['_sourceOutcomes']
        self.assertIn(('supplemental-parallel', 'ir.supermicro.com', 'timeout', 0), outcomes)
        self.assertEqual(outcomes[0][:3], ('primary', 'www.sec.gov', 'ok'))


if __name__ == '__main__':
    unittest.main()
