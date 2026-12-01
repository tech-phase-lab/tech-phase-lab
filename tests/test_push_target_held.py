"""Dec 1 (owner: 「昨日、目標株価の通知きてない」). On 11/30 TSLA CLSA 400 -> 520 was posted at 09:46:57 UTC and read at 09:47:25, but the
publication gates did not know CLSA until #1053 was deployed about three hours later; the change then reached the feed and was passed
over silently as 'published-not-fresh'. A change read on time but held back by our own gates is now sent when it first reaches the feed,
marked with the time of the post. Synthetic subscriptions; no network delivery, no endpoint or key in any output."""
import contextlib
import io
import json
import os
import sys
import tempfile
import unittest
from datetime import datetime
from pathlib import Path
from unittest.mock import patch

sys.path.insert(0, str(Path(__file__).resolve().parents[1] / 'scripts/research'))
import web_push as push
from test_web_push import subscription

PRODUCTION_OWNER = push.DEMO_OWNER_ACCOUNT_IDS[1]


def stamp(value):
    return datetime.fromisoformat(value).timestamp()


def tsla():
    return {'ticker': 'TSLA', 'firm': 'CLSA', 'previous': 400, 'latest': 520,
            'publishedAt': '2026-11-30T09:46:57+00:00', 'observedAt': '2026-11-30T09:47:25.185000+00:00'}


def asts():
    return {'ticker': 'ASTS', 'firm': 'Barclays', 'previous': 60, 'latest': 30,
            'publishedAt': '2026-11-30T09:49:51+00:00', 'observedAt': '2026-11-30T09:50:37.386000+00:00'}


def mrvl():
    return {'ticker': 'MRVL', 'firm': 'Morgan Stanley', 'previous': 300, 'latest': 196,
            'publishedAt': '2026-11-30T13:52:40+00:00', 'observedAt': '2026-11-30T13:53:49.390000+00:00'}


class HeldTargetTests(unittest.TestCase):
    def setUp(self):
        self.tmp = tempfile.TemporaryDirectory()
        self.db = push.connect(Path(self.tmp.name) / 'p.sqlite')
        self.env = patch.dict(os.environ, {'WEB_PUSH_ENABLED': 'true', 'WEB_PUSH_PRIVATE_KEY': 'f', 'WEB_PUSH_PUBLIC_KEY': 'f',
                                           'WEB_PUSH_SUBJECT': 'mailto:f@example.test'})
        self.env.start()
        push.TARGET_SKIPS.clear(); push.TARGET_CHANGE_SKIPS.clear(); push._LOGGED_SKIPS.clear()
        push._COUNTED_TARGET_SKIPS.clear(); push._COUNTED_TARGET_DEVICE_SKIPS.clear()
        push.register_member(self.db, {'memberId': PRODUCTION_OWNER, 'subscription': subscription('web.push.apple.com'),
                                       'accessExpiresAt': stamp('2026-12-31T00:00:00+00:00'), 'allTargets': True, 'language': 'ja'},
                             {'TSLA', 'ASTS', 'MRVL'}, stamp('2026-11-18T13:55:41+00:00'))

    def tearDown(self):
        self.env.stop(); self.db.close(); self.tmp.cleanup()

    def deliver(self, items, when):
        now = stamp(when)
        sent, out = [], io.StringIO()
        with contextlib.redirect_stdout(out):
            result = push.deliver(self.db, items, lambda sub, payload: sent.append(payload) or 201, now, wall_now=lambda: now,
                                  entitlement=lambda owner: now + 3600)
        return result, sent, [json.loads(line) for line in out.getvalue().splitlines() if line.startswith('{')]

    def test_the_tsla_clsa_change_that_reached_the_feed_after_the_broker_fix_is_sent_with_the_time_of_the_post(self):
        # 09:50:54: the poll that sent ASTS. TSLA was withheld by the gates, so it is not in the feed.
        _, sent, _ = self.deliver([asts()], '2026-11-30T09:50:54+00:00')
        self.assertEqual([p['title'] for p in sent], ['ASTS · 目標株価の変更'])
        # 12:40: #1053 is deployed and TSLA reaches the feed for the first time, about three hours after the post.
        result, sent, lines = self.deliver([tsla(), asts()], '2026-11-30T12:40:10+00:00')
        self.assertEqual((result['attempted'], result['accepted']), (1, 1))
        self.assertEqual(sent[0]['title'], 'TSLA · 目標株価の変更')
        self.assertEqual(sent[0]['body'], 'CLSA: $400 → $520（11/30 18:46の投稿）')
        self.assertEqual(sent[0]['url'], '/research/price-targets')
        results = [line for line in lines if line['event'] == 'push-target-result']
        self.assertEqual([(r['ticker'], r['sent'], r['accepted'], r['held']) for r in results], [('TSLA', 1, 1, 1)])
        # Later polls (and a restart: the first time is kept in the database) never send it again.
        _, again, _ = self.deliver([tsla(), asts()], '2026-11-30T12:42:10+00:00')
        self.assertEqual(again, [])
        self.db.close()
        self.db = push.connect(Path(self.tmp.name) / 'p.sqlite')
        _, after_restart, _ = self.deliver([tsla(), asts()], '2026-11-30T15:17:30+00:00')
        self.assertEqual(after_restart, [])

    def test_an_english_device_sees_the_time_of_the_post_in_eastern_time(self):
        self.db.execute("UPDATE push_devices SET language='en'"); self.db.commit()
        self.deliver([asts()], '2026-11-30T09:50:54+00:00')
        _, sent, _ = self.deliver([tsla(), asts()], '2026-11-30T12:40:10+00:00')
        self.assertEqual(sent[0]['body'], 'CLSA: $400 → $520 (posted Nov 30 4:46 AM ET)')

    def test_an_on_time_change_is_sent_exactly_as_before(self):
        self.deliver([asts()], '2026-11-30T09:50:54+00:00')
        _, sent, lines = self.deliver([mrvl(), asts()], '2026-11-30T13:54:10+00:00')
        self.assertEqual(sent, [{'title': 'MRVL · 目標株価の変更', 'body': 'Morgan Stanley: $300 → $196', 'tag': sent[0]['tag'],
                                 'url': '/research/price-targets'}])
        self.assertEqual([line['held'] for line in lines if line['event'] == 'push-target-result'], [0])

    def test_the_first_poll_after_the_deploy_sends_nothing_old(self):
        # The table is new: what is already in the feed counts as seen when it was read, so no hours-old change goes out at deploy.
        result, sent, lines = self.deliver([tsla(), asts()], '2026-11-30T12:40:10+00:00')
        self.assertEqual((result['attempted'], sent), (0, []))
        self.assertEqual([line for line in lines if line['event'] == 'push-target-skip'], [])

    def test_a_change_held_for_more_than_six_hours_is_logged_not_sent(self):
        self.deliver([asts()], '2026-11-30T09:50:54+00:00')
        result, sent, lines = self.deliver([tsla(), asts()], '2026-11-30T16:00:00+00:00')
        self.assertEqual((result['attempted'], sent), (0, []))
        self.assertEqual([(l['reason'], l['ticker']) for l in lines if l['event'] == 'push-target-skip'], [('held-too-long', 'TSLA')])

    def test_a_post_found_late_by_the_reader_is_still_not_sent(self):
        # Read 20 minutes after it was posted: a late discovery, as before (not held by our gates).
        self.deliver([asts()], '2026-11-30T09:50:54+00:00')
        late = {**tsla(), 'observedAt': '2026-11-30T10:07:30+00:00'}
        result, sent, lines = self.deliver([late, asts()], '2026-11-30T10:07:40+00:00')
        self.assertEqual((result['attempted'], sent), (0, []))
        self.assertEqual([l['reason'] for l in lines if l['event'] == 'push-target-skip'], ['detected-late'])

    def test_the_held_change_respects_the_preference_switch(self):
        self.deliver([asts()], '2026-11-30T09:50:54+00:00')
        device = self.db.execute('SELECT id FROM push_devices').fetchone()['id']
        self.db.execute("INSERT OR REPLACE INTO push_device_preferences(device_id,targets,earnings,news,news_tickers) VALUES(?,0,1,1,'[]')",
                        (device,)); self.db.commit()
        result, sent, _ = self.deliver([tsla(), asts()], '2026-11-30T12:40:10+00:00')
        self.assertEqual((result['attempted'], sent), (0, []))


if __name__ == '__main__':
    unittest.main()
