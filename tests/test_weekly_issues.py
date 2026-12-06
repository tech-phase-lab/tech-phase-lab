"""週刊 Tech Phase PRO: structured issues, drafts, publication numbers, member reading, draft notice."""
import json
import os
import sys
import tempfile
import threading
import unittest
from datetime import datetime, timezone
from pathlib import Path
from unittest.mock import patch
from urllib.error import HTTPError
from urllib.request import Request, urlopen

sys.path.insert(0, str(Path(__file__).resolve().parents[1] / "scripts/research"))
import weekly_issues as weekly


def issue(headline="MU決算と、ADPからPCEで変わった相場", **over):
    return {"date": "2026-10-01", "headline": headline, "lead": "MUは次四半期も増収増益を見込む決算です。", "sources": [{"title": "Micron", "url": "https://example.com/mu"}], "notes": ["ここは取れませんでした: 粗利率の前年比"],
            "parts": [
                {"type": "numbers", "heading": "MUの決算", "cards": [{"label": "売上", "value": 542.29, "outlook": 615, "unit": "億ドル", "range": "会社見通し 615億ドル ±15億ドル"}, {"label": "前週比だけ", "previous": 10, "value": 12, "unit": "%"}], "note": "利益率の小幅な低下を分けて確認します。"},
                {"type": "timeline", "heading": "ADPからPCEまでの15分", "points": [{"when": "ADP", "event": "強い結果", "comment": "雇用の強さで、金利が意識されました。", "tone": "down"}, {"when": "その後", "event": "受け止めが変わった", "tone": "flat"}]},
                {"type": "chart", "heading": "売上の伸び", "title": "売上(億ドル)", "unit": "億ドル", "bars": [{"label": "今回", "value": 542.29}, {"label": "見通し", "value": 615}], "note": "見通しの幅は 600〜630億ドル"},
                {"type": "schedule", "heading": "次の予定", "items": [{"date": "2026-10-02", "name": "米雇用統計", "comment": "今週の締めになる指標です。"}]},
                {"type": "text", "heading": "ひとこと", "body": "結論から言うと、慌てる週ではありません。"},
                {"type": "highlight", "text": "ルールを開いて、一度だけ深呼吸。"}], **over}


class WeeklyTests(unittest.TestCase):
    def setUp(self):
        self.temp = tempfile.TemporaryDirectory()
        self.path = Path(self.temp.name) / "weekly.sqlite"
        self.db = weekly.connect(self.path)

    def tearDown(self):
        self.db.close(); self.temp.cleanup()

    def test_a_draft_is_kept_strictly_and_a_member_never_sees_it_or_its_notes(self):
        saved = weekly.save_draft(self.db, {**issue(), "evil": "<script>", "parts": [*issue()["parts"][:1], {"type": "text", "heading": "本文", "body": "短い。", "html": "<b>x</b>"}]})["item"]
        self.assertEqual(saved["status"], "draft"); self.assertIsNone(saved["number"])
        self.assertNotIn("evil", saved); self.assertNotIn("html", json.dumps(saved))
        self.assertEqual(saved["notes"], ["ここは取れませんでした: 粗利率の前年比"])
        self.assertEqual(weekly.member_issues(self.db)["issues"], [])
        self.assertIsNone(weekly.member_issues(self.db)["issue"])
        self.assertEqual(len(weekly.owner_view(self.db)["drafts"]), 1)

    def test_an_escaped_line_break_becomes_a_paragraph_break_on_saving_and_on_reading_an_older_issue(self):
        # Review, Dec 1: issue 1 showed "\n" as two characters inside the Dell and Nvidia texts.
        escaped = "デルは過去最高の売上でした。\\n次は受注残です。"
        saved = weekly.save_draft(self.db, {**issue(), "parts": [{"type": "text", "heading": "デル", "body": escaped}]})["item"]
        self.assertEqual(saved["parts"][0]["body"], "デルは過去最高の売上でした。\n次は受注残です。")
        # An issue stored before the fix: the row keeps its text, the reader gets the break.
        self.db.execute("UPDATE weekly_issues SET parts=?, lead=? WHERE id=?",
                        (json.dumps([{"type": "text", "heading": "デル", "body": escaped}], ensure_ascii=False), "一行目\\r\\n二行目", saved["id"]))
        self.db.commit()
        weekly.publish(self.db, {"id": saved["id"]})
        shown = weekly.member_issues(self.db)["issue"]
        self.assertEqual(shown["parts"][0]["body"], "デルは過去最高の売上でした。\n次は受注残です。")
        self.assertEqual(shown["lead"], "一行目\n二行目")
        self.assertNotIn("\\", shown["lead"] + shown["parts"][0]["body"])
        # Nothing else changes: a backslash that is not a line break stays.
        kept = weekly.save_draft(self.db, {**issue(date="2026-10-08"), "parts": [{"type": "text", "heading": "x", "body": "A\\B 50%"}]})["item"]
        self.assertEqual(kept["parts"][0]["body"], "A\\B 50%")

    def test_a_part_keeps_its_reading_order_section_and_a_wrong_section_is_refused(self):
        parts = [{"type": "text", "heading": "決算", "body": "本文。", "section": "earnings"}, {"type": "text", "heading": "古い号", "body": "本文。"}]
        saved = weekly.save_draft(self.db, {**issue(), "parts": parts})["item"]
        self.assertEqual([p.get("section") for p in saved["parts"]], ["earnings", None])
        with self.assertRaises(ValueError):
            weekly.save_draft(self.db, {**issue(), "parts": [{**parts[0], "section": "gossip"}]})

    def test_bad_data_is_refused_but_a_number_less_or_one_sided_card_is_fine(self):
        for bad in ({"headline": ""}, {"lead": "x" * 401}, {"date": "2026-13-40"}, {"sources": [{"title": "t", "url": "http://insecure.example"}]},
                    {"parts": [{"type": "magic", "heading": "x"}]}, {"parts": [{"type": "numbers", "heading": "x", "cards": [{"label": "a"}]}]},
                    {"parts": [{"type": "numbers", "heading": "x", "cards": [{"label": "a", "value": float("nan")}]}]},
                    {"parts": [{"type": "chart", "heading": "x", "bars": [{"label": "a", "value": -1}]}]},
                    {"parts": [{"type": "timeline", "heading": "x", "points": [{"when": "a", "event": "b", "tone": "purple"}]}]},
                    {"parts": [{"type": "text", "heading": "x", "body": "y"}] * 13}):
            with self.assertRaises(ValueError, msg=str(bad)[:60]):
                weekly.save_draft(self.db, {**issue(), **bad})
        weekly.save_draft(self.db, {**issue(), "parts": [{"type": "numbers", "heading": "数字が少ない週", "cards": [{"label": "前週比だけ", "previous": 3, "value": 4}, {"label": "見通しだけ", "outlook": 5}]}]})
        weekly.save_draft(self.db, {**issue(), "parts": [], "sources": []})
        weekly.save_draft(self.db, {**issue(), "parts": [{"type": "text", "heading": "本文だけ", "body": "数字が1つもない号です。"}]})

    def test_publishing_numbers_the_issue_one_higher_each_time_and_a_published_issue_is_closed_for_editing(self):
        first = weekly.save_draft(self.db, issue("一つ目", date="2026-08-01"))["item"]
        second = weekly.save_draft(self.db, issue("二つ目", date="2026-08-08"))["item"]
        self.assertEqual(weekly.publish(self.db, {"id": first["id"]})["item"]["number"], 1)
        self.assertEqual(weekly.publish(self.db, {"id": second["id"]})["item"]["number"], 2)
        with self.assertRaisesRegex(ValueError, "weekly-already-published"):
            weekly.publish(self.db, {"id": first["id"]})
        with self.assertRaisesRegex(ValueError, "weekly-already-published"):
            weekly.save_draft(self.db, {**issue("直す"), "id": first["id"]})
        weekly.save_settings(self.db, {"nextNumber": 41})
        third = weekly.save_draft(self.db, issue("三つ目", date="2026-08-15"))["item"]
        self.assertEqual(weekly.publish(self.db, {"id": third["id"]})["item"]["number"], 41)
        with self.assertRaisesRegex(ValueError, "invalid-weekly-settings"):
            weekly.save_settings(self.db, {"nextNumber": 3})
        weekly.delete(self.db, {"id": third["id"]})
        fourth = weekly.save_draft(self.db, issue("四つ目", date="2026-08-22"))["item"]
        self.assertEqual(weekly.publish(self.db, {"id": fourth["id"]})["item"]["number"], 42, "a deleted number is not used again")

    def test_the_owner_fixes_a_draft_and_publishes_it_and_members_read_newest_first_in_pages(self):
        draft = weekly.save_draft(self.db, issue())["item"]
        fixed = weekly.save_draft(self.db, {**issue("直した見出し"), "id": draft["id"]})["item"]
        self.assertEqual((fixed["id"], fixed["headline"]), (draft["id"], "直した見出し"))
        for index in range(7):
            # One issue per week (owner, Nov 29): each published issue is dated in its own week.
            item = weekly.save_draft(self.db, issue(f"号{index}", date=f"2026-08-{8 + 7 * index:02d}" if index < 4 else f"2026-09-{8 + 7 * index - 31:02d}"))["item"]
            weekly.publish(self.db, {"id": item["id"]})
        page = weekly.member_issues(self.db, limit=5)
        self.assertEqual([row["number"] for row in page["issues"]], [7, 6, 5, 4, 3])
        self.assertTrue(page["hasMore"]); self.assertEqual((page["latest"], page["issue"]["number"]), (7, 7))
        older = weekly.member_issues(self.db, limit=5, before=3)
        self.assertEqual([row["number"] for row in older["issues"]], [2, 1]); self.assertFalse(older["hasMore"])
        self.assertEqual(weekly.member_issues(self.db, number=4)["issue"]["headline"], "号3")
        self.assertNotIn("notes", weekly.member_issues(self.db)["issue"])
        self.assertEqual(len(weekly.owner_view(self.db)["drafts"]), 1, "the draft that was not published is still a draft")

    def test_the_auto_publish_switch_is_off_until_turned_on_and_only_the_generators_drafts_follow_it(self):
        self.assertFalse(weekly.settings(self.db)["autoPublish"])
        self.assertEqual(weekly.save_draft(self.db, {**issue(), "auto": True})["item"]["status"], "draft", "off: always goes through the owner")
        weekly.save_settings(self.db, {"autoPublish": True})
        self.assertEqual(weekly.save_draft(self.db, {**issue(), "auto": True})["item"]["status"], "published")
        self.assertEqual(weekly.save_draft(self.db, issue())["item"]["status"], "draft", "a hand-made draft is never published by the switch")
        with self.assertRaisesRegex(ValueError, "invalid-weekly-settings"):
            weekly.save_settings(self.db, {"autoPublish": "yes"})

    def test_http_member_reads_with_the_member_token_and_the_owner_works_with_the_editor_token(self):
        import service
        app = object.__new__(service.AutomaticMonitor); app.db_path = self.path
        server = service.ThreadingHTTPServer(("127.0.0.1", 0), service.Handler); server.app = app
        thread = threading.Thread(target=server.serve_forever, daemon=True); thread.start()
        base = f"http://127.0.0.1:{server.server_port}"
        def call(path, token, payload=None):
            with urlopen(Request(base + path, data=None if payload is None else json.dumps(payload).encode(), headers={"Authorization": "Bearer " + token, "Content-Type": "application/json"}), timeout=5) as response:
                return json.load(response)
        try:
            with patch.dict(os.environ, {"RESEARCH_API_TOKEN": "member-api-token", "RESEARCH_EDITOR_TOKEN": "editor-api-token"}):
                made = call("/admin/weekly/draft", "editor-api-token", issue())["item"]
                with self.assertRaises(HTTPError) as denied:
                    call("/admin/weekly", "member-api-token")
                self.assertEqual(denied.exception.code, 401)
                with self.assertRaises(HTTPError) as denied:
                    call("/weekly/issues", "editor-api-token")
                self.assertEqual(denied.exception.code, 401)
                self.assertIsNone(call("/weekly/issues", "member-api-token")["issue"])
                call("/admin/weekly/publish", "editor-api-token", {"id": made["id"]})
                self.assertEqual(call("/weekly/issues?limit=2", "member-api-token")["issue"]["number"], 1)
                with self.assertRaises(HTTPError) as bad:
                    call("/admin/weekly/draft", "editor-api-token", {"headline": ""})
                self.assertEqual(bad.exception.code, 400)
                self.assertEqual(call("/admin/weekly/settings", "editor-api-token", {"autoPublish": True})["settings"]["autoPublish"], True)
                call("/admin/weekly/delete", "editor-api-token", {"id": made["id"]})
                self.assertIsNone(call("/weekly/issues", "member-api-token")["issue"])
                # "make one now": the editor only; refused while the model is not set up; otherwise it starts in the background.
                with self.assertRaises(HTTPError) as denied:
                    call("/admin/weekly/generate", "member-api-token", {})
                self.assertEqual(denied.exception.code, 401)
                with patch.object(service.weekly_generator, "configuration", return_value=None), self.assertRaises(HTTPError) as unset:
                    call("/admin/weekly/generate", "editor-api-token", {})
                self.assertEqual(unset.exception.code, 503)
                started = threading.Event()
                with patch.object(service.weekly_generator, "configuration", return_value=("k", "m")), \
                     patch.object(service.weekly_generator, "generate_now", side_effect=lambda *args, **kwargs: started.set()):
                    self.assertTrue(call("/admin/weekly/generate", "editor-api-token", {})["ok"])
                    self.assertTrue(started.wait(5))
                self.assertIn("running", call("/admin/weekly", "editor-api-token")["generation"])
                # Owner, Nov 29: a week that already has a draft answers with what is there; only a confirmed press starts another draft.
                week_day = datetime.fromtimestamp(service.weekly_generator.issue_moment(service.time.time(), 8), service.weekly_generator.JST).date().isoformat()
                there = call("/admin/weekly/draft", "editor-api-token", issue("土曜の下書き", date=week_day))["item"]
                asked = []
                with patch.object(service.weekly_generator, "configuration", return_value=("k", "m")), \
                     patch.object(service.weekly_generator, "generate_now", side_effect=lambda *args, **kwargs: asked.append(kwargs)):
                    with self.assertRaises(HTTPError) as exists:
                        call("/admin/weekly/generate", "editor-api-token", {})
                    self.assertEqual(exists.exception.code, 409)
                    answer = json.load(exists.exception)
                    self.assertEqual((answer["error"], answer["date"], [item["id"] for item in answer["existing"]]), ("weekly-exists", week_day, [there["id"]]))
                    with self.assertRaises(HTTPError) as bad_request:
                        call("/admin/weekly/generate", "editor-api-token", {"confirm": True, "request": "x" * 201})
                    self.assertEqual((bad_request.exception.code, json.load(bad_request.exception)["error"]), (400, "invalid-weekly-request"))
                    self.assertTrue(call("/admin/weekly/generate", "editor-api-token", {"confirm": True, "request": "NVIDIAの決算をもっと詳しく"})["ok"])
                    for _ in range(50):
                        if asked: break
                        threading.Event().wait(0.1)
                self.assertEqual(asked, [{"confirmed": True, "request": "NVIDIAの決算をもっと詳しく"}])
                self.assertIn("archive", call("/admin/weekly", "editor-api-token"))
                self.assertTrue(call("/admin/weekly/settings", "editor-api-token", {"generateEnabled": True, "generateHour": 9})["settings"]["generateEnabled"])
        finally:
            server.shutdown(); server.server_close(); thread.join(timeout=2)


class OneIssuePerWeekTests(unittest.TestCase):
    """Owner, Nov 29: a second draft for the week ending 11/28 was made by hand; there must never be two published issues for one week, the
    button's drafts never publish themselves, and the drafts left over once a week is published leave the panel for a restorable archive."""

    def setUp(self):
        self.temp = tempfile.TemporaryDirectory()
        self.db = weekly.connect(Path(self.temp.name) / "weekly.sqlite")

    def tearDown(self):
        self.db.close(); self.temp.cleanup()

    def draft(self, headline, day, **over):
        return weekly.save_draft(self.db, {**issue(headline, date=day), **over})["item"]

    def test_the_week_of_an_issue_date_is_the_trading_week_before_it(self):
        self.assertEqual({weekly.week_of(day) for day in ("2026-11-28", "2026-11-29", "2026-12-02", "2026-12-04")}, {"2026-11-27"})
        self.assertEqual(weekly.week_of("2026-12-05"), "2026-12-04")

    def test_a_second_issue_for_the_same_week_is_refused_unless_the_owner_replaces_and_the_old_one_stays_restorable(self):
        saturday = self.draft("土曜の下書き", "2026-11-28")
        weekly.publish(self.db, {"id": saturday["id"]})
        sunday = self.draft("日曜の下書き", "2026-11-29")
        with self.assertRaisesRegex(ValueError, "weekly-week-published"):
            weekly.publish(self.db, {"id": sunday["id"]})
        self.assertEqual(weekly.member_issues(self.db)["issue"]["headline"], "土曜の下書き", "nothing changed for readers")
        replaced = weekly.publish(self.db, {"id": sunday["id"], "replace": True})["item"]
        self.assertEqual(replaced["number"], 1, "the replacement keeps the issue number")
        page = weekly.member_issues(self.db)
        self.assertEqual([row["headline"] for row in page["issues"]], ["日曜の下書き"], "never two published issues for one week")
        view = weekly.owner_view(self.db, "2026-11-29")
        old = next(item for item in view["archive"] if item["id"] == saturday["id"])
        self.assertEqual((old["status"], old["number"]), ("draft", None))
        # ... and it can be brought back and published again in place of the replacement.
        weekly.restore(self.db, {"id": saturday["id"]})
        weekly.publish(self.db, {"id": saturday["id"], "replace": True})
        self.assertEqual(weekly.member_issues(self.db)["issue"]["headline"], "土曜の下書き")
        with self.assertRaisesRegex(ValueError, "invalid-weekly-replace"):
            weekly.publish(self.db, {"id": self.draft("x", "2026-12-05")["id"], "replace": "yes"})

    def test_automatic_publication_is_only_for_the_saturday_draft_and_once_a_week(self):
        weekly.save_settings(self.db, {"autoPublish": True})
        first = self.draft("土曜の自動", "2026-11-28", auto=True)
        self.assertEqual(first["status"], "published")
        again = self.draft("もう一度の自動", "2026-11-28", auto=True)
        self.assertEqual(again["status"], "draft", "the week already has an issue: the switch does not publish a second one")
        manual = self.draft("今すぐ作る", "2026-12-05", auto=True, publishNow=False)
        self.assertEqual(manual["status"], "draft", "the owner's button never publishes by itself")
        self.assertEqual(len(weekly.member_issues(self.db)["issues"]), 1)

    def test_publishing_a_week_archives_its_other_drafts_and_old_drafts_are_archived_too(self):
        keep = self.draft("来週の下書き", "2026-12-05")
        stale = self.draft("5週間前の下書き", "2026-10-24")
        a, b = self.draft("版A", "2026-11-28"), self.draft("版B", "2026-11-29")
        weekly.publish(self.db, {"id": a["id"]})
        view = weekly.owner_view(self.db, "2026-11-29")
        self.assertEqual([item["id"] for item in view["drafts"]], [keep["id"]], "the panel shows only what still needs the owner")
        self.assertEqual({item["id"] for item in view["archive"]}, {b["id"], stale["id"]})
        with self.assertRaisesRegex(ValueError, "weekly-archived"):
            weekly.publish(self.db, {"id": b["id"]})
        with self.assertRaisesRegex(ValueError, "weekly-archived"):
            weekly.save_draft(self.db, {**issue("直す", date="2026-11-29"), "id": b["id"]})
        weekly.delete(self.db, {"id": stale["id"]})
        self.assertEqual([item["id"] for item in weekly.owner_view(self.db, "2026-11-29")["archive"]], [b["id"]], "an archived draft can be deleted")
        self.assertEqual([row["id"] for row in weekly.recent_drafts(self.db, hours=100000)], [keep["id"]], "no notice for archived drafts")

    def test_bringing_a_version_back_archives_the_weeks_other_draft_and_changes_nothing_else(self):
        saturday = self.draft("土曜の良い下書き", "2026-11-28")
        sunday = self.draft("日曜の薄い下書き", "2026-11-28")
        restored = weekly.restore(self.db, {"id": saturday["id"]})["item"]
        self.assertEqual((restored["headline"], restored["parts"]), (saturday["headline"], saturday["parts"]))
        view = weekly.owner_view(self.db, "2026-11-29")
        self.assertEqual([item["id"] for item in view["drafts"]], [saturday["id"]])
        self.assertEqual([item["id"] for item in view["archive"]], [sunday["id"]], "the other version is kept in the archive")

    def test_a_draft_written_after_publication_to_replace_the_issue_stays_on_the_panel(self):
        published = self.draft("公開した号", "2026-11-28")
        weekly.publish(self.db, {"id": published["id"]})
        fix = self.draft("直した号", "2026-11-28")
        self.assertEqual([item["id"] for item in weekly.owner_view(self.db, "2026-11-29")["drafts"]], [fix["id"]])
        # A draft left from before the publication of its week (made before this rule existed) is tidied away.
        self.db.execute("UPDATE weekly_issues SET updated_at='2026-01-01T00:00:00.000+00:00' WHERE id=?", (fix["id"],)); self.db.commit()
        self.assertEqual(weekly.owner_view(self.db, "2026-11-29")["drafts"], [])


class DraftNoticeTests(unittest.TestCase):
    def test_the_draft_notice_is_off_by_default_carries_no_text_and_comes_once(self):
        import hashlib
        import web_push as push
        from test_web_push import subscription
        with tempfile.TemporaryDirectory() as folder:
            db = push.connect(Path(folder) / "p.sqlite")
            now = datetime(2026, 10, 3, 23, 0, tzinfo=timezone.utc).timestamp()
            payload = {"memberId": "user_ownerfixture", "subscription": subscription(), "accessExpiresAt": now + 600, "allTargets": True}
            env = patch.dict(os.environ, {"WEB_PUSH_ENABLED": "true", "WEB_PUSH_PRIVATE_KEY": "fixture", "WEB_PUSH_PUBLIC_KEY": "fixture", "WEB_PUSH_SUBJECT": "mailto:fixture@example.test"})
            with env:
                push.register_member(db, payload, {"MU"}, now - 10)
                made = datetime.fromtimestamp(now - 60, timezone.utc).isoformat().replace("+00:00", "Z")
                draft = [{"id": "12345678-1234-4234-8234-123456789abc", "createdAt": made}]
                sent = []
                send = lambda _sub, msg: sent.append(msg) or 201
                push.deliver_weekly_drafts(db, draft, send, now, wall_now=lambda: now, entitlement=lambda _: now + 600)
                self.assertEqual(sent, [], "off by default")
                self.assertFalse(push.member_preferences(db, payload, now=now)["preferences"]["weeklyDraft"])
                push.member_preferences(db, {**payload, "preferences": {"weeklyDraft": True}}, save=True, now=now)
                push.deliver_weekly_drafts(db, draft, send, now, wall_now=lambda: now, entitlement=lambda _: now + 600)
                push.deliver_weekly_drafts(db, draft, send, now, wall_now=lambda: now, entitlement=lambda _: now + 600)
                self.assertEqual(len(sent), 1)
                self.assertEqual(sent[0]["url"], "/research/weekly")
                old = [{"id": "12345678-1234-4234-8234-123456789abd", "createdAt": datetime.fromtimestamp(now - 86400, timezone.utc).isoformat()}]
                push.deliver_weekly_drafts(db, old, send, now, wall_now=lambda: now, entitlement=lambda _: now + 600)
                self.assertEqual(len(sent), 1, "an old draft is not announced")
            db.close()


class ListTitleTests(unittest.TestCase):
    """Owner, Dec 6: the past-issues list shows a short title of about 20 characters on one line; the issue's headline stays as it is."""
    PRODUCTION = ((1, "2026-11-28", "QQQが7.0%上昇、半導体ETFは10.0%高でした"), (2, "2026-12-05", "半導体は小幅高、雇用の弱さとAI株の選別が交錯しました"))

    def setUp(self):
        self.temp = tempfile.TemporaryDirectory()
        self.db = weekly.connect(Path(self.temp.name) / "weekly.sqlite")

    def tearDown(self):
        self.db.close(); self.temp.cleanup()

    def published(self, number, day, headline, short="", short_en=""):
        self.db.execute("INSERT INTO weekly_issues(id,number,status,date,headline,lead,parts,sources,created_at,updated_at,published_at,list_title,list_title_en) "
                        "VALUES(?,?,'published',?,?,'ひとこと。','[]','[]',?,?,?,?,?)", (f"issue-{number}", number, day, headline, day, day, day, short, short_en))
        self.db.commit()

    def listed(self):
        return {item["number"]: item for item in weekly.member_issues(self.db)["issues"]}

    def test_the_owners_titles_of_issues_1_and_2_pass_every_rule_in_both_languages(self):
        for ja, en in weekly.OWNER_LIST_TITLES.values():
            self.assertEqual(weekly.list_title(ja), ja)
            self.assertEqual(weekly.list_title(en, "en"), en)
            self.assertLessEqual(weekly.list_title_width(ja), weekly.LIST_TITLE_WIDTH)
            self.assertLessEqual(weekly.list_title_width(en), weekly.LIST_TITLE_WIDTH)

    def test_a_sentence_a_bracket_a_long_or_a_too_wide_title_is_refused_never_shortened(self):
        for bad in ("雇用の弱さとAI株の選別が交錯しました", "QQQは7.0%上昇でした", "半導体が上がります", "AI株の選別（雇用統計）", "「雇用」の弱さ",
                    "半導体は小幅高、雇用の弱さとAI株の選別が交錯", "", "   ", None, 12):
            self.assertEqual(weekly.list_title(bad), "", bad)
        for bad in ("Chip stocks rose this week.", "Weak jobs (and AI)", "Why did chips rise?", "雇用の弱さ and AI",
                    "Weak payrolls meet a far more selective market for AI stocks"):
            self.assertEqual(weekly.list_title(bad, "en"), "", bad)
        self.assertEqual(weekly.list_title("  雇用の弱さと  AI株  "), "雇用の弱さと AI株", "spaces are tidied, nothing is cut")

    def test_issues_1_and_2_show_the_owners_short_titles_and_their_headlines_are_unchanged(self):
        for number, day, headline in self.PRODUCTION:
            self.published(number, day, headline)
        listed = self.listed()
        self.assertEqual((listed[2]["listTitle"], listed[2]["listTitleEn"]), ("雇用の弱さとAI株の選別が交錯", "Weak jobs, choosier AI stocks"))
        self.assertEqual((listed[1]["listTitle"], listed[1]["listTitleEn"]), ("QQQ +7.0%、半導体ETF +10.0%", "QQQ +7.0%, Chip ETF +10.0%"))
        self.assertEqual([listed[n]["headline"] for n in (1, 2)], [h for _, _, h in self.PRODUCTION], "the headline is not changed")
        self.assertEqual(weekly.member_issues(self.db, 2)["issue"]["headline"], "半導体は小幅高、雇用の弱さとAI株の選別が交錯しました", "the issue page keeps its headline")

    def test_a_generated_title_is_kept_with_the_draft_through_edits_and_publication(self):
        saved = weekly.save_draft(self.db, {**issue(), "auto": True, "publishNow": False, "listTitle": "MU決算と雇用統計", "listTitleEn": "MU results and payrolls"})["item"]
        weekly.save_draft(self.db, {**issue(headline="見出しを直しました"), "id": saved["id"]})
        weekly.publish(self.db, {"id": saved["id"]})
        item = self.listed()[1]
        self.assertEqual((item["listTitle"], item["listTitleEn"], item["headline"]), ("MU決算と雇用統計", "MU results and payrolls", "見出しを直しました"))

    def test_a_title_that_breaks_the_rules_is_not_stored_and_the_list_falls_back(self):
        saved = weekly.save_draft(self.db, {**issue(headline="MU決算と、ADPからPCEで変わった相場の一週間をふりかえります"), "auto": True, "publishNow": False,
                                            "listTitle": "MU決算と雇用統計でした", "listTitleEn": "MU beat (again)"})["item"]
        row = self.db.execute("SELECT list_title,list_title_en FROM weekly_issues WHERE id=?", (saved["id"],)).fetchone()
        self.assertEqual(tuple(row), ("", ""))
        weekly.publish(self.db, {"id": saved["id"]})
        item = self.listed()[1]
        self.assertEqual((item["listTitle"], item["listTitleEn"]), ("第1号 · 10/01", "Issue 1 · 10/01"), "a headline too wide for one line is never shown wrapped")

    def test_without_a_list_title_a_headline_that_fits_one_line_is_used(self):
        self.published(3, "2026-12-12", "NVDA決算と米CPI")
        self.assertEqual(self.listed()[3]["listTitle"], "NVDA決算と米CPI")
        self.assertEqual(self.listed()[3]["listTitleEn"], "Issue 3 · 12/12", "no English edition yet: the number and date, not Japanese")

    def test_an_issue_that_replaces_issue_2_on_another_date_keeps_its_own_title(self):
        self.published(2, "2026-12-06", "別の号の見出し", "別の号の短いタイトル")
        self.assertEqual(self.listed()[2]["listTitle"], "別の号の短いタイトル")


if __name__ == "__main__":
    unittest.main()
