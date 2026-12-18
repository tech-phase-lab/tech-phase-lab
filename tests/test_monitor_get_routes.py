"""Production sweep, Nov 30: the site read the monitor's /deep-analyses from Oct 11, but the monitor's GET allowlist never listed the
path, so every read was answered 404 before reaching its handler; the site turned that into 503 and the PRO panel rendered nothing.

This is the contract for every monitor address the site reads with GET: with the server token, the monitor must route the request to a
handler (any answer but its catch-all {"error": "not-found"} 404). The app behind the handler is a stub that fails on every call, so a
handler answers 503 or drops the connection; both mean the path was routed. A second test reads the site's code for the addresses it
builds (`.../${base}/<path>`), so a new monitor read has to be listed here, as a GET read or as a write."""
import json
import os
import re
import sys
import threading
import unittest
from http.client import RemoteDisconnected
from pathlib import Path
from unittest.mock import patch
from urllib.error import HTTPError, URLError
from urllib.request import Request, urlopen

ROOT = Path(__file__).resolve().parents[1]
sys.path.insert(0, str(ROOT / 'scripts/research'))

import service  # noqa: E402

# Every monitor address the site (app/api/**, lib/**) reads with GET.
GET_READS = {
    '/news', '/research-notes', '/company-wire', '/earnings-results', '/economic-results', '/economic-history', '/company-dives', '/price-targets', '/deep-analyses', '/deep-analysis-drafts', '/live',
    '/posts', '/desk-reactions', '/favorite-lists', '/saved-research', '/questions', '/ownership', '/watch-earnings', '/annual-brief',
    '/value-check', '/value-check/values', '/weekly/issues', '/admin/weekly', '/admin/inbox/items', '/admin/inbox/file',
    '/admin/inbox/key', '/admin/questions', '/admin/official-research', '/admin/posts', '/admin/news', '/admin/signals',
    '/admin/annual-briefs', '/admin/briefs', '/push/config', '/push/send-log', '/health',
}
# Addresses the site only writes to (POST), and the two event streams, which the stream gateway serves (scripts/research/stream_gateway.py).
WRITES_AND_STREAMS = {
    '/admin/event-results/withdraw', '/admin/auto-dive/hold', '/value-check/want', '/member/erase', '/twelve/lease', '/twelve/copies/get', '/twelve/copies/put',
    '/logos/wanted', '/logos/wanted/list',
    '/price-targets/events', '/news/events',
}
# Fixed on its own branch (claude/audit-1130-deep). Remove this entry once that change is on the branch.
PENDING_ELSEWHERE = {'/deep-analyses'}


class FailingApp:
    db_path = '/nonexistent/monitor.sqlite'

    def __getattr__(self, name):
        def fail(*args, **kwargs):
            raise RuntimeError('stub')
        return fail


class MonitorGetRoutesTests(unittest.TestCase):
    def setUp(self):
        patcher = patch.dict(os.environ, {'RESEARCH_API_TOKEN': 'test-token', 'RESEARCH_EDITOR_TOKEN': 'test-token'})
        patcher.start()
        self.addCleanup(patcher.stop)
        server = service.ThreadingHTTPServer(('127.0.0.1', 0), service.Handler)
        server.app = FailingApp()
        threading.Thread(target=server.serve_forever, daemon=True).start()
        self.addCleanup(server.server_close)
        self.addCleanup(server.shutdown)
        self.base = f'http://127.0.0.1:{server.server_port}'

    def answer(self, path):
        request = Request(self.base + path, headers={'Authorization': 'Bearer test-token'})
        try:
            with urlopen(request, timeout=10) as response:
                return response.status, response.read()
        except HTTPError as error:
            return error.code, error.read()
        except (RemoteDisconnected, ConnectionError, URLError):
            return None, b''  # the handler ran and failed on the stub: routed

    def is_catch_all(self, path):
        status, body = self.answer(path)
        if status != 404:
            return False
        try:
            return json.loads(body or b'{}').get('error') == 'not-found'
        except ValueError:
            return False

    def test_an_unknown_address_gets_the_catch_all_404(self):
        # Guards the check below: if this changed, a missing route could no longer be told apart.
        self.assertTrue(self.is_catch_all('/no-such-feed'))

    def test_every_address_the_site_reads_is_routed(self):
        missing = sorted(path for path in GET_READS - PENDING_ELSEWHERE if self.is_catch_all(path))
        self.assertEqual(missing, [], 'the site reads these, but the monitor answers its catch-all 404 (see the Nov 30 deep-analysis incident)')


class SiteMonitorAddressesTests(unittest.TestCase):
    def test_every_monitor_address_in_the_site_code_is_listed(self):
        literal = re.compile(r'replace\(/\\/\$/,\s*["\']{2}\)\s*\}?\s*\+?\s*["\'`]?(/[a-z][a-z0-9/-]*)')
        feeds = re.compile(r'export type MonitorFeed = ([^;]+);')
        found = set()
        for folder in ('app/api', 'lib'):
            for file in (ROOT / folder).rglob('*.ts'):
                if file.name.endswith('.test.ts'):
                    continue
                text = file.read_text(encoding='utf-8')
                found.update(match.group(1) for match in literal.finditer(text))
                for match in feeds.finditer(text):
                    found.update('/' + name for name in re.findall(r'"([a-z-]+)"', match.group(1)))
        self.assertIn('/deep-analyses', found)  # the scan itself still finds the pattern of the Nov 30 incident
        unlisted = sorted(found - GET_READS - WRITES_AND_STREAMS)
        self.assertEqual(unlisted, [], 'a new monitor address: add it to GET_READS (and make sure the monitor routes it) or to WRITES_AND_STREAMS')


if __name__ == '__main__':
    unittest.main()
