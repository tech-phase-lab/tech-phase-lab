"""週刊 Tech Phase PRO, owner review of the remade Dec 19 draft (06:44 UTC), which came out worse than the published issue.

1. 「タイトルが2行」: 「半導体ETFのSOXXが11.2%上昇」 wrapped at 390px and only repeated a bar. The headline fits one line (measured width) and
   carries no chart figure; the model gives two alternatives in the same call, then a plain headline built here.
2. 「SKハイニックスはSKHYで上場してるのになぜかない判定」: SKHY is counted like the other 21.
3. 「写真が1つに減った」: a text that compares two watched companies shows both photos.
4. The same figure (OCI 146%/100億ドル) in 今週の主な結論 and again in a later section: said once, the section and its photos kept.
5. 「マイクロンとエヌビディアに関する考察が消えてる。オラクルなんかよりこっちのほうが大事」: a takeaway resting on results keeps its point
   when a chart figure is taken out of it; the week's most important watched companies (semiconductors first) are given to the model, their
   texts come first and are kept, and the owner is told when one is missing."""
import sys
import unittest
from datetime import date
from decimal import Decimal
from pathlib import Path

sys.path.insert(0, str(Path(__file__).resolve().parents[1] / "scripts/research"))
sys.path.insert(0, str(Path(__file__).resolve().parent))
import weekly_generator as gen
import weekly_market as wm
from test_weekly_copy_1219 import rally_market
from test_weekly_generator import model_output, part

ORCL_QUOTE = "オラクルのクラウド事業(OCI)の売上高は146%増の100億ドルでした。次四半期のクラウド売上高成長率は+75%〜+81%の見通しです。"
MU_QUOTE = "マイクロンの売上高は予想を上回り、HBMの需要が続いています。データセンター向けが伸びました。"
NVDA_QUOTE = "エヌビディアの中国向け輸出の承認を巡る報道がありました。半導体の反発を牽引したと報じられています。"


def evidence(market):
    quote = "\n".join(wm.lines(market))
    return [{"id": "E1", "kind": "analysis", "label": "ORCL", "url": "https://example.com/orcl", "quote": ORCL_QUOTE, "facts": [], "text": ORCL_QUOTE, "ticker": "ORCL"},
            {"id": "E2", "kind": "analysis", "label": "MU", "url": "https://example.com/mu", "quote": MU_QUOTE, "facts": [], "text": MU_QUOTE, "ticker": "MU"},
            {"id": "E3", "kind": "news", "label": "NVDA", "url": "https://example.com/nvda", "quote": NVDA_QUOTE, "facts": [], "text": NVDA_QUOTE, "ticker": "NVDA"},
            {"id": "E4", "kind": "market", "label": "market", "url": "", "quote": quote, "facts": [], "text": quote, "ticker": ""}]


def remade_output(**over):
    """The remade draft as the owner saw it (screenshots, Dec 19 06:44 UTC), as the model's answer."""
    value = model_output(
        headline="半導体ETFのSOXXが11.2%上昇", headlineAlternatives=[],
        lead="エヌビディアを先頭に、半導体株へ資金が戻った週でした。オラクルの決算もAI向けの計算需要の強さを示しました。",
        parts=[part("text", heading="オラクルはクラウド供給の拡大を、次の成長へつなげられるでしょうか?",
                    body="オラクルのクラウド事業(OCI)の売上高は146%増の100億ドルでした。次四半期のクラウド売上高成長率は+75%〜+81%の見通しです。\n"
                         "供給を増やせるかが、次の焦点という見方です。", evidenceIds=["E1"])])
    value["takeaways"] = [{"text": "オラクルのクラウド事業(OCI)は146%増の100億ドルとなり、AI向けの計算需要が続いているという見方です。", "evidenceIds": ["E1"]}]
    value.update(over)
    return value


class Base(unittest.TestCase):
    def setUp(self):
        self.market = rally_market()

    def compose(self, output, lenient=True):
        return gen.compose(output, evidence(self.market), [], lenient=lenient, date="2026-11-21", market=self.market)


class HeadlineTests(Base):
    def test_the_width_matches_the_phone_measurement(self):
        # Chrome, serif at 23.4px (390px phone): 12.72, 14.09 and 13.37 full-width characters; the line holds 13.4.
        self.assertAlmostEqual(gen.headline_width("ナスダック100が週間5.8%高"), 12.72, delta=0.1)
        self.assertAlmostEqual(gen.headline_width("半導体ETFのSOXXが11.2%上昇"), 14.09, delta=0.1)
        self.assertAlmostEqual(gen.headline_width("11/7号：MU決算と米雇用統計"), 13.37, delta=0.1)

    def test_a_headline_that_wraps_or_repeats_a_bar_gives_way_to_an_alternative(self):
        output = remade_output(headlineAlternatives=["半導体に資金、主役はMU", "AI需要が半導体を押し上げ"])
        with self.assertRaises(ValueError):
            self.compose(remade_output(), lenient=False)
        headline, _, _, notes, _ = self.compose(output)
        self.assertEqual(headline, "半導体に資金、主役はMU")
        self.assertLessEqual(gen.headline_width(headline), gen.HEADLINE_MAX)
        self.assertEqual(wm.figure_count(headline, self.market), 0)
        self.assertTrue(any("headline-alternative" in line for line in notes), notes)

    def test_with_no_usable_candidate_the_plain_headline_is_the_move_in_words_on_one_line(self):
        headline, _, _, notes, _ = self.compose(remade_output())
        self.assertEqual(headline, "半導体株が大きく上昇")
        self.assertTrue(any(line.startswith("【定型文】見出しは") for line in notes), notes)

    def test_a_published_style_headline_with_the_index_figure_is_no_longer_used(self):
        self.assertEqual(gen.headline_problem("ナスダック100が週間5.8%高", self.market), "headline-repeats-chart-figure")
        self.assertEqual(gen.headline_problem("決算は強めでした", self.market), "omits-market-move")
        self.assertEqual(gen.headline_problem("半導体株に資金が戻る", self.market), "")


class SkHynixTests(unittest.TestCase):
    def test_skhy_is_counted_and_no_note_says_it_has_no_us_close(self):
        market = rally_market()
        self.assertIn("SKHY", wm.COVERED)
        self.assertIn("SKHY", {item["symbol"] for item in market["stocks"]})
        self.assertEqual(wm.breadth(market)["left"], [])
        self.assertEqual(wm.breadth(market)["total"], 22)
        self.assertEqual(wm.breadth({**market, "covered": 21, "missing": ["SKHY"]})["left"], ["SKHY"], "only a missing close is noted")


class SectionTests(Base):
    def test_a_figure_in_the_takeaways_is_not_repeated_in_a_later_section_and_the_section_stays(self):
        _, _, parts, notes, _ = self.compose(remade_output())
        oracle = next(p for p in parts if p["type"] == "text" and p.get("section") != "summary")
        summary = parts[0]
        self.assertIn("146%", summary["items"][0]["text"])
        self.assertNotIn("146%", oracle["body"])
        self.assertIn("供給を増やせるか", oracle["body"])
        self.assertEqual(oracle["tickers"], ["ORCL"], "the section and its photo stay")
        self.assertTrue(any("repeats-section-figures" in line for line in notes), notes)

    def test_a_takeaway_repeated_by_a_section_with_a_conclusion_heading_points_to_it_in_words(self):
        output = remade_output()
        output["parts"][0]["heading"] = "オラクルはクラウドの供給拡大が次の焦点"
        _, _, parts, _, _ = self.compose(output)
        self.assertEqual(parts[0]["items"][0]["text"], "オラクルはクラウドの供給拡大が次の焦点。")
        self.assertIn("146%", next(p for p in parts if p["type"] == "text" and p["section"] != "summary")["body"])

    def test_a_text_that_compares_two_watched_companies_shows_both_photos(self):
        output = remade_output(parts=[part("text", heading="反発の中心は半導体、ただし規制の報道は残りました",
                                           body="マイクロンはHBMの需要が続いています。エヌビディアは中国向け輸出の承認を巡る報道がありました。", evidenceIds=["E2"])])
        _, _, parts, _, _ = self.compose(output)
        self.assertEqual(next(p for p in parts if p["type"] == "text" and p["section"] != "summary")["tickers"], ["MU", "NVDA"])


class FocusTests(Base):
    def test_semiconductors_come_first_among_the_watched_companies_with_material(self):
        self.assertEqual(gen.focus_companies(evidence(self.market), self.market), ["MU", "NVDA", "ORCL"])

    def test_the_owner_is_told_when_the_focus_companies_have_no_analysis(self):
        _, _, _, notes, _ = self.compose(remade_output())
        self.assertTrue(any("focus-missing" in line and "マイクロン" in line and "エヌビディア" in line for line in notes), notes)

    def test_the_focus_analysis_comes_before_oracle_and_survives_when_parts_give_way(self):
        semis = part("text", heading="反発の中心は半導体、ただし規制の報道は残りました",
                     body="マイクロンはHBMの需要が続いています。エヌビディアは中国向け輸出の承認を巡る報道がありました。", evidenceIds=["E2", "E3"])
        output = remade_output()
        output["parts"] = output["parts"] + [semis]
        _, _, parts, notes, _ = self.compose(output)
        texts = [p["heading"] for p in parts if p["type"] == "text" and p["section"] != "summary"]
        self.assertEqual(texts[0], semis["heading"])
        self.assertFalse(any("focus-missing" in line for line in notes))
        filler = [part("text", heading=f"オラクルの話{i}", body="供給を増やせるかが焦点という見方です。", evidenceIds=["E1"]) for i in range(10)]
        output["parts"] = filler + [semis]
        _, _, parts, _, _ = self.compose(output)
        self.assertIn(semis["heading"], [p.get("heading") for p in parts], "the focus analysis is never the part that gives way")

    def test_a_takeaway_resting_on_results_keeps_its_point_without_the_chart_figure(self):
        output = remade_output(lead="QQQは5.8%上昇し、SOXXも11.2%上昇しました。半導体株へ資金が戻った週でした。")
        output["takeaways"] = [{"text": "SMHは10.2%上昇し、マイクロンはHBMの需要が続いているという見方です。", "evidenceIds": ["E2", "E4"]}]
        _, _, parts, _, _ = self.compose(output)
        self.assertEqual(parts[0]["items"][0]["text"], "SMHは上昇し、マイクロンはHBMの需要が続いているという見方です。")


if __name__ == "__main__":
    unittest.main()
