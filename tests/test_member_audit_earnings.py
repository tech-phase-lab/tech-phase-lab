"""Member audit, Dec 8 (P01, P03, P05): the next quarter's 決算の深掘り carries its own release's guidance note, Credo's second-quarter
release (five-column tables) is read, and NBIS's change card compares with the previous quarter."""
import gzip
import json
import sys
import tempfile
import unittest
from datetime import datetime, timezone
from pathlib import Path

ROOT = Path(__file__).resolve().parents[1]
sys.path.insert(0, str(ROOT / 'scripts/research'))
import check_dives  # noqa: E402
import dive_writers  # noqa: E402,F401 - loads dive_company_writers in its own order
import dive_company_writers  # noqa: E402
import dive_figures  # noqa: E402
import earnings_dive_generate as gen  # noqa: E402
import earnings_patrol as patrol  # noqa: E402
import monitor  # noqa: E402

FIXTURES = ROOT / 'tests/fixtures'
URLS = {'CRDO': 'https://www.sec.gov/Archives/edgar/data/1807794/000180779426000099/credoq22027ex-991.htm',
        'MRVL': 'https://www.sec.gov/Archives/edgar/data/1835632/000183563226000099/mrvl-20261201xex991.htm'}


def flat(name):
    return ' '.join((FIXTURES / name).read_text().split())


def release(ticker, name, day='2026-12-01'):
    text = flat(name)
    read = patrol.latest_release(ticker, {'filings': {'recent': {'form': ['8-K'], 'acceptanceDateTime': [day + 'T21:05:00.000Z'],
                                 'items': ['2.02'], 'accessionNumber': [f'{ticker}-q-1'], 'primaryDocument': ['x']}}},
                                 datetime(2026, 12, 8, tzinfo=timezone.utc), exhibit=lambda *a: (URLS[ticker], text), primary=lambda *a: None)
    read['releasedOn'] = day
    return read


def texts(ticker, read, previous):
    out = {read['url']: check_dives.normalize(read['text'])}
    fixture = check_dives.read_fixture(FIXTURES / f'dives/{ticker}-source.txt')
    for e in previous['evidence']:
        out[e['url']] = (out.get(e['url'], '') + ' ' + ' '.join(fixture.get(e['url'], [])) + ' ' + check_dives.normalize(e['quote'])).strip()
    return out


class CredoSecondQuarter(unittest.TestCase):
    def test_the_five_column_tables_are_read_and_the_first_quarter_still_is(self):
        q2 = dive_figures.read('CRDO', flat('credo-results-q2fy27.txt'))
        q1 = dive_figures.read('CRDO', gzip.open(FIXTURES / 'latest-releases/CRDO.txt.gz', 'rt').read())
        for figures in (q1, q2):
            self.assertEqual(sorted(k for k, v in figures.items() if v is None), [])
        self.assertEqual(q2['revenue'].raws, ['540189', '479003', '268027'])        # this quarter, the previous one, a year earlier
        self.assertEqual(q2['gm'].raws, ['67.6', '68.0', '67.7'])
        self.assertEqual(q2['sbc'].raws, ['101973', '87979', '45324'])
        self.assertEqual(q2['guidanceRevenue'].raws, ['645.0', '655.0'])

    def test_the_q2_dive_is_built_checked_and_carries_its_own_outlook_note(self):
        previous, read = gen.previous_dive('CRDO'), release('CRDO', 'credo-results-q2fy27.txt')
        draft = gen.build('CRDO', read, previous, None, '2026-12-08')
        self.assertEqual(gen.checks('CRDO', draft, read, previous, texts('CRDO', read, previous)), [])
        self.assertEqual(draft['period'], 'Q2 FY2027')
        self.assertEqual(draft['numbers']['guidance'], {'low': 645.0, 'high': 655.0, 'grossMarginPercent': 66.0})
        self.assertEqual(draft['basis']['guidance'], 'Company range: $645–655M. Gross margin is the midpoint of the 65.0–67.0% non-GAAP range.')
        self.assertEqual(draft['basis']['guidanceJa'], '会社の見通しは6.45億〜6.55億ドル。粗利益率は、調整後(non-GAAP)の見通し65.0〜67.0%の中央値です。')
        self.assertNotIn('525', json.dumps(draft['basis']))


class MarvellThirdQuarter(unittest.TestCase):
    def test_the_guidance_note_is_this_releases(self):
        previous, read = gen.previous_dive('MRVL'), release('MRVL', 'marvell-results-q3fy27.txt')
        draft = gen.build('MRVL', read, previous, None, '2026-12-08')
        self.assertEqual(gen.checks('MRVL', draft, read, previous, texts('MRVL', read, previous)), [])
        self.assertEqual(draft['numbers']['guidance'], {'low': 3705.0, 'high': 4095.0, 'grossMarginPercent': 59.5})
        self.assertEqual(draft['basis']['guidance'], 'Revenue of $3.900B ± 5% (low and high calculated from that). '
                                                     'Gross margin is the midpoint of the 59.0–60.0% non-GAAP range.')
        self.assertIn('39億ドル±5%', draft['basis']['guidanceJa'])
        self.assertNotIn('3.150', json.dumps(draft, ensure_ascii=False))
        # the same rounding as the page (half up): $3.71B–$4.10B in every text of the draft
        self.assertIn('$3.71B–$4.10B', json.dumps(draft['summary'], ensure_ascii=False))


class QuarterBasis(unittest.TestCase):
    def test_a_note_with_figures_is_never_carried_and_a_note_without_stays(self):
        old = {'eps': 'non-GAAP diluted', 'guidance': 'Company range: $3.9–4.0B.', 'guidanceJa': '会社の見通しは39億〜40億ドル。'}
        self.assertEqual(gen.quarter_basis({'basis': old}), {'eps': 'non-GAAP diluted'})
        plain = {'eps': 'non-GAAP diluted', 'guidance': 'Full-year guidance only; no quarterly revenue guidance.', 'guidanceJa': '通期の見通しだけです。'}
        self.assertEqual(gen.quarter_basis({'basis': plain}), plain)
        own = gen.quarter_basis({'basis': old}, {'guidanceNote': {'en': 'Company range: $4.1–4.2B.', 'ja': '会社の見通しは41億〜42億ドル。'}})
        self.assertEqual((own['guidance'], own['guidanceJa']), ('Company range: $4.1–4.2B.', '会社の見通しは41億〜42億ドル。'))
        self.assertIsNone(gen.quarter_basis({}))

    def test_a_dive_passed_by_an_older_build_is_built_again_once(self):
        with tempfile.TemporaryDirectory() as folder, monitor.connect(Path(folder) / 'db.sqlite') as db:
            gen.schema(db)
            read = {**release('MRVL', 'marvell-results-q3fy27.txt'), 'accepted': datetime(2026, 12, 1, 21, 5, tzinfo=timezone.utc)}
            stale = {'ticker': 'MRVL', 'basis': {'guidance': 'Revenue of $3.150B ± 5%.'}}
            db.execute('INSERT INTO generated_dives VALUES(?,?,?,?,?,?,?,?,?,?)',
                       ('MRVL', 'Q3 FY2027', gen.dive_key(read), 1, 'passed', json.dumps(stale), None, '[]', None, '2026-12-02T00:00:00+00:00'))
            previous = gen.previous_dive('MRVL')
            note = {'sections': [{'heading': None, 'ja': '本文', 'en': 'Body'}]}
            now = datetime(2026, 12, 8, 1, tzinfo=timezone.utc)
            self.assertEqual(gen.generate(db, 'MRVL', read, now, previous=previous, note=note), 'passed')
            rows = db.execute('SELECT attempt, model FROM generated_dives WHERE ticker=? ORDER BY attempt', ('MRVL',)).fetchall()
            self.assertEqual([tuple(r) for r in rows], [(1, None), (2, gen.BUILD)])
            self.assertIn('3.900', gen.published(db)['MRVL']['basis']['guidance'])
            self.assertEqual(gen.generate(db, 'MRVL', read, now, previous=previous, note=note), 'passed')   # once per build
            self.assertEqual(db.execute('SELECT count(*) FROM generated_dives').fetchone()[0], 2)


class NebiusChangeCard(unittest.TestCase):
    def test_the_previous_quarters_ebitda_is_read_from_the_previous_file(self):
        nbis = json.loads((ROOT / 'lib/research/dives/NBIS.json').read_text(encoding='utf-8'))
        value, entry = dive_company_writers.previous_ebitda(nbis)
        self.assertEqual(str(value), '465.8')
        self.assertEqual(entry['field'], 'tiles[1].value')
        self.assertIsNone(dive_company_writers.previous_ebitda({'evidence': []}))
        self.assertIsNone(dive_company_writers.previous_ebitda(None))


if __name__ == '__main__':
    unittest.main()
