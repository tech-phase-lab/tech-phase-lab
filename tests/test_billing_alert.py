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
