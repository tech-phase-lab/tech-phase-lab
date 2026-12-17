"""Owner, Dec 17 (「今日6時のMU決算マジで頼みますね。取得できる範囲は全部書くように。」): Micron's flash carries every figure its fixed
tables print, read from the real fiscal Q4 2026 EX-99.1 (SEC 0000723125-26-000018, the monitor's own text extraction), and an
unreadable optional section never takes the headline figures down."""
from pathlib import Path
import sys
import unittest

sys.path.insert(0, str(Path(__file__).resolve().parents[1] / 'scripts/research'))
import issuer_result_flash as flash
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


if __name__ == '__main__':
    unittest.main()
