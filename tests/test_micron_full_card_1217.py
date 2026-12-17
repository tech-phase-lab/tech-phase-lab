"""Owner, Dec 17 (「今日6時のMU決算マジで頼みますね。取得できる範囲は全部書くように。」): Micron's flash carries every figure its fixed
tables print, read from the real fiscal Q4 2026 EX-99.1 (SEC 0000723125-26-000018, the monitor's own text extraction), and an
unreadable optional section never takes the headline figures down."""
from pathlib import Path
import sys
import hashlib
import tempfile
import unittest
from datetime import datetime, timezone
from unittest import mock

sys.path.insert(0, str(Path(__file__).resolve().parents[1] / 'scripts/research'))
import issuer_result_flash as flash
import monitor
import signals
import web_push
import release_extras

RAW = (Path(__file__).parent / 'fixtures' / 'micron-ex991-q4fy26-full.txt').read_text()
TEXT = ' '.join(RAW.split())  # one line, so a test can change one cell
URL = 'https://www.sec.gov/Archives/edgar/data/723125/000072312526000018/a2026q4ex991-pressrelease.htm'


def card(text=TEXT):
    return release_extras.supplement(text, flash.parse_with_sentences('MU', text, URL))


def facts(text=TEXT):
    return {f[0]: (f[1], f[2]) for f in card(text)['facts']}


CORE = {'revenue': ('$54.229B', '$11.315B'), 'eps': ('$32.87', '$2.83'), 'adjusted-eps': ('$33.42', '$3.03'),
        'net-income': ('$37.701B', '$3.201B'), 'operating-income': ('$43.751B', '$3.654B'),
        'gross-margin': ('86.8%', '44.7%'), 'adjusted-gross-margin': ('87.0%', '45.7%'),
        'guidance-revenue': ('$61.5B \u00b1 $1.5B', None), 'guidance-adjusted-eps': ('$38.15 \u00b1 $1.00', None)}
EXTRA = {
    'operating-expenses': ('$3.296B', '$1.4B'), 'adjusted-operating-expenses': ('$2.568B', '$1.214B'),
    'adjusted-operating-income': ('$44.636B', '$3.955B'), 'adjusted-net-income': ('$38.398B', '$3.469B'),
    'segment-cmbu-revenue': ('$16.283B', '$4.543B'), 'segment-cmbu-gross-margin': ('83%', '59%'), 'segment-cmbu-operating-margin': ('76%', '48%'),
    'segment-cdbu-revenue': ('$18.002B', '$1.577B'), 'segment-cdbu-gross-margin': ('90%', '41%'), 'segment-cdbu-operating-margin': ('85%', '25%'),
    'segment-mcbu-revenue': ('$13.114B', '$3.76B'), 'segment-mcbu-gross-margin': ('90%', '36%'), 'segment-mcbu-operating-margin': ('88%', '29%'),
    'segment-aebu-revenue': ('$6.824B', '$1.434B'), 'segment-aebu-gross-margin': ('84%', '31%'), 'segment-aebu-operating-margin': ('79%', '20%'),
    'operating-cash-flow': ('$43.973B', '$5.73B'), 'capex': ('$10.774B', '$4.927B'), 'free-cash-flow': ('$33.199B', '$803M'),
    'cash-and-investments': ('$73.48B', None), 'dividends': ('$0.15', None),
    'guidance-gross-margin': ('85.95%', None), 'guidance-adjusted-gross-margin': ('86.25%', None),
    'guidance-operating-expenses': ('$2.31B', None), 'guidance-adjusted-operating-expenses': ('$2.06B', None),
    'guidance-eps': ('$37.84 \u00b1 $1.00', None),
}


class MicronFullCard(unittest.TestCase):
    def test_every_figure_of_the_q4_fy26_release(self):
        self.assertEqual(facts(), {**CORE, **EXTRA})
        self.assertEqual(facts(RAW), {**CORE, **EXTRA}, 'the stored text keeps its line breaks')
        parsed = card()
        self.assertEqual(parsed['period'], 'Q4 FY2026')
        self.assertLessEqual(len(parsed['facts']), release_extras.MAX_FACTS)
        # the outlook stays last; the headline (revenue, then EPS) stays first
        keys = [f[0] for f in parsed['facts']]
        self.assertEqual(keys[:2], ['revenue', 'eps'])
        first_outlook = next(i for i, k in enumerate(keys) if k.startswith('guidance-'))
        self.assertTrue(all(k.startswith('guidance-') for k in keys[first_outlook:]))

    def test_labels_are_fixed_text_in_both_languages_and_fit_the_site_check(self):
        _, payload = flash.build('MU', URL, card(), '2026-09-30T20:02:22+00:00')
        by = {f['key']: f for f in payload['facts']}
        self.assertEqual((by['segment-cmbu-revenue']['ja'], by['segment-cmbu-revenue']['en']), ('クラウドメモリー', 'Cloud Memory'))
        self.assertEqual((by['segment-aebu-revenue']['ja'], by['segment-aebu-revenue']['en']), ('車載・組み込み', 'Auto & Embedded'))
        self.assertEqual(by['dividends']['en'], 'Quarterly dividend per share')
        self.assertEqual(by['free-cash-flow']['ja'], '調整後フリーキャッシュフロー')
        self.assertEqual(by['guidance-gross-margin']['ja'], '次四半期見通し 粗利益率')
        for f in payload['facts']:
            self.assertTrue(f['ja'] and f['en'] and len(f['ja']) <= 80 and len(f['en']) <= 80, f)
        # the year-ago column is carried as comparisons.yearAgo
        self.assertEqual(by['segment-cdbu-revenue']['comparisons'], {'yearAgo': '$1.577B'})

    def test_a_section_that_does_not_check_out_is_left_out_alone(self):
        core = set(CORE)
        # a unit row misread: the four units no longer add up to revenue -> no unit figures, everything else stays
        broken = facts(TEXT.replace('Core Data Center Business Unit Revenue $ 18,002', 'Core Data Center Business Unit Revenue $ 19,002'))
        self.assertFalse(any(k.startswith('segment-') for k in broken))
        self.assertTrue(core <= set(broken) and 'capex' in broken and 'guidance-eps' in broken)
        # cash flow that does not add up (OCF - capex != FCF) -> none of the three
        broken = facts(TEXT.replace('Adjusted free cash flow $ 33,199', 'Adjusted free cash flow $ 33,299'))
        self.assertFalse({'operating-cash-flow', 'capex', 'free-cash-flow'} & set(broken))
        self.assertTrue(core <= set(broken) and 'segment-cmbu-revenue' in broken)
        # the summary table's arithmetic (gross margin - opex = operating income) fails -> no opex / non-GAAP rows from it
        broken = facts(TEXT.replace('Operating expenses 3,296 1,738 1,400 2,568', 'Operating expenses 3,396 1,738 1,400 2,568'))
        self.assertFalse({'operating-expenses', 'adjusted-operating-expenses', 'adjusted-net-income'} & set(broken))
        self.assertTrue(core <= set(broken))
        # an outlook table for another quarter is not read
        broken = facts(TEXT.replace('FQ1-27 GAAP', 'FQ2-27 GAAP'))
        self.assertFalse({'guidance-gross-margin', 'guidance-eps', 'guidance-operating-expenses'} & set(broken))

    def test_missing_optional_sections_never_block_the_flash(self):
        stripped = TEXT
        for heading in ('Quarterly Business Unit Financial Results', 'GAAP net cash provided by operating activities',
                        'Business Outlook The following table', 'declared a quarterly dividend', 'Micron ended the year with cash'):
            stripped = stripped.replace(heading, 'X')
        got = facts(stripped)
        self.assertIn('revenue', got)
        self.assertFalse(any(k.startswith('segment-') or k in {'capex', 'free-cash-flow', 'dividends', 'cash-and-investments'} for k in got))
        # an exception inside one section is caught there
        original = release_extras._mu_money
        calls = []

        def boom(value):
            calls.append(value)
            raise RuntimeError('boom')
        release_extras._mu_money = boom
        try:
            got = facts()
        finally:
            release_extras._mu_money = original
        self.assertTrue(calls)
        self.assertTrue(set(CORE) <= set(got))
        self.assertFalse(any(k.startswith('segment-') for k in got))

    def test_other_companies_are_untouched(self):
        self.assertEqual(release_extras.micron_tables(' '.join(TEXT.replace('Micron Technology', 'Other Co').replace('MICRON TECHNOLOGY', 'OTHER').split()), 'Q4 FY2026'), [])
        self.assertEqual(release_extras.micron_tables(' '.join(TEXT.split()), None), [])


class MicronQ1FY27(unittest.TestCase):
    """The live release of Dec 17 (0000723125-26-000042, a2027q1ex991-pressrelease.htm): a first quarter (three columns), one gross-margin
    outlook for both bases, and 'marketable investments in debt securities'."""
    TEXT = (Path(__file__).parent / 'fixtures' / 'micron-ex991-q1fy27-full.txt').read_text()
    URL = 'https://www.sec.gov/Archives/edgar/data/723125/000072312526000042/a2027q1ex991-pressrelease.htm'

    def test_every_figure(self):
        parsed = release_extras.supplement(self.TEXT, flash.parse_with_sentences('MU', self.TEXT, self.URL))
        got = {f[0]: (f[1], f[2]) for f in parsed['facts']}
        self.assertEqual(parsed['period'], 'Q1 FY2027')
        self.assertEqual(len(got), 34)
        self.assertEqual(got['revenue'], ('$63.613B', '$13.643B'))
        self.assertEqual(got['adjusted-eps'], ('$39.93', '$4.77'))
        self.assertEqual(got['segment-cdbu-revenue'], ('$20.892B', '$2.379B'))
        self.assertEqual(got['free-cash-flow'], ('$36.515B', '$3.906B'))
        self.assertEqual(got['cash-and-investments'], ('$119.15B', None))
        self.assertEqual(got['guidance-gross-margin'], ('87%', None))
        self.assertNotIn('guidance-adjusted-gross-margin', got)
        self.assertEqual(got['guidance-revenue'], ('$68.0B \u00b1 $1.5B', None))
        self.assertEqual(got['guidance-eps'], ('$43.15 \u00b1 $1.00', None))
        self.assertEqual(got['guidance-adjusted-operating-expenses'], ('$2.39B', None))


class StoredQ1CardIsCorrected(unittest.TestCase):
    """Tonight's MU flash was published at 21:08:53 by the parser without the extra tables (10 figures). The next read of the same
    stored release by this code fills in the rest as a correction: the first figures, the time it reached the site and the phone alert
    stay as they were."""
    URL = 'https://www.sec.gov/Archives/edgar/data/723125/000072312526000042/mu-20261217.htm'

    def test_correction_keeps_published_time_and_figures_and_is_the_same_push_event(self):
        tmp = tempfile.TemporaryDirectory(); self.addCleanup(tmp.cleanup)
        path = str(Path(tmp.name) / 'db.sqlite')
        with monitor.connect(path) as db:
            signals.schema(db)
        body = MicronQ1FY27.TEXT; sha = hashlib.sha256(body.encode()).hexdigest()
        with monitor.connect(path) as db:
            db.execute('INSERT INTO sources(url,ticker,discovered_at,sha256,sec_acceptance_datetime) VALUES(?,?,?,?,?)',
                       (self.URL, 'MU', '2026-12-17T21:06:35.842+00:00', sha, '2026-12-17T21:02:00.000Z'))
            db.execute('INSERT INTO release_events(url,ticker,detected_at) VALUES(?,?,?)', (self.URL, 'MU', '2026-12-17T21:06:35.842+00:00'))
            db.execute('INSERT INTO source_revisions(url,sha256,observed_at,extracted_text,extracted_chars) VALUES(?,?,?,?,?)',
                       (self.URL, sha, '2026-12-17T21:08:50+00:00', body, len(body)))
        # the production code of 21:08 (no Micron tables)
        with mock.patch.object(release_extras, 'micron_tables', lambda flat, period: []):
            self.assertEqual(flash.run_once(path, datetime(2026, 12, 17, 21, 8, 53, tzinfo=timezone.utc)), 1)
        with monitor.connect(path) as db:
            [first] = flash.public_feed(db, '2026-12-10T00:00:00+00:00')
            first_public = db.execute('SELECT published_at FROM issuer_result_publications').fetchone()[0]
        self.assertEqual(len(first['facts']), 10)
        # after the deploy: the same stored text read again
        self.assertEqual(flash.run_once(path, datetime(2026, 12, 17, 21, 50, tzinfo=timezone.utc)), 1)
        self.assertEqual(flash.run_once(path, datetime(2026, 12, 17, 21, 50, 30, tzinfo=timezone.utc)), 0, 'once, not every cycle')
        with monitor.connect(path) as db:
            [after] = flash.public_feed(db, '2026-12-10T00:00:00+00:00')
            published_at = db.execute('SELECT published_at FROM issuer_result_publications').fetchone()[0]
        self.assertEqual(len(after['facts']), 34)
        self.assertEqual(after['id'], first['id'])
        self.assertEqual((after['publishedAt'], after['publicAt']), (first['publishedAt'], first['publicAt']))
        self.assertEqual(published_at, first_public, 'the time it first reached the site is kept')
        self.assertTrue({f['key'] for f in first['facts']} <= {f['key'] for f in after['facts']})
        # one result is one phone alert: the corrected card is the same earnings event (ticker, quarter, month)
        one, two = (web_push.normalize_event({**item, 'kind': 'earnings'}) for item in (first, after))
        self.assertIsNotNone(one)
        self.assertEqual(web_push.event_key(one), web_push.event_key(two))


if __name__ == '__main__':
    unittest.main()
