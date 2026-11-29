"""PRO audit follow-up, Nov 29 2026: subject matching, fund-holding filler, translations, price-target sources, indicator defaults."""
import base64
from datetime import datetime, timedelta, timezone
import json
import os
from pathlib import Path
import sqlite3
import sys
import tempfile
import unittest
from unittest.mock import patch

ROOT = Path(__file__).resolve().parents[1]
sys.path.insert(0, str(ROOT / 'scripts' / 'research'))
import company_wire  # noqa: E402
import factual_validation  # noqa: E402
import japanese_names  # noqa: E402
import signals  # noqa: E402
import web_push as push  # noqa: E402


class SubjectAndFillerTests(unittest.TestCase):
    def test_a_search_feed_headline_must_name_the_company(self):
        self.assertTrue(company_wire.off_subject('MRVL', 'ON Semiconductor (ON) Receives a Rating Update from a Top Analyst'))
        self.assertTrue(company_wire.off_subject('BE', 'Plug Power Jumps 12% as UBS Slashes Target to $1.15'))
        self.assertTrue(company_wire.off_subject('AVGO', 'The Dow Jones Just Had Its Best Week Since October 2022'))
        self.assertFalse(company_wire.off_subject('MRVL', 'Marvell Stock Faces Crucial Earnings Test'))
        self.assertFalse(company_wire.off_subject('BE', "Aschenbrenner's Fund Bought Bloom at $65"))
        self.assertFalse(company_wire.off_subject('CRDO', 'Analyst lifts target on (CRDO) after record quarter'))
        self.assertFalse(company_wire.off_subject('KXHCF', 'Kioxia and NVIDIA Collaborate'))
        row = {'title': 'The Dow Jones Just Had Its Best Week Since October 2022', 'ticker': 'AVGO', 'source': 'yahoo',
               'publisher': 'Yahoo', 'origin': 'third-party'}
        conn = sqlite3.connect(':memory:'); conn.row_factory = sqlite3.Row; self.addCleanup(conn.close)
        conn.execute('CREATE TABLE r(title, ticker, source, publisher, origin)')
        conn.execute('INSERT INTO r VALUES(?,?,?,?,?)', tuple(row.values()))
        self.assertTrue(company_wire.locally_rejected(conn.execute('SELECT * FROM r').fetchone()))

    def test_fund_position_templates_are_dropped_before_translation(self):
        for title in ('30,123 Broadcom Inc. $AVGO Shares Purchased by Lighthouse Investment Partners LLC',
                      'Unisphere Establishment Sells 13,600 Shares of Broadcom Inc. $AVGO',
                      'Advanced Micro Devices, Inc. $AMD Stock: WCG Wealth Advisors LLC Boosts Holdings',
                      'Arista Networks (NYSE:ANET) Share Price Crosses Above 200-Day Moving Average Following Insider Selling'):
            self.assertTrue(company_wire.hidden_title(title), title)
        for title in ('Palantir CEO Alexander Karp Sold $75.12 Million in Shares', 'Hedge Funds Boost Micron Stakes Amid Chip Selloff'):
            self.assertFalse(company_wire.hidden_title(title), title)


REVERSAL = "Nvidia Brings Back Jensen Huang as CEO, Days After Saying It Wouldn't"
RECKONING = "Trump's ill-conceived Nvidia intervention can't save the AI trade from a market reckoning"


class TranslationTests(unittest.TestCase):
    def test_the_production_mistranslations_are_rejected(self):
        with self.assertRaises(ValueError):
            factual_validation.validate_reversal('エヌビディア、わずか数日でジェンセン・ファンCEO復帰を発表', REVERSAL)
        with self.assertRaises(ValueError):
            factual_validation.validate_idioms('トランプの誤ったエヌビディア介入はAI取引を市場評価から救えない', RECKONING)
        factual_validation.validate_reversal('エヌビディア、復帰させないと述べた数日後に一転、ジェンセン・フアン氏をCEOに復帰', REVERSAL)
        factual_validation.validate_idioms('トランプ氏の誤ったエヌビディア介入では、AI銘柄の厳しい調整は避けられない', RECKONING)
        # Headlines without a reversal are not judged.
        factual_validation.validate_reversal('エヌビディア、新しいGPUを発表', 'Nvidia unveils a new GPU')

    def test_the_prompts_say_how_and_name_the_spelling(self):
        self.assertIn('ジェンセン・フアン', japanese_names.policy_line())
        self.assertIn('Jensen Huang = ジェンセン・フアン', company_wire.POLICY)
        self.assertIn("days after saying it wouldn't", company_wire.POLICY)
        self.assertIn('市場の厳しい調整', company_wire.POLICY)
        self.assertIn('市場の厳しい調整', factual_validation.MEANING_POLICY)

    def test_a_new_translation_is_written_with_the_one_spelling(self):
        title = 'Nvidia CEO Jensen Huang meets lawmakers'
        self.assertEqual(company_wire.validated_translation('エヌビディアのジェンセン・ファンCEO、議員と面会', title),
                         'エヌビディアのジェンセン・フアンCEO、議員と面会')

    def test_stored_headlines_with_these_faults_are_sent_back_a_few_at_a_time(self):
        db = sqlite3.connect(':memory:'); db.row_factory = sqlite3.Row; self.addCleanup(db.close)
        company_wire.schema(db)
        company_wire.schema_translation(db)
        now = datetime(2026, 11, 29, 3, 0, tzinfo=timezone.utc)
        rows = [('k1', 'NVDA', REVERSAL, 'エヌビディア、わずか数日でジェンセン・ファンCEO復帰を発表'),
                ('k2', 'NVDA', RECKONING, 'トランプの誤ったエヌビディア介入はAI取引を市場評価から救えない'),
                ('k3', 'NVDA', 'Nvidia unveils a new GPU', 'エヌビディア、新しいGPUを発表')]
        for key, ticker, title, title_ja in rows:
            db.execute('''INSERT INTO company_wire(key,ticker,source,title,publisher,url,origin,published_at,first_seen_at,article)
              VALUES(?,?,?,?,?,?,?,?,?,?)''', (key, ticker, 'gnews', title, 'Pub', f'https://example.com/{key}', 'third-party',
                                            (now - timedelta(hours=2)).isoformat(), (now - timedelta(hours=2)).isoformat(), key))
            db.execute('INSERT INTO company_wire_article_ja(article,title_ja,model,created_at) VALUES(?,?,?,?)', (key, title_ja, 'm', now.isoformat()))
            db.execute('INSERT INTO company_wire_article_attempts(article,attempts,next_at) VALUES(?,?,?)', (key, 1, 0))
        self.assertEqual(company_wire.requeue_stale_translations(db, now.timestamp(), limit=1), ['k1'])
        self.assertEqual(sorted(company_wire.requeue_stale_translations(db, now.timestamp())), ['k2'])
        self.assertEqual(company_wire.requeue_stale_translations(db, now.timestamp()), [])
        left = {r[0] for r in db.execute('SELECT article FROM company_wire_article_ja')}
        self.assertEqual(left, {'k3'})
        self.assertIsNone(db.execute("SELECT 1 FROM company_wire_article_attempts WHERE article='k1'").fetchone())
        self.assertIn("requeue_stale_translations(db, now_ts)\n        rows = pending_rows(db, now_ts)",
                      (ROOT / 'scripts/research/company_wire.py').read_text())


class PriceTargetTests(unittest.TestCase):
    def test_the_previous_target_in_brackets_is_read(self):
        text = 'UBS raises $NVDA price target to $260 (from $235)'.replace(',', '')
        match = signals.PRICE_TARGET_TEXT.search(text)
        self.assertEqual((match.group(1), match.group(2)), ('260', '235'))
        self.assertTrue(signals.PRICE_TARGET_TEXT.search('$MU price target lowered to $1100 from $1625'))

    def test_the_seven_day_summary_counts_each_source(self):
        db = sqlite3.connect(':memory:'); db.row_factory = sqlite3.Row; self.addCleanup(db.close)
        signals.schema(db)
        summary = signals.price_target_source_summary(db, now=datetime(2026, 11, 29, 3, 0, tzinfo=timezone.utc))
        self.assertEqual(summary['windowDays'], 7)
        self.assertEqual([s['feed'] for s in summary['feeds']], list(range(1, len(signals.PRICE_TARGET_SOURCE_IDS) + 1)))
        for entry in summary['feeds']:
            self.assertEqual(set(entry), {'feed', 'configured', 'acquiredTargetPosts', 'candidatePosts', 'eligiblePosts',
                                          'withheldReasons', 'latestEligiblePublishedAt', 'latestAcquiredAt'})
        # Public health never names an account.
        self.assertNotIn('aistocksavvy', json.dumps(summary).lower())
        self.assertNotIn('source', json.dumps(summary).lower())
        self.assertIn('"priceTargetFeeds": price_target_source_summary(db, sources=sources, now=current)',
                      (ROOT / 'scripts/research/signals.py').read_text())


def b64(value):
    return base64.urlsafe_b64encode(value).decode().rstrip('=')


def subscription(path):
    return {'endpoint': f'https://web.push.apple.com/push/{path}', 'keys': {'p256dh': b64(b'\x04' + b'k' * 64), 'auth': b64(b'a' * 16)}}


class IndicatorDefaultTests(unittest.TestCase):
    def setUp(self):
        self.tmp = tempfile.TemporaryDirectory()
        self.db = push.connect(Path(self.tmp.name) / 'push.sqlite')
        self.env = patch.dict(os.environ, {'WEB_PUSH_ALLOW_PILOT': 'true', 'WEB_PUSH_ENABLED': 'true', 'WEB_PUSH_PRIVATE_KEY': 'test',
                                           'WEB_PUSH_PUBLIC_KEY': 'test', 'WEB_PUSH_SUBJECT': 'mailto:test@example.com'})
        self.env.start()
        self.now = datetime(2026, 11, 29, 3, 0, tzinfo=timezone.utc).timestamp()

    def tearDown(self):
        self.env.stop(); self.db.close(); self.tmp.cleanup()

    def register(self, path):
        push.register_member(self.db, {'memberId': 'user_1', 'accessExpiresAt': self.now + 3600, 'subscription': subscription(path),
                                       'allTargets': True, 'language': 'ja'}, {'NVDA'}, self.now)
        return self.db.execute('SELECT * FROM push_devices ORDER BY since DESC, rowid DESC').fetchone()

    def test_a_new_device_starts_with_all_ten(self):
        device = self.register('new-phone')
        self.assertEqual(push.economic_kinds(device), list(push.ECON_KINDS))
        self.assertEqual(len(push.ECON_KINDS), 10)

    def test_stored_settings_are_never_rewritten(self):
        self.register('old-phone')
        for stored in (push.ECON_DEFAULT_SEVEN, ['jobs', 'cpi'], push.ECON_DEFAULT_BEFORE_PPI):
            with self.db:
                self.db.execute('UPDATE push_devices SET econ_kinds=?', (json.dumps(stored),))
            device = self.register('old-phone')  # the same device registers again
            expected = push.ECON_DEFAULT_SEVEN if stored == push.ECON_DEFAULT_BEFORE_PPI else stored
            self.assertEqual(push.economic_kinds(device), expected)


if __name__ == '__main__':
    unittest.main()


class EconAllTenMigrationTests(unittest.TestCase):
    """Owner, Nov 29 (no real members yet): devices registered before today also get all ten indicators, once."""

    def test_existing_devices_get_all_ten_exactly_once(self):
        with tempfile.TemporaryDirectory() as tmp:
            path = Path(tmp) / 'push.sqlite'
            # A database from before the migration: two devices with the earlier default and a member's own choice.
            db = push.connect(path)
            with db:
                db.execute('DELETE FROM push_migrations')
                for device, kinds in (('a', push.ECON_DEFAULT_SEVEN), ('b', ['jobs', 'cpi']), ('c', push.ECON_DEFAULT_BEFORE_PPI)):
                    db.execute('INSERT INTO push_devices (id,subscription,tickers,language,since,active,econ_kinds) VALUES(?,?,?,?,?,1,?)',
                               (device, '{}', '["*"]', 'ja', 0, json.dumps(kinds)))
            db.close()
            db = push.connect(path)  # the monitor starts
            for row in db.execute('SELECT * FROM push_devices'):
                self.assertEqual(push.economic_kinds(row), list(push.ECON_KINDS), row['id'])
            marker = db.execute('SELECT applied_at FROM push_migrations WHERE name=?', (push.ECON_ALL_TEN_MIGRATION,)).fetchone()
            self.assertIsNotNone(marker)
            # A member then turns some off; later starts never undo it.
            with db:
                db.execute("UPDATE push_devices SET econ_kinds=? WHERE id='b'", (json.dumps(['jobs']),))
            db.close()
            for _ in range(2):
                db = push.connect(path)
                self.assertEqual(json.loads(db.execute("SELECT econ_kinds FROM push_devices WHERE id='b'").fetchone()[0]), ['jobs'])
                self.assertEqual(db.execute('SELECT COUNT(*) FROM push_migrations').fetchone()[0], 1)
                db.close()

    def test_a_new_database_records_the_migration_without_devices(self):
        with tempfile.TemporaryDirectory() as tmp:
            db = push.connect(Path(tmp) / 'push.sqlite')
            self.assertIsNotNone(db.execute('SELECT 1 FROM push_migrations WHERE name=?', (push.ECON_ALL_TEN_MIGRATION,)).fetchone())
            db.close()
