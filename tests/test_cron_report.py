"""Nov 23 (owner): daily cron checks alert through the monitor's incidents and exit 0, instead of crashing every morning."""
import io
import json
import os
import sys
import tempfile
import threading
import unittest
from contextlib import redirect_stdout
from datetime import datetime, timezone
from pathlib import Path
from types import SimpleNamespace
from unittest import mock
from urllib.error import HTTPError
from urllib.request import Request, urlopen

sys.path.insert(0, str(Path(__file__).resolve().parents[1] / "scripts/research"))
import cron_report  # noqa: E402
import daily_checks  # noqa: E402
import incident_delivery  # noqa: E402
import monitor  # noqa: E402
import production_watch as watch  # noqa: E402

TOKEN = "t" * 40
CLIENT = {cron_report.TOKEN_ENV: TOKEN, cron_report.URL_ENV: "https://monitor.example"}


class ParseAndRecordTests(unittest.TestCase):
    def setUp(self):
        self.dir = tempfile.TemporaryDirectory()
        self.addCleanup(self.dir.cleanup)
        self.path = Path(self.dir.name) / "monitor.sqlite3"

    def test_only_known_jobs_and_fixed_codes_are_accepted(self):
        self.assertEqual(cron_report.parse({"job": "production-watch", "ok": False, "codes": ["news", "live", "live"]}),
                         ("production-watch", False, ["live", "news"]))
        for bad in ({"job": "other", "ok": True}, {"job": "production-watch", "ok": "no"},
                    {"job": "production-watch", "ok": False, "codes": ["https://x.example/a"]},
                    {"job": "production-watch", "ok": False, "codes": []},
                    {"job": "production-watch", "ok": True, "extra": 1}):
            with self.assertRaises(ValueError):
                cron_report.parse(bad)

    def test_a_failure_opens_one_critical_incident_and_a_pass_resolves_it(self):
        with monitor.connect(self.path) as db:
            failed = {"job": "production-watch", "ok": False, "codes": ["live", "news"]}
            self.assertEqual(cron_report.record(db, failed, monitor), "opened")
            self.assertEqual(cron_report.record(db, failed, monitor), "ongoing")
            row = db.execute("SELECT category,subject,severity,status,last_error_code FROM operational_incidents").fetchone()
            self.assertEqual(tuple(row), ("cron-check", "production-watch", "critical", "open",
                                          "cron-check-failed:production-watch:live.news"))
            self.assertEqual(cron_report.record(db, {"job": "production-watch", "ok": True}, monitor), "resolved")
            self.assertEqual(cron_report.record(db, {"job": "production-watch", "ok": True}, monitor), "ok")
            transitions = [r[0] for r in db.execute("SELECT transition FROM incident_notification_outbox ORDER BY id")]
        self.assertEqual(transitions, ["opened", "resolved"], "the owner is alerted once, then once more when it is fixed")

    def test_phone_text_names_the_check_and_what_failed(self):
        claim = {"key": "cron:production-watch", "category": "cron-check", "subject": "production-watch", "transition": "opened",
                 "severity": "critical", "errorCode": "cron-check-failed:production-watch:live.news"}
        message = incident_delivery.push_message(claim)
        self.assertIn("本番点検", message["title"])
        self.assertIn("live、news", message["body"])
        self.assertTrue(incident_delivery.push_message({**claim, "transition": "resolved"})["title"].startswith("【復旧】"))


class SendTests(unittest.TestCase):
    def test_not_configured_without_url_and_token(self):
        self.assertEqual(cron_report.send("production-watch", False, ["live"], env={}), "not-configured")
        self.assertEqual(cron_report.send("production-watch", False, ["live"], env={**CLIENT, cron_report.URL_ENV: "http://x.example"}),
                         "not-configured")

    def test_delivers_only_the_job_flag_and_codes(self):
        sent = []

        def opener(request, timeout):
            sent.append((request.full_url, request.get_header("Authorization"), json.loads(request.data)))
            return SimpleNamespace(status=200, close=lambda: None)

        self.assertEqual(cron_report.send("production-watch", False, ["news", "live"], env=CLIENT, opener=opener), "delivered")
        self.assertEqual(sent, [("https://monitor.example/internal/cron-report", "Bearer " + TOKEN,
                                 {"job": "production-watch", "ok": False, "codes": ["live", "news"]})])

    def test_a_refused_or_unreachable_monitor_is_a_failed_delivery(self):
        def refuse(request, timeout):
            raise HTTPError(request.full_url, 503, "x", {}, None)
        self.assertEqual(cron_report.send("production-watch", False, ["live"], env=CLIENT, opener=refuse), "failed")


class EndpointTests(unittest.TestCase):
    def test_route_records_with_the_token_and_refuses_without_it(self):
        import service
        directory = tempfile.TemporaryDirectory()
        self.addCleanup(directory.cleanup)
        app = SimpleNamespace(db_path=Path(directory.name) / "monitor.sqlite3", db_lock=threading.Lock())
        server = service.ThreadingHTTPServer(("127.0.0.1", 0), service.Handler)
        server.app = app
        threading.Thread(target=server.serve_forever, daemon=True).start()
        url = f"http://127.0.0.1:{server.server_port}/internal/cron-report"
        body = json.dumps({"job": "earnings-selfcheck", "ok": False, "codes": ["gaps"]}).encode()

        def post(token, data=body):
            headers = {"Content-Type": "application/json", **({"Authorization": "Bearer " + token} if token else {})}
            try:
                with urlopen(Request(url, data=data, method="POST", headers=headers), timeout=5) as response:
                    return response.status, json.loads(response.read())
            except HTTPError as error:
                return error.code, json.loads(error.read())
        try:
            with mock.patch.dict(os.environ, {}, clear=True):
                self.assertEqual(post(TOKEN)[0], 404, "off unless the monitor has its own token")
            with mock.patch.dict(os.environ, {cron_report.TOKEN_ENV: TOKEN}, clear=True):
                self.assertEqual(post("w" * 40)[0], 401)
                self.assertEqual(post(None)[0], 401)
                self.assertEqual(post(TOKEN, b'{"job":"x","ok":true}')[0], 400)
                self.assertEqual(post(TOKEN), (200, {"ok": True, "transition": "opened"}))
        finally:
            server.shutdown()
            server.server_close()
        with monitor.connect(app.db_path) as db:
            self.assertEqual(db.execute("SELECT status FROM operational_incidents WHERE incident_key='cron:earnings-selfcheck'").fetchone()[0], "open")


class DailyChecksTests(unittest.TestCase):
    """Dec 10 (owner: 「不合格の通知きすぎ」): one run, one report naming every failed check; exit 1 only when it could not be delivered."""
    def run_main(self, checks, report, waits=None):
        out = io.StringIO()
        with redirect_stdout(out):
            code = daily_checks.main(checks, report=report, sleep=(waits if waits is not None else []).append)
        return code, [json.loads(line) for line in out.getvalue().splitlines()]

    def test_both_checks_failing_send_one_report_and_exit_0(self):
        reports = []
        summary = {"ok": False, "regressions": ["AVGO"], "gaps": []}
        with mock.patch.object(daily_checks.earnings_selfcheck, "LAST", summary):
            code, lines = self.run_main((("earnings-selfcheck", lambda: ["regressions"]),
                                         ("production-watch", lambda: ["freshness", "monitorHealth"])),
                                        lambda job, ok, codes: reports.append((job, ok, codes)) or "delivered")
        self.assertEqual(code, 0, "a delivered report: no Railway crash mail on top of the push")
        self.assertEqual(reports, [("daily-checks", False, ["earnings-regressions", "t-AVGO", "watch-freshness", "watch-monitorHealth"])])
        self.assertEqual(lines[-1]["report"], "delivered")

    def test_a_pass_reports_ok_once(self):
        reports = []
        code, _ = self.run_main((("earnings-selfcheck", lambda: []), ("production-watch", lambda: [])),
                                lambda job, ok, codes: reports.append((job, ok, codes)) or "delivered")
        self.assertEqual((code, reports), (0, [("daily-checks", True, [])]))

    def test_a_failed_delivery_is_sent_once_more_then_exits_1(self):
        answers, waits = ["failed", "delivered"], []
        code, lines = self.run_main((("production-watch", lambda: ["live"]),), lambda *a: answers.pop(0), waits)
        self.assertEqual((code, waits, lines[-1]["retried"]), (0, [daily_checks.REPORT_RETRY_SECONDS], True))
        for status in ("not-configured", "failed"):
            code, _ = self.run_main((("production-watch", lambda: ["live"]),), lambda *a: status)
            self.assertEqual(code, 1, "a problem that reached nobody is never silent")

    def test_a_pass_exits_0_even_when_the_report_is_not_delivered(self):
        code, _ = self.run_main((("production-watch", lambda: []),), lambda *a: "not-configured")
        self.assertEqual(code, 0)

    def test_disabled_checks_report_nothing(self):
        code, lines = self.run_main((("production-watch", lambda: None),), lambda *a: self.fail("must not report"))
        self.assertEqual((code, lines), (0, []))

    def test_a_check_that_raises_is_part_of_the_one_report(self):
        ran, reports = [], []

        def boom():
            raise RuntimeError("https://private.example/secret")
        code, lines = self.run_main((("earnings-selfcheck", boom), ("production-watch", lambda: ran.append(1) or [])),
                                    lambda job, ok, codes: reports.append((job, ok, codes)) or "delivered")
        self.assertEqual((code, ran), (0, [1]))
        self.assertEqual(reports, [("daily-checks", False, ["earnings-error"])])
        self.assertEqual(lines[0], {"check": "earnings-selfcheck", "ok": False, "error": "RuntimeError"})
        self.assertNotIn("private", json.dumps(lines))


class DailyReportIncidentTests(unittest.TestCase):
    def setUp(self):
        self.dir = tempfile.TemporaryDirectory()
        self.addCleanup(self.dir.cleanup)
        self.path = Path(self.dir.name) / "monitor.sqlite3"

    def pushes(self, db):
        return [tuple(r) for r in db.execute("SELECT incident_key,transition,status FROM incident_notification_outbox ORDER BY id")]

    def test_unchanged_failure_is_alerted_once_a_new_failed_check_again_and_old_incidents_close_quietly(self):
        def report(codes, ok=False):
            return {"job": "daily-checks", "ok": ok, "codes": codes}
        with monitor.connect(self.path) as db:
            # the previous release's two incidents, still open: closed without a 復旧 push of their own
            cron_report.record(db, {"job": "earnings-selfcheck", "ok": False, "codes": ["regressions"]}, monitor)
            cron_report.record(db, {"job": "production-watch", "ok": False, "codes": ["freshness"]}, monitor)
            before = len(self.pushes(db))
            self.assertEqual(cron_report.record(db, report(["earnings-regressions", "t-AVGO"]), monitor), "opened")
            self.assertEqual(cron_report.record(db, report(["earnings-regressions", "t-AVGO"]), monitor), "ongoing")
            self.assertEqual(cron_report.record(db, report(["t-AVGO", "earnings-regressions"]), monitor), "ongoing")
            # a check that was not failing before: a new alert
            self.assertEqual(cron_report.record(db, report(["t-AVGO", "earnings-regressions", "watch-news"]), monitor), "opened")
            # one check fixed, the other still failing: no new alert
            self.assertEqual(cron_report.record(db, report(["watch-news"]), monitor), "ongoing")
            self.assertEqual(cron_report.record(db, report([], ok=True), monitor), "resolved")
            rows = self.pushes(db)[before:]
        legacy = [r for r in rows if r[0] != "cron:daily-checks"]
        self.assertEqual(sorted(legacy), [("cron:earnings-selfcheck", "resolved", "delivered"),
                                          ("cron:production-watch", "resolved", "delivered")])
        daily = [r for r in rows if r[0] == "cron:daily-checks"]
        self.assertEqual(daily, [("cron:daily-checks", "opened", "held"), ("cron:daily-checks", "resolved", "delivered"),
                                 ("cron:daily-checks", "opened", "held"), ("cron:daily-checks", "resolved", "held")],
                         "alerts: the first failure, the added check, and the final 復旧 (the swap between them is silent)")

    def test_one_push_names_each_failure_and_what_members_see(self):
        codes = ["earnings-regressions", "t-AVGO", "watch-freshness", "watch-monitorHealth"]
        claim = {"key": "cron:daily-checks", "category": "cron-check", "subject": "daily-checks", "transition": "opened",
                 "severity": "critical", "errorCode": cron_report.error_code("daily-checks", codes)}
        message = incident_delivery.push_message(claim)
        self.assertEqual(message["title"], "【要対応】毎日の点検で3件が不合格です")
        self.assertIn("AVGOの最新の決算資料を読み取れません", message["body"])
        self.assertIn("会員の画面に「更新が遅れています」", message["body"])
        self.assertIn("監視サーバーの応答が遅い", message["body"])
        self.assertNotIn("watch-", message["body"])
        self.assertTrue(incident_delivery.push_message({**claim, "transition": "resolved"})["title"].startswith("【復旧】"))

    def test_error_code_keeps_whole_codes_and_tickers_last(self):
        codes = ["watch-%s" % name for name in ("homeBand", "news", "live", "freshness", "earningsResults", "compareSearch")] + ["t-AVGO"]
        code = cron_report.error_code("daily-checks", codes)
        self.assertLessEqual(len(code), 120)
        self.assertTrue(all(part in codes for part in cron_report.failed_codes(code)))


class WeekendNewsTests(unittest.TestCase):
    def news(self, newest):
        return {"ok": True, "officialUpdates": [{"observedAt": newest}]}

    def test_a_quiet_weekend_is_not_a_failure(self):
        # Nov 22 (Sunday) 22:34 UTC: the newest FREE entry was Wednesday evening, 96.9 hours earlier (the run that crashed).
        now = datetime(2026, 11, 22, 22, 34, tzinfo=timezone.utc)
        result = watch.check_news(self.news("2026-11-19T21:40:00Z"), now, holidays=frozenset())
        self.assertTrue(result["valid"], result)
        self.assertLessEqual(result["tradingAgeSeconds"], 56 * 3600)

    def test_three_full_trading_days_without_news_still_fail(self):
        now = datetime(2026, 11, 20, 22, 0, tzinfo=timezone.utc)  # Friday
        self.assertFalse(watch.check_news(self.news("2026-11-16T22:00:00Z"), now, holidays=frozenset())["valid"])

    def test_a_market_holiday_does_not_count(self):
        now = datetime(2026, 11, 27, 22, 0, tzinfo=timezone.utc)  # Friday after Thanksgiving (Nov 26 closed)
        newest = "2026-11-24T21:00:00Z"
        self.assertTrue(watch.check_news(self.news(newest), now, holidays=frozenset({"2026-11-26"}))["valid"])
        self.assertFalse(watch.check_news(self.news(newest), now, holidays=frozenset())["valid"])

    def test_trading_day_seconds_skip_weekends(self):
        start = datetime(2026, 11, 21, 5, 0, tzinfo=timezone.utc)  # Saturday 00:00 New York
        self.assertEqual(watch.trading_day_seconds(start, datetime(2026, 11, 23, 5, 0, tzinfo=timezone.utc), frozenset()), 0)


if __name__ == "__main__":
    unittest.main()
