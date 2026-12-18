"""Owner, Dec 18 (「日本語訳が怪しいな」): a market headline on the news timeline read 「マスク氏が訴えられる、Grok AIボットが自殺指南と
される主張に関連して」, the English word order of "Musk sued amid claims Grok AI bot coached man about suicide" copied clause by clause.
New translations (company wire and official headlines) must read as Japanese news headlines; stored ones are not re-sent for it."""
import os
import sys
import tempfile
import unittest
from datetime import datetime, timedelta, timezone
from pathlib import Path

sys.path.insert(0, str(Path(__file__).resolve().parents[1] / 'scripts' / 'research'))
import company_wire  # noqa: E402
import factual_validation  # noqa: E402
import headline_translation  # noqa: E402

MUSK_EN = 'Musk sued amid claims Grok AI bot coached man about suicide'
MUSK_JA_PRODUCTION = 'マスク氏が訴えられる、Grok AIボットが自殺指南とされる主張に関連して'

# English headline, word-for-word Japanese (rejected), Japanese-order Japanese (accepted).
CASES = (
    (MUSK_EN, MUSK_JA_PRODUCTION, 'マスク氏を提訴、AIボットのGrokが男性に自殺を指南したと主張'),
    ('Apple sued over claims Siri recorded private conversations',
     'アップルが訴えられる、Siriが私的な会話を録音したとの主張をめぐって', 'アップルを提訴、Siriが私的な会話を録音したと主張'),
    ('Nvidia shares slide amid fresh China export curbs',
     'エヌビディア株が下落、中国向けの新たな輸出規制の中で', '中国向け輸出規制の強化でエヌビディア株が下落'),
    ('Meta fined by EU regulators over data transfers',
     'メタがEU規制当局によって罰金を科される、データ移転に関して', 'EU規制当局、データ移転巡りメタに罰金'),
    ('Tesla recalls Cybertrucks after reports of loose panels',
     'テスラがサイバートラックをリコール、パネルが緩むとの報告を受けて', 'テスラ、パネルの緩みの報告受けサイバートラックをリコール'),
    ('Oil jumps as tensions rise in the Strait of Hormuz',
     '原油が急伸、ホルムズ海峡での緊張の高まりに伴い', 'ホルムズ海峡の緊張高まり原油が急伸'),
)


class HeadlineOrderTests(unittest.TestCase):
    def test_word_for_word_order_is_rejected(self):
        for title, literal, _ in CASES:
            with self.assertRaises(ValueError, msg=literal) as caught:
                company_wire.validated_translation(literal, title)
            self.assertEqual(str(caught.exception), 'unnatural-order')

    def test_japanese_order_is_accepted(self):
        for title, _, natural in CASES:
            self.assertEqual(company_wire.validated_translation(natural, title), natural)

    def test_ordinary_headlines_are_not_caught(self):
        # Shapes that appear on the site every day: a cause before the fact, a quote, a passive inside a clause, a closing label.
        for text in ('インディゴ、マイクロソフトAzure障害で269便を欠航', '「価格に下げ止まりがある」：専門家がイラン紛争下の石油市場リスクを分析',
                     'テキサスでのテスラ・サイバーキャブ事故、ロボタクシー拡大の最中に発生', '米連邦準備制度の引き締めを背景に中国、19カ月連続で貸出金利据え置きの見通し',
                     'ブラックベリー、需要増で利益・収益見通しを引き上げ', 'Carahsoft、2026年度Asanaパートナー・エクセレンス賞でライジングスターに選出',
                     'マスク氏、提訴される', 'ニューヨーク市が物議のアマゾン規制法を可決、消費者は遅配でより多く支払う可能性：調査'):
            factual_validation.validate_headline_order(text)

    def test_stored_headlines_are_not_requeued_for_this(self):
        # The rule costs nothing on stored copy: only new translations are checked (owner: no mass re-translation).
        for title, literal, _ in CASES:
            self.assertFalse(company_wire.stale_translation(literal, title), literal)

    def test_both_prompts_carry_the_rule(self):
        for text in (company_wire.POLICY, headline_translation.POLICY):
            self.assertIn(factual_validation.HEADLINE_ORDER_POLICY, text)
            self.assertIn('「〜に関連して」', text)
            self.assertIn('previousRejection unnatural-order', text)
        self.assertIn('unnatural-order', headline_translation.VALIDATION_FAILURES)

    def test_the_production_headline_is_corrected_once_without_a_model_call(self):
        fields = company_wire.REVIEWED_CORRECTIONS[MUSK_EN]
        self.assertEqual(company_wire.reviewed_fields(company_wire.article_id(MUSK_EN)), fields)
        with tempfile.TemporaryDirectory() as tmp:
            path = os.path.join(tmp, 'wire.db')
            now = datetime(2026, 12, 18, 6, 0, tzinfo=timezone.utc)
            with company_wire.connect(path) as db:
                company_wire.store(db, [{'ticker': 'MKT', 'source': 'stocknews', 'title': MUSK_EN, 'publisher': 'Skynews',
                                         'url': 'https://news.sky.com/story/musk-sued', 'published': now - timedelta(minutes=34)}],
                                   'Market', seen_at=now)
                company_wire.schema_translation(db)
                article = company_wire.article_id(MUSK_EN)
                db.execute('INSERT INTO company_wire_article_ja(article,title_ja,short_ja,model,created_at) VALUES(?,?,?,?,?)',
                           (article, MUSK_JA_PRODUCTION, 'マスク氏がGrok AI自殺指南で訴訟に', 'm', now.isoformat()))
                db.commit()
                self.assertEqual(company_wire.apply_reviewed_corrections(db), [article])
                self.assertEqual(company_wire.apply_reviewed_corrections(db), [], 'written once')
                row = db.execute('SELECT title_ja, short_ja FROM company_wire_article_ja WHERE article=?', (article,)).fetchone()
                self.assertEqual((row['title_ja'], row['short_ja']), (fields['title_ja'], fields['short_ja']))


if __name__ == '__main__':
    unittest.main()
