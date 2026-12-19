"""Dec 19 (owner: 「とにかく記事を増やしてほしい」「内容のない記事を出しても意味ない」): why the Research Note stopped growing, and the fixes.

- The relevance lane held back for every listed headline still waiting for translation and never asked (production Dec 12-19: no
  research-note-relevance line; 59 of 61 in-window newsroom releases dropped at the rule/verdict step, the undecided ones never judged).
  It now keeps a tenth of the shared limit free instead, and says hourly what it sees while the budget holds it back.
- 5 of 9 newsroom drafts on Dec 18 failed the length check (600-950 characters). The limits are unchanged; the prompt asks for
  substantive parts (announced 300-400, three points of 100-170), the re-ask says how long each part was, and a second length
  rejection gets one more draft.
"""
import copy
from contextlib import redirect_stdout
import io
import json
from pathlib import Path
import sys
import tempfile
import unittest
from unittest import mock

sys.path.insert(0, str(Path(__file__).resolve().parents[1] / 'scripts/research'))
import official_research as research
import research_note_article as article
import research_note_selection as selection
from test_headline_translation import ENV as HEADLINE_ENV
from test_official_research import NOW
from test_research_note_article import MU_BODY, MU_REPLY, MU_TITLE, reply as article_reply
from test_research_note_selection import note, reply as relevance_reply

ENV = {**HEADLINE_ENV, 'OFFICIAL_HEADLINE_TRANSLATION_DAILY_LIMIT': '600', 'RESEARCH_NOTE_ARTICLES_ENABLED': 'true'}


def lines(output):
    return [json.loads(line) for line in output.getvalue().splitlines() if line.startswith('{')]


class RelevanceLaneTests(unittest.TestCase):
    def setUp(self):
        self.tmp = tempfile.TemporaryDirectory()
        self.addCleanup(self.tmp.cleanup)
        self.path = Path(self.tmp.name) / 'db.sqlite'
        with research.connect(self.path):
            pass
        self.row = {'id': 7, 'sha': 'rev-1', 'source_id': 'primary-ir-nvidia', 'ticker': 'NVDA', 'title': 'NVIDIA introduces Open Agent Safety Platform'}
        patcher = mock.patch.object(research, 'feed_publications', return_value=[(self.row, None, note('NVIDIA introduces a platform'))])
        patcher.start()
        self.addCleanup(patcher.stop)
        selection._last_status.update(at=None, state=None, line=None)
        self.addCleanup(selection._last_status.update, at=None, state=None, line=None)
        self.calls = []

    def send(self, payload, key):
        self.calls.append(payload)
        return relevance_reply({'verdicts': [{'id': 'n0', 'relevant': True, 'category': 'product'}]})

    def fill(self, count):
        with research.connect(self.path) as db:
            db.executemany("INSERT INTO signal_headline_translation_calls(at,source_id,sha,model,state,lease) VALUES(?,?,?,?,?,?)",
                           [(NOW.timestamp() - 10, f'headline-{i}', 'x', 'm', 'done', f'lease-{i}') for i in range(count)])
            db.commit()

    def test_waiting_headlines_no_longer_hold_the_lane_back(self):
        # Production: hundreds of listed headlines without their translation row kept used + pending over the limit every minute.
        self.fill(174)
        with mock.patch.object(selection.headline_translation, 'diagnostics', return_value={'pending': 500}):
            self.assertEqual(selection.run_once(self.path, self.send, ENV, NOW.timestamp()), 'done')
        self.assertEqual(len(self.calls), 1)

    def test_a_tenth_of_the_shared_limit_stays_for_the_headlines_and_the_lane_says_so(self):
        self.fill(540)
        output = io.StringIO()
        with redirect_stdout(output):
            self.assertEqual(selection.run_once(self.path, self.send, ENV, NOW.timestamp()), 'budget')
            first = selection.take_status()
            self.assertEqual(selection.run_once(self.path, self.send, ENV, NOW.timestamp() + 60), 'budget')
            self.assertIsNone(selection.take_status())  # once an hour, not once a minute
        self.assertEqual(self.calls, [])
        self.assertEqual(output.getvalue(), '')  # the monitor prints the line, run_once writes nothing (tests parse stdout)
        self.assertEqual(first, {'event': 'research-note-relevance-status', 'state': 'budget', 'waiting': 1, 'used': 540, 'own': 0,
                                 'cap': selection.DAILY_CAP, 'limit': 600})
        selection.run_once(self.path, self.send, ENV, NOW.timestamp() + 3601)
        self.assertEqual(selection.take_status()['state'], 'budget')

    def test_idle_stays_silent(self):
        with redirect_stdout(io.StringIO()):
            selection.run_once(self.path, self.send, ENV, NOW.timestamp())
        self.assertEqual(selection.run_once(self.path, self.send, ENV, NOW.timestamp() + 60), 'idle')
        self.assertIsNone(selection.take_status())


class LengthTests(unittest.TestCase):
    def setUp(self):
        self.tmp = tempfile.TemporaryDirectory()
        self.addCleanup(self.tmp.cleanup)
        self.path = Path(self.tmp.name) / 'db.sqlite'
        with research.connect(self.path):
            pass
        self.sources = [{'id': 'ir-release-3053', 'ticker': 'MU', 'url': 'https://investors.micron.com/x', 'title': MU_TITLE, 'body': MU_BODY}]
        patcher = mock.patch.object(article, 'note_sources', side_effect=lambda db, reference, **_: self.sources)
        patcher.start()
        self.addCleanup(patcher.stop)
        self.calls = []
        self.short = copy.deepcopy(MU_REPLY)
        self.short['points'] = self.short['points'][:2]

    def transport(self, *values):
        answers = list(values)

        def send(payload, key):
            self.calls.append(payload)
            return article_reply(answers.pop(0))
        return send

    def test_the_prompt_asks_for_substantive_parts_and_keeps_the_limits(self):
        self.assertIn('300 to 400 characters (at most 450)', article.POLICY)
        self.assertIn('each 100 to 170 Japanese characters', article.POLICY)
        self.assertIn('never with general remarks', article.POLICY)
        self.assertEqual((article.MIN_JA_CHARS, article.MAX_JA_CHARS), (600, 950))

    def test_a_second_length_rejection_gets_a_third_draft_told_what_each_part_lacked(self):
        output = io.StringIO()
        with redirect_stdout(output):
            self.assertEqual(article.run_once(self.path, self.transport(self.short, self.short, MU_REPLY), ENV, NOW.timestamp()), 'ok')
        self.assertEqual(len(self.calls), 3)
        feedback = json.loads(self.calls[2]['input'])['previousAttemptRejected']
        self.assertIn('announced had', feedback)
        self.assertIn('aim 3 paragraphs of 100-170 each', feedback)

    def test_three_short_drafts_are_rejected_and_the_length_is_logged(self):
        output = io.StringIO()
        with redirect_stdout(output):
            self.assertEqual(article.run_once(self.path, self.transport(self.short, self.short, self.short), ENV, NOW.timestamp()), 'rejected')
        self.assertEqual(len(self.calls), 3)
        [line] = [line for line in lines(output) if line['event'] == 'research-note-article']
        self.assertEqual((line['reason'], type(line['length'])), ('length', int))
        self.assertLess(line['length'], 600)

    def test_other_rejections_keep_two_calls(self):
        bad = copy.deepcopy(MU_REPLY)
        bad['points'][0]['ja'] = bad['points'][0]['ja'].rstrip('。') + 'が注目される。'
        with redirect_stdout(io.StringIO()):
            self.assertEqual(article.run_once(self.path, self.transport(bad, bad), ENV, NOW.timestamp()), 'rejected')
        self.assertEqual(len(self.calls), 2)


if __name__ == '__main__':
    unittest.main()
