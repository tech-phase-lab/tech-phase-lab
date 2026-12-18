"""The automatic 決算の深掘り (scripts/research/auto_dive.py, owner Dec 18: MU-sample depth under 30 minutes, quality first).

Offline replays of two past quarters (NVDA Q3 FY2027, AVGO Q4 FY2026) with the stored documents and stubbed model replies: a good reply
passes in two calls; tampered figures, quotes, circular readings and flagged readings are asked again once (three calls at most) and a part
that still fails is dropped; a draft without its headline is held. Plus publishing (off by default, N hours), the owner's hold, the
view the site reads, the phone notice and the cost from the price table. No network, no model."""
import copy
import json
import sqlite3
import sys
import tempfile
import time
import unittest
from pathlib import Path
from unittest.mock import patch

ROOT = Path(__file__).resolve().parents[1]
sys.path.insert(0, str(ROOT / 'scripts/research'))
import auto_dive  # noqa: E402
import check_deep_dive_authored as checker  # noqa: E402

AUTHORED = ROOT / 'lib/research/deep-dive/authored'
FACTS = ROOT / 'lib/research/deep-dive/facts'


def stored(ticker):
    data = json.loads((AUTHORED / f'{ticker}.json').read_text(encoding='utf-8'))
    docs = {s['key']: {'url': s['url'], 'title': s['title'], 'text': checker.source_text(s['fixture'])} for s in data['sources']}
    facts = None if data.get('newerThanFacts') else json.loads((FACTS / f'{ticker}.json').read_text(encoding='utf-8'))
    return data, docs, facts


def reply_of(data):
    """The approved file as the writer's reply (the strict reply shape: quotes as a list)."""
    quotes = []
    for qid, q in data['quotes'].items():
        if 'calc' in q:
            quotes.append({'id': qid, 'source': '', 'text': q['text'], 'calc': q['calc'], 'of': q['of'],
                           'given': [{'number': n, 'reason': r} for n, r in (q.get('given') or {}).items()]})
        else:
            quotes.append({'id': qid, 'source': q['source'], 'text': q['text'], 'calc': '', 'of': [], 'given': []})
    return {'quotes': quotes, 'copy': copy.deepcopy(data['copy'])}


class Stub:
    """The model: replies in order; records the payloads."""

    def __init__(self, *replies):
        self.replies, self.payloads = list(replies), []

    def __call__(self, payload, key, timeout):
        self.payloads.append(payload)
        reply = self.replies.pop(0)
        if isinstance(reply, Exception):
            raise reply
        return {'status': 'completed', 'output': [{'type': 'message', 'content': [{'type': 'output_text', 'text': json.dumps(reply, ensure_ascii=False)}]}],
                'usage': {'input_tokens': 1000, 'output_tokens': 100}}


NO_FLAGS = {'flags': []}


class ReplayTests(unittest.TestCase):
    def replay(self, ticker, *replies):
        data, docs, facts = stored(ticker)
        stub = Stub(*replies)
        draft, failed, calls, timings = auto_dive.write(ticker, data['period'], docs, facts, 'writer-model', 'check-model', 'k', stub)
        return data, draft, failed, calls, stub

    def test_good_replies_pass_in_two_calls(self):
        for ticker in ('NVDA', 'AVGO'):
            data, draft, failed, calls, stub = self.replay(ticker, reply_of(stored(ticker)[0]), NO_FLAGS)
            self.assertEqual(failed, {}, ticker)
            self.assertEqual(calls, 2, ticker)
            self.assertEqual(draft['copy']['headline'], data['copy']['headline'])
            self.assertEqual(len(draft['copy']['themes']), len(data['copy']['themes']))
            self.assertEqual([p['model'] for p in stub.payloads], ['writer-model', 'check-model'])

    def test_the_writer_gets_the_documents_the_computed_figures_and_three_examples(self):
        data, draft, failed, calls, stub = self.replay('NVDA', reply_of(stored('NVDA')[0]), NO_FLAGS)
        sent = json.loads(stub.payloads[0]['input'])
        self.assertEqual([d['key'] for d in sent['documents']], ['R', 'C', 'S', 'Q'])
        self.assertIn('+20.4%', sent['computed'])
        self.assertEqual([e['ticker'] for e in sent['examples']], ['MU', 'NVDA', 'AVGO'])
        self.assertTrue(stub.payloads[0]['text']['format']['strict'])
        self.assertIn('circular', stub.payloads[0]['instructions'])

    def test_a_tampered_figure_is_asked_again_once_and_fixed(self):
        good = reply_of(stored('NVDA')[0])
        bad = copy.deepcopy(good)
        bad['copy']['themes'][1]['stats'][0]['value'] = {'ja': '4,100億ドル', 'en': '$410B'}
        data, draft, failed, calls, stub = self.replay('NVDA', bad, NO_FLAGS, good)
        self.assertEqual(calls, 3)
        self.assertEqual(failed, {})
        self.assertEqual(draft['copy']['themes'][1]['stats'][0]['value']['ja'], '3,900億ドル')
        asked = json.loads(stub.payloads[2]['input'])['failedParts']
        self.assertEqual([p['part'] for p in asked], ['themes[1]'])

    def test_a_tampered_quote_fails_every_part_citing_it(self):
        bad = reply_of(stored('AVGO')[0])
        for q in bad['quotes']:
            if q['id'] == 'ai_next':
                q['text'] = 'we expect AI semiconductor revenue of $28.0 billion.'
        data, draft, failed, calls, stub = self.replay('AVGO', bad, NO_FLAGS, bad)
        self.assertEqual(calls, 3)
        self.assertTrue(any(p.startswith('themes[0]') for p in failed))
        self.assertTrue(any(p.startswith('branches') for p in failed))
        self.assertIsNone(draft)  # a branch still failing: no three branches, the draft is held

    def test_a_circular_branch_is_caught_by_the_code(self):
        bad = reply_of(stored('NVDA')[0])
        branch = bad['copy']['branches'][2]
        branch['reading'] = {'ja': branch['conditions'][0]['ja'] + 'と読める', 'en': 'Revenue falls short, so revenue falls short'}
        good = reply_of(stored('NVDA')[0])
        data, draft, failed, calls, stub = self.replay('NVDA', bad, NO_FLAGS, good)
        self.assertEqual(failed, {})
        asked = json.loads(stub.payloads[2]['input'])['failedParts']
        self.assertEqual(asked[0]['part'], 'branches[2]')
        self.assertIn('circular', asked[0]['reasons'][0])

    def test_a_flagged_reading_is_asked_again_and_a_part_still_failing_is_dropped(self):
        good = reply_of(stored('NVDA')[0])
        still_bad = copy.deepcopy(good)
        still_bad['copy']['cycle']['readings'][0] = {'ja': '売上は必ず4,000億ドルに届く', 'en': 'Revenue will surely reach $400B'}
        flags = {'flags': [{'part': 'cycle', 'reason': '断定している'}]}
        data, draft, failed, calls, stub = self.replay('NVDA', good, flags, still_bad)
        self.assertEqual(calls, 3)
        self.assertIn('cycle', failed)
        self.assertIsNone(draft['copy']['cycle'])  # dropped, the rest kept
        self.assertEqual(len(draft['copy']['themes']), len(data['copy']['themes']))

    def test_a_headline_that_still_fails_holds_the_draft(self):
        bad = reply_of(stored('NVDA')[0])
        bad['copy']['headline'] = {'ja': '売上は1,158億ドル', 'en': 'Revenue $115.8B'}
        data, draft, failed, calls, stub = self.replay('NVDA', bad, NO_FLAGS, bad)
        self.assertIn('headline', failed)
        self.assertIsNone(draft)

    def test_never_more_than_three_calls(self):
        bad = reply_of(stored('NVDA')[0])
        bad['copy']['headline'] = {'ja': '売上は1,158億ドル', 'en': 'x'}
        data, draft, failed, calls, stub = self.replay('NVDA', bad, NO_FLAGS, ValueError('incomplete'))
        self.assertEqual(calls, 3)
        self.assertEqual(stub.replies, [])

    def test_the_reply_schema_is_strict_everywhere(self):
        def walk(node):
            if isinstance(node, dict) and 'properties' in node:
                self.assertFalse(node['additionalProperties'])
                self.assertEqual(sorted(node['required']), sorted(node['properties']))
            for value in (node.values() if isinstance(node, dict) else node if isinstance(node, list) else []):
                walk(value)
        walk(auto_dive.reply_schema())
        walk(auto_dive.review_schema())


class ServiceTests(unittest.TestCase):
    def setUp(self):
        self.tmp = tempfile.TemporaryDirectory()
        self.path = str(Path(self.tmp.name) / 'm.db')
        data, docs, facts = stored('NVDA')
        with sqlite3.connect(self.path) as db:
            auto_dive.schema(db)
            db.execute("INSERT INTO auto_dives(source_ref,subject,period,state,payload,facts,source_url,started_at,ready_at) VALUES(?,?,?,?,?,?,?,?,?)",
                       ('event:1:abc', 'NVDA', data['period'], 'ready', json.dumps(data, ensure_ascii=False), json.dumps(facts), docs['R']['url'], 1000.0, 1000.0))

    def tearDown(self):
        self.tmp.cleanup()

    def items(self):
        with sqlite3.connect(self.path) as db:
            db.row_factory = sqlite3.Row
            return auto_dive.view(db, 'NVDA')

    def test_off_by_default(self):
        self.assertFalse(auto_dive.enabled({}))
        self.assertEqual(auto_dive.run_once(self.path, env={}), 'idle')
        self.assertEqual(auto_dive.publish_hours({}), 0.0)
        self.assertEqual(auto_dive.publish_due(self.path, env={}, now=10 ** 9), 0)
        self.assertFalse(self.items()[0]['memberVisible'])

    def test_the_owner_sees_the_draft_in_the_shape_the_site_reads(self):
        item = self.items()[0]
        self.assertTrue(item['autoDive'] and item['draft'])
        self.assertEqual(item['dive']['headline']['ja'], '売上は予想超え 次期は週数が多い')
        self.assertEqual(item['dive']['facts']['period'], 'Q3 FY2027')

    def test_published_after_the_set_hours_unless_held(self):
        env = {auto_dive.PUBLISH_ENV: '6'}
        self.assertEqual(auto_dive.publish_due(self.path, env=env, now=1000 + 5 * 3600), 0)
        auto_dive.hold(self.path, {'subject': 'NVDA'})
        self.assertEqual(auto_dive.publish_due(self.path, env=env, now=1000 + 7 * 3600), 0)
        auto_dive.hold(self.path, {'subject': 'NVDA', 'release': True})
        self.assertEqual(auto_dive.publish_due(self.path, env=env, now=1000 + 7 * 3600), 1)
        self.assertTrue(self.items()[0]['memberVisible'])
        with self.assertRaises(ValueError):
            auto_dive.hold(self.path, {'subject': 'nvda'})

    def test_the_phone_is_told_through_the_owner_push_list(self):
        import incident_delivery
        claim = {'category': auto_dive.INCIDENT_CATEGORY, 'subject': 'NVDA', 'code': auto_dive.READY_CODE, 'severity': 'warning',
                 'error_code': auto_dive.READY_CODE}
        self.assertTrue(any(category == auto_dive.INCIDENT_CATEGORY and pattern.fullmatch(auto_dive.READY_CODE)
                            for category, pattern, _, _, _ in incident_delivery._OWNER_PUSH))
        self.assertIn(auto_dive.INCIDENT_CATEGORY, incident_delivery.SILENT_RESOLUTION_CATEGORIES)
        calls = []
        with patch('monitor.record_operational_incident', side_effect=lambda *a, **k: calls.append(a)):
            with sqlite3.connect(self.path) as db:
                auto_dive.notify(db, 'NVDA', 'event:1:abc')
        self.assertEqual(calls[0][2:5], (auto_dive.INCIDENT_CATEGORY, 'NVDA', 'warning'))
        self.assertEqual(calls[0][5], auto_dive.READY_CODE)
        del claim

    def test_cost_per_release_from_the_price_table(self):
        table = {'writer-model': (1.0, 0.1, 8.0), 'check-model': (1.0, 0.1, 8.0)}
        cost = auto_dive.cost_estimate(table, 'writer-model', 'check-model')
        self.assertAlmostEqual(cost['typical'], 0.117, places=3)
        self.assertGreater(cost['worst'], cost['typical'])
        self.assertIsNone(auto_dive.cost_estimate({}, 'writer-model', 'check-model'))

    def test_exhibits_of_the_same_sec_filing(self):
        index = {'directory': {'item': [{'name': 'q3fy27pr.htm'}, {'name': 'q3fy27cfocommentary.htm'}, {'name': 'R1.htm'},
                                        {'name': 'supplementalfinancialinfor.htm'}, {'name': 'nvda-20261025.htm'}]}}
        pages = {'https://www.sec.gov/Archives/edgar/data/1045810/000104581026000088/index.json': json.dumps(index).encode(),
                 'https://www.sec.gov/Archives/edgar/data/1045810/000104581026000088/q3fy27cfocommentary.htm': b'<html>' + b'CFO commentary ' * 100 + b'</html>'}
        got = auto_dive.filing_exhibits('https://www.sec.gov/Archives/edgar/data/1045810/000104581026000088/q3fy27pr.htm',
                                        lambda url: ('text/html', pages.get(url, b'')))
        self.assertEqual([g['title'] for g in got], ['q3fy27cfocommentary.htm'])
        self.assertEqual(auto_dive.filing_exhibits('https://example.com/x.htm', lambda url: ('', b'')), [])


if __name__ == '__main__':
    unittest.main()
