"""earnings-card-1202 §7-3 (owner, Dec 2: 「全社を前の四半期で試しておく」): every watched company's previous results release
(tests/fixtures/latest-releases) read the way the live flash reads it (the company's parser, then release_extras.supplement), and the
figures the card must show checked one by one. A figure the release does not print is listed as such, never made up."""
import gzip
import json
import sys
import unittest
from pathlib import Path

sys.path.insert(0, str(Path(__file__).resolve().parents[1] / 'scripts/research'))
import earnings_history_backfill as backfill  # noqa: E402
import release_extras  # noqa: E402

FX = Path(__file__).parent / 'fixtures' / 'latest-releases'
MANIFEST = json.loads((FX / 'manifest.json').read_text())


def card(ticker):
    text = gzip.decompress((FX / f'{ticker}.txt.gz').read_bytes()).decode()
    parsed, code = backfill.read_figures(ticker, MANIFEST[ticker]['url'], text)
    assert parsed, code
    return {f[0]: f for f in release_extras.supplement(text, parsed)['facts']}


# What each watched company's previous release gives the card. "outlook" False: the release prints no next-quarter outlook (Alphabet,
# Microsoft, Oracle, GE Vernova give theirs on the call or for the year only); "gross" None: no gross margin in the release.
REQUIRED = {
    'AMD': dict(gross='53.9%', outlook=True), 'ANET': dict(gross='63.6%', outlook=True), 'AVGO': dict(gross='69.1%', outlook=True),
    'CRDO': dict(gross='64.5%', outlook=True), 'DELL': dict(gross='21.0%', outlook=True), 'MRVL': dict(gross='53.1%', outlook=True),
    'MU': dict(gross='86.8%', outlook=True), 'NVDA': dict(gross=True, outlook=True), 'PLTR': dict(gross='83.4%', outlook=True),
    'TSM': dict(gross='66.4%', outlook=True), 'SNDK': dict(gross='85.0%', outlook=True), 'ARM': dict(gross='97.1%', outlook=True),
    'AMZN': dict(gross=None, outlook=True), 'VRT': dict(gross=None, outlook=True), 'NBIS': dict(gross=None, outlook=False),
    'CRWV': dict(gross=None, outlook=True), 'GOOGL': dict(gross=None, outlook=False), 'MSFT': dict(gross=True, outlook=False),
    'ORCL': dict(gross=None, outlook=True),
}


class PreviousQuarterOfEveryWatchedCompany(unittest.TestCase):
    def test_required_figures(self):
        for ticker, want in REQUIRED.items():
            with self.subTest(ticker=ticker):
                f = card(ticker)
                self.assertIn('revenue', f)
                self.assertTrue({'eps', 'adjusted-eps'} & set(f), 'EPS')
                self.assertTrue({'operating-income', 'adjusted-operating-income', 'operating-margin'} & set(f), 'operating')
                self.assertTrue({'net-income', 'adjusted-net-income'} & set(f), 'net income')
                if want['gross'] is True:
                    self.assertTrue({'gross-margin', 'adjusted-gross-margin'} & set(f), 'gross margin')
                elif want['gross']:
                    self.assertEqual(f['gross-margin'][1], want['gross'])
                    self.assertTrue(f['gross-margin'][2], 'gross margin a year earlier')
                if want['outlook']:
                    self.assertTrue(any(k.startswith('guidance-') for k in f), 'outlook')

    def test_company_layouts(self):
        mu = card('MU')
        self.assertEqual((mu['gross-margin'][1:3], mu['adjusted-gross-margin'][1:3]), (('86.8%', '44.7%'), ('87.0%', '45.7%')))
        self.assertEqual(card('DELL')['gross-margin'][1:3], ('21.0%', '20.7%'))
        avgo = card('AVGO')
        self.assertEqual((avgo['adjusted-eps'][1:3], avgo['adjusted-net-income'][1:3]), (('$3.32', '$1.69'), ('$16.372B', '$8.404B')))
        self.assertEqual((avgo['segment-semiconductor-revenue'][1:3], avgo['segment-software-revenue'][1:3]),
                         (('$20.839B', '$9.166B'), ('$8.752B', '$6.786B')))
        tsm = card('TSM')
        self.assertEqual(tsm['gross-margin'][1:3], ('66.4%', '59.5%'))
        self.assertEqual((tsm['guidance-gross-margin'][1], tsm['guidance-operating-margin'][1]), ('65%-67%', '56.5%-58.5%'))
        self.assertEqual(tsm['adr-eps'][1], '$4.60')  # §7-1: per ADR unit, US$, next to the NT$ EPS
        nbis = card('NBIS')
        self.assertEqual((nbis['operating-income'][1:3], nbis['eps'][1:3]), (('$50.4M', '$-130.2M'), ('$-0.13', '$-0.50')))
        self.assertEqual(card('AMZN')['guidance-revenue'][1], '$240B-$247B')
        sndk = card('SNDK')
        self.assertEqual([sndk[k][1] for k in ('guidance-revenue', 'guidance-gross-margin', 'guidance-adjusted-gross-margin',
                                               'guidance-operating-expenses', 'guidance-adjusted-operating-expenses', 'guidance-adjusted-eps')],
                         ['$12.2B-$12.6B', '84.4%-85.4%', '84.5%-85.5%', '$677M-$745M', '$540M-$560M', '$55.00-$57.00'])
        vrt = card('VRT')
        self.assertEqual([vrt[k][1] for k in ('guidance-revenue', 'guidance-eps', 'guidance-adjusted-eps')], ['$4.313B-$4.513B', '$2.08', '$2.25'])  # Dec 10: the revenue range, not its midpoint
        arm = card('ARM')
        self.assertEqual([arm[k][1] for k in ('guidance-revenue', 'guidance-adjusted-operating-expenses', 'guidance-adjusted-eps')],
                         ['$1.54B ± $50M', '$825M', '$0.56 ± $0.04'])
        orcl = card('ORCL')
        self.assertEqual((orcl['guidance-revenue-growth'][1], orcl['guidance-adjusted-eps'][1]), ('30%-34%', '$1.85-$1.93'))
        arm2 = card('ARM')
        self.assertEqual((arm2['gross-margin'][1:3], arm2['adjusted-gross-margin'][1:3], arm2['adjusted-eps'][1:3]),
                         (('97.1%', '97.4%'), ('97.9%', '98.2%'), ('$0.52', '$0.39')))
        asml = card('ASML')
        self.assertEqual((asml['guidance-revenue'][1], asml['guidance-gross-margin'][1]), ('€14.2B-€15.2B', '57%'))

    def test_a_gross_margin_is_derived_only_where_the_statement_adds_up(self):
        # Arista: a printed margin must equal gross profit / revenue, and gross profit = revenue - cost; a misread gross profit leaves it out
        text = gzip.decompress((FX / 'ANET.txt.gz').read_bytes()).decode()
        flat = ' '.join(text.split())
        broken = flat.replace('Gross profit 2,325.7', 'Gross profit 2,925.7', 1)
        self.assertNotEqual(broken, flat)
        parsed, _code = backfill.read_figures('ANET', MANIFEST['ANET']['url'], broken)
        facts = {f[0]: f for f in release_extras.supplement(broken, parsed)['facts']} if parsed else {}
        self.assertNotEqual(facts.get('gross-margin', (None, None))[1], '63.6%')


if __name__ == '__main__':
    unittest.main()
