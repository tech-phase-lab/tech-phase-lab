"""Dec 1 (owner): the MRVL price-target notice sent 11/30 13:54 UTC (22:54 JST, Apple 201) showed on the iPhone at 02:15 JST, with
Do Not Disturb on. Every notice was sent with TTL: 300 and Urgency: high and no Topic. Member alerts now stay deliverable for hours,
Urgency stays high for every notice, and no Topic header is ever sent. pywebpush is replaced by a fake: no network, no key."""
import os
import sys
import types
import unittest
from pathlib import Path
from unittest.mock import patch

sys.path.insert(0, str(Path(__file__).resolve().parents[1] / 'scripts/research'))
import web_push as push
from test_web_push import subscription


class FakeResponse:
    status_code = 201


class SendHeaderTests(unittest.TestCase):
    def setUp(self):
        self.calls = []
        fake = types.ModuleType('pywebpush')

        class WebPushException(Exception):
            response = None

        def webpush(**kwargs):
            self.calls.append(kwargs)
            return FakeResponse()

        fake.webpush, fake.WebPushException = webpush, WebPushException
        self.modules = patch.dict(sys.modules, {'pywebpush': fake})
        self.env = patch.dict(os.environ, {'WEB_PUSH_PRIVATE_KEY': 'k', 'WEB_PUSH_SUBJECT': 'mailto:f@example.test'})
        self.modules.start(); self.env.start()

    def tearDown(self):
        self.modules.stop(); self.env.stop()

    def sent(self, payload):
        with patch('builtins.print'):
            self.assertEqual(push.send(subscription('web.push.apple.com'), payload), 201)
        return self.calls[-1]

    def test_the_mrvl_price_target_notice_is_kept_six_hours_with_high_urgency_and_no_topic(self):
        payload = push.price_target_payload('MRVL', 'Morgan Stanley', 300, 196, True, 'k' * 64)
        call = self.sent(payload)
        self.assertEqual(call['ttl'], 6 * 3600)
        self.assertEqual(call['headers'], {'Urgency': 'high'})
        self.assertNotIn('Topic', call['headers'])

    def test_member_alerts_are_kept_for_hours(self):
        for url, ttl in (('/research/news', 3600), ('/research/calendar', 3600), ('/research/watchlist', 3600),
                         ('/research/price-targets', 21600)):
            call = self.sent({'title': 't', 'body': 'b', 'tag': 'x', 'url': url})
            self.assertEqual((url, call['ttl'], call['headers']), (url, ttl, {'Urgency': 'high'}))

    def test_operator_test_and_demo_notices_keep_five_minutes_and_high_urgency(self):
        for payload in ({'title': '🚨 監視が止まっています', 'body': 'b', 'tag': 'incident-k', 'url': '/research'},
                        {'title': 't', 'body': 'b', 'tag': 'tech-phase-test', 'url': '/research/notifications'},
                        {'title': 't', 'body': 'b', 'tag': 'x', 'url': push.DEMO_TARGET_URL},
                        {'title': 't', 'body': 'b', 'tag': 'x', 'url': '/resolute/alerts/latest'}):
            call = self.sent(payload)
            self.assertEqual((call['ttl'], call['headers']), (300, {'Urgency': 'high'}))

    def test_a_test_notice_on_a_member_page_is_still_short_lived(self):
        self.assertEqual(push.push_ttl({'tag': 'tech-phase-test', 'url': '/research/price-targets'}), 300)
        self.assertEqual(push.push_ttl(None), 300)

    def test_every_member_alert_ttl_is_between_one_and_six_hours(self):
        self.assertTrue(all(3600 <= ttl <= 6 * 3600 for ttl in push.MEMBER_ALERT_TTL_SECONDS.values()))
        self.assertEqual(push.PUSH_URGENCY, 'high')


if __name__ == '__main__':
    unittest.main()
