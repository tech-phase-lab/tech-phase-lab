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


class Sequence(FakeTranslator):
    """Answers each request from the next table in turn; None makes that request fail."""
    def __init__(self, tables):
        super().__init__({})
        self.tables = list(tables)

    def __call__(self, payload, key):
        self.calls.append(payload)
        table = self.tables[len(self.calls) - 1] if len(self.calls) <= len(self.tables) else self.tables[-1]
        if table is None:
            raise TimeoutError("timed out")
        segments = json.loads(payload["input"])["segments"]
        return {"status": "completed", "usage": {"input_tokens": 900, "output_tokens": 400},
                "output_text": json.dumps({"segments": [{"id": s["id"], "en": table.get(s["ja"], "")} for s in segments]})}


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

    def test_texts_that_fail_the_checks_are_asked_once_more_and_only_they(self):
        draft = self.generated()
        bad = {**ENGLISH, "会社見通し 615億ドル ±15億ドル": "Company outlook $65.1B ±$1.5B", "ルールを開いて、一度だけ深呼吸。": "ルールを開いて、深呼吸。"}
        model = Sequence([bad, ENGLISH])
        self.assertEqual(en.translate(self.db, draft["id"], model, ENV, now=1000), "done")
        self.assertEqual(len(model.calls), 2)
        again = [s["id"] for s in json.loads(model.calls[1]["input"])["segments"]]
        self.assertEqual(sorted(again), ["p0.cards0.range", "p5.text"], "the recheck sends only the texts that failed")
        weekly.publish(self.db, {"id": draft["id"]})
        english = weekly.member_issues(self.db)["issue"]["en"]
        self.assertEqual(english["parts"][0]["cards"][0]["range"], "Company outlook $61.5B ±$1.5B")
        self.assertEqual(english["parts"][5]["text"], ENGLISH["ルールを開いて、一度だけ深呼吸。"])
        self.assertEqual(self.db.execute("SELECT COUNT(*) FROM llm_usage").fetchone()[0], 2)

    def test_texts_that_still_fail_never_reach_readers_mixed_with_japanese_and_the_owner_sees_where(self):
        draft = self.generated()
        bad = {**ENGLISH, "会社見通し 615億ドル ±15億ドル": "Company outlook $65.1B ±$1.5B",
               "MUは次四半期も増収増益を見込む決算です。": "The chipmaker expects higher sales and profit again next quarter."}
        model = Sequence([bad, bad, bad, bad])
        self.assertEqual(en.translate(self.db, draft["id"], model, ENV, now=1000), "checks")
        self.assertEqual(len(model.calls), 2)
        owner = weekly.owner_view(self.db, "2026-10-01")["drafts"][0]
        self.assertEqual(owner["english"]["state"], "checks")
        self.assertEqual(sorted(owner["english"]["kept"]), ["lead", "p0.cards0.range"])
        self.assertNotIn("en", owner, "no English issue with Japanese texts in it")
        weekly.publish(self.db, {"id": draft["id"]})
        self.assertNotIn("en", weekly.member_issues(self.db)["issue"], "readers get the Japanese (the page adds the 'isn't ready yet' line)")
        # Dec 13 (owner: every issue gets its English by itself): the publication gives the issue one fresh round of its own (the draft's
        # tries do not count), then never again for this Japanese: not by the loop, not by a direct call.
        self.assertEqual(en.run_pending(self.path, model, ENV, now=1060), "checks")
        self.assertEqual(len(model.calls), 4)
        for minute in range(2, 40):
            self.assertIn(en.run_pending(self.path, model, ENV, now=1000 + minute * 60), ("idle",))
        self.assertEqual(en.translate(self.db, draft["id"], model, ENV, now=9000), "given-up")
        self.assertEqual(len(model.calls), 4)
        # An edition stored before Dec 1 with Japanese left in it is not shown either.
        self.db.execute("UPDATE weekly_issues SET en=?,en_source=?,en_state='done',en_kept='' WHERE id=?",
                        (json.dumps({"headline": "x", "lead": issue()["lead"], "parts": [], "sources": [], "kept": ["lead"]}),
                         weekly.fingerprint(weekly.row_issue(self.row(draft["id"]))), draft["id"]))
        self.db.commit()
        self.assertNotIn("en", weekly.member_issues(self.db)["issue"])

    def test_a_failed_request_is_tried_once_more_about_ten_minutes_later_and_then_given_up(self):
        draft = self.generated()
        broken = FakeTranslator(fail=True)
        self.assertEqual(en.run_pending(self.path, broken, ENV, now=1000), "failed")
        self.assertEqual(weekly.owner_view(self.db, "2026-10-01")["drafts"][0]["english"]["state"], "retry")
        for now in (1060, 1300, 1590):  # not before ten minutes
            self.assertEqual(en.run_pending(self.path, broken, ENV, now=now), "idle")
        self.assertEqual(len(broken.calls), 1)
        self.assertEqual(en.run_pending(self.path, broken, ENV, now=1600), "failed")
        self.assertEqual(len(broken.calls), 2)
        self.assertEqual(weekly.owner_view(self.db, "2026-10-01")["drafts"][0]["english"]["state"], "failed")
        # Dec 13: the publication gives one fresh round (a request and its retry ten minutes later); after that, given up for this Japanese.
        weekly.publish(self.db, {"id": draft["id"]})
        self.assertEqual(en.run_pending(self.path, broken, ENV, now=2200), "failed")
        self.assertEqual(en.run_pending(self.path, broken, ENV, now=2300), "idle")
        self.assertEqual(en.run_pending(self.path, broken, ENV, now=2800), "failed")
        for now in (3500, 5000, 100_000, 200_000):
            self.assertEqual(en.run_pending(self.path, broken, ENV, now=now), "idle")
        self.assertEqual(len(broken.calls), 4)
        self.assertEqual(self.db.execute("SELECT COUNT(*) FROM llm_usage").fetchone()[0], 0, "a failed transport is not billed")

    def test_an_indicator_written_out_passes_the_checks(self):
        # Dec 13 (production log weekly-en-kept s3.title:changed-names): the 12/5 and 12/12 issues stayed Japanese because "U.S. Consumer Price
        # Index" for 米国CPI（消費者物価指数） failed changed-names.
        for ja, english in (("米国CPI（消費者物価指数）", "U.S. Consumer Price Index"), ("米PPI(生産者物価指数)(2026-12-11)", "U.S. Producer Price Index (2026-12-11)"),
                            ("米国PCE物価指数", "U.S. personal consumption expenditures price index"), ("FOMC 声明発表", "Fed statement")):
            self.assertEqual(en.check(ja, english), english)
        with self.assertRaises(ValueError):
            en.check("米国CPI（消費者物価指数）", "U.S. retail sales")

    def test_an_issue_left_without_english_by_earlier_checks_gets_one_more_round(self):
        # The 12/12 issue: its English failed the checks (or its requests failed) under the earlier version; after the fix, one more round by
        # itself (no manual step), then never again for that Japanese.
        draft = self.generated()
        weekly.publish(self.db, {"id": draft["id"]})
        source = weekly.fingerprint(weekly.row_issue(self.row(draft["id"])))
        for state, failures in (("checks", 0), ("failed", 2)):
            self.db.execute("UPDATE weekly_issues SET en='',en_source='',en_attempt=?,en_state=?,en_failures=?,en_checks_version='2026-12-01b' WHERE id=?",
                            (source, state, failures, draft["id"])); self.db.commit()
            self.assertEqual(weekly.english_state(self.row(draft["id"])), "pending")
            model = FakeTranslator(ENGLISH)
            self.assertEqual(en.run_pending(self.path, model, ENV, now=50_000), "done")
            self.assertEqual(weekly.member_issues(self.db)["issue"]["en"]["headline"], ENGLISH[issue()["headline"]])
            self.assertEqual(en.run_pending(self.path, model, ENV, now=50_060), "idle")
        self.db.execute("UPDATE weekly_issues SET en='',en_state='failed',en_failures=2,en_checks_version=? WHERE id=?", (weekly.CHECKS_VERSION, draft["id"])); self.db.commit()
        self.assertEqual(en.run_pending(self.path, FakeTranslator(ENGLISH), ENV, now=60_000), "idle", "a round under the current checks is final")

    def test_a_source_title_that_fails_takes_its_original_english_and_the_edition_is_shown(self):
        # Dec 13, production: issue 3 stayed Japanese for its s3.title alone (weekly-en-kept s3.title:changed-names), twice.
        value = issue()
        value["sources"] = [{"title": "Reuters: エヌビディア、新型AI半導体を発表(2026-12-10)", "url": "https://example.com/nvda",
                             "titleEn": "Nvidia unveils a new AI chip"},
                            {"title": "Bloomberg: 米金利が低下(2026-12-11)", "url": "https://example.com/rates"}]
        item = weekly.save_draft(self.db, {**value, "auto": True, "publishNow": False})["item"]
        self.db.execute("CREATE TABLE IF NOT EXISTS company_wire(url TEXT, title TEXT, first_seen_at TEXT)")
        self.db.execute("INSERT INTO company_wire VALUES(?,?,?)", ("https://example.com/rates", "Treasury yields fall", "2026-12-11"))
        self.db.commit()
        dropped = {**ENGLISH, value["sources"][0]["title"]: "Nvidia unveils a new AI chip (2026-12-10)",  # "Reuters" dropped: changed-names
                   value["sources"][1]["title"]: "Yields fall (2026-12-11)"}  # "Bloomberg" dropped
        model = Sequence([dropped, dropped])
        out = io.StringIO()
        with contextlib.redirect_stdout(out):
            self.assertEqual(en.translate(self.db, item["id"], model, ENV, now=1000), "done")
        edition = json.loads(self.row(item["id"])["en"])
        self.assertEqual([source["title"] for source in edition["sources"]],
                         ["Nvidia unveils a new AI chip (2026-12-10)", "Treasury yields fall (2026-12-11)"])
        self.assertIn("weekly-en-source-fallback s0.title:changed-names[reuters]", out.getvalue())
        self.assertEqual(weekly.english_state(self.row(item["id"])), "fresh")
        self.assertEqual(en.source_fallback({"title": "x(2026-12-10)", "url": "https://www.tipranks.com/a"}, ""), "Source: tipranks.com (2026-12-10)")

    def test_the_log_names_what_failed(self):
        self.assertEqual(en._failure("NVDAとAMDが上昇", "Nvidia and AMD rose"), "changed-names[NVDA]")

    def test_a_retry_that_works_publishes_the_english(self):
        draft = self.generated()
        weekly.publish(self.db, {"id": draft["id"]})
        flaky = Sequence([None, ENGLISH])  # None: the first request fails
        self.assertEqual(en.run_pending(self.path, flaky, ENV, now=1000), "failed")
        self.assertNotIn("en", weekly.member_issues(self.db)["issue"])
        self.assertEqual(en.run_pending(self.path, flaky, ENV, now=1700), "done")
        self.assertEqual(weekly.member_issues(self.db)["issue"]["en"]["headline"], ENGLISH[issue()["headline"]])
        self.assertEqual(en.run_pending(self.path, flaky, ENV, now=2400), "idle")
        self.assertEqual(len(flaky.calls), 2)

    def test_a_published_issue_without_english_is_translated_by_the_loop_once_with_a_log_line(self):
        # Issue 1 as it is in production: published before the English edition existed, nothing asked for, "\n" stored as two characters.
        old = weekly.save_draft(self.db, issue())["item"]
        weekly.publish(self.db, {"id": old["id"]})
        self.db.execute("UPDATE weekly_issues SET en_state='', lead=? WHERE id=?", ("MUは次四半期も増収増益を見込む決算です。", old["id"])); self.db.commit()
        self.assertEqual(weekly.member_issues(self.db)["issue"].get("en"), None)
        model = FakeTranslator()
        out = io.StringIO()
        with contextlib.redirect_stdout(out):
            self.assertEqual(en.run_pending(self.path, model, ENV, now=1000), "done")
        self.assertEqual(out.getvalue().splitlines(), ["weekly-en-start number=1 why=backfill", "weekly-en-done number=1 result=done"])
        self.assertEqual(weekly.member_issues(self.db)["issue"]["en"]["headline"], ENGLISH[issue()["headline"]])
        for minute in range(1, 30):
            self.assertEqual(en.run_pending(self.path, model, ENV, now=1000 + minute * 60), "idle")
        self.assertEqual(len(model.calls), 1)
        # The owner later edits the published Japanese: a new fingerprint, so the loop makes it once more.
        self.db.execute("UPDATE weekly_issues SET lead=? WHERE id=?", ("MUは来期も増収増益を見込みます。", old["id"])); self.db.commit()
        self.assertNotIn("en", weekly.member_issues(self.db)["issue"])
        table = {**ENGLISH, "MUは来期も増収増益を見込みます。": "MU expects higher sales and profit next year too."}
        model.table.update(table)
        self.assertEqual(en.run_pending(self.path, model, ENV, now=5000), "done")
        self.assertEqual(len(model.calls), 2)
        # The manual tool still exists (dry run first).
        with contextlib.redirect_stdout(io.StringIO()) as dry:
            self.assertEqual(en.main(["--db", str(self.path), "--number", "1"]), 0)
        self.assertIn("0 issue(s)", dry.getvalue())

    def test_the_loop_stays_within_the_daily_limit_and_takes_one_issue_at_a_time(self):
        ids = []
        for n in range(7):
            item = weekly.save_draft(self.db, {**issue(headline=f"別の号{n}", date=f"2026-{10 + (1 + 7 * n) // 31:02d}-{(1 + 7 * n) % 31 or 1:02d}")})["item"]
            weekly.publish(self.db, {"id": item["id"]})
            ids.append(item["id"])
        self.db.execute("UPDATE weekly_issues SET en_state=''"); self.db.commit()
        model = FakeTranslator({**ENGLISH, **{f"別の号{n}": f"Another issue {n}" for n in range(7)}})
        limited = {**ENV, "WEEKLY_TRANSLATION_DAILY_LIMIT": "2"}
        results = [en.run_pending(self.path, model, limited, now=10_000 + minute * 60) for minute in range(60)]
        # Published issues may go past the daily limit by PUBLISHED_EXTRA (Dec 13: Saturday's remade drafts had used it up): 2 + 3.
        self.assertEqual(results[:5], ["done"] * 5)
        self.assertEqual(set(results[5:]), {"limit"})
        self.assertEqual(len(model.calls), 5)
        # Newest first: issues 7..3 today, the rest after the 24 hours.
        numbers = [self.row(i)["number"] for i in ids if self.row(i)["en_state"] == "done"]
        self.assertEqual(sorted(numbers), [3, 4, 5, 6, 7])
        later = [en.run_pending(self.path, model, limited, now=10_000 + 86_400 + 120 + minute * 60) for minute in range(5)]
        self.assertEqual(later, ["done", "done", "idle", "idle", "idle"])
        self.assertEqual(len(model.calls), 7)
        # Off: nothing is sent, whatever is due.
        self.db.execute("UPDATE weekly_issues SET lead=? WHERE id=?", ("MUは来期も増収増益を見込みます。", ids[0])); self.db.commit()
        self.assertEqual(en.run_pending(self.path, model, {**ENV, "WEEKLY_TRANSLATION_ENABLED": "false"}, now=10**6), "off")
        self.assertEqual(len(model.calls), 7)

    def test_a_recheck_is_skipped_when_the_daily_limit_is_reached(self):
        draft = self.generated()
        bad = {**ENGLISH, "会社見通し 615億ドル ±15億ドル": "Company outlook $65.1B ±$1.5B"}
        model = Sequence([bad, ENGLISH])
        self.assertEqual(en.translate(self.db, draft["id"], model, {**ENV, "WEEKLY_TRANSLATION_DAILY_LIMIT": "1"}, now=1000), "checks")
        self.assertEqual(len(model.calls), 1)
        self.assertNotIn("en", weekly.owner_view(self.db, "2026-10-01")["drafts"][0])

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

    def test_issue_1s_faithful_english_passes_and_wrong_dates_quarters_or_numbers_still_fail(self):
        # Dec 1: issue 1 came back 'checks' in production. Its texts, as published, with a faithful English: 11/20 is Nov 20, 3四半期 is Q3,
        # and "may" is a verb, not May (a 5 no Japanese text has).
        good = (
            ("11/20→11/27の終値", "Closes, Nov 20 → Nov 27"),
            ("11/20→11/27の終値", "11/20 → 11/27 closes"),
            ("11/20→11/27の終値", "Closes on November 20 and November 27"),
            ("CNBC: トランプ氏、3四半期GDPの大幅修正で「記録的な誤り」と調査要求(2026-11-26)",
             "CNBC: Trump calls a big Q3 GDP revision a 'record error' and demands an investigation (2026-11-26)"),
            ("米PCE物価指数はコアPCE、総合PCEとも前月比0.3%で、ハイテク株の評価を左右する金利観測は次の月次推移を待つ局面かもしれません。",
             "Core PCE and headline PCE both rose 0.3% month over month; rate expectations, which drive tech valuations, may be waiting on the next monthly readings."),
            ("デルの非GAAP営業利益率は14.2%で、第4四半期売上高ガイダンスは563億ドルです。",
             "Dell's non-GAAP operating margin was 14.2%, and its fourth-quarter revenue guidance is $56.3 billion."),
            ("Marvell 決算説明会（2027年度Q3）", "Marvell earnings call (FY2027 Q3)"),
        )
        for ja, english in good:
            self.assertEqual(en.check(ja, english), english, english)
        bad = (
            ("11/20→11/27の終値", "Closes, Nov 21 → Nov 27"),     # a different day
            ("11/20→11/27の終値", "Closes, Dec 20 → Nov 27"),     # a different month
            ("CNBC: トランプ氏、3四半期GDPの大幅修正で調査要求", "CNBC: Trump demands a probe of the Q2 GDP revision"),
            ("物価は前月比0.3%でした。", "Prices rose 0.3% month over month in May."),  # an invented month is still caught
            ("物価は前月比0.3%でした。", "Prices rose 0.4% month over month."),
        )
        for ja, english in bad:
            with self.assertRaises(ValueError, msg=english):
                en.check(ja, english)

    def test_issue_1s_headline_plural_and_spelled_out_terms_pass_and_missing_or_changed_names_still_fail(self):
        # Dec 1 (04:02Z): the recheck of issue 1 kept only the headline, on changed-names: "ETFs" did not count as ETF.
        headline = "QQQが7.0%上昇、半導体ETFは10.0%高でした"
        for english in ("QQQ gains 7.0%; semiconductor ETFs jump 10.0%", "QQQ up 7.0%, chip ETFs up 10.0%",
                        "QQQ rose 7.0%, and the semiconductor ETF gained 10.0%", "QQQ's 7.0% gain; semiconductor ETF's 10.0% rise",
                        "QQQ rose 7.0%; semiconductor exchange-traded funds gained 10.0%"):
            self.assertEqual(en.check(headline, english), english, english)
        ceo = "エヌビディアはCEO復職と統治強化を同時に進めます"
        for english in ("Nvidia reinstates its CEO and tightens oversight", "NVIDIA reinstates its CEO and tightens oversight",
                        "Nvidia's CEO returns as the board tightens oversight", "Nvidia brings back its chief executive and tightens oversight"):
            self.assertEqual(en.check(ceo, english), english, english)
        for ja, english in ((headline, "QQQ rose 7.0% as semiconductor funds jumped 10.0%"),   # ETF dropped
                            (headline, "Nasdaq-100 fund rose 7.0%; semiconductor ETFs jumped 10.0%"),  # the ticker dropped
                            (headline, "SPY rose 7.0%; semiconductor ETFs jumped 10.0%"),  # a different ticker
                            (ceo, "The chipmaker reinstates its CEO and tightens oversight"),   # the company dropped
                            (ceo, "AMD reinstates its CEO and tightens oversight")):            # a different company
            with self.assertRaises(ValueError, msg=english):
                en.check(ja, english)

    def test_a_checks_result_from_earlier_checks_is_asked_once_more_and_only_once(self):
        old = weekly.save_draft(self.db, issue())["item"]
        weekly.publish(self.db, {"id": old["id"]})
        # As issue 1 is in production after Dec 1 04:02Z: tried for this Japanese, 'checks', by the first version of the checks.
        fp = weekly.fingerprint(weekly.row_issue(self.row(old["id"])))
        self.db.execute("UPDATE weekly_issues SET en_state='checks',en_attempt=?,en_failures=1,en_kept='[\"lead\"]',en_checks_version='2026-12-01' WHERE id=?",
                        (fp, old["id"]))
        self.db.commit()
        self.assertEqual(weekly.member_issues(self.db)["issue"].get("en"), None)
        self.assertEqual(weekly._issue(self.row(old["id"]), True)["english"]["state"], "pending")
        model = Sequence([{**ENGLISH, "MUは次四半期も増収増益を見込む決算です。": "The chipmaker expects more."}] * 2)
        out = io.StringIO()
        with contextlib.redirect_stdout(out):
            self.assertEqual(en.run_pending(self.path, model, ENV, now=1000), "checks")
        self.assertIn("weekly-en-start number=1 why=recheck", out.getvalue())
        # Which text failed and which check, as codes; never the text itself.
        self.assertIn("weekly-en-kept lead:changed-names", out.getvalue())
        self.assertNotIn("chipmaker", out.getvalue())
        self.assertEqual(self.row(old["id"])["en_checks_version"], weekly.CHECKS_VERSION)
        self.assertEqual(len(model.calls), 2, "the request and the one recheck of the failing text")
        # The same version: never again, however long the loop runs.
        for minute in range(1, 60):
            self.assertEqual(en.run_pending(self.path, model, ENV, now=1000 + minute * 60), "idle")
        self.assertEqual(len(model.calls), 2)
        # With a faithful English the recheck publishes it.
        self.db.execute("UPDATE weekly_issues SET en_checks_version='' WHERE id=?", (old["id"],)); self.db.commit()
        self.assertEqual(en.run_pending(self.path, FakeTranslator(), ENV, now=100_000), "done")
        self.assertEqual(weekly.member_issues(self.db)["issue"]["en"]["headline"], ENGLISH[issue()["headline"]])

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
