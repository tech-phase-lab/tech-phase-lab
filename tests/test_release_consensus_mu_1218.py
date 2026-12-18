"""Dec 18 (owner: the band of 決算の深掘り should show every figure an estimate is stated for): Micron FQ1 FY27's outlook
"$68.0B ± $1.5B" was read as no band at all, so "Q2 revenue guidance $66.5B-$69.5B vs $67.64B expected" was never attached."""
from decimal import Decimal as D
from pathlib import Path
import sqlite3
import sys
import unittest

sys.path.insert(0, str(Path(__file__).resolve().parents[1] / 'scripts/research'))
import release_consensus as c

PAYLOAD = {'ticker': 'MU', 'publishedAt': '2026-12-17T21:06:35.842+00:00', 'facts': [
    {'key': 'revenue', 'value': '$63.613B', 'comparisons': {'yearAgo': '$13.643B'}},
    {'key': 'eps', 'value': '$41.19'},
    {'key': 'adjusted-eps', 'value': '$39.93'},
    {'key': 'guidance-revenue', 'value': '$68.0B ± $1.5B'},
    {'key': 'guidance-eps', 'value': '$43.15 ± $1.00'},
]}


def wire(*rows):
    db = sqlite3.connect(':memory:')
    db.row_factory = sqlite3.Row
    db.execute('CREATE TABLE company_wire(key, ticker, source, title, summary_en, published_at)')
    for i, (title, at) in enumerate(rows):
        db.execute('INSERT INTO company_wire VALUES(?,?,?,?,?,?)', (str(i), 'MU', 'gnews', title, '', at))
    return db


class OutlookExpectations(unittest.TestCase):
    def test_the_dollar_band_is_read(self):
        self.assertEqual(c.bounds('$68.0B ± $1.5B'), [D('68000.0'), D('66500.0'), D('69500.0')])
        self.assertEqual(c.bounds('$65B ± 2%')[0], D('65000'))

    def test_range_and_band_phrases(self):
        want = [('money', (D('66500.0'), D('69500.0')), D('67640.00'))]
        self.assertEqual(c.readings('Micron Q2 revenue guidance $66.5B-$69.5B vs $67.64B expected'), want)
        self.assertEqual(c.readings('sees revenue of $66.5 billion to $69.5 billion, above the $67.64 billion expected'), want)
        self.assertEqual(c.readings('expects revenue of $68 billion, plus or minus $1.5 billion, vs. $67.64 billion expected'), want)
        # a range against a past figure is not an expectation
        self.assertEqual(c.readings('guidance of $66.5B-$69.5B compared with $54.2B last quarter'), [])

    def test_attach_fills_revenue_and_outlook_but_not_the_ambiguous_eps(self):
        db = wire(('Micron revenue $63.61 billion vs. $62.12 billion expected', '2026-12-17T21:20:00+00:00'),
                  ('Micron Q2 revenue guidance $66.5B-$69.5B vs $67.64B expected', '2026-12-17T21:30:00+00:00'))
        out = {f['key']: f.get('comparisons', {}).get('consensus') for f in c.attach(db, PAYLOAD)['facts']}
        self.assertEqual(out, {'revenue': '$62.12B', 'eps': None, 'adjusted-eps': None, 'guidance-revenue': '$67.64B', 'guidance-eps': None})

    def test_a_range_that_is_not_the_company_outlook_is_not_attached(self):
        db = wire(('Micron Q2 revenue guidance $60B-$62B vs $67.64B expected', '2026-12-17T21:30:00+00:00'))
        out = {f['key']: f.get('comparisons', {}).get('consensus') for f in c.attach(db, PAYLOAD)['facts']}
        self.assertIsNone(out['guidance-revenue'])


if __name__ == '__main__':
    unittest.main()
