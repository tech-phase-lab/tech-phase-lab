"""Nov 27 (HQ): the research monitor runs the PRO Stock Comparison check itself (it already holds COMPARISON_WARM_SECRET), once
shortly after start and then daily, logs the same two lines and alerts through its operational incidents."""
import io
import json
import sys
import tempfile
import unittest
from contextlib import redirect_stdout
from pathlib import Path
from unittest.mock import patch

sys.path.insert(0, str(Path(__file__).resolve().parents[0]))
sys.path.insert(0, str(Path(__file__).resolve().parents[1] / "scripts/research"))
import cron_report  # noqa: E402
import incident_delivery  # noqa: E402
import monitor  # noqa: E402
import production_watch as watch  # noqa: E402
from test_production_watch import NOW, pro_company, pro_payload  # noqa: E402

SECRET = "w" * 40
ENV = {"COMPARISON_WARM_URL": "https://techphase.app/api/research/compare/warm", "COMPARISON_WARM_SECRET": SECRET}


def site_fetch(payload, seen):
    def fetch(url, timeout, token=None):
        seen.append((url, token))
        return (200, payload, 3000, None) if token == SECRET else (404, None, 40, "http-error")
    return fetch


class MonitorProCompareTests(unittest.TestCase):
    def test_settings_come_from_the_warm_job_and_only_its_host_gets_the_secret(self):
        self.assertEqual(watch.monitor_settings(ENV), ("https://techphase.app", SECRET))
        for bad in ({}, {**ENV, "COMPARISON_WARM_SECRET": "short"}, {**ENV, "COMPARISON_WARM_URL": "http://techphase.app/x"},
                    {**ENV, "COMPARISON_WARM_URL": "https://u:p@techphase.app/x"}):
            self.assertIsNone(watch.monitor_settings(bad))
        self.assertIsNone(watch.monitor_pro_compare({}))

    def test_a_pass_prints_the_two_lines_and_calls_only_the_check_route(self):
        seen, out = [], io.StringIO()
        with redirect_stdout(out):
            self.assertEqual(watch.monitor_pro_compare(ENV, fetch=site_fetch(pro_payload(), seen), now=NOW), (True, []))
        self.assertEqual(seen, [("https://techphase.app/api/research/internal/pro-check", SECRET)])
        head, detail = [json.loads(line) for line in out.getvalue().strip().splitlines()]
        self.assertEqual((head["check"], head["source"], head["ok"], list(head["checks"])),
                         ("production-watch", "monitor", True, ["proCompare"]))
        self.assertEqual((detail["check"], detail["source"], len(detail["companies"])), ("pro-compare", "monitor", 12))
        self.assertNotIn(SECRET, out.getvalue())

    def test_a_failure_returns_fixed_codes_the_incident_accepts(self):
        broken = pro_payload(p1={"tickers": ["NVDA", "AMD"], "ok": True, "companies": [
            pro_company("NVDA", missing=("valuation",)), pro_company("AMD", invalid=("negative:debtTotal",))]},
            p0={"tickers": ["BRK-B", "ORCL"], "ok": False, "error": "unavailable"})
        with redirect_stdout(io.StringIO()):
            ok, codes = watch.monitor_pro_compare(ENV, fetch=site_fetch(broken, []), now=NOW)
        self.assertFalse(ok)
        # Dec 1: by cause and count, never a ticker list (the per-company detail stays in the log line).
        self.assertEqual(codes, ["figures-1", "factors-1", "pairs"])
        self.assertEqual(cron_report.parse({"job": "pro-compare", "ok": False, "codes": codes})[0], "pro-compare")
        with redirect_stdout(io.StringIO()):
            _, refused = watch.monitor_pro_compare(ENV, fetch=lambda url, timeout, token=None: (404, None, 40, "http-error"), now=NOW)
        self.assertEqual(refused, ["http-404"])
        many = {t: {"missing": ["cash"], "invalid": []} for t in "ABCDEFGHIJ"}
        self.assertEqual(len(watch.incident_codes({"ok": False}, many)), 8)

    def test_the_phone_text_names_the_check_and_its_cause_in_japanese(self):
        claim = {"key": "cron:pro-compare", "category": "cron-check", "subject": "pro-compare", "transition": "opened",
                 "severity": "critical", "errorCode": "cron-check-failed:pro-compare:factors-1"}
        message = cron_report.push_message(claim)
        self.assertIn("PRO銘柄比較の点検", message["title"])
        self.assertEqual(message["body"], "1社で比べる項目が欠けています（決算データは読めています）。")
        self.assertIsNotNone(incident_delivery.push_message(claim))
        sec = cron_report.push_message({**claim, "errorCode": "cron-check-failed:pro-compare:sec-unavailable-32"})
        self.assertIn("SECの決算データを32社分読み込めませんでした", sec["body"])
        self.assertNotRegex(sec["body"], r"[A-Z]{2,5}-(?:invalid|missing)")
        both = cron_report.push_message({**claim, "errorCode": "cron-check-failed:pro-compare:figures-2.price-talk-1.pairs"})
        self.assertEqual(both["body"], "2社の数値に正しくない値があります。1社の強み・弱みに株価の話が入っています。比較そのものを作れない組があります。")
        self.assertIn("HTTP 404", cron_report.push_message({**claim, "errorCode": "cron-check-failed:pro-compare:http-404"})["body"])

    def test_dec_1_every_company_unavailable_is_the_sec_not_a_broken_comparison(self):
        """06:56, 07:18 and 12:05 UTC: every company "status:unavailable" a few minutes after a monitor deploy; members were fine."""
        down = pro_payload(**{"p%d" % i: {"tickers": list(pair), "ok": True,
                                          "companies": [pro_company(t, status="unavailable") for t in pair]}
                              for i, pair in enumerate(watch.PRO_COMPARE_PAIRS)})
        with redirect_stdout(io.StringIO()):
            ok, codes = watch.monitor_pro_compare(ENV, fetch=site_fetch(down, []), now=NOW)
        self.assertEqual((ok, codes), (False, ["sec-unavailable-12"]))
        self.assertTrue(watch.transient(codes))
        self.assertFalse(watch.transient(["sec-unavailable-3", "figures-1"]))
        self.assertFalse(watch.transient(["http-404"]))


    def test_dec_8_momentum_without_its_price_series_is_asked_again_and_says_why(self):
        """08:22 UTC: AAPL and MSFT had every figure but price momentum, whose price series the site could not read at that moment."""
        def gap(ticker, why):
            company = pro_company(ticker, missing=("momentum",))
            company["why"] = {"momentum": why}
            return company
        lost = pro_payload(p5={"tickers": ["AAPL", "MSFT"], "ok": True, "companies": [
            gap("AAPL", "Price data not loaded yet"), gap("MSFT", "Price data not loaded yet")]})
        out = io.StringIO()
        with redirect_stdout(out):
            ok, codes = watch.monitor_pro_compare(ENV, fetch=site_fetch(lost, []), now=NOW)
        self.assertEqual((ok, codes), (False, ["prices-2"]))
        self.assertTrue(watch.transient(codes), "asked again ten minutes later before the owner is alerted")
        detail = json.loads(out.getvalue().strip().splitlines()[1])["companies"]
        self.assertEqual(detail["AAPL"]["why"], {"momentum": "Price data not loaded yet"}, "the log says why")
        # A series that was read but is too short, or any other missing factor, is a real gap: alerted at once.
        short = pro_payload(p5={"tickers": ["AAPL", "MSFT"], "ok": True, "companies": [
            gap("AAPL", "Not enough price history"), gap("MSFT", "Price data not loaded yet")]})
        with redirect_stdout(io.StringIO()):
            _, mixed = watch.monitor_pro_compare(ENV, fetch=site_fetch(short, []), now=NOW)
        self.assertEqual(mixed, ["prices-1", "factors-1"])
        self.assertFalse(watch.transient(mixed))
        claim = {"key": "cron:pro-compare", "category": "cron-check", "subject": "pro-compare", "transition": "opened",
                 "severity": "critical", "errorCode": "cron-check-failed:pro-compare:prices-2"}
        self.assertEqual(cron_report.push_message(claim)["body"],
                         "2社の株価データを読み込めず、株価モメンタムが欠けています（10分おきに3回とも失敗。決算データは読めています）。")


    def test_dec_8_a_late_valuation_is_shown_with_its_date_and_still_alerted(self):
        """Dec 2-7: Treasure Hunt's list stayed at the Nov 25 close. The site now shows that figure with its own close instead of 「—」;
        the check reports it as stale, which is alerted at once (not a transient read failure)."""
        def late(ticker):
            company = pro_company(ticker)
            company["stale"] = ["valuation"]
            return company
        payload = pro_payload(p5={"tickers": ["AAPL", "MSFT"], "ok": True, "companies": [late("AAPL"), late("MSFT")]})
        out = io.StringIO()
        with redirect_stdout(out):
            ok, codes = watch.monitor_pro_compare(ENV, fetch=site_fetch(payload, []), now=NOW)
        self.assertEqual((ok, codes), (False, ["stale-2"]))
        self.assertFalse(watch.transient(codes))
        lines = [json.loads(line) for line in out.getvalue().strip().splitlines()]
        self.assertEqual(lines[1]["companies"]["AAPL"]["stale"], ["valuation"])
        self.assertIn("AAPL:stale=valuation", lines[0]["checks"]["proCompare"]["problems"])
        claim = {"key": "cron:pro-compare", "category": "cron-check", "subject": "pro-compare", "transition": "opened",
                 "severity": "critical", "errorCode": "cron-check-failed:pro-compare:stale-2"}
        self.assertEqual(cron_report.push_message(claim)["body"],
                         "2社の割安性が古い終値のままです（画面にはその日付を表示中。トレジャーハントの毎日の計算を確認してください）。")
        # A company without the field (an older site) is read as before.
        fine = pro_payload()
        with redirect_stdout(io.StringIO()):
            self.assertEqual(watch.monitor_pro_compare(ENV, fetch=site_fetch(fine, []), now=NOW), (True, []))


class MonitorLaneTests(unittest.TestCase):
    def setUp(self):
        global service
        import service
        self.temp = tempfile.TemporaryDirectory()
        self.addCleanup(self.temp.cleanup)
        root = Path(self.temp.name)
        with patch.dict("os.environ", ENV):
            self.app = service.AutomaticMonitor(root / "db.sqlite", root / "snapshot.json")

    def lane(self, check, rounds):
        waits, out = [], io.StringIO()

        def wait(seconds):
            waits.append(seconds)
            if len(waits) > rounds:
                self.app.stop_event.set()
            return self.app.stop_event.is_set()
        with patch.dict("os.environ", ENV), patch.object(self.app.stop_event, "wait", side_effect=wait), redirect_stdout(out):
            self.app.run_pro_compare(check=check)
        return waits, out.getvalue()

    def test_runs_after_start_then_daily_and_opens_then_resolves_the_incident(self):
        results = iter([(False, ["NVDA-missing"]), (True, [])])
        waits, out = self.lane(lambda: next(results), 2)
        self.assertEqual(waits, [watch.PRO_COMPARE_START_DELAY, watch.PRO_COMPARE_RETRY, watch.PRO_COMPARE_INTERVAL])
        events = [json.loads(line) for line in out.splitlines() if line.startswith('{"event"')]
        self.assertEqual([e["transition"] for e in events], ["opened", "resolved"])
        with monitor.connect(self.app.db_path) as db:
            row = db.execute("SELECT category,subject,status,last_error_code FROM operational_incidents"
                             " WHERE incident_key='cron:pro-compare'").fetchone()
            transitions = [r[0] for r in db.execute("SELECT transition FROM incident_notification_outbox ORDER BY id")]
        self.assertEqual(tuple(row), ("cron-check", "pro-compare", "resolved", "cron-check-failed:pro-compare:NVDA-missing"))
        self.assertEqual(transitions, ["opened", "resolved"])

    def test_a_first_404_is_retried_in_30_minutes_without_an_incident(self):
        # The site's route may not be deployed yet when the monitor starts: a 404 then a pass opens and sends nothing.
        results = iter([(False, ["http-404"]), (True, [])])
        waits, out = self.lane(lambda: next(results), 2)
        self.assertEqual(watch.PRO_COMPARE_NOT_FOUND_RETRY, 1800)
        self.assertEqual(waits, [watch.PRO_COMPARE_START_DELAY, watch.PRO_COMPARE_NOT_FOUND_RETRY, watch.PRO_COMPARE_INTERVAL])
        events = [json.loads(line) for line in out.splitlines() if line.startswith('{"event"')]
        self.assertEqual(events[0]["transition"], "deferred")
        with monitor.connect(self.app.db_path) as db:
            self.assertIsNone(db.execute("SELECT 1 FROM operational_incidents WHERE incident_key='cron:pro-compare' AND status='open'").fetchone())
            self.assertEqual(db.execute("SELECT count(*) FROM incident_notification_outbox").fetchone()[0], 0)

    def test_a_second_failure_in_a_row_after_a_404_is_alerted(self):
        for second in (["http-404"], ["NVDA-missing"]):
            with self.subTest(second=second):
                self.setUp()
                results = iter([(False, ["http-404"]), (False, list(second))])
                waits, out = self.lane(lambda: next(results), 2)
                self.assertEqual(waits[:3], [watch.PRO_COMPARE_START_DELAY, watch.PRO_COMPARE_NOT_FOUND_RETRY, watch.PRO_COMPARE_RETRY])
                events = [json.loads(line) for line in out.splitlines() if line.startswith('{"event"')]
                self.assertEqual([e["transition"] for e in events], ["deferred", "opened"])

    def test_an_sec_refusal_is_asked_again_twice_before_the_owner_is_alerted(self):
        results = iter([(False, ["sec-unavailable-12"]), (False, ["sec-unavailable-12"]), (True, [])])
        waits, out = self.lane(lambda: next(results), 3)
        self.assertEqual(waits, [watch.PRO_COMPARE_START_DELAY, watch.PRO_COMPARE_TRANSIENT_RETRY, watch.PRO_COMPARE_TRANSIENT_RETRY,
                                 watch.PRO_COMPARE_INTERVAL])
        events = [json.loads(line) for line in out.splitlines() if line.startswith('{"event"')]
        self.assertEqual([e["transition"] for e in events], ["retrying", "retrying", "ok"])
        with monitor.connect(self.app.db_path) as db:
            self.assertEqual(db.execute("SELECT count(*) FROM incident_notification_outbox").fetchone()[0], 0)
        self.setUp()
        results = iter([(False, ["sec-unavailable-12"])] * 3)
        waits, out = self.lane(lambda: next(results), 3)
        events = [json.loads(line) for line in out.splitlines() if line.startswith('{"event"')]
        self.assertEqual([e["transition"] for e in events], ["retrying", "retrying", "opened"])
        self.assertEqual(waits[:4], [watch.PRO_COMPARE_START_DELAY, watch.PRO_COMPARE_TRANSIENT_RETRY, watch.PRO_COMPARE_TRANSIENT_RETRY,
                                     watch.PRO_COMPARE_RETRY])

    def test_the_first_run_waits_out_the_warm_up_after_a_start(self):
        self.assertEqual(watch.PRO_COMPARE_START_DELAY, 1800)

    def test_an_exception_is_logged_by_name_and_retried(self):
        def boom():
            raise TimeoutError(SECRET)
        waits, out = self.lane(boom, 1)
        self.assertIn('"pro-compare-failed","error":"TimeoutError"', out)
        self.assertNotIn(SECRET, out)
        self.assertEqual(waits, [watch.PRO_COMPARE_START_DELAY, watch.PRO_COMPARE_RETRY])

    def test_off_without_the_warm_settings(self):
        out = io.StringIO()
        with patch.dict("os.environ", {"COMPARISON_WARM_URL": "", "COMPARISON_WARM_SECRET": ""}), redirect_stdout(out):
            self.app.run_pro_compare(check=lambda: self.fail("must not run"))
        self.assertIn("pro-compare off", out.getvalue())


if __name__ == "__main__":
    unittest.main()
