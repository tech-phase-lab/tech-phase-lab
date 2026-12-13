"""Owner, Dec 14 (ハイテク速報): no exchange-code bracket and no trailing "full interview / transcript" tag in a headline."""
import json
import os
import sys
import tempfile
import unittest
from datetime import datetime, timezone
from pathlib import Path

sys.path.insert(0, str(Path(__file__).resolve().parents[1] / 'scripts' / 'research'))
import company_wire  # noqa: E402
import monitor  # noqa: E402

ENV = {'OFFICIAL_HEADLINE_TRANSLATION_ENABLED': 'true', 'OPENAI_API_KEY': 'k' * 30, 'OFFICIAL_HEADLINE_TRANSLATION_MODEL': 'test-model'}


class CleanHeadlineTests(unittest.TestCase):
    def test_exchange_codes_and_trailing_tags_are_removed(self):
        cases = {
            'SKハイニックス（KOSE:A000660）株の急落': 'SKハイニックス株の急落',
            'PowerCompute（Nasdaq: PWCM）、11月に9.6ビットコインを採掘': 'PowerCompute、11月に9.6ビットコインを採掘',
            'Nvidia (NASDAQ:NVDA) shares rise': 'Nvidia shares rise',
            'IBM (NYSE: IBM) and Toyota (TSE:7203) sign a deal': 'IBM and Toyota sign a deal',
            'フアン氏、AI需要は続くと発言：インタビュー全文': 'フアン氏、AI需要は続くと発言',
            'Jensen Huang on AI demand: Full Interview': 'Jensen Huang on AI demand',
            'Huang on AI demand (full interview)': 'Huang on AI demand',
            'Nvidia Q3 Earnings Call - Transcript': 'Nvidia Q3 Earnings Call',
        }
        for text, cleaned in cases.items():
            self.assertEqual(company_wire.clean_headline(text), cleaned, text)

    def test_other_brackets_stay_and_an_empty_result_keeps_the_text(self):
        for text in ('Apple (AAPL) rises', "Sandisk: This isn't over (Upgrade)", 'Micron raises Q1 guidance (Rating Upgrade)',
                     '（NYSE:IBM）', 'Transcript', 'Full interview', ''):
            self.assertEqual(company_wire.clean_headline(text), text, text)

    def test_new_translations_are_cleaned_when_accepted(self):
        title = 'SK hynix (KOSE:A000660) shares fall after Nvidia slump'
        self.assertEqual(company_wire.validated_translation('SKハイニックス（KOSE:A000660）株、エヌビディア急落を受け下落', title),
                         'SKハイニックス株、エヌビディア急落を受け下落')
        self.assertEqual(company_wire.short_check('SKハイニックス（KOSE:A000660）株が下落', 'SKハイニックス株、エヌビディア急落を受け下落'),
                         ('SKハイニックス株が下落', ''))
        self.assertIn('(KOSE:A000660)', company_wire.POLICY)
        self.assertIn('Full Interview', company_wire.POLICY)


class StoredRowTests(unittest.TestCase):
    def setUp(self):
        self.dir = tempfile.TemporaryDirectory()
        self.path = os.path.join(self.dir.name, 'db.sqlite')
        self.at = datetime(2026, 12, 13, 10, 35, tzinfo=timezone.utc)
        monitor.connect(self.path).close()

    def tearDown(self):
        self.dir.cleanup()

    def test_stored_rows_are_shown_without_them(self):
        title = 'Jensen Huang says AI demand keeps growing (NASDAQ:NVDA): Full Interview'
        row = {'ticker': 'NVDA', 'source': 'stocknews', 'title': title, 'publisher': 'CNBC', 'url': 'https://news.example/1',
               'published': datetime(2026, 12, 13, 10, 30, tzinfo=timezone.utc)}
        with company_wire.connect(self.path) as db:
            company_wire.store(db, [row], 'NVIDIA', seen_at=self.at)
            company_wire.schema_translation(db)
            article = db.execute('SELECT article FROM company_wire').fetchone()[0]
            # Saved before Dec 14, with both in the Japanese.
            db.execute('INSERT INTO company_wire_article_ja(article,title_ja,model,created_at,short_ja,summary_ja) VALUES(?,?,?,?,?,?)',
                       (article, 'ジェンセン・フアン氏（NASDAQ:NVDA）、AI需要は伸び続けると発言：インタビュー全文', 'm', self.at.isoformat(),
                        'フアン氏、AI需要は伸び続ける：インタビュー全文', ''))
            db.commit()
            item = company_wire.public_feed(db, now_ts=self.at.timestamp())['items']['NVDA'][0]
        self.assertEqual(item['titleEn'], 'Jensen Huang says AI demand keeps growing')
        self.assertEqual(item['titleJa'], 'ジェンセン・フアン氏、AI需要は伸び続けると発言')
        self.assertEqual(item['shortJa'], 'フアン氏、AI需要は伸び続ける')


if __name__ == '__main__':
    unittest.main()
