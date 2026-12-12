"""Owner, Dec 13 (「誤翻訳はマジで気をつけて…クレームは絶対にさけなきゃいけない」): the audited mistranslations can never ship again.

P01 Barclays → バンク・オブ・アメリカ, P23 Fei-Fei Li → 費飛, F02 "CPA brief" → CPAブリーフ, F03 Treasuries → 財務省債, and
3四半期 for 第3四半期. Every translation check rejects them, every translation prompt lists them as do / don't examples, and the
shared list (lib/research/translation-glossary.json) keeps them.
"""
import json
import pathlib
import sys
import unittest
from contextlib import redirect_stdout
from io import StringIO

ROOT = pathlib.Path(__file__).resolve().parents[1]
sys.path.insert(0, str(ROOT / 'scripts/research'))
import company_wire  # noqa: E402
import factual_validation  # noqa: E402
import headline_translation  # noqa: E402
import translation_entities  # noqa: E402
import weekly_translate  # noqa: E402

# (wrong Japanese, English source, a correct Japanese)
AUDIT = [
    ('バンク・オブ・アメリカ、エヌビディアの目標株価を引き上げ', 'Barclays raises Nvidia price target', 'バークレイズ、エヌビディアの目標株価を引き上げ'),
    ('AIのゴッドマザー費飛、新会社を設立', 'AI godmother Fei-Fei Li launches new company', 'AIのゴッドマザー、フェイフェイ・リーが新会社を設立'),
    ('メタ最高会計責任者、CPAブリーフの拡大と雇用増を予見', 'Meta chief accounting officer sees CPA brief expanding, more hiring',
     'メタの最高会計責任者、公認会計士の役割拡大と雇用増を見込む'),
    ('株売りから逃れる投資家で財務省債利回りが下落', 'Treasury yields fall as investors flee stock selloff', '株売りを受けて米国債に資金流入、利回り低下'),
    ('エヌビディア、3四半期の売上高が過去最高', 'Nvidia third-quarter revenue hits record', 'エヌビディア、第3四半期の売上高が過去最高'),
]


def quiet(fn, *args, **kwargs):
    with redirect_stdout(StringIO()) as out:
        fn(*args, **kwargs)
    return out.getvalue()


class AuditedMistakes(unittest.TestCase):
    def test_each_audited_mistake_is_found_and_the_correct_text_passes(self):
        for wrong, en, right in AUDIT:
            with self.subTest(wrong=wrong):
                self.assertTrue(translation_entities.issues(wrong, en, kept=True), wrong)
                self.assertEqual(translation_entities.issues(right, en, kept=True), [], right)

    def test_validate_names_rejects_them_in_every_lane(self):
        # validate_names is the shared check of the headline, company wire, X, preview, pulse and weekly translations.
        for wrong, en, right in AUDIT:
            with self.subTest(wrong=wrong):
                if wrong.startswith('バンク') or '費飛' in wrong or 'ブリーフ' in wrong or '財務省債' in wrong or '3四半期' in wrong:
                    with self.assertRaises(ValueError) as caught:
                        quiet(factual_validation.validate_names, wrong, en)
                    self.assertEqual(str(caught.exception), 'changed-names')
                quiet(factual_validation.validate_names, right, en)

    def test_a_headline_keeps_every_listed_name_of_its_source(self):
        with self.assertRaises(ValueError):
            quiet(factual_validation.validate_entities_kept, 'エヌビディアの目標株価を引き上げ', 'Barclays raises Nvidia price target')
        quiet(factual_validation.validate_entities_kept, 'バークレイズ、エヌビディアの目標株価を引き上げ', 'Barclays raises Nvidia price target')
        quiet(factual_validation.validate_entities_kept, 'Barclays、エヌビディアの目標株価を引き上げ', 'Barclays raises Nvidia price target')

    def test_the_retry_names_the_entity_and_the_mismatch_is_logged(self):
        with self.assertRaises(ValueError):
            out = StringIO()
            with redirect_stdout(out):
                try:
                    factual_validation.validate_entities_kept(AUDIT[0][0], AUDIT[0][1])
                finally:
                    logged = out.getvalue()
        self.assertIn('Barclays=バークレイズ', factual_validation.LAST_NAME_REJECTION[0])
        line = json.loads(logged.strip().splitlines()[-1])
        self.assertEqual(line['event'], 'TRANSLATION_ENTITY_MISMATCH')
        self.assertIn(['missing', 'barclays'], line['issues'])
        self.assertIn('Barclays=バークレイズ', headline_translation.POLICY)  # the retry prompt explains the detail

    def test_the_company_wire_headline_check_rejects_them(self):
        for wrong, en, right in AUDIT:
            with self.subTest(wrong=wrong):
                with self.assertRaises(ValueError):
                    quiet(company_wire.validated_translation, wrong, en)
                self.assertTrue(quiet(company_wire.validated_translation, right, en) is not None)

    def test_the_weekly_english_edition_keeps_the_names(self):
        with self.assertRaises(ValueError):
            quiet(factual_validation.validate_entities_kept, 'バークレイズはエヌビディアの目標株価を引き上げた。', 'Bank of America raised its Nvidia target.')
        quiet(factual_validation.validate_entities_kept, 'バークレイズはエヌビディアの目標株価を引き上げた。', 'Barclays raised its Nvidia target.')

    def test_ordinary_japanese_is_not_refused(self):
        for ja, en in [('マイクロン、2四半期連続で増益', 'Micron posts profit growth for second straight quarter'),
                       ('米国債利回りが低下', 'Treasury yields fall'),
                       ('米財務省、国債入札を拡大', 'Treasury Department expands bond auctions'),
                       ('JPモルガン、エヌビディアを推奨', 'JPMorgan recommends Nvidia'),
                       ('シティグループ、決算発表', 'Citigroup reports results')]:
            with self.subTest(ja=ja):
                self.assertEqual(translation_entities.issues(ja, en, kept=True), [])


class TaughtInEveryPrompt(unittest.TestCase):
    EXAMPLES = ('Barclays is never バンク・オブ・アメリカ', 'フェイフェイ・リー, never 費飛', '公認会計士, never CPAブリーフ',
                '米国債, never 財務省債', '第3四半期, never 3四半期')

    def test_the_prompts_carry_the_do_and_dont_examples(self):
        line = translation_entities.prompt_line()
        for example in self.EXAMPLES:
            self.assertIn(example, line)
        self.assertIn(line, company_wire.POLICY)
        self.assertIn('translation_entities.prompt_line()', (ROOT / 'scripts/research/headline_translation.py').read_text(encoding='utf-8'))
        self.assertIn(line, weekly_translate.POLICY)

    def test_the_shared_list_keeps_the_audited_entries_and_ships_in_the_image(self):
        data = json.loads((ROOT / 'lib/research/translation-glossary.json').read_text(encoding='utf-8'))
        keys = {e['key'] for e in data['entities']} | {t['key'] for t in data['glossary']}
        for key in ('barclays', 'bank-of-america', 'fei-fei-li', 'cpa', 'treasuries', 'quarter'):
            self.assertIn(key, keys)
        self.assertIn('COPY lib/research/translation-glossary.json lib/research/translation-glossary.json',
                      (ROOT / 'Dockerfile.research-monitor').read_text(encoding='utf-8'))


if __name__ == '__main__':
    unittest.main()
