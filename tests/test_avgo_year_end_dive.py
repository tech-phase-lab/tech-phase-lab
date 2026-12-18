"""Broadcom's Q4 FY2026 (fiscal-year) release, Dec 9 2026: its 決算の深掘り must build and pass from the release alone.

The release renamed "Net revenue" to "Revenue" and "Gross margin on ... basis" to "Gross profit on ... basis", printed the fiscal
year's highlights table under the quarter's, and stated AI revenue with a year-over-year change only. dive_figures.broadcom read none
of revenue, gross profit, operating income, EPS, segments or AI revenue, so every patrol from Dec 9 stored the dive as failed
("missing:revenue,...") and the page kept the Q3 FY2026 dive (patrol code dive-stale) while 直近決算 already showed Q4 FY2026.
"""
from datetime import datetime, timezone
import json
import sys
import unittest
from pathlib import Path

ROOT = Path(__file__).resolve().parents[1]
sys.path.insert(0, str(ROOT / 'scripts/research'))
import check_dives  # noqa: E402
import dive_figures  # noqa: E402
import earnings_dive_generate as gen  # noqa: E402
import earnings_patrol as patrol  # noqa: E402

URL = 'https://www.sec.gov/Archives/edgar/data/1730168/000173016826000089/avgo-11012026x8kxex99.htm'


def q4_text():
    return ' '.join((ROOT / 'tests/fixtures/broadcom-results-q4fy26.txt').read_text().split())


def q4_release():
    text = q4_text()
    filings = {'filings': {'recent': {'form': ['8-K'], 'acceptanceDateTime': ['2026-12-09T21:17:56.000Z'], 'items': ['2.02,9.01'],
                                      'accessionNumber': ['0001730168-26-000089'], 'primaryDocument': ['avgo-20261209.htm']}}}
    release = patrol.latest_release('AVGO', filings, datetime(2026, 12, 18, tzinfo=timezone.utc), exhibit=lambda *a: (URL, text),
                                    primary=lambda *a: None)
    release['releasedOn'] = '2026-12-09'
    return release


class BroadcomYearEndRelease(unittest.TestCase):
    def test_every_figure_of_the_year_end_release_is_read(self):
        f = dive_figures.SPECS['AVGO'](check_dives.normalize(q4_text()))
        self.assertEqual(f['revenue'].raws, ['35442', '29591', '18015'])
        self.assertEqual(f['grossProfitNonGaap'].raws, ['25722', '22191', '14039'])
        self.assertEqual(f['opIncomeNonGaap'].raws, ['23551', '20095', '11921'])
        self.assertEqual(f['epsBoth'].raws, ['3.22', '1.74', '3.91', '1.95'], 'the quarter\'s highlights table, not the fiscal year\'s')
        self.assertEqual(f['semis'].raws[0], '26534')
        self.assertEqual(f['software'].raws[0], '8908')
        self.assertEqual(f['ai'].raws, ['22.3', '245'], 'YoY only: this release prints no QoQ change')
        self.assertEqual(f['guidanceAi'].raws, ['26.0'])
        self.assertEqual(f['guidanceRevenue'].raws, ['38.7'])

    def test_the_q4_dive_builds_and_passes_every_check_from_the_release(self):
        release = q4_release()
        self.assertEqual(release['period'], 'Q4 FY2026')
        previous = gen.previous_dive('AVGO')
        self.assertEqual(previous['period'], 'Q3 FY2026')
        texts = {URL: check_dives.normalize(release['text'])}
        for e in previous['evidence']:
            texts[e['url']] = (texts.get(e['url'], '') + ' ' + check_dives.normalize(e['quote'])).strip()
        draft = gen.build('AVGO', release, previous, None, '2026-12-18')
        self.assertEqual(gen.checks('AVGO', draft, release, previous, texts), [])
        self.assertEqual((draft['period'], draft['periodEnd'], draft['releasedOn']), ('Q4 FY2026', '2026-11-01', '2026-12-09'))
        self.assertEqual(draft['numbers']['revenue'], {'current': 35442.0, 'previous': 29591.0, 'yearAgo': 18015.0})
        self.assertEqual(draft['numbers']['adjustedEPS'], 3.91)
        self.assertEqual(draft['tiles'][1]['note'], {'ja': '前年同期比 +245%', 'en': '+245% YoY'})
        prose = json.dumps(draft['summary'], ensure_ascii=False)
        self.assertNotIn('前期比+245', prose)
        self.assertIn('前年同期比+245%', prose)
        self.assertIn('up 245% YoY', prose)

    def test_the_patrol_marks_the_dive_due_and_the_generator_stores_it_as_passed(self):
        import tempfile
        import monitor
        release = q4_release()
        with tempfile.TemporaryDirectory() as folder, monitor.connect(Path(folder) / 'db.sqlite') as db:
            self.assertEqual(gen.due({'AVGO:release': release}, db), ['AVGO'])
            state = gen.generate(db, 'AVGO', release, datetime(2026, 12, 18, tzinfo=timezone.utc))
            self.assertEqual(state, 'passed')
            self.assertEqual(gen.published(db)['AVGO']['period'], 'Q4 FY2026')

    def caution_watch(self, report):
        release = q4_release()
        if report:
            release['report'] = report
        previous = gen.previous_dive('AVGO')
        texts = {URL: check_dives.normalize(release['text'])}
        for e in previous['evidence']:
            texts[e['url']] = (texts.get(e['url'], '') + ' ' + check_dives.normalize(e['quote'])).strip()
        draft = gen.build('AVGO', release, previous, None, '2026-12-18')
        self.assertEqual(gen.checks('AVGO', draft, release, previous, texts), [])
        sections = draft['summary']['cards']['caution']['sections']
        return next(x['text'] for x in sections if x['key'] == 'watch'), json.dumps(draft, ensure_ascii=False)

    def test_the_caution_card_names_the_filed_10k_not_a_future_10q(self):
        # production, Dec 18: the 10-K (0001730168-26-000094) was filed Dec 16, a week after the release; it states the
        # concentration for the fiscal year only, so the dive points to it and never promises a 10-Q
        ten_k = {'url': 'https://www.sec.gov/Archives/edgar/data/1730168/000173016826000094/avgo-20261101.htm', 'form': '10-K',
                 'accession': '0001730168-26-000094', 'text': 'Annual report text without the quarterly tables.'}
        watch, whole = self.caution_watch(ten_k)
        self.assertIn('提出済みの年次報告書(10-K)に通期の数字で載っています', watch['ja'])
        self.assertIn('The annual report (10-K), already filed, gives the customer concentration for the full fiscal year.', watch['en'])
        self.assertNotIn('10-Q', whole)

    def test_before_the_10k_is_filed_a_fiscal_q4_dive_points_to_the_coming_10k(self):
        watch, whole = self.caution_watch(None)
        self.assertIn('決算発表のあとに出る年次報告書(10-K)', watch['ja'])
        self.assertIn('The annual report (10-K), filed after the release', watch['en'])
        self.assertNotIn('10-Q', whole)

    def test_the_q3_release_still_reads_its_quarter_over_quarter_ai_change(self):
        f = dive_figures.SPECS['AVGO']('Q3 AI semiconductor revenue of $16.7 billion grew 221% year-over-year, and 54% quarter-over-quarter.')
        self.assertEqual(f['ai'].raws, ['16.7', '221', '54'])
        g = dive_figures.SPECS['AVGO']('we expect AI semiconductor revenue to accelerate to $21.7 billion, up 236% year-over-year.')
        self.assertEqual(g['guidanceAi'].raws, ['21.7'])


if __name__ == '__main__':
    unittest.main()
