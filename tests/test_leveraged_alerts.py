"""Operator alert for impossible leveraged-ETF moves (owner, Dec 3): one push per fund a New York date."""
from datetime import datetime, timedelta, timezone
import io
import json
from pathlib import Path
import sys
import tempfile
import unittest
from unittest.mock import patch

sys.path.insert(0, str(Path(__file__).resolve().parents[1] / "scripts/research"))
import comparison_warm
import incident_delivery
import leveraged_alerts
import monitor
import service

NOW = datetime(2026, 12, 3, 15, 0, tzinfo=timezone.utc)  # 10:00 in New York
AAOX = {"etf": "AAOX", "underlying": "AAOI", "raw": 1437.25, "adjusted": 3.21, "kind": "adjusted"}
IREX = {"etf": "IREX", "underlying": "IREN", "raw": 1169.0, "adjusted": None, "kind": "unknown"}


class LeveragedAlertsTests(unittest.TestCase):
    def setUp(self):
        self.folder = tempfile.TemporaryDirectory()
        self.db = monitor.connect(Path(self.folder.name) / "monitor.sqlite")

    def tearDown(self):
        self.db.close()
        self.folder.cleanup()

    def outbox(self):
        return [tuple(r) for r in self.db.execute("SELECT incident_key, transition FROM incident_notification_outbox ORDER BY rowid")]

    def test_one_alert_per_fund_per_new_york_date(self):
        self.assertEqual(leveraged_alerts.sync(self.db, [AAOX, IREX], NOW), ["leveraged-etf:AAOX:20261203", "leveraged-etf:IREX:20261203"])
        # Every minute after that the same funds are still reported: no new alert the same date, even once the move is gone and back.
        for minutes in (1, 2, 30):
            self.assertEqual(leveraged_alerts.sync(self.db, [AAOX], NOW + timedelta(minutes=minutes)), [])
        self.assertEqual(leveraged_alerts.sync(self.db, [AAOX, IREX], NOW + timedelta(hours=2)), [])
        self.assertEqual(self.outbox(), [("leveraged-etf:AAOX:20261203", "opened"), ("leveraged-etf:IREX:20261203", "opened")])
        row = self.db.execute("SELECT category, subject, severity, last_error_code FROM operational_incidents WHERE incident_key=?",
                              ("leveraged-etf:AAOX:20261203",)).fetchone()
        self.assertEqual(tuple(row), ("leveraged-etf", "AAOX", "critical", "leveraged-change:adjusted:1437.2:3.2:AAOI"))
        # The next New York date: the fund alerts again; the earlier date closes (its resolution is never pushed).
        tomorrow = NOW + timedelta(days=1)
        self.assertEqual(leveraged_alerts.sync(self.db, [AAOX], tomorrow), ["leveraged-etf:AAOX:20261204"])
        status = dict(self.db.execute("SELECT incident_key, status FROM operational_incidents").fetchall())
        self.assertEqual(status, {"leveraged-etf:AAOX:20261203": "resolved", "leveraged-etf:IREX:20261203": "resolved",
                                  "leveraged-etf:AAOX:20261204": "open"})

    def test_the_date_is_new_yorks(self):
        late = datetime(2026, 12, 4, 3, 0, tzinfo=timezone.utc)  # still Dec 3 in New York
        self.assertEqual(leveraged_alerts.sync(self.db, [AAOX], late), ["leveraged-etf:AAOX:20261203"])

    def test_malformed_alerts_are_dropped(self):
        bad = [None, {"etf": "aaox", "underlying": "AAOI", "raw": 200, "adjusted": 1, "kind": "adjusted"},
               {"etf": "AAOX", "underlying": "AAOI", "raw": "200", "adjusted": 1, "kind": "adjusted"},
               {"etf": "AAOX", "underlying": "AAOI", "raw": 200, "adjusted": "x", "kind": "adjusted"},
               {"etf": "AAOX", "underlying": "AAOI", "raw": 200, "adjusted": 1, "kind": "other"}, "AAOX"]
        self.assertEqual(leveraged_alerts.parse(bad), [])
        self.assertEqual(leveraged_alerts.sync(self.db, bad, NOW), [])
        self.assertEqual(leveraged_alerts.parse({"etf": "AAOX"}), [])

    def test_push_text_names_the_fund_the_change_and_what_the_screen_shows(self):
        leveraged_alerts.sync(self.db, [AAOX, IREX, {**AAOX, "etf": "APLX", "underlying": "APLD", "raw": -250.0, "adjusted": -150.5, "kind": "over-100"}], NOW)
        messages = {}
        for key, code in self.db.execute("SELECT incident_key, last_error_code FROM operational_incidents"):
            claim = {"key": key, "category": "leveraged-etf", "subject": key.split(":")[1], "transition": "opened", "errorCode": code, "severity": "critical"}
            # Dec 10 (owner): only a change still shown beyond 100% (a wrong figure on members' screens) reaches the phone.
            self.assertEqual(incident_delivery.urgent(claim), claim["subject"] == "APLX")
            messages[claim["subject"]] = incident_delivery.push_message(claim)
        self.assertEqual(messages["AAOX"]["title"], "【要対応】レバETF AAOXの前日比が+1437.2%")
        self.assertIn("対象株AAOI", messages["AAOX"]["body"])
        self.assertIn("+3.2%と表示", messages["AAOX"]["body"])
        self.assertIn("「—」", messages["IREX"]["body"])
        self.assertEqual(messages["APLX"]["title"], "【要対応】レバETF APLXの前日比が-250.0%")
        self.assertIn("-150.5%で、100%を超えたまま", messages["APLX"]["body"])
        self.assertEqual(messages["AAOX"]["url"], "/research")

    def test_resolution_is_never_pushed_and_opening_is(self):
        sent = []
        sender = lambda subscription, message: sent.append(message["title"]) or 201
        base = {"key": "leveraged-etf:APLX:20261203", "category": "leveraged-etf", "subject": "APLX", "severity": "critical",
                "occurredAt": NOW.isoformat(), "errorCode": "leveraged-change:over-100:-250.0:-150.5:APLD"}
        self.assertEqual(incident_delivery.send_owner_push({**base, "transition": "resolved"}, ["{}"], sender, NOW), 0)
        self.assertEqual(incident_delivery.send_owner_push({**base, "transition": "opened"}, ["{}"], sender, NOW), 1)
        self.assertEqual(sent, ["【要対応】レバETF APLXの前日比が-250.0%"])
        # Dec 10: a corrected (adjusted) or blanked (unknown) change shows nothing wrong: kept in the incident store, not pushed.
        adjusted = {**base, "subject": "AAOX", "errorCode": "leveraged-change:adjusted:1437.2:3.2:AAOI", "transition": "opened"}
        self.assertEqual(incident_delivery.send_owner_push(adjusted, ["{}"], sender, NOW), 0)
        self.assertEqual(len(sent), 1)

    def test_warm_answer_carries_the_alerts_to_the_monitor(self):
        class FakeResponse(io.BytesIO):
            def __enter__(self):
                return self

            def __exit__(self, *args):
                return False

        body = {"ok": True, "spent": 3, "tickers": [], "leveragedAlerts": [AAOX]}
        env = {"COMPARISON_WARM_URL": "https://techphase.app/api/research/compare/warm", "COMPARISON_WARM_SECRET": "s" * 40}
        result = comparison_warm.run_once(env, lambda request, timeout: FakeResponse(json.dumps(body).encode()))
        self.assertEqual(result["leveragedAlerts"], [AAOX])

    def test_service_opens_the_incident_from_the_warm_answer(self):
        app = service.AutomaticMonitor(Path(self.folder.name) / "service.sqlite", Path(self.folder.name) / "snapshot.json")
        with patch("builtins.print"):
            self.assertEqual(app.sync_leveraged_alerts([AAOX], NOW), ["leveraged-etf:AAOX:20261203"])
            self.assertEqual(app.sync_leveraged_alerts([AAOX], NOW + timedelta(minutes=1)), [])


if __name__ == "__main__":
    unittest.main()
