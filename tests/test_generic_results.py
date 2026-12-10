"""The generic SEC exhibit reader (scripts/research/generic_results.py; owner, Nov 29: every tracked company's figures within about a
minute of the filing, even when the company changes its table layout).

The regression sets are the real EX-99 documents of every calendar company's latest results release, the release before it, and the same
quarter a year earlier for the companies reporting in early December (MRVL, CRDO, SNOW, AVGO, ADBE, MU), split into their tables by
scripts/research/generic_results_fixtures.py. Every figure the reader publishes must equal the company-specific parser's figure for the
same release (to the rounding of the less precise one); a release it cannot prove is refused, never read differently.
"""
import gzip
import json
import re
import sys
import tempfile
import unittest
from datetime import datetime, timedelta, timezone
from decimal import Decimal
from pathlib import Path

ROOT = Path(__file__).resolve().parents[1]
sys.path.insert(0, str(ROOT / 'scripts/research'))
import generic_results as g  # noqa: E402
import incident_delivery  # noqa: E402
import issuer_result_flash as flash  # noqa: E402
import market_results  # noqa: E402
import monitor  # noqa: E402
import release_extras  # noqa: E402
import signals  # noqa: E402

FX = ROOT / 'tests/fixtures/generic-results'
TEXTS = {'latest': ROOT / 'tests/fixtures/latest-releases', 'prior': ROOT / 'tests/fixtures/prior-releases', 'year-ago': FX / 'year-ago'}
import generic_results_fixtures as builder  # noqa: E402
# Releases the reader refuses, with its reason. A refusal is safe (the release keeps its parser, its announced line and the alert);
# a new refusal or a changed reason fails here so that it is looked at.
REFUSED = {
    'latest': {'ASML': 'income-statement-missing', 'GEV': 'revenue-unchecked', 'IBM': 'diluted-eps-missing', 'IONQ': 'eps-inconsistent',
               'IREN': 'no-tables', 'SKHY': 'income-statement-missing', 'SOFI': 'revenue-unchecked', 'TSLA': 'no-tables',
               'TSM': 'income-statement-missing', 'VST': 'income-statement-missing'},
}
WHY = {  # what each refusal is (checked against the SEC documents, Nov 29)
    'ASML': 'euro statement in a 6-K (not U.S. dollars)', 'TSM': 'NT$ statement in a 6-K', 'SKHY': 'won statement in a 6-K',
    'GEV': 'the exhibit prints only a summary table (no cost lines to check revenue against)', 'IBM': "EPS printed as 'Total' under 'Assuming dilution'",
    'IONQ': 'diluted EPS adjusts the numerator for warrants: net income / diluted shares does not give it', 'IREN': 'exhibit has no HTML tables',
    'TSLA': 'exhibit has no HTML tables (the update deck)', 'SOFI': 'a bank statement (interest income, no cost of revenue)',
    'VST': 'no per-share figure in the release',
}


def split(set_name, ticker):
    return json.loads(gzip.decompress((FX / set_name / f'{ticker}.json.gz').read_bytes()))


def fallback(set_name, ticker):
    """The company parser's label for the release (the live reader's fallback when the label cannot be derived)."""
    manifest = (TEXTS[set_name] / 'manifest.json')
    entry = json.loads(manifest.read_text())[ticker]
    return builder.parser_period(TEXTS[set_name] / f'{ticker}.txt.gz', ticker, entry.get('primary') or entry['url'])


def read_split(document, ticker, set_name):
    return g.read_tables(builder.from_split(document), document['head'], datetime.fromisoformat(document['accepted']), ticker,
                         g.fiscal_year_end(ticker), fallback(set_name, ticker))


def amount(value):
    m = re.fullmatch(r'\$(-?\d+(?:\.\d+)?)([MB]?)', value)
    places = len(m[1].split('.')[1]) if '.' in m[1] else 0
    scale = 1000 if m[2] == 'B' else 1
    return Decimal(m[1]) * scale, Decimal(1).scaleb(-places) * scale


def same(a, b):
    """Equal to the rounding of the less precise figure ('$115.8B' and '$115.844B')."""
    (x, ux), (y, uy) = amount(a), amount(b)
    return abs(x - y) <= max(ux, uy) / 2


def specific(set_name, ticker):
    """The company parser's figures for the same release, as the live flash stores them ({} when it reads none)."""
    if set_name == 'year-ago':
        url, path = json.loads((FX / 'year-ago/manifest.json').read_text())[ticker]['primary'], FX / 'year-ago' / f'{ticker}.txt.gz'
    else:
        url, path = json.loads((TEXTS[set_name] / 'manifest.json').read_text())[ticker]['url'], TEXTS[set_name] / f'{ticker}.txt.gz'
    if not path.exists():
        return None
    text = gzip.decompress(path.read_bytes()).decode()
    try:
        parsed = release_extras.supplement(text, flash.parse_with_sentences(ticker, text, url))
    except Exception:  # noqa: BLE001
        return {}
    return {f[0]: f[1] for f in parsed['facts']}


class RealReleases(unittest.TestCase):
    def test_every_release_reads_as_recorded(self):
        for set_name in ('latest', 'prior', 'year-ago'):
            expected = json.loads((FX / set_name / 'expected.json').read_text())
            for ticker, want in expected.items():
                with self.subTest(set=set_name, ticker=ticker):
                    try:
                        parsed = read_split(split(set_name, ticker), ticker, set_name)
                        got = {'period': parsed['period'], 'facts': [[f[0], f[1], f[2]] for f in parsed['facts']]}
                    except ValueError as exc:
                        got = {'refused': str(exc)}
                    self.assertEqual(got, want)

    def test_never_a_figure_the_company_parser_reads_differently(self):
        compared = 0
        for set_name in ('latest', 'prior', 'year-ago'):
            for ticker, want in json.loads((FX / set_name / 'expected.json').read_text()).items():
                theirs = specific(set_name, ticker)
                if 'facts' not in want or not theirs:
                    continue
                for key, value, _ago in want['facts']:
                    if key in theirs:
                        with self.subTest(set=set_name, ticker=ticker, key=key):
                            self.assertTrue(same(value, theirs[key]), f'{value} != parser {theirs[key]}')
                            compared += 1
        self.assertGreater(compared, 250)

    def test_the_company_parsers_period_label(self):
        """Owner, Nov 29: the label is the company parser's ('Q1 FY2027', 'Q3 2026', 'Q2 FYE27', 'Sep 2026 quarter'), derived from the
        fiscal year end SEC EDGAR states and the statement's quarter end."""
        labels = {}
        for set_name in ('latest', 'prior'):
            manifest = json.loads((TEXTS[set_name] / 'manifest.json').read_text())
            for ticker, value in json.loads((FX / set_name / 'expected.json').read_text()).items():
                if 'period' in value:
                    with self.subTest(set=set_name, ticker=ticker):
                        self.assertEqual(value['period'], manifest[ticker]['period'])
                        labels[(set_name, ticker)] = value['period']
        self.assertEqual({t: (labels[('latest', t)], labels[('prior', t)]) for t in ('AMZN', 'MSFT', 'ARM', 'ORCL', 'LRCX', 'ADBE')},
                         {'AMZN': ('Q3 2026', 'Q2 2026'), 'MSFT': ('Q1 FY2027', 'Q4 FY2026'), 'ARM': ('Q2 FYE27', 'Q1 FYE27'),
                          'ORCL': ('Q1 FY2027', 'Q4 FY2026'), 'LRCX': ('Sep 2026 quarter', 'Jun 2026 quarter'), 'ADBE': ('Q3 FY2026', 'Q2 FY2026')})
        year_ago = json.loads((FX / 'year-ago/expected.json').read_text())
        self.assertEqual({t: v['period'] for t, v in year_ago.items()},
                         {'ADBE': 'Q4 FY2025', 'AVGO': 'Q4 FY2025', 'CRDO': 'Q2 FY2026', 'MRVL': 'Q3 FY2026', 'MU': 'Q1 FY2026', 'SNOW': 'Q3 FY2026'})

    def test_fiscal_labels_from_the_fiscal_year_end(self):
        from datetime import date
        label = lambda t, d: g.fiscal_label(t, d, g.fiscal_year_end(t))  # noqa: E731
        self.assertEqual(label('AMZN', date(2026, 9, 30)), 'Q3 2026')
        self.assertEqual(label('MSFT', date(2026, 9, 30)), 'Q1 FY2027')       # fiscal year ends June 30
        self.assertEqual(label('MSFT', date(2027, 6, 30)), 'Q4 FY2027')
        self.assertEqual(label('ARM', date(2026, 9, 30)), 'Q2 FYE27')         # March 31
        self.assertEqual(label('ORCL', date(2026, 8, 31)), 'Q1 FY2027')       # May 31
        self.assertEqual(label('ORCL', date(2026, 11, 30)), 'Q2 FY2027')
        self.assertEqual(label('LRCX', date(2026, 12, 27)), 'Dec 2026 quarter')
        self.assertEqual(label('ADBE', date(2026, 11, 27)), 'Q4 FY2026')      # 52/53-week year ending late November
        self.assertEqual(label('ADBE', date(2027, 2, 26)), 'Q1 FY2027')
        self.assertEqual(label('MU', date(2026, 12, 3)), 'Q1 FY2027')         # the Dec 17 release
        self.assertEqual(label('MU', date(2026, 9, 3)), 'Q4 FY2026')          # a 53-week year ends a day after the stated Sep 2
        self.assertEqual(label('AVGO', date(2026, 11, 1)), 'Q4 FY2026')
        self.assertEqual(label('MRVL', date(2026, 10, 31)), 'Q3 FY2027')
        self.assertEqual(label('CRDO', date(2026, 10, 31)), 'Q2 FY2027')
        self.assertEqual(label('SNOW', date(2026, 10, 31)), 'Q3 FY2027')
        # not certain: no fiscal year end stated (Nebius files 6-Ks), a date that is no quarter end, a calendar label for a fiscal year
        # that is not the calendar year, an unknown company
        self.assertIsNone(label('NBIS', date(2026, 9, 30)))
        self.assertIsNone(label('MSFT', date(2026, 8, 15)))
        self.assertIsNone(g.fiscal_label('AMZN', date(2026, 9, 30), '0630'))
        self.assertIsNone(label('ACME', date(2026, 9, 30)))

    def test_an_uncertain_label_falls_back_to_the_parser_or_refuses(self):
        content = gzip.decompress((FX / 'html/NBIS-latest.htm.gz').read_bytes())
        accepted = datetime.fromisoformat(split('latest', 'NBIS')['accepted'])
        self.assertEqual(g.read_release(content, accepted, 'NBIS', None, 'Q3 2026')['period'], 'Q3 2026')
        with self.assertRaises(ValueError) as caught:
            g.read_release(content, accepted, 'NBIS', None, None)
        self.assertEqual(str(caught.exception), 'period-uncertain')
        # the release's own headline naming another quarter than the derived one: the derived label is not used
        mrvl = gzip.decompress((FX / 'html/MRVL-latest.htm.gz').read_bytes())
        accepted = datetime.fromisoformat(split('latest', 'MRVL')['accepted'])
        self.assertEqual(g.read_release(mrvl, accepted, 'MRVL', '0130')['period'], 'Q2 FY2027')
        with self.assertRaises(ValueError):
            g.read_release(mrvl.replace(b'Second Quarter', b'Third Quarter').replace(b'second quarter', b'third quarter'), accepted, 'MRVL', '0130')

    def test_net_income_available_to_common_like_the_parsers(self):
        """Owner, Nov 29: Alphabet and Oracle print 'Net income' and the line after preferred dividends; both readers show the latter."""
        latest = json.loads((FX / 'latest/expected.json').read_text())
        self.assertEqual([f[1] for f in latest['GOOGL']['facts'] if f[0] == 'net-income'], ['$26.17B'])
        self.assertEqual([f[1] for f in latest['ORCL']['facts'] if f[0] == 'net-income'], ['$4.679B'])
        self.assertEqual(specific('latest', 'GOOGL')['net-income'], '$26.17B')
        self.assertEqual(specific('latest', 'ORCL')['net-income'], '$4.679B')

    def test_coverage_of_the_latest_releases(self):
        expected = json.loads((FX / 'latest/expected.json').read_text())
        self.assertEqual(len(expected), 50)
        refused = {t: v['refused'] for t, v in expected.items() if 'refused' in v}
        self.assertEqual(refused, REFUSED['latest'])
        self.assertEqual(set(WHY), set(refused))
        for ticker, value in expected.items():
            if 'facts' in value:  # every reading carries the three core figures (the site's display floor)
                self.assertEqual([f[0] for f in value['facts'] if f[0] != 'adjusted-eps'], ['revenue', 'eps', 'net-income'], ticker)

    def test_the_early_december_reporters_a_year_earlier(self):
        """The same quarter one year earlier is the layout the Dec 1-17 releases will use (Q3 of MRVL and SNOW, Q2 of CRDO, Q4 of AVGO
        and ADBE, Q1 of MU: three columns only)."""
        expected = json.loads((FX / 'year-ago/expected.json').read_text())
        self.assertEqual(sorted(expected), ['ADBE', 'AVGO', 'CRDO', 'MRVL', 'MU', 'SNOW'])
        for ticker, value in expected.items():
            self.assertIn('facts', value, ticker)

    def test_html_documents(self):
        """The full documents (attributes other than colspan/rowspan removed): '$' in its own cell, header rows placed apart from the
        figures (Qualcomm, Palo Alto Networks), words run together (Bloom Energy), the year-earlier column first (Nebius), a first
        quarter with three columns under '1st Qtr.' (Micron)."""
        cases = {'MRVL-latest': ('latest', 'MRVL'), 'QCOM-latest': ('latest', 'QCOM'), 'PANW-latest': ('latest', 'PANW'),
                 'BE-latest': ('latest', 'BE'), 'NBIS-latest': ('latest', 'NBIS'), 'MU-year-ago': ('year-ago', 'MU')}
        for name, (set_name, ticker) in cases.items():
            with self.subTest(name=name):
                content = gzip.decompress((FX / 'html' / f'{name}.htm.gz').read_bytes())
                document = split(set_name, ticker)
                parsed = g.read_release(content, datetime.fromisoformat(document['accepted']), ticker, g.fiscal_year_end(ticker),
                                        fallback(set_name, ticker))
                want = json.loads((FX / set_name / 'expected.json').read_text())[ticker]
                self.assertEqual({'period': parsed['period'], 'facts': [[f[0], f[1], f[2]] for f in parsed['facts']]}, want)
                self.assertEqual(parsed['method'], 'generic-sec-table')


# ---- small documents --------------------------------------------------------------------------------------------

def statement(head=('Three Months Ended', 'Nine Months Ended'), dates=('October 31, 2026', 'November 1, 2025', 'October 31, 2026', 'November 1, 2025'),
              units='(In millions, except per share amounts)', rows=None, extra=''):
    rows = rows or [('Revenue', ['1,000', '800', '2,900', '2,300']), ('Cost of revenue', ['400', '350', '1,200', '1,000']),
                    ('Gross profit', ['600', '450', '1,700', '1,300']), ('Total operating expenses', ['300', '250', '850', '700']),
                    ('Operating income', ['300', '200', '850', '600']), ('Net income', ['$ 250', '$ 150', '$ 700', '$ 450']),
                    ('Net income per share:', []), ('Basic', ['$ 2.55', '$ 1.53', '$ 7.14', '$ 4.59']), ('Diluted', ['$ 2.50', '$ 1.50', '$ 7.00', '$ 4.50']),
                    ('Shares used in computing net income per share:', []), ('Basic', ['98', '98', '98', '98']), ('Diluted', ['100', '100', '100', '100'])]
    span = len(dates) // len(head)
    top = ''.join(f'<td colspan="{span}">{h}</td>' for h in head)
    second = ''.join(f'<td>{d}</td>' for d in dates)
    body = ''.join('<tr><td>%s</td>%s</tr>' % (label, ''.join(f'<td>{v}</td>' for v in values)) for label, values in rows)
    return (f'<html><body><p>Acme Reports Third Quarter Fiscal 2027 Financial Results</p>{extra}<p>Condensed Consolidated Statements of Operations</p>'
            f'<p>{units}</p><table><tr><td></td>{top}</tr><tr><td></td>{second}</tr>{body}</table></body></html>')


ACCEPTED = datetime(2026, 12, 1, 21, 5, tzinfo=timezone.utc)


class Reader(unittest.TestCase):
    def facts(self, html, accepted=ACCEPTED):
        parsed = g.read_release(html, accepted)
        return parsed['period'], {f[0]: (f[1], f[2]) for f in parsed['facts']}

    def test_the_quarter_column_not_year_to_date_not_prior_year(self):
        period, facts = self.facts(statement())
        self.assertEqual(period, 'Q3 FY2027')
        self.assertEqual(facts, {'revenue': ('$1B', '$800M'), 'eps': ('$2.50', '$1.50'), 'net-income': ('$250M', '$150M')})
        # the year-to-date columns first and the year-earlier quarter first: still the reported quarter
        reordered = statement(head=('Nine Months Ended', 'Three Months Ended'), dates=('November 1, 2025', 'October 31, 2026', 'November 1, 2025', 'October 31, 2026'),
                              rows=[(label, [v[2], v[3], v[1], v[0]] if v else []) for label, v in [
                                  ('Revenue', ['1,000', '800', '2,900', '2,300']), ('Cost of revenue', ['400', '350', '1,200', '1,000']),
                                  ('Gross profit', ['600', '450', '1,700', '1,300']), ('Net income', ['$ 250', '$ 150', '$ 700', '$ 450']),
                                  ('Net income per share:', []), ('Diluted', ['$ 2.50', '$ 1.50', '$ 7.00', '$ 4.50']),
                                  ('Shares used in computing net income per share:', []), ('Diluted', ['100', '100', '100', '100'])]])
        self.assertEqual(self.facts(reordered)[1]['revenue'], ('$1B', '$800M'))
        # a first quarter: "Three Months Ended" and two columns only (PANW, Nov 18)
        first = statement(head=('Three Months Ended',), dates=('October 31, 2026', 'November 1, 2025'),
                          rows=[('Revenue', ['1,000', '800']), ('Cost of revenue', ['400', '350']), ('Gross profit', ['600', '450']),
                                ('Net income', ['250', '150']), ('Diluted net income per share', ['2.50', '1.50']),
                                ('Weighted-average shares used to compute net income per share, diluted', ['100', '100'])])
        self.assertEqual(self.facts(first)[1]['eps'], ('$2.50', '$1.50'))

    def test_units_from_the_table(self):
        billions = statement(units='(In billions, except per share amounts)',
                             rows=[('Revenue', ['57.0', '35.1', '160.0', '100.0']), ('Cost of revenue', ['15.0', '9.1', '42.0', '27.0']),
                                   ('Gross profit', ['42.0', '26.0', '118.0', '73.0']), ('Net income', ['31.9', '19.3', '86.6', '53.0']),
                                   ('Diluted net income per share', ['1.30', '0.78', '3.53', '2.14']),
                                   ('Weighted average shares used in diluted per share computation', ['24,540', '24,774', '24,500', '24,800'])],
                             extra='<p>Shares in millions.</p>')
        self.assertEqual(self.facts(billions)[1]['revenue'], ('$57B', '$35.1B'))
        thousands = statement(units='(in thousands, except per share data)',
                              rows=[('Total revenue', ['479,003', '203,000', '900,000', '400,000']), ('Cost of revenue', ['170,000', '80,000', '320,000', '150,000']),
                                    ('Gross profit', ['309,003', '123,000', '580,000', '250,000']), ('Net income', ['129,425', '60,000', '250,000', '100,000']),
                                    ('Diluted net income per share', ['0.67', '0.33', '1.30', '0.55']), ('Diluted weighted-average shares', ['193,000', '180,000', '192,000', '181,000'])])
        self.assertEqual(self.facts(thousands)[1]['net-income'], ('$129.425M', '$60M'))
        for units, code in (('(Unaudited)', 'units-unrecognized'), ('(In millions of euros, except per share amounts)', 'currency-not-usd'),
                            ('(In millions, except per share amounts; in thousands)', 'units-ambiguous')):
            with self.assertRaises(ValueError) as caught:
                g.read_release(statement(units=units), ACCEPTED)
            self.assertEqual(str(caught.exception), code)

    def test_refused_when_a_check_fails(self):
        def refused(html, code, accepted=ACCEPTED):
            with self.assertRaises(ValueError) as caught:
                g.read_release(html, accepted)
            self.assertEqual(str(caught.exception), code)
        base = [('Revenue', ['1,000', '800', '2,900', '2,300']), ('Cost of revenue', ['400', '350', '1,200', '1,000']),
                ('Gross profit', ['600', '450', '1,700', '1,300']), ('Net income', ['$ 250', '$ 150', '$ 700', '$ 450']),
                ('Diluted net income per share', ['$ 2.50', '$ 1.50', '$ 7.00', '$ 4.50']), ('Diluted shares', ['100', '100', '100', '100'])]

        def changed(label, values):
            return [(label, values) if row[0] == label else row for row in base]
        # revenue that is not the statement's own (no identity holds)
        refused(statement(rows=changed('Revenue', ['1,100', '800', '2,900', '2,300'])), 'revenue-inconsistent')
        # EPS that is not net income / diluted shares
        refused(statement(rows=changed('Diluted net income per share', ['$ 3.50', '$ 1.50', '$ 7.00', '$ 4.50'])), 'eps-inconsistent')
        # negative revenue
        refused(statement(rows=changed('Revenue', ['(1,000)', '800', '2,900', '2,300'])), 'revenue-not-positive')
        # a loss with a positive EPS
        refused(statement(rows=changed('Net income', ['(250)', '150', '700', '450'])), 'eps-sign-mismatch')
        # two columns of the same quarter (GAAP and an adjusted basis printed side by side under the same date)
        refused(statement(head=('Three Months Ended', 'Three Months Ended'), dates=('October 31, 2026', 'November 1, 2025', 'October 31, 2026', 'November 1, 2025')),
                'current-column-ambiguous')
        # no period length anywhere over the columns
        refused(statement(head=('', ''), dates=('October 31, 2026', 'November 1, 2025', 'October 31, 2026', 'November 1, 2025')), 'quarter-column-missing')
        # a quarter that ended long before the filing (an old statement filed again)
        refused(statement(), 'quarter-end-implausible', accepted=ACCEPTED + timedelta(days=200))

    def test_adjusted_eps_only_from_an_explicit_line(self):
        reconciliation = ('<p>Reconciliation of GAAP to Non-GAAP</p><table><tr><td></td><td>Three Months Ended</td><td>Three Months Ended</td></tr>'
                          '<tr><td></td><td>October 31, 2026</td><td>November 1, 2025</td></tr>'
                          '<tr><td>GAAP diluted net income per share</td><td>$ 2.50</td><td>$ 1.50</td></tr>'
                          '<tr><td>Stock-based compensation</td><td>0.40</td><td>0.30</td></tr>'
                          '<tr><td>Non-GAAP diluted net income per share</td><td>$ 2.90</td><td>$ 1.80</td></tr></table>')
        html = statement().replace('</body>', reconciliation + '</body>')
        self.assertEqual(self.facts(html)[1]['adjusted-eps'], ('$2.90', None))
        # a section "Non-GAAP net income per share:" over a bare "Diluted" line is not explicit: not read
        bare = reconciliation.replace('Non-GAAP diluted net income per share', 'Diluted')
        self.assertNotIn('adjusted-eps', self.facts(statement().replace('</body>', bare + '</body>'))[1])
        # two different adjusted EPS figures in the release: neither
        other = reconciliation.replace('$ 2.90', '$ 2.95')
        self.assertNotIn('adjusted-eps', self.facts(statement().replace('</body>', reconciliation + other + '</body>'))[1])

    def test_split_header_cells_and_dollar_cells(self):
        """'$' in its own cell, a date printed over two rows ('October 31,' then '2026'), ')' in its own cell."""
        html = ('<p>Acme Reports Second Quarter 2026 Results</p><p>(in millions, except per share data)</p><table>'
                '<tr><td></td><td colspan="6">Three Months Ended</td></tr><tr><td></td><td colspan="3">June 30,</td><td colspan="3">June 30,</td></tr>'
                '<tr><td></td><td colspan="3">2026</td><td colspan="3">2025</td></tr>'
                '<tr><td>Net sales</td><td>$</td><td>1,000</td><td></td><td>$</td><td>900</td><td></td></tr>'
                '<tr><td>Total costs and expenses</td><td></td><td>1,100</td><td></td><td></td><td>800</td><td></td></tr>'
                '<tr><td>Operating income (loss)</td><td></td><td>(100</td><td>)</td><td></td><td>100</td><td></td></tr>'
                '<tr><td>Net income (loss)</td><td>$</td><td>(90</td><td>)</td><td>$</td><td>80</td><td></td></tr>'
                '<tr><td>Net income (loss) per share - basic and diluted</td><td>$</td><td>(0.90</td><td>)</td><td>$</td><td>0.80</td><td></td></tr>'
                '<tr><td>Weighted-average shares - basic and diluted</td><td></td><td>100</td><td></td><td></td><td>100</td><td></td></tr></table>')
        period, facts = self.facts(html, datetime(2026, 7, 30, tzinfo=timezone.utc))
        self.assertEqual((period, facts['net-income'], facts['eps']), ('Q2 2026', ('$-90M', '$80M'), ('$-0.90', '$0.80')))


# ---- the live fallback ------------------------------------------------------------------------------------------

MRVL_FILING = 'https://www.sec.gov/Archives/edgar/data/1835632/000183563226000022/mrvl-20260827.htm'
MRVL_EXHIBIT = 'https://www.sec.gov/Archives/edgar/data/1835632/000183563226000022/q227_8kx812026ex-991.htm'
DETECTED = datetime(2026, 8, 27, 20, 5, 30, tzinfo=timezone.utc)


class Live(unittest.TestCase):
    def setUp(self):
        self.tmp = tempfile.TemporaryDirectory()
        self.addCleanup(self.tmp.cleanup)
        self.path = str(Path(self.tmp.name) / 'db.sqlite')
        g._tried.clear()
        self.html = gzip.decompress((FX / 'html/MRVL-latest.htm.gz').read_bytes())
        self.text = gzip.decompress((ROOT / 'tests/fixtures/latest-releases/MRVL.txt.gz').read_bytes()).decode()
        self.fetched = []
        with monitor.connect(self.path) as db:
            signals.schema(db)
            db.execute('INSERT INTO sources(url,ticker,title,discovered_at,sha256,status,sec_form,sec_acceptance_datetime,evidence_url,evidence_kind) '
                       'VALUES(?,?,?,?,?,?,?,?,?,?)', (MRVL_FILING, 'MRVL', '8-K · Item 2.02 Results of Operations and Financial Condition',
                                                       DETECTED.isoformat(), 'h', 'pending', '8-K', '2026-08-27T20:05:12.000Z', MRVL_EXHIBIT,
                                                       'sec-exhibit-99.1'))
            db.execute('INSERT INTO release_events(url,ticker,detected_at) VALUES(?,?,?)', (MRVL_FILING, 'MRVL', DETECTED.isoformat()))
            db.execute('INSERT INTO source_revisions(url,sha256,observed_at,extracted_text,extracted_chars) VALUES(?,?,?,?,?)',
                       (MRVL_FILING, 'h', DETECTED.isoformat(), self.text, len(self.text)))
        import earnings_announce
        self.assertEqual(earnings_announce.run_once(self.path, DETECTED + timedelta(seconds=5)), 1)

    def fetch(self, url, ticker):
        self.fetched.append((url, ticker))
        return self.html, 'text/html'

    def publications(self):
        with monitor.connect(self.path) as db:
            return [dict(r) for r in db.execute('SELECT key,version,payload,observed_at FROM issuer_result_publications')]

    def test_after_a_minute_without_figures_the_filing_is_read(self):
        self.assertEqual(g.run_once(self.path, DETECTED + timedelta(seconds=30), self.fetch), 0)   # the parser's minute
        self.assertEqual(self.fetched, [])
        self.assertEqual(g.run_once(self.path, DETECTED + timedelta(seconds=61), self.fetch), 1)
        self.assertEqual(self.fetched, [(MRVL_EXHIBIT, 'MRVL')])
        [row] = self.publications()
        payload = json.loads(row['payload'])
        self.assertEqual(row['version'], g.VERSION)
        self.assertEqual((payload['method'], payload['reader'], payload['period'], payload['url']), ('generic-sec-table', 'generic-sec-table', 'Q2 FY2027', MRVL_FILING))
        self.assertEqual([(f['key'], f['value'], f['comparisons']['yearAgo']) for f in payload['facts']],
                         [('revenue', '$2.7393B', '$2.0061B'), ('eps', '$0.33', '$0.22'), ('net-income', '$308M', '$194.8M')])
        self.assertTrue(payload['researchId'].startswith('ir-flash-'))
        self.assertEqual(row['observed_at'], '2026-08-27T20:05:30.000+00:00')
        with monitor.connect(self.path) as db:
            feed = flash.public_feed(db, '2026-08-20T00:00:00+00:00')
        self.assertEqual([i['researchId'] for i in market_results.display_floor(feed)], [payload['researchId']])
        self.assertEqual(g.run_once(self.path, DETECTED + timedelta(seconds=90), self.fetch), 0)   # figures exist: nothing more
        self.assertEqual(len(self.fetched), 1)

    def test_the_company_parser_replaces_the_generic_row(self):
        g.run_once(self.path, DETECTED + timedelta(seconds=61), self.fetch)
        self.assertEqual(flash.run_once(self.path, DETECTED + timedelta(seconds=70)), 1)
        [row] = self.publications()
        self.assertEqual(row['version'], flash.VERSION)
        self.assertEqual(json.loads(row['payload'])['method'], 'deterministic-issuer-table')
        with monitor.connect(self.path) as db:
            self.assertEqual(db.execute('SELECT state FROM issuer_result_generic WHERE ticker=?', ('MRVL',)).fetchone()[0], 'superseded')

    def test_the_parser_first_means_no_request(self):
        flash.run_once(self.path, DETECTED + timedelta(seconds=10))
        self.assertEqual(g.run_once(self.path, DETECTED + timedelta(seconds=61), self.fetch), 0)
        self.assertEqual(self.fetched, [])

    def test_a_refused_exhibit_publishes_nothing_and_is_read_once(self):
        self.html = self.html.replace(b'In millions', b'Unaudited')
        self.assertEqual(g.run_once(self.path, DETECTED + timedelta(seconds=61), self.fetch), 0)
        self.assertEqual(self.publications(), [])
        self.assertEqual(g.run_once(self.path, DETECTED + timedelta(seconds=200), self.fetch), 0)
        self.assertEqual(len(self.fetched), 1)
        with monitor.connect(self.path) as db:
            self.assertEqual(tuple(db.execute('SELECT state,reason FROM issuer_result_generic').fetchone()), ('refused', 'units-unrecognized'))

    def test_a_failed_request_is_retried(self):
        def broken(url, ticker):
            self.fetched.append(url)
            raise TimeoutError()
        self.assertEqual(g.run_once(self.path, DETECTED + timedelta(seconds=61), broken), 0)
        g._tried.clear()
        self.assertEqual(g.run_once(self.path, DETECTED + timedelta(seconds=95), self.fetch), 1)

    def test_the_alert_three_minutes_after_detection(self):
        self.html = b'<html><body>no tables</body></html>'
        g.run_once(self.path, DETECTED + timedelta(seconds=61), self.fetch)
        with monitor.connect(self.path) as db:
            self.assertIsNone(g.sync_incident(db, DETECTED + timedelta(seconds=170)))
            self.assertEqual(g.sync_incident(db, DETECTED + timedelta(minutes=3, seconds=1)), 'earnings-figures-missing')
            incident = db.execute("SELECT * FROM operational_incidents WHERE incident_key='earnings-figures:MRVL'").fetchone()
            self.assertEqual((incident['status'], incident['severity'], incident['last_error_code']),
                             ('open', 'critical', 'earnings-figures-missing:MRVL:no-tables'))
            claim = monitor.claim_incident_notification(db, '2026-01-01T00:00:00Z', (DETECTED + timedelta(minutes=4)).isoformat())
        self.assertEqual((claim['transition'], claim['category'], claim['subject']), ('opened', 'earnings-figures', 'MRVL'))
        message = incident_delivery.push_message(claim)
        self.assertEqual(message['title'], '【異常】MRVLの決算の数値が出ていません')
        self.assertIn('no-tables', message['body'])
        sent = []
        self.assertEqual(incident_delivery.send_owner_push(claim, ['{}'], lambda device, m: sent.append(m) or 201, now=DETECTED + timedelta(minutes=4)), 1)
        # the figures arrive (the parser reads the table): resolved, with its own push
        flash.run_once(self.path, DETECTED + timedelta(minutes=5))
        with monitor.connect(self.path) as db:
            self.assertIsNone(g.sync_incident(db, DETECTED + timedelta(minutes=5, seconds=5)))
            self.assertEqual(db.execute("SELECT status FROM operational_incidents WHERE incident_key='earnings-figures:MRVL'").fetchone()[0], 'resolved')
            monitor.finish_incident_notification(db, claim)
            resolved = monitor.claim_incident_notification(db, '2026-01-01T00:00:00Z', (DETECTED + timedelta(minutes=6)).isoformat())
        self.assertEqual(incident_delivery.push_message(resolved)['title'], '【復旧】MRVLの決算の数値がサイトに出ました')

    def test_dec_10_the_alert_read_on_a_snapshot_off_the_lock_is_the_same(self):
        """The incident watch reads on a snapshot after releasing the shared lock and opens the incident under it (snapshot_read)."""
        import threading
        import snapshot_read
        self.html = b'<html><body>no tables</body></html>'
        g.run_once(self.path, DETECTED + timedelta(seconds=61), self.fetch)
        at = DETECTED + timedelta(minutes=3, seconds=1)
        with monitor.connect(self.path) as db:
            expected = g.incident_reading(db, at)
        lines = []
        reading = snapshot_read.read(self.path, threading.Lock(), lambda db: g.incident_reading(db, at), prepare=(monitor.connect,),
                                     connect=monitor.connect, log=lines.append)
        self.assertEqual(lines, [])
        self.assertEqual(reading, expected)
        self.assertEqual(list(reading['late']), ['MRVL'])
        with monitor.connect(self.path) as db:
            self.assertEqual(g.sync_incident(db, at, reading=reading), 'earnings-figures-missing')
            incident = db.execute("SELECT * FROM operational_incidents WHERE incident_key='earnings-figures:MRVL'").fetchone()
        self.assertEqual(incident['last_error_code'], 'earnings-figures-missing:MRVL:no-tables')

    def test_a_release_that_never_gets_figures_closes_without_a_push(self):
        self.html = b'<html><body>no tables</body></html>'
        g.run_once(self.path, DETECTED + timedelta(seconds=61), self.fetch)
        with monitor.connect(self.path) as db:
            g.sync_incident(db, DETECTED + timedelta(minutes=4))
            g.sync_incident(db, DETECTED + g.ALERT_LOOKBACK + timedelta(minutes=1))
            self.assertEqual(db.execute("SELECT status FROM operational_incidents WHERE incident_key='earnings-figures:MRVL'").fetchone()[0], 'resolved')
            event = db.execute("SELECT at FROM incident_events WHERE incident_key='earnings-figures:MRVL' AND event='resolved'").fetchone()[0]
        claim = {'severity': 'critical', 'occurredAt': event, 'transition': 'resolved', 'key': 'earnings-figures:MRVL', 'category': 'earnings-figures',
                 'subject': 'MRVL', 'errorCode': None}
        self.assertEqual(incident_delivery.send_owner_push(claim, ['{}'], lambda d, m: 201, now=DETECTED + g.ALERT_LOOKBACK + timedelta(minutes=1)), 0)


class EarlyDecemberParsers(unittest.TestCase):
    """The company parsers of the Dec 1-17 reporters read the same quarter a year earlier (the layout their next release uses)."""

    def read(self, ticker, text=None):
        import earnings_history_backfill as backfill
        entry = json.loads((FX / 'year-ago/manifest.json').read_text())[ticker]
        text = text or gzip.decompress((FX / 'year-ago' / f'{ticker}.txt.gz').read_bytes()).decode()
        return backfill.read_figures(ticker, entry['primary'], text)

    def test_year_ago_releases(self):
        want = {'MRVL': ('Q3 FY2026', '$2.0745B', '$2.20'), 'CRDO': ('Q2 FY2026', '$268.027M', '$0.44'), 'SNOW': ('Q3 FY2026', '$1.212909B', '$-0.87'),
                'ADBE': ('Q4 FY2025', '$6.194B', '$4.45'), 'MU': ('Q1 FY2026', '$13.643B', '$4.60')}
        for ticker, (period, revenue, eps) in want.items():
            with self.subTest(ticker=ticker):
                parsed, code = self.read(ticker)
                self.assertIsNone(code)
                facts = {f[0]: f[1] for f in parsed['facts']}
                self.assertEqual((parsed['period'], facts['revenue'], facts['eps']), (period, revenue, eps))
                self.assertIn('net-income', facts)

    def test_broadcom_fourth_quarter_with_discontinued_operations(self):
        # FY25 Q4 itself: its year-earlier column (FY24 Q4) carries a discontinued amount in a row with a blank cell, so the parser cannot
        # check net income there and keeps revenue and operating income only (the generic reader reads the quarter: test above).
        parsed, code = self.read('AVGO')
        self.assertEqual(code, 'below-display-floor')
        # FY26 Q4 (Dec 2026): the year-earlier column is FY25 Q4, which has nothing discontinued. The same layout with that column's
        # continuing and net income equal (a copy of the FY25 Q4 statement changed only there) is read in full by the continuing layout.
        text = gzip.decompress((FX / 'year-ago/AVGO.txt.gz').read_bytes()).decode()
        text = flash.clean(text).replace('Net income $ 8,518 $ 4,140 $ 4,324', 'Net income $ 8,518 $ 4,140 $ 4,205')
        text = text.replace('Net income per share $ 1.74 $ 0.85 $ 0.90', 'Net income per share $ 1.74 $ 0.85 $ 0.87')
        parsed, code = self.read('AVGO', text)
        self.assertIsNone(code)
        self.assertEqual({f[0]: f[1] for f in parsed['facts']}['eps'], '$1.74')
        self.assertEqual({f[0]: f[1] for f in parsed['facts']}['net-income'], '$8.518B')

    def test_micron_first_quarter_three_columns(self):
        parsed, _ = self.read('MU')
        self.assertEqual({f[0]: f[2] for f in parsed['facts'] if f[0] in ('revenue', 'eps')}, {'revenue': '$8.709B', 'eps': '$1.67'})


class BloomGuidance(unittest.TestCase):
    def test_a_full_year_outlook_bullet_is_not_the_quarters_revenue(self):
        """Bloom Energy's Q2 2026 release (Jul 28): '... increasing its financial guidance for full-year 2026 as follows: •Revenue: $3.9B
        - $4.2B' was read by the highlight sentences as the quarter's revenue ($3.9B; the statement says $1.065B)."""
        entry = json.loads((ROOT / 'tests/fixtures/prior-releases/manifest.json').read_text())['BE']
        text = gzip.decompress((ROOT / 'tests/fixtures/prior-releases/BE.txt.gz').read_bytes()).decode()
        facts = {f[0]: f[1] for f in flash.parse_with_sentences('BE', text, entry['url'])['facts']}
        self.assertNotIn('revenue', facts)
        self.assertEqual(json.loads((FX / 'prior/expected.json').read_text())['BE']['facts'][0][:2], ['revenue', '$1.065365B'])


if __name__ == '__main__':
    unittest.main()
