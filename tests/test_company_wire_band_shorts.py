"""Owner, Dec 6 (the LIVE band showed 「AnthropicとOpenAI、暗号技術の脅威を政府に共同で警告と発表」 on two lines at 390px): the band headline
is one line. Every translated Stock News story whose Japanese headline is wider than the band and has no accepted shortJa, or whose
English headline is longer than the band, gets a checked one-line headline in both languages from one batched call
(company_wire.write_band_shorts), with the same limits and checks as the other sources' band headlines (pulse_titles)."""
import json
import os
import sys
import tempfile
import unittest
from datetime import datetime, timedelta, timezone
from pathlib import Path

sys.path.insert(0, str(Path(__file__).resolve().parents[1] / 'scripts' / 'research'))
import company_wire  # noqa: E402
import pulse_titles  # noqa: E402

ENV = {'OFFICIAL_HEADLINE_TRANSLATION_ENABLED': 'true', 'OPENAI_API_KEY': 'k' * 30, 'OFFICIAL_HEADLINE_TRANSLATION_MODEL': 'test-model'}

CRYPTO_EN = 'Anthropic and OpenAI jointly warn government about cryptography threats'
CRYPTO_JA = 'AnthropicとOpenAI、暗号技術の脅威を政府に共同で警告と発表'
CRYPTO_SHORT = ('Anthropic・OpenAI、暗号の脅威を政府に警告', 'Anthropic, OpenAI warn government of crypto risk')
FITS_EN = 'Nvidia raises its dividend'
FITS_JA = 'エヌビディア、増配を発表'
LONG_EN_FITS_JA = 'Micron Technology announces a new memory factory in Idaho for HBM chips'
LONG_EN_FITS_JA_JA = 'マイクロン、アイダホにHBM新工場'
LONG_EN_SHORT = 'Micron announces Idaho HBM factory'


def answering(seen, answers, fail=False):
    """A model stand-in: the short pair for each English headline in ``answers``."""
    def send(payload, key):
        seen.append(payload)
        if fail:
            raise TimeoutError('slow')
        out = [{'id': i['id'], 'shortJa': answers[i['titleEn']][0], 'shortEn': answers[i['titleEn']][1]}
               for i in json.loads(payload['input']) if i['titleEn'] in answers]
        return {'status': 'completed', 'usage': {'input_tokens': 300, 'output_tokens': 40},
                'output': [{'type': 'message', 'content': [{'type': 'output_text', 'text': json.dumps({'items': out}, ensure_ascii=False)}]}]}
    return send


class BandShortTests(unittest.TestCase):
    def setUp(self):
        self.dir = tempfile.TemporaryDirectory()
        self.path = os.path.join(self.dir.name, 'db.sqlite')
        self.now = datetime(2026, 12, 5, 18, 10, tzinfo=timezone.utc)
        rows = [('ANT', CRYPTO_EN, CRYPTO_JA, 7, ''), ('NVDA', FITS_EN, FITS_JA, 20, ''),
                ('MU', LONG_EN_FITS_JA, LONG_EN_FITS_JA_JA, 30, '')]
        with company_wire.connect(self.path) as db:
            company_wire.schema_translation(db)
            for n, (ticker, title, title_ja, minutes, short) in enumerate(rows):
                company_wire.store(db, [{'ticker': ticker, 'source': 'stocknews', 'title': title, 'publisher': 'Reuters',
                                         'url': 'https://news.example/%s/%d' % (ticker, n), 'published': self.now - timedelta(minutes=minutes)}],
                                   'stocknews', seen_at=self.now)
                db.execute('INSERT OR IGNORE INTO company_wire_article_ja(article, title_ja, short_ja, model, created_at) VALUES(?,?,?,?,?)',
                           (company_wire.article_id(title), title_ja, short, 'test-model', self.now.isoformat()))
            db.commit()

    def tearDown(self):
        self.dir.cleanup()

    def run_pass(self, transport, at=None):
        return company_wire.write_band_shorts(self.path, transport=transport, env=ENV, now_ts=(at or self.now).timestamp())

    def feed(self):
        with company_wire.connect(self.path) as db:
            items = company_wire.public_feed(db, now_ts=self.now.timestamp())['items']
        return {item['titleEn']: (item.get('shortJa'), item.get('shortEn')) for rows in items.values() for item in rows}

    def test_the_dec_6_headline_gets_a_one_line_short_headline_in_both_languages(self):
        seen = []
        result = self.run_pass(answering(seen, {CRYPTO_EN: CRYPTO_SHORT, LONG_EN_FITS_JA: (LONG_EN_FITS_JA_JA, LONG_EN_SHORT)}))
        self.assertEqual(result, 'done')
        self.assertEqual(len(seen), 1, 'one batched call')
        sent = {item['titleEn'] for item in json.loads(seen[0]['input'])}
        self.assertEqual(sent, {CRYPTO_EN, LONG_EN_FITS_JA}, 'a story that already fits in both languages is not sent')
        feed = self.feed()
        self.assertEqual(feed[CRYPTO_EN], CRYPTO_SHORT)
        self.assertEqual(feed[LONG_EN_FITS_JA], (LONG_EN_FITS_JA_JA, LONG_EN_SHORT), 'a Japanese headline that fits is its own short line')
        self.assertEqual(feed[FITS_EN], (None, None))
        self.assertEqual(self.run_pass(answering([], {}), at=self.now + timedelta(minutes=5)), 'idle', 'nothing is asked twice')

    def test_the_short_line_is_measured_by_width_so_latin_names_are_not_refused(self):
        self.assertGreater(len(CRYPTO_SHORT[0]), pulse_titles.MAX_JA)
        self.assertLessEqual(pulse_titles.band_width(CRYPTO_SHORT[0]), pulse_titles.MAX_JA)
        self.assertGreater(pulse_titles.band_width(CRYPTO_JA), pulse_titles.MAX_JA, 'the full headline does not fit the band')
        self.assertEqual(company_wire.short_check(CRYPTO_SHORT[0], CRYPTO_JA), (CRYPTO_SHORT[0], ''))
        self.assertEqual(pulse_titles.validate({'shortJa': CRYPTO_SHORT[0], 'shortEn': CRYPTO_SHORT[1]}, CRYPTO_JA, CRYPTO_EN), CRYPTO_SHORT)

    def test_a_rejected_short_line_is_retried_once_with_the_reason_then_left_to_the_band_to_skip(self):
        seen = []
        bad = {CRYPTO_EN: ('AnthropicとOpenAI、暗号技術の脅威を政府に共同で警告', CRYPTO_SHORT[1]), LONG_EN_FITS_JA: (LONG_EN_FITS_JA_JA, LONG_EN_SHORT)}
        self.assertEqual(self.run_pass(answering(seen, bad)), 'done')
        self.assertEqual(self.feed()[CRYPTO_EN], (None, None), 'a too-wide line is not stored')
        self.assertEqual(self.run_pass(answering(seen, bad), at=self.now + timedelta(minutes=5)), 'idle', 'retried only after ten minutes')
        self.assertEqual(self.run_pass(answering(seen, bad), at=self.now + timedelta(minutes=11)), 'done')
        retry = json.loads(seen[-1]['input'])
        self.assertEqual([item['titleEn'] for item in retry], [CRYPTO_EN])
        self.assertTrue(retry[0]['previousRejection'].startswith('too-long'))
        self.assertEqual(self.run_pass(answering(seen, bad), at=self.now + timedelta(minutes=30)), 'idle', 'two attempts at most')

    def test_a_failed_call_changes_nothing_and_is_paced(self):
        self.assertEqual(self.run_pass(answering([], {}, fail=True)), 'model-TimeoutError')
        self.assertEqual(self.feed()[CRYPTO_EN], (None, None))
        self.assertEqual(self.run_pass(answering([], {CRYPTO_EN: CRYPTO_SHORT}), at=self.now + timedelta(seconds=30)), 'paced')
        self.assertEqual(company_wire.write_band_shorts(self.path, transport=answering([], {}), env={}, now_ts=self.now.timestamp()), 'disabled')

    def test_the_service_writes_the_missing_band_lines_after_each_translation_round(self):
        seen = []
        self.assertEqual(company_wire.run_band_shorts(self.path, transport=answering(seen, {CRYPTO_EN: CRYPTO_SHORT}), env=ENV,
                                                      now_ts=self.now.timestamp()), 'done')
        self.assertEqual(self.feed()[CRYPTO_EN], CRYPTO_SHORT)
        source = (Path(__file__).resolve().parents[1] / 'scripts' / 'research' / 'service.py').read_text()
        self.assertRegex(source, r'results = company_wire\.run_round\(self\.db_path\)\n.*\n\s*company_wire\.run_band_shorts\(self\.db_path\)')


if __name__ == '__main__':
    unittest.main()
