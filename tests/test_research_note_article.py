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
        patcher = mock.patch.object(article, 'note_sources', side_effect=lambda db, reference, **_: self.sources)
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
        self.assertEqual(line, {'event': 'research-note-article', 'note': 'ir-result-6984', 'ticker': 'GOOGL', 'state': 'rejected',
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



ORCL_RELEASE = ('AUSTIN, Texas, December 16, 2026 -- Oracle today announced a multi-year agreement with OpenAI to deliver additional AI data '
                'center capacity. ' * 40)


class Dec19OfficialReleaseTests(unittest.TestCase):
    """Dec 19 (owner: 「会社の公式発表（22銘柄以外も）」「決算は要らない」)."""

    def setUp(self):
        self.tmp = tempfile.TemporaryDirectory()
        self.addCleanup(self.tmp.cleanup)
        self.path = Path(self.tmp.name) / 'db.sqlite'
        self.reference = article.datetime(2026, 12, 19, 6, tzinfo=article.timezone.utc)

    def add(self, db, ticker, url, title, body=ORCL_RELEASE, published_on='2026-12-16', status='new'):
        db.execute('INSERT INTO sources(url,ticker,title,published_on,discovered_at,sha256,status) VALUES(?,?,?,?,?,?,?)',
                   (url, ticker, title, published_on, '2026-12-16T21:00:00+00:00', 'sha-' + url[-12:], status))
        db.execute('INSERT INTO release_events(url,ticker,detected_at) VALUES(?,?,?)', (url, ticker, '2026-12-16T21:00:00+00:00'))
        db.execute('INSERT INTO source_revisions(url,sha256,observed_at,extracted_text,extracted_chars) VALUES(?,?,?,?,?)',
                   (url, 'sha-' + url[-12:], '2026-12-16T21:00:00+00:00', body, len(body)))

    def test_releases_of_the_other_collected_companies_are_sources_but_earnings_and_consumer_posts_are_not(self):
        with research.connect(self.path) as db:
            self.add(db, 'ORCL', 'https://www.oracle.com/news/announcement/oracle-openai-capacity-2026-12-16/',
                     'Oracle and OpenAI sign multi-year agreement for AI data center capacity')
            self.add(db, 'ORCL', 'https://www.oracle.com/news/announcement/q2-fiscal-2027-results-2026-12-14/',
                     'Oracle Announces Fiscal 2027 Second Quarter Financial Results')
            self.add(db, 'AAPL', 'https://www.apple.com/newsroom/2026/12/holiday-gift-guide/', 'The best holiday gift ideas with Apple')
            self.add(db, 'AAPL', 'https://www.apple.com/newsroom/2026/12/apple-design-awards/', 'Apple announces the 2026 Apple Design Awards winners')
            self.add(db, 'ORCL', 'https://www.oracle.com/news/announcement/old-release-2026-10-01/',
                     'Oracle signs definitive agreement with a utility', published_on='2026-10-01')
            self.add(db, 'ORCL', 'https://www.sec.gov/Archives/edgar/data/1341439/x/orcl-ex99_1.htm', 'Oracle signs definitive agreement')
            # A company of the 22 reaches the Research Note through its issuer note, not this path.
            self.add(db, 'MU', 'https://investors.micron.com/news-releases/news-release-details/micron-new-fab',
                     'Micron breaks ground on new fab')
            found = article.collected_releases(db, self.reference)
        self.assertEqual([(s['ticker'], s['title'], s['meta']['category'], s['meta']['kind']) for s in found],
                         [('ORCL', 'Oracle and OpenAI sign multi-year agreement for AI data center capacity', 'partnership', 'partnership')])
        [source] = found
        self.assertRegex(source['id'], r'^ir-release-\d+$')
        self.assertIsNone(source['meta']['title'])  # the headline comes with the article
        self.assertEqual(source['meta']['publisher'], 'Oracle IR')
        self.assertEqual(source['meta']['publishedOn'], '2026-12-16')

    def test_the_companies_covered(self):
        import monitor
        own = sorted(t for t, p in monitor.PROVIDERS.items() if p.get('scope') == 'earnings')
        self.assertEqual(len(monitor.PROVIDERS), 65)  # Dec 18: 50 and the 11 Research Note-only companies (scope "notes"); Dec 19: Anthropic, OpenAI, FRB, Treasury
        self.assertIn('ORCL', own)
        self.assertNotIn('MU', own)

    def test_earnings_notes_are_decided_from_the_stored_data(self):
        self.assertTrue(article.is_earnings('ir-flash-151899328188211', None))
        self.assertTrue(article.is_earnings('ir-monthly-77', None))
        self.assertTrue(article.is_earnings('mu-q4-2026', None))
        self.assertFalse(article.is_earnings('nbis-capacity-2026', None))
        self.assertTrue(article.is_earnings('ir-result-1', json.dumps({'kind': 'earnings', 'category': 'earnings'})))
        self.assertTrue(article.is_earnings('ir-result-2', {'kind': 'product', 'category': 'earnings'}))  # a guidance update
        self.assertFalse(article.is_earnings('ir-result-3', {'kind': 'partnership', 'category': 'partnership'}))
        self.assertFalse(article.is_earnings('ir-release-4', None))

    def test_issuer_results_tables_and_curated_earnings_are_no_longer_sources(self):
        with research.connect(self.path) as db:
            import issuer_result_flash
            issuer_result_flash.schema(db)
            db.execute('INSERT INTO issuer_result_publications VALUES(?,?,?,?,?,?,?,?,?)',
                       ('k', 'MU', 'https://www.sec.gov/x', 'Q1 FY2027', json.dumps({'researchId': 'ir-flash-1', 'titleEn': 'MU'}),
                        '2026-12-17T21:00:00+00:00', '2026-12-17T21:00:00+00:00', 1, 'v'))
            ids = [s['id'] for s in article.note_sources(db, self.reference)]
        self.assertNotIn('ir-flash-1', ids)
        self.assertEqual([i for i in ids if not i.startswith(('ir-result-', 'ir-release-'))], ['nbis-palantir-2026-09-08', 'nbis-capacity-2026'])

    def test_earnings_articles_leave_the_offered_list_but_stay_readable_once_saved(self):
        with research.connect(self.path) as db:
            article.schema(db)
            for note_id, meta in (('ir-flash-9', {'kind': 'earnings', 'category': 'earnings'}), ('ir-result-8', {'kind': 'earnings', 'category': 'earnings'}),
                                  ('ir-release-7', {'kind': 'partnership', 'category': 'partnership'})):
                event = {'ticker': 'ORCL', 'title': {'ja': '見出し', 'en': 'Headline'}, 'url': 'https://www.oracle.com/news/x', 'publishedOn': '2026-12-16',
                         **meta}
                db.execute('INSERT INTO research_note_articles(note_id,source_sha,state,article,reason,checked_at,model,checks,meta) VALUES(?,?,?,?,?,?,?,?,?)',
                           (note_id, 's', 'ok', json.dumps({'announced': {'ja': 'a', 'en': 'a'}}), None, '2026-12-18T00:00:00+00:00', 'm', article.CHECKS,
                            json.dumps(event)))
            db.commit()
            self.assertEqual([i['id'] for i in article.public_view(db)], ['ir-release-7'])
            self.assertEqual(sorted(i['id'] for i in article.saved_only_view(db)), ['ir-flash-9', 'ir-result-8'])
        service = (Path(__file__).resolve().parents[1] / 'scripts/research/service.py').read_text()
        self.assertIn('"savedOnly": saved_only', service)

    def test_a_release_without_an_issuer_note_gets_the_checked_headline_as_its_title(self):
        reply = copy.deepcopy(REPLY)
        reply['headline'] = {'ja': 'グーグル、米政府の量子後暗号移行指針を支持', 'en': "Google backs the U.S. guidance on moving to post-quantum cryptography"}
        written = article.validate(reply, BODY, 'GOOGL', needs_headline=True)
        self.assertEqual(written['headline']['ja'], 'グーグル、米政府の量子後暗号移行指針を支持')
        self.assertNotIn('headline', article.validate(reply, BODY, 'GOOGL'))
        reply['headline']['ja'] = 'グーグル、2031年までに移行'  # a year the text does not state
        with self.assertRaisesRegex(ValueError, 'number-not-in-text'):
            article.validate(reply, BODY, 'GOOGL', needs_headline=True)
        self.assertIn('headline', article.response_schema()['required'])



class Dec19CollectedDiagnosisTests(Dec19OfficialReleaseTests):
    """Dec 19 (#1561 live, no ir-release note): an undecided newsroom title was dropped. It now waits for the relevance lane's verdict,
    and each run logs every company's count at each step."""

    def test_an_undecided_title_waits_for_the_relevance_verdict_and_each_stage_is_counted(self):
        import research_note_selection as selection
        with research.connect(self.path) as db:
            self.add(db, 'META', 'https://about.fb.com/news/2026/12/meta-llama-enterprise/', 'Introducing Llama for enterprises')
            self.add(db, 'META', 'https://about.fb.com/news/2026/12/holiday-gift-guide/', 'Our holiday gift guide for families')
            stats, waiting = {}, []
            self.assertEqual(article.collected_releases(db, self.reference, stats, waiting), [])
            self.assertEqual([w['title'] for w in waiting], ['Introducing Llama for enterprises'])
            self.assertEqual(stats['META'], {'rows': 2, 'afterUrl': 2, 'afterTitle': 2, 'afterBody': 2, 'afterWindow': 2, 'afterRule': 0})
            self.assertEqual(stats['ORCL']['rows'], 0)
            selection.release_schema(db)
            db.execute('INSERT INTO research_note_release_relevance(release_id,sha,relevant,category,checked_at,model,policy) VALUES(?,?,?,?,?,?,?)',
                       (waiting[0]['id'], waiting[0]['sha'], 1, 'product', '2026-12-19T06:00:00+00:00', 'm', selection.POLICY_VERSION))
            stats, waiting = {}, []
            [found] = article.collected_releases(db, self.reference, stats, waiting)
        self.assertEqual((found['meta']['category'], waiting, stats['META']['afterRule']), ('product', [], 1))

    def test_the_relevance_lane_judges_a_waiting_release(self):
        import research_note_selection as selection
        with research.connect(self.path) as db:
            self.add(db, 'META', 'https://about.fb.com/news/2026/12/meta-llama-enterprise/', 'Introducing Llama for enterprises')
        sent = []

        def transport(payload, key):
            sent.append(json.loads(payload['input']))
            return reply({'verdicts': [{'id': 'n0', 'relevant': True, 'category': 'product'}]})
        self.assertEqual(selection.run_once(self.path, transport, HEADLINE_ENV, self.reference.timestamp()), 'done')
        self.assertEqual(sent[0]['items'][0]['sourceTitle'], 'Introducing Llama for enterprises')
        with research.connect(self.path) as db:
            [found] = article.collected_releases(db, self.reference)
            self.assertEqual(found['meta']['category'], 'product')
        self.assertEqual(selection.run_once(self.path, transport, HEADLINE_ENV, self.reference.timestamp() + 60), 'idle')
        self.assertEqual(len(sent), 1)

    def test_each_writer_run_logs_the_counts(self):
        with research.connect(self.path) as db:
            self.add(db, 'META', 'https://about.fb.com/news/2026/12/meta-llama-enterprise/', 'Introducing Llama for enterprises')
        out = io.StringIO()
        with redirect_stdout(out):
            article.run_once(self.path, lambda payload, key: None, ENV, self.reference.timestamp())
        lines = [json.loads(line) for line in out.getvalue().splitlines() if line.startswith('{')]
        [line] = [l for l in lines if l.get('event') == 'research-note-collected']
        self.assertEqual(line['perTicker']['META']['afterWindow'], 1)


class Dec18ThroughputTests(Dec19OfficialReleaseTests):
    """Dec 18 (owner: 「どんどん記事とってこ」「更新されないのが1番問題」): a moderation statistic is withdrawn, short feed teasers no longer
    stand in for a release, Q4 investor lists are read with their dates, and a 24-hour gap with waiting announcements raises a warning."""

    def store(self, db, note_id, meta, checked_at='2026-12-17T06:00:00+00:00'):
        article.schema(db)
        db.execute('INSERT INTO research_note_articles(note_id,source_sha,state,article,reason,checked_at,model,checks,meta) VALUES(?,?,?,?,?,?,?,?,?)',
                   (note_id, 'sha', 'ok', json.dumps({'announced': {'ja': 'x', 'en': 'x'}}), None, checked_at, 'm', article.CHECKS, json.dumps(meta)))

    def test_an_article_a_rule_now_excludes_is_served_only_as_saved(self):
        meta = {'ticker': 'META', 'kind': 'regulation', 'category': 'regulation', 'title': {'ja': '豪州の未成年禁止措置で153万件超のアカウント削除', 'en': 'x'},
                'url': 'https://about.fb.com/news/2026/12/australia/', 'publishedOn': '2026-12-16',
                'sourceTitle': 'Meta Has Removed More Than 1.53 Million Accounts in Australia Under the Social Media Minimum Age Law'}
        good = {**meta, 'kind': 'partnership', 'category': 'partnership', 'sourceTitle': 'Meta signs multi-year agreement for 1 GW of nuclear power'}
        with research.connect(self.path) as db:
            self.store(db, 'ir-release-1', meta)
            self.store(db, 'ir-release-2', good)
            self.assertEqual([i['id'] for i in article.public_view(db)], ['ir-release-2'])
            self.assertEqual([i['id'] for i in article.saved_only_view(db)], ['ir-release-1'])

    def test_a_release_judged_not_relevant_under_the_current_policy_is_withdrawn(self):
        import research_note_selection as selection
        title = 'Introducing Llama for enterprises'
        meta = {'ticker': 'META', 'kind': 'product', 'category': 'product', 'title': {'ja': 'x', 'en': 'x'}, 'url': 'https://about.fb.com/news/2026/12/x/',
                'publishedOn': '2026-12-16', 'sourceTitle': title}
        with research.connect(self.path) as db:
            self.store(db, 'ir-release-9', meta)
            selection.release_schema(db)
            db.execute('INSERT INTO research_note_release_relevance(release_id,sha,relevant,category,checked_at,model,policy) VALUES(?,?,?,?,?,?,?)',
                       (9, article.release_title_sha(title), 0, 'none', '2026-12-18T00:00:00+00:00', 'm', selection.POLICY_VERSION))
            self.assertEqual(article.public_view(db), [])

    def test_the_freshness_warning_opens_after_24_hours_with_candidates_and_resolves(self):
        now = self.reference.timestamp()
        with research.connect(self.path) as db:
            self.store(db, 'ir-release-2', {'publishedOn': '2026-12-16'}, checked_at='2026-12-18T05:00:00+00:00')  # 25 hours before
            decision = article.sync_freshness(db, now, candidates=3)
            self.assertTrue(decision['stale'])
            self.assertEqual(decision['hoursSinceLastArticle'], 25.0)
            row = db.execute("SELECT category,severity,status,last_error_code FROM operational_incidents WHERE incident_key=?",
                             (article.FRESHNESS_KEY,)).fetchone()
            self.assertEqual(tuple(row), ('research-note', 'warning', 'open', 'research-note-stale'))
            self.assertEqual(article.freshness_status(db)['stale'], True)
            # Nothing waits: no alarm.
            self.assertFalse(article.sync_freshness(db, now, candidates=0)['stale'])
            self.assertEqual(db.execute("SELECT status FROM operational_incidents WHERE incident_key=?", (article.FRESHNESS_KEY,)).fetchone()[0], 'resolved')
            # A retry accepted now counts, though it keeps its rejection's checked_at.
            article.schema(db)
            db.execute("INSERT INTO research_note_article_retries VALUES('ir-release-3','s','m',?, 'ok')", (self.reference.isoformat(),))
            self.assertFalse(article.sync_freshness(db, now + 60, candidates=3)['stale'])
            self.assertFalse(article.sync_freshness(db, now, candidates=3, enabled=False)['stale'])

    def test_the_warning_reaches_the_owners_phone(self):
        import incident_delivery
        claim = {'category': 'research-note', 'severity': 'warning', 'errorCode': 'research-note-stale', 'transition': 'opened'}
        self.assertEqual(incident_delivery.owner_push_label(claim), 'リサーチノートの記事が24時間更新されない')

    def test_short_feed_teasers_are_no_body_for_apple_and_amazon(self):
        import monitor
        teaser = 'Apple and Micron expand their partnership with American-made memory for future products. ' * 2
        feed = ('<rss><channel><item><title>Micron and Apple expand partnership</title>'
                '<link>https://www.apple.com/newsroom/2026/12/micron-and-apple/</link><pubDate>Wed, 16 Dec 2026 08:00:00 -0500</pubDate>'
                f'<description>{teaser}</description></item></channel></rss>').encode()
        [detail] = monitor.feed_links(feed, 'AAPL', 'application/rss+xml', monitor.INDEXES['AAPL']).values()
        self.assertNotIn('inlineText', detail)
        self.assertEqual(detail['publishedOn'], '2026-12-16')
        meta_feed = feed.replace(b'www.apple.com/newsroom/2026/12/micron-and-apple/', b'about.fb.com/news/2026/12/micron-and-apple/')
        [kept] = monitor.feed_links(meta_feed, 'META', 'application/rss+xml', monitor.INDEXES['META']).values()
        self.assertIn('inlineText', kept)  # other providers keep their feed text

    def test_a_q4_investor_list_is_read_with_its_dates_and_bodies(self):
        import monitor
        source = monitor.PROVIDERS['ORCL']['parallelSources'][0]
        body = json.dumps({'GetPressReleaseListResult': [{
            'Headline': 'Oracle Announces Pricing of $20 Billion of Common Stock and Senior Notes', 'PressReleaseDate': '11/02/2026 00:00:00',
            'LinkToDetailPage': '/investor-news/news-details/2026/Oracle-Announces-Pricing-of-20-Billion-of-Common-Stock-and-Senior-Notes/default.aspx',
            'Body': '<style>.q4default p { color: red }</style><p>' + 'Oracle Corporation announced the pricing of its offering. ' * 10 + '</p>'}]}).encode()
        [(url, detail)] = monitor.news_json_links(body, 'ORCL', source).items()
        self.assertEqual(url, 'https://investor.oracle.com/investor-news/news-details/2026/Oracle-Announces-Pricing-of-20-Billion-of-Common-Stock-and-Senior-Notes/default.aspx')
        self.assertEqual(detail['publishedOn'], '2026-11-02')
        self.assertNotIn('publishedAt', detail)
        self.assertTrue(detail['inlineText'].startswith('Oracle Corporation announced'))
        self.assertNotIn('color', detail['inlineText'])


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


MU_BODY = (Path(__file__).resolve().parent / 'fixtures/micron-ex991-q1fy27-full.txt').read_text()
MU_REPLY = json.loads((FIXTURES / 'mu-fq1-fy27-reply.json').read_text())
MU_TITLE = 'MU FQ1 FY27 earnings: Revenue $63.61B'


class Dec18RejectionTests(unittest.TestCase):
    """Dec 18: no article since Dec 9 (production, Dec 12-18, ~80 attempts: number-not-in-text 22, repeated 16, copy-bounds 9,
    unquoted 8, number-not-in-quote 7, announced-sentences 5, empty-phrase 4, number-unquoted 3, ...). Each cause, replayed."""

    def test_the_mu_fq1_fy27_article_passes_with_amounts_read_from_its_tables(self):
        # Production: MU (ir-flash-481086341133) number-not-in-text ["136.43","458.95","472.11","542.29","636.13"]: 「636.13億ドル」 for the
        # table's 63,613 under "(in millions, except per share amounts)".
        written = article.validate(MU_REPLY, MU_BODY, 'MU', MU_TITLE)
        self.assertTrue(600 <= article.article_length(written) <= 950)
        self.assertIn('636.13億ドル', written['announced']['ja'])
        # The figure box quoting the table row is read with the table's unit too.
        self.assertEqual([n['value']['ja'] for n in written['numbers']], ['636.1億ドル', '472.11億ドル', '360億ドル'])

    def test_table_units_count_only_exact_amounts(self):
        facts = article.stated_facts(MU_BODY)
        for faithful in ('636.13億ドル', '136億4300万ドル', '$63,613 million', '209.09億ドル'):
            self.assertEqual(article.unstated(faithful, facts), [], faithful)
        for invented in ('636億ドル', '637.13億ドル', '4119万ドル'):  # rounded, changed, a per-share figure scaled
            self.assertNotEqual(article.unstated(invented, facts), [], invented)
        # Without a declared unit, a bare table number is still only itself.
        self.assertEqual(article.unstated('36億6100万ドル', article.stated_facts('Revenue 3,661 2,950')), ['36', '6100'])
        self.assertEqual(article.unstated('36億6100万ドル', article.stated_facts('(in millions)\nRevenue 3,661 2,950')), [])
        self.assertEqual(article.unstated('36億6100万円', article.stated_facts('（単位：百万円）\n売上高 3,661')), [])

    def test_a_short_fiscal_year_and_the_source_title_count_as_stated(self):
        # ir-result-8533 ["2027"]: 「2027年度」 for "FY27" / "FQ1-27".
        for text in ('Results for FY27', "fiscal '27 outlook", 'FQ1-27 FQ4-26', 'Q2 FY27 guidance', '1Q27 revenue'):
            self.assertEqual(article.unstated('2027年度', article.stated_facts(text)), [], text)
        self.assertEqual(article.unstated('2028年度', article.stated_facts('Results for FY27')), ['2028'])
        self.assertEqual(article.unstated('2027年', article.stated_facts('Revenue grew 12%')), ['2027'])  # a year never written
        # The writer is given the title with the text: a number the title states counts; its quotes still must come from the text.
        reply = copy.deepcopy(MU_REPLY)
        reply['points'][2]['ja'] = reply['points'][2]['ja'].replace('次に確かめたい点は', 'FQ1 FY27に続き、次に確かめたい点は')
        reply['points'][2]['ja'] = reply['points'][2]['ja'].replace('2027年度第2四半期', '2028年度第2四半期')
        with self.assertRaisesRegex(ValueError, 'number-not-in-text'):
            article.validate(reply, MU_BODY, 'MU', MU_TITLE)
        title_quote = copy.deepcopy(MU_REPLY)
        title_quote['announced']['quotes'] = [MU_TITLE]
        with self.assertRaisesRegex(ValueError, 'unquoted'):
            article.validate(title_quote, MU_BODY, 'MU', MU_TITLE)

    def test_glued_heading_words_still_count(self):
        facts = article.stated_facts('MICRON REPORTS RECORD RESULTS FOR THEFIRST QUARTER')
        self.assertEqual(article.unstated('第1四半期', facts), [])
        self.assertEqual(article.unstated('10回', article.stated_facts('It often ships late.')), ['10'])  # "often" is not "of ten"
        key = article.word_key('MICRON TECHNOLOGY, INC. REPORTS RECORD RESULTS FOR THEFIRST QUARTER OF FISCAL 2027')
        self.assertTrue(article.quoted('reports record results for the first quarter of fiscal 2027', key))
        self.assertTrue(article.quoted('Highlights • Revenue of $63.61 billion versus $54.23 billion', article.word_key('Highlights•Revenue of $63.61 billion versus $54.23 billion')))
        self.assertTrue(article.quoted('Fiscal Q1 2027 Highlights Revenue of $63.61 billion', article.word_key(MU_BODY)))
        # Still verbatim: other words, or too few letters to be sure, are refused.
        self.assertFalse(article.quoted('reports strong results for the first quarter of fiscal 2027', key))
        self.assertFalse(article.quoted('for the first quarter', article.word_key('FOR THEFIRST QUARTER')))

    def test_a_count_of_one_follows_the_texts_a_or_one(self):
        # ir-result-6770 ["1"]: 「1社」 for "a customer".
        self.assertEqual(article.unstated('1社と契約した', article.stated_facts('The company signed an agreement with a customer.')), [])
        self.assertEqual(article.unstated('1社と契約した', article.stated_facts('同社は顧客と契約した。')), ['1'])
        self.assertEqual(article.unstated('6社と契約した', article.stated_facts('The company signed an agreement with a customer.')), ['6'])
        self.assertEqual(article.unstated('1億ドル', article.stated_facts('The company signed an agreement with a customer.')), ['1'])

    def test_a_japanese_texts_own_amounts_count_for_the_english_copy(self):
        # ir-result-8370 ["440000", ...]: "440,000 units" for 「44万台」.
        facts = article.stated_facts('当社は当期に44万台を出荷し、売上高は36億6100万円となった。')
        self.assertEqual(article.unstated('440,000 units and 3,661 million yen', facts), [])
        self.assertEqual(article.unstated('450,000 units', facts), ['450000'])

    def test_english_sentences_are_compared_by_their_words(self):
        # The GOOGL article's own different sentences scored 0.58 by letter pairs against the 0.6 limit.
        first = 'The guidance urges organizations to move to the algorithms in the NIST PQC standards and to accelerate the migration as soon as possible.'
        other = 'Since the other signers back the same guidance, the post does not present early migration as something unique to Google.'
        self.assertFalse(article.too_similar(first, other))
        self.assertTrue(article.too_similar('Google said it has been championing this transition since 2015 and has accelerated its own timeline to 2029.',
                                            'Google has championed the transition since 2015 and moved its own timeline forward to 2029.'))
        self.assertTrue(article.repeated([OLD_SUMMARY, OLD_FACT]))  # Japanese unchanged

    def test_a_long_figure_label_drops_only_its_box(self):
        reply = copy.deepcopy(MU_REPLY)
        reply['numbers'][2]['label']['ja'] = '取締役会が承認した自社株買いプログラムの授権枠の増加額'
        written = article.validate(reply, MU_BODY, 'MU', MU_TITLE)
        self.assertEqual(len(written['numbers']), 2)
        for box in reply['numbers']:
            box['label']['ja'] = 'あ' * 25
        with self.assertRaisesRegex(ValueError, 'copy-bounds'):
            article.validate(reply, MU_BODY, 'MU', MU_TITLE)

    def test_the_retry_names_the_empty_ending_and_the_short_point(self):
        reply = copy.deepcopy(MU_REPLY)
        reply['points'][2]['ja'] = reply['points'][2]['ja'].replace('説明している。', '説明しており、今後の動きが注目される。')
        with self.assertRaisesRegex(ValueError, 'empty-phrase') as caught:
            article.validate(reply, MU_BODY, 'MU', MU_TITLE)
        self.assertIn('注目される', caught.exception.detail)
        reply = copy.deepcopy(MU_REPLY)
        reply['points'][1]['ja'] = '競合の名前はない。'
        with self.assertRaisesRegex(ValueError, 'point-too-short') as caught:
            article.validate(reply, MU_BODY, 'MU', MU_TITLE)
        self.assertEqual(caught.exception.detail, 'Point 2 ja had 9 characters.')

    def test_the_policy_gives_each_limit_the_checks_apply(self):
        # Dec 19: the parts are asked for at a substantive size within the same limits (announced at most 450, points within 40-260).
        for rule in ('each ending with 。, 300 to 400 characters (at most 450)', 'label (at most 20 characters)', 'value (at most 36 characters)',
                     'each 100 to 170 Japanese characters', 'not from sourceTitle', 'Do not round to fewer digits, and do not compute',
                     'must not restate a figure or sentence of announced', 'No web addresses', 'no price targets'):
            self.assertIn(rule, article.POLICY)
        self.assertIn('exactly equal', article.FEEDBACK['number-not-in-text'])

    def test_safety_is_unchanged_an_invented_figure_or_paraphrased_quote_is_still_refused(self):
        reply = copy.deepcopy(MU_REPLY)
        reply['points'][0]['ja'] = reply['points'][0]['ja'].replace('209.09億ドル', '210億ドル')
        with self.assertRaisesRegex(ValueError, 'number-not-in-text'):
            article.validate(reply, MU_BODY, 'MU', MU_TITLE)
        reply = copy.deepcopy(MU_REPLY)
        reply['announced']['quotes'] = ['Micron announced record results for the first quarter of its fiscal year 2027']
        with self.assertRaisesRegex(ValueError, 'unquoted'):
            article.validate(reply, MU_BODY, 'MU', MU_TITLE)


class Dec18RetryTests(unittest.TestCase):
    """Each text rejected in the last 14 days before Dec 18 is written once more (one attempt, at most two calls); never again after."""
    transport = GenerationTests.transport
    feed = GenerationTests.feed

    def setUp(self):
        GenerationTests.setUp(self)
        self.sources = [{'id': 'ir-flash-481086341133', 'ticker': 'MU', 'url': 'https://investors.micron.com/x', 'title': MU_TITLE, 'body': MU_BODY,
                         'meta': {'ticker': 'MU', 'kind': 'earnings', 'category': 'earnings', 'title': {'ja': 'MU 2027年度第1四半期決算', 'en': 'MU FQ1 FY27'},
                                  'summary': None, 'url': 'https://investors.micron.com/x', 'sourceTitle': 'FQ1 FY27 earnings', 'publisher': 'MU IR',
                                  'publishedOn': '2026-12-17', 'dateBasis': 'publication'}}]

    def reject(self, source, checked_at, checks=None):
        with research.connect(self.path) as db:
            article.schema(db)
            db.execute("INSERT INTO research_note_articles(note_id,source_sha,state,article,reason,checked_at,model,checks) VALUES(?,?,?,?,?,?,?,?)",
                       (source['id'], article.source_sha(source), 'rejected', None, 'number-not-in-text', checked_at, 'm', checks or article.CHECKS))
            db.commit()

    def test_a_note_rejected_within_14_days_is_written_once_more_and_logged(self):
        self.reject(self.sources[0], '2026-12-17T23:10:00+00:00')
        now = article.datetime(2026, 12, 19, 3, tzinfo=article.timezone.utc).timestamp()
        out = io.StringIO()
        with redirect_stdout(out):
            self.assertEqual(article.run_once(self.path, self.transport(MU_REPLY), ENV, now), 'ok')
            self.assertEqual(article.run_once(self.path, self.transport(MU_REPLY), ENV, now + 60), 'idle')
        self.assertEqual(len(self.calls), 1)
        self.assertEqual(json.loads(self.calls[0]['input'])['sourceTitle'], MU_TITLE)
        accepted = json.loads(out.getvalue().strip().splitlines()[1])
        self.assertEqual(accepted, {'event': 'research-note-article-accepted', 'note': 'ir-flash-481086341133', 'ticker': 'MU',
                                    'headline': 'MU 2027年度第1四半期決算'})
        with research.connect(self.path) as db:
            [row] = db.execute('SELECT state, checked_at FROM research_note_articles').fetchall()
            marks = db.execute('SELECT marker, outcome FROM research_note_article_retries').fetchall()
        # Kept at the rejection's time: the app orders it by its own announcement date (Dec 17), never as new.
        self.assertEqual(tuple(row), ('ok', '2026-12-17T23:10:00+00:00'))
        self.assertEqual([tuple(m) for m in marks], [(article.RETRY_MARKER, 'ok')])
        # Dec 19: an earnings article is not offered; it stays readable for a member who saved it.
        self.assertEqual(self.feed(), [])
        with research.connect(self.path) as db:
            [item] = article.saved_only_view(db)
        self.assertEqual(item['event']['publishedOn'], '2026-12-17')

    def test_the_retry_is_one_attempt_of_at_most_two_calls(self):
        self.reject(self.sources[0], '2026-12-16T10:00:00+00:00')
        now = article.datetime(2026, 12, 19, 3, tzinfo=article.timezone.utc).timestamp()
        bad = copy.deepcopy(MU_REPLY)
        bad['points'][0]['ja'] = bad['points'][0]['ja'].replace('209.09億ドル', '210億ドル')
        with redirect_stdout(io.StringIO()):
            self.assertEqual(article.run_once(self.path, self.transport(bad, bad), ENV, now), 'rejected')
            self.assertEqual(article.run_once(self.path, self.transport(MU_REPLY), ENV, now + 86400), 'idle')
        self.assertEqual(len(self.calls), 2)

    def test_older_rejections_and_new_ones_get_no_extra_attempt(self):
        self.reject(self.sources[0], '2026-12-01T10:00:00+00:00')  # more than 14 days before
        now = article.datetime(2026, 12, 19, 3, tzinfo=article.timezone.utc).timestamp()
        self.assertEqual(article.run_once(self.path, self.transport(MU_REPLY), ENV, now), 'idle')
        self.assertEqual(self.calls, [])
        # A text first rejected under the Dec 18 checks is final for that text, as before.
        self.sources[0] = {**self.sources[0], 'body': MU_BODY + ' '}
        bad = copy.deepcopy(MU_REPLY)
        bad['announced']['quotes'] = ['not in the text at all, made up by the writer']
        with redirect_stdout(io.StringIO()):
            self.assertEqual(article.run_once(self.path, self.transport(bad, bad), ENV, now), 'rejected')
            self.assertEqual(article.run_once(self.path, self.transport(MU_REPLY), ENV, now + 86400), 'idle')
        self.assertEqual(len(self.calls), 2)
        self.assertEqual(article.status(self.path, ENV, now + 86400)['pending'], 0)


ORCL_BODY = (Path(__file__).resolve().parent / 'fixtures/oracle-q2fy27-exhibit.txt').read_text()
ORCL_REPLY = json.loads((FIXTURES / 'orcl-q2-fy27-reply.json').read_text())
ORCL_TITLE = 'ORCL Q2 FY2027 earnings: Revenue $22.1B'


class Dec19SecondRoundTests(unittest.TestCase):
    """Dec 19: after the Dec 18 retry about half still failed. The shapes, from the SEC exhibits of the notes that failed."""

    # Snowflake Q3 FY2027 (ir-flash-30867074790939, ["16","3537","8172"]) and Credo Q2 FY2027 (ir-flash-83697077732844, ["4018"]): tables
    # "(in thousands)"; 1,735,375 thousand written 「17億3537万ドル」 (the 5,000 below 万 left off).
    SNOW = '(in thousands, except per share data)\nRevenue\n1,735,375\n1,212,300\nProduct revenue\n1,681,723\n'
    CRDO = '(In thousands, except per share amounts)\nRevenue\n$\n540,189\n$\n268,027\n'
    # Palo Alto Networks Q1 FY2027 (ir-flash-53681579702569, ["34.44"]): "$3.44 billion" and 3,445 in millions.
    PANW = 'Total revenue for the fiscal first quarter 2027 grew 39% year over year to $3.44 billion.\n(In millions, except per share data)\nTotal revenue\n3,445\n2,474\n'

    def test_an_amount_written_to_its_last_man_is_the_stated_amount(self):
        snow = article.stated_facts(self.SNOW)
        self.assertEqual(article.unstated('売上高は17億3537万ドル、製品売上高は16億8172万ドル', snow), [])
        self.assertEqual(article.unstated('$1,735.4 million', snow), [])
        self.assertEqual(article.unstated('売上高は5億4018万ドル', article.stated_facts(self.CRDO)), [])
        # Another amount, or one that drops more than its last unit, is still refused.
        self.assertEqual(article.unstated('17億3637万ドル', snow), ['17', '3637'])
        self.assertEqual(article.unstated('17億3527万ドル', snow), ['17', '3527'])
        self.assertEqual(article.unstated('$1,736 million', snow), ['1736'])

    def test_a_short_rounded_or_wrong_figure_is_still_refused(self):
        panw = article.stated_facts(self.PANW)
        self.assertEqual(article.unstated('34.4億ドル', panw), [])
        self.assertEqual(article.unstated('34.45億ドル', panw), [])
        self.assertEqual(article.unstated('34.44億ドル', panw), ['34.44'])  # $3.44 billion is 34.4億, 3,445 million is 34.45億
        self.assertEqual(article.unstated('約4.2億ドル', article.stated_facts(ORCL_BODY)), ['4.2'])  # ORCL's rejection stays one

    def test_digits_after_man_are_the_ones(self):
        # ir-result-8370 ["440452"].
        facts = article.stated_facts('出荷台数は44万452台だった。')
        self.assertEqual(article.unstated('44万452台', facts), [])
        self.assertEqual(article.unstated('440,452 units', facts), [])
        self.assertEqual(article.unstated('44万453台', facts), ['453'])

    def test_the_length_rejection_says_how_far_off(self):
        reply = copy.deepcopy(MU_REPLY)
        reply['points'] = reply['points'][:2]
        with self.assertRaisesRegex(ValueError, 'length') as caught:
            article.validate(reply, MU_BODY, 'MU', MU_TITLE)
        self.assertRegex(caught.exception.detail, r'^It had \d+ characters; add about \d+ characters of facts the text states\. announced had \d+ '
                                                  r'\(aim 300-400\), the figures \d+, the points \d+ in 2 paragraphs')

    def test_the_oracle_q2_fy2027_release_supports_an_article(self):
        # ORCL Q2 FY2027 (ir-flash-151899328188211, the owner's priority) was refused for "4.2", a figure its release does not write.
        written = article.validate(ORCL_REPLY, ORCL_BODY, 'ORCL', ORCL_TITLE)
        self.assertTrue(600 <= article.article_length(written) <= 950)
        self.assertIn('グーグル（GOOGL）', written['why']['ja'])
        bad = copy.deepcopy(ORCL_REPLY)
        bad['points'][0]['ja'] = bad['points'][0]['ja'].replace('900億〜950億ドルは', '約4.2億ドルは')
        with self.assertRaisesRegex(ValueError, 'number-not-in-text'):
            article.validate(bad, ORCL_BODY, 'ORCL', ORCL_TITLE)

    def test_the_prompt_shows_the_last_unit_and_the_decimal_rule(self):
        self.assertIn('17億3537万ドル', article.POLICY)
        self.assertIn('never 34.44億ドル', article.POLICY)


class Dec19RetryTests(Dec18RetryTests):
    """Every text still rejected gets one more attempt under the Dec 19 marker: those the Dec 18 retry rejected (whatever their date) and
    those rejected in the last 14 days; never a second time."""

    def mark(self, source, marker, outcome):
        with research.connect(self.path) as db:
            article.schema(db)
            db.execute('INSERT INTO research_note_article_retries(note_id,source_sha,marker,at,outcome) VALUES(?,?,?,?,?)',
                       (source['id'], article.source_sha(source), marker, '2026-12-19T05:00:00+00:00', outcome))
            db.commit()

    def test_a_text_the_dec_18_retry_rejected_is_written_once_more(self):
        self.assertEqual(article.RETRY_MARKER, 'checks-2026-12-19')
        self.reject(self.sources[0], '2026-12-01T10:00:00+00:00')  # older than 14 days, but tried and rejected on Dec 18
        self.mark(self.sources[0], 'checks-2026-12-18', 'rejected')
        now = article.datetime(2026, 12, 19, 6, tzinfo=article.timezone.utc).timestamp()
        with redirect_stdout(io.StringIO()):
            self.assertEqual(article.run_once(self.path, self.transport(MU_REPLY), ENV, now), 'ok')
            self.assertEqual(article.run_once(self.path, self.transport(MU_REPLY), ENV, now + 60), 'idle')
        self.assertEqual(len(self.calls), 1)
        with research.connect(self.path) as db:
            self.assertEqual(db.execute('SELECT checked_at FROM research_note_articles').fetchone()[0], '2026-12-01T10:00:00+00:00')

    def test_one_attempt_only_then_final(self):
        self.reject(self.sources[0], '2026-12-17T10:00:00+00:00')
        self.mark(self.sources[0], 'checks-2026-12-18', 'rejected')
        now = article.datetime(2026, 12, 19, 6, tzinfo=article.timezone.utc).timestamp()
        bad = copy.deepcopy(MU_REPLY)
        bad['points'][0]['ja'] = bad['points'][0]['ja'].replace('209.09億ドル', '210億ドル')
        with redirect_stdout(io.StringIO()):
            self.assertEqual(article.run_once(self.path, self.transport(bad, bad), ENV, now), 'rejected')
            self.assertEqual(article.run_once(self.path, self.transport(MU_REPLY), ENV, now + 86400), 'idle')
        self.assertEqual(len(self.calls), 2)
