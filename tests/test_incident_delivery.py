from datetime import datetime, timedelta, timezone
import importlib.util
import json
from pathlib import Path
import unittest


ROOT = Path(__file__).resolve().parents[1]
spec = importlib.util.spec_from_file_location(
    "incident_delivery_unit", ROOT / "scripts/research/incident_delivery.py"
)
delivery = importlib.util.module_from_spec(spec)
spec.loader.exec_module(delivery)


class FakeResponse:
    status = 204

    def close(self):
        pass


class IncidentDeliveryTests(unittest.TestCase):
    def test_configuration_requires_explicit_complete_settings(self):
        self.assertFalse(delivery.configuration({})["enabled"])
        with self.assertRaisesRegex(delivery.DeliveryUnavailable, "notification-token-invalid"):
            delivery.configuration({"RESEARCH_INCIDENT_DELIVERY_ENABLED": "true"})
        for url in ("http://alerts.example.com/hook", "https://127.0.0.1/hook", "https://user:pass@alerts.example.com/hook"):
            with self.assertRaisesRegex(delivery.DeliveryUnavailable, "notification-url-invalid"):
                delivery.configuration({
                    "RESEARCH_INCIDENT_DELIVERY_ENABLED": "true",
                    "RESEARCH_INCIDENT_DELIVERY_START_AT": "2026-09-20T00:00:00Z",
                    "RESEARCH_INCIDENT_WEBHOOK_URL": url,
                    "RESEARCH_INCIDENT_WEBHOOK_TOKEN": "x" * 40,
                })

    def test_webhook_payload_and_headers_exclude_transport_secrets(self):
        config = delivery.configuration({
            "RESEARCH_INCIDENT_DELIVERY_ENABLED": "true",
            "RESEARCH_INCIDENT_DELIVERY_START_AT": "2026-09-20T00:00:00Z",
            "RESEARCH_INCIDENT_WEBHOOK_URL": "https://alerts.example.com/hook",
            "RESEARCH_INCIDENT_WEBHOOK_TOKEN": "s" * 40,
        })
        claim = {
            "id": 1, "key": "source:NBIS", "revision": 1, "transition": "opened",
            "occurredAt": "2026-09-20T00:00:01+00:00", "category": "official-source",
            "subject": "NBIS", "severity": "warning", "errorCode": "timeout", "attempts": 1,
        }
        captured = {}

        def opener(request, timeout):
            captured["request"] = request
            captured["timeout"] = timeout
            return FakeResponse()

        self.assertTrue(delivery.send_webhook(config, claim, opener=opener))
        request = captured["request"]
        self.assertEqual(request.full_url, "https://alerts.example.com/hook")
        self.assertEqual(request.get_header("Authorization"), "Bearer " + "s" * 40)
        self.assertEqual(
            request.get_header("Idempotency-key"), "tech-phase:source:NBIS:1:opened"
        )
        body = request.data.decode()
        self.assertIn('"key":"source:NBIS"', body)
        self.assertNotIn("ssssssss", body)
        self.assertNotIn('"id"', body)


if __name__ == "__main__":
    unittest.main()


class OwnerPushTests(unittest.TestCase):
    NOW = datetime(2026, 11, 14, 6, 0, tzinfo=timezone.utc)

    def claim(self, severity="critical", transition="opened", minutes_ago=1):
        at = (self.NOW - timedelta(minutes=minutes_ago)).isoformat()
        return {"key": "discovery:all-sources", "transition": transition, "severity": severity, "category": "official-discovery",
                "errorCode": "discovery-all-sources-failing", "occurredAt": at}

    def test_web_push_mode_needs_web_push_and_an_explicit_cutover(self):
        base = {"RESEARCH_INCIDENT_DELIVERY_ENABLED": "true", "RESEARCH_INCIDENT_DELIVERY_MODE": "web-push"}
        with self.assertRaisesRegex(delivery.DeliveryUnavailable, "notification-web-push-disabled"):
            delivery.configuration(base)
        with self.assertRaisesRegex(delivery.DeliveryUnavailable, "notification-cutover-invalid"):
            delivery.configuration({**base, "WEB_PUSH_ENABLED": "true"})
        config = delivery.configuration({**base, "WEB_PUSH_ENABLED": "true", "RESEARCH_INCIDENT_DELIVERY_START_AT": "2026-11-14T05:00:00Z"})
        self.assertEqual((config["mode"], config["enabled"]), ("web-push", True))
        self.assertNotIn("token", config)

    def test_a_recent_critical_incident_reaches_every_owner_device(self):
        sent = []
        reached = delivery.send_owner_push(self.claim(), ['{"endpoint":"a"}', '{"endpoint":"b"}'], lambda sub, msg: sent.append((sub, msg)) or 201, now=self.NOW)
        self.assertEqual(reached, 2)
        self.assertEqual(sent[0][1]["title"], "🚨 公式発表の巡回が全社失敗しています")
        self.assertEqual(sent[0][1]["tag"], "incident-discovery:all-sources")

    def test_a_late_deep_analysis_names_the_company_and_the_check_in_japanese(self):
        claim = {**self.claim(), "key": "deep-analysis:NBIS", "errorCode": "deep-analysis-overdue:NBIS:copy-too-long"}
        message = delivery.push_message(claim)
        self.assertEqual(message["title"], "🚨 NBISの決算の深掘りが2時間たっても完成していません")
        self.assertIn("copy-too-long", message["body"])
        self.assertEqual(message["tag"], "incident-deep-analysis:NBIS")
        resolved = {**claim, "transition": "resolved", "errorCode": None, "lastErrorCode": claim["errorCode"], "category": "deep-analysis"}
        self.assertEqual(delivery.push_message(resolved)["title"], "✅ NBISの決算の深掘りが完成しました")

    def test_warnings_and_stale_rows_are_consumed_without_a_push(self):
        sent = []
        sender = lambda sub, msg: sent.append(msg) or 201
        self.assertEqual(delivery.send_owner_push(self.claim(severity="warning"), ['{}'], sender, now=self.NOW), 0)
        self.assertEqual(delivery.send_owner_push(self.claim(minutes_ago=31), ['{}'], sender, now=self.NOW), 0)
        self.assertEqual(sent, [])

    def test_a_critical_incident_that_reaches_no_device_is_a_failure_to_retry(self):
        with self.assertRaises(delivery.DeliveryFailed):
            delivery.send_owner_push(self.claim(), [], lambda sub, msg: 201, now=self.NOW)
        with self.assertRaises(delivery.DeliveryFailed):
            delivery.send_owner_push(self.claim(), ['{}'], lambda sub, msg: 410, now=self.NOW)
        with self.assertRaises(delivery.DeliveryFailed):
            delivery.send_owner_push(self.claim(), ['{}'], lambda sub, msg: 1 / 0, now=self.NOW)

    def test_resolution_says_what_came_back(self):
        sent = []
        claim = self.claim(transition="resolved")
        claim.update(errorCode=None, lastErrorCode="discovery-all-sources-failing")
        delivery.send_owner_push(claim, ['{}'], lambda sub, msg: sent.append(msg) or 200, now=self.NOW)
        self.assertEqual(sent[0]["title"], "✅ 公式発表の巡回が復旧しました")

    # Every code a sync_incident opens as critical (service.sync_health_incidents, headline_translation, official_research).
    CRITICAL_CODES = {
        "monitor": ["monitor-stale", "incident-watch-failed", "worker-thread-dead", "worker-thread-failing",
                    "worker-thread-not-started"],
        "backup": ["backup-failed", "backup-overdue"],
        "official-discovery": ["discovery-all-sources-failing"],
        "publication": ["headline-translation-configuration", "headline-translation-budget", "headline-translation-overdue",
                        "official-research-overdue"],
    }

    def test_no_incident_push_uses_the_vague_text(self):
        """Dec 1 (owner: 「こういう系たまーにくるけど大丈夫？」): every opening and every resolution names what failed or came back."""
        for category, codes in self.CRITICAL_CODES.items():
            for code in codes:
                with self.subTest(code=code):
                    opened = delivery.push_message({**self.claim(), "category": category, "errorCode": code})
                    resolved = delivery.push_message({**self.claim(transition="resolved"), "category": category, "errorCode": None,
                                                      "lastErrorCode": code})
                    self.assertIn(code, delivery.PUSH_TEXT)
                    self.assertIn(code, delivery.RESOLVED_TEXT)
                    for message in (opened, resolved):
                        self.assertNotIn("監視で異常を検知しました", message["title"])
                        self.assertNotIn("詳しくは監視の状態を確認してください", message["body"])
                        self.assertNotEqual(message["title"], "✅ 復旧しました")
                        self.assertNotEqual(message["body"], "監視の異常が解消しました。")
                        self.assertLessEqual(len(message["title"]), 40)

    def test_the_worker_thread_alerts_from_1082_say_what_stopped_and_where_to_look(self):
        dead = delivery.push_message({**self.claim(), "category": "monitor", "errorCode": "worker-thread-dead"})
        failing = delivery.push_message({**self.claim(), "category": "monitor", "errorCode": "worker-thread-failing"})
        self.assertEqual(dead["title"], "🚨 監視サーバーの処理が1つ止まりました")
        self.assertIn("workerThreads", dead["body"])
        self.assertEqual(failing["title"], "🚨 監視サーバーの処理が失敗を繰り返しています")
        self.assertIn("3回続けて失敗", failing["body"])

    def test_an_unlisted_code_still_says_its_category_and_plain_meaning(self):
        message = delivery.push_message({**self.claim(), "category": "official-source", "subject": "SNDK", "errorCode": "http-503"})
        self.assertEqual(message["title"], "🚨 公式発表の取得（SNDK）で異常: 相手のサーバーが一時的にエラーを返しています")
        self.assertIn("http-503", message["body"])
        resolved = delivery.push_message({**self.claim(transition="resolved"), "category": "official-source", "subject": "SNDK",
                                          "errorCode": None, "lastErrorCode": "http-503"})
        self.assertEqual(resolved["title"], "✅ 公式発表の取得（SNDK）が復旧しました")
        self.assertIn("http-503", resolved["body"])

    def test_earnings_patrol_names_the_company_and_each_check(self):
        claim = {**self.claim(), "key": "earnings-patrol:NVDA", "category": "earnings-patrol", "subject": "NVDA",
                 "errorCode": "eps-mismatch.section-stale"}
        message = delivery.push_message(claim)
        self.assertEqual(message["title"], "🚨 NVDAの決算の表示に問題があります")
        self.assertIn("サイトのEPSがSECの発表と合いません", message["body"])
        self.assertIn("サイトの決算の欄が新しい発表に変わっていません", message["body"])

    def test_an_opening_at_a_restart_or_in_a_flap_category_waits_and_a_gone_one_is_dropped(self):
        start = (self.NOW - timedelta(minutes=1)).isoformat()
        at_start = {**self.claim(), "category": "official-source", "occurredAt": (self.NOW - timedelta(seconds=30)).isoformat(),
                    "incidentStatus": "open", "incidentRevision": 1, "revision": 1}
        decision, until = delivery.hold_decision(at_start, start, self.NOW)
        self.assertEqual(decision, "hold")
        self.assertEqual(until, (self.NOW - timedelta(seconds=30) + timedelta(seconds=180)).isoformat(timespec="milliseconds"))
        self.assertEqual(delivery.hold_decision(at_start, start, self.NOW + timedelta(minutes=3))[0], "send")
        self.assertEqual(delivery.hold_decision({**at_start, "incidentStatus": "resolved"}, start, self.NOW)[0], "drop")
        self.assertEqual(delivery.hold_decision({**at_start, "incidentRevision": 2}, start, self.NOW)[0], "drop")
        later = (self.NOW - timedelta(hours=3)).isoformat()
        # Away from a restart: monitor health and publication queues wait two minutes, everything else goes at once.
        self.assertEqual(delivery.hold_decision(at_start, later, self.NOW)[0], "send")
        flap = {**at_start, "category": "publication"}
        self.assertEqual(delivery.hold_decision(flap, later, self.NOW)[0], "hold")
        self.assertEqual(delivery.hold_decision(flap, later, self.NOW + timedelta(seconds=91))[0], "send")
        # Resolutions and warnings are never held (the service pairs a resolution with its pushed opening).
        self.assertEqual(delivery.hold_decision({**at_start, "transition": "resolved"}, start, self.NOW)[0], "send")
        self.assertEqual(delivery.hold_decision({**at_start, "severity": "warning"}, start, self.NOW)[0], "send")

    def test_dec_2_only_what_members_see_and_needs_action_reaches_the_phone(self):
        """Owner, Dec 2: 「いらない通知ばっかりきてうっとうしい」."""
        push = [("monitor", "monitor-stale"), ("monitor", "worker-thread-dead"), ("monitor", "incident-watch-failed"),
                ("official-discovery", "discovery-all-sources-failing"), ("publication", "headline-translation-overdue"),
                ("publication", "official-research-overdue"), ("deep-analysis", "deep-analysis-overdue:NBIS:x"),
                ("earnings-figures", "figures-missing:MU:no-parser"), ("company-wire", "company-wire-translation-failing:idle"),
                ("stock-news", "stock-news-intake-stale"), ("cron-check", "cron-check-failed:pro-compare:figures-1"),
                ("earnings-patrol", "eps-mismatch"), ("web-push", "web-push-stalled"),
                ("translation", "translation-failure-rate:headline:30")]
        report = [("backup", "backup-failed"), ("backup", "backup-overdue"), ("monitor", "worker-thread-failing"),
                  ("translation", "translation-failure-rate:pulse:61"), ("translation", "translation-failure-rate:preview:40"),
                  ("official-source", "http-503"), ("llm-cost", "daily-limit")]
        for category, code in push:
            self.assertTrue(delivery.urgent({"category": category, "errorCode": code}), code)
        for category, code in report:
            self.assertFalse(delivery.urgent({"category": category, "errorCode": code}), code)
            sent = []
            claim = {**self.claim(), "category": category, "errorCode": code}
            self.assertEqual(delivery.send_owner_push(claim, ['{}'], lambda sub, msg: sent.append(msg) or 201, now=self.NOW), 0)
            self.assertEqual(sent, [])

    def test_dec_2_what_is_not_pushed_is_only_counted_by_kind(self):
        rows = [("backup", "database", "backup-overdue", None), ("backup", "database", "backup-overdue", None),
                ("official-source", "SNDK", "http-503", None), ("translation", "pulse", "translation-failure-rate:pulse:61", None)]
        self.assertEqual(delivery.digest_counts(rows), {"backup:backup-overdue": 2, "official-source:http-503": 1,
                                                        "translation:translation-failure-rate": 1})
        self.assertEqual(delivery.digest_counts([]), {})
        self.assertFalse(hasattr(delivery, "digest_message"), "no morning push text exists any more")

    def test_the_log_line_carries_only_fixed_codes(self):
        line = json.loads(delivery.log_line({**self.claim(), "errorCode": "monitor-stale"}, "held"))
        self.assertEqual(set(line), {"event", "key", "transition", "severity", "errorCode", "outcome"})
        self.assertEqual((line["event"], line["errorCode"], line["outcome"]), ("incident-push", "monitor-stale", "held"))
