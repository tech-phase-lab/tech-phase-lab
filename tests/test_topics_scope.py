"""Owner, Dec 6 (注目トピックの範囲): ハイテク速報 covers the 22 watched stocks; 注目トピック covers market news and every other large-cap
tech stock, and must feel like news that is always moving. The public feed serves the market and the other companies for 72 hours
with higher caps, TV and talk channels and market-stream lifestyle stories are dropped before translation, and the site's copies of
these numbers and patterns stay in step. Offline: no provider or model calls."""
import re
import sys
import tempfile
import unittest
import unittest.mock
from datetime import datetime, timedelta, timezone
from pathlib import Path

ROOT = Path(__file__).resolve().parents[1]
sys.path.insert(0, str(ROOT / 'scripts' / 'research'))
import company_wire  # noqa: E402

NOW = datetime(2026, 12, 7, 3, 0, tzinfo=timezone.utc)   # a Monday morning in Japan


class TopicFeedTests(unittest.TestCase):
    def setUp(self):
        self.dir = tempfile.TemporaryDirectory()
        self.path = str(Path(self.dir.name) / 'db.sqlite')
        self.count = 0

    def tearDown(self):
        self.dir.cleanup()

    def add(self, ticker, hours_ago, title=None, translated=True, publisher='Reuters', source='stocknews'):
        """One stored headline published ``hours_ago`` before NOW, translated unless told otherwise."""
        self.count += 1
        title = title or f'{ticker} headline number {self.count} about chips'
        row = {'ticker': ticker, 'source': source, 'title': title, 'publisher': publisher,
               'url': f'https://news.example/{ticker}/{self.count}', 'published': NOW - timedelta(hours=hours_ago)}
        with company_wire.connect(self.path) as db:
            company_wire.schema_translation(db)
            company_wire.store(db, [row], 'Name', seen_at=NOW - timedelta(hours=hours_ago))
            if translated:
                db.execute('INSERT OR IGNORE INTO company_wire_article_ja(article,title_ja,model,created_at,short_ja,summary_ja) VALUES(?,?,?,?,?,?)',
                           (company_wire.article_id(title), f'日本語の見出し{self.count}', 'test-model', NOW.isoformat(), '', ''))
            db.commit()
        return title

    def feed(self):
        with company_wire.connect(self.path) as db:
            return company_wire.public_feed(db, now_ts=NOW.timestamp())['items']

    def test_the_market_and_other_companies_are_served_for_72_hours_newest_first(self):
        """A weekend: Friday's market news and other companies' stories are still on 注目トピック on Monday morning."""
        self.add('MKT', 60, 'Friday market story about the Fed')
        self.add('AAPL', 70, 'Apple story from Friday')
        self.add('MKT', 2, 'Monday market story about yields')
        self.add('MKT', 80, 'Thursday market story past the window')
        self.add('NVDA', 30, 'Nvidia story from yesterday')
        items = self.feed()
        self.assertEqual([r['titleEn'] for r in items['MKT']], ['Monday market story about yields', 'Friday market story about the Fed'])
        self.assertEqual([r['titleEn'] for r in items['AAPL']], ['Apple story from Friday'])
        # The watched companies (ハイテク速報) keep their 24 hours.
        self.assertNotIn('NVDA', items)
        self.assertEqual(company_wire.PUBLIC_TOPIC_HOURS, 72)
        self.assertEqual(company_wire.PUBLIC_HOURS, 24)

    def test_busy_market_and_company_days_are_not_cut_to_ten(self):
        for i in range(70):
            self.add('MKT', 1 + i * 0.5)
        for i in range(25):
            self.add('AAPL', 1 + i * 0.5)
        for i in range(30):
            self.add('NVDA', 1 + i * 0.1)
        items = self.feed()
        self.assertEqual(len(items['MKT']), company_wire.PUBLIC_MARKET_ROWS)
        self.assertEqual(len(items['AAPL']), company_wire.PUBLIC_TOPIC_PER_COMPANY)
        self.assertGreater(company_wire.PUBLIC_MARKET_ROWS, company_wire.PUBLIC_PER_COMPANY)
        self.assertGreater(company_wire.PUBLIC_TOPIC_PER_COMPANY, company_wire.PUBLIC_PER_COMPANY)
        published = [r['publishedAt'] for r in items['MKT']]
        self.assertEqual(published, sorted(published, reverse=True), 'newest first')
        # A watched company keeps its own allowance (ハイテク速報 is unchanged).
        self.assertEqual(len(items['NVDA']), company_wire.PUBLIC_PER_COMPANY)

    def test_all_the_extra_rows_together_stay_under_their_cap(self):
        for i in range(40):
            for ticker in ('AAA', 'BBB', 'CCC'):
                self.add(ticker, 1 + i)
        with unittest.mock.patch.object(company_wire, 'PUBLIC_TOPIC_ROWS', 25):
            items = self.feed()
        self.assertEqual(sum(len(rows) for rows in items.values()), 25)

    def test_the_home_keeps_its_24_hours_and_ten_rows_per_company(self):
        """Owner, Dec 6: the home band and list read the same feed but have not changed; rows past the home's window or cap are marked
        topicOnly, so only 注目トピック shows them."""
        for i in range(14):
            self.add('MKT', 1 + i)
        self.add('MKT', 30, 'Market story from yesterday morning')
        self.add('AAPL', 50, 'Apple story from two days ago')
        self.add('AAPL', 3, 'Apple story from today')
        items = self.feed()
        home = [r for r in items['MKT'] if not r.get('topicOnly')]
        self.assertEqual(len(home), company_wire.PUBLIC_PER_COMPANY)
        self.assertEqual([r['titleEn'] for r in home], [r['titleEn'] for r in items['MKT'][:company_wire.PUBLIC_PER_COMPANY]], 'the newest ten')
        self.assertEqual(len(items['MKT']), 15)
        self.assertTrue(next(r for r in items['MKT'] if r['titleEn'] == 'Market story from yesterday morning')['topicOnly'])
        self.assertEqual({r['titleEn']: r.get('topicOnly', False) for r in items['AAPL']},
                         {'Apple story from today': False, 'Apple story from two days ago': True})

    def test_tv_channels_are_dropped_before_translation_and_lifestyle_is_left_to_the_model(self):
        self.add('MKT', 1, 'Trump Puts Chips at Center of National Security', translated=False, publisher='Bloomberg Markets and Finance')
        self.add('MKT', 1, 'Fed officials weigh a December cut', translated=False, publisher='CNBC Television')
        self.add('MKT', 1, 'The Boss Behind the Ikon Ski Pass Bets There Is Still Room to Grow', translated=False, publisher='WSJ')
        self.add('MKT', 1, 'Carnival raises its outlook as cruise bookings hit a record', translated=False, publisher='Reuters')
        with company_wire.connect(self.path) as db:
            company_wire.schema_translation(db)
            company_wire.prefilter(db, NOW.timestamp())
            pending = [r['title'] for r in company_wire.pending_rows(db, NOW.timestamp())]
        # No keyword filter (owner, Dec 6): the ski-pass profile goes to the model, which judges it off-topic by the prompt rules.
        self.assertEqual(sorted(pending), ['Carnival raises its outlook as cruise bookings hit a record',
                                           'The Boss Behind the Ikon Ski Pass Bets There Is Still Room to Grow'])
        self.assertFalse(hasattr(company_wire, 'MARKET_OFF_TOPIC'))


class RelevancePromptTests(unittest.TestCase):
    """Owner, Dec 6 (「市場のことは？有事は？ゴールドとかは？米国の優秀な企業、有名企業とかは普通に配信してほしい」)."""
    def setUp(self):
        start = company_wire.POLICY.index('Also judge relevance')
        self.rule = company_wire.POLICY[start:company_wire.POLICY.index('\n', start)]
        self.relevant, self.off = self.rule.split('Only these are "off-topic":')

    def test_markets_emergencies_gold_and_well_known_us_companies_are_relevant(self):
        for phrase in ('a Fed decision', 'wars, geopolitics and emergencies', 'gold, silver, copper', 'the dollar', 'JPMorgan', 'Walmart',
                       'Costco', 'Lilly', 'Disney', 'Carnival', 'Nike', "McDonald's", 'Starbucks', 'Boeing', 'Caterpillar', 'Berkshire',
                       'any sector', 'results, deals, guidance', 'a Bitcoin crash', 'US high-tech companies', 'stock indices', 'jobs data'):
            self.assertIn(phrase, self.relevant, phrase)
        for word in ('Disney', 'Carnival', 'Walmart', 'JPMorgan', 'gold', 'Fed', 'war'):
            self.assertNotIn(word, self.off, word)

    def test_only_lifestyle_features_celebrity_sports_local_and_small_companies_are_off_topic(self):
        self.assertIn('"The Boss Behind the Ikon Ski Pass Bets There Is Still Room to Grow" = off-topic', self.off)
        for phrase in ('travel tips', 'recipes', 'celebrity', 'sports results', 'local news', 'small or little-known companies outside high tech'):
            self.assertIn(phrase, self.off, phrase)
        # The old blanket exclusions are gone.
        for phrase in ('Consumer goods, retail, banks and insurers', 'health and pharma', 'crypto, sports'):
            self.assertNotIn(phrase, self.rule, phrase)


class InStepTests(unittest.TestCase):
    """The site's copies of the monitor's numbers and patterns."""
    def test_the_site_keeps_as_many_rows_of_one_company_as_the_monitor_sends(self):
        source = (ROOT / 'lib' / 'research' / 'company-wire.ts').read_text()
        self.assertEqual(int(re.search(r'export const WIRE_ROWS_MAX = (\d+);', source).group(1)), company_wire.PUBLIC_MARKET_ROWS)
        self.assertGreaterEqual(company_wire.PUBLIC_MARKET_ROWS, company_wire.PUBLIC_TOPIC_PER_COMPANY)
        self.assertGreaterEqual(company_wire.PUBLIC_MARKET_ROWS, company_wire.PUBLIC_PER_COMPANY + company_wire.PUBLIC_UNTRANSLATED)

    def test_the_tv_pattern_matches_the_sites(self):
        source = (ROOT / 'lib' / 'research' / 'topic-noise.ts').read_text()
        tv = re.search(r'const TV_PUBLISHER = /(.*?)/i;', source).group(1)
        self.assertEqual(tv, company_wire.TALK_PUBLISHER.pattern)


if __name__ == '__main__':
    unittest.main()
