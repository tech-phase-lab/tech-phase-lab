"""Owner, Dec 17 (「11時10分のニュースが掲載されてから10分ぐらいで消えた」): the drop trace (company-wire-dropped, #1519) showed one SKHY
headline leaving and coming back four times in half an hour, each time with the reason "cap". public_feed read a watched company's
newest 120 rows before it filtered them, so headlines that are never shown (untranslated copies of a story already translated,
rows the local checks reject) used up that limit. A translated headline near the end of it left the feed when any new row arrived
and came back when the model judged a newer row not news (such rows are left out by the query). Only rows that are shown count now."""
import os
import sys
import tempfile
import unittest
from datetime import datetime, timedelta, timezone
from pathlib import Path

sys.path.insert(0, str(Path(__file__).resolve().parents[1] / 'scripts' / 'research'))
import company_wire  # noqa: E402

NOW = datetime(2026, 12, 17, 4, 40, tzinfo=timezone.utc)


class CapStableTests(unittest.TestCase):
    def setUp(self):
        self.dir = tempfile.TemporaryDirectory()
        self.path = os.path.join(self.dir.name, 'db.sqlite')
        self.n = 0

    def tearDown(self):
        self.dir.cleanup()

    def add(self, title, minutes, ja=None, source='gnews', published=None):
        self.n += 1
        with company_wire.connect(self.path) as db:
            company_wire.schema_translation(db)
            company_wire.store(db, [{'ticker': 'SKHY', 'source': source, 'title': title, 'publisher': 'Reuters',
                                     'url': f'https://news.example/skhy/{self.n}', 'published': published or NOW - timedelta(minutes=minutes)}],
                               source, seen_at=NOW)
            if ja:
                db.execute('INSERT OR IGNORE INTO company_wire_article_ja(article, title_ja, model, created_at) VALUES(?,?,?,?)',
                           (company_wire.article_id(title), ja, 'test-model', NOW.isoformat()))
            db.commit()

    def judge(self, title, reason):
        with company_wire.connect(self.path) as db:
            db.execute('INSERT INTO company_wire_article_attempts(article, attempts, next_at, reason) VALUES(?,?,?,?)',
                       (company_wire.article_id(title), company_wire.TRANSLATION_ATTEMPTS, 0, reason))
            db.commit()

    def shown(self):
        with company_wire.connect(self.path) as db:
            items = company_wire.public_feed(db, now_ts=NOW.timestamp())['items']
        return [row['titleEn'] for row in items.get('SKHY', [])]

    def test_a_translated_headline_does_not_leave_and_come_back_as_unshown_rows_arrive_and_are_judged(self):
        kept = 'SK hynix wins memory order from hyperscaler'
        self.add(kept, 600, ja='SKハイニックス、大手クラウドからメモリー受注')
        # 119 newer SK hynix rows that never get a Japanese headline and are not judged yet: untranslated copies of stories that
        # are already translated, waiting rows. Only five of them are shown (the English view's allowance).
        for i in range(119):
            self.add(f'SK hynix untranslated copy number {i} word{i}', 500 - i)
        self.assertIn(kept, self.shown(), 'among the newest ten translated headlines of its company')
        # A new row arrives ...
        newest = 'SK hynix brand new headline waiting for the translator'
        self.add(newest, 1)
        self.assertIn(kept, self.shown(), 'a new untranslated row must not push a translated one out')
        # ... and the model judges it not news a few minutes later.
        self.judge(newest, 'not-news')
        self.assertIn(kept, self.shown())

    def test_ties_on_the_publication_time_are_ordered_the_same_way_every_time(self):
        at = NOW - timedelta(minutes=30)
        titles = [f'SK hynix tied headline {i} topic{i}' for i in range(12)]
        for i, title in enumerate(titles):
            self.add(title, 0, ja=f'SKハイニックス 同時刻 {i}', published=at)
        first = self.shown()
        self.assertEqual(len(first), company_wire.PUBLIC_PER_COMPANY)
        with company_wire.connect(self.path) as db:
            db.execute('VACUUM')
        self.assertEqual(self.shown(), first)


class UntranslatedAllowanceTests(CapStableTests):
    """Dec 17, after #1522 (research-staging company-wire-dropped): SKHY afdc9bbd… left with "cap" at 06:35:57 and came back at
    06:36:07, when a SKHY row shown for 9 s (fe2cf80a…) was judged not-news; the next drop of afdc9bbd… (06:46:30) says it had been
    shown 622 s again. A new row waiting for the translator took one of the five untranslated places and pushed the fifth out; once
    the model judged it (not news, or translated into the other allowance) it left those places and the fifth came back. A row
    pushed out now stays out."""

    def english_only(self, count):
        for i in range(count):
            title = f'SK hynix English only headline {i} word{i}'
            self.add(title, 300 - i)
            self.judge(title, 'changed-numbers')   # the translator gave up: shown in English only
        return 'SK hynix English only headline 0 word0'

    def test_a_row_pushed_out_does_not_come_back_when_the_newer_row_is_judged_not_news(self):
        fifth = self.english_only(5)
        self.assertIn(fifth, self.shown())
        waiting = 'SK hynix new headline the translator has not judged'
        self.add(waiting, 1)
        shown = self.shown()
        self.assertIn(waiting, shown, 'a new row is shown at once in English')
        self.assertNotIn(fifth, shown)
        self.judge(waiting, 'not-news')
        shown = self.shown()
        self.assertNotIn(waiting, shown)
        self.assertNotIn(fifth, shown, 'pushed out once, it stays out (it came back at 06:36:07)')

    def test_a_row_pushed_out_does_not_come_back_when_the_newer_row_is_translated(self):
        fifth = self.english_only(5)
        waiting = 'SK hynix second new headline later translated'
        self.add(waiting, 1)
        self.assertNotIn(fifth, self.shown())
        with company_wire.connect(self.path) as db:
            db.execute('INSERT INTO company_wire_article_ja(article, title_ja, model, created_at) VALUES(?,?,?,?)',
                       (company_wire.article_id(waiting), 'SKハイニックスの新しい見出し', 'test-model', NOW.isoformat()))
            db.commit()
        shown = self.shown()
        self.assertIn(waiting, shown)
        self.assertNotIn(fifth, shown)


if __name__ == '__main__':
    unittest.main()
