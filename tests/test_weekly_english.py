"""週刊 Tech Phase PRO in English (owner, Nov 30): made when a draft is generated, kept with the issue, stale after the owner's edit and made
again on publication, numbers and tickers checked like the Japanese copy, the Japanese shown when the English is missing, a dry-run backfill."""
import contextlib
import io
import json
import sys
import tempfile
import unittest
from pathlib import Path

sys.path.insert(0, str(Path(__file__).resolve().parents[1] / "scripts/research"))
sys.path.insert(0, str(Path(__file__).resolve().parent))
import weekly_issues as weekly
import weekly_translate as en
from test_weekly_issues import issue

ENV = {"OPENAI_API_KEY": "sk-test-" + "x" * 30, "RESEARCH_DEEP_MODEL": "test-model-1"}
ENGLISH = {
    "MU決算と、ADPからPCEで変わった相場": "MU results, and a market that turned between ADP and PCE",
    "MUは次四半期も増収増益を見込む決算です。": "MU's results point to higher sales and profit again next quarter.",
    "MUの決算": "MU results", "利益率の小幅な低下を分けて確認します。": "We look at the small dip in margins separately.",
    "売上": "Revenue", "会社見通し 615億ドル ±15億ドル": "Company outlook $61.5B ±$1.5B", "前週比だけ": "Week over week only",
    "ADPからPCEまでの15分": "The 15 minutes from ADP to PCE", "強い結果": "A strong result",
    "雇用の強さで、金利が意識されました。": "Strong hiring put interest rates in focus.", "その後": "After that", "受け止めが変わった": "The reading changed",
    "売上の伸び": "Revenue growth", "売上(億ドル)": "Revenue (USD)", "見通しの幅は 600〜630億ドル": "The outlook range is $60B to $63B",
    "今回": "This quarter", "見通し": "Outlook", "次の予定": "Coming up", "米雇用統計": "U.S. jobs report",
    "今週の締めになる指標です。": "The indicator that closes the week.", "ひとこと": "In a word",
    "結論から言うと、慌てる週ではありません。": "In short, this is not a week to panic.", "ルールを開いて、一度だけ深呼吸。": "Open your rules and take one deep breath.",
}


class FakeTranslator:
    def __init__(self, table=ENGLISH, fail=False):
        self.table, self.fail, self.calls = dict(table), fail, []

    def __call__(self, payload, key):
        self.calls.append(payload)
        if self.fail:
            raise TimeoutError("timed out")
        segments = json.loads(payload["input"])["segments"]
        return {"status": "completed", "usage": {"input_tokens": 900, "output_tokens": 400},
                "output_text": json.dumps({"segments": [{"id": s["id"], "en": self.table.get(s["ja"], "")} for s in segments]})}


class EnglishEditionTests(unittest.TestCase):
    def setUp(self):
        self.temp = tempfile.TemporaryDirectory()
        self.path = Path(self.temp.name) / "weekly.sqlite"
        self.db = weekly.connect(self.path)

    def tearDown(self):
        self.db.close(); self.temp.cleanup()

    def generated(self):
        return weekly.save_draft(self.db, {**issue(), "auto": True, "publishNow": False})["item"]

    def row(self, issue_id):
        return self.db.execute("SELECT * FROM weekly_issues WHERE id=?", (issue_id,)).fetchone()

    def test_a_generated_draft_is_translated_once_and_readers_get_english_with_the_numbers_unchanged(self):
        draft = self.generated()
        self.assertEqual(draft["english"]["state"], "pending")
        model = FakeTranslator()
        self.assertEqual(en.translate(self.db, draft["id"], model, ENV, now=1000), "done")
        self.assertEqual(len(model.calls), 1)
        sent = json.loads(model.calls[0]["input"])["segments"]
        self.assertNotIn("Micron", [s["ja"] for s in sent], "no Japanese, nothing sent")
        self.assertEqual(model.calls[0]["instructions"], en.POLICY)
        self.assertEqual(model.calls[0]["prompt_cache_key"], en.PROMPT_CACHE_KEY)
        weekly.publish(self.db, {"id": draft["id"]})
        read = weekly.member_issues(self.db)
        english = read["issue"]["en"]
        self.assertEqual(english["headline"], "MU results, and a market that turned between ADP and PCE")
        self.assertEqual(read["issue"]["headline"], issue()["headline"], "the Japanese original is kept")
        self.assertEqual(read["issues"][0]["headlineEn"], english["headline"])
        card = english["parts"][0]["cards"][0]
        # 542.29億ドル -> 54.229B USD, its outlook 615億ドル -> 61.5B USD: the same quantities, restated by the code, never by the model.
        self.assertEqual((card["value"], card["outlook"], card["unit"]), (54.229, 61.5, "B USD"))
        self.assertEqual(card["range"], "Company outlook $61.5B ±$1.5B")
        self.assertEqual(english["parts"][0]["cards"][1]["value"], 12)
        self.assertEqual([b["value"] for b in english["parts"][2]["bars"]], [54.229, 61.5])
        self.assertEqual(english["parts"][3]["items"][0]["date"], "2026-10-02")
        self.assertEqual(english["parts"][1]["points"][0]["when"], "ADP")
        usage = self.db.execute("SELECT lane,ref FROM llm_usage").fetchall()
        self.assertEqual([tuple(r) for r in usage], [("weekly-en", f"weekly-en:{draft['id']}")])
        # The same Japanese is never sent again.
        self.assertEqual(en.translate(self.db, draft["id"], model, ENV, now=2000), "fresh")
        self.assertEqual(len(model.calls), 1)

    def test_a_changed_number_or_a_dropped_ticker_keeps_that_text_in_japanese_and_the_owner_sees_where(self):
        draft = self.generated()
        table = {**ENGLISH, "会社見通し 615億ドル ±15億ドル": "Company outlook $65.1B ±$1.5B",
                 "MUは次四半期も増収増益を見込む決算です。": "The chipmaker expects higher sales and profit again next quarter.",
                 "ルールを開いて、一度だけ深呼吸。": "ルールを開いて、深呼吸。"}
        self.assertEqual(en.translate(self.db, draft["id"], FakeTranslator(table), ENV, now=1000), "partial")
        owner = weekly.owner_view(self.db, "2026-10-01")["drafts"][0]
        self.assertEqual(owner["english"]["state"], "fresh")
        self.assertEqual(sorted(owner["english"]["kept"]), ["lead", "p0.cards0.range", "p5.text"])
        self.assertEqual(owner["en"]["lead"], issue()["lead"], "the Japanese stays where the English failed")
        self.assertEqual(owner["en"]["parts"][0]["cards"][0]["range"], "会社見通し 615億ドル ±15億ドル")
        self.assertEqual(owner["en"]["headline"], ENGLISH[issue()["headline"]])

    def test_the_owners_edit_makes_the_english_stale_and_publication_asks_for_it_again(self):
        draft = self.generated()
        en.translate(self.db, draft["id"], FakeTranslator(), ENV, now=1000)
        edited = weekly.save_draft(self.db, {**issue(), "id": draft["id"], "lead": "MUは来期も増収増益を見込みます。"})["item"]
        self.assertNotIn("en", edited, "stale English is never shown")
        self.assertEqual(edited["english"]["state"], "stale")
        weekly.publish(self.db, {"id": draft["id"]})
        self.assertNotIn("en", weekly.member_issues(self.db)["issue"], "the reader gets the Japanese meanwhile")
        self.assertEqual(self.row(draft["id"])["en_state"], "wanted")
        table = {**ENGLISH, "MUは来期も増収増益を見込みます。": "MU expects higher sales and profit next year too."}
        model = FakeTranslator(table)
        self.assertEqual(en.run_pending(self.path, model, ENV, now=5000), "done")
        self.assertEqual(weekly.member_issues(self.db)["issue"]["en"]["lead"], "MU expects higher sales and profit next year too.")
        self.assertEqual(en.run_pending(self.path, model, ENV, now=6000), "idle")
        self.assertEqual(len(model.calls), 1)

    def test_a_failed_request_is_not_sent_again_for_the_same_japanese(self):
        draft = self.generated()
        broken = FakeTranslator(fail=True)
        self.assertEqual(en.run_pending(self.path, broken, ENV, now=1000), "failed")
        self.assertEqual(en.run_pending(self.path, broken, ENV, now=2000), "idle")
        self.assertEqual(len(broken.calls), 1)
        self.assertEqual(weekly.owner_view(self.db, "2026-10-01")["drafts"][0]["english"]["state"], "failed")
        # Publishing the same Japanese does not send it again either.
        weekly.publish(self.db, {"id": draft["id"]})
        self.assertEqual(en.run_pending(self.path, broken, ENV, now=3000), "idle")
        self.assertEqual(len(broken.calls), 1)

    def test_issues_published_before_the_english_edition_are_left_alone_until_the_backfill(self):
        old = weekly.save_draft(self.db, issue())["item"]
        weekly.publish(self.db, {"id": old["id"]})
        self.db.execute("UPDATE weekly_issues SET en_state='' WHERE id=?", (old["id"],)); self.db.commit()
        model = FakeTranslator()
        self.assertEqual(en.run_pending(self.path, model, ENV), "idle")
        self.assertEqual(model.calls, [])
        out = io.StringIO()
        with contextlib.redirect_stdout(out):
            self.assertEqual(en.main(["--db", str(self.path), "--number", "1"]), 0)
        self.assertIn("issue 1 (2026-10-01):", out.getvalue())
        self.assertIn("dry run: nothing sent", out.getvalue())
        self.assertEqual(self.row(old["id"])["en"], "")

    def test_the_cost_guards_the_daily_limit_and_the_off_switch(self):
        first, second = self.generated(), weekly.save_draft(self.db, {**issue(headline="別の号"), "auto": True, "publishNow": False})["item"]
        model = FakeTranslator()
        limited = {**ENV, "WEEKLY_TRANSLATION_DAILY_LIMIT": "1"}
        self.assertEqual(en.translate(self.db, first["id"], model, limited, now=10_000), "done")
        self.assertEqual(en.translate(self.db, second["id"], model, limited, now=10_100), "limit")
        self.assertEqual(en.translate(self.db, second["id"], model, {**ENV, "WEEKLY_TRANSLATION_ENABLED": "false"}, now=10_200), "off")
        self.assertEqual(len(model.calls), 1)
        self.assertIsNone(en.configuration({"WEEKLY_TRANSLATION_ENABLED": "true"}))
        self.assertEqual(en.configuration({**ENV, "WEEKLY_TRANSLATION_MODEL": "translate-model"})[1], "translate-model")

    def test_english_text_checks(self):
        en.check("NVDAの売上は1,300億ドル", "NVDA revenue was $130B")
        for ja, english in (("NVDAの売上は1,300億ドル", "NVDA revenue was $131B"), ("NVDAの売上は1,300億ドル", "Nvidia revenue was $130B"),
                            ("売上は12%増えました", "Revenue rose."), ("売上", "売上"), ("売上", "")):
            with self.assertRaises(ValueError, msg=english):
                en.check(ja, english)
        self.assertEqual(en.money_unit("億ドル"), (10 ** 8, "USD"))
        self.assertEqual(en.money_unit("億円"), (10 ** 8, "JPY"))
        self.assertIsNone(en.money_unit("%"))
        estimate = en.estimate(issue(), (1.0, 0.1, 8.0))
        self.assertTrue(estimate[0] > 300 and estimate[1] > 200 and 0 < estimate[2] < 0.05)


if __name__ == "__main__":
    unittest.main()
