import io
import json
import os
import sys
import unittest
from contextlib import redirect_stdout
from datetime import datetime, timedelta, timezone
from pathlib import Path
from unittest import mock

sys.path.insert(0, str(Path(__file__).resolve().parents[1] / "scripts/research"))
import production_watch as watch  # noqa: E402

NOW = datetime(2026, 11, 20, 6, 0, tzinfo=timezone.utc)
SECRET = "https://private.example/secret-title-and-figures"


def healthy(now=NOW):
    def at(**delta):
        return (now - timedelta(**delta)).isoformat()

    return {
        "/api/research/company-wire": {"ok": True, "items": {"NVDA": [
            {"titleJa": "見出し", "publishedAt": at(minutes=30 + n), "url": SECRET} for n in range(12)]}},
        "/api/research/news": {"ok": True, "items": [], "officialUpdates": [{"observedAt": at(hours=5), "title": SECRET}]},
        "/api/research/live": {"ok": True, "mode": "automatic", "monitor": {"lastCycleAgeSeconds": 12},
                               "snapshot": {"generatedAt": at(seconds=20), "sources": [{"url": SECRET}] * 150}},
        "/api/research/freshness": {"ok": True, "status": "ok", "lastCycleAt": at(seconds=30)},
        "/api/research/earnings-results": {"ok": True, "complete": True, "resultBriefs": [
            {"publicAt": at(days=2), "facts": [{"value": SECRET}]}]},
        "/api/research/stocks": {"ok": True, "results": [{"ticker": "NVDA", "name": SECRET}]},
        "/health": {"ready": True, "lastCycleAt": at(seconds=15), "health": {"status": "ready", "issues": []}},
    }


def fetcher(payloads, ms=300, status=200, overrides=None):
    def fetch(url, timeout):
        path = "/" + url.split("://", 1)[1].split("/", 1)[1].split("?", 1)[0]
        if overrides and path in overrides:
            return overrides[path]
        return status, payloads[path], ms, None
    return fetch


_NO_WAIT = mock.patch.object(watch, "time", mock.Mock(sleep=lambda seconds: None))  # a retried monitor answer never waits in tests


def setUpModule():
    _NO_WAIT.start()


def tearDownModule():
    _NO_WAIT.stop()


class ProductionWatchTests(unittest.TestCase):
    def test_a_slow_or_delayed_monitor_answer_is_asked_once_more(self):
        # Dec 9 22:37 UTC: /health took 20.8 s and freshness said "delayed" while the monitor's database lock was busy; a minute
        # later both were fine. One bad answer of these two is asked again before it fails the run.
        payloads, calls, waits = healthy(), {}, []
        delayed = {"ok": True, "status": "delayed", "lastCycleAt": (NOW - timedelta(seconds=1)).isoformat()}

        def fetch(url, timeout):
            path = "/" + url.split("://", 1)[1].split("/", 1)[1].split("?", 1)[0]
            calls[path] = calls.get(path, 0) + 1
            if calls[path] == 1 and path == "/health":
                return 200, payloads[path], 20817, None
            if calls[path] == 1 and path == "/api/research/freshness":
                return 200, delayed, 240, None
            return 200, payloads[path], 300, None
        summary = watch.run(fetch=fetch, now=NOW, sleep=waits.append)
        self.assertEqual(summary["failed"], [], summary)
        self.assertEqual(waits, [watch.RETRY_SECONDS] * 2)
        self.assertEqual(summary["checks"]["monitorHealth"]["retried"]["ms"], 20817)
        self.assertEqual(calls["/api/research/news"], 1, "the other checks are asked once")
        # still bad on the second answer: it fails
        summary = watch.run(fetch=lambda url, timeout: (200, delayed, 240, None) if "freshness" in url else fetcher(payloads)(url, timeout),
                            now=NOW, sleep=lambda s: None)
        self.assertEqual(summary["failed"], ["freshness"])

    def test_all_healthy(self):
        summary = watch.run(fetch=fetcher(healthy()), now=NOW)
        self.assertTrue(summary["ok"], summary)
        self.assertEqual(summary["failed"], [])
        self.assertEqual(set(summary["checks"]), {"homeBand", "news", "live", "freshness", "earningsResults",
                                                  "compareSearch", "monitorHealth", "proCompare"})
        self.assertEqual(summary["checks"]["proCompare"], {"ok": True, "skipped": "no-token"})

    def test_output_holds_only_flags_counts_and_codes(self):
        out = io.StringIO()
        with mock.patch.dict(os.environ, {"PRODUCTION_WATCH": "true"}, clear=True), \
                mock.patch.object(watch, "request", fetcher(healthy(datetime.now(timezone.utc)))), redirect_stdout(out):
            self.assertEqual(watch.main(), 0)
        self.assertNotIn("secret", out.getvalue())
        self.assertNotIn("http", out.getvalue())
        line = json.loads(out.getvalue())
        for result in line["checks"].values():
            for value in result.values():
                self.assertTrue(value is None or isinstance(value, (bool, int, str)))

    def test_live_public_summary_is_counted_by_its_source_count(self):
        # Dec 7: anyone but the owner gets the summary (lib/research/live-public.ts): a count, never the sources themselves.
        payloads = healthy()
        payloads["/api/research/live"] = {"ok": True, "mode": "automatic", "monitor": {"lastCycleAgeSeconds": 12},
                                          "snapshot": {"generatedAt": (NOW - timedelta(seconds=20)).isoformat(), "sourceCount": 1175}}
        summary = watch.run(fetch=fetcher(payloads), now=NOW)
        self.assertEqual(summary["failed"], [], summary)
        self.assertEqual(summary["checks"]["live"]["sources"], 1175)
        payloads["/api/research/live"]["snapshot"]["sourceCount"] = 3
        self.assertEqual(watch.run(fetch=fetcher(payloads), now=NOW)["failed"], ["live"])

    def test_snapshot_fallback_on_live_fails_the_run(self):
        payloads = healthy()
        payloads["/api/research/live"] = {"ok": False, "mode": "snapshot", "error": "monitor-unavailable",
                                          "diagnosticReason": "oversized-response",
                                          "snapshot": {"generatedAt": "2026-09-19T12:33:15.714Z", "sources": [{}] * 332}}
        summary = watch.run(fetch=fetcher(payloads), now=NOW)
        self.assertEqual(summary["failed"], ["live"])
        self.assertTrue(summary["checks"]["live"]["fallback"])

    def test_stale_empty_slow_and_unreachable_answers_fail(self):
        payloads = healthy()
        payloads["/api/research/company-wire"]["items"]["NVDA"] = [
            {"titleJa": "x", "publishedAt": (NOW - timedelta(days=2)).isoformat()}] * 12
        payloads["/api/research/stocks"] = {"ok": True, "results": []}
        payloads["/api/research/earnings-results"]["complete"] = False
        payloads["/health"]["health"] = {"status": "degraded", "issues": ["monitor-stale"]}
        overrides = {"/api/research/news": (None, None, 25000, "timeout"),
                     "/api/research/freshness": (200, payloads["/api/research/freshness"], 9000, None)}
        summary = watch.run(fetch=fetcher(payloads, overrides=overrides), now=NOW)
        self.assertEqual(set(summary["failed"]), {"homeBand", "compareSearch", "earningsResults", "monitorHealth",
                                                  "news", "freshness"})
        self.assertEqual(summary["checks"]["news"]["error"], "timeout")
        self.assertFalse(summary["checks"]["freshness"]["fast"])

    def test_http_error_and_unexpected_shape_fail(self):
        payloads = healthy()
        payloads["/api/research/company-wire"] = {"ok": True, "items": "not-a-dict"}
        overrides = {"/health": (503, None, 100, "http-error")}
        summary = watch.run(fetch=fetcher(payloads, overrides=overrides), now=NOW)
        self.assertIn("monitorHealth", summary["failed"])
        self.assertIn("homeBand", summary["failed"])

    def test_enabled_by_its_own_flag_or_the_selfcheck_flag(self):
        self.assertFalse(watch.enabled({}))
        self.assertTrue(watch.enabled({"PRODUCTION_WATCH": "true"}))
        self.assertTrue(watch.enabled({"EARNINGS_SELFCHECK": "true"}))
        self.assertFalse(watch.enabled({"EARNINGS_SELFCHECK": "true", "PRODUCTION_WATCH": "false"}))
        out = io.StringIO()
        with mock.patch.dict(os.environ, {}, clear=True), \
                mock.patch.object(watch, "request", side_effect=AssertionError("must not run")), redirect_stdout(out):
            self.assertEqual(watch.main(), 0)
        self.assertTrue(out.getvalue().startswith("DISABLED"))


TOKEN = "t" * 40


def pro_company(ticker, missing=(), invalid=(), status="ready"):
    present = [f for f in watch.PRO_FACTORS if f not in missing]
    return {"ticker": ticker, "status": status, "factors": {"present": present, "missing": list(missing), "kinds": {}},
            "strengths": [{"id": "revenue-growth", "ja": SECRET, "en": SECRET}], "weaknesses": [], "invalid": list(invalid)}


def pro_payload(**changes):
    pairs = [{"tickers": list(t), "ok": True, "comparable": True, "companies": [pro_company(x) for x in t]}
             for t in watch.PRO_COMPARE_PAIRS]
    for index, pair in changes.items():
        pairs[int(index[1:])] = pair
    return {"ok": True, "generatedAt": NOW.isoformat(), "pairs": pairs}


def authed_fetcher(payloads, pro, seen):
    public = fetcher(payloads)

    def fetch(url, timeout, token=None):
        seen.append((url, token))
        if url.endswith("/api/research/internal/pro-check"):
            return (200, pro, 4000, None) if token == TOKEN else (404, None, 50, "http-error")
        assert token is None, "the secret is sent to the pro check only"
        return public(url, timeout)
    return fetch


class ProCompareTests(unittest.TestCase):
    def test_all_pairs_complete_pass_and_the_token_goes_only_to_the_site_check(self):
        seen = []
        summary = watch.run(fetch=authed_fetcher(healthy(), pro_payload(), seen), now=NOW, token=TOKEN)
        self.assertTrue(summary["ok"], summary)
        result = summary["checks"]["proCompare"]
        self.assertEqual((result["pairs"], result["companies"], result["missingFactors"], result["invalidNumbers"]), (6, 12, 0, 0))
        self.assertEqual([url for url, token in seen if token], ["https://techphase.app/api/research/internal/pro-check"])
        self.assertEqual(summary["details"]["proCompare"]["NVDA"], {"missing": [], "invalid": [], "strengths": 1, "weaknesses": 0})

    def test_missing_factor_invalid_number_and_failed_pair_fail(self):
        broken = pro_payload(p1={"tickers": ["NVDA", "AMD"], "ok": True, "comparable": False,
                                 "companies": [pro_company("NVDA", missing=("valuation",)),
                                               pro_company("AMD", invalid=("absurd:quarterOperatingMargin",))]},
                             p2={"tickers": ["JPM", "GS"], "ok": False, "error": "unavailable"})
        summary = watch.run(fetch=authed_fetcher(healthy(), broken, []), now=NOW, token=TOKEN)
        self.assertEqual(summary["failed"], ["proCompare"])
        result = summary["checks"]["proCompare"]
        self.assertFalse(result["valid"])
        self.assertEqual((result["pairs"], result["missingFactors"], result["invalidNumbers"]), (5, 1, 1))
        self.assertIn("NVDA:missing=valuation", result["problems"])
        self.assertIn("AMD:invalid=absurd:quarterOperatingMargin", result["problems"])
        self.assertIn("JPM/GS=unavailable", result["problems"])

    def test_validator_rejects_wrong_shape_absent_companies_and_a_non_ready_company(self):
        check = watch.check_pro_compare
        self.assertFalse(check({"ok": True, "pairs": []}, NOW)["valid"])
        self.assertFalse(check({"ok": False, "pairs": pro_payload()["pairs"]}, NOW)["valid"])
        absent = pro_payload(p0={"tickers": ["BRK-B", "ORCL"], "ok": True, "companies": [pro_company("BRK-B")]})
        self.assertIn("ORCL=absent", check(absent, NOW)["problems"])
        unready = pro_payload(p5={"tickers": ["AAPL", "MSFT"], "ok": True, "companies": [pro_company("AAPL"), pro_company("MSFT", status="unavailable")]})
        verdict = check(unready, NOW)
        self.assertFalse(verdict["valid"])
        self.assertIn("MSFT:invalid=status:unavailable", verdict["problems"])
        self.assertTrue(check(pro_payload(), NOW)["valid"])

    def test_share_price_talk_in_a_fixed_pair_fails(self):
        talky = pro_company("NVDA")
        talky["priceTalk"] = ["valuation"]
        verdict = watch.check_pro_compare(pro_payload(p1={"tickers": ["NVDA", "AMD"], "ok": True, "companies": [talky, pro_company("AMD")]}), NOW)
        self.assertFalse(verdict["valid"])
        self.assertEqual(verdict["priceTalk"], 1)
        self.assertIn("NVDA:price=valuation", verdict["problems"])
        self.assertEqual(watch.incident_codes(verdict, verdict["detail"]), ["NVDA-price"])

    def test_the_days_rotation_counts_real_problems_only(self):
        """Nov 29 (HQ): the rotation over the companies a member can pick. A small company's genuine margin beyond -100% and a skipped
        comparison pass; share-price talk, an unexplained gap, a wrong figure and a comparison that failed do not."""
        def rotation(tickers, **company):
            entry = pro_company(tickers[0])
            entry.update(company)
            return {"tickers": list(tickers), "ok": True, "rotation": True, "companies": [entry, pro_company(tickers[1])]}
        fine = [rotation(("IONQ", "RGTI"), invalid=["absurd:quarterOperatingMargin"], why={"stability": "Four quarters of margins not available"}),
                {"tickers": ["KEY", "FITB"], "ok": False, "error": "time-budget", "rotation": True},
                {"tickers": ["OLD", "GONE"], "ok": False, "error": "unknown-company", "rotation": True}]
        payload = pro_payload()
        payload["pairs"] += fine
        verdict = watch.check_pro_compare(payload, NOW)
        self.assertTrue(verdict["valid"], verdict)
        self.assertEqual((verdict["rotationCompanies"], verdict["rotationSkipped"], verdict["rotationProblems"]), (2, 2, 0))
        self.assertNotIn("rotation", verdict["detail"])
        for bad, code in ((rotation(("IREN", "CIFR"), priceTalk=["valuation"]), "IREN-price"),
                          (rotation(("C", "USB"), unexplained=["financial"]), "C-unexplained"),
                          (rotation(("D", "AEP"), invalid=["negative:debtTotal"]), "D-invalid"),
                          (rotation(("X", "Y"), status="unavailable"), "X-invalid"),
                          # Owner, Nov 29: the overall verdict sentence never speaks of the share price either.
                          ({**rotation(("NVDA", "JPM")), "summaryPriceTalk": ["ja"]}, "summary-price")):
            payload = pro_payload()
            payload["pairs"] += [bad]
            verdict = watch.check_pro_compare(payload, NOW)
            self.assertFalse(verdict["valid"], code)
            self.assertEqual(watch.incident_codes(verdict, verdict["detail"]), [code])
        payload = pro_payload()
        payload["pairs"] += [{"tickers": ["A", "B"], "ok": False, "error": "unavailable", "rotation": True}]
        verdict = watch.check_pro_compare(payload, NOW)
        self.assertFalse(verdict["valid"])
        self.assertIn("A/B=unavailable", verdict["problems"])
        self.assertEqual(watch.incident_codes(verdict, verdict["detail"]), ["rotation"])

    def test_wrong_token_is_a_failure_and_no_token_or_plain_http_is_skipped(self):
        summary = watch.run(fetch=authed_fetcher(healthy(), pro_payload(), []), now=NOW, token="x" * 40)
        self.assertEqual(summary["failed"], ["proCompare"])
        self.assertEqual(summary["checks"]["proCompare"]["status"], 404)
        seen = []
        summary = watch.run(fetch=authed_fetcher(healthy(), pro_payload(), seen), now=NOW, token=TOKEN, site="http://example.test")
        self.assertEqual(summary["checks"]["proCompare"]["skipped"], "insecure-site")
        self.assertFalse(any(token for _, token in seen))
        self.assertTrue(watch.token_allowed("http://localhost:3000"))

    def test_log_lines_hold_no_secret_text_or_token(self):
        out = io.StringIO()
        env = {"PRODUCTION_WATCH": "true", "COMPARISON_WARM_SECRET": TOKEN}
        fetch = authed_fetcher(healthy(datetime.now(timezone.utc)), pro_payload(), [])
        with mock.patch.dict(os.environ, env, clear=True), mock.patch.object(watch, "request", fetch), redirect_stdout(out):
            self.assertEqual(watch.main(), 0)
        text = out.getvalue()
        self.assertNotIn(TOKEN, text)
        self.assertNotIn("secret", text)
        main_line, pro_line = [json.loads(line) for line in text.strip().splitlines()]
        self.assertEqual(main_line["check"], "production-watch")
        self.assertNotIn("details", main_line)
        for value in main_line["checks"]["proCompare"].values():
            self.assertTrue(value is None or isinstance(value, (bool, int, str)))
        self.assertEqual(pro_line["check"], "pro-compare")
        self.assertEqual(set(pro_line["companies"]), {t for pair in watch.PRO_COMPARE_PAIRS for t in pair})


# daily_checks.py (report instead of crash, Nov 23) is tested in test_cron_report.py.


class MonitorHealthTokenTests(unittest.TestCase):
    """Owner, Dec 7: the monitor's /health needs a token; it goes to the monitor's /health only, never to the site."""

    def test_a_brief_web_push_wait_is_not_a_monitor_failure(self):
        """Owner, Dec 16: web-push-stale for a moment (last poll 83 s ago) is not counted; five minutes or more still is."""
        def health(poll_age, issues=("web-push-stale",)):
            return {"ready": True, "lastCycleAt": (NOW - timedelta(seconds=15)).isoformat(),
                    "health": {"status": "degraded", "issues": list(issues)}, "webPush": {"lastPollAgeSeconds": poll_age}}
        self.assertTrue(watch.check_monitor_health(health(83), NOW)["valid"])
        self.assertFalse(watch.check_monitor_health(health(300), NOW)["valid"])
        self.assertFalse(watch.check_monitor_health(health(83, ("web-push-stale", "monitor-stale")), NOW)["valid"])
        no_push = health(83)
        del no_push["webPush"]
        self.assertFalse(watch.check_monitor_health(no_push, NOW)["valid"])

    def test_health_token_goes_only_to_the_monitor_health(self):
        public, seen = fetcher(healthy()), []

        def fetch(url, timeout, token=None):
            seen.append((url, token))
            if url.endswith("/health"):
                return public(url, timeout) if token == "h" * 40 else (401, None, 20, "http-error")
            assert token is None
            return public(url, timeout)
        summary = watch.run(fetch=fetch, now=NOW, health_token="h" * 40)
        self.assertTrue(summary["ok"], summary)
        self.assertEqual([url for url, token in seen if token], [f"{watch.MONITOR}/health"])
        self.assertFalse(watch.run(fetch=fetch, now=NOW)["checks"]["monitorHealth"]["ok"])

    def test_no_token_to_a_plain_http_monitor(self):
        seen = []

        def fetch(url, timeout, token=None):
            seen.append(token)
            return fetcher(healthy())(url, timeout)
        watch.run(fetch=fetch, now=NOW, monitor="http://monitor.example.test", health_token="h" * 40)
        self.assertFalse(any(seen))

    def test_token_choice(self):
        self.assertIsNone(watch.monitor_token({}))
        self.assertEqual(watch.monitor_token({"RESEARCH_CRON_REPORT_TOKEN": "cron"}), "cron")
        self.assertEqual(watch.monitor_token({"RESEARCH_CRON_REPORT_TOKEN": "cron", "RESEARCH_MONITOR_TOKEN": "site"}), "site")
        self.assertEqual(watch.monitor_token({"RESEARCH_API_TOKEN": "api", "RESEARCH_CRON_REPORT_TOKEN": "cron"}), "api")


if __name__ == "__main__":
    unittest.main()
