"""Audit Dec 8 (A1-A3): mistranslated headlines on ハイテク速報, 注目トピック and the home LIVE band, a Tesla-SpaceX event key carried by
an Nvidia headline, invisible characters inside headlines, and insiders' share filings on ハイテク速報."""
import os
import sys
import tempfile
import unittest
from datetime import datetime, timedelta, timezone
from pathlib import Path

sys.path.insert(0, str(Path(__file__).resolve().parents[1] / 'scripts' / 'research'))
import company_wire  # noqa: E402
import factual_validation  # noqa: E402

SKHY_EN = 'Nvidia Plunge Sends Samsung Electronics and SK hynix Into the Red... KOSPI Retreats to the 5,100 Level Intraday'
TWITCHY_EN = 'Twitchy Trading Strategies Are Fueling Market Volatility'
AFFAIR_EN = "Nvidia's Top Lawyer Says He Wonders if Affair Colored Jensen Huang's Decisions"
BLAIR_EN = 'Tesla-SpaceX Merger May Not Be Dead Yet: William Blair'


class MistranslationTests(unittest.TestCase):
    def test_the_production_mistranslations_are_stale(self):
        for title, ja in (
                (SKHY_EN, 'エヌビディア急落でサムスン電子・SKハイニックスが赤字転落、コスピは5,100水準まで下落'),
                (TWITCHY_EN, 'トゥイッチーな取引戦略が市場のボラティリティを加速'),
                (AFFAIR_EN, 'エヌビディア最高法務責任者、フアン氏の決定に交際が影響したかと疑問視'),
                ('Vance backs Jensen Huang', '副社長ヴァンスはフアン支持を表明'),
                ("Nvidia slips after Palantir's $79 million award", 'パランティアの7900万ドル受賞後にエヌビディア株が下落'),
                ('Nvidia report raises questions about Jensen Huang, lawmakers say', 'エヌビディアの報告書、ジェンセン・フアン氏の行動に疑問を投げかけると議員ら'),
                ('SanDisk CTO Ilkbahar has 6,486 shares withheld for taxes', 'サンディスクCTOイルクバハールが6,486株を税金支払いで保留'),
                ('Kalshi short sellers roundup', 'カルシ、空売り手のまとめ')):
            self.assertTrue(company_wire.stale_translation(ja, title), ja)

    def test_correct_uses_of_the_same_words_are_kept(self):
        for title, ja in (
                ('Intel swings into the red in third quarter', 'インテル、第3四半期に赤字転落'),
                ('Ceva-PentaG-NTN Named "Best IP/Processor of the Year" at EE Awards Asia 2026',
                 'CEVA-PentaG-NTN、EEアジア2026で「ベストIP/プロセッサー・オブ・ザ・イヤー」受賞'),
                ('Company withholds guidance', '会社、見通しの公表を保留'),
                ('Nvidia stock heads to record high', 'エヌビディア株、過去最高値へ')):
            self.assertFalse(company_wire.stale_translation(ja, title), ja)

    def test_a_headline_cut_off_mid_sentence_is_rejected(self):
        for ja in ('フアン氏の行動に疑問を投げかけると議員ら', 'エヌビディアが新製品を', 'テスラの合併交渉、'):
            with self.assertRaises(ValueError):
                factual_validation.validate_complete(ja)
        factual_validation.validate_complete('議員ら、フアン氏の行動に疑問')

    def test_the_prompt_carries_the_new_rules(self):
        for words in ('Never add a fact or a word the headline does not state', 'Translate the headline to its end',
                      '副大統領ヴァンス', '受注', 'belongs only to the item with the same id'):
            self.assertIn(words, company_wire.POLICY)

    def test_every_reviewed_correction_passes_the_checks(self):
        for title, fields in company_wire.REVIEWED_CORRECTIONS.items():
            if 'title_ja' in fields:
                self.assertEqual(company_wire.validated_translation(fields['title_ja'], title), fields['title_ja'])
                self.assertFalse(company_wire.stale_translation(fields['title_ja'], title))
            if 'short_ja' in fields:
                self.assertEqual(company_wire.short_check(fields['short_ja'], fields['title_ja']), (fields['short_ja'], ''))


class StoredRowTests(unittest.TestCase):
    def setUp(self):
        self.dir = tempfile.TemporaryDirectory()
        self.path = os.path.join(self.dir.name, 'db.sqlite')
        self.now = datetime(2026, 12, 8, 1, 0, tzinfo=timezone.utc)

    def tearDown(self):
        self.dir.cleanup()

    def store(self, db, ticker, title, title_ja, minutes, summary='', summary_ja=''):
        company_wire.store(db, [{'ticker': ticker, 'source': 'stocknews', 'title': title, 'publisher': 'Bloomberg Technology',
                                 'url': 'https://news.example/%s/%d' % (ticker, minutes), 'summary': summary,
                                 'published': self.now - timedelta(minutes=minutes)}], 'stocknews', seen_at=self.now)
        db.execute('INSERT OR IGNORE INTO company_wire_article_ja(article, title_ja, model, created_at, summary_ja) VALUES(?,?,?,?,?)',
                   (company_wire.article_id(title), title_ja, 'test-model', self.now.isoformat(), summary_ja))
        db.commit()

    def feed(self, db):
        return {(ticker, item['titleEn']): item for ticker, rows in company_wire.public_feed(db, now_ts=self.now.timestamp())['items'].items()
                for item in rows}

    def test_reviewed_japanese_is_shown_and_written_once(self):
        with company_wire.connect(self.path) as db:
            company_wire.schema_translation(db)
            self.store(db, 'SKHY', SKHY_EN, 'エヌビディア急落でサムスン電子・SKハイニックスが赤字転落、コスピは5,100水準まで下落', 30)
            self.store(db, 'TSLA', BLAIR_EN, 'テスラとスペースXの合併はまだ終わっていない可能性：ウィリアム・ブレア', 60,
                       summary='William Blair analyst Louie DiPalma says China-related regulatory concerns may have helped derail merger talks.')
            items = self.feed(db)
            fixed = company_wire.REVIEWED_CORRECTIONS[SKHY_EN]['title_ja']
            self.assertEqual(items[('SKHY', SKHY_EN)]['titleJa'], fixed)
            self.assertEqual(items[('TSLA', BLAIR_EN)]['titleJa'], 'テスラとスペースXの合併はまだ終わっていない可能性：ウィリアム・ブレア')
            self.assertEqual(items[('TSLA', BLAIR_EN)]['summaryJa'], company_wire.REVIEWED_CORRECTIONS[BLAIR_EN]['summary_ja'])
            self.assertEqual(len(company_wire.apply_reviewed_corrections(db)), 2)
            self.assertEqual(company_wire.apply_reviewed_corrections(db), [], 'written once')
            stored = db.execute('SELECT title_ja FROM company_wire_article_ja WHERE article=?', (company_wire.article_id(SKHY_EN),)).fetchone()[0]
            self.assertEqual(stored, fixed)

    def test_an_event_key_never_crosses_companies(self):
        merger = 'Tesla and SpaceX call off merger talks after failing to agree to terms'
        crisis = 'Tesla-SpaceX Merger Collapses, Nvidia Crisis Deepens'
        with company_wire.connect(self.path) as db:
            company_wire.schema_translation(db)
            self.store(db, 'TSLA', merger, 'テスラとスペースX、条件不一致で合併交渉を中止', 300)
            self.store(db, 'TSLA', crisis, 'テスラとスペースXの合併交渉決裂、エヌビディアの危機深刻化', 200)
            self.store(db, 'NVDA', crisis, 'テスラとスペースXの合併交渉決裂、エヌビディアの危機深刻化', 200)
            self.store(db, 'NVDA', AFFAIR_EN, 'エヌビディアの最高法務責任者、フアン氏の判断に不倫関係が影響したのではと疑問', 10)
            company_wire.schema_same_event(db)
            ids = {t: company_wire.article_id(t) for t in (merger, crisis, AFFAIR_EN)}
            for a, b in ((ids[merger], ids[crisis]), (ids[crisis], ids[AFFAIR_EN])):
                db.execute('INSERT INTO company_wire_same_event(a, b, same, judged_at) VALUES(?,?,1,?)', (min(a, b), max(a, b), self.now.timestamp()))
            db.commit()
            items = self.feed(db)
        self.assertEqual(items[('TSLA', merger)]['eventKey'], ids[merger])
        self.assertEqual(items[('TSLA', crisis)]['eventKey'], ids[merger])
        self.assertEqual(items[('NVDA', crisis)]['eventKey'], ids[crisis])
        self.assertEqual(items[('NVDA', AFFAIR_EN)]['eventKey'], ids[crisis])
        self.assertNotEqual(items[('NVDA', AFFAIR_EN)]['eventKey'], items[('TSLA', merger)]['eventKey'])

    def test_invisible_characters_are_removed_before_saving_and_from_stored_rows(self):
        joined = 'Sa⁠nDisk​ shares jump﻿ 5% on Kioxia deal'
        with company_wire.connect(self.path) as db:
            company_wire.schema_translation(db)
            company_wire.store(db, [{'ticker': 'SNDK', 'source': 'yahoo', 'title': joined, 'publisher': 'Reu‍ters',
                                     'url': 'https://news.example/sndk', 'published': self.now - timedelta(minutes=5)}], 'yahoo', seen_at=self.now)
            row = db.execute('SELECT key, title, publisher, article FROM company_wire').fetchone()
            self.assertEqual((row['title'], row['publisher']), ('SanDisk shares jump 5% on Kioxia deal', 'Reuters'))
            self.assertEqual(row['article'], company_wire.article_id(joined), 'the identity is kept')
            # A row saved before the change, with a Japanese headline from the model.
            db.execute("UPDATE company_wire SET title=?", (joined,))
            db.execute('INSERT INTO company_wire_article_ja(article, title_ja, short_ja, model, created_at) VALUES(?,?,?,?,?)',
                       (row['article'], 'サ⁠ン⁠デ⁠ィ⁠ス⁠ク株、キオクシアとの提携で5%上昇', 'サ⁠ンディスク株5%上昇', 'm', self.now.isoformat()))
            db.commit()
            item = self.feed(db)[('SNDK', 'SanDisk shares jump 5% on Kioxia deal')]
            self.assertEqual((item['titleJa'], item['shortJa']), ('サンディスク株、キオクシアとの提携で5%上昇', 'サンディスク株5%上昇'))
            self.assertEqual(company_wire.clean_invisible_once(db), 2)
            self.assertEqual(company_wire.clean_invisible_once(db), 0, 'once')
            self.assertEqual(db.execute('SELECT title_ja FROM company_wire_article_ja').fetchone()[0], 'サンディスク株、キオクシアとの提携で5%上昇')
        self.assertEqual(company_wire.validated_translation('サ⁠ンディスク株、5%上昇', 'SanDisk shares jump 5%'), 'サンディスク株、5%上昇')


class InsiderFilingTests(unittest.TestCase):
    def test_insider_share_filings_are_not_alerts(self):
        for title in ('Form 4 Sandisk Corp For: Dec 03 Filed by: Goeckeler David',
                      'Form 4 SanDisk Corporation: Alper Ilkbahar (EVP & Chief Technology Officer) For: 3 December',
                      'SanDisk Chief Legal Officer Donates 9,448 Shares to Charitable Fund',
                      'SanDisk CTO Alper Ilkbahar Has 6,486 Shares Withheld for Taxes',
                      'Nvidia director gifts 20,000 shares to family foundation'):
            self.assertTrue(company_wire.hidden_title(title), title)
        for title in ('Palantir CEO Alexander Karp Sold $75.12 Million in Shares', 'Sandisk stock jumps 4% on new form factor',
                      'Nvidia shares fall 3% after tighter export curbs'):
            self.assertFalse(company_wire.hidden_title(title), title)


if __name__ == '__main__':
    unittest.main()
