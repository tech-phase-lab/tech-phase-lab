"""Production audit, Nov 30: the monitor answered /deep-analyses with 404 since Oct 11 (the path was missing from the GET allowlist),
so PRO members never saw 決算の深掘り分析. The endpoint is reachable with the token and can be narrowed to one company."""
import json
import os
import sys
import tempfile
import threading
import unittest
from datetime import datetime, timedelta, timezone
from pathlib import Path
from unittest.mock import patch
from urllib.error import HTTPError
from urllib.request import Request, urlopen

sys.path.insert(0, str(Path(__file__).resolve().parents[1] / 'scripts/research'))

import deep_analysis  # noqa: E402
import service  # noqa: E402

NOTE = {'headline': {'ja': '見出し', 'en': 'Headline'},
        'points': [{'ja': '要点', 'en': 'Point', 'evidenceIds': ['0']}]}


class App:
    def __init__(self, path):
        self.db_path = path

    deep_analyses = service.AutomaticMonitor.deep_analyses


class DeepAnalysesEndpointTests(unittest.TestCase):
    def setUp(self):
        directory = tempfile.TemporaryDirectory()
        self.addCleanup(directory.cleanup)
        self.path = str(Path(directory.name) / 'monitor.sqlite')
        now = datetime.now(timezone.utc)
        with deep_analysis.connect(self.path) as db:
            rows = [('a', 'earnings', 'NVDA', now - timedelta(days=1)), ('b', 'earnings', 'MU', now - timedelta(days=2)),
                    ('c', 'indicator', 'CPI', now - timedelta(days=3)),
                    # a company's latest release is often more than 45 days old: its own page still shows it
                    ('d', 'earnings', 'ASML', now - timedelta(days=60))]
            for ref, kind, subject, at in rows:
                db.execute("INSERT INTO deep_analyses(source_ref,kind,subject,source_sha,state,created_at,published_at,source_url,payload)"
                           " VALUES(?,?,?,?,?,?,?,?,?)", (ref, kind, subject, 'x', 'done', at.isoformat(), at.isoformat(),
                                                          f'https://example.com/{ref}', json.dumps(NOTE)))
        patcher = patch.dict(os.environ, {'RESEARCH_API_TOKEN': 'test-token'})
        patcher.start()
        self.addCleanup(patcher.stop)
        server = service.ThreadingHTTPServer(('127.0.0.1', 0), service.Handler)
        server.app = App(self.path)
        threading.Thread(target=server.serve_forever, daemon=True).start()
        self.addCleanup(server.server_close)
        self.addCleanup(server.shutdown)
        self.base = f'http://127.0.0.1:{server.server_port}'

    def get(self, query='', token='test-token'):
        request = Request(f'{self.base}/deep-analyses{query}', headers={'Authorization': f'Bearer {token}'} if token else {})
        with urlopen(request, timeout=5) as response:
            return response.status, json.loads(response.read())

    def test_the_endpoint_answers_with_the_token(self):
        status, body = self.get()
        self.assertEqual(status, 200)
        self.assertTrue(body['ok'])
        self.assertEqual([item['subject'] for item in body['items']], ['NVDA', 'MU', 'CPI'])

    def test_a_company_page_reads_only_its_own_analyses_including_an_older_quarter(self):
        self.assertEqual([i['subject'] for i in self.get('?kind=earnings&subject=MU&limit=3')[1]['items']], ['MU'])
        self.assertEqual([i['subject'] for i in self.get('?kind=earnings&subject=ASML&limit=3')[1]['items']], ['ASML'])
        self.assertEqual([i['subject'] for i in self.get('?kind=indicator&limit=3')[1]['items']], ['CPI'])
        self.assertEqual(len(self.get('?limit=1')[1]['items']), 1)

    def test_without_the_token_or_with_a_bad_query_it_refuses(self):
        for token in (None, 'wrong'):
            with self.assertRaises(HTTPError) as refused:
                self.get(token=token)
            self.assertEqual(refused.exception.code, 401)
        for query in ('?kind=other', '?subject=nvda', '?subject=TOOLONGX', '?limit=0', '?limit=31', '?limit=x'):
            with self.assertRaises(HTTPError) as refused:
                self.get(query)
            self.assertEqual(refused.exception.code, 400, query)


if __name__ == '__main__':
    unittest.main()
