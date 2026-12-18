"""Owner, Dec 18: 「とりあえず新しくしたMUはそのまま公開して、考察を作り直したバージョンもみてみたい」. Micron's prepared remarks (its IR file CDN,
s25.q4cdn.com) are read once per quarter and kept with the release; a second analysis of the same release with the remarks as citable
excerpts is stored as an owner-only draft. The published analysis is never replaced and the draft never reaches members."""
import hashlib
import json
import os
import threading
import unittest
from datetime import datetime, timezone
from email.message import Message
from pathlib import Path
from unittest.mock import patch
from urllib.error import HTTPError
from urllib.request import Request, urlopen

import test_deep_analysis as deep
import test_official_research as base
import deep_analysis
import deep_dive_copy
import monitor
import service

FIXTURES = Path(__file__).resolve().parent / 'fixtures'
REMARKS_PDF = FIXTURES / 'micron-prepared-remarks-q1fy27.pdf'
FQ1_URL = 'https://s25.q4cdn.com/621799436/files/doc_financials/2027/q1/Q1FY27-Prepared-Remarks.pdf'
FQ4_URL = 'https://s25.q4cdn.com/621799436/files/doc_financials/2026/q4/Q4-FY26-Prepared-Remarks.pdf'
REMARKS = ('Micron Technology, Inc.\nFiscal Q1 2027 Earnings Call Prepared Remarks\n'
           'Micron continues to execute well across our HBM portfolio. We are sold out of HBM for calendar 2027, with pricing and volumes finalized.\n')


def not_found(url):
    return HTTPError(url, 404, 'Not Found', Message(), None)


class RemarksSourceTests(unittest.TestCase):
    setUp = deep.DeepAnalysisTests.setUp

    def test_only_micron_remarks_paths_on_the_cdn_are_approved(self):
        self.assertIn('s25.q4cdn.com', monitor.HOSTS['MU'])
        for url in (FQ1_URL, FQ4_URL, 'https://s25.q4cdn.com/621799436/files/doc_financials/2024/q3/FY24-Q3-Prepared-Remarks-FINAL.pdf'):
            self.assertEqual(monitor.article_url(url, 'MU'), url)
        for url in ('https://s25.q4cdn.com/621799436/files/doc_presentations/2027/q1/deck.pdf',
                    'https://s25.q4cdn.com/999999999/files/doc_financials/2027/q1/Q1FY27-Prepared-Remarks.pdf',
                    'https://s25.q4cdn.com/621799436/files/doc_financials/2027/q5/Q5FY27-Prepared-Remarks.pdf',
                    'https://s25.q4cdn.com/621799436/files/doc_financials/2027/q1/sub/Q1FY27-Prepared-Remarks.pdf',
                    'https://s25.q4cdn.com/621799436/files/doc_financials/2027/q1/Q1FY27-Prepared-Remarks.pdf.html',
                    'http://s25.q4cdn.com/621799436/files/doc_financials/2027/q1/Q1FY27-Prepared-Remarks.pdf',
                    'https://s26.q4cdn.com/621799436/files/doc_financials/2027/q1/Q1FY27-Prepared-Remarks.pdf'):
            self.assertIsNone(monitor.article_url(url, 'MU'), url)
        self.assertNotIn('s25.q4cdn.com', monitor.HOSTS['NVDA'])

    def test_the_file_name_variants_reach_the_known_names_and_never_a_deck(self):
        self.assertIn(FQ1_URL, deep_analysis.remarks_candidates('MU', 2027, 1))
        self.assertIn(FQ4_URL, deep_analysis.remarks_candidates('MU', 2026, 4))
        known = {(2026, 1): 'Micron_Q1-2026-Prepared-Remarks.pdf', (2025, 1): 'FY25-Q1-Prepared-Remarks.pdf',
                 (2024, 3): 'FY24-Q3-Prepared-Remarks-FINAL.pdf'}
        for (year, quarter), name in known.items():
            self.assertIn('https://s25.q4cdn.com/621799436/files/doc_financials/%d/q%d/%s' % (year, quarter, name),
                          deep_analysis.remarks_candidates('MU', year, quarter))
        for year, quarter in [(2027, 1), (2026, 4), (2027, 2)]:
            urls = deep_analysis.remarks_candidates('MU', year, quarter)
            self.assertLessEqual(len(urls), 5)
            for url in urls:
                self.assertEqual(monitor.article_url(url, 'MU'), url)
                self.assertIn('Prepared-Remarks', url)
                self.assertNotRegex(url.lower(), r'presentation|slides|deck')
        self.assertEqual(deep_analysis.remarks_candidates('NVDA', 2027, 1), [])
        self.assertEqual(deep_analysis.remarks_candidates('MU', 2027, 5), [])

    def test_the_fiscal_quarter_is_read_from_the_release(self):
        self.assertEqual(deep_analysis.release_period((FIXTURES / 'micron-ex991-q1fy27-full.txt').read_text()), (2027, 1))
        self.assertEqual(deep_analysis.release_period((FIXTURES / 'micron-ex991-q4fy26-full.txt').read_text()), (2026, 4))
        self.assertEqual(deep_analysis.release_period('Micron Technology, Inc. Reports Results for the Second Quarter of Fiscal 2027'), (2027, 2))
        self.assertIsNone(deep_analysis.release_period('Nebius Reports Third Quarter 2026 Financial Results'))

    def test_the_real_fq1_remarks_pdf_extracts_with_its_period_and_one_page_header(self):
        content = REMARKS_PDF.read_bytes()
        self.assertTrue(content.startswith(b'%PDF-'))
        text = deep_analysis.remarks_text(monitor.extract_pdf_text(content))
        self.assertEqual(deep_analysis.release_period(text), (2027, 1))
        self.assertEqual(text.count('Fiscal Q1 2027 Earnings Call Prepared Remarks'), 1)
        for phrase in ('We are sold out of HBM for calendar 2027', 'supply-demand conditions remaining tight', 'HBM4E'):
            self.assertIn(phrase, text)
        self.assertGreater(len(text), 20000)

    def test_not_published_waits_by_the_backoff_and_only_a_pdf_of_the_same_quarter_is_kept(self):
        asked = []
        def missing(url, ticker):
            asked.append(url)
            raise not_found(url)
        now = base.NOW.timestamp()
        self.assertEqual(deep_analysis.prepared_remarks(self.path, 'MU', (2027, 1), 'event:1:x', now=now, fetcher=missing),
                         {'state': 'not-published'})
        self.assertEqual(asked, deep_analysis.remarks_candidates('MU', 2027, 1))  # every variant once, then wait
        self.assertEqual(deep_analysis.prepared_remarks(self.path, 'MU', (2027, 1), 'event:1:x', now=now + 30,
                                                        fetcher=lambda *_: self.fail('asked during the backoff')), {'state': 'wait'})
        pdf = REMARKS_PDF.read_bytes()
        def html_then_pdf(url, ticker):
            if url.endswith('Q1FY27-Prepared-Remarks.pdf'):
                return b'<html><title>Not here</title></html>', 'text/html'  # never stored
            return pdf, 'application/pdf'
        found = deep_analysis.prepared_remarks(self.path, 'MU', (2027, 1), 'event:1:x', now=now + 3600, fetcher=html_then_pdf)
        self.assertEqual(found['state'], 'ok')
        self.assertTrue(found['url'].endswith('Q1-FY27-Prepared-Remarks.pdf'))
        self.assertIn('sold out of HBM', found['text'])
        again = deep_analysis.prepared_remarks(self.path, 'MU', (2027, 1), 'event:1:x', now=now + 7200, fetcher=lambda *_: self.fail('read twice'))
        self.assertEqual(again, found)
        with deep_analysis.connect(self.path) as db:
            row = db.execute('SELECT release_ref,state,sha256 FROM prepared_remarks').fetchone()
        self.assertEqual(tuple(row), ('event:1:x', 'ok', hashlib.sha256(pdf).hexdigest()))
        # another quarter's PDF under this quarter's name is never kept
        other = deep_analysis.prepared_remarks(self.path, 'MU', (2027, 2), 'event:2:x', now=now, fetcher=lambda *_: (pdf, 'application/pdf'))
        self.assertEqual(other['state'], 'error')

    def test_a_server_error_stops_the_round_and_waits(self):
        calls = []
        def broken(url, ticker):
            calls.append(url)
            raise HTTPError(url, 503, 'Unavailable', Message(), None)
        found = deep_analysis.prepared_remarks(self.path, 'MU', (2027, 1), 'event:1:x', now=base.NOW.timestamp(), fetcher=broken)
        self.assertEqual((found['state'], len(calls)), ('error', 1))
        with deep_analysis.connect(self.path) as db:
            self.assertGreater(db.execute('SELECT next_at FROM prepared_remarks').fetchone()[0], base.NOW.timestamp())


class RemarksDraftTests(unittest.TestCase):
    setUp = deep.DeepAnalysisTests.setUp
    earnings = deep.DeepAnalysisTests.earnings
    run_deep = deep.DeepAnalysisTests.run_deep

    def published(self):
        self.earnings()
        self.assertEqual(self.run_deep(deep.reply(deep.GOOD)), 'done')
        with deep_analysis.connect(self.path) as db:
            row = tuple(db.execute('SELECT * FROM deep_analyses').fetchone())
            members = deep_analysis.member_view(db, reference=base.NOW)
        return row, members

    def test_the_draft_is_stored_for_the_owner_only_and_the_published_analysis_never_changes(self):
        row, members = self.published()
        ref = row[0]
        seen = []
        def transport(payload, key):
            data = json.loads(payload['input'])
            seen.append(payload)
            ids = [i for i, text in data['evidenceExcerpts'].items() if 'sold out of HBM' in text]
            self.assertIn('prepared remarks', data['evidenceNote'])
            note = json.loads(json.dumps(deep.GOOD))
            note['points'].append(deep.point('HBMは暦年2027年分が完売し、価格と数量も確定した。',
                                             'HBM is sold out for calendar 2027, with pricing and volumes finalized.', ids[0]))
            return deep.reply(note)(payload, key)
        remarks = lambda path, ticker, period, release_ref, now=None: {'state': 'ok', 'text': REMARKS, 'url': FQ1_URL}
        now = base.NOW.timestamp() + 60
        self.assertEqual(deep_analysis.draft_once(self.path, transport, deep.ENV, now=now, refs=(ref,), remarks=remarks), 'drafted')
        # Dec 18 (#1556): an earnings request also carries the 決算の深掘り cards' policy, in the same single call
        self.assertEqual(seen[0]['instructions'], deep_analysis.POLICY + deep_dive_copy.POLICY)
        self.assertEqual(seen[0]['model'], 'gpt-6-astra')
        with deep_analysis.connect(self.path) as db:
            self.assertEqual(tuple(db.execute('SELECT * FROM deep_analyses').fetchone()), row)  # never replaced or altered
            self.assertEqual(db.execute('SELECT count(*) FROM deep_analyses').fetchone()[0], 1)
            self.assertEqual(deep_analysis.member_view(db, reference=base.NOW), members)
            [draft] = deep_analysis.draft_view(db, 'NBIS')
        self.assertTrue(draft['draft'])
        self.assertEqual(draft['remarksUrl'], FQ1_URL)
        self.assertNotEqual(draft['id'], members[0]['id'])
        self.assertIn('完売', json.dumps(draft, ensure_ascii=False))
        self.assertNotIn('完売', json.dumps(members, ensure_ascii=False))
        # once only
        self.assertEqual(deep_analysis.draft_once(self.path, lambda *_: self.fail('drafted twice'), deep.ENV, now=now + 60, refs=(ref,),
                                                  remarks=remarks), 'idle')

    def test_no_remarks_yet_means_no_call_and_no_marker(self):
        row, _ = self.published()
        later = lambda path, ticker, period, release_ref, now=None: {'state': 'wait'}
        self.assertEqual(deep_analysis.draft_once(self.path, lambda *_: self.fail('called without remarks'), deep.ENV,
                                                  now=base.NOW.timestamp() + 60, refs=(row[0],), remarks=later), 'idle')
        with deep_analysis.connect(self.path) as db:
            self.assertIsNone(db.execute('SELECT 1 FROM deep_old_retries WHERE marker=?', (deep_analysis.DRAFT_MARKER,)).fetchone())

    def test_a_rejected_draft_keeps_nothing_for_anyone_and_a_release_without_analysis_gets_no_draft(self):
        row, members = self.published()
        remarks = lambda path, ticker, period, release_ref, now=None: {'state': 'ok', 'text': REMARKS, 'url': FQ1_URL}
        outcome = deep_analysis.draft_once(self.path, lambda *_: {'status': 'incomplete'}, deep.ENV, now=base.NOW.timestamp() + 60,
                                           refs=(row[0],), remarks=remarks)
        self.assertTrue(outcome.startswith('rejected'))
        self.assertEqual(deep_analysis.draft_once(self.path, None, deep.ENV, now=base.NOW.timestamp() + 60, refs=('event:1:none',),
                                                  remarks=remarks), 'not-done')
        with deep_analysis.connect(self.path) as db:
            self.assertEqual(deep_analysis.draft_view(db, 'NBIS'), [])
            self.assertEqual(tuple(db.execute('SELECT * FROM deep_analyses').fetchone()), row)

    def test_nothing_is_drafted_until_a_ref_is_listed_and_a_new_prompt_can_be_swapped_in(self):
        # Owner, Dec 18: the analysis style is being redesigned; the plumbing is ready but no draft is made yet.
        self.assertEqual(deep_analysis.DRAFTS, ())
        self.assertIsNone(deep_analysis.DRAFT_POLICY)
        self.assertEqual(deep_analysis.MU_FQ1_FY27, 'event:8768:bc375f0092fd125b3b2d5f2627102c69c0da9ab70fb6dba001d0fc44a4354c8e')
        self.assertNotEqual(deep_analysis.DRAFT_MARKER, deep_analysis.REGENERATE_MARKER)
        row, _ = self.published()
        never = lambda *_, **__: self.fail('asked without a listed ref')
        self.assertEqual(deep_analysis.draft_once(self.path, never, deep.ENV, now=base.NOW.timestamp() + 60, remarks=never), 'idle')
        seen = []
        def transport(payload, key):
            seen.append(payload)
            return deep.reply(deep.GOOD)(payload, key)
        remarks = lambda path, ticker, period, release_ref, now=None: {'state': 'ok', 'text': REMARKS, 'url': FQ1_URL}
        self.assertEqual(deep_analysis.draft_once(self.path, transport, deep.ENV, now=base.NOW.timestamp() + 60, refs=(row[0],),
                                                  remarks=remarks, policy='A NEW PROMPT'), 'drafted')
        self.assertEqual(seen[0]['instructions'], 'A NEW PROMPT')
        self.assertNotEqual(seen[0]['prompt_cache_key'], deep_analysis.request_payload({**row_source(), 'excerpts': {}}, 'm')['prompt_cache_key'])


def row_source():
    return {'kind': 'earnings', 'subject': 'MU', 'title': ''}


class App:
    def __init__(self, path):
        self.db_path = path

    deep_analyses = service.AutomaticMonitor.deep_analyses
    deep_analysis_drafts = service.AutomaticMonitor.deep_analysis_drafts


class DraftEndpointTests(unittest.TestCase):
    setUp = deep.DeepAnalysisTests.setUp

    def test_members_endpoint_never_carries_the_draft_and_the_draft_endpoint_needs_the_token_and_a_ticker(self):
        with deep_analysis.connect(self.path) as db:
            deep_analysis.remarks_schema(db)
            at = datetime.now(timezone.utc).isoformat()
            db.execute("INSERT INTO deep_analyses(source_ref,kind,subject,source_sha,state,created_at,published_at,source_url,payload) VALUES"
                       "('event:8768:x','earnings','MU','x','done',?,?,'https://www.sec.gov/a',?)",
                       (at, at, json.dumps({'headline': {'ja': '公開版', 'en': 'Published'}, 'points': [{'ja': '公開', 'en': 'Published'}]})))
            db.execute("INSERT INTO deep_analysis_drafts(source_ref,kind,subject,state,payload,remarks_url,source_url,created_at) VALUES"
                       "('event:8768:x','earnings','MU','done',?,?,'https://www.sec.gov/a',?)",
                       (json.dumps({'headline': {'ja': '下書き版', 'en': 'Draft'}, 'points': [{'ja': '下書き', 'en': 'Draft'}]}), FQ1_URL, at))
        patcher = patch.dict(os.environ, {'RESEARCH_API_TOKEN': 'test-token'})
        patcher.start()
        self.addCleanup(patcher.stop)
        server = service.ThreadingHTTPServer(('127.0.0.1', 0), service.Handler)
        server.app = App(str(self.path))
        threading.Thread(target=server.serve_forever, daemon=True).start()
        self.addCleanup(server.server_close)
        self.addCleanup(server.shutdown)
        base_url = f'http://127.0.0.1:{server.server_port}'

        def get(path, token='test-token'):
            request = Request(base_url + path, headers={'Authorization': f'Bearer {token}'} if token else {})
            try:
                with urlopen(request, timeout=5) as response:
                    return response.status, json.loads(response.read())
            except HTTPError as exc:
                return exc.code, None

        status, members = get('/deep-analyses?kind=earnings&subject=MU')
        self.assertEqual(status, 200)
        self.assertEqual([item['headline']['ja'] for item in members['items']], ['公開版'])
        self.assertNotIn('下書き', json.dumps(members, ensure_ascii=False))
        self.assertNotIn('draft', json.dumps(members))
        status, drafts = get('/deep-analysis-drafts?subject=MU')
        self.assertEqual(status, 200)
        self.assertEqual([(item['headline']['ja'], item['draft'], item['remarksUrl']) for item in drafts['items']], [('下書き版', True, FQ1_URL)])
        self.assertEqual(get('/deep-analysis-drafts?subject=MU', token='wrong')[0], 401)
        self.assertEqual(get('/deep-analysis-drafts?subject=MU', token=None)[0], 401)
        self.assertEqual(get('/deep-analysis-drafts')[0], 400)
        self.assertEqual(get('/deep-analysis-drafts?subject=MU&kind=earnings')[0], 400)
        self.assertEqual(get('/deep-analysis-drafts?subject=mu')[0], 400)


if __name__ == '__main__':
    unittest.main()
