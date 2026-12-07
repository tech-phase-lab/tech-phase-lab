"""Privacy audit, Dec 7: the monitor's member-data paths (watchlists, questions, push devices and the push send log) must refuse
every request when the server token RESEARCH_API_TOKEN is not configured. The generic authorized() check lets a request through
when that variable is unset; these paths now use member_authorized(), which refuses instead, like /saved-research and
/desk-reactions already did. With the token configured, a request carrying it still reaches its handler."""
import json
import os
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

GETS = ['/favorite-lists', '/questions', '/push/send-log']
POSTS = ['/favorite-lists', '/questions', '/push/member/status', '/push/member/preferences', '/push/member/register', '/push/status']


class FailingApp:
    db_path = '/nonexistent/monitor.sqlite'

    def __getattr__(self, name):
        def fail(*args, **kwargs):
            raise RuntimeError('stub')
        return fail


class MonitorMemberAuthTests(unittest.TestCase):
    def start(self, env):
        patcher = patch.dict(os.environ, env, clear=False)
        patcher.start()
        self.addCleanup(patcher.stop)
        for key in ('RESEARCH_API_TOKEN', 'RESOLUTE_NEWS_READ_TOKEN'):
            if key not in env:
                os.environ.pop(key, None)
        server = service.ThreadingHTTPServer(('127.0.0.1', 0), service.Handler)
        server.app = FailingApp()
        threading.Thread(target=server.serve_forever, daemon=True).start()
        self.addCleanup(server.server_close)
        self.addCleanup(server.shutdown)
        self.base = f'http://127.0.0.1:{server.server_port}'

    def status(self, path, method='GET', token=None):
        headers = {'Content-Type': 'application/json'}
        if token:
            headers['Authorization'] = 'Bearer ' + token
        body = json.dumps({}).encode() if method == 'POST' else None
        request = Request(self.base + path, data=body, headers=headers, method=method)
        try:
            with urlopen(request, timeout=10) as response:
                return response.status
        except HTTPError as error:
            return error.code
        except (RemoteDisconnected, ConnectionError, URLError):
            return None  # the handler ran and failed on the stub

    def test_member_paths_refuse_everyone_when_the_server_token_is_unset(self):
        self.start({})
        for path in GETS:
            self.assertEqual(self.status(path), 401, path)
            self.assertEqual(self.status(path, token='anything'), 401, path)
        for path in POSTS:
            self.assertEqual(self.status(path, 'POST'), 401, path)
            self.assertEqual(self.status(path, 'POST', token='anything'), 401, path)

    def test_member_paths_refuse_a_wrong_token(self):
        self.start({'RESEARCH_API_TOKEN': 'server-token-for-tests'})
        for path in GETS:
            self.assertEqual(self.status(path), 401, path)
            self.assertEqual(self.status(path, token='wrong'), 401, path)
        for path in POSTS:
            self.assertEqual(self.status(path, 'POST', token='wrong'), 401, path)

    def test_the_server_token_still_reaches_the_handlers(self):
        self.start({'RESEARCH_API_TOKEN': 'server-token-for-tests'})
        for path in GETS:
            self.assertNotEqual(self.status(path, token='server-token-for-tests'), 401, path)
        for path in POSTS:
            self.assertNotEqual(self.status(path, 'POST', token='server-token-for-tests'), 401, path)


if __name__ == '__main__':
    unittest.main()
