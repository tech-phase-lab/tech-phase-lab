"""A midpoint never stands for an outlook range the same release states (Dec 10, incident earnings-patrol:VRT dive-mismatch).

Vertiv's Q3 2026 release (SEC 8-K exhibit 99.1, accepted 2026-10-28) states its Q4 2026 net sales outlook twice: as a midpoint in the
highlights ("Expects fourth quarter 2026 net sales of $4,413 million ... each at the midpoint of guidance") and as a range in its
guidance table ("Fourth Quarter 2026 Guidance Net sales $4,313M - $4,513M"). The Vertiv reader took the midpoint, the one-time refill
(refill-v2) wrote it to the stored card as guidance-revenue $4.413B, and the patrol compared it with the deep dive's range
($4,313M-$4,513M) as if it were both ends. The card now carries the range; the EPS midpoints (only stated as midpoints for GAAP EPS)
stay as they are.
"""
import contextlib
import gzip
import io
import json
import os
import sqlite3
import sys
import tempfile
import unittest
import unittest.mock
from pathlib import Path

sys.path.insert(0, str(Path(__file__).resolve().parents[1] / 'scripts/research'))
import earnings_refill as refill  # noqa: E402
import issuer_result_flash as flash  # noqa: E402
import release_extras  # noqa: E402
import vrt_outlook_correction as correction  # noqa: E402

FX = Path(__file__).parent / 'fixtures'
URL = 'https://www.sec.gov/Archives/edgar/data/1674101/000162828026067707/q32026exhibit991vrt10282026.htm'


def text():
    return gzip.open(FX / 'releases-1210/VRT.txt.gz', 'rt').read()


def outlook(release):
    facts = release_extras.supplement(release, flash.parse_with_sentences('VRT', release, URL))['facts']
    return {f[0]: f for f in facts if f[0].startswith('guidance-')}


class VertivQ3(unittest.TestCase):
    def test_the_release_states_both_the_midpoint_and_the_range(self):
        flat = ' '.join(text().split())
        self.assertIn('Expects fourth quarter 2026 net sales of $4,413 million and organic sales growth of 50%, each at the midpoint', flat)
        self.assertIn('Fourth Quarter 2026 Guidance Net sales $4,313M - $4,513M', flat)

    def test_the_card_carries_the_range_not_the_midpoint(self):
        got = outlook(text())
        self.assertEqual(got['guidance-revenue'][1], '$4.313B-$4.513B')
        self.assertEqual(got['guidance-revenue'][-1], ('次四半期見通し 売上高', 'Next-quarter guidance Revenue'))
        self.assertEqual(got['guidance-fy-revenue'][1], '$14.45B-$14.85B')
        # the EPS outlook keeps its midpoints, labelled as such
        self.assertEqual((got['guidance-eps'][1], got['guidance-adjusted-eps'][1]), ('$2.08', '$2.25'))
        self.assertIn('midpoint', got['guidance-eps'][-1][1])

    def test_the_refill_reading_matches_the_deep_dive(self):
        period, facts = refill.reading('VRT', URL, text())
        self.assertEqual(period, 'Q3 2026')
        fact = next(f for f in facts if f['key'] == 'guidance-revenue')
        self.assertEqual((fact['value'], fact['en']), ('$4.313B-$4.513B', 'Next-quarter guidance Revenue'))
        dive = json.loads((Path(__file__).resolve().parents[1] / 'lib/research/dives/VRT.json').read_text())
        lo, hi = (refill.amount(v)[1] / 10 ** 6 for v in fact['value'].split('-'))
        self.assertEqual((lo, hi), (dive['numbers']['guidance']['low'], dive['numbers']['guidance']['high']))

    def test_a_range_whose_middle_is_not_the_midpoint_never_replaces_it(self):
        # a table range for another figure (or a misread) keeps the release's own midpoint and adds nothing for that horizon
        got = outlook(text().replace('$4,313M - $4,513M', '$4,213M - $4,513M'))
        self.assertEqual(got['guidance-revenue'][1], '$4.413B')
        self.assertIn('midpoint', got['guidance-revenue'][-1][1])

    def test_only_a_single_figure_is_widened(self):
        rng = ('guidance-revenue', '$4.313B-$4.513B', None, None, ('次四半期見通し 売上高', 'Next-quarter guidance Revenue'))
        mid = ('guidance-revenue', '$4.413B', None, None, ('次四半期見通し 売上高（中央値）', 'Next-quarter guidance Revenue (midpoint)'))
        eps = ('guidance-eps', '$2.08', None, None, ('x', 'x'))
        self.assertEqual(release_extras.with_stated_ranges([mid, eps], [rng]), [rng, eps])
        band = ('guidance-revenue', '$4.413B ± $100M', None, None, ('x', 'x'))
        self.assertEqual(release_extras.with_stated_ranges([band], [rng]), [band])
        fy = ('guidance-fy-revenue', '$4.413B', None, None, ('x', 'x'))
        self.assertEqual(release_extras.with_stated_ranges([fy], [rng]), [fy])  # another horizon's range never applies
        self.assertEqual(release_extras.with_stated_ranges([mid], []), [mid])


class StoredCardCorrection(unittest.TestCase):
    """scripts/research/vrt_outlook_correction.py: only the VRT Q3 2026 midpoint outlook changes, everything else stays."""

    def setUp(self):
        self.dir = tempfile.TemporaryDirectory()
        self.db = os.path.join(self.dir.name, 'research.sqlite')
        db = sqlite3.connect(self.db)
        db.execute('CREATE TABLE issuer_result_publications(key TEXT PRIMARY KEY, ticker TEXT NOT NULL, url TEXT NOT NULL, period TEXT NOT NULL, '
                   'payload TEXT NOT NULL, observed_at TEXT NOT NULL, published_at TEXT NOT NULL, processing_ms INTEGER NOT NULL, version TEXT NOT NULL)')
        self.facts = [{'key': 'revenue', 'ja': '売上高', 'en': 'Revenue', 'value': '$4.3128B'},
                      {'key': 'guidance-revenue', 'ja': '次四半期見通し 売上高（中央値）', 'en': 'Next-quarter guidance Revenue (midpoint)', 'value': '$4.413B'},
                      {'key': 'guidance-eps', 'ja': '次四半期見通し EPS（中央値）', 'en': 'Next-quarter guidance EPS (midpoint)', 'value': '$2.08'},
                      {'key': 'guidance-fy-revenue', 'ja': '通期見通し 売上高', 'en': 'Full-year guidance Revenue', 'value': '$14.45B-$14.85B'}]
        rows = [('vrt-q3', 'VRT', 'Q3 2026', self.facts), ('vrt-q2', 'VRT', 'Q2 2026', [dict(self.facts[1])]),
                ('dell-q3', 'DELL', 'Q3 2026', [dict(self.facts[1])])]
        for key, ticker, period, facts in rows:
            db.execute('INSERT INTO issuer_result_publications VALUES(?,?,?,?,?,?,?,?,?)',
                       (key, ticker, URL, period, json.dumps({'period': period, 'facts': facts}, ensure_ascii=False),
                        '2026-10-28T10:02:30+00:00', '2026-10-28T10:02:00+00:00', 900, 'v1'))
        db.commit()
        db.close()

    def tearDown(self):
        self.dir.cleanup()

    def rows(self):
        db = sqlite3.connect(self.db)
        try:
            return {r[0]: (json.loads(r[1]), r[2], r[3]) for r in db.execute('SELECT key, payload, observed_at, published_at FROM issuer_result_publications')}
        finally:
            db.close()

    def run_main(self, *args, confirm=None):
        env = dict(os.environ, CORRECTION_CONFIRM=confirm) if confirm else {k: v for k, v in os.environ.items() if k != 'CORRECTION_CONFIRM'}
        out = io.StringIO()
        with unittest.mock.patch.dict(os.environ, env, clear=True), contextlib.redirect_stdout(out):
            code = correction.main(['--db', self.db, *args])
        return code, json.loads(out.getvalue())

    def test_dry_run_changes_nothing(self):
        before = self.rows()
        code, report = self.run_main()
        self.assertEqual((code, report['mode'], [r['store'] for r in report['rows']]), (0, 'dry-run', ['issuer_result_publications']))
        self.assertEqual(self.rows(), before)

    def test_apply_needs_the_confirmation_and_a_backup(self):
        with contextlib.redirect_stderr(io.StringIO()):
            with self.assertRaises(SystemExit):
                self.run_main('--apply', '--backup', os.path.join(self.dir.name, 'b.json'))
            with self.assertRaises(SystemExit):
                self.run_main('--apply', confirm='VRT')

    def test_apply_changes_only_that_fact_once(self):
        before = self.rows()
        backup = os.path.join(self.dir.name, 'b.json')
        code, report = self.run_main('--apply', '--backup', backup, confirm='VRT')
        self.assertEqual((code, len(report['rows'])), (0, 1))
        after = self.rows()
        self.assertEqual({k: v for k, v in after.items() if k != 'vrt-q3'}, {k: v for k, v in before.items() if k != 'vrt-q3'})
        payload, observed, published = after['vrt-q3']
        self.assertEqual((observed, published), before['vrt-q3'][1:])
        want = [dict(f) for f in self.facts]
        want[1].update(value='$4.313B-$4.513B', ja='次四半期見通し 売上高', en='Next-quarter guidance Revenue')
        self.assertEqual(payload, {'period': 'Q3 2026', 'facts': want})
        self.assertEqual(json.loads(open(backup).read())['rows'][0]['key'], 'vrt-q3')
        # a second run finds nothing left to correct
        self.assertEqual(self.run_main('--apply', '--backup', backup, confirm='VRT')[1]['rows'], [])
        self.assertEqual(self.rows(), after)


if __name__ == '__main__':
    unittest.main()
