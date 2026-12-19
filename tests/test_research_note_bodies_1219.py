"""Dec 19 (#1594 live at 04:09 UTC): OpenAI's 13 releases still had no body (their feed teasers, already extracted, ranked as routine
rechecks behind the general backlog), and MACRO-FED's 3 backfilled releases had none either (every federalreserve.gov page failed the
article title check, and waits recorded under the old verification rule parked the host)."""
import hashlib
from datetime import datetime, timezone
from pathlib import Path
import sys
import tempfile
import unittest
from unittest import mock

sys.path.insert(0, str(Path(__file__).resolve().parents[1] / 'scripts/research'))
import monitor  # noqa: E402
import service  # noqa: E402

FED = 'https://www.federalreserve.gov/newsevents/pressreleases/monetary20261209a.htm'
OAI = 'https://openai.com/index/introducing-gpt-live-1-2'
FED_PAGE = (f'<!doctype html><html><head><title>Federal Reserve Board - Federal Reserve issues FOMC statement</title>'
            f'<link rel="canonical" href="{FED}"></head><body><h1>Board of Governors of the Federal Reserve System</h1>'
            '<div id="article"><p>' + 'Recent indicators suggest that economic activity has continued to expand at a solid pace. ' * 20 +
            '</p></div></body></html>').encode()


class FedPageTests(unittest.TestCase):
    def test_a_federal_reserve_page_is_identified_by_its_canonical_address_not_by_the_listed_title(self):
        row = {'url': FED, 'ticker': 'MACRO-FED', 'title': 'Federal Reserve issues FOMC statement', 'content_type': None,
               'sha256': None, 'extracted_text': None, 'extracted_chars': None, 'response_etag': None, 'response_last_modified': None}
        result = monitor.collect_source(row, transport=lambda url, ticker, *a, **k: (FED_PAGE, 'text/html'))
        self.assertIn('economic activity has continued to expand', result['extractedText'])
        # another host keeps the strict title check
        self.assertNotIn('openai.com', monitor.TITLE_UNCHECKED_ARTICLE_HOSTS)


class VerificationReleaseTests(unittest.TestCase):
    def test_waits_recorded_under_the_old_verification_rule_are_released_once(self):
        with tempfile.TemporaryDirectory() as tmp, monitor.connect(Path(tmp) / 'db.sqlite') as db:
            monitor.add_source(db, 'MACRO-FED', FED, published_on='2026-12-09', title='Federal Reserve issues FOMC statement')
            db.execute("UPDATE sources SET error='verification-page',next_fetch_at='2026-12-22T00:00:00+00:00',"
                       "checked_at='2026-12-19T03:00:00+00:00' WHERE url=?", (FED,))
            db.execute("INSERT INTO body_host_backoff(host,failures,error,retry_at,updated_at) VALUES"
                       "('www.federalreserve.gov',1,'verification-page','2026-12-22T00:00:00+00:00','2026-12-19T03:00:00+00:00'),"
                       "('example.com',1,'verification-page','2026-12-22T00:00:00+00:00','2026-12-19T05:00:00+00:00'),"
                       "('ir.example.com',1,'http-403','2026-12-22T00:00:00+00:00','2026-12-19T03:00:00+00:00')")
            db.commit()
            self.assertEqual(monitor.release_verification_backoffs(db), (1, 1))
            self.assertEqual(monitor.release_verification_backoffs(db), (0, 0))
            self.assertEqual(sorted(r[0] for r in db.execute('SELECT host FROM body_host_backoff')), ['example.com', 'ir.example.com'])
            self.assertIsNone(db.execute('SELECT next_fetch_at FROM sources WHERE url=?', (FED,)).fetchone()[0])


class NoteBodyLaneTests(unittest.TestCase):
    def test_note_sources_without_a_full_body_are_chosen_newest_first_one_per_host(self):
        teaser = 'A new voice model that can listen, speak, and see, all at the same time. ' * 3
        with tempfile.TemporaryDirectory() as tmp:
            path = Path(tmp) / 'db.sqlite'
            with monitor.connect(path) as db:
                monitor.add_source(db, 'OPENAI', OAI, published_on='2026-12-18', title='Introducing GPT-Live-1.2')
                monitor.add_source(db, 'OPENAI', OAI + '-b', published_on='2026-12-17', title='Second post')
                monitor.add_source(db, 'MACRO-FED', FED, published_on='2026-12-09', title='Federal Reserve issues FOMC statement')
                monitor.add_source(db, 'AAPL', 'https://www.apple.com/newsroom/2026/12/x/', published_on='2026-12-18', title='Apple')
                row = db.execute('SELECT * FROM sources WHERE url=?', (OAI,)).fetchone()
                monitor.save_source_check(db, row, {'sha256': hashlib.sha256(teaser.encode()).hexdigest(), 'contentType': 'text/html',
                                                    'contentBytes': len(teaser), 'extractedText': teaser, 'extractedChars': len(teaser)})
                db.execute('UPDATE sources SET next_fetch_at=NULL')
                for url, ticker, at in ((OAI, 'OPENAI', '2026-12-19T01:00:00+00:00'), (OAI + '-b', 'OPENAI', '2026-12-19T00:00:00+00:00'),
                                        (FED, 'MACRO-FED', '2026-12-19T04:11:00+00:00'),
                                        ('https://www.apple.com/newsroom/2026/12/x/', 'AAPL', '2026-12-19T04:12:00+00:00')):
                    db.execute('INSERT INTO release_events(url,ticker,detected_at) VALUES(?,?,?)', (url, ticker, at))
                db.commit()
            owner = mock.MagicMock()
            owner.db_path = path
            owner.read_only_connection = lambda: service.AutomaticMonitor.read_only_connection(owner)
            now = datetime(2026, 12, 19, 4, 30, tzinfo=timezone.utc)
            rows = service.AutomaticMonitor.note_body_rows(owner, now=now)
            # scope "notes" only (not AAPL), the teaser counts as no body, one page per host
            self.assertEqual([r['url'] for r in rows], [FED, OAI])
            self.assertEqual([r['url'] for r in service.AutomaticMonitor.note_body_rows(owner, excluded_urls={FED}, now=now)],
                             [OAI])


if __name__ == '__main__':
    unittest.main()
