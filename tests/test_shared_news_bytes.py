import gzip
import io
import json
import sys
import unittest
from pathlib import Path
from types import SimpleNamespace
from unittest import mock

sys.path.insert(0, str(Path(__file__).resolve().parents[1] / 'scripts/research'))
import service  # noqa: E402


class SharedNewsBytes(unittest.TestCase):
    """Launch load (Dec 16): the shared /news result is encoded once per computation, not once per request."""

    def handler(self, app, gzip_ok=True):
        handler = service.Handler.__new__(service.Handler)
        handler.server = SimpleNamespace(app=app)
        handler.headers = {'Accept-Encoding': 'gzip' if gzip_ok else ''}
        handler.wfile = io.BytesIO()
        handler.send_response = mock.Mock()
        handler.send_header = mock.Mock()
        handler.end_headers = mock.Mock()
        return handler

    def setUp(self):
        service.SHARED_NEWS_BYTES.clear()

    def test_the_shared_result_is_encoded_once_and_sent_identically(self):
        payload = {'ok': True, 'items': [{'title': 'ニュース'}]}
        app = SimpleNamespace(news_cache={False: (0, 1, None, payload)})
        with mock.patch.object(service.json, 'dumps', wraps=json.dumps) as dumps:
            first, second = self.handler(app), self.handler(app)
            first.send_json(200, payload)
            second.send_json(200, payload)
        self.assertEqual(dumps.call_count, 1)
        self.assertEqual(first.wfile.getvalue(), second.wfile.getvalue())
        self.assertEqual(json.loads(gzip.decompress(first.wfile.getvalue())), payload)
        plain = self.handler(app, gzip_ok=False)
        plain.send_json(200, payload)
        self.assertEqual(json.loads(plain.wfile.getvalue()), payload)

    def test_a_new_computation_and_any_other_answer_are_encoded_afresh(self):
        old = {'ok': True, 'items': ['old']}
        app = SimpleNamespace(news_cache={False: (0, 1, None, old)})
        self.handler(app).send_json(200, old)
        new = {'ok': True, 'items': ['new']}
        app.news_cache[False] = (2, 3, None, new)
        handler = self.handler(app)
        handler.send_json(200, new)
        self.assertEqual(json.loads(gzip.decompress(handler.wfile.getvalue())), new)
        # Not the shared result (an error, another endpoint): never kept, never reused.
        other = {'ok': False}
        with mock.patch.object(service.json, 'dumps', wraps=json.dumps) as dumps:
            for _ in range(2):
                self.handler(app).send_json(503, other)
        self.assertEqual(dumps.call_count, 2)
        self.assertIs(service.SHARED_NEWS_BYTES[True][0], new)

    def test_an_app_without_a_news_cache_is_unaffected(self):
        handler = self.handler(mock.Mock())
        handler.send_json(200, {'ok': True})
        self.assertEqual(json.loads(gzip.decompress(handler.wfile.getvalue())), {'ok': True})
        self.assertEqual(service.SHARED_NEWS_BYTES, {})


if __name__ == '__main__':
    unittest.main()
