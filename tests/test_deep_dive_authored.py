"""Hand-written 決算の深掘り words (owner, Dec 18): lib/research/deep-dive/authored/<TICKER>.json, every figure tied to a quoted source line.

The checker (scripts/research/check_deep_dive_authored.py) must pass for every committed file and fail for a figure that is not in the
cited quotes, an uncited figure, or a quote that is not in the stored document. No network, no model."""
import copy
import json
import re
import sys
import unittest
from pathlib import Path

ROOT = Path(__file__).resolve().parents[1]
sys.path.insert(0, str(ROOT / 'scripts/research'))
import check_deep_dive_authored as authored  # noqa: E402

AUTHORED = ROOT / 'lib/research/deep-dive/authored'


class AuthoredWordsTests(unittest.TestCase):
    @classmethod
    def setUpClass(cls):
        cls.mu = json.loads((AUTHORED / 'MU.json').read_text(encoding='utf-8'))

    def test_every_committed_file_passes(self):
        tickers = sorted(p.stem for p in AUTHORED.glob('*.json'))
        self.assertIn('MU', tickers)
        for ticker in tickers:
            self.assertEqual(authored.check(ticker), [], ticker)

    def test_every_committed_file_is_served(self):
        stored = (ROOT / 'lib/research/deep-dive-stored.ts').read_text(encoding='utf-8')
        listed = re.search(r'STORED_AUTHORED[^=]*=\s*\{([^}]*)\}', stored)[1]
        for path in AUTHORED.glob('*.json'):
            self.assertIn(f'./deep-dive/authored/{path.name}', stored)
            self.assertRegex(listed, rf'\b{path.stem}:')

    def test_micron_is_the_owner_approved_sample(self):
        self.assertEqual(self.mu['period'], 'FQ1 2027')
        self.assertEqual(self.mu['copy']['headline']['ja'], '売上とEPSは予想超え 伸びは加速')

    def test_a_figure_not_in_the_cited_quotes_fails(self):
        data = copy.deepcopy(self.mu)
        column = data['copy']['themes'][0]['columns'][0]
        column['value'] = {'ja': '475億ドル', 'en': '$47.5B'}
        problems = authored.check('MU', data)
        self.assertTrue(any('475' in p or '47.5' in p or 'not in the cited quotes' in p for p in problems), problems)

    def test_a_figure_without_a_cite_fails(self):
        data = copy.deepcopy(self.mu)
        data['copy']['bullets'][0]['cite'] = []
        self.assertTrue(any('cites no quote' in p for p in authored.check('MU', data)))

    def test_a_quote_not_in_the_document_fails(self):
        data = copy.deepcopy(self.mu)
        data['quotes']['dram']['text'] = 'Fiscal Q1 DRAM revenue was a record $48.0 billion'
        self.assertTrue(any('quote dram is not found' in p for p in authored.check('MU', data)))

    def test_another_quarter_fails(self):
        data = copy.deepcopy(self.mu)
        data['period'] = 'FQ4 2026'
        self.assertTrue(any('period' in p for p in authored.check('MU', data)))


if __name__ == '__main__':
    unittest.main()
