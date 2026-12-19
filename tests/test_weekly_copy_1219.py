"""週刊 Tech Phase PRO, owner review of the Dec 19 issue: the copy above the figures.

1. 「半導体ETFのSOXX、半導体ETFのSMHってのはちょっとくどい」: a label's descriptive part is written once per sentence.
2. 「そのすぐ下に同じこと書いてるのも微妙」「ただ表にしてるだけで同じこと書きすぎ」: 今週のひとこと and 今週の主な結論 repeated the index
   moves the bars and cards right below already show. The headline, the lead and the takeaways together repeat at most two of them
   (「2つくらいは被ってもいい」); the lead says in words what the week meant.
3. 「OracleのCloud Infrastructureが分かりづらい」: plain Japanese names; an English name left in the copy is flagged for the owner.
4. 「もし他に何か1つぐらいくわえる要素があるなら最高」: how many of the covered stocks rose and fell, under the takeaways."""
import json
import sys
import tempfile
import unittest
from datetime import date, timedelta
from pathlib import Path

sys.path.insert(0, str(Path(__file__).resolve().parents[1] / "scripts/research"))
sys.path.insert(0, str(Path(__file__).resolve().parent))
import weekly_generator as gen
import weekly_issues as weekly
import weekly_market as wm
from test_weekly_generator import ENV, FakeModel, daily_series, model_output, publish_flash
from test_weekly_quality import NOV21, NVDA, make_db

RALLY = {"QQQ": 5.8, "SPY": 3.1, "SMH": 10.2, "SOXX": 11.2, "XAU/USD": 0.4, "XAG/USD": 1.1, "BTC/USD": -2.0, "MU": 14.6, "NVDA": 9.8, "AMD": 8.7,
         "ORCL": -3.2, "MSFT": -1.1, "AMZN": -0.6, "PLTR": -0.4}


def rally_prices(week="2026-11-16"):
    """A Twelve Data stand-in for a rally week (the Dec 19 issue's moves): each symbol flat at 100, then its own change in the issue's week."""
    start = date(2019, 12, 30)
    weeks = (date.fromisoformat(week) - start).days // 7 + 1

    def closes(pct):
        # A larger rally ten weeks earlier (given back the week after): this week's move is notable but no record.
        flat = [100.0] * (weeks - 1)
        flat[-10] = 125.0
        return flat + [round(100.0 * (1 + pct / 100), 4)]

    def transport(path, params):
        symbols = params["symbol"].split(",")
        body = {symbol: daily_series(closes(RALLY.get(symbol, 2.5)), start.isoformat()) for symbol in symbols}
        return body[symbols[0]] if len(symbols) == 1 else body
    return transport


def rally_market():
    return wm.compute(date(2026, 11, 21), transport=rally_prices())


SOXX_LEAD = ("半導体ETFのSOXXは週間で11.2%上昇し、半導体ETFのSMHも10.2%上昇しました。QQQは5.8%上昇し、エヌビディアの決算が半導体の反発を"
             "牽引したと報じられています。AI投資の実需と規制リスクを分けて見る週です。")


# A headline in words (owner, Dec 19: the headline repeats no chart figure and fits one line at 390px).
WORDS_HEADLINE = "半導体株に資金が戻る"


class Base(unittest.TestCase):
    def setUp(self):
        self.temp = tempfile.TemporaryDirectory()
        self.db = make_db(Path(self.temp.name) / "w.sqlite")
        publish_flash(self.db, 1, NVDA, "2026-11-17T21:22:03+00:00")
        self.db.commit()
        self.market = rally_market()

    def tearDown(self):
        self.db.close()
        self.temp.cleanup()

    def compose(self, output, lenient=True):
        evidence = gen.collect(self.db, NOV21)
        quote = "\n".join(wm.lines(self.market))
        evidence.append({"id": f"E{len(evidence) + 1}", "kind": "market", "label": "market", "url": "", "quote": quote, "facts": [], "text": quote, "ticker": ""})
        return gen.compose(output, evidence, [], lenient=lenient, date="2026-11-21", market=self.market)

    def copy_figures(self, headline, lead, parts):
        summary = next((p for p in parts if p["section"] == "summary"), {"body": ""})
        return sum(wm.figure_count(text, self.market) for text in (headline, lead, summary["body"]))


class LabelTests(unittest.TestCase):
    def test_a_label_is_described_once_per_sentence(self):
        self.assertEqual(wm.once("半導体ETFのSOXXは週間で11.2%上昇し、半導体ETFのSMHも10.2%上昇しました。"),
                         "半導体ETFのSOXXは週間で11.2%上昇し、SMHも10.2%上昇しました。")
        self.assertEqual(wm.once("半導体ETFのSOXXと半導体ETFのSMHが上げました。半導体ETFのSMHは強い?!"),
                         "半導体ETFのSOXXとSMHが上げました。半導体ETFのSMHは強い?!", "the next sentence may name it again")
        self.assertEqual(wm.once("NASDAQ100に連動するQQQとS&P500に連動するSPY"), "NASDAQ100に連動するQQQとS&P500に連動するSPY", "different labels stay")

    def test_the_figures_the_charts_show_are_counted_only_as_percentages(self):
        market = rally_market()
        self.assertEqual(wm.figure_count("SOXXは11.2%、SMHは+10.2%、売上高は11.2億ドル、2026年", market), 2)
        self.assertEqual(wm.figure_count("売上は111.2%増", market), 0, "a longer number is not a chart figure")
        # SK hynix is counted from its U.S. ADR SKHY (owner, Dec 19: 「SKHYで上場してるのになぜかない判定」).
        self.assertEqual(wm.breadth(market), {"total": 22, "up": 18, "down": 4, "watched": 22, "left": []})
        import deep_analysis
        self.assertEqual(list(wm.COVERED), deep_analysis.ROSTER, "the owner's 22 companies, in the owner's order, SKHY included")
        market["missing"], market["covered"] = ["DELL"], 21
        self.assertEqual(wm.breadth(market)["left"], ["DELL"], "only a stock without this week's close is named")


class LeadTests(Base):
    def test_a_lead_that_lists_the_charts_figures_under_the_headline_keeps_only_what_it_adds(self):
        output = model_output(headline=WORDS_HEADLINE, lead=SOXX_LEAD, parts=[])
        with self.assertRaises(ValueError) as caught:
            self.compose(output, lenient=False)
        self.assertEqual(str(caught.exception), "repeats-chart-figures")
        headline, lead, parts, notes, _ = self.compose(output)
        self.assertEqual(headline, WORDS_HEADLINE)
        self.assertNotIn("QQQは5.8%", lead, "the third figure goes")
        self.assertIn("AI投資の実需と規制リスク", lead)
        self.assertLessEqual(self.copy_figures(headline, lead, parts), wm.MAX_CHART_FIGURES)
        self.assertTrue(any("repeats-chart-figures" in line and line.startswith("【要確認】導入文から") for line in notes), notes)

    def test_a_lead_in_words_under_a_headline_with_the_move_is_kept_as_written(self):
        lead = "エヌビディアを先頭に、半導体株へ資金が戻った週でした。輸出規制の報道もあり、実需と規制リスクを分けて見たいところです。"
        output = model_output(headline=WORDS_HEADLINE, lead=lead, parts=[])
        headline, kept, _, notes, _ = self.compose(output, lenient=False)
        self.assertEqual(kept, lead)
        self.assertFalse(any("omits-market-move" in line or "repeats-chart-figures" in line for line in notes))

    def test_a_lead_that_says_nothing_about_the_market_is_still_replaced(self):
        output = model_output(headline=WORDS_HEADLINE, lead="NVDAの決算は強めでした。", parts=[])
        with self.assertRaises(ValueError):
            self.compose(output, lenient=False)
        headline, lead, parts, notes, _ = self.compose(output)
        self.assertTrue(any("omits-market-move" in line for line in notes))
        self.assertLessEqual(self.copy_figures(headline, lead, parts), wm.MAX_CHART_FIGURES)


class TakeawayTests(Base):
    def test_takeaways_that_repeat_the_charts_are_left_out_and_the_rest_add_what_the_charts_do_not_show(self):
        output = model_output(headline=WORDS_HEADLINE, lead="QQQは5.8%上昇し、半導体株へ資金が戻った週でした。", parts=[])
        output["takeaways"] = [
            {"text": "半導体ETFのSOXXは週間で11.2%上昇し、QQQの5.8%上昇を上回りました。", "evidenceIds": ["E2"]},
            {"text": "NVDAの売上高は$115.8Bで、AI投資の実需が続いているという見方です。", "evidenceIds": ["E1"]}]
        headline, lead, parts, notes, _ = self.compose(output)
        summary = next(p for p in parts if p["section"] == "summary")
        self.assertEqual([item["text"] for item in summary["items"]], ["NVDAの売上高は$115.8Bで、AI投資の実需が続いているという見方です。"])
        self.assertEqual(self.copy_figures(headline, lead, parts), 1, "the market-only takeaway goes; the lead keeps its one figure")
        self.assertTrue(any("repeats-chart-figures" in line and "今週の主な結論" in line for line in notes), notes)

    def test_an_english_business_name_is_flagged_for_the_owner(self):
        output = model_output(headline=WORDS_HEADLINE, lead="半導体株へ資金が戻った週でした。", parts=[])
        output["takeaways"] = [{"text": "NVDAのData Center事業は売上高$115.8Bを支えたという見方です。", "evidenceIds": ["E1"]}]
        _, _, parts, notes, _ = self.compose(output)
        self.assertTrue(any("english-name" in line and "Data Center" in line for line in notes), notes)
        self.assertEqual(gen.ENGLISH_NAME.findall("NVDAとSOXX、オラクルのクラウド事業(OCI)"), [], "tickers and plain Japanese pass")
        self.assertEqual(gen.ENGLISH_NAME.findall("OracleのCloud Infrastructure"), ["Cloud Infrastructure"])

    def test_english_company_and_business_names_are_written_in_plain_japanese(self):
        self.assertEqual(gen.plain_names("OracleのCloud Infrastructureは146%増、NVIDIAとMicronが上昇。NVDAとORCLは記号のまま。"),
                         "オラクルのクラウド事業（OCI）は146%増、エヌビディアとマイクロンが上昇。NVDAとORCLは記号のまま。")
        self.assertEqual(gen.plain_names("Dellicious Oracles"), "Dellicious Oracles", "only whole names")
        output = model_output(headline=WORDS_HEADLINE, lead="NVIDIAを先頭に、半導体株へ資金が戻った週でした。", parts=[])
        output["takeaways"] = [{"text": "NVDAの売上高は$115.8Bで、NVIDIAのAI需要が続いているという見方です。", "evidenceIds": ["E1"]}]
        _, lead, parts, notes, _ = self.compose(output)
        self.assertEqual(lead, "エヌビディアを先頭に、半導体株へ資金が戻った週でした。")
        self.assertEqual(parts[0]["items"][0]["text"], "NVDAの売上高は$115.8Bで、エヌビディアのAI需要が続いているという見方です。")
        self.assertFalse(any("english-name" in line for line in notes))

    def test_the_breadth_of_the_covered_stocks_sits_under_the_takeaways_and_survives_the_stored_copy(self):
        output = model_output(headline=WORDS_HEADLINE, lead="半導体株へ資金が戻った週でした。", parts=[])
        output["takeaways"] = [{"text": "NVDAの売上高は$115.8Bで、AI投資の実需が続いているという見方です。", "evidenceIds": ["E1"]}]
        _, _, parts, _, _ = self.compose(output)
        summary = parts[0]
        self.assertEqual(summary["section"], "summary")
        self.assertEqual(summary["breadth"], {"total": 22, "up": 18, "down": 4, "watched": 22, "left": []})
        stored = weekly.validate({"date": "2026-11-21", "headline": "h", "lead": "l", "parts": [summary], "sources": []})
        self.assertEqual(stored["parts"][0]["breadth"], summary["breadth"])
        for bad in ({"total": 3, "up": 2, "down": 2}, {"total": 0, "up": 0, "down": 0}, {"total": 3, "up": "2", "down": 1}, [1, 2],
                    {**summary["breadth"], "watched": 23}, {**summary["breadth"], "left": ["sk"]}):
            with self.assertRaises(ValueError):
                weekly.validate({"date": "2026-11-21", "headline": "h", "lead": "l", "parts": [{**summary, "breadth": bad}], "sources": []})


class PolicyTests(Base):
    def test_the_model_is_asked_for_a_lead_in_words_takeaways_beyond_the_charts_labels_once_and_plain_names(self):
        model = FakeModel(model_output(parts=[]))
        gen.generate(self.db, NOV21, transport=model, env=ENV, market=self.market)
        instructions = model.calls[0]["instructions"]
        self.assertIn("lead(今週のひとこと)は、headline と同じことを繰り返しません", instructions)
        self.assertIn("図にある騰落率を書いてよいのは2回まで", instructions)
        self.assertIn("全角13文字以内", instructions)
        self.assertIn("focusCompanies", instructions)
        self.assertIn("「半導体ETFのSOXXとSMH」", instructions)
        self.assertIn("オラクルのクラウド事業(OCI)", instructions)
        self.assertIn("takeaways には書きません", instructions)
        self.assertTrue(json.loads(model.calls[0]["input"])["marketNotable"])


if __name__ == "__main__":
    unittest.main()
