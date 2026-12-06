"""Owner, Dec 5 (「同じニュースが2回出るのは絶対にダメ」, after ANT showed 「アンソロピック、IPO後の変動乗り越えナスダック100入り確保」 and
「Anthropicが12月21日にNasdaq-100に加入」 on Dec 4): two translated headlines of the same company within 24 hours that the word rules
cannot join are asked, in one small batched call, whether they report the same event. Each pair is judged once; the feed gives the
headlines of one event the same eventKey (the earliest report's article id). When the model is off or fails, nothing changes."""
import json
import os
import sys
import tempfile
import unittest
from datetime import datetime, timedelta, timezone
from pathlib import Path

sys.path.insert(0, str(Path(__file__).resolve().parents[1] / 'scripts' / 'research'))
import company_wire  # noqa: E402
import monitor  # noqa: E402

ENV = {'OFFICIAL_HEADLINE_TRANSLATION_ENABLED': 'true', 'OPENAI_API_KEY': 'k' * 30, 'OFFICIAL_HEADLINE_TRANSLATION_MODEL': 'test-model'}

# (ticker, English headline, its Japanese, minutes before now)
ANT_EARLY = ('ANT', 'Anthropic to join the Nasdaq-100 on December 21', 'Anthropicが12月21日にNasdaq-100に加入', 50)
ANT_LATE = ('ANT', 'Anthropic secures Nasdaq-100 spot after post-IPO volatility', 'アンソロピック、IPO後の変動乗り越えナスダック100入り確保', 27)
NVDA_EARLY = ('NVDA', 'Nvidia to invest $2 billion in Synopsys', 'エヌビディア、シノプシスに20億ドル出資へ', 300)
NVDA_LATE = ('NVDA', 'Synopsys shares jump on $2B Nvidia stake', 'シノプシス株が急騰、エヌビディアが20億ドル出資', 240)
MSFT_EARLY = ('MSFT', 'Microsoft names Judson Althoff CEO of commercial business', 'マイクロソフト、ジャドソン・アルトホフ氏を商業部門CEOに任命', 600)
MSFT_LATE = ('MSFT', 'Microsoft reshuffles leadership, Althoff to run sales unit', 'マイクロソフトが経営陣を刷新、アルトホフ氏が営業部門を統括', 560)
AMD_EARLY = ('AMD', 'AMD wins multibillion-dollar OpenAI chip order', 'AMD、OpenAIから数十億ドル規模の半導体受注', 200)
AMD_LATE = ('AMD', 'OpenAI to deploy 6 gigawatts of AMD Instinct GPUs', 'OpenAI、AMDのInstinct GPUを6ギガワット導入へ', 150)
# The same company, a shared word, different events.
ANT_MOVE = ('ANT', 'Anthropic shares slide 6% as Nasdaq tumbles', 'Nasdaq急落でアンソロピック株が6%下落', 10)
NVDA_CHINA = ('NVDA', 'Nvidia wins approval to ship H200 chips to China', 'エヌビディア、H200の中国向け出荷の承認を取得', 120)
NVDA_PROBE = ('NVDA', 'Nvidia falls as China probes past Mellanox deal', '中国がメラノックス買収を調査、エヌビディア株が下落', 90)
# Shares no distinctive word with any other NVDA headline: never asked.
NVDA_ALONE = ('NVDA', 'Nvidia unveils Rubin Ultra roadmap at GTC Paris', 'エヌビディア、GTCパリでRubin Ultraの計画を公表', 60)

SAME = {frozenset((ANT_EARLY[1], ANT_LATE[1])), frozenset((NVDA_EARLY[1], NVDA_LATE[1])),
        frozenset((MSFT_EARLY[1], MSFT_LATE[1])), frozenset((AMD_EARLY[1], AMD_LATE[1]))}
ALL = (ANT_EARLY, ANT_LATE, NVDA_EARLY, NVDA_LATE, MSFT_EARLY, MSFT_LATE, AMD_EARLY, AMD_LATE, ANT_MOVE, NVDA_CHINA, NVDA_PROBE, NVDA_ALONE)


def judging(seen, fail=False, status='completed'):
    """A model stand-in: same=true only for the pairs in SAME."""
    def send(payload, key):
        seen.append(payload)
        if fail:
            raise TimeoutError('slow')
        out = [{'id': i['id'], 'same': frozenset((i['a'], i['b'])) in SAME} for i in json.loads(payload['input'])]
        return {'status': status, 'usage': {'input_tokens': 300, 'output_tokens': 40},
                'output': [{'type': 'message', 'content': [{'type': 'output_text', 'text': json.dumps({'items': out})}]}]}
    return send


class SameEventTests(unittest.TestCase):
    def setUp(self):
        self.dir = tempfile.TemporaryDirectory()
        self.path = os.path.join(self.dir.name, 'db.sqlite')
        self.now = datetime(2026, 12, 4, 3, 0, tzinfo=timezone.utc)
        self.store(ALL)

    def tearDown(self):
        self.dir.cleanup()

    def store(self, rows):
        with company_wire.connect(self.path) as db:
            company_wire.schema_translation(db)
            for n, (ticker, title, title_ja, minutes) in enumerate(rows):
                company_wire.store(db, [{'ticker': ticker, 'source': 'stocknews', 'title': title, 'publisher': 'Reuters',
                                         'url': 'https://news.example/%s/%d' % (ticker, n), 'published': self.now - timedelta(minutes=minutes)}],
                                   'stocknews', seen_at=self.now)
                db.execute("INSERT OR IGNORE INTO company_wire_article_ja(article, title_ja, model, created_at) VALUES(?,?,?,?)",
                           (company_wire.article_id(title), title_ja, 'test-model', self.now.isoformat()))
            db.commit()

    def judge(self, transport, at=None, env=ENV):
        return company_wire.judge_same_events(self.path, transport=transport, env=env, now_ts=(at or self.now).timestamp())

    def feed(self, at=None):
        with company_wire.connect(self.path) as db:
            items = company_wire.public_feed(db, now_ts=(at or self.now).timestamp())['items']
        return {item['titleEn']: item.get('eventKey') for rows in items.values() for item in rows}

    def asked(self, payload):
        return {frozenset((i['a'], i['b'])) for i in json.loads(payload['input'])}

    def test_cross_language_pairs_of_one_event_get_the_earliest_reports_key_in_one_call(self):
        seen = []
        self.assertEqual(self.judge(judging(seen)), 'done')
        self.assertEqual(len(seen), 1, 'every candidate pair in one call')
        keys = self.feed()
        for early, late in ((ANT_EARLY, ANT_LATE), (NVDA_EARLY, NVDA_LATE), (MSFT_EARLY, MSFT_LATE), (AMD_EARLY, AMD_LATE)):
            self.assertEqual(keys[early[1]], company_wire.article_id(early[1]), early[1])
            self.assertEqual(keys[late[1]], keys[early[1]], late[1])
        for alone in (ANT_MOVE, NVDA_CHINA, NVDA_PROBE, NVDA_ALONE):
            self.assertIsNone(keys[alone[1]], 'a different event keeps no key: ' + alone[1])

    def test_only_same_company_pairs_that_share_a_distinctive_word_are_asked(self):
        seen = []
        self.judge(judging(seen))
        asked = self.asked(seen[0])
        self.assertTrue(SAME <= asked)
        self.assertIn(frozenset((ANT_EARLY[1], ANT_MOVE[1])), asked, 'same company, a shared word: the model decides')
        self.assertIn(frozenset((NVDA_CHINA[1], NVDA_PROBE[1])), asked)
        self.assertFalse(any(NVDA_ALONE[1] in pair for pair in asked), 'no shared distinctive word: never asked')
        tickers = {row[1]: row[0] for row in ALL}
        self.assertTrue(all(len({tickers[t] for t in pair}) == 1 for pair in asked), 'never across companies')
        self.assertLessEqual(len(asked), 12)
        self.assertIn('same=true only when both report the same single event', seen[0]['instructions'])
        self.assertNotIn('ア', seen[0]['input'], 'only the English headlines are sent (cost)')

    def test_each_pair_is_judged_once_and_calls_are_spaced(self):
        seen = []
        self.judge(judging(seen))
        self.assertEqual(self.judge(judging(seen), at=self.now + timedelta(minutes=30)), 'idle', 'nothing new to ask')
        self.assertEqual(len(seen), 1)
        self.store([('ANT', 'Anthropic Nasdaq-100 entry confirmed by exchange', 'ナスダック、アンソロピックの指数採用を確認', 5)])
        self.assertEqual(self.judge(judging(seen), at=self.now + timedelta(minutes=5)), 'paced', 'at most one call per ten minutes')
        self.assertEqual(self.judge(judging(seen), at=self.now + timedelta(minutes=11)), 'done')
        self.assertEqual(len(seen), 2)
        self.assertTrue(all(any('confirmed by exchange' in t for t in pair) for pair in self.asked(seen[1])), 'only the new pairs')

    def test_the_daily_limit_is_kept(self):
        with company_wire.connect(self.path) as db:
            company_wire.bump(db, 'sameEventCalls', company_wire.SAME_EVENT_DAILY_LIMIT, self.now.timestamp())
            db.commit()
        seen = []
        self.assertEqual(self.judge(judging(seen)), 'paced')
        self.assertEqual(seen, [])

    def test_fail_safe_nothing_changes_when_the_model_is_off_or_fails(self):
        before = self.feed()
        self.assertTrue(all(key is None for key in before.values()))
        seen = []
        self.assertEqual(self.judge(judging(seen), env={}), 'disabled')
        self.assertEqual(seen, [])
        self.assertTrue(self.judge(judging(seen, fail=True)).startswith('model-'))
        self.assertEqual(self.feed(), before, 'a failed call stores nothing')
        self.assertTrue(self.judge(judging(seen, status='incomplete'), at=self.now + timedelta(minutes=11)).startswith('model-'))
        self.assertEqual(self.feed(), before)
        # The pairs are asked again later.
        self.assertEqual(self.judge(judging(seen), at=self.now + timedelta(minutes=22)), 'done')
        self.assertIsNotNone(self.feed()[ANT_LATE[1]])

    def test_a_malformed_answer_stores_only_the_well_formed_verdicts(self):
        def send(payload, key):
            items = json.loads(payload['input'])
            out = [{'id': 'nope', 'same': True}] + [{'id': i['id'], 'same': 'yes'} for i in items[1:]]
            out.append({'id': items[0]['id'], 'same': frozenset((items[0]['a'], items[0]['b'])) in SAME})
            return {'status': 'completed', 'output_text': json.dumps({'items': out})}
        self.assertEqual(self.judge(send), 'done')
        with company_wire.connect(self.path) as db:
            self.assertEqual(db.execute('SELECT COUNT(*) FROM company_wire_same_event').fetchone()[0], 1)

    def test_run_round_runs_the_check_after_the_translation_and_health_counts_it(self):
        seen = []
        company_wire.run_round(self.path, transport=judging(seen), env=ENV, now_ts=self.now.timestamp())
        self.assertEqual(len(seen), 1, 'nothing to translate; one same-event call')
        with monitor.connect(self.path) as db:
            today = company_wire.translation_health(db, self.now.timestamp(), ENV)['daily']['today']['sameEvent']
        self.assertEqual(today['calls'], 1)
        self.assertEqual(today['sameFound'], 4)
        self.assertGreaterEqual(today['pairsAsked'], 6)
        self.assertEqual(today['inputTokens'], 300)

    def test_old_verdicts_are_pruned(self):
        self.judge(judging([]))
        with company_wire.connect(self.path) as db:
            db.execute('UPDATE company_wire_same_event SET judged_at=?', ((datetime.now(timezone.utc) - timedelta(days=company_wire.SAME_EVENT_KEEP_DAYS + 1)).timestamp(),))
            company_wire.prune(db)
            self.assertEqual(db.execute('SELECT COUNT(*) FROM company_wire_same_event').fetchone()[0], 0)


if __name__ == '__main__':
    unittest.main()
