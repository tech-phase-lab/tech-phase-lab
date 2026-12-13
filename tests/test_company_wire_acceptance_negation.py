"""Dec 13: "Markets Are Freaking Out—and That's Fine With Kevin Warsh" (WSJ Markets) was withheld after three attempts, all rejected.

Japanese says "fine with" in the negative (気にしない, 問題ではない, 問題視せず) and the copy-negated rule read that as an added negation.
"""
import json
import os
import sys
import tempfile
import unittest
from datetime import datetime, timezone
from pathlib import Path

sys.path.insert(0, str(Path(__file__).resolve().parents[1] / 'scripts' / 'research'))
import company_wire  # noqa: E402
import factual_validation  # noqa: E402
import monitor  # noqa: E402

ENV = {'OFFICIAL_HEADLINE_TRANSLATION_ENABLED': 'true', 'OPENAI_API_KEY': 'k' * 30, 'OFFICIAL_HEADLINE_TRANSLATION_MODEL': 'test-model'}
# The exact title of the feed item (em dash, curly apostrophe).
WARSH = 'Markets Are Freaking Out—and That’s Fine With Kevin Warsh'


def replying(title_ja):
    def send(payload, key):
        items = json.loads(payload['input'])
        out = [{'id': i['id'], 'titleJa': title_ja, 'shortJa': '', 'kind': 'news'} for i in items]
        text = json.dumps({'items': out}, ensure_ascii=False)
        return {'status': 'completed', 'output': [{'type': 'message', 'content': [{'type': 'output_text', 'text': text}]}]}
    return send


class AcceptanceNegationTests(unittest.TestCase):
    def test_fine_with_written_in_the_negative_is_accepted(self):
        for ja in ('市場は大混乱、だがケビン・ウォーシュ氏は気にしない',
                   '市場は混乱しているが、ケビン・ウォーシュ氏にとっては問題ではない',
                   '市場はパニック、それでもケビン・ウォーシュ氏は問題視せず',
                   '市場は動揺、だがケビン・ウォーシュ氏はそれで構わない'):
            self.assertEqual(company_wire.validated_translation(ja, WARSH), ja)

    def test_other_added_negations_are_still_rejected(self):
        for ja in ('市場は動揺していない、ケビン・ウォーシュ氏は容認しない', '市場は混乱、ケビン・ウォーシュ氏は利下げしない'):
            with self.assertRaisesRegex(ValueError, 'changed-negation'):
                company_wire.validated_translation(ja, WARSH)
        # Without an English "fine with", 気にしない is still an added negation.
        with self.assertRaisesRegex(ValueError, 'changed-negation'):
            factual_validation.validate_negation('市場は大混乱、ウォーシュ氏は気にしない', 'Markets Are Freaking Out as Kevin Warsh Speaks')

    def test_glossary_protection_is_kept(self):
        with self.assertRaisesRegex(ValueError, 'changed-names'):
            company_wire.validated_translation('バンク・オブ・アメリカ、エヌビディア株を格上げ', 'Barclays upgrades Nvidia')
        with self.assertRaisesRegex(ValueError, 'changed-names'):
            company_wire.validated_translation('費飛氏のAI企業が資金調達', "Fei-Fei Li's AI startup raises funds")
        # The listed person must be kept.
        with self.assertRaisesRegex(ValueError, 'changed-names'):
            company_wire.validated_translation('市場は大混乱、だがFRB議長は気にしない', WARSH)


class WorkerTests(unittest.TestCase):
    def setUp(self):
        self.dir = tempfile.TemporaryDirectory()
        self.path = os.path.join(self.dir.name, 'db.sqlite')
        self.at = datetime(2026, 12, 13, 10, 35, tzinfo=timezone.utc)
        monitor.connect(self.path).close()

    def tearDown(self):
        self.dir.cleanup()

    def store(self, title):
        row = {'ticker': 'MKT', 'source': 'wsj', 'title': title, 'publisher': 'WSJ', 'url': 'https://www.wsj.com/a',
               'published': datetime(2026, 12, 13, 10, 30, tzinfo=timezone.utc)}
        with company_wire.connect(self.path) as db:
            company_wire.store(db, [row], 'Market', seen_at=self.at)

    def test_warsh_headline_is_published(self):
        self.store(WARSH)
        send = replying('市場は大混乱、だがケビン・ウォーシュ氏は気にしない')
        self.assertEqual(company_wire.run_round(self.path, transport=send, env=ENV, now_ts=self.at.timestamp()), ['done'])
        with company_wire.connect(self.path) as db:
            stored = db.execute('SELECT title_ja FROM company_wire_article_ja').fetchall()
        self.assertEqual([r[0] for r in stored], ['市場は大混乱、だがケビン・ウォーシュ氏は気にしない'])

    def test_headline_given_up_on_negation_gets_its_attempts_back_once(self):
        self.store(WARSH)
        refused = replying('市場は大混乱、だがケビン・ウォーシュ氏は気にしない')
        with company_wire.connect(self.path) as db:
            article = db.execute('SELECT article FROM company_wire').fetchone()[0]
            company_wire.schema_translation(db)
            db.execute("INSERT INTO company_wire_article_attempts(article,attempts,next_at,reason) VALUES(?,3,0,'changed-negation')", (article,))
            db.commit()
        self.assertEqual(company_wire.run_once(self.path, transport=refused, env=ENV, now_ts=self.at.timestamp() + 3600)[0], 'done')
        with company_wire.connect(self.path) as db:
            self.assertEqual(db.execute('SELECT COUNT(*) FROM company_wire_article_ja').fetchone()[0], 1)
            # Only once: a later give-up stays given up.
            self.assertEqual(company_wire.retry_negation_once(db, self.at.timestamp() + 7200), 0)

    def test_warsh_headline_given_up_on_any_reason_is_retried_once(self):
        # As the Stock News API stores it (straight apostrophe, spaced dash): the same article id as the feed title.
        self.store("Markets Are Freaking Out - and That's Fine With Kevin Warsh")
        self.store('Nvidia shares rise after earnings beat')
        with company_wire.connect(self.path) as db:
            company_wire.schema_translation(db)
            for (article,) in db.execute('SELECT article FROM company_wire').fetchall():
                db.execute("INSERT INTO company_wire_article_attempts(article,attempts,next_at,reason) VALUES(?,3,0,'changed-names')", (article,))
            db.commit()
            self.assertEqual(company_wire.retry_negation_once(db, self.at.timestamp() + 3600), 0)
        send = replying('市場は大混乱、だがケビン・ウォーシュ氏は気にしない')
        self.assertEqual(company_wire.run_once(self.path, transport=send, env=ENV, now_ts=self.at.timestamp() + 3600)[0], 'done')
        with company_wire.connect(self.path) as db:
            stored = db.execute('SELECT j.title_ja, w.title FROM company_wire_article_ja j JOIN company_wire w ON w.article=j.article').fetchall()
            self.assertEqual([tuple(r) for r in stored], [('市場は大混乱、だがケビン・ウォーシュ氏は気にしない',
                                                           "Markets Are Freaking Out - and That's Fine With Kevin Warsh")])
            self.assertEqual(company_wire.retry_articles_once(db, self.at.timestamp() + 7200), 0)

    def test_warsh_retry_only_inside_the_public_window(self):
        self.store(WARSH)
        with company_wire.connect(self.path) as db:
            company_wire.schema_translation(db)
            article = db.execute('SELECT article FROM company_wire').fetchone()[0]
            db.execute("INSERT INTO company_wire_article_attempts(article,attempts,next_at,reason) VALUES(?,3,0,'changed-names')", (article,))
            db.commit()
            self.assertEqual(company_wire.retry_articles_once(db, self.at.timestamp() + 25 * 3600), 0)
            self.assertEqual(db.execute('SELECT attempts FROM company_wire_article_attempts').fetchone()[0], 3)

    def test_all_rejected_log_names_the_check(self):
        self.store('Nvidia shares rise after earnings beat')
        send = replying('エヌビディア株は上昇しない')
        self.assertEqual(company_wire.run_round(self.path, transport=send, env=ENV, now_ts=self.at.timestamp()), ['retry'])
        self.assertEqual(company_wire.ROUND_REJECTED, [{'changed-negation/copy-negated': 1}])
        self.assertEqual(company_wire.failure_line('retry', company_wire.ROUND_REJECTED[0]),
                         'company-wire-translation-failed all-rejected checks=changed-negation/copy-negated:1')
        self.assertEqual(company_wire.failure_line('model-TimeoutError'), 'company-wire-translation-failed model-TimeoutError')


if __name__ == '__main__':
    unittest.main()
