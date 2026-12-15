"""Dec 15 (owner: 「取得の段階で全部とれるようにしなさい」): ORCL's Q2 FY2027 card read 「記載なし」 for its adjusted EPS's change from a year
earlier and 「資料に記載なし」 for its outlook, although the release states both. Every figure a release states is now read, from the release
text the monitor stores (SEC EX-99.1), and each must stand in that text."""
# The ORCL exhibit is kept as oracle-q2fy27-exhibit.txt (outside the *results* glob of test_deep_analysis_preflight: its sentence
# 'Revenue was $14.3 billion' is cloud revenue, which the validator rightly refuses as total revenue).
from decimal import Decimal
from pathlib import Path
import re
import sys
import unittest

sys.path.insert(0, str(Path(__file__).resolve().parents[1] / 'scripts/research'))
import issuer_result_flash as flash
import release_extras

FIXTURES = Path(__file__).parent / 'fixtures'


def read(ticker, name):
    text = (FIXTURES / name).read_text()
    out = release_extras.supplement(text, flash.parse_with_sentences(ticker, text, 'https://www.sec.gov/x'))
    return text, {f[0]: f for f in out['facts']}, out


def digits(value):
    """'$9.337B' -> {'9337', '9.337'}: the ways a release prints the figure (millions with a comma, or the stated unit)."""
    v = value.lstrip('>=').lstrip('$').rstrip('BM%')
    out = {v}
    if value.endswith('B'):
        millions = Decimal(v) * 1000
        out.add(format(millions.normalize(), ',f') if millions == millions.to_integral() else format(millions, ',f'))
    return out


class CompleteRelease(unittest.TestCase):
    def assertStated(self, text, value):
        flat = ' '.join(text.split())
        for part in re.split(r'-(?=\$)|-(?=\d)', value):
            self.assertTrue(any(d.replace(',', '') in flat.replace(',', '') for d in digits(part)), f'{part} not in the release')

    def test_oracle_q2_fy27_gives_the_year_earlier_adjusted_eps_and_the_outlook(self):
        text, facts, out = read('ORCL', 'oracle-q2fy27-exhibit.txt')
        self.assertEqual(out['period'], 'Q2 FY2027')
        # the reconciliation table: GAAP + adjustments = non-GAAP in both years, EPS = net income to common / diluted shares
        self.assertEqual(facts['adjusted-eps'][1:3], ('$2.04', '$2.26'))
        self.assertEqual(facts['adjusted-operating-income'][1:3], ('$9.337B', '$6.721B'))
        self.assertEqual(facts['adjusted-net-income'][1:3], ('$6.312B', '$6.598B'))
        self.assertEqual(facts['operating-cash-flow'][1], '$6.4B')
        self.assertEqual(facts['free-cash-flow'][1], '$-24.4B')
        # Q3 guidance in USD (the constant-currency range is stated apart), the full year as the floors the release states
        self.assertEqual(facts['guidance-revenue-growth'][1], '36%-40%')
        self.assertEqual(facts['guidance-adjusted-eps'][1], '$2.03-$2.11')
        self.assertEqual(facts['guidance-fy-revenue'][1], '>$90B')
        self.assertEqual(facts['guidance-fy-adjusted-eps'][1], '>$8.10')
        # Oracle prints no gross margin: none is made up
        self.assertNotIn('gross-margin', facts)
        for f in out['facts']:
            if f[0] != 'gross-margin':  # the statement parser's own ratio (gross profit / revenue)
                self.assertStated(text, f[1])
            if f[2]:
                self.assertStated(text, f[2])

    def test_oracle_q1_release_still_reads_its_outlook(self):
        text = (FIXTURES / 'oracle-results-q1fy27.txt').read_text()
        out = release_extras.supplement(text, flash.parse_oracle(text))
        facts = {f[0]: f[1] for f in out['facts']}
        self.assertEqual(facts['guidance-revenue-growth'], '30%-34%')
        self.assertEqual(facts['guidance-adjusted-eps'], '$1.85-$1.93')

    def test_adobe_q4_fy26_non_gaap_results_and_eps_targets(self):
        text, facts, out = read('ADBE', 'adbe-results-q4fy26.txt')
        # "Diluted earnings per share was $4.80 on a GAAP basis and $6.38 on a non-GAAP basis" (and $24.52 for the year): the table decides
        self.assertEqual(facts['adjusted-eps'][1:3], ('$6.38', '$5.50'))
        self.assertEqual(facts['adjusted-operating-income'][1:3], ('$3.046B', '$2.824B'))
        self.assertEqual(facts['adjusted-net-income'][1:3], ('$2.476B', '$2.294B'))
        self.assertEqual(facts['guidance-eps'][1], '$5.70-$5.75')
        self.assertEqual(facts['guidance-adjusted-eps'][1], '$7.30-$7.35')
        self.assertEqual(facts['guidance-adjusted-operating-margin'][1], '46.5%')
        self.assertEqual(facts['guidance-fy-eps'][1], '$21.25-$21.45')
        self.assertEqual(facts['guidance-fy-adjusted-eps'][1], '$28.00-$28.20')
        self.assertEqual(facts['guidance-fy-adjusted-operating-margin'][1], '45.0%')
        for f in out['facts']:
            if f[0] != 'gross-margin':  # the statement parser's own ratio (gross profit / revenue)
                self.assertStated(text, f[1])

    def test_salesforce_q3_fy27_eps_guidance_table(self):
        text, facts, out = read('CRM', 'crm-results-q3fy27.txt')
        self.assertEqual(facts['adjusted-eps'][1:3], ('$4.14', '$3.25'))
        self.assertEqual(facts['guidance-eps'][1], '$1.42-$1.44')
        self.assertEqual(facts['guidance-adjusted-eps'][1], '$3.39-$3.41')
        self.assertEqual(facts['guidance-fy-adjusted-eps'][1], '$17.31-$17.33')
        self.assertEqual(facts['guidance-fy-operating-margin'][1], '20.0%')
        self.assertEqual(facts['guidance-fy-adjusted-operating-margin'][1], '34.3%')
        for f in out['facts']:
            if f[0] != 'gross-margin':  # the statement parser's own ratio (gross profit / revenue)
                self.assertStated(text, f[1])

    def test_broadcom_q4_fy26_segments_cash_flow_and_margin_outlook(self):
        text, facts, _ = read('AVGO', 'broadcom-results-q4fy26.txt')
        self.assertEqual(facts['segment-semiconductor-revenue'][1:3], ('$26.534B', '$11.072B'))
        self.assertEqual(facts['segment-software-revenue'][1:3], ('$8.908B', '$6.943B'))
        self.assertEqual(facts['operating-cash-flow'][1:3], ('$14.289B', '$7.703B'))
        self.assertEqual(facts['free-cash-flow'][1:3], ('$13.344B', '$7.466B'))
        self.assertEqual(facts['guidance-adjusted-operating-margin'][1], '66%')

    def test_snowflake_q3_fy27_operating_margin_outlook(self):
        _, facts, _ = read('SNOW', 'snow-results-q3fy27.txt')
        self.assertEqual(facts['guidance-adjusted-operating-margin'][1], '15.5%')
        self.assertEqual(facts['guidance-fy-adjusted-operating-margin'][1], '15.0%')

    def test_a_footnote_mark_is_never_read_as_a_figure(self):
        # ServiceNow: "Non-GAAP net income (3) $ 1,039 $ 992": the (3) is a footnote, not a $3M loss
        _, facts, _ = read('NOW', 'now-results-q326.txt')
        self.assertEqual(facts['adjusted-net-income'][1:3], ('$1.039B', '$992M'))

    def test_a_full_card_fits(self):
        self.assertGreaterEqual(release_extras.MAX_FACTS, 40)


if __name__ == '__main__':
    unittest.main()
