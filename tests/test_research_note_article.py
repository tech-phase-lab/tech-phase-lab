"""Research Note articles written from the whole announcement (owner, Dec 6): the checks, the model call and what the feed serves."""
import copy
from contextlib import redirect_stdout
import io
from datetime import timedelta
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
        # Dec 8: the box is left out (the other is shown); with no box left the article is refused.
        written = article.validate(changed(numbers__1__value={'ja': '2030年', 'en': '2030'}), BODY, 'GOOGL')
        self.assertEqual([n['value']['en'] for n in written['numbers']], ['2015'])
        with self.assertRaisesRegex(ValueError, 'number-not-in-quote'):
            article.validate(changed(numbers=[changed(numbers__1__value={'ja': '2030年', 'en': '2030'})['numbers'][1]]), BODY, 'GOOGL')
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


class LaneVisibilityTests(GenerationTests):
    """Dec 14: production logged 59 attempts in seven days, every one rejected (number-not-in-text 28, number-not-in-quote 7,
    unquoted 7, 'invalid' 8, ...), and the lane's quiet answers were never logged. The figures that failed and the lane's state are now."""

    def test_a_number_rejection_logs_the_digits_that_failed_and_nothing_else(self):
        bad = changed(points__0__ja=REPLY['points'][0]['ja'].replace('業績への影響は', '費用は約7億ドルで、業績への影響は'))
        out = io.StringIO()
        with redirect_stdout(out):
            self.assertEqual(article.run_once(self.path, self.transport(bad, bad), ENV, NOW.timestamp()), 'rejected')
        line = json.loads(out.getvalue().strip().splitlines()[-1])
        self.assertEqual(line, {'event': 'research-note-article', 'note': 'ir-result-6984', 'state': 'rejected',
                                'reason': 'number-not-in-text', 'figures': ['7']})

    def test_known_check_codes_are_logged_by_name_not_as_invalid(self):
        short = changed(points__0__ja='短い。')
        out = io.StringIO()
        with redirect_stdout(out):
            article.run_once(self.path, self.transport(short, short), ENV, NOW.timestamp())
        self.assertEqual(json.loads(out.getvalue().strip().splitlines()[-1])['reason'], 'point-too-short')

    def test_the_hourly_status_counts_candidates_results_and_budget(self):
        self.sources.append({'id': 'nbis-q2-2026', 'ticker': 'NBIS', 'url': 'https://assets.nebius.com/x.pdf', 'title': 'Q2', 'body': None})
        first = article.status(self.path, ENV, NOW.timestamp())
        self.assertEqual({k: first[k] for k in ('event', 'enabled', 'candidates', 'pending', 'withoutBody', 'states', 'served', 'calls24h')},
                         {'event': 'research-note-article-status', 'enabled': True, 'candidates': 2, 'pending': 2, 'withoutBody': 1,
                          'states': {}, 'served': 0, 'calls24h': 0})
        self.assertFalse(first['budgetReached'])
        with redirect_stdout(io.StringIO()):
            article.run_once(self.path, self.transport(REPLY), ENV, NOW.timestamp())
        after = article.status(self.path, ENV, NOW.timestamp() + 1)
        self.assertEqual((after['pending'], after['states'], after['served'], after['calls24h']), (1, {'ok': 1}, 1, 1))
        self.assertFalse(article.status(self.path, HEADLINE_ENV, NOW.timestamp())['enabled'])

    def test_drafts_rejected_under_checks_2_are_written_again_once(self):
        with research.connect(self.path) as db:
            article.schema(db)
            db.execute("INSERT INTO research_note_articles(note_id,source_sha,state,article,reason,checked_at,model,checks) VALUES(?,?,?,?,?,?,?,?)",
                       ('ir-result-6984', article.source_sha(self.sources[0]), 'rejected', None, 'number-not-in-text', '2026-12-12T12:48:06+00:00', 'm', 2))
            db.commit()
        with redirect_stdout(io.StringIO()):
            self.assertEqual(article.run_once(self.path, self.transport(REPLY), ENV, NOW.timestamp()), 'ok')


    def test_drafts_rejected_under_checks_3_are_written_again_once_within_the_cap(self):
        # Dec 15: CHECKS 4. The drafts rejected since #1443 (checks 3) get one more attempt; the daily cap is unchanged.
        self.assertEqual(article.CHECKS, 4)
        with research.connect(self.path) as db:
            article.schema(db)
            db.execute("INSERT INTO research_note_articles(note_id,source_sha,state,article,reason,checked_at,model,checks) VALUES(?,?,?,?,?,?,?,?)",
                       ('ir-result-6984', article.source_sha(self.sources[0]), 'rejected', None, 'number-not-in-text', '2026-12-14T17:31:17+00:00', 'm', 3))
            db.commit()
        with redirect_stdout(io.StringIO()):
            self.assertEqual(article.run_once(self.path, self.transport(REPLY), ENV, NOW.timestamp()), 'ok')
            self.assertEqual(article.run_once(self.path, self.transport(REPLY), ENV, NOW.timestamp() + 1), 'idle')
        self.assertEqual(len(self.calls), 1)

    def test_the_daily_cap_is_200_and_never_more_than_half_the_shared_limit(self):
        # Dec 15 (launch): 45 announcements waited behind a cap of 60 while the shared limit (600) had 496 calls left.
        self.assertEqual(article.daily_cap(600), 200)
        self.assertEqual(article.daily_cap(300), 150)
        self.assertEqual(article.daily_cap(2), 2)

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
        self.assertIn('"researchNotes": research_note_article.fitted(payload, research_note_article.public_view(db))', service)
        self.assertIn('research_note_article.run_once(self.db_path)', service)
        self.assertIn('self.supervisor.start_all()', service)   # Dec 7: every registered thread starts from the registry



class VarietyTests(unittest.TestCase):
    """Dec 8 (owner: 「いろいろな記事から選べるぐらいにして」): 41 of 42 drafts failed, 34 on a quote that differed by a character."""

    def test_a_quote_is_compared_word_for_word(self):
        key = article.word_key('Acme\u2122 today announced the NVIDIA\u00a0H200 \u201cAI factory\u201d \u2014 its largest manu-\nfacturing site ever.')
        self.assertTrue(article.quoted('ACME today announced the NVIDIA H200 "AI factory" - its largest manufacturing site ever', key))
        self.assertTrue(article.quoted("Acme today announced the NVIDIA H200 ... its largest manufacturing site ever.", key))
        self.assertFalse(article.quoted('Acme today announced the NVIDIA H100', key))  # a different word
        self.assertFalse(article.quoted('Acme today announced ... record profits', key))  # one part is not in the text
        self.assertFalse(article.quoted('アクメは本日発表した', key))  # translated
        self.assertFalse(article.quoted('Acme today', key))  # too short to show anything

    def test_one_stray_quote_or_figure_no_longer_sinks_the_article(self):
        value = changed(points__1__quotes=REPLY['points'][1]['quotes'] + ['Google expects billions in new security revenue'])
        value['numbers'] = value['numbers'] + [{'label': {'ja': '投資額', 'en': 'Investment'}, 'value': {'ja': '50億ドル', 'en': '$5 billion'},
                                               'quote': 'Google will invest $5 billion in the transition'}]
        written = article.validate(value, BODY, 'GOOGL')
        self.assertEqual([n['value']['en'] for n in written['numbers']], ['2015', '2029'])  # the unverified box is left out
        # A section with no quote in the text, or no figure box left, is still refused, with what failed.
        with self.assertRaises(article.Rejected) as caught:
            article.validate(changed(points__1__quotes=['Google expects billions in new security revenue']), BODY, 'GOOGL')
        self.assertEqual(str(caught.exception), 'unquoted')
        self.assertIn('Google expects billions in new security revenue', caught.exception.detail)
        with self.assertRaisesRegex(ValueError, 'number-not-in-quote'):
            article.validate(changed(numbers=[{**REPLY['numbers'][0], 'value': {'ja': '2030年', 'en': '2030'}}]), BODY, 'GOOGL')


class JapaneseNumberTests(unittest.TestCase):
    """Dec 14 (owner: 「記事が1つしかない」): a correct Japanese rendering of a stated date, count or amount is not refused."""

    def test_dates_counts_and_japanese_amounts_count_as_stated(self):
        text = 'On December 8, 2026 the company agreed a $1.5 billion contract over three years, starting in the third quarter; $250 million upfront.'
        found = article.stated_numbers(text)
        for figure in ('12', '8', '2026', '15', '3', '2.5', '250'):
            self.assertIn(figure, found)
        self.assertIn('1', article.stated_numbers('a $1.2 trillion plan'))
        self.assertIn('2000', article.stated_numbers('a $1.2 trillion plan'))
        self.assertEqual(article.numbers_in('１２月８日'), {'12', '8'})

    def test_words_that_only_look_like_months_add_nothing(self):
        self.assertNotIn('3', article.stated_numbers('Marketing grew and the market may change.'))
        self.assertNotIn('5', article.stated_numbers('Marketing grew and the market may change.'))
        self.assertIn('5', article.stated_numbers('Starting May 1 the plan begins.'))

    def test_a_japanese_date_and_amount_in_the_copy_pass_but_an_unstated_figure_is_still_refused(self):
        body = BODY + ' The program was announced on December 8, 2026 with a $1.5 billion budget.'
        point = REPLY['points'][0]['ja'].replace('業績への影響は', '12月8日に示された予算は15億ドルで、業績への影響は')
        article.validate(changed(points__0__ja=point), body, 'GOOGL')
        with self.assertRaisesRegex(ValueError, 'number-not-in-text'):
            article.validate(changed(points__0__ja=REPLY['points'][0]['ja'].replace('業績への影響は', '費用は約7億ドルで、業績への影響は')), body, 'GOOGL')


class ValueNumberTests(unittest.TestCase):
    """Dec 15: production rejections (number-not-in-text with 563, 5500 / 9310, 30 and 1; number-not-in-quote) that were faithful
    renderings of a stated amount, count or idiom. Each passes now; the same copy with a rounded or invented figure is still refused."""

    def check(self, source, faithful, invented):
        facts = article.stated_facts(source)
        self.assertEqual(article.unstated(faithful, facts), [], faithful)
        self.assertNotEqual(article.unstated(invented, facts), [], invented)

    def test_japanese_composite_amounts_equal_to_the_stated_amount(self):
        self.check('Revenue was $563 million.', '売上高は5億6300万ドル。', '売上高は5億6500万ドル。')
        self.check('Revenue was $931 million.', '売上高は9億3100万ドル。', '売上高は9億ドル。')
        self.check('Revenue was $562.7 million.', '売上高は5億6270万ドル。', '売上高は5億6300万ドル。')

    def test_a_decimal_with_trailing_zeros_is_the_same_figure(self):
        self.check('Revenue was $563.0 million.', '売上高は563百万ドル。', '売上高は564百万ドル。')

    def test_million_written_mn_or_mln(self):
        self.check('Bookings of $55mn and backlog of $93.1 mln.', '受注は5500万ドル、受注残は9310万ドル。', '受注は5600万ドル、受注残は9310万ドル。')
        self.assertEqual(article.unstated('5500億ドル', article.stated_facts('a $5.5 billion plan')), ['5500'])

    def test_plain_large_numbers_in_man_and_oku(self):
        self.check('It shipped 300,000 units and 3,000,000,000 chips.', '30万台と30億個を出荷した。', '40万台と30億個を出荷した。')
        self.check('It hired 440 thousand people.', 'It hired 440,000 people.', 'It hired 450,000 people.')
        self.check('A $5.5 billion plan.', 'A $5,500 million plan.', 'A $5,600 million plan.')

    def test_counted_words_past_twelve(self):
        self.check('A thirty-day trial across twenty-five sites.', '30日間の試験を25拠点で行う。', '30日間の試験を26拠点で行う。')
        self.check('A trial of thirty days.', '30日間の試験。', '31日間の試験。')

    def test_the_one_of_per_share_and_a_year(self):
        self.check('EPS of $1.23 per diluted share.', '1株当たり利益は1.23ドル。', '1株当たり利益は1.32ドル。')
        self.check('The license runs for a year.', '契約期間は1年間。', '契約期間は2年間。')
        # The 1 of a date or of an amount is not an idiom: it must be stated.
        self.assertEqual(article.unstated('12月1日に1億ドル', article.stated_facts('paid daily, per share, for a year')), ['1', '12'])
        self.assertEqual(article.unstated('1株当たり', article.stated_facts('The company has shares.')), ['1'])

    def test_a_figure_box_with_a_japanese_amount_matches_its_quote(self):
        body = BODY + ' Google will invest $563 million in the migration.'
        boxes = [{'label': {'ja': '移行への投資額', 'en': 'Migration investment'}, 'value': {'ja': '5億6300万ドル', 'en': '$563 million'},
                  'quote': 'Google will invest $563 million in the migration.'}]
        self.assertEqual(article.validate(changed(numbers=boxes), body, 'GOOGL')['numbers'][0]['value']['ja'], '5億6300万ドル')
        boxes[0]['value'] = {'ja': '5億7300万ドル', 'en': '$573 million'}
        with self.assertRaisesRegex(ValueError, 'number-not-in-quote'):
            article.validate(changed(numbers=boxes), body, 'GOOGL')

    def test_in_the_article_a_faithful_amount_passes_and_an_invented_one_is_refused(self):
        body = BODY + ' Google will invest $563 million in the migration.'
        point = REPLY['points'][0]['ja'].replace('業績への影響は', '移行への投資額は5億6300万ドルで、業績への影響は')
        article.validate(changed(points__0__ja=point), body, 'GOOGL')
        with self.assertRaisesRegex(ValueError, 'number-not-in-text'):
            article.validate(changed(points__0__ja=point.replace('5億6300万', '6億6300万')), body, 'GOOGL')


class SentenceAndFeedbackTests(unittest.TestCase):
    def test_a_stop_inside_brackets_does_not_end_the_sentence(self):
        self.assertEqual(article.ja_sentences('同社は「量子後暗号を提供する。」と述べた。移行は2029年までに行う。'),
                         ['同社は「量子後暗号を提供する。」と述べた。', '移行は2029年までに行う。'])
        self.assertEqual(len(article.ja_sentences('一つ目。二つ目！三つ目？')), 3)

    def test_the_retry_is_told_which_text_was_too_long_or_repeated(self):
        with self.assertRaisesRegex(ValueError, 'copy-bounds') as caught:
            article.validate(changed(points__1__ja='あ' * 261), BODY, 'GOOGL')
        self.assertEqual(caught.exception.detail, 'Point 2 ja had 261 characters; the limit is 260.')
        announced = REPLY['announced']['ja'] + OLD_FACT
        with self.assertRaisesRegex(ValueError, 'repeated') as caught:
            article.validate(changed(announced__ja=announced.replace('グーグル自身は2015年からこの移行を推し進めてきたとし、自社の移行時期を2029年に前倒ししたと説明した。', 'グーグルは2015年から量子後暗号の早期導入を推進し、移行時期を2029年に前倒しした。')), BODY, 'GOOGL')
        self.assertIn('量子後暗号の導入を推進している', caught.exception.detail)


class VarietyGenerationTests(GenerationTests):
    def test_the_retry_names_the_quote_that_failed(self):
        bad = changed(points__1__quotes=['Google expects billions in new security revenue'])
        self.assertEqual(article.run_once(self.path, self.transport(bad, REPLY), ENV, NOW.timestamp()), 'ok')
        self.assertIn('Google expects billions in new security revenue', json.loads(self.calls[1]['input'])['previousAttemptRejected'])

    def test_drafts_rejected_under_the_older_checks_are_written_again_once(self):
        with research.connect(self.path) as db:
            article.schema(db)
            db.execute("INSERT INTO research_note_articles(note_id,source_sha,state,article,reason,checked_at,model) VALUES(?,?,?,?,?,?,?)",
                       ('ir-result-6984', article.source_sha(self.sources[0]), 'rejected', None, 'unquoted', '2026-12-06T12:13:35+00:00', 'm'))
            db.commit()
        bad = changed(points__1__quotes=['Google expects billions in new security revenue'])
        self.assertEqual(article.run_once(self.path, self.transport(bad, bad), ENV, NOW.timestamp()), 'rejected')
        self.assertEqual(len(self.calls), 2)
        # Rejected under the current checks: final for this text.
        self.assertEqual(article.run_once(self.path, self.transport(REPLY), ENV, NOW.timestamp() + 86401), 'idle')
        self.assertEqual(len(self.calls), 2)

    def test_each_article_carries_its_announcements_details(self):
        meta = {'ticker': 'GOOGL', 'kind': 'product', 'category': 'regulation', 'title': {'ja': '量子後暗号', 'en': 'Post-quantum'},
                'summary': None, 'url': 'https://blog.google/x', 'sourceTitle': 'PQC', 'publisher': 'GOOGL IR', 'publishedOn': '2026-12-03',
                'dateBasis': 'publication'}
        self.assertEqual(article.run_once(self.path, self.transport(REPLY), ENV, NOW.timestamp()), 'ok')
        [item] = self.feed()
        self.assertNotIn('event', item)  # written before it had details
        self.sources[0]['meta'] = meta
        self.assertEqual(article.run_once(self.path, self.transport(), ENV, NOW.timestamp() + 60), 'idle')  # details added, no call
        [item] = self.feed()
        self.assertEqual(item['event'], {k: v for k, v in meta.items() if v is not None})
        self.assertEqual(len(self.calls), 1)

    def test_the_news_copy_keeps_only_what_fits(self):
        items = [{'id': f'ir-result-{i}', 'article': {'announced': {'ja': 'あ' * 500, 'en': 'a' * 900}}} for i in range(200)]
        kept = article.fitted({'officialUpdates': []}, items)
        self.assertLess(len(kept), 200)
        self.assertLessEqual(len(json.dumps({'officialUpdates': [], 'researchNotes': kept}, ensure_ascii=False, separators=(',', ':')).encode()),
                             article.NEWS_BYTES)
        self.assertEqual(kept, items[:len(kept)])


class OlderReleaseTests(unittest.TestCase):
    """The company's releases older than the news feed's seven days are written too (NOTE_WINDOW_DAYS)."""

    def setUp(self):
        import test_official_research as fixture
        self.fixture = fixture
        self.tmp = tempfile.TemporaryDirectory()
        self.addCleanup(self.tmp.cleanup)
        self.path = Path(self.tmp.name) / 'db.sqlite'
        with research.connect(self.path) as db:
            db.execute('INSERT INTO sources(url,ticker,title,published_on,discovered_at,sha256) VALUES(?,?,?,?,?,?)',
                       (fixture.URL, 'NBIS', fixture.TITLE, '2026-10-01', NOW.isoformat(), 'body-v1'))
            db.execute('INSERT INTO release_events(url,ticker,detected_at) VALUES(?,?,?)', (fixture.URL, 'NBIS', NOW.isoformat()))
            db.execute('INSERT INTO source_revisions(url,sha256,observed_at,extracted_text,extracted_chars) VALUES(?,?,?,?,?)',
                       (fixture.URL, 'body-v1', NOW.isoformat(), fixture.BODY, len(fixture.BODY)))
        self.assertEqual(research.run_once(self.path, fixture.response, HEADLINE_ENV, NOW.timestamp()), 'done')

    def sources(self, days):
        with research.connect(self.path) as db:
            return article.note_sources(db, NOW + timedelta(days=days))

    def test_a_release_stays_a_source_for_thirty_days_with_its_details(self):
        [fresh] = [s for s in self.sources(0) if s['id'].startswith('ir-result-')]
        self.assertEqual(fresh['meta']['category'], 'acquisition')
        self.assertEqual(fresh['meta']['url'], self.fixture.URL)
        self.assertEqual(fresh['meta']['title']['en'], 'Nebius acquires Inferize')
        self.assertEqual(fresh['body'], self.fixture.BODY)
        with research.connect(self.path) as db:
            self.assertEqual(research.feed_publications(db, NOW + timedelta(days=10)), [])  # the news feed's window has passed
        [older] = [s for s in self.sources(10) if s['id'].startswith('ir-result-')]
        self.assertEqual(older, fresh)
        self.assertEqual([s for s in self.sources(31) if s['id'].startswith('ir-result-')], [])


if __name__ == '__main__':
    unittest.main()


class LaneThreadTests(unittest.TestCase):
    """Dec 14: SQLITE_BUSY at start-up (migrations, backups) was reported as the lane failing; it is waited out and tried again."""

    def run_lane(self, error):
        import service
        app = service.AutomaticMonitor.__new__(service.AutomaticMonitor)
        app.db_path = Path(tempfile.mkdtemp()) / 'never-opened.sqlite'
        app.stop_event = mock.Mock()
        app.stop_event.is_set.side_effect = [False, True]
        out = io.StringIO()
        with mock.patch.object(service.research_note_article, 'status', return_value={'event': 'research-note-article-status'}), \
                mock.patch.object(service.research_note_article, 'run_once', side_effect=error), redirect_stdout(out):
            app.run_note_articles()
        return out.getvalue(), app.stop_event.wait.call_args.args[0]

    def test_a_busy_database_is_retried_soon_and_the_status_line_is_logged(self):
        output, wait = self.run_lane(sqlite3.OperationalError('database is locked'))
        self.assertIn('"event": "research-note-article-status"', output)
        self.assertIn('"event": "research-note-article-busy"', output)
        self.assertNotIn('research-note-article-unavailable', output)
        self.assertEqual(wait, 15)

    def test_another_failure_is_logged_by_type_only(self):
        output, wait = self.run_lane(RuntimeError('private text'))
        self.assertIn('"lane":"research-note-article-unavailable"', output)
        self.assertNotIn('private text', output)
        self.assertEqual(wait, 60)
