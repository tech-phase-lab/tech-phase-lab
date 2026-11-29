"""PRO audit, Nov 29 2026: two X routes (Trade The News since Nov 26, TrendSpider since Oct 10) failed every poll with HTTP 400.

Their queries never changed while they worked (TrendSpider's since Oct 3, Trade The News's since Oct 15), and each began failing about
seven days after the last post it matched: recent search refuses a since_id older than its seven-day window, and a rarely matching route
kept the id of its last match. No live X request is made here."""
from datetime import datetime, timedelta, timezone
from email.message import Message
from io import BytesIO, StringIO
from contextlib import redirect_stdout
import json
import os
from pathlib import Path
import sys
import unittest
from unittest.mock import patch
from urllib.error import HTTPError
from urllib.parse import parse_qs, urlsplit

ROOT = Path(__file__).resolve().parents[1]
sys.path.insert(0, str(ROOT / 'scripts' / 'research'))
import x_api  # noqa: E402

SOURCES = {s['id']: s for s in json.loads((ROOT / 'scripts/research/signal_sources.json').read_text())}
NOW = datetime(2026, 11, 29, 5, 0, tzinfo=timezone.utc)


def post_id_at(moment):
    """A snowflake id created at ``moment``."""
    return str((int(moment.timestamp() * 1000) - x_api.TWITTER_EPOCH_MS) << 22)


class Response(BytesIO):
    headers = Message()


Response.headers['Content-Type'] = 'application/json'


class Capture:
    def __init__(self, payload=None, error=None):
        self.payload, self.error, self.urls = payload or {'meta': {'result_count': 0}}, error, []

    def open(self, request, timeout):
        self.urls.append(request.full_url)
        if self.error:
            raise self.error
        return Response(json.dumps(self.payload).encode())


def fetch(source, cursor, capture):
    with patch.dict(os.environ, {'X_API_ENABLED': 'true', 'X_BEARER_TOKEN': 'synthetic-token'}), \
            patch.object(x_api, 'datetime', wraps=datetime) as clock:
        clock.now.side_effect = lambda tz=None: NOW
        return x_api.fetch_posts(source, ['MU'], lambda: capture, {'index_state': json.dumps(cursor)})


class SinceIdWindowTests(unittest.TestCase):
    def test_snowflake_ids_carry_their_time(self):
        moment = datetime(2026, 10, 4, 2, 9, 57, tzinfo=timezone.utc)
        self.assertEqual(x_api.post_time(post_id_at(moment)), moment)
        self.assertTrue(x_api.since_id_expired(post_id_at(NOW - timedelta(days=7)), NOW))
        self.assertTrue(x_api.since_id_expired(post_id_at(NOW - timedelta(days=6, hours=23, minutes=30)), NOW))
        self.assertFalse(x_api.since_id_expired(post_id_at(NOW - timedelta(days=6)), NOW))
        self.assertFalse(x_api.since_id_expired('9103', NOW), 'a short synthetic id is not judged')

    def test_the_two_failing_routes_restart_inside_the_window(self):
        for source_id, last_match in (('x-trendspider', datetime(2026, 10, 4, 2, 9, 57, tzinfo=timezone.utc)),
                                      ('x-tradethenews', datetime(2026, 11, 19, 21, 30, tzinfo=timezone.utc))):
            source = SOURCES[source_id]
            stale = post_id_at(last_match)
            cursor = {'queryGeneration': x_api.query_generation(source), 'sinceId': stale, 'newestId': stale,
                      'coverageStartedAt': '2026-10-03T00:00:00Z', 'nextToken': 'old-page'}
            capture = Capture()
            result = fetch(source, cursor, capture)
            params = parse_qs(urlsplit(capture.urls[0]).query)
            self.assertNotIn('since_id', params, source_id)
            self.assertNotIn('next_token', params, 'a page token of the refused search is not reused')
            self.assertEqual(params['start_time'], ['2026-11-22T06:00:00Z'])
            # The query itself is sent exactly as configured (it is within the 512-character limit and worked before).
            self.assertEqual(params['query'], [source['query']])
            self.assertLessEqual(len(source['query']), 512)
            update = json.loads(result['cursor_update'])
            self.assertIsNone(update['sinceId'], 'the stale id is not kept, so the next poll does not fail again')
            self.assertEqual(update['coverageStartedAt'], '2026-11-22T06:00:00Z', 'coverage is counted again from the restart')

    def test_a_since_id_inside_the_window_is_used_as_before(self):
        source = SOURCES['x-tradethenews']
        recent = post_id_at(NOW - timedelta(days=2))
        capture = Capture({'data': [], 'meta': {'result_count': 0, 'newest_id': recent}})
        result = fetch(source, {'queryGeneration': x_api.query_generation(source), 'sinceId': recent}, capture)
        params = parse_qs(urlsplit(capture.urls[0]).query)
        self.assertEqual(params['since_id'], [recent])
        self.assertNotIn('start_time', params)
        self.assertEqual(json.loads(result['cursor_update'])['sinceId'], recent)

    def test_a_refused_request_logs_the_x_explanation_without_the_token_or_query(self):
        source = SOURCES['x-trendspider']
        body = json.dumps({'errors': [{'parameters': {'since_id': ['1']}, 'message': "Invalid 'since_id':'1'. 'since_id' must be a tweet id created after 2026-11-22T05:00Z."}],
                           'title': 'Invalid Request', 'detail': 'One or more parameters to your request was invalid.',
                           'type': 'https://api.twitter.com/2/problems/invalid-request'}).encode()
        error = HTTPError('https://api.x.com/2/tweets/search/recent', 400, 'Bad Request', Message(), BytesIO(body))
        out = StringIO()
        with redirect_stdout(out), self.assertRaises(HTTPError):
            fetch(source, {'queryGeneration': x_api.query_generation(source)}, Capture(error=error))
        line = out.getvalue()
        self.assertIn('[x-api] http-400 source=x-trendspider title=Invalid Request', line)
        self.assertIn("message=Invalid 'since_id'", line)
        self.assertNotIn('synthetic-token', line)
        self.assertNotIn('from:TrendSpider', line)
        self.assertEqual(x_api.x_error_summary(b'not json'), 'unparsed')
        self.assertLessEqual(len(x_api.x_error_summary(json.dumps({'detail': 'x' * 1000}).encode())), x_api.X_ERROR_TEXT)


if __name__ == '__main__':
    unittest.main()
