"""Dec 19 (second round, owner: the newest Research Notes still dated Dec 16). After #1593 the article lane logged nothing for 30 minutes
(it was idle: the 02:59 status said pending 0), the lane had spent most of its daily cap on retries of older rejections, OpenAI's posts
were kept as their 200-character feed teasers (no page read), every federalreserve.gov page was refused as a verification page, and the
body selection held the shared lock 4-6 s per batch."""
from contextlib import redirect_stdout
from datetime import datetime, timezone
import io
import json
from pathlib import Path
import sys
import tempfile
import unittest
from unittest import mock

sys.path.insert(0, str(Path(__file__).resolve().parents[1] / 'scripts/research'))
sys.path.insert(0, str(Path(__file__).resolve().parent))
import monitor  # noqa: E402
import official_research as research  # noqa: E402
import research_note_article as article  # noqa: E402
from test_research_note_article import ENV as NOTE_ENV, REPLY, BODY, reply  # noqa: E402
from test_official_research import NOW  # noqa: E402

ENV = {**NOTE_ENV, 'OFFICIAL_HEADLINE_TRANSLATION_DAILY_LIMIT': '600'}


class BudgetShareTests(unittest.TestCase):
    def test_fresh_releases_keep_a_quarter_of_the_cap_and_retries_use_at_most_a_quarter(self):
        cap = article.daily_cap(600)
        self.assertEqual(cap, 200)
        self.assertEqual((article.fresh_reserve(600), article.retry_cap(600), article.retry_cap(3)), (50, 50, 2))
        self.assertIsNone(article.budget_block('fresh', 300, 199, 50, 600))
        self.assertEqual(article.budget_block('fresh', 300, 200, 0, 600), 'cap')
        self.assertEqual(article.budget_block('fresh', 600, 10, 0, 600), 'shared')
        self.assertIsNone(article.budget_block('first', 300, 149, 0, 600))
        self.assertEqual(article.budget_block('first', 300, 150, 0, 600), 'fresh-reserve')
        self.assertEqual(article.budget_block('retry', 300, 150, 0, 600), 'fresh-reserve')
        self.assertIsNone(article.budget_block('retry', 300, 100, 49, 600))
        self.assertEqual(article.budget_block('retry', 300, 100, 50, 600), 'retry-cap')


class LaneTests(unittest.TestCase):
    def setUp(self):
        self.tmp = tempfile.TemporaryDirectory()
        self.addCleanup(self.tmp.cleanup)
        self.path = Path(self.tmp.name) / 'db.sqlite'
        with research.connect(self.path) as db:
            article.schema(db)
        self.sources = []
        patcher = mock.patch.object(article, 'note_sources', side_effect=lambda db, reference, **_: self.sources)
        patcher.start()
        self.addCleanup(patcher.stop)
        article._quiet.clear()
        self.addCleanup(article._quiet.clear)
        self.calls = []

    def transport(self, payload, key):
        self.calls.append(payload)
        return reply(REPLY)

    def spend(self, count, kind):
        with research.connect(self.path) as db:
            for i in range(count):
                lease = f'{kind}-{i}'
                db.execute("INSERT INTO signal_headline_translation_calls(at,source_id,sha,model,state,lease) VALUES(?,?,?,?,?,?)",
                           (NOW.timestamp() - 60, f'note-article:old-{i}', 'x', 'm', 'done', lease))
                db.execute('INSERT INTO research_note_article_call_kinds(lease,kind) VALUES(?,?)', (lease, kind))
            db.commit()

    def run_lane(self, at):
        out = io.StringIO()
        with redirect_stdout(out):
            state = article.run_once(self.path, self.transport, ENV, at)
        return state, [json.loads(line) for line in out.getvalue().splitlines() if line.startswith('{')]

    def test_a_retry_is_held_back_by_the_retry_cap_and_says_so_once_while_a_fresh_release_is_still_written(self):
        env_limit = article.configuration(ENV, now=NOW.timestamp())[2]
        retry_cap = article.retry_cap(env_limit)
        self.spend(retry_cap, 'retry')
        old = {'id': 'ir-release-1', 'ticker': 'GOOGL', 'url': 'https://blog.google/a', 'title': 'A', 'body': BODY,
               'meta': {'publishedOn': '2026-11-30'}}
        with research.connect(self.path) as db:
            db.execute("INSERT INTO research_note_articles(note_id,source_sha,state,checked_at,model,checks) VALUES(?,?,?,?,?,?)",
                       ('ir-release-1', 'older-text', 'rejected', '2026-11-30T00:00:00+00:00', 'm', article.CHECKS))
            db.commit()
        self.sources = [old]
        state, lines = self.run_lane(NOW.timestamp())
        self.assertEqual(state, 'budget')
        self.assertEqual(self.calls, [])
        [line] = [line for line in lines if line['event'] == 'research-note-article-budget']
        self.assertEqual((line['reason'], line['kind'], line['note'], line['retryCalls24h']), ('retry-cap', 'retry', 'ir-release-1', retry_cap))
        # the same answer is not logged again within QUIET_LOG_SECONDS
        state, lines = self.run_lane(NOW.timestamp() + 60)
        self.assertEqual((state, [l for l in lines if l['event'] == 'research-note-article-budget']), ('budget', []))
        # a release of the last FRESH_DAYS goes first and is written
        published = datetime.fromtimestamp(NOW.timestamp(), timezone.utc).date().isoformat()
        self.sources = [old, {'id': 'ir-release-2', 'ticker': 'GOOGL', 'url': 'https://blog.google/b', 'title': 'B', 'body': BODY,
                              'meta': {'publishedOn': published, 'title': {'ja': 'B', 'en': 'B'}}}]
        state, lines = self.run_lane(NOW.timestamp() + 120)
        self.assertEqual(state, 'ok')
        self.assertEqual(len(self.calls), 1)
        with research.connect(self.path) as db:
            kinds = [row[0] for row in db.execute(
                "SELECT k.kind FROM research_note_article_call_kinds k JOIN signal_headline_translation_calls c USING(lease) "
                "WHERE c.source_id='note-article:ir-release-2'")]
        self.assertEqual(kinds, ['fresh'])
        status = article.status(self.path, ENV, NOW.timestamp() + 180)
        self.assertEqual((status['retryCalls24h'], status['retryCap'], status['pendingFresh']), (retry_cap, retry_cap, 0))

    def test_an_idle_lane_logs_once_when_it_becomes_idle(self):
        state, lines = self.run_lane(NOW.timestamp())
        self.assertEqual((state, [line['event'] for line in lines]), ('idle', ['research-note-article-idle']))
        state, lines = self.run_lane(NOW.timestamp() + 60)
        self.assertEqual((state, lines), ('idle', []))
        state, lines = self.run_lane(NOW.timestamp() + 60 + article.QUIET_LOG_SECONDS)
        self.assertEqual([line['event'] for line in lines], ['research-note-article-idle'])


class MacroBackfillTests(unittest.TestCase):
    def test_a_fomc_statement_older_than_a_week_is_backfilled_but_a_company_release_is_not(self):
        reference = datetime(2026, 12, 19, 6, tzinfo=timezone.utc)
        text = 'The Federal Open Market Committee decided to maintain the target range for the federal funds rate. ' * 20
        fed = 'https://www.federalreserve.gov/newsevents/pressreleases/monetary20261209a.htm'
        smci = 'https://ir.supermicro.com/news/news-details/2026/Supermicro-Expands-In-Malaysia/default.aspx'
        with tempfile.TemporaryDirectory() as tmp, research.connect(Path(tmp) / 'db.sqlite') as db:
            for url, ticker, title in ((fed, 'MACRO-FED', 'Federal Reserve issues FOMC statement'),
                                       (smci, 'SMCI', 'Supermicro Expands Manufacturing in Malaysia')):
                db.execute('INSERT INTO sources(url,ticker,title,published_on,discovered_at,sha256,status) VALUES(?,?,?,?,?,?,?)',
                           (url, ticker, title, '2026-12-09', '2026-12-19T02:36:00+00:00', 'sha-' + ticker, 'new'))
                db.execute('INSERT INTO source_revisions(url,sha256,observed_at,extracted_text,extracted_chars) VALUES(?,?,?,?,?)',
                           (url, 'sha-' + ticker, '2026-12-19T02:36:00+00:00', text, len(text)))
            self.assertEqual(article.backfill_note_events(db, reference), {'MACRO-FED': 1})


class VerificationPageTests(unittest.TestCase):
    def test_cloudflares_passive_beacon_on_an_ordinary_page_is_not_a_verification_page(self):
        page = (b'<html><head><title>Federal Reserve Board - Federal Reserve issues FOMC statement</title></head><body>'
                b'<p>Recent indicators suggest that economic activity has continued to expand at a solid pace.</p>'
                b"<script>var u='/cdn-cgi/challenge-platform/scripts/jsd/main.js?ray=a6c358255cefffad';</script></body></html>")
        self.assertFalse(monitor.is_verification_html(page))
        challenge = (b'<html><head><title>Federal Reserve Board</title></head><body>'
                     b'<script src="/cdn-cgi/challenge-platform/h/g/orchestrate/chl_page/v1"></script></body></html>')
        self.assertTrue(monitor.is_verification_html(challenge))
        self.assertTrue(monitor.is_verification_html(b'<html><head><title>Just a moment...</title></head></html>'))


class OpenAIFeedTests(unittest.TestCase):
    def test_openais_feed_teaser_is_not_kept_as_the_body_so_the_page_is_read(self):
        self.assertEqual(monitor.PROVIDERS['OPENAI'].get('inlineFeedMinChars'), 1200)
        teaser = 'A new voice model that can listen, speak, and see, all at the same time, with native support for full-duplex video.' * 2
        feed = ('<?xml version="1.0"?><rss version="2.0"><channel><item><title>Introducing GPT-Live-1.2</title>'
                '<link>https://openai.com/index/introducing-gpt-live-1-2</link><pubDate>Fri, 18 Dec 2026 08:00:00 GMT</pubDate>'
                f'<description>{teaser}</description></item></channel></rss>').encode()
        links = monitor.feed_links(feed, 'OPENAI', source_url='https://openai.com/news/rss.xml')
        [(url, detail)] = links.items()
        self.assertNotIn('inlineText', detail if isinstance(detail, dict) else {})


class BodySelectionTests(unittest.TestCase):
    def test_the_body_selection_reads_off_the_shared_lock_and_holds_it_only_for_the_heartbeat(self):
        import service
        with tempfile.TemporaryDirectory() as tmp:
            path = Path(tmp) / 'db.sqlite'
            with monitor.connect(path) as db:
                db.execute("INSERT INTO sources(url,ticker,discovered_at,source_mode) VALUES(?,?,?,?)",
                           ('https://ir.supermicro.com/news/news-details/2026/A/default.aspx', 'SMCI', '2026-12-19T00:00:00+00:00', 'remote'))
                db.commit()
            holds = []

            class Lock:
                def __enter__(self):
                    holds.append('lock')

                def __exit__(self, *exc):
                    return False

            owner = mock.MagicMock()
            owner.db_path = path
            owner.body_batch = 4
            owner.loop_lock = lambda: Lock()
            owner.state_lock = Lock()
            owner.state = {}
            owner.read_only_connection = lambda: service.AutomaticMonitor.read_only_connection(owner)
            owner.body_selection_db = lambda: service.AutomaticMonitor.body_selection_db(owner)
            owner.BODY_SELECTION_TABLES = service.AutomaticMonitor.BODY_SELECTION_TABLES
            rows, pending = service.AutomaticMonitor.body_candidates(owner)
            self.assertEqual([row['url'] for row in rows], ['https://ir.supermicro.com/news/news-details/2026/A/default.aspx'])
            self.assertEqual(pending, 1)
            # one hold of the shared lock (the heartbeat) and the state lock, never the lock around the reads
            self.assertEqual(holds.count('lock'), 2)
            with monitor.connect(path) as db:
                self.assertEqual(db.execute('SELECT pending_count FROM body_fetch_worker_state WHERE id=1').fetchone()[0], 1)


if __name__ == '__main__':
    unittest.main()
