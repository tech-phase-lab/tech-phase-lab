"""Dec 2 (owner, 06:24 JST: 「CRDOもMRVLも決算速報全然載ってないじゃん。数字少なすぎ。」): the MRVL and CRDO results of Dec 1, 2026.

Fixtures: the SEC 8-K EX-99.1 of each (as the monitor's HTML extractor reads it) and Credo's IR page body (the text the production monitor
read for CRDO, whose "(585 )" left the tax row, and with it GAAP net income and EPS, unread)."""
from pathlib import Path
import sys
import unittest

sys.path.insert(0, str(Path(__file__).resolve().parents[1] / 'scripts/research'))
import issuer_result_flash as flash
import release_extras

FIXTURES = Path(__file__).parent / 'fixtures'


def flat(name):
    return ' '.join((FIXTURES / name).read_text().split())


def card(ticker, name):
    text = (FIXTURES / name).read_text()
    out = release_extras.supplement(text, flash.PROFILES[ticker]['parse'](text, None))
    return out['period'], {f[0]: f for f in out['facts']}


class MarvellQ3FY27(unittest.TestCase):
    def setUp(self):
        self.period, self.facts = card('MRVL', 'marvell-results-q3fy27.txt')

    def value(self, key):
        return self.facts[key][1], self.facts[key][2]

    def test_period(self):
        self.assertEqual(self.period, 'Q3 FY2027')

    def test_gaap_figures_with_their_year_ago_column(self):
        self.assertEqual(self.value('revenue'), ('$3.1552B', '$2.0745B'))
        self.assertEqual(self.value('operating-income'), ('$643.9M', '$357.8M'))
        self.assertEqual(self.value('net-income'), ('$693.1M', '$1.9013B'))
        # GAAP against GAAP: the year-ago $2.20 is the statement's own column (it includes the $1.83B gain on the automotive Ethernet sale)
        self.assertEqual(self.value('eps'), ('$0.75', '$2.20'))
        self.assertEqual(self.value('gross-margin'), ('52.8%', '51.6%'))

    def test_adjusted_figures_from_the_reconciliation(self):
        self.assertEqual(self.value('adjusted-gross-margin'), ('58.4%', '59.7%'))
        self.assertEqual(self.value('adjusted-operating-income'), ('$1.1833B', '$753.1M'))
        self.assertEqual(self.value('adjusted-net-income'), ('$1.0245B', '$655M'))
        self.assertEqual(self.value('adjusted-eps'), ('$1.11', '$0.76'))

    def test_end_markets_and_cash_flow(self):
        self.assertEqual(self.value('data-center-revenue'), ('$2.6504B', '$1.5179B'))
        self.assertEqual(self.value('communications-revenue'), ('$504.8M', '$556.6M'))
        self.assertEqual(self.value('operating-cash-flow'), ('$775.5M', '$582.3M'))

    def test_outlook(self):
        self.assertEqual(self.facts['guidance-revenue'][1], '$3.9B ± 5%')
        self.assertEqual(self.facts['guidance-gross-margin'][1], '55.3%-56.3%')
        self.assertEqual(self.facts['guidance-adjusted-gross-margin'][1], '59.0%-60.0%')
        self.assertEqual(self.facts['guidance-eps'][1], '$0.89 ± $0.09')
        self.assertEqual(self.facts['guidance-adjusted-eps'][1], '$1.47 ± $0.09')

    def test_a_reconciliation_that_does_not_add_up_is_left_out(self):
        text = flat('marvell-results-q3fy27.txt').replace('Non-GAAP diluted net income per share $ 1.11', 'Non-GAAP diluted net income per share $ 1.31')
        facts = {f[0] for f in release_extras.supplement(text, flash.PROFILES['MRVL']['parse'](text, None))['facts']}
        self.assertNotIn('adjusted-eps', facts)
        self.assertNotIn('adjusted-net-income', facts)
        self.assertIn('eps', facts)
        bad_margin = flat('marvell-results-q3fy27.txt').replace('Non-GAAP gross margin 58.4 %', 'Non-GAAP gross margin 68.4 %')
        self.assertNotIn('adjusted-gross-margin', {f[0] for f in release_extras.supplement(bad_margin, flash.PROFILES['MRVL']['parse'](bad_margin, None))['facts']})
        bad_segment = flat('marvell-results-q3fy27.txt').replace('Data center $ 2,650.4', 'Data center $ 2,750.4')
        self.assertNotIn('data-center-revenue', {f[0] for f in release_extras.supplement(bad_segment, flash.PROFILES['MRVL']['parse'](bad_segment, None))['facts']})


class CredoQ2FY27(unittest.TestCase):
    EXPECTED = {
        'revenue': ('$540.189M', '$268.027M'),
        'gross-margin': ('63.9%', '67.5%'),
        'adjusted-gross-margin': ('67.6%', '67.7%'),
        'operating-income': ('$144.082M', '$78.796M'),
        'adjusted-operating-income': ('$262.406M', '$124.12M'),
        'net-income': ('$156.977M', '$82.636M'),
        'adjusted-net-income': ('$271.079M', '$127.788M'),
        'eps': ('$0.80', '$0.44'),
        # $271.079M / 199.295M non-GAAP diluted shares = $1.36 (GAAP: $156.977M / 195.283M = $0.80)
        'adjusted-eps': ('$1.36', '$0.67'),
    }

    def check(self, name):
        period, facts = card('CRDO', name)
        self.assertEqual(period, 'Q2 FY2027')
        for key, want in self.EXPECTED.items():
            self.assertEqual(facts[key][1:3], want, key)
        self.assertEqual(facts['guidance-revenue'][1], '$645M-$655M')
        self.assertEqual(facts['guidance-gross-margin'][1], '62.0%-64.0%')
        self.assertEqual(facts['guidance-adjusted-gross-margin'][1], '65.0%-67.0%')

    def test_sec_exhibit(self):
        self.check('credo-results-q2fy27.txt')

    def test_ir_page_body_with_a_space_before_the_closing_bracket(self):
        # production read this text on Dec 1 and published revenue and operating income only
        self.check('credo-results-q2fy27-ir.txt')


if __name__ == '__main__':
    unittest.main()


class ArticleExpectations(unittest.TestCase):
    """release_consensus: the expectation is read only where an article states the actual and the expectation in one phrase."""

    def test_pairs(self):
        import release_consensus as c
        from decimal import Decimal as D
        self.assertEqual(c.readings('Credo Technology Q2 Adj. EPS $1.36 Beats $1.29 Estimate, Sales $540.20M Beat $532.00M Estimate'),
                         [('share', D('1.36'), D('1.29')), ('money', D('540.20'), D('532.00'))])
        self.assertEqual(c.readings('Non-GAAP gross margin of 58.4% versus 58.9% estimated'), [('percent', D('58.4'), D('58.9'))])
        self.assertEqual(c.readings('revenue of $540.2M compared with $268.0M a year ago; analysts expected more'), [])
        self.assertEqual(c.readings('EPS of $1.36, up from $0.67 a year ago'), [])
        self.assertEqual(c.readings('revenue rose to $3.16 billion from $2.07 billion'), [])


class ResultsPostExpectations(unittest.TestCase):
    """release_consensus.x_readings: the expectations of a results post, by section (this quarter / the outlook)."""

    POST = ('$CRDO Credo Q2 FY27 Highlights\n🔹 Revenue: $540.2M (Est. $532.0M) 🟢; +101.5% YoY\n🔹 Adj. EPS: $1.36 (Est. $1.29) 🟢\n'
            '🔹 Non-GAAP Gross Margin: 67.6% (Est. 67.8%) 🔴\n\nQ3 Guidance:\n🔹 Revenue: $645M-$655M (Est. $647M) 🟡\n'
            '🔹 Non-GAAP Opex: $100M-$105M\n\nOther Q2 Metrics:\n🔹 Non-GAAP Operating Income: $262.4M (Est. $260.0M) 🟢')

    def test_sections_and_values(self):
        import release_consensus as c
        from decimal import Decimal as D
        got = [(s, k, a, e) for s, _label, k, a, e in c.x_readings(self.POST)]
        self.assertEqual(got, [('results', 'money', D('540.2'), D('532.0')), ('results', 'share', D('1.36'), D('1.29')),
                               ('results', 'percent', D('67.6'), D('67.8')), ('guidance', 'money', (D('645'), D('655')), D('647')),
                               ('results', 'money', D('262.4'), D('260.0'))])

    def test_attach_matches_the_release_figures_and_never_names_the_source(self):
        import json
        import sqlite3
        import release_consensus as c
        db = sqlite3.connect(':memory:')
        db.row_factory = sqlite3.Row
        db.execute('CREATE TABLE signal_documents(source_id,url,sha,title,text,first_seen_at,last_seen_at)')
        db.execute("INSERT INTO signal_documents VALUES('x-wallstengine','https://x.com/wallstengine/status/1','s',?,?,'2026-12-01T21:12:00+00:00','x')",
                   (self.POST[:60], self.POST))
        text = (FIXTURES / 'credo-results-q2fy27-ir.txt').read_text()
        _key, payload = flash.build('CRDO', 'https://x', release_extras.supplement(text, flash.PROFILES['CRDO']['parse'](text, None)),
                                    '2026-12-01T21:09:32.504+00:00')
        out = {f['key']: f.get('comparisons', {}).get('consensus') for f in c.attach(db, payload)['facts']}
        self.assertEqual((out['revenue'], out['adjusted-eps'], out['adjusted-gross-margin'], out['guidance-revenue'], out['eps']),
                         ('$532M', '$1.29', '67.8%', '$647M', None))
        self.assertNotIn('wallstengine', json.dumps(c.attach(db, payload)['facts']).lower())
        # a post from before the release is not this quarter's
        db.execute("UPDATE signal_documents SET first_seen_at='2026-11-30T21:00:00+00:00'")
        self.assertFalse(any('consensus' in f.get('comparisons', {}) for f in c.attach(db, payload)['facts']))


class TradeTheNewsExpectations(unittest.TestCase):
    """The second results account the X intake already reads (x-tradethenews): "v ...e" pairs."""

    def test_pairs_and_outlook(self):
        import release_consensus as c
        from decimal import Decimal as D
        self.assertEqual([(s, k, a, e) for s, _l, k, a, e in c.ttn_readings('$MRVL Marvell Technology Q3 Adj EPS $1.11 v $1.10e; Rev $3.16B v $3.15Be')],
                         [('results', 'share', D('1.11'), D('1.10')), ('results', 'money', D('3160.00'), D('3150.00'))])
        self.assertEqual([(s, k, a, e) for s, _l, k, a, e in c.ttn_readings('Sees Q4 Rev $3.9B +/- 5% v $3.85Be')],
                         [('guidance', 'money', D('3900.0'), D('3850.00'))])
