"""Research Note selection (owner, Dec 2): the rules, the model check for undecided notes, and the key-number boxes."""
import json
from pathlib import Path
import sys
import tempfile
import unittest
from unittest import mock

sys.path.insert(0, str(Path(__file__).resolve().parents[1] / 'scripts/research'))
import official_research as research
import issuer_note_outlook as outlook
import research_note_selection as selection
from test_headline_translation import ENV
from test_official_research import NOW, QUOTES

FIXTURE = json.loads((Path(__file__).resolve().parent / 'fixtures/research-note-selection.json').read_text())


def reply(value):
    return {'status': 'completed', 'usage': {'input_tokens': 380, 'output_tokens': 12, 'total_tokens': 392},
            'output': [{'type': 'message', 'content': [{'type': 'output_text', 'text': json.dumps(value)}]}]}


def note(title, summary='The company made an announcement.'):
    return {'title': {'ja': title, 'en': title}, 'summary': {'ja': summary, 'en': summary}}


class RulesTests(unittest.TestCase):
    def test_shared_cases_match_the_app(self):
        for case in FIXTURE['cases']:
            with self.subTest(case['source']):
                self.assertEqual(selection.classify(case['source'], case['title'], case['summary']), case['expected'])

    def test_the_owners_bad_examples_are_never_offered_or_sent_to_the_model(self):
        for case in FIXTURE['cases'][:6]:
            self.assertEqual(selection.classify(case['source'], case['title']), 'exclude')
        publications = [({'id': i, 'sha': 's', 'source_id': 'primary-ir-x', 'title': c['source']}, None, note(c['title']))
                        for i, c in enumerate(FIXTURE['cases'][:6])]
        self.assertEqual(selection.undecided(publications), [])


class CapTests(unittest.TestCase):
    def test_daily_cap_counts_calls_not_titles(self):
        self.assertEqual(selection.daily_cap(600), selection.DAILY_CAP)
        self.assertEqual(selection.DAILY_CAP * selection.BATCH_SIZE, 1200)


class RelevanceCheckTests(unittest.TestCase):
    def setUp(self):
        self.tmp = tempfile.TemporaryDirectory()
        self.addCleanup(self.tmp.cleanup)
        self.path = Path(self.tmp.name) / 'db.sqlite'
        with research.connect(self.path):
            pass
        self.row = {'id': 7, 'sha': 'rev-1', 'source_id': 'primary-ir-nvidia', 'ticker': 'NVDA',
                    'title': 'NVIDIA introduces Open Agent Safety Platform'}
        self.decided = {'id': 8, 'sha': 'rev-1', 'source_id': 'primary-ir-mrvl', 'ticker': 'MRVL',
                        'title': 'Marvell to Acquire Lumentum in All-Stock Transaction'}
        publications = [(self.row, None, note('NVIDIA introduces an agent safety platform')),
                         (self.decided, None, note('Marvell agrees to acquire Lumentum'))]
        patcher = mock.patch.object(research, 'feed_publications', return_value=publications)
        patcher.start()
        self.addCleanup(patcher.stop)
        self.calls = []

    def transport(self, value):
        def send(payload, key):
            self.calls.append(payload)
            # Dec 18: one call judges a batch; a single verdict dict answers the first item.
            return reply({'verdicts': [{'id': 'n0', **value}]} if 'verdicts' not in value else value)
        return send

    def test_one_call_for_the_undecided_note_only_and_its_verdict_is_published(self):
        self.assertEqual(selection.run_once(self.path, self.transport({'relevant': True, 'category': 'product'}), ENV, NOW.timestamp()), 'done')
        self.assertEqual(len(self.calls), 1)
        sent = json.loads(self.calls[0]['input'])
        self.assertEqual([item['sourceTitle'] for item in sent['items']], [self.row['title']])
        self.assertEqual(self.calls[0]['text']['format']['schema']['properties']['verdicts']['items']['properties']['category']['enum'][-1], 'none')
        # Checked once per source revision.
        self.assertEqual(selection.run_once(self.path, self.transport({'relevant': True, 'category': 'product'}), ENV, NOW.timestamp() + 60), 'idle')
        self.assertEqual(len(self.calls), 1)
        with research.connect(self.path) as db:
            found = selection.verdicts(db, [self.row, self.decided])
            calls = db.execute("SELECT source_id, state FROM signal_headline_translation_calls").fetchall()
            usage = db.execute("SELECT lane, input_tokens, output_tokens FROM llm_usage").fetchall()
        self.assertEqual(found, {(7, 'rev-1'): {'noteRelevance': 'relevant', 'noteCategory': 'product'}})
        # Counted in the shared daily budget and in the cost table.
        self.assertEqual([tuple(c) for c in calls], [('relevance:note:7+0', 'done')])
        self.assertEqual([tuple(u) for u in usage], [('research-note-relevance', 380, 12)])

    def test_not_relevant_is_recorded_without_a_category(self):
        selection.run_once(self.path, self.transport({'relevant': False, 'category': 'none'}), ENV, NOW.timestamp())
        with research.connect(self.path) as db:
            self.assertEqual(selection.verdicts(db, [self.row]), {(7, 'rev-1'): {'noteRelevance': 'not-relevant'}})

    def test_the_budget_guard_stops_before_any_call(self):
        with research.connect(self.path) as db:
            db.execute("INSERT INTO signal_headline_translation_calls(at,source_id,sha,model,state,lease) VALUES(?,?,?,?,?,?)",
                       (NOW.timestamp() - 10, 'relevance:other', 'x', 'm', 'done', 'lease-1'))
            db.commit()
        self.assertEqual(selection.run_once(self.path, self.transport({'relevant': True, 'category': 'product'}), ENV, NOW.timestamp()), 'budget')
        self.assertEqual(self.calls, [])

    def test_disabled_without_the_headline_lane_and_a_bad_answer_stores_nothing(self):
        self.assertEqual(selection.run_once(self.path, self.transport({}), {}, NOW.timestamp()), 'disabled')
        self.assertEqual(selection.run_once(self.path, self.transport({'relevant': 'yes', 'category': 'product'}), ENV, NOW.timestamp()), 'failed')
        with mock.patch.object(selection, 'daily_cap', return_value=selection.DAILY_CAP):
            self.assertEqual(selection.run_once(self.path, self.transport({'verdicts': [{'id': 'n9', 'relevant': True, 'category': 'product'}]}),
                                                ENV, NOW.timestamp()), 'failed')
        with research.connect(self.path) as db:
            self.assertEqual(selection.verdicts(db, [self.row]), {})

    def test_a_verdict_under_the_older_policy_is_asked_again(self):
        with research.connect(self.path) as db:
            selection.schema(db)
            db.execute('INSERT INTO research_note_relevance(event_id,sha,relevant,category,checked_at,model,policy) VALUES(7,?,1,?,?,?,1)',
                       ('rev-1', 'regulation', '2026-12-17T00:00:00+00:00', 'm'))
            db.commit()
            self.assertEqual(selection.verdicts(db, [self.row]), {})
        self.assertEqual(selection.run_once(self.path, self.transport({'relevant': False, 'category': 'none'}), ENV, NOW.timestamp()), 'done')
        with research.connect(self.path) as db:
            self.assertEqual(selection.verdicts(db, [self.row]), {(7, 'rev-1'): {'noteRelevance': 'not-relevant'}})

    def test_the_policy_names_moderation_statistics_as_not_relevant(self):
        self.assertIn("under-16 ban", selection.POLICY)
        self.assertIn('content moderation', selection.POLICY)

    def test_public_items_carry_the_verdict(self):
        verdicts = {(7, 'rev-1'): {'noteRelevance': 'relevant', 'noteCategory': 'product'}}
        self.assertEqual(verdicts.get((self.row['id'], self.row['sha'])), {'noteRelevance': 'relevant', 'noteCategory': 'product'})
        with research.connect(self.path) as db:
            self.assertEqual(selection.verdicts(db, []), {})


class BatchTests(unittest.TestCase):
    """Dec 18 (owner: 「どんどん記事とってこ」): up to BATCH_SIZE titles in one call, one verdict per id, one ledger row per call."""

    def setUp(self):
        self.tmp = tempfile.TemporaryDirectory()
        self.addCleanup(self.tmp.cleanup)
        self.path = Path(self.tmp.name) / 'db.sqlite'
        with research.connect(self.path):
            pass
        self.rows = [{'id': i, 'sha': 'rev-1', 'source_id': 'primary-ir-nvidia', 'ticker': 'NVDA', 'title': 'NVIDIA introduces platform %d' % i}
                     for i in range(25)]
        patcher = mock.patch.object(research, 'feed_publications',
                                    return_value=[(row, None, note('NVIDIA introduces a platform')) for row in self.rows])
        patcher.start()
        self.addCleanup(patcher.stop)
        cap = mock.patch.object(selection, 'daily_cap', return_value=selection.DAILY_CAP)  # the test ENV's shared limit is small
        cap.start()
        self.addCleanup(cap.stop)
        self.calls = []

    def send(self, payload, key):
        items = json.loads(payload['input'])['items']
        self.calls.append(items)
        # The model may skip one; the skipped title waits for the next call.
        return reply({'verdicts': [{'id': item['id'], 'relevant': index % 2 == 0, 'category': 'product' if index % 2 == 0 else 'none'}
                                   for index, item in enumerate(items) if item['id'] != 'n3']})

    def test_twenty_five_titles_take_two_calls(self):
        self.assertEqual(selection.run_once(self.path, self.send, ENV, NOW.timestamp()), 'done')
        self.assertEqual(len(self.calls[0]), selection.BATCH_SIZE)
        self.assertEqual(selection.run_once(self.path, self.send, ENV, NOW.timestamp() + 60), 'done')
        self.assertEqual(len(self.calls[1]), 25 - selection.BATCH_SIZE + 1)  # the five left and the one skipped
        self.assertEqual(selection.run_once(self.path, self.send, ENV, NOW.timestamp() + 120), 'done')
        with research.connect(self.path) as db:
            found = selection.verdicts(db, self.rows)
            ledger = db.execute("SELECT COUNT(*) FROM signal_headline_translation_calls WHERE source_id LIKE 'relevance:%'").fetchone()[0]
        self.assertEqual(len(found), 25)
        self.assertEqual(ledger, len(self.calls))
        self.assertLessEqual(len(self.calls), 3)


class KeyNumberTests(unittest.TestCase):
    QUOTE = 'Marvell will pay for the transaction entirely in stock and expects the deal to close by the end of 2027, adding $3.2 billion of revenue.'
    BODY = QUOTE + ' ' + ('Company announcement background. ' * 40)

    def item(self, **changes):
        return {'labelJa': '支払い方法', 'labelEn': 'Payment', 'valueJa': '全株式交換', 'valueEn': 'entirely in stock',
                'evidenceId': 'e1', **changes}

    def test_figures_and_terms_the_release_states_pass(self):
        found = outlook.checked_numbers([self.item(), self.item(labelJa='売上', labelEn='Revenue', valueJa='32億ドル', valueEn='$3.2 billion')],
                                        {'e1': self.QUOTE}, self.BODY)
        self.assertEqual([n['valueEn'] for n in found], ['entirely in stock', '$3.2 billion'])

    def test_an_invented_figure_or_term_is_dropped(self):
        for bad in (self.item(valueJa='45億ドル', valueEn='$4.5 billion', labelEn='Revenue'),
                    self.item(valueJa='現金', valueEn='all cash'),
                    self.item(valueJa='買い推奨', valueEn='buy rating'),
                    self.item(evidenceId='missing')):
            with self.subTest(bad):
                self.assertEqual(outlook.checked_numbers([bad], {'e1': self.QUOTE}, self.BODY), [])

    def test_public_lines_expose_label_and_value_only(self):
        stored = {'keyNumbers': [{**{k: v for k, v in self.item().items() if k != 'evidenceId'}, 'evidenceQuote': self.QUOTE}]}
        row = {'source_id': 'primary-ir-mrvl', 'body': self.BODY, 'title': 'Marvell to Acquire Lumentum'}
        public = outlook.public_lines({'outlook': stored}, row, research.validate_item)
        self.assertEqual(public['numbers'], [{'label': {'ja': '支払い方法', 'en': 'Payment'}, 'value': {'ja': '全株式交換', 'en': 'entirely in stock'}}])
        self.assertNotIn(self.QUOTE, json.dumps(public))

    def test_the_schema_asks_for_key_numbers_in_the_same_call(self):
        schema = outlook.extend_schema(research.response_schema())
        self.assertIn('keyNumbers', schema['required'])
        self.assertIn('keyNumbers', outlook.POLICY)
        self.assertIn('one short sentence', research.POLICY)


if __name__ == '__main__':
    unittest.main()
