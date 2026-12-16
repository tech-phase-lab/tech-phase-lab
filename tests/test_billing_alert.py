"""Dec 14 (owner: 重大な警告はスマホへ、顧客ごとの失敗は送らない): system-level billing failures become one critical incident a day."""
import json
import os
import sys
import tempfile
import threading
import unittest
from datetime import datetime, timedelta, timezone
from pathlib import Path
from types import SimpleNamespace
from unittest import mock
from urllib.error import HTTPError
from urllib.request import Request, urlopen

sys.path.insert(0, str(Path(__file__).resolve().parents[1] / "scripts/research"))
import billing_alert  # noqa: E402
import cron_report  # noqa: E402
import incident_delivery  # noqa: E402
import monitor  # noqa: E402

TOKEN = "t" * 40


class BillingRecordTests(unittest.TestCase):
    def setUp(self):
        self.dir = tempfile.TemporaryDirectory()
        self.addCleanup(self.dir.cleanup)
        self.path = Path(self.dir.name) / "monitor.sqlite3"

    def report(self, db, code, at, job="billing-live"):
        return cron_report.record(db, {"job": job, "ok": False, "codes": [code]}, monitor, seen_at=at)

    def test_only_billing_jobs_and_fixed_codes_are_accepted(self):
        with monitor.connect(self.path) as db:
            for bad in ({"job": "billing-live", "ok": False, "codes": ["card-declined"]},
                        {"job": "billing-live", "ok": False, "codes": ["user@example.com"]},
                        {"job": "billing-other", "ok": False, "codes": ["webhook-error"]}):
                with self.assertRaises(ValueError):
                    cron_report.record(db, bad, monitor)
            self.assertEqual(db.execute("SELECT count(*) FROM operational_incidents").fetchone()[0], 0)

    def test_one_critical_incident_per_service_code_and_jst_day(self):
        with monitor.connect(self.path) as db:
            self.assertEqual(self.report(db, "webhook-error", "2026-12-14T01:00:00.000+00:00"), "opened")
            self.assertEqual(self.report(db, "webhook-error", "2026-12-14T05:00:00.000+00:00"), "ongoing")
            self.assertEqual(self.report(db, "kickback-error", "2026-12-14T05:00:00.000+00:00"), "opened", "another code is its own alert")
            self.assertEqual(self.report(db, "webhook-error", "2026-12-14T06:00:00.000+00:00", job="resolute-payments"), "opened")
            row = db.execute("SELECT category,subject,severity,status,occurrences,last_error_code FROM operational_incidents "
                             "WHERE incident_key='billing:billing-live:webhook-error:2026-12-14'").fetchone()
            self.assertEqual(tuple(row), ("billing", "billing-live", "critical", "open", 2, "billing-failed:billing-live:webhook-error"))
            # 15:00 UTC is the next JST day: a new alert, and yesterday's incidents of that service close (silently, below).
            self.assertEqual(self.report(db, "webhook-error", "2026-12-14T15:00:00.000+00:00"), "opened")
            open_keys = sorted(r[0] for r in db.execute("SELECT incident_key FROM operational_incidents WHERE status='open'"))
            transitions = [tuple(r) for r in db.execute("SELECT incident_key,transition FROM incident_notification_outbox ORDER BY id")]
        self.assertEqual(open_keys, ["billing:billing-live:webhook-error:2026-12-15", "billing:resolute-payments:webhook-error:2026-12-14"])
        self.assertEqual([t for k, t in transitions if t == "opened"], ["opened"] * 4)

    def test_openings_are_pushed_at_once_and_resolutions_never(self):
        now = datetime(2026, 12, 14, 1, 1, tzinfo=timezone.utc)
        claim = {"key": "billing:billing-live:kickback-error:2026-12-14", "category": "billing", "subject": "billing-live",
                 "severity": "critical", "transition": "opened", "errorCode": "billing-failed:billing-live:kickback-error",
                 "occurredAt": (now - timedelta(minutes=1)).isoformat(), "incidentStatus": "open", "revision": 1, "incidentRevision": 1}
        self.assertTrue(incident_delivery.urgent(claim))
        self.assertEqual(incident_delivery.hold_decision(claim, "2026-12-13T00:00:00Z", now), ("send", None))
        sent = []
        self.assertEqual(incident_delivery.send_owner_push(claim, ['{}'], lambda sub, msg: sent.append(msg) or 201, now=now), 1)
        self.assertEqual(sent[0]["title"], "【異常】決済（Tech Phase PRO）に問題があります")
        self.assertIn("キックバック", sent[0]["body"])
        self.assertIn("コード kickback-error", sent[0]["body"])
        resolved = {**claim, "transition": "resolved", "errorCode": None, "lastErrorCode": claim["errorCode"]}
        self.assertEqual(incident_delivery.send_owner_push(resolved, ['{}'], lambda sub, msg: 201, now=now), 0)

    def test_an_overpaid_bank_deposit_is_one_alert_per_order_and_never_closed_by_the_day(self):
        """Dec 15 (owner): 過入金 (mf=3) once per order; two orders the same day are two pushes; a repeat is only counted."""
        a, b = "bank-overpaid-0123456789ab", "bank-overpaid-ba9876543210"
        with monitor.connect(self.path) as db:
            self.assertEqual(self.report(db, a, "2026-12-15T01:00:00.000+00:00"), "opened")
            self.assertEqual(self.report(db, b, "2026-12-15T02:00:00.000+00:00"), "opened", "another order the same day")
            self.assertEqual(self.report(db, a, "2026-12-15T03:00:00.000+00:00"), "ongoing", "the same order is not pushed again")
            self.assertEqual(self.report(db, "webhook-error", "2026-12-15T16:00:00.000+00:00"), "opened")  # the next JST day
            self.assertEqual(self.report(db, a, "2026-12-15T17:00:00.000+00:00"), "ongoing", "not even on a later day")
            self.assertEqual(self.report(db, a, "2026-12-15T17:00:00.000+00:00", job="resolute-payments"), "opened")
            rows = {r[0]: r[1] for r in db.execute("SELECT incident_key,status FROM operational_incidents")}
            opened = [r[0] for r in db.execute("SELECT incident_key FROM incident_notification_outbox WHERE transition='opened'")]
        self.assertEqual(rows["billing:billing-live:" + a], "open")
        self.assertEqual(rows["billing:billing-live:" + b], "open")
        self.assertEqual(opened.count("billing:billing-live:" + a), 1)
        for bad in ("bank-overpaid-XYZ", "bank-overpaid-0123456789abc", "bank-underpaid-0123456789ab"):
            with monitor.connect(self.path) as db, self.assertRaises(ValueError):
                self.report(db, bad, "2026-12-15T01:00:00.000+00:00")

    def test_overpaid_phone_text_asks_for_the_refund_and_carries_no_order(self):
        for job, name in billing_alert.JOBS.items():
            message = incident_delivery.push_message({"key": "billing:%s:bank-overpaid-0123456789ab" % job, "category": "billing",
                                                      "subject": job, "transition": "opened",
                                                      "errorCode": "billing-failed:%s:bank-overpaid-0123456789ab" % job})
            self.assertEqual(message["title"], "【要対応】決済（%s）に問題があります" % name)
            self.assertEqual(message["body"], "銀行振込で請求額より多く振り込まれた入金があります。管理画面で確認し、差額の返金をしてください。")
        claim = {"key": "billing:billing-live:bank-overpaid-0123456789ab", "category": "billing", "severity": "critical",
                 "transition": "opened", "errorCode": "billing-failed:billing-live:bank-overpaid-0123456789ab"}
        self.assertTrue(incident_delivery.urgent(claim))

    def test_a_held_card_payment_is_one_alert_per_order_with_its_own_text(self):
        """Dec 16 (owner): a card payment held for review (e.g. a duplicate purchase) once per order, never closed by the day."""
        a, b = "card-review-0123456789ab", "card-review-ba9876543210"
        with monitor.connect(self.path) as db:
            self.assertEqual(self.report(db, a, "2026-12-16T03:55:00.000+00:00", job="resolute-payments"), "opened")
            self.assertEqual(self.report(db, b, "2026-12-16T04:00:00.000+00:00", job="resolute-payments"), "opened")
            self.assertEqual(self.report(db, a, "2026-12-16T17:00:00.000+00:00", job="resolute-payments"), "ongoing")
        for bad in ("card-review-XYZ", "card-review-0123456789abc"):
            with monitor.connect(self.path) as db, self.assertRaises(ValueError):
                self.report(db, bad, "2026-12-16T01:00:00.000+00:00")
        message = incident_delivery.push_message({"key": "billing:resolute-payments:" + a, "category": "billing",
                                                  "subject": "resolute-payments", "transition": "opened",
                                                  "errorCode": "billing-failed:resolute-payments:" + a})
        self.assertEqual(message["title"], "【要対応】決済（RESOLUTE）に問題があります")
        self.assertEqual(message["body"], billing_alert.CARD_REVIEW_TEXT)
        self.assertIn("取り消", message["body"])

    def test_phone_text_has_codes_only(self):
        for code in billing_alert.CODES:
            for job, name in billing_alert.JOBS.items():
                message = incident_delivery.push_message({"key": "k", "category": "billing", "subject": job, "transition": "opened",
                                                          "errorCode": "billing-failed:%s:%s" % (job, code)})
                self.assertEqual(message["title"], "【異常】決済（%s）に問題があります" % name)
                self.assertIn("コード %s" % code, message["body"])
                self.assertNotRegex(message["body"], r"@|\d{4}")

    def test_route_accepts_billing_reports_with_the_cron_report_token(self):
        import service
        directory = tempfile.TemporaryDirectory()
        self.addCleanup(directory.cleanup)
        app = SimpleNamespace(db_path=Path(directory.name) / "monitor.sqlite3", db_lock=threading.Lock())
        server = service.ThreadingHTTPServer(("127.0.0.1", 0), service.Handler)
        server.app = app
        threading.Thread(target=server.serve_forever, daemon=True).start()
        url = f"http://127.0.0.1:{server.server_port}/internal/cron-report"

        def post(body, token=TOKEN):
            try:
                with urlopen(Request(url, data=json.dumps(body).encode(), method="POST",
                                     headers={"Content-Type": "application/json", "Authorization": "Bearer " + token}), timeout=5) as response:
                    return response.status, json.loads(response.read())
            except HTTPError as error:
                return error.code, json.loads(error.read())
        try:
            with mock.patch.dict(os.environ, {cron_report.TOKEN_ENV: TOKEN}, clear=True):
                self.assertEqual(post({"job": "resolute-payments", "ok": False, "codes": ["renewal-job-failed"]}, "w" * 40)[0], 401)
                self.assertEqual(post({"job": "resolute-payments", "ok": False, "codes": ["card-declined"]})[0], 400)
                self.assertEqual(post({"job": "resolute-payments", "ok": False, "codes": ["renewal-job-failed"]}),
                                 (200, {"ok": True, "transition": "opened"}))
        finally:
            server.shutdown()
            server.server_close()
        with monitor.connect(app.db_path) as db:
            self.assertEqual(db.execute("SELECT category,severity,status FROM operational_incidents").fetchone()[:], ("billing", "critical", "open"))

    def test_billing_token_reports_billing_jobs_only(self):
        import service
        directory = tempfile.TemporaryDirectory()
        self.addCleanup(directory.cleanup)
        app = SimpleNamespace(db_path=Path(directory.name) / "monitor.sqlite3", db_lock=threading.Lock())
        server = service.ThreadingHTTPServer(("127.0.0.1", 0), service.Handler)
        server.app = app
        threading.Thread(target=server.serve_forever, daemon=True).start()
        base = f"http://127.0.0.1:{server.server_port}"
        billing = "b" * 40

        def call(path, body=None, token=billing):
            data = None if body is None else json.dumps(body).encode()
            try:
                with urlopen(Request(base + path, data=data, method="POST" if body is not None else "GET",
                                     headers={"Content-Type": "application/json", "Authorization": "Bearer " + token}), timeout=5) as response:
                    return response.status
            except HTTPError as error:
                return error.code
        try:
            with mock.patch.dict(os.environ, {cron_report.TOKEN_ENV: TOKEN, cron_report.BILLING_TOKEN_ENV: billing}, clear=True):
                self.assertEqual(call("/internal/cron-report", {"job": "billing-live", "ok": False, "codes": ["webhook-error"]}), 200)
                self.assertEqual(call("/internal/cron-report", {"job": "daily-checks", "ok": False, "codes": ["live"]}), 401)
                self.assertEqual(call("/health"), 401)
                self.assertEqual(call("/internal/cron-report", {"job": "daily-checks", "ok": True, "codes": []}, TOKEN), 200)
            with mock.patch.dict(os.environ, {cron_report.BILLING_TOKEN_ENV: billing}, clear=True):
                self.assertEqual(call("/internal/cron-report", {"job": "resolute-payments", "ok": False, "codes": ["renewal-job-failed"]}), 200)
        finally:
            server.shutdown()
            server.server_close()


if __name__ == "__main__":
    unittest.main()
