"""ASML's weekly buyback transaction report gets its Japanese note from the table, without a model call (Dec 1)."""
from datetime import datetime, timezone
import json
from pathlib import Path
import sys
import tempfile
import unittest

sys.path.insert(0, str(Path(__file__).resolve().parents[1] / 'scripts/research'))
import buyback_transactions
import official_research as research
from test_headline_translation import ENV

NOW = datetime(2026, 11, 30, 13, 30, tzinfo=timezone.utc)
URL = 'https://mfn.se/one/a/asml-holding/asml-reports-transactions-under-its-current-share-buyback-program-ff93c918'
TITLE = 'ASML reports transactions under its current share buyback program'
ROWS = [('23-Nov-26', '80,000', '1,231.06', '98,485,160'), ('24-Nov-26', '160,000', '1,221.73', '195,476,752'),
        ('25-Nov-26', '160,000', '1,157.56', '185,209,344'), ('26-Nov-26', '80,000', '1,170.94', '93,675,576'),
        ('27-Nov-26', '25,000', '1,206.83', '30,170,798')]
ABOUT = ('ASML is a leading supplier to the semiconductor industry. The company provides chipmakers with hardware, software and services '
         'to mass produce the patterns of integrated circuits (microchips). ') * 6


def body(rows=ROWS, separator='\n'):
    table = separator.join(separator.join((day, shares, '€' + price, '€' + value)) for day, shares, price, value in rows)
    return (TITLE + '\nVELDHOVEN, the Netherlands – ASML Holding N.V. (ASML) reports the following transactions, conducted under '
            "ASML's current share buyback program. \nDate\nTotal repurchased shares\nWeighted average price\nTotal repurchased value\n"
            + table + "\nASML’s current share buyback program was announced on 28 January 2026.\nThis regular update of the "
            'transactions conducted under the buyback program is to be made public under the Market Abuse Regulation (Nr. 596/2014).\n'
            'About ASML\n' + ABOUT)


class BuybackTransactionNoteTests(unittest.TestCase):
    def setUp(self):
        tmp = tempfile.TemporaryDirectory()
        self.addCleanup(tmp.cleanup)
        self.path = Path(tmp.name) / 'db.sqlite'

    def seed(self, text):
        with research.connect(self.path) as db:
            db.execute('INSERT INTO sources(url,ticker,title,published_on,discovered_at,sha256) VALUES(?,?,?,?,?,?)',
                       (URL, 'ASML', TITLE, '2026-11-30', NOW.isoformat(), 'body-v1'))
            db.execute('INSERT INTO release_events(url,ticker,detected_at) VALUES(?,?,?)', (URL, 'ASML', NOW.isoformat()))
            db.execute('INSERT INTO source_revisions(url,sha256,observed_at,extracted_text,extracted_chars) VALUES(?,?,?,?,?)',
                       (URL, 'body-v1', NOW.isoformat(), text, len(text)))

    def test_the_weekly_report_is_published_from_its_table_without_a_model_call(self):
        self.seed(body())
        calls = []
        self.assertEqual(research.run_once(self.path, lambda payload, key: calls.append(payload) or {}, ENV, NOW.timestamp()), 'done')
        self.assertEqual(calls, [])
        with research.connect(self.path) as db:
            [item] = research.feed(db, NOW)
        self.assertEqual(item['title']['ja'], 'ASML、自社株買いの取得実績を報告（11月23日〜11月27日）')
        self.assertEqual(len(item['facts']), 5)
        self.assertEqual(item['facts'][1]['ja'], '11月24日に自社株160,000株を買い戻した（加重平均価格€1,221.73、取得金額€195,476,752）')
        self.assertEqual(item['facts'][1]['en'],
                         'On Nov 24, ASML repurchased 160,000 shares at a weighted average price of €1,221.73, worth €195,476,752')
        self.assertNotIn('evidenceQuote', json.dumps(item))

    def test_every_fact_cites_only_its_own_line_and_passes_the_note_checks(self):
        for separator in ('\n', '  '):
            with self.subTest(separator=repr(separator)):
                text = body(separator=separator)
                note = buyback_transactions.checked({'ticker': 'ASML', 'title': TITLE, 'body': text}, research.validate)
                self.assertIsNotNone(note)
                for fact, (day, shares, price, value) in zip(note['facts'], ROWS):
                    self.assertTrue(fact['evidenceQuote'].startswith(day))
                    self.assertTrue(fact['evidenceQuote'].endswith(value))

    def test_anything_else_keeps_the_model_path(self):
        for row in ({'ticker': 'ASML', 'title': 'ASML reports €11.7 billion total net sales', 'body': body()},
                    {'ticker': 'NVDA', 'title': TITLE, 'body': body()},
                    {'ticker': 'ASML', 'title': TITLE, 'body': body(ROWS[:2])},
                    {'ticker': 'ASML', 'title': TITLE, 'body': body().replace('reports the following transactions', 'reports')}):
            self.assertIsNone(buyback_transactions.checked(row, research.validate))

    def test_a_table_that_does_not_pass_the_checks_falls_back_to_the_model(self):
        rejected = lambda note, text, title: (_ for _ in ()).throw(ValueError('unsupported-number'))
        self.assertIsNone(buyback_transactions.checked({'ticker': 'ASML', 'title': TITLE, 'body': body()}, rejected))


if __name__ == '__main__':
    unittest.main()
