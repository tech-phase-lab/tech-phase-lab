"""Research Note articles written from the whole announcement (owner, Dec 6): the checks, the model call and what the feed serves."""
import copy
import json
from pathlib import Path
import sqlite3
import sys
import tempfile
import unittest
from unittest import mock

sys.path.insert(0, str(Path(__file__).resolve().parents[1] / 'scripts/research'))
import official_research as research
import research_note_article as article
from test_headline_translation import ENV as HEADLINE_ENV
from test_official_research import NOW

FIXTURES = Path(__file__).resolve().parent / 'fixtures/research-note-article'
BODY = (FIXTURES / 'googl-pqc-body.txt').read_text()
REPLY = json.loads((FIXTURES / 'googl-pqc-reply.json').read_text())
ENV = {**HEADLINE_ENV, 'RESEARCH_NOTE_ARTICLES_ENABLED': 'true'}
# The shown GOOGL note (production, Dec 3): the summary and its first fact said the same thing twice.
OLD_SUMMARY = 'グーグルは2015年から量子後暗号の早期導入を推進し、移行時期を2029年に前倒しし、NIST基準への迅速な対応を米政府と共に支援する。'
OLD_FACT = 'グーグルは2015年から量子後暗号の導入を推進している。'


def reply(value):
    return {'status': 'completed', 'usage': {'input_tokens': 900, 'output_tokens': 700, 'total_tokens': 1600},
            'output': [{'type': 'message', 'content': [{'type': 'output_text', 'text': json.dumps(value, ensure_ascii=False)}]}]}


def changed(**edits):
    value = copy.deepcopy(REPLY)
    for path, new in edits.items():
        target = value
        keys = path.split('__')
        for key in keys[:-1]:
            target = target[int(key)] if key.isdigit() else target[key]
        target[int(keys[-1]) if keys[-1].isdigit() else keys[-1]] = new
    return value


class ChecksTests(unittest.TestCase):
    def test_the_googl_post_quantum_article_passes_with_at_least_600_characters(self):
        written = article.validate(REPLY, BODY, 'GOOGL')
        self.assertGreaterEqual(article.article_length(written), 600)
        self.assertLessEqual(article.article_length(written), 900)
        self.assertEqual(len(article.ja_sentences(written['announced']['ja'])), 5)
        self.assertEqual([n['value']['ja'] for n in written['numbers']], ['2015年', '2029年'])
        self.assertEqual(len(written['why']['ja'].split('\n\n')), 3)
        self.assertIn('マイクロソフト（MSFT）', written['why']['ja'])
        # Only the app's three sections leave: no quotes, no related list.
        self.assertEqual(set(written), {'announced', 'numbers', 'why'})
        self.assertNotIn('quotes', json.dumps(written))

    def test_the_owners_repeated_sentence_is_caught(self):
        self.assertTrue(article.repeated([OLD_SUMMARY, OLD_FACT]))
        announced = REPLY['announced']['ja'] + OLD_FACT
        with self.assertRaisesRegex(ValueError, 'repeated'):
            article.validate(changed(announced__ja=announced.replace('グーグル自身は2015年からこの移行を推し進めてきたとし、自社の移行時期を2029年に前倒ししたと説明した。', 'グーグルは2015年から量子後暗号の早期導入を推進し、移行時期を2029年に前倒しした。')), BODY, 'GOOGL')

    def test_an_article_too_short_or_too_long_is_refused(self):
        short = changed(points__2__ja='次の発表で、移行がどこまで進んだかが示されるかを確認したい。対象の範囲はまだ書かれていない。')
        short['points'] = short['points'][:2]
        short['points'][1]['ja'] = '同じ声明にはマイクロソフト（MSFT）なども加わった。各社それぞれの移行時期は、本文には書かれていない。'
        with self.assertRaisesRegex(ValueError, 'length'):
            article.validate(short, BODY, 'GOOGL')

    def test_a_figure_the_text_does_not_state_is_refused(self):
        with self.assertRaisesRegex(ValueError, 'number-not-in-quote'):
            article.validate(changed(numbers__1__value={'ja': '2030年', 'en': '2030'}), BODY, 'GOOGL')
        with self.assertRaisesRegex(ValueError, 'number-not-in-text'):
            article.validate(changed(points__0__ja=REPLY['points'][0]['ja'].replace('業績への影響は', '費用は約5億ドルで、業績への影響は')), BODY, 'GOOGL')

    def test_a_quote_not_in_the_text_is_refused(self):
        with self.assertRaisesRegex(ValueError, 'unquoted'):
            article.validate(changed(points__1__quotes=['Google expects billions in new security revenue']), BODY, 'GOOGL')

    def test_empty_endings_are_refused(self):
        point = REPLY['points'][2]['ja'].replace('見ておきたい。', '注目される。')
        with self.assertRaisesRegex(ValueError, 'empty-phrase'):
            article.validate(changed(points__2__ja=point), BODY, 'GOOGL')
        self.assertTrue(article.EMPTY_JA.search('移行の加速が期待される。'))
        self.assertFalse(article.EMPTY_JA.search('移行時期を2029年に前倒しした。'))

    def test_a_ticker_for_a_company_the_text_does_not_name_is_refused(self):
        point = REPLY['points'][1]['ja'].replace('クラウドフレア（NET）', 'クラウドフレア（NET）、エヌビディア（NVDA）')
        with self.assertRaisesRegex(ValueError, 'unnamed-ticker'):
            article.validate(changed(points__1__ja=point, related=REPLY['related'] + [{'ticker': 'NVDA', 'name': 'NVIDIA'}]), BODY, 'GOOGL')
        # Abbreviations the text itself uses are not tickers.
        self.assertIn('（NIST）', REPLY['announced']['ja'])

    def test_a_thin_announcement_gets_no_article(self):
        with self.assertRaisesRegex(ValueError, 'thin'):
            article.validate({'publish': False, 'announced': {'ja': '', 'en': '', 'quotes': []}, 'numbers': [], 'points': [], 'related': []}, BODY, 'GOOGL')

    def test_sentence_counts(self):
        with self.assertRaisesRegex(ValueError, 'announced-sentences'):
            article.validate(changed(announced__ja='グーグルは米政府の指針を支持した。'), BODY, 'GOOGL')
        with self.assertRaisesRegex(ValueError, 'points-count'):
            article.validate(changed(points=REPLY['points'][:1]), BODY, 'GOOGL')


class GenerationTests(unittest.TestCase):
    def setUp(self):
        self.tmp = tempfile.TemporaryDirectory()
        self.addCleanup(self.tmp.cleanup)
        self.path = Path(self.tmp.name) / 'db.sqlite'
        with research.connect(self.path):
            pass
        self.sources = [{'id': 'ir-result-6984', 'ticker': 'GOOGL', 'url': 'https://blog.google/x', 'title': 'PQC', 'body': BODY}]
        patcher = mock.patch.object(article, 'note_sources', side_effect=lambda db, reference: self.sources)
        patcher.start()
        self.addCleanup(patcher.stop)
        self.calls = []

    def transport(self, *values):
        answers = list(values)

        def send(payload, key):
            self.calls.append(payload)
            return reply(answers.pop(0))
        return send

    def feed(self):
        with research.connect(self.path) as db:
            return article.public_view(db)

    def test_off_unless_enabled(self):
        self.assertEqual(article.run_once(self.path, self.transport(REPLY), HEADLINE_ENV, NOW.timestamp()), 'disabled')
        self.assertEqual(self.calls, [])

    def test_one_call_writes_the_article_from_the_full_text_and_the_feed_serves_it(self):
        self.assertEqual(article.run_once(self.path, self.transport(REPLY), ENV, NOW.timestamp()), 'ok')
        sent = json.loads(self.calls[0]['input'])
        self.assertEqual(sent['text'], BODY)  # the whole text, not a headline or a summary
        self.assertIn('Read the supplied text to the end', self.calls[0]['instructions'])
        self.assertIs(self.calls[0]['store'], False)
        [item] = self.feed()
        self.assertEqual(item['id'], 'ir-result-6984')
        self.assertGreaterEqual(article.article_length(item['article']), 600)
        # Once per text revision.
        self.assertEqual(article.run_once(self.path, self.transport(REPLY), ENV, NOW.timestamp() + 60), 'idle')
        self.assertEqual(len(self.calls), 1)
        with research.connect(self.path) as db:
            calls = db.execute('SELECT source_id,state FROM signal_headline_translation_calls').fetchall()
            usage = db.execute('SELECT lane FROM llm_usage').fetchall()
        self.assertEqual([tuple(c) for c in calls], [('note-article:ir-result-6984', 'done')])
        self.assertEqual([u[0] for u in usage], ['research-note-article'])

    def test_a_rejected_draft_is_retried_once_with_its_reason_then_dropped(self):
        bad = changed(points__2__ja=REPLY['points'][2]['ja'].replace('見ておきたい。', '注目される。'))
        self.assertEqual(article.run_once(self.path, self.transport(bad, REPLY), ENV, NOW.timestamp()), 'ok')
        self.assertIn('empty phrase', json.loads(self.calls[1]['input'])['previousAttemptRejected'])
        self.sources[0]['body'] = BODY + ' '
        self.calls.clear()
        self.assertEqual(article.run_once(self.path, self.transport(bad, bad), ENV, NOW.timestamp() + 86401), 'rejected')  # the next day's budget
        self.assertEqual(len(self.calls), 2)
        self.assertEqual(self.feed(), [])  # the newest text has no article: the note is not offered

    def test_thin_and_unread_announcements_are_not_offered(self):
        thin = {'publish': False, 'announced': {'ja': '', 'en': '', 'quotes': []}, 'numbers': [], 'points': [], 'related': []}
        self.assertEqual(article.run_once(self.path, self.transport(thin), ENV, NOW.timestamp()), 'thin')
        self.assertEqual(len(self.calls), 1)  # a thin answer is final
        self.sources = [{'id': 'nbis-q2-2026', 'ticker': 'NBIS', 'url': 'https://assets.nebius.com/x.pdf', 'title': 'Q2', 'body': None}]
        self.assertEqual(article.run_once(self.path, self.transport(REPLY), ENV, NOW.timestamp()), 'no-body')
        self.assertEqual(len(self.calls), 1)  # never written from a headline alone
        self.assertEqual(self.feed(), [])

    def test_the_budget_guard_stops_before_any_call(self):
        with research.connect(self.path) as db:
            for i in range(3):
                db.execute("INSERT INTO signal_headline_translation_calls(at,source_id,sha,model,state,lease) VALUES(?,?,?,?,?,?)",
                           (NOW.timestamp() - 10, f'other:{i}', 'x', 'm', 'done', f'lease-{i}'))
            db.commit()
        self.assertEqual(article.run_once(self.path, self.transport(REPLY), ENV, NOW.timestamp()), 'budget')
        self.assertEqual(self.calls, [])

    def test_the_one_off_rewrite_lists_without_calling_in_a_dry_run(self):
        self.sources.append({'id': 'nbis-q2-2026', 'ticker': 'NBIS', 'url': 'https://assets.nebius.com/x.pdf', 'title': 'Q2', 'body': None})
        self.assertEqual(article.rewrite_all(self.path, dry_run=True, env=ENV, transport=self.transport()), {'would-write': 1, 'no-body': 1})
        self.assertEqual(self.calls, [])
        self.assertEqual(self.feed(), [])
        counts = article.rewrite_all(self.path, env=ENV, transport=self.transport(REPLY))
        self.assertEqual(counts, {'ok': 1, 'no-body': 1, 'idle': 1})


class SourceTests(unittest.TestCase):
    def test_body_is_the_monitors_current_revision_of_the_url(self):
        db = sqlite3.connect(':memory:')
        db.execute('CREATE TABLE sources(url TEXT, sha256 TEXT)')
        db.execute('CREATE TABLE source_revisions(url TEXT, sha256 TEXT, extracted_text TEXT)')
        db.execute("INSERT INTO sources VALUES('https://a', 'new')")
        db.executemany('INSERT INTO source_revisions VALUES(?,?,?)', [('https://a', 'old', 'old text'), ('https://a', 'new', 'new text')])
        self.assertEqual(article.body_for_url(db, 'https://a'), 'new text')
        self.assertIsNone(article.body_for_url(db, 'https://b'))

    def test_the_hand_checked_records_are_listed_with_their_release(self):
        curated = json.loads(article.CURATED.read_text())
        self.assertEqual({c['id'] for c in curated}, {'nbis-palantir-2026-09-08', 'nbis-q2-2026', 'nbis-capacity-2026', 'nbis-q1-2026', 'mu-q3-2026', 'mu-q4-2026'})
        self.assertTrue(all(c['url'].startswith('https://') for c in curated))

    def test_the_news_feed_carries_the_articles_and_a_thread_writes_them(self):
        service = (Path(__file__).resolve().parents[1] / 'scripts/research/service.py').read_text()
        self.assertIn('"researchNotes": research_note_article.public_view(db)', service)
        self.assertIn('research_note_article.run_once(self.db_path)', service)
        self.assertIn('self.supervisor.start_all()', service)   # Dec 7: every registered thread starts from the registry


if __name__ == '__main__':
    unittest.main()
