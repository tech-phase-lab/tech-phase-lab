"""決算の深掘り, new design (owner, Dec 18, deep-dive-all-1218): the code's figures, the words' checks, the IR materials, dive-thin.

Micron FQ1 FY27 is the reference (INSTRUCTIONS 4-3 and the MU values of chapter 5). No network, no model."""
import json
import sys
import tempfile
import unittest
from datetime import datetime, timedelta, timezone
from pathlib import Path

ROOT = Path(__file__).resolve().parents[1]
sys.path.insert(0, str(ROOT / 'scripts/research'))
import check_dives  # noqa: E402
import deep_dive_copy  # noqa: E402
import deep_dive_facts  # noqa: E402
import dive_evidence  # noqa: E402
import earnings_patrol as patrol  # noqa: E402
import incident_delivery as delivery  # noqa: E402
import ir_materials  # noqa: E402

FACTS = ROOT / 'lib/research/deep-dive/facts'
WATCH = deep_dive_facts.WATCH


class MicronFiguresTests(unittest.TestCase):
    """INSTRUCTIONS 4-3: the correct MU values, computed by code from the release, the previous release and the prepared remarks."""

    @classmethod
    def setUpClass(cls):
        cls.f = json.loads((FACTS / 'MU.json').read_text(encoding='utf-8'))
        cls.d = dive_evidence.derived(cls.f)

    def test_the_conclusion_numbers(self):
        d, f = self.d, self.f
        self.assertEqual(f['revenue']['current'], 63613.0)
        self.assertEqual(d['vsPrior']['revenue'], {'mid': 61500.0, 'pct': 3.4})       # 636.13 / 615 - 1
        self.assertEqual(d['vsPrior']['eps'], {'mid': 38.15, 'pct': 4.7})             # 39.93 / 38.15 - 1
        self.assertEqual(d['vsPrior']['grossMargin'], {'guide': 86.25, 'points': 0.75})  # 87.0 - 86.25
        self.assertEqual(d['outlook'], {'low': 66500.0, 'high': 69500.0, 'mid': 68000.0, 'qoq': 6.9})  # 680 / 636.13 - 1
        self.assertEqual(d['operatingQoq'], 9.7)                                      # 482.48 / 439.73 - 1
        self.assertEqual((d['revenueQoq'], d['revenueYoy']), (17.3, 366.3))
        self.assertTrue(f['cash']['freeCashFlowRecord'])                              # the prepared remarks say "record free cash flow"
        self.assertEqual(f['cash']['freeCashFlow'], 36515.0)

    def test_revenue_per_week_and_the_increase_by_segment(self):
        w = self.d['weeks']
        self.assertTrue(w['differ'])
        self.assertEqual([b['weeks'] for b in w['bars']], [13, 14, 13])
        self.assertEqual([round(b['perWeek'] / 100, 1) for b in w['bars']], [31.9, 38.7, 48.9])
        self.assertEqual((w['growth'], w['headline']), ([21.5, 26.3], [30.8, 17.3]))
        s = self.d['segmentDelta']
        self.assertEqual(round(s['revenueDelta'] / 100, 1), 93.8)
        self.assertEqual([(r['nameJa'], round(r['delta'] / 100, 1), round(r['share'])) for r in s['rows']],
                         [('クラウドメモリー', 46.3, 49), ('コアデータセンター', 28.9, 31), ('車載・組み込み', 15.0, 16), ('モバイル・PC', 3.7, 4)])

    def test_the_cycle_rows(self):
        self.assertEqual(self.d['capexRatio'], {'current': 18.4, 'previous': 19.9})
        self.assertEqual(self.f['inventoryDays'], {'current': 115, 'previous': 129})

    def test_the_evidence_excerpt_gives_the_model_the_figures_to_copy(self):
        lines = dive_evidence.evidence_lines(self.f, self.d)
        for text in ('+3.4%', '+4.7%', '+0.75 points', '+6.9%', '+21.5% then +26.3%', '19.9% last quarter, 18.4% this quarter', '49.3% of the increase'):
            self.assertIn(text, lines)
        self.assertTrue(lines.startswith('Computed by the service'))


class StoredFactsTests(unittest.TestCase):
    def test_every_watched_company_has_facts_equal_to_what_the_stored_releases_give_and_every_quote_is_found(self):
        self.assertEqual(sorted(p.stem for p in FACTS.glob('*.json')), sorted(WATCH))
        self.assertEqual(deep_dive_facts.main(['--check']), 0)

    def test_a_calendar_quarter_has_no_week_count(self):
        f = json.loads((FACTS / 'GOOGL.json').read_text(encoding='utf-8'))
        self.assertIsNone(dive_evidence.derived(f)['weeks'])
        same = json.loads((FACTS / 'NVDA.json').read_text(encoding='utf-8'))
        self.assertFalse(dive_evidence.derived(same)['weeks']['differ'])  # 13 weeks after 13 weeks: 売上の推移, not 伸びは鈍ったのか


def passes(item, quote, hypothesis=False):
    """A stand-in for the deep analysis's own number check: every figure must be in the cited quote."""
    import re
    for figure in re.findall(r'\d+(?:\.\d+)?', item['ja'] + ' ' + item['en']):
        if figure not in quote:
            raise ValueError('unsupported-number')


class CopyCheckTests(unittest.TestCase):
    EXCERPTS = {'0': 'Revenue +17.3% from last quarter; 14 weeks and 13 weeks; outlook +6.9%; NAND price 1 digit; 115 days; 87%'}

    def cite(self, ids):
        found = [self.EXCERPTS[i] for i in ids or [] if i in self.EXCERPTS]
        return '\n'.join(found) if found else None

    def reply(self, **over):
        c = lambda ja, en: {'ja': ja, 'en': en}  # noqa: E731
        value = {'headline': c('売上とEPSは予想超え 伸びは加速', 'Beat and faster'), 'evidenceIds': ['0'],
                 'bullets': [c('前期比 +17.3%は鈍化に見えるが前期は14週で今期は13週だった', 'Up 17.3% looks slower; 14 weeks then 13'),
                             c('次期の売上は前期比 +6.9%の見通し', 'Outlook +6.9%')],
                 'themes': [{'kind': 'bullets', 'title': c('需給', 'Supply'), 'subtitle': c('三重の制約', 'Three limits'), 'evidenceIds': ['0'],
                             'columns': [], 'points': [], 'stats': [], 'bullets': [c('需要は強い', 'Demand strong'), c('供給は細い', 'Supply thin')],
                             'readings': [c('在庫日数が115日を上回ったら見方を変える合図', 'If days of inventory exceed 115, that is the signal')]}],
                 'mix': {'readings': [], 'evidenceIds': ['0']}, 'cycle': {'title': c('景気', 'Cycle'), 'subtitle': c('3つ', 'Three'), 'readings': [], 'evidenceIds': ['0']},
                 'cash': {'subtitle': c('還元', 'Returns'), 'notes': [], 'readings': [], 'evidenceIds': ['0']},
                 'branches': [{'case': 'base', 'conditions': [c('粗利益率が87%前後を保つ', 'Gross margin holds near 87%')], 'reading': c('逼迫は続く', 'Tight'), 'evidenceIds': ['0']}]}
        value.update(over)
        return value

    def test_good_parts_are_kept_and_the_schema_is_one_object_of_the_same_reply(self):
        out = deep_dive_copy.bind(self.reply(), self.cite, passes, 'MU', shown_figures=('636.1', '39.93'))
        self.assertEqual(out['headline']['ja'], '売上とEPSは予想超え 伸びは加速')
        self.assertEqual(len(out['bullets']), 2)
        self.assertEqual([t['title']['ja'] for t in out['themes']], ['需給'])
        self.assertEqual([b['case'] for b in out['branches']], ['base'])
        self.assertIn('themes', deep_dive_copy.schema()['properties'])

    def test_the_banned_comparisons_and_unconditional_readings_are_dropped(self):
        c = lambda ja, en: {'ja': ja, 'en': en}  # noqa: E731
        value = self.reply(bullets=[c('売上は今回比 +17.3%', 'Up 17.3%'), c('見通しの上限を6.1億ドル上回る', 'Above the top'), c('売上は636.1億ドル', 'Revenue')])
        value['themes'][0]['readings'] = [c('需要は強い', 'Demand is strong')]  # no condition
        out = deep_dive_copy.bind(value, self.cite, passes, 'MU', shown_figures=('636.1',))
        self.assertEqual(out['bullets'], [])
        self.assertEqual(out['themes'], [])
        self.assertEqual(deep_dive_copy.wording('売上は今回比で増えた'), 'banned-comparison-wording')
        self.assertEqual(deep_dive_copy.wording('前期比 ▲0.8%'), 'triangle-sign')

    def test_check_dives_rejects_the_banned_comparisons_too(self):
        checker = check_dives.Checker(Path('X.json'))
        checker.copy({'ja': '売上は見通しの上限を6.1億ドル上回る', 'en': 'Revenue beat'}, 'summary')
        checker.copy({'ja': '売上は今回比で増加', 'en': 'Revenue rose'}, 'summary')
        checker.copy({'ja': '売上は予想を3.4%上回る', 'en': 'Revenue 3.4% above'}, 'summary')
        self.assertEqual(len(checker.errors), 2)


class IrMaterialsTests(unittest.TestCase):
    def test_every_watched_company_is_in_the_registry_and_only_its_own_hosts_are_read(self):
        self.assertEqual(sorted(ir_materials.REGISTRY), sorted(WATCH))
        self.assertEqual(ir_materials.candidates('MU', 'FQ1 2027'),
                         ['https://s25.q4cdn.com/621799436/files/doc_financials/2027/q1/Q1FY27-Prepared-Remarks.pdf'])
        self.assertFalse(ir_materials.allowed('MU', 'https://www.example.com/remarks.pdf'))
        self.assertFalse(ir_materials.allowed('MU', 'http://s25.q4cdn.com/x.pdf'))
        text = 'See the shareholder letter at https://investors.arm.com/files/q2-shareholder-letter.pdf and https://news.example.com/letter.pdf'
        self.assertEqual(ir_materials.candidates('ARM', 'Q2 FY2027', text), ['https://investors.arm.com/files/q2-shareholder-letter.pdf'])

    def test_the_prepared_remarks_are_read_and_another_quarter_is_refused(self):
        pdf = (ROOT / 'tests/fixtures/micron-prepared-remarks-q1fy27.pdf').read_bytes()
        found = ir_materials.materials('MU', 'FQ1 2027', get=lambda url: ('application/pdf', pdf))
        self.assertEqual(len(found), 1)
        self.assertIn('record free cash flow', ' '.join(found[0]['text'].split()))
        self.assertEqual(ir_materials.materials('MU', 'FQ2 2027', get=lambda url: ('application/pdf', pdf)), [])


class DiveThinTests(unittest.TestCase):
    """pc-card-dive-patrol item 4, adapted (owner, Dec 18): the site answers diveDepth; the patrol says dive-thin, and after two hours
    dive-thin-2h, the one code for the owner's phone."""

    def section(self, depth):
        return {'from': 'dive', 'period': 'Q3 FY2027', 'releasedOn': '2026-11-19', 'tiles': [], 'hold': None,
                'checks': {'diveCurrent': True, 'diveRevenue': True, 'flashRevenue': True, 'flashEps': True, 'flashGuidance': True, 'diveDepth': depth}}

    def release(self, accepted):
        return {'accepted': accepted, 'facts': {}}

    def test_a_thin_dive_is_a_warning_and_reaches_the_phone_only_after_two_hours(self):
        at = datetime(2026, 11, 19, 21, 20, tzinfo=timezone.utc)
        self.assertEqual(patrol.judge('NVDA', self.release(at), self.section(False), at + timedelta(minutes=30)), ['dive-thin'])
        self.assertEqual(patrol.judge('NVDA', self.release(at), self.section(False), at + timedelta(hours=2)), ['dive-thin', 'dive-thin-2h'])
        self.assertEqual(patrol.judge('NVDA', self.release(at), self.section(True), at + timedelta(hours=3)), [])
        self.assertEqual(patrol.judge('NVDA', self.release(at), self.section(None), at + timedelta(hours=3)), [])
        self.assertNotIn('dive-thin', patrol.CRITICAL)
        claim = {'category': 'earnings-patrol', 'subject': 'NVDA', 'severity': 'warning'}
        self.assertFalse(delivery.urgent({**claim, 'errorCode': 'dive-thin'}))
        self.assertTrue(delivery.urgent({**claim, 'errorCode': 'dive-thin.dive-thin-2h'}))

    def test_micron_gets_its_depth_from_the_company_earnings_answer(self):
        answers = {'/api/research/company-earnings': {'companies': [], 'muDepth': False},
                   '/api/research/watch-earnings': {'snapshot': {'period': 'FQ1 2027', 'releasedOn': '2026-12-17', 'tiles': []}}}
        sections = patrol.production_sections(site='https://example.test', fetch_json=lambda url: answers[url.split('example.test')[1]])
        self.assertEqual(sections['MU']['checks'], {'diveDepth': False})


if __name__ == '__main__':
    unittest.main()


class DiveBatchTests(unittest.TestCase):
    """The one-time batch (owner, Dec 18): off until a list is approved; then exactly one paid call per listed company, stored as an
    owner-only draft, inside the shared daily limit and never using the calls kept for earnings."""

    def setUp(self):
        import deep_analysis
        self.da = deep_analysis
        folder = tempfile.TemporaryDirectory()
        self.addCleanup(folder.cleanup)
        self.path = str(Path(folder.name) / 'r.sqlite')
        with deep_analysis.connect(self.path) as db:
            deep_analysis.remarks_schema(db)
            db.execute("INSERT INTO deep_analyses(source_ref,kind,subject,source_sha,state,created_at,source_url,source_title,payload) "
                       "VALUES('event:1:abc','earnings','MU','abc','done','2026-12-17T21:10:00+00:00',?, 'Micron FQ1', '{}')",
                       ('https://www.sec.gov/Archives/edgar/data/723125/000072312526000042/a2027q1ex991-pressrelease.htm',))
        text = (ROOT / 'tests/fixtures/micron-ex991-q1fy27-full.txt').read_text(encoding='utf-8')
        self.source = {'ref': 'event:1:abc', 'kind': 'earnings', 'subject': 'MU', 'sha': 'abc', 'title': 'Micron FQ1 FY27 results',
                       'url': 'https://www.sec.gov/Archives/edgar/data/723125/000072312526000042/a2027q1ex991-pressrelease.htm',
                       'observedAt': '2026-12-17T21:10:00+00:00', 'excerpts': {'0': text[:1800]}, '_text': text}
        self.env = {'OPENAI_API_KEY': 'sk-test-' + 'x' * 30, 'RESEARCH_DEEP_MODEL': 'gpt-6-astra', 'RESEARCH_DIVE_IR_MATERIALS': 'false'}
        self.calls = []

    def transport(self, payload, key):
        self.calls.append(payload)
        c = lambda ja, en: {'ja': ja, 'en': en}  # noqa: E731
        dive = {'headline': c('売上とEPSは予想超え 伸びは加速', 'Beat and faster'), 'evidenceIds': ['0'], 'bullets': [], 'themes': [],
                'mix': {'readings': [], 'evidenceIds': ['0']}, 'cycle': {'title': c('景気', 'Cycle'), 'subtitle': c('三つ', 'Three'), 'readings': [], 'evidenceIds': ['0']},
                'cash': {'subtitle': c('還元', 'Returns'), 'notes': [], 'readings': [], 'evidenceIds': ['0']}, 'branches': []}
        return {'status': 'completed', 'output': [{'type': 'message', 'content': [{'type': 'output_text', 'text': json.dumps({'headline': c('x', 'x'), 'dive': dive})}]}]}

    def run_batch(self, tickers):
        from unittest.mock import patch
        with patch.object(self.da, 'stored_earnings_source', return_value=[dict(self.source, excerpts=dict(self.source['excerpts']))]):
            return self.da.dive_batch_once(self.path, self.transport, self.env, now=1_800_000_000, tickers=tickers)

    def test_the_approved_list_is_the_21_companies_besides_micron_and_an_empty_list_asks_nothing(self):
        self.assertEqual(sorted(self.da.DIVE_BATCH), sorted(t for t in WATCH if t != 'MU'))
        self.assertEqual(self.da.dive_batch_once(self.path, self.transport, self.env, tickers=()), 'idle')
        self.assertEqual(self.da.dive_batch_once(self.path, self.transport, {}), 'idle')  # no key configured: no call
        self.assertEqual(self.calls, [])

    def test_one_log_line_per_company_without_text_and_one_summary_at_the_end(self):
        import contextlib
        import io
        out = io.StringIO()
        with contextlib.redirect_stdout(out):
            self.run_batch(('MU',))
            self.run_batch(('MU',))
            self.run_batch(('MU',))
        lines = [json.loads(line) for line in out.getvalue().splitlines() if line.startswith('{')]
        batch = [x for x in lines if x['event'] == 'deep-dive-batch']
        self.assertEqual(batch, [{'event': 'deep-dive-batch', 'ticker': 'MU', 'outcome': 'stored', 'parts': ['headline', 'cycle', 'cash'], 'rejected': {}}])
        self.assertEqual([x for x in lines if x['event'] == 'deep-dive-batch-summary'],
                         [{'event': 'deep-dive-batch-summary', 'companies': 1, 'stored': 1, 'rejected': 0, 'skipped': 0}])

    def test_one_call_per_listed_company_stored_as_an_owner_draft_with_the_codes_figures(self):
        self.assertEqual(self.run_batch(('MU',)), 'drafted')
        self.assertEqual(self.run_batch(('MU',)), 'idle')  # never twice
        self.assertEqual(len(self.calls), 1)
        self.assertIn('dive', self.calls[0]['text']['format']['schema']['required'])
        self.assertTrue(any(v.startswith('Computed by the service') for v in json.loads(self.calls[0]['input'])['evidenceExcerpts'].values()))
        with self.da.connect(self.path) as db:
            [item] = self.da.draft_view(db, 'MU')
            self.assertEqual(db.execute("SELECT count(*) FROM deep_analysis_calls").fetchone()[0], 1)
            self.assertEqual(self.da.member_view(db, reference=datetime(2026, 12, 18, tzinfo=timezone.utc)), [])  # never in the members' list
        self.assertEqual(item['dive']['headline']['ja'], '売上とEPSは予想超え 伸びは加速')
        self.assertEqual(item['dive']['facts']['revenue']['current'], 63613.0)

    def test_the_calls_kept_for_earnings_are_never_used(self):
        with self.da.connect(self.path) as db:
            for i in range(40 - self.da.earnings_reserve(40)):
                db.execute('INSERT INTO deep_analysis_calls VALUES(?,?,?,1)', (1_800_000_000 - 10 - i, 'x%d' % i, 'm'))
        self.assertEqual(self.run_batch(('MU',)), 'idle')
        self.assertEqual(self.calls, [])


class SourceTieTests(unittest.TestCase):
    """Owner, Dec 18 (NVDA 482.5億ドル beside MU 482.5億ドル): every figure a company's facts carry is quoted from that company's own
    documents, and the quote prints that figure. Two companies with the same rounded figure must each have it from their own source."""

    FIELDS = {'cash.operating': ('cash', 'operating', 'money'), 'cash.operatingPrevious': ('cash', 'operatingPrevious', 'money'),
              'cash.capex': ('cash', 'capex', 'money'), 'cash.capexPrevious': ('cash', 'capexPrevious', 'money'),
              'cash.freeCashFlow': ('cash', 'freeCashFlow', 'money'), 'cash.held': ('cash', 'held', 'money'),
              'cash.buybackAdded': ('cash', 'buybackAdded', 'money'), 'cash.dividendPerShare': ('cash', 'dividendPerShare', 'share'),
              'revenue.current': ('revenue', 'current', 'money'), 'eps': ('eps', 'value', 'share'), 'grossMargin': ('grossMargin', 'current', 'percent')}

    def test_every_figure_is_quoted_from_its_own_companys_documents(self):
        shown = {}
        for ticker in WATCH:
            f = json.loads((FACTS / f'{ticker}.json').read_text(encoding='utf-8'))
            own = set(deep_dive_facts.texts(ticker)) | ({deep_dive_facts.MU_SEC} if ticker == 'MU' else set())
            for e in f['evidence']:
                self.assertIn(e['url'], own, f'{ticker} {e["field"]} quotes another document')
                spec = self.FIELDS.get(e['field'])
                if spec:
                    value = (f.get(spec[0]) or {}).get(spec[1])
                    self.assertIsNotNone(value, f'{ticker} {e["field"]}')
                    quote = ' '.join(e['quote'].split())
                    self.assertTrue(any(v.replace(' billion', '') in quote for v in dive_evidence.variants(value, spec[2])),
                                    f'{ticker} {e["field"]} = {value} is not printed in its quote')
                    if spec[2] == 'money':
                        shown.setdefault(round(value / 100, 1), []).append((ticker, e['field'], e['url']))
        # the same figure on two pages comes from two different documents (MU 48,248 and NVDA 48,253 both show 482.5億ドル)
        for figure, uses in shown.items():
            tickers = {t for t, _, _ in uses}
            if len(tickers) > 1:
                self.assertEqual(len({u for _, _, u in uses}), len({(t, u) for t, _, u in uses}), figure)

    def test_nvda_and_mu_cash_flow_are_their_own(self):
        mu = json.loads((FACTS / 'MU.json').read_text(encoding='utf-8'))
        nvda = json.loads((FACTS / 'NVDA.json').read_text(encoding='utf-8'))
        self.assertEqual((mu['cash']['operating'], nvda['cash']['operating']), (48248.0, 48253.0))
        quote = lambda f: next(e for e in f['evidence'] if e['field'] == 'cash.operating')  # noqa: E731
        self.assertIn('/723125/', quote(mu)['url'])
        self.assertIn('/1045810/', quote(nvda)['url'])

    def test_a_trend_table_oldest_first_is_not_read_as_the_quarter(self):
        f = json.loads((FACTS / 'GOOGL.json').read_text(encoding='utf-8'))
        self.assertEqual(f['cash']['operating'], 42290.0)   # "2025 2026" pairs: the second cell, not last year's 48,414
        self.assertNotIn('freeCashFlow', f['cash'])          # its free cash flow is only in a five-column trend table


class BatchFixTests(DiveBatchTests):
    """Dec 18, the batch's rejections: a supposition's threshold that is a figure of the evidence passes, an invented one does not; its
    direction is not matched against the source; three branches are required; LITE's release is found again; the second run is off."""

    def note(self, branches, extra_excerpt='Days of inventory: 129 last quarter, 115 this quarter.'):
        source = dict(self.source, excerpts={'0': self.source['excerpts']['0'], '1': extra_excerpt})
        c = lambda ja, en: {'ja': ja, 'en': en}  # noqa: E731
        value = {'headline': c('見出し', 'Headline'), 'evidenceIds': ['0'], 'bullets': [], 'themes': [], 'mix': None, 'cycle': None, 'cash': None,
                 'branches': [{'case': k, 'conditions': [c(ja, en)], 'reading': c('見方を切り替える', 'Switch the reading'), 'evidenceIds': ['1']}
                              for k, (ja, en) in branches.items()]}
        return self.da.dive_note(value, source, None)

    def test_a_threshold_from_the_evidence_passes_and_an_invented_one_does_not(self):
        out = self.note({'reassessment': ('在庫日数が115日を上回る', 'Days of inventory exceed 115'),
                         'upside': ('在庫日数が200日を下回る', 'Days of inventory fall below 200')})
        self.assertEqual([b['case'] for b in out['branches']], ['reassessment'])  # 200 is in no excerpt

    def test_the_direction_of_a_supposition_is_not_matched_against_the_source(self):
        out = self.note({'reassessment': ('在庫日数が129日を上回る', 'Days of inventory rise above 129')})  # the source says inventory fell
        self.assertEqual([b['case'] for b in out['branches']], ['reassessment'])

    def test_three_branches_are_required_by_the_reply_format(self):
        import deep_dive_copy as copy
        branches = copy.schema()['properties']['branches']
        self.assertEqual((branches['minItems'], branches['maxItems']), (3, 3))

    def test_a_release_no_longer_stored_as_an_event_is_read_from_its_page_text(self):
        text = self.source['_text']
        with self.da.connect(self.path) as db:
            db.execute('CREATE TABLE IF NOT EXISTS source_revisions(url TEXT, sha256 TEXT, extracted_text TEXT, observed_at TEXT)')
            db.execute('INSERT INTO source_revisions VALUES(?,?,?,?)', (self.source['url'], 'abc', text, '2026-12-17T21:10:00+00:00'))
            from unittest.mock import patch
            with patch.object(self.da, 'stored_earnings_source', return_value=[]):
                row, source = self.da.batch_source(db, 'MU')
        self.assertEqual(row['source_ref'], 'event:1:abc')
        self.assertEqual(source['url'], self.source['url'])
        self.assertTrue(source['excerpts'])

    def test_the_second_run_is_off_until_approved_and_keeps_the_first_results_parts(self):
        self.assertEqual(self.da.DIVE_BATCH_RETRY, ())  # owner, Dec 18: stopped
        self.assertEqual(self.da.dive_batch_retry_once(self.path, self.transport, self.env), 'idle')
        self.assertEqual(self.da.dive_batch_retry_once(self.path, self.transport, self.env, tickers=()), 'idle')
        self.assertEqual(self.calls, [])
        self.run_batch(('MU',))
        from unittest.mock import patch
        with patch.object(self.da, 'stored_earnings_source', return_value=[dict(self.source, excerpts=dict(self.source['excerpts']))]):
            self.assertEqual(self.da.dive_batch_retry_once(self.path, self.transport, self.env, now=1_800_000_100, tickers=('MU',)), 'drafted')
            self.assertEqual(self.da.dive_batch_retry_once(self.path, self.transport, self.env, now=1_800_000_200, tickers=('MU',)), 'idle')
        self.assertEqual(len(self.calls), 2)  # one first run, one second run, never more
        with self.da.connect(self.path) as db:
            refs = [r[0] for r in db.execute('SELECT source_ref FROM deep_analysis_drafts ORDER BY created_at')]
        self.assertEqual(refs, ['event:1:abc:dive-batch', 'event:1:abc:dive-batch-2'])
class BatchTextLogTests(DiveBatchTests):
    """Dec 18: each stored batch draft's words go to the log once, Japanese only, in lines under the log service's size."""

    def test_the_words_are_logged_once_per_company_in_japanese(self):
        import contextlib
        import io
        self.run_batch(('MU',))
        out = io.StringIO()
        with contextlib.redirect_stdout(out):
            self.assertEqual(self.da.log_batch_texts_once(self.path), 1)
            self.assertEqual(self.da.log_batch_texts_once(self.path), 0)  # never twice
        lines = [json.loads(line) for line in out.getvalue().splitlines() if '"deep-dive-batch-text"' in line]
        self.assertEqual(len(lines), 1)
        self.assertEqual((lines[0]['ticker'], lines[0]['part'], lines[0]['headline']), ('MU', 1, '売上とEPSは予想超え 伸びは加速'))
        self.assertNotIn('Beat and faster', out.getvalue())  # Japanese only

    def test_a_long_draft_is_split_into_lines_under_the_limit(self):
        c = lambda ja: {'ja': ja, 'en': 'x'}  # noqa: E731
        dive = {'headline': c('見出し'), 'bullets': [c('あ' * 390)] * 3,
                'themes': [{'title': c('題%d' % i), 'readings': [c('い' * 390), c('う' * 390)]} for i in range(4)],
                'branches': [{'case': k, 'conditions': [c('条件' * 100)] * 3, 'reading': c('読み' * 150)} for k in ('base', 'upside', 'reassessment')]}
        lines = self.da.batch_text_lines('NVDA', dive)
        self.assertGreater(len(lines), 1)
        parsed = [json.loads(line) for line in lines]
        self.assertEqual([p['part'] for p in parsed], list(range(1, len(lines) + 1)))
        self.assertTrue(all(len(line) < 4000 for line in lines))
        self.assertEqual(sum(len(p.get('themes', [])) for p in parsed), 4)
        self.assertEqual(sum(len(p.get('branches', [])) for p in parsed), 3)


class RetryTextLogTests(DiveBatchTests):
    def test_the_second_runs_words_are_logged_once_too(self):
        import contextlib
        import io
        from unittest.mock import patch
        self.run_batch(('MU',))
        with patch.object(self.da, 'stored_earnings_source', return_value=[dict(self.source, excerpts=dict(self.source['excerpts']))]):
            self.da.dive_batch_retry_once(self.path, self.transport, self.env, now=1_800_000_100, tickers=('MU',))
        out = io.StringIO()
        with contextlib.redirect_stdout(out):
            self.assertEqual(self.da.log_batch_texts_once(self.path), 2)
            self.assertEqual(self.da.log_batch_texts_once(self.path), 0)
        lines = [json.loads(x) for x in out.getvalue().splitlines() if '"deep-dive-batch-text"' in x]
        self.assertEqual([x.get('run') for x in lines], [None, 2])
