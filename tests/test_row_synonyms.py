"""Renamed rows and the outlook in common wordings (Dec 10, after Broadcom's FY26 Q4 release renamed three income-statement rows and its
card lost the gross margin, operating income and guidance).

- For every company parser (issuer_result_flash.PROFILES), each row label it reads is renamed in its real release to another common
  wording of the same line (ROW_SYNONYMS) and the release must still read exactly as before.
- The synonyms only add: a configured label always wins, and a synonym that would pick a different row is refused by the checks.
- The outlook read in the common wordings (release_extras.stated_outlook) from the real releases of Dec 2026.
"""
import gzip
import re
import sys
import unittest
from pathlib import Path

sys.path.insert(0, str(Path(__file__).resolve().parents[1] / 'scripts/research'))
import issuer_result_flash as flash  # noqa: E402
import release_extras  # noqa: E402

FX = Path(__file__).parent / 'fixtures'


def release(path):
    return ' '.join(gzip.open(FX / path, 'rt').read().split())


# the second wording each row is renamed to (the first one that is not already the company's own label and not printed elsewhere)
TARGETS = {
    'revenue': ['Total revenues', 'Revenue', 'Net revenue', 'Net sales', 'Total net revenue'],
    'cost': ['Cost of revenue', 'Cost of sales', 'Total cost of revenues'],
    'total-costs': ['Total costs and expenses', 'Total operating costs and expenses'],
    'gross': ['Gross profit', 'Gross margin'],
    'opex': ['Total operating expenses', 'Operating expenses'],
    'operating': ['Operating income (loss)', 'Income from operations', 'Operating income'],
    'pretax': ['Income (loss) before income taxes', 'Income before income taxes', 'Earnings before income taxes'],
    'tax': ['Provision for (benefit from) income taxes', 'Income tax expense (benefit)', 'Provision for income taxes'],
    'net': ['Net income (loss)', 'Net earnings', 'Net income'],
    'nci': ['Less: Net income (loss) attributable to noncontrolling interests', 'Net income attributable to noncontrolling interest'],
    'attrib': ['Net income attributable to common stockholders', 'Net income (loss) attributable to common shareholders'],
    'eps': ['Diluted net income per share', 'Net income per share - diluted', 'Diluted earnings per share'],
    'shares': ['Weighted-average shares used to compute net income per share - diluted', 'Shares used in computing diluted net income per share'],
    'gross-margin': ['Gross profit margin', 'GAAP gross margin'],
}
NO_SYNONYM = {'cont', 'disc', 'equity', 'expense', 'other', 'interest', 'interest-income', 'interest-expense', 'gain', 'controlling'}

# the labels each company's own parser reads, by row key (the statement layouts from STATEMENT; the others as their parsers name them)
CUSTOM = {
    'NBIS': {'revenue': r'Revenues'},
    'CRWV': {'revenue': 'Revenue', 'operating': 'Operating income', 'eps': r'Diluted net (?:loss|income) per share'},
    'NVDA': {'revenue': 'Revenue', 'net': 'Net income', 'operating': 'Operating income', 'gross-margin': 'Gross margin'},
    'DELL': {'revenue': 'Total net revenue', 'operating': 'Operating income', 'net': 'Net income'},
    'MU': {'revenue': 'Revenue', 'cost': 'Cost of goods sold', 'gross': 'Gross margin', 'operating': 'Operating income', 'net': 'Net income'},
    'TSM': {'revenue': 'Net sales', 'operating': 'Income from operations', 'net': 'Net income'},
    'ASML': {'revenue': 'Total net sales', 'net': 'Net income', 'gross': 'Gross profit', 'gross-margin': r'Gross margin \(%\)'},
    'GEV': {'revenue': 'Total revenues', 'net': r'Net income \(loss\)', 'eps': 'Diluted EPS'},
    'ORCL': {'revenue': 'Total revenues', 'opex': 'Total operating expenses', 'operating': 'OPERATING INCOME', 'pretax': 'INCOME BEFORE INCOME TAXES',
             'tax': 'Provision for income taxes', 'net': 'NET INCOME'},
    'SKHY': {'revenue': 'Revenue', 'operating': 'Operating Profit'},
    'QCOM': {'revenue': 'Revenues', 'eps': r'Diluted earnings(?: \(loss\))? per share \(EPS\)', 'total-costs': 'Total costs and expenses',
             'operating': r'Operating income(?: \(loss\))?'},
    'CEG': {k: v for k, v in flash.CEG_ROWS.items() if k not in flash.CEG_OPTIONAL},
    'IBM': {k: v for k, v in flash.IBM_ROWS.items() if k not in flash.IBM_SYNONYMS},
    'IREN': {k: v for k, v in flash.IREN_ROWS.items() if k not in ('opex', 'other')},
    'TSLA': flash.TESLA_ROWS,
    'VST': {'revenue': 'Operating revenues', 'operating': r'Operating income(?: \(loss\))?', 'pretax': r'Net income(?: \(loss\))? before income taxes',
            'tax': r'Income tax (?:\(expense\) benefit|expense)', 'attrib': r'Net income(?: \(loss\))? attributable to Vistra'},
    'COHR': {'revenue': 'Revenues', 'pretax': r'Earnings Before Income Taxes', 'tax': 'Income Taxes', 'net': 'Net Earnings',
             'attrib': r'Net Earnings Attributable to Coherent Corp\.', 'eps': 'Diluted Earnings Per Share'},
}
# renames whose new wording is ambiguous in that release, which then reads fewer figures (never another figure): Vistra prints a second
# "Net income attributable to Vistra common stock" line
# "Net income attributable to Vistra common stock" line; GE Vernova's results summary also prints each segment's "Revenue"
AMBIGUOUS = {('VST', 'attrib'), ('GEV', 'revenue')}
LAYOUTS = {'KLAC': ['KLAC', 'KLAC-FY'], 'AVGO': ['AVGO', 'AVGO-CONT']}


def labels_of(ticker):
    if ticker in CUSTOM:
        return dict(CUSTOM[ticker])
    out = {}
    for name in LAYOUTS.get(ticker, [ticker]):
        cfg = flash.STATEMENT[name]
        for key, label in cfg['rows'].items():
            if isinstance(label, str):
                synonym = 'total-costs' if key == 'cost' and cfg.get('op-direct') else key
                if not (key == 'cost' and cfg.get('op-signed')):
                    out.setdefault(synonym, label)
    return out


ROW_END = r'(?= (?:\$ ?)?[\d(—]| Quarterly Results)'


def renamed(text, label, target):
    """`text` with every row printed under `label` (a label followed by its figures) printed under `target` instead."""
    return re.sub(r'(?<![A-Za-z])(?:' + label + r')' + ROW_END, lambda m: target, text)


def other_synonym_rows(key, label, text):
    """Rows the shared synonyms of `key` already find in the release besides the company's own label (AMD's "Cost of sales" line above
    its "Total cost of sales"): renaming the labelled row would leave two candidates, and the checks then read fewer figures."""
    own = {m.start() for m in re.finditer(r'(?<![A-Za-z])(?:' + label + r')' + ROW_END, text)}
    return [m.start() for p in flash.synonym_patterns(key) for m in re.finditer(r'(?<![A-Za-z])' + p + ROW_END, text) if m.start() not in own]


def target_for(key, label, text):
    if other_synonym_rows(key, label, text):
        return None
    for target in TARGETS[key]:
        if re.fullmatch(label, target) or re.fullmatch(label, target, re.I) or re.search(r'(?<![A-Za-z])' + re.escape(target) + ROW_END, text, re.I):
            continue
        return target
    return None


def reading(ticker, text):
    try:
        parsed = flash.PROFILES[ticker]['parse'](text, None if ticker != 'NBIS' else
                                                 'https://nebius.com/newsroom/nebius-reports-third-quarter-2026-financial-results')
    except ValueError as exc:
        return str(exc)
    # the reported figures (an outlook table may print the renamed word too: its own reader is the outlook tests' business)
    return parsed['period'], [tuple(f[:3]) for f in parsed['facts'] if not f[0].startswith('guidance-')]


class RenamedRows(unittest.TestCase):
    def test_every_profile_reads_its_release_with_each_row_renamed(self):
        """Each row the company's parser reads, renamed to another common wording, in its latest real release: the same reading."""
        renamed_rows, skipped, covered = 0, [], set()
        for ticker in flash.PROFILES:
            text = release(f'latest-releases/{ticker}.txt.gz')
            before = reading(ticker, text)
            self.assertIsInstance(before, tuple, ticker)
            for key, label in labels_of(ticker).items():
                if key in NO_SYNONYM or key not in TARGETS:
                    continue
                spots = list(re.finditer(r'(?<![A-Za-z])(?:' + label + r')' + ROW_END, text))
                # only a whole row label is renamed (a pattern for the end of a longer label, "... common stockholders: Basic $ ... Diluted", is not)
                if not spots or (ticker, key) in AMBIGUOUS or not all(re.search(flash.SYN_START + '$', text[:m.start()]) for m in spots):
                    skipped.append(f'{ticker}:{key}')
                    continue
                target = target_for(key, label, text)
                if target is None:
                    skipped.append(f'{ticker}:{key}')
                    continue
                with self.subTest(ticker=ticker, row=key, to=target):
                    self.assertEqual(reading(ticker, renamed(text, label, target)), before)
                    renamed_rows += 1
                    covered.add(ticker)
        self.assertGreater(renamed_rows, 200)
        self.assertEqual({t for t in flash.PROFILES} - covered, set())

    def test_broadcom_fy26_q4_renamed_rows(self):
        """The Broadcom case itself: 'Revenue', 'Gross profit' and 'Provision for (benefit from) income taxes' read through the shared
        table even with the company's own labels reduced to the old wordings."""
        text = ' '.join((FX / 'broadcom-results-q4fy26.txt').read_text().split())
        old = {**flash.STATEMENT['AVGO'], 'rows': {**flash.STATEMENT['AVGO']['rows'], 'revenue': 'Net revenue', 'gross': 'Gross margin',
                                                   'tax': 'Provision for income taxes'}}
        cont = {**flash.STATEMENT['AVGO-CONT'], 'rows': {**flash.STATEMENT['AVGO-CONT']['rows'], 'revenue': 'Net revenue', 'gross': 'Gross margin',
                                                         'tax': 'Provision for income taxes'}}
        self.assertEqual(flash.fullest_layout(text, old, cont)['facts'], flash.PROFILES['AVGO']['parse'](text)['facts'])
        keys = [f[0] for f in release_extras.supplement(text, flash.PROFILES['AVGO']['parse'](text))['facts']]
        self.assertTrue({'revenue', 'gross-margin', 'operating-income', 'net-income', 'eps', 'guidance-revenue'} <= set(keys), keys)


class SynonymsOnlyAdd(unittest.TestCase):
    def test_configured_label_wins_over_a_synonym(self):
        block = 'Statement (in millions) 2026 2025 Net sales 10 8 Total revenues 12 9 Cost 1 1'
        self.assertEqual(flash.statement_row(block, 'Net sales', 2, 'revenue'), [10, 8])

    def test_ambiguous_configured_label_does_not_fall_back(self):
        block = 'Statement (in millions) 2026 2025 Revenue 10 8 Other 1 1 Revenue 11 9 Total revenues 12 9'
        self.assertIsNone(flash.statement_row(block, 'Revenue', 2, 'revenue'))

    def test_synonym_must_start_a_row(self):
        # "Cost of revenue" never answers for revenue; "Total revenues" does when the configured label is gone
        block = 'Statement (in millions) 2026 2025 Cost of revenue 5 4 Gross profit 7 5'
        self.assertIsNone(flash.statement_row(block, 'Net revenue', 2, 'revenue'))
        self.assertEqual(flash.statement_row('2026 2025 Total revenues 12 9 Cost of revenue 5 4', 'Net revenue', 2, 'revenue'), [12, 9])

    def test_two_rows_under_one_synonym_read_nothing(self):
        self.assertIsNone(flash.statement_row('2026 2025 Revenue 12 9 Revenue 3 2', 'Net revenue', 2, 'revenue'))

    def test_statement_rows_synonym_needs_the_whole_label(self):
        rows = [('Total cost of revenue', ['5', '4']), ('Gross profit', ['7', '5'])]
        self.assertIsNone(flash.row_values(rows, 'TOTAL REVENUE', 2, 'revenue'))
        self.assertEqual(flash.row_values([('REVENUES Total revenues', ['12', '9'])], 'TOTAL REVENUE', 2, 'revenue'), [12, 9])


class ReleasesOfDecember(unittest.TestCase):
    """The figures the release states that the card lacked (earnings audit, Dec 10), from the companies' real releases."""

    def full(self, ticker):
        text = release(f'releases-1210/{ticker}.txt.gz')
        parsed = release_extras.supplement(text, flash.parse_with_sentences(ticker, text, None))
        return {f[0]: f[1] for f in parsed['facts']}

    def test_gross_margin_from_ibm_and_tesla_statements(self):
        self.assertEqual(self.full('IBM')['gross-margin'], '56.8%')     # "Gross Profit Margin: GAAP: 56.8 percent"
        self.assertEqual(self.full('TSLA')['gross-margin'], '19.6%')    # 5,494 / 28,046; "Total GAAP gross margin ... 160 bp"

    def test_next_quarter_revenue_outlook(self):
        expected = {'ADBE': '$7.3B-$7.35B', 'APH': '$10.3B-$10.5B', 'COHR': '$2.55B-$2.75B', 'CRM': '$12.14B-$12.29B',
                    'LRCX': '$8.6B ± $400M', 'NFLX': '$13.442B', 'PANW': '$3.53B-$3.55B', 'QCOM': '$10.4B-$11.2B'}
        for ticker, value in expected.items():
            with self.subTest(ticker=ticker):
                self.assertEqual(self.full(ticker).get('guidance-revenue'), value)

    def test_full_year_revenue_outlook(self):
        expected = {'ADBE': '$27.9B-$28.1B', 'APH': '$36.9B-$37.1B', 'BE': '$4.4B-$4.6B', 'CRM': '$46.25B-$46.4B', 'GEV': '$46.5B-$47.5B',
                    'IONQ': '$505M-$515M', 'NFLX': '$51.1B', 'PANW': '$14.52B-$14.57B', 'PLTR': '$8.53B-$8.534B', 'VRT': '$14.45B-$14.85B'}
        for ticker, value in expected.items():
            with self.subTest(ticker=ticker):
                self.assertEqual(self.full(ticker).get('guidance-fy-revenue'), value)
        self.assertEqual(self.full('IBM').get('guidance-fy-revenue-growth'), '4%-5%')

    def test_outlook_kept_out(self):
        # an acquired business's expected sales (Amphenol), a segment's revenue (GE Vernova's Electrification), a result sentence under a
        # headline that names the year's guidance (IonQ) and subscription revenues only (ServiceNow) are never the company's outlook
        self.assertNotIn('$320M', str(release_extras.stated_outlook(release('releases-1210/APH.txt.gz'), 'Q3 2026')))
        self.assertNotIn('$14.5B-$15B', str(release_extras.stated_outlook(release('releases-1210/GEV.txt.gz'), 'Q3 2026')))
        self.assertNotIn('$173.8M', str(release_extras.stated_outlook(release('releases-1210/IONQ.txt.gz'), 'Q3 2026')))
        self.assertEqual(release_extras.stated_outlook(release('latest-releases/NOW.txt.gz'), 'Q3 2026'), [])

    def test_wrong_quarter_or_year_is_no_outlook(self):
        text = 'For the first quarter of 2027, we expect total revenue in the range of $1.0 billion to $1.2 billion.'
        self.assertEqual(release_extras.stated_outlook(text, 'Q3 2026'), [])
        self.assertEqual(release_extras.stated_outlook(text.replace('first quarter of 2027', 'fourth quarter of 2026'), 'Q3 2026')[0][:2],
                         ('guidance-revenue', '$1B-$1.2B'))
        two = text.replace('first quarter of 2027', 'fourth quarter of 2026') + ' For the fourth quarter of 2026, we expect revenue of $1.3 billion to $1.4 billion.'
        self.assertEqual(release_extras.stated_outlook(two, 'Q3 2026'), [])

    def test_an_existing_outlook_is_never_replaced(self):
        text = release('latest-releases/AVGO.txt.gz')
        before = flash.PROFILES['AVGO']['parse'](text)
        after = release_extras.supplement(text, before)
        self.assertEqual([f for f in after['facts'] if f[0] == 'guidance-revenue'], [f for f in before['facts'] if f[0] == 'guidance-revenue'])


if __name__ == '__main__':
    unittest.main()
