"""Dec 19 (owner: 「絶対に入れたほうがいい」): market-wide official releases are Research Note articles.

- MACRO-FED: the Federal Reserve's monetary-policy press releases (federalreserve.gov/feeds/press_monetary.xml) and the FOMC minutes
  (linked from the FOMC meeting calendar). FOMC statements and minutes are in; discount-rate meeting minutes, schedules and task forces
  are not. An FOMC statement is given the previous statement the monitor holds, so the article can say what changed.
- MACRO-UST: the Treasury's press releases (home.treasury.gov/news/press-releases). Refunding, borrowing estimates, budget results and
  capital-flow data are in; sanctions, readouts, FinCEN, FATF and other administrative items are not; the rest go to the relevance model.
- MACRO-BLS: the jobs report and CPI, from the BLS release pages the monitor already stores for its economic indicators (no new request).
The ids start with MACRO-, which no listed ticker can; the app shows them as FRB / 米財務省 / 米労働省 with no stock page.
"""
import json
from pathlib import Path
import sys
import tempfile
import unittest

sys.path.insert(0, str(Path(__file__).resolve().parents[1] / 'scripts/research'))
import monitor  # noqa: E402
import official_research as research  # noqa: E402
import research_note_article as article  # noqa: E402
import research_note_selection as selection  # noqa: E402
import signals  # noqa: E402

FED = 'https://www.federalreserve.gov'
STATEMENT = ('Federal Reserve Board - Federal Reserve issues FOMC statement\nPress Release\nDecember 09, 2026\n'
             'The Federal Open Market Committee approved the following statement for release by a 12-0 vote:\n'
             'The Committee decided to raise the target range for the federal funds rate by 1/4 percentage point to 4 to 4-1/4 percent. '
             + 'Economic activity is expanding at a strong pace and inflation remains elevated. ' * 20)
PREVIOUS = ('Federal Reserve Board - Federal Reserve issues FOMC statement\nPress Release\nOctober 28, 2026\n'
            'The Committee decided to maintain the target range for the federal funds rate at 3-3/4 to 4 percent. '
            + 'Job gains have kept pace with the workforce. ' * 30)
MINUTES = ('The Fed - Monetary Policy:\nFOMC Minutes\nMinutes of the Federal Open Market Committee\nOctober 27–28, 2026\n'
           + 'The staff presented an assessment of financial stability vulnerabilities. ' * 30)
TREASURY = ('WASHINGTON - The U.S. Department of the Treasury today released Treasury International Capital (TIC) data for October 2026. '
            + 'The sum total in October of all net foreign acquisitions was a net TIC inflow of $19.1 billion. ' * 20)
CPI = """Consumer Price Index Summary
Transmission of material in this release is embargoed until
8:30 a.m. (ET) Thursday, December 10, 2026 USDL-26-1800
CONSUMER PRICE INDEX - NOVEMBER 2026
The Consumer Price Index for All Urban Consumers (CPI-U) increased 0.4 percent on a seasonally adjusted basis in November after rising 0.6 percent in October, the U.S. Bureau of Labor Statistics reported today. Over the last 12 months, the all items index increased 3.9 percent before seasonal adjustment.
The index for all items less food and energy rose 0.3 percent in November, as it did in October.
The all items index rose 3.9 percent for the 12 months ending November, a larger increase than the 3.7-percent increase reported for the 12 months ending in October. The all items less food and energy index rose 2.7 percent over the year, following a 2.6-percent increase over the 12 months ending October.
""" + 'The shelter index increased 0.3 percent in November and accounted for over half of the monthly all items increase.\n' * 8


class ProviderTests(unittest.TestCase):
    def test_fed_and_treasury_are_research_note_only_sources_with_non_ticker_ids(self):
        for ticker, index in (('MACRO-FED', FED + '/feeds/press_monetary.xml'), ('MACRO-UST', 'https://home.treasury.gov/news/press-releases')):
            with self.subTest(ticker):
                provider = monitor.PROVIDERS[ticker]
                self.assertEqual(provider['scope'], 'notes')
                self.assertEqual(provider['indexUrl'], index)
                self.assertNotIn('supplementalSources', provider)  # no SEC filings
                self.assertNotRegex(ticker, r'^[A-Z]{1,5}$')
        self.assertEqual(monitor.PROVIDERS['MACRO-FED']['parallelSources'][0]['url'], FED + '/monetarypolicy/fomccalendars.htm')

    def test_article_rules(self):
        for url, ticker in ((FED + '/newsevents/pressreleases/monetary20261209a.htm', 'MACRO-FED'),
                            (FED + '/monetarypolicy/fomcminutes20261028.htm', 'MACRO-FED'),
                            ('https://home.treasury.gov/news/press-releases/sb0712/', 'MACRO-UST')):
            self.assertEqual(monitor.article_url(url, ticker), url)
        for url, ticker in ((FED + '/newsevents/pressreleases/monetary20261209a1.htm', 'MACRO-FED'),  # implementation note
                            (FED + '/monetarypolicy/files/fomcminutes20261028.pdf', 'MACRO-FED'),
                            (FED + '/newsevents/pressreleases/bcreg20261209a.htm', 'MACRO-FED'),
                            ('https://home.treasury.gov/news/press-releases/readouts', 'MACRO-UST'),
                            ('https://home.treasury.gov/news/press-releases/?page=2', 'MACRO-UST')):
            self.assertIsNone(monitor.article_url(url, ticker))

    def test_the_lists_give_their_releases(self):
        rss = (b'<?xml version="1.0"?><rss version="2.0"><channel><item><title>Federal Reserve issues FOMC statement</title>'
               b'<link>https://www.federalreserve.gov/newsevents/pressreleases/monetary20261209a.htm</link>'
               b'<pubDate>Wed, 09 Dec 2026 19:00:00 GMT</pubDate></item></channel></rss>')
        links = monitor.feed_links(rss, 'MACRO-FED', 'application/rss+xml', FED + '/feeds/press_monetary.xml')
        self.assertEqual(links[FED + '/newsevents/pressreleases/monetary20261209a.htm']['publishedOn'], '2026-12-09')
        calendar = (b'<a href="/monetarypolicy/fomcminutes20261028.htm">HTML</a><a href="/monetarypolicy/files/fomcminutes20261028.pdf">PDF</a>'
                    b'<a href="/newsevents/pressreleases/monetary20261209a1.htm">Implementation Note</a>')
        self.assertEqual(sorted(monitor.discover_links(calendar, 'text/html', 'MACRO-FED', monitor.PROVIDERS['MACRO-FED']['parallelSources'][0])),
                         [FED + '/monetarypolicy/fomcminutes20261028.htm'])
        page = (b'<h3><a href=/news/press-releases/sb0712/ hreflang=en>Treasury International Capital Data for October</a></h3>'
                b'<a href=/news/press-releases/readouts>Readouts</a><a href=/news/press-releases/?page=2>2</a>')
        links = monitor.discover_links(page, 'text/html', 'MACRO-UST', {'url': 'https://home.treasury.gov/news/press-releases', 'format': 'html'})
        self.assertEqual(links, {'https://home.treasury.gov/news/press-releases/sb0712/': 'Treasury International Capital Data for October'})


class RuleTests(unittest.TestCase):
    def test_market_moving_releases_are_in_and_routine_ones_out(self):
        cases = [
            ('MACRO-FED', 'Federal Reserve issues FOMC statement', 'monetary'),
            ('MACRO-FED', 'Minutes of the Federal Open Market Committee, October 27-28, 2026', 'monetary'),
            ('MACRO-FED', "Minutes of the Board's discount rate meetings on October 19 and October 28, 2026", 'exclude'),
            ('MACRO-FED', 'Federal Reserve announces revised tentative schedule of Federal Open Market Committee meetings in 2027', 'exclude'),
            ('MACRO-FED', 'Federal Reserve announces the leadership and objectives of its task forces', 'exclude'),
            ('MACRO-UST', 'Quarterly Refunding Statement of Assistant Secretary for Financial Markets', 'fiscal'),
            ('MACRO-UST', 'Treasury Announces Marketable Borrowing Estimates', 'fiscal'),
            ('MACRO-UST', 'Treasury International Capital Data for October', 'fiscal'),
            ('MACRO-UST', 'Treasury Sanctions Corruption-Fueled Bahamian Drug Trafficking Network', 'exclude'),
            ('MACRO-UST', 'READOUT: Secretary Bessent’s Meeting with French President Emmanuel Macron', 'exclude'),
            ('MACRO-UST', 'FinCEN Analysis Reveals $319 Billion Linked to Identity-Related Suspicious Activity', 'exclude'),
            ('MACRO-UST', 'FATF Report Recognizes U.S. Leadership in Combating Illicit Finance', 'exclude'),
            ('MACRO-UST', 'Treasury Announces Draft IRA Provider Criteria For TrumpIRA.gov', 'exclude'),
            ('MACRO-UST', 'Treasury Releases Statement on Housing Finance Reform', None),  # the relevance model decides
            ('MACRO-BLS', 'U.S. November CPI: headline +0.4% MoM / +3.9% YoY; core +0.3% MoM / +2.7% YoY', 'economic-data'),
            ('MACRO-XYZ', 'Anything', 'exclude'),
        ]
        for ticker, title, expected in cases:
            with self.subTest(title):
                self.assertEqual(selection.classify_macro(ticker, title), expected)

    def test_the_model_answers_macro_for_a_government_release_only(self):
        items = [{'ticker': 'MACRO-UST'}, {'ticker': 'NVDA'}, {'ticker': 'MACRO-UST'}, {'ticker': 'AAPL'}]
        verdicts = [{'id': 'n0', 'relevant': True, 'category': 'macro'}, {'id': 'n1', 'relevant': True, 'category': 'macro'},
                    {'id': 'n2', 'relevant': True, 'category': 'regulation'}, {'id': 'n3', 'relevant': True, 'category': 'product'}]
        response = {'status': 'completed', 'output': [{'type': 'message', 'content': [{'type': 'output_text', 'text': json.dumps({'verdicts': verdicts})}]}]}
        self.assertEqual(selection._parse(response, items), {0: (True, 'macro'), 1: (False, 'none'), 2: (False, 'none'), 3: (True, 'product')})
        self.assertIn('macro', selection.response_schema()['properties']['verdicts']['items']['properties']['category']['enum'])
        self.assertIn('MACRO-', selection.POLICY)
        self.assertIn('sanctions', selection.POLICY)


class CollectionTests(unittest.TestCase):
    def setUp(self):
        self.tmp = tempfile.TemporaryDirectory()
        self.addCleanup(self.tmp.cleanup)
        self.path = Path(self.tmp.name) / 'db.sqlite'
        self.reference = article.datetime(2026, 12, 19, 6, tzinfo=article.timezone.utc)

    def add(self, db, ticker, url, title, body, published_on='2026-12-16', event=True):
        sha = 'sha-' + url[-20:]
        db.execute('INSERT INTO sources(url,ticker,title,published_on,discovered_at,sha256,status) VALUES(?,?,?,?,?,?,?)',
                   (url, ticker, title, published_on, '2026-12-16T21:00:00+00:00', sha, 'new'))
        if event:
            db.execute('INSERT INTO release_events(url,ticker,detected_at) VALUES(?,?,?)', (url, ticker, '2026-12-16T21:00:00+00:00'))
        db.execute('INSERT INTO source_revisions(url,sha256,observed_at,extracted_text,extracted_chars) VALUES(?,?,?,?,?)',
                   (url, sha, '2026-12-16T21:00:00+00:00', body, len(body)))

    def test_fed_and_treasury_releases_become_sources_with_their_category(self):
        with research.connect(self.path) as db:
            statement = FED + '/newsevents/pressreleases/monetary20261209a.htm'
            self.add(db, 'MACRO-FED', FED + '/newsevents/pressreleases/monetary20261028a.htm', 'Federal Reserve issues FOMC statement', PREVIOUS,
                     published_on='2026-10-28', event=False)  # read before: the baseline the comparison comes from
            self.add(db, 'MACRO-FED', statement, 'Federal Reserve issues FOMC statement', STATEMENT, published_on='2026-12-09')
            self.add(db, 'MACRO-FED', FED + '/monetarypolicy/fomcminutes20261028.htm', 'HTML', MINUTES, published_on=None)
            self.add(db, 'MACRO-FED', FED + '/newsevents/pressreleases/monetary20261124a.htm',
                     "Minutes of the Board's discount rate meetings on October 19 and October 28, 2026", STATEMENT, published_on='2026-11-24')
            self.add(db, 'MACRO-UST', 'https://home.treasury.gov/news/press-releases/sb0712/', 'Treasury International Capital Data for October',
                     TREASURY, published_on='2026-12-15')
            self.add(db, 'MACRO-UST', 'https://home.treasury.gov/news/press-releases/sb0716/',
                     'Treasury Sanctions Corruption-Fueled Bahamian Drug Trafficking Network', TREASURY, published_on='2026-12-16')
            waiting = []
            self.add(db, 'MACRO-UST', 'https://home.treasury.gov/news/press-releases/sb0719/', 'Treasury Releases Statement on Housing Finance Reform',
                     TREASURY, published_on='2026-12-17')
            found = article.collected_releases(db, self.reference, undecided=waiting)
        by_title = {s['title']: s for s in found}
        self.assertEqual(sorted(by_title), ['Federal Reserve issues FOMC statement', 'Minutes of the Federal Open Market Committee, October 27–28, 2026',
                                            'Treasury International Capital Data for October'])
        fomc = by_title['Federal Reserve issues FOMC statement']
        self.assertEqual((fomc['ticker'], fomc['meta']['category'], fomc['meta']['kind'], fomc['meta']['publisher']),
                         ('MACRO-FED', 'monetary', 'product', 'Federal Reserve'))
        self.assertRegex(fomc['id'], r'^ir-release-\d+$')
        # The previous statement follows, marked, so "what changed" comes from the two texts.
        self.assertTrue(fomc['body'].startswith(STATEMENT))
        self.assertIn('Previous FOMC statement, released October 28, 2026 (for comparison only; not part of this release):', fomc['body'])
        self.assertIn('3-3/4 to 4 percent', fomc['body'])
        self.assertEqual(by_title['Minutes of the Federal Open Market Committee, October 27–28, 2026']['body'], MINUTES)
        self.assertEqual(by_title['Treasury International Capital Data for October']['meta']['category'], 'fiscal')
        self.assertEqual([w['title'] for w in waiting], ['Treasury Releases Statement on Housing Finance Reform'])
        self.assertEqual(waiting[0]['ticker'], 'MACRO-UST')
        # Once the model says macro, the release is in with its source's category.
        with research.connect(self.path) as db:
            selection.release_schema(db)
            db.execute('INSERT INTO research_note_release_relevance(release_id,sha,relevant,category,checked_at,model,policy) VALUES(?,?,?,?,?,?,?)',
                       (waiting[0]['id'], waiting[0]['sha'], 1, 'macro', '2026-12-19T00:00:00+00:00', 'm', selection.POLICY_VERSION))
            found = article.collected_releases(db, self.reference)
        [housing] = [s for s in found if s['title'].startswith('Treasury Releases')]
        self.assertEqual(housing['meta']['category'], 'fiscal')

    def test_jobs_report_and_cpi_come_from_the_stored_bls_pages(self):
        with research.connect(self.path) as db:
            signals.schema(db)
            url = 'https://www.bls.gov/news.release/archives/cpi_12102026.htm'
            for source_id, page_url, text in (('bls-cpi', url, CPI), ('bls-cpi', 'https://www.bls.gov/news.release/cpi.nr0.htm', 'Not a release.')):
                db.execute('INSERT INTO signal_documents VALUES(?,?,?,?,?,?,?)', (source_id, page_url, 'sha-' + page_url[-8:], 'BLS', text,
                                                                                  '2026-12-10T13:30:00+00:00', '2026-12-10T13:30:00+00:00'))
                db.execute('''INSERT INTO signal_events(source_id,url,sha,previous_sha,title,tickers_json,matches_json,event_kind,published_at,
                  observed_at,excerpt,diff,truncated) VALUES(?,?,?,?,?,?,?,?,?,?,?,?,?)''',
                           (source_id, page_url, 'sha-' + page_url[-8:], '', 'BLS', '[]', '{}', 'new', None, '2026-12-10T13:30:00+00:00', '', '', 0))
            found = article.bls_releases(db, self.reference)
            ids = [s['id'] for s in article.note_sources(db, self.reference)]
        [cpi] = found
        self.assertRegex(cpi['id'], r'^macro-bls-\d+$')
        self.assertIn(cpi['id'], ids)
        self.assertEqual((cpi['ticker'], cpi['url'], cpi['body']), ('MACRO-BLS', url, CPI))
        self.assertEqual(cpi['meta']['category'], 'economic-data')
        self.assertEqual(cpi['meta']['publishedOn'], '2026-12-10')
        self.assertEqual(cpi['meta']['publisher'], 'U.S. Bureau of Labor Statistics')
        self.assertTrue(cpi['title'].startswith('U.S. November CPI'))
        # Older than the Research Note's window: not a source.
        with research.connect(self.path) as db:
            self.assertEqual(article.bls_releases(db, self.reference + article.timedelta(days=40)), [])

    def test_the_writer_gets_the_market_wide_instructions_and_no_ticker(self):
        payload = article.request_payload('m', {'ticker': 'MACRO-FED', 'title': 'Federal Reserve issues FOMC statement', 'body': STATEMENT})
        self.assertIs(payload['instructions'], article.MACRO_POLICY)
        data = json.loads(payload['input'])
        self.assertEqual(data['publisher'], 'Federal Reserve (FRB)')
        self.assertNotIn('ticker', data)
        for rule in ('600 to 900 characters', 'verbatim', 'what changed', 'publish false'):
            self.assertIn(rule, article.MACRO_POLICY)
        company = article.request_payload('m', {'ticker': 'NVDA', 'title': 't', 'body': 'b'})
        self.assertIs(company['instructions'], article.POLICY)

    def test_fed_fractions_count_as_the_same_decimal(self):
        facts = article.stated_facts(STATEMENT + ' The previous range was 3-3/4 to 4 percent.')
        self.assertEqual(article.unstated('FRBは政策金利を0.25%ポイント引き上げ、4〜4.25%とした。前回は3.75〜4%。', facts), [])
        self.assertEqual(article.unstated('0.5%ポイントの利上げ', facts), ['0.5'])

    def test_a_market_wide_article_is_withdrawn_only_by_its_own_rules(self):
        with research.connect(self.path) as db:
            test = article.withdrawn(db)
        minutes = {'ticker': 'MACRO-FED', 'sourceTitle': 'Minutes of the Federal Open Market Committee, October 27-28, 2026'}
        self.assertFalse(test('ir-release-1', minutes))
        self.assertTrue(test('ir-release-2', {'ticker': 'MACRO-UST', 'sourceTitle': 'Treasury Sanctions a Network'}))


class OldFedReleaseTests(unittest.TestCase):
    """Dec 19: the FOMC calendar links past years' statements and minutes with no date. ir-release-3149, the Nov 1, 2023 statement,
    was written and served as a Dec 19, 2026 article. A release's own date decides; an old one is not offered and is withdrawn."""
    setUp = CollectionTests.setUp
    add = CollectionTests.add

    def test_an_old_statement_or_minutes_is_not_offered_and_a_recent_one_keeps_its_own_date(self):
        old_statement = FED + '/newsevents/pressreleases/monetary20231101a.htm'
        old_minutes = FED + '/monetarypolicy/fomcminutes20250917.htm'
        new_minutes = FED + '/monetarypolicy/fomcminutes20261028.htm'
        with research.connect(self.path) as db:
            self.add(db, 'MACRO-FED', old_statement, 'Federal Reserve issues FOMC statement', STATEMENT, published_on=None)
            self.add(db, 'MACRO-FED', old_minutes, 'HTML', MINUTES, published_on=None)
            self.add(db, 'MACRO-FED', new_minutes, 'HTML', MINUTES + '\nLast Update:\n   November 20, 2026\n', published_on=None)
            found = article.collected_releases(db, self.reference)
        self.assertEqual([s['url'] for s in found], [new_minutes])
        self.assertEqual((found[0]['meta']['publishedOn'], found[0]['meta']['dateBasis']), ('2026-11-20', 'publication'))

    def test_release_dates(self):
        self.assertEqual(article.fed_release_date(FED + '/newsevents/pressreleases/monetary20231101a.htm', ''), '2023-11-01')
        self.assertEqual(article.fed_release_date(FED + '/monetarypolicy/fomcminutes20261028.htm', 'Last Update:\n November 18, 2026'),
                         '2026-11-18')
        self.assertIsNone(article.fed_release_date(FED + '/monetarypolicy/fomcminutes20261028.htm', 'no date here'))
        self.assertIsNone(article.fed_release_date('https://home.treasury.gov/news/press-releases/sb0712/', ''))

    def test_the_served_2023_statement_is_withdrawn_and_a_current_one_is_not(self):
        with research.connect(self.path) as db:
            test = article.withdrawn(db)
        title = 'Federal Reserve issues FOMC statement'
        self.assertTrue(test('ir-release-3149', {'ticker': 'MACRO-FED', 'sourceTitle': title, 'publishedOn': '2026-12-19',
                                                 'url': FED + '/newsevents/pressreleases/monetary20231101a.htm'}))
        self.assertFalse(test('ir-release-9', {'ticker': 'MACRO-FED', 'sourceTitle': title, 'publishedOn': '2026-12-19',
                                               'url': FED + '/newsevents/pressreleases/monetary20261209a.htm'}))
        self.assertTrue(test('ir-release-10', {'ticker': 'MACRO-FED', 'sourceTitle': 'Minutes of the Federal Open Market Committee, July 29-30, 2025',
                                               'publishedOn': '2026-12-19', 'url': FED + '/monetarypolicy/fomcminutes20250730.htm'}))


if __name__ == '__main__':
    unittest.main()
