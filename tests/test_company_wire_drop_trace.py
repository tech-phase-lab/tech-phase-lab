"""Owner, Dec 17 (「11時10分のニュースが掲載されてから10分ぐらいで消えたけどなんで？」): nothing recorded why a served headline left the
feed. After each /company-wire build the monitor now logs one `company-wire-dropped` line per row the previous build served that is
gone or hidden now, with a fixed reason code and ids only (never a headline)."""
import io
import json
import os
import sys
import tempfile
import threading
import time
import unittest
from contextlib import redirect_stdout
from datetime import datetime, timedelta, timezone
from pathlib import Path
from unittest.mock import patch

sys.path.insert(0, str(Path(__file__).resolve().parents[1] / 'scripts' / 'research'))
import company_wire  # noqa: E402
import service  # noqa: E402

NOW = datetime(2026, 12, 17, 2, 30, tzinfo=timezone.utc)


class DropTraceTests(unittest.TestCase):
    def setUp(self):
        self.dir = tempfile.TemporaryDirectory()
        self.path = os.path.join(self.dir.name, 'db.sqlite')
        self.n = 0

    def tearDown(self):
        self.dir.cleanup()

    def add(self, ticker, title, minutes, ja=True, source='stocknews'):
        """Store one row ``minutes`` before NOW (translated unless ``ja`` is False); returns its row id (key)."""
        self.n += 1
        with company_wire.connect(self.path) as db:
            company_wire.schema_translation(db)
            company_wire.store(db, [{'ticker': ticker, 'source': source, 'title': title, 'publisher': 'Reuters',
                                     'url': f'https://news.example/{ticker}/{self.n}', 'published': NOW - timedelta(minutes=minutes)}],
                               source, seen_at=NOW)
            if ja:
                db.execute('INSERT OR IGNORE INTO company_wire_article_ja(article, title_ja, model, created_at) VALUES(?,?,?,?)',
                           (company_wire.article_id(title), f'見出し{self.n}', 'test-model', NOW.isoformat()))
            db.commit()
            return db.execute('SELECT key FROM company_wire WHERE article=? AND ticker=?', (company_wire.article_id(title), ticker)).fetchone()[0]

    def marks(self, previous=None, at=NOW):
        with company_wire.connect(self.path) as db:
            payload = company_wire.public_feed(db, now_ts=at.timestamp())
        return company_wire.served_marks(payload, previous, now_ts=at.timestamp())

    def drops(self, previous, current, at=NOW):
        with company_wire.connect(self.path) as db:
            return company_wire.feed_drops(db, previous, current, now_ts=at.timestamp())

    def reasons(self, drops):
        return {d['id']: d['reason'] for d in drops}

    def test_a_newer_row_pushing_the_oldest_out_of_the_companys_ten_is_a_cap(self):
        keys = [self.add('NVDA', f'Nvidia distinct event number {i} alpha{i} beta{i}', 100 - i) for i in range(10)]
        before = self.marks()
        self.assertEqual(set(keys) <= set(before), True)
        self.add('NVDA', 'Nvidia brand new event gamma delta epsilon', 1)
        later = NOW + timedelta(minutes=10)
        after = self.marks(before, at=later)
        drops = self.drops(before, after, at=later)
        self.assertEqual(self.reasons(drops), {keys[0]: 'cap'})
        self.assertEqual(drops[0]['ticker'], 'NVDA')
        self.assertEqual(drops[0]['shownSeconds'], 600, 'how long it was served, from the first build that served it')

    def test_aged_out_pruned_not_news_and_hidden_rule(self):
        old = self.add('AMD', 'AMD aged headline about something', 24 * 60 - 5)
        gone = self.add('AMD', 'AMD pruned headline about another thing', 30)
        judged = self.add('AMD', 'AMD headline the model later judged', 20)
        hidden = self.add('AMD', 'AMD headline a new rule hides', 10)
        before = self.marks()
        self.assertTrue({old, gone, judged, hidden} <= set(before))
        with company_wire.connect(self.path) as db:
            db.execute('DELETE FROM company_wire WHERE key=?', (gone,))
            db.execute("INSERT INTO company_wire_article_attempts(article, attempts, next_at, reason) VALUES(?,?,?,?)",
                       (company_wire.article_id('AMD headline the model later judged'), 3, 0, 'not-news'))
            db.commit()
        rule = company_wire.locally_rejected
        with patch.object(company_wire, 'locally_rejected', lambda row, ticker=None: 'new rule hides' in row['title'] or rule(row, ticker)):
            later = NOW + timedelta(minutes=10)
            drops = self.drops(before, self.marks(before, at=later), at=later)
        self.assertEqual(self.reasons(drops), {old: 'aged-out', gone: 'pruned', judged: 'not-news', hidden: 'hidden-rule'})

    def test_a_requeued_japanese_headline_is_ja_removed_while_still_served(self):
        key = self.add('MU', 'Micron headline that gets requeued', 15)
        before = self.marks()
        with company_wire.connect(self.path) as db:
            db.execute('DELETE FROM company_wire_article_ja WHERE article=?', (company_wire.article_id('Micron headline that gets requeued'),))
            db.commit()
        after = self.marks(before)
        self.assertIn(key, after, 'served as an untranslated row (the English view)')
        self.assertEqual(self.reasons(self.drops(before, after)), {key: 'ja-removed'})

    def test_a_requeued_row_that_leaves_the_feed_is_requeued(self):
        key = self.add('ORCL', 'Oracle topic headline later requeued', 15)
        before = self.marks()
        with company_wire.connect(self.path) as db:
            db.execute('DELETE FROM company_wire_article_ja WHERE article=?', (company_wire.article_id('Oracle topic headline later requeued'),))
            db.commit()
        after = self.marks(before)
        self.assertNotIn(key, after)
        self.assertEqual(self.reasons(self.drops(before, after)), {key: 'requeued'})

    def test_a_row_grouped_under_an_earlier_report_is_same_event_with_that_article(self):
        early = self.add('ANET', 'Arista wins hyperscaler order', 60)
        late = self.add('ANET', 'Big cloud customer picks Arista switches', 5)
        before = self.marks()
        with company_wire.connect(self.path) as db:
            company_wire.schema_same_event(db)
            pair = sorted((company_wire.article_id('Arista wins hyperscaler order'), company_wire.article_id('Big cloud customer picks Arista switches')))
            db.execute('INSERT INTO company_wire_same_event(a, b, same, judged_at) VALUES(?,?,1,?)', (*pair, NOW.timestamp()))
            db.commit()
        drops = self.drops(before, self.marks(before))
        self.assertEqual(self.reasons(drops), {late: 'same-event'}, 'the earliest report keeps its place')
        self.assertEqual(drops[0]['by'], company_wire.article_id('Arista wins hyperscaler order'))
        self.assertNotIn(early, self.reasons(drops))

    def test_a_topic_row_that_loses_its_home_place_is_topic_only(self):
        keys = [self.add('ORCL', f'Oracle separate story {i} kappa{i} lambda{i}', 100 - i) for i in range(10)]
        before = self.marks()
        self.assertFalse(any(before[k][3] for k in keys))
        self.add('ORCL', 'Oracle newest story omega sigma', 1)
        drops = self.drops(before, self.marks(before))
        self.assertEqual(self.reasons(drops), {keys[0]: 'topic-only'})

    def test_no_change_reads_nothing_and_the_first_build_logs_nothing(self):
        self.add('NVDA', 'Nvidia steady headline', 10)
        before = self.marks()
        self.assertEqual(company_wire.feed_changes(before, self.marks(before)), ([], []))
        self.assertEqual(company_wire.feed_drops(None, {}, before), [])

    def test_lines_are_capped_and_carry_no_headline(self):
        drops = [{'id': f'k{i}', 'ticker': 'NVDA', 'reason': 'cap', 'shownSeconds': i} for i in range(45)]
        lines = company_wire.drop_lines(drops)
        self.assertEqual(len(lines), company_wire.DROP_TRACE_LINES + 1)
        self.assertEqual(lines[-1], 'company-wire-dropped-more 5')
        self.assertEqual(json.loads(lines[0].split(' ', 1)[1]), drops[0])


class ServiceTraceTests(unittest.TestCase):
    def test_each_build_logs_the_rows_the_previous_build_served_and_this_one_does_not(self):
        tmp = tempfile.TemporaryDirectory()
        self.addCleanup(tmp.cleanup)
        path = os.path.join(tmp.name, 'db.sqlite')
        with company_wire.connect(path) as db:
            company_wire.schema_translation(db)
        app = service.AutomaticMonitor.__new__(service.AutomaticMonitor)
        app.news_stale_seconds, app.db_path = 0, path
        app.wire_cache, app.wire_lock, app.wire_requested_at = None, threading.Lock(), time.monotonic()
        app.database_version = lambda: None
        payloads = [{'ok': True, 'items': {'NVDA': [{'id': 'a', 'titleJa': 'x'}, {'id': 'b', 'titleJa': 'y'}]}},
                    {'ok': True, 'items': {'NVDA': [{'id': 'b', 'titleJa': 'y'}]}}]
        app.compute_company_wire = lambda: payloads.pop(0)
        out = io.StringIO()
        with redirect_stdout(out):
            with app.wire_lock:
                app.build_company_wire()
            self.assertEqual(out.getvalue(), '', 'the first build after a start has nothing to compare with')
            with app.wire_lock:
                app.build_company_wire()
        line = out.getvalue().strip()
        self.assertTrue(line.startswith('company-wire-dropped '), line)
        self.assertEqual({k: v for k, v in json.loads(line.split(' ', 1)[1]).items() if k != 'shownSeconds'},
                         {'id': 'a', 'ticker': 'NVDA', 'reason': 'pruned'})

    def test_a_trace_failure_never_affects_the_feed(self):
        app = service.AutomaticMonitor.__new__(service.AutomaticMonitor)
        app.db_path = '/nonexistent/dir/db.sqlite'
        app.wire_served = {'a': ('NVDA', True, None, False, 0)}
        out = io.StringIO()
        with redirect_stdout(out):
            app.trace_company_wire({'ok': True, 'items': {'NVDA': [{'id': 'b'}]}})
        self.assertEqual(out.getvalue().split()[0], 'company-wire-drop-trace-failed')


if __name__ == '__main__':
    unittest.main()
