"""BLS CPI projection. Text mirrors the structure of the live release page."""
from datetime import datetime, timezone
from pathlib import Path
import json
import sys
import tempfile
import unittest
from unittest.mock import patch

sys.path.insert(0, str(Path(__file__).resolve().parents[1] / "scripts/research"))
import bls_cpi
import monitor
import release_watch
import signals

TEXT = """Consumer Price Index Summary
Transmission of material in this release is embargoed until
8:30 a.m. (ET) Wednesday, October 14, 2026 USDL-26-1574
CONSUMER PRICE INDEX - SEPTEMBER 2026
The Consumer Price Index for All Urban Consumers (CPI-U) increased 0.6 percent on a seasonally adjusted basis in September after rising 0.4 percent in August, the U.S. Bureau of Labor Statistics reported today. Over the last 12 months, the all items index increased 3.7 percent before seasonal adjustment.
The index for all items less food and energy rose 0.3 percent in September, as it did in August.
The all items index rose 3.7 percent for the 12 months ending September, a larger increase than the 3.4-percent increase reported for the 12 months ending in August. The all items less food and energy index rose 2.6 percent over the year, following a 2.4-percent increase over the 12 months ending August.
"""


class BlsCpiTests(unittest.TestCase):
    def test_projects_the_four_headline_and_core_measures_with_the_scheduled_release_time(self):
        result = bls_cpi.parse_release(TEXT)
        self.assertEqual(result["publishedAt"], "2026-10-14T08:30:00-04:00")
        self.assertEqual(result["period"], "2026-09")
        self.assertEqual(result["title"], "U.S. September CPI: headline +0.6% MoM / +3.7% YoY; core +0.3% MoM / +2.6% YoY")
        self.assertEqual(result["translationJa"], "米国9月CPI：総合 前月比+0.6%・前年比+3.7%／コア 前月比+0.3%・前年比+2.6%")
        self.assertEqual(result["url"], "https://www.bls.gov/news.release/archives/cpi_10142026.htm")
        self.assertTrue(bls_cpi.is_release_url(result["url"]))

    def test_a_decrease_is_signed_negative(self):
        result = bls_cpi.parse_release(TEXT.replace("(CPI-U) increased 0.6", "(CPI-U) decreased 0.6"))
        self.assertIn("headline -0.6% MoM", result["title"])

    def test_unchanged_in_words_is_zero(self):
        """Dec 16 (owner): a zero change written as words ("was unchanged") must be read, not reported as 未掲載."""
        text = (TEXT.replace("(CPI-U) increased 0.6 percent on a seasonally adjusted basis in September", "(CPI-U) was unchanged in September on a seasonally adjusted basis")
                .replace("The index for all items less food and energy rose 0.3 percent in September", "The index for all items less food and energy was unchanged in September"))
        result = bls_cpi.parse_release(text)
        self.assertEqual(result["title"], "U.S. September CPI: headline +0.0% MoM / +3.7% YoY; core +0.0% MoM / +2.6% YoY")
        # Another index that was unchanged does not stand in for a missing measure.
        with self.assertRaises(ValueError):
            bls_cpi.parse_release(TEXT.replace("The index for all items less food and energy rose 0.3 percent in September", "The energy index was unchanged in September"))

    def test_fails_closed_when_anything_is_missing_ambiguous_or_inconsistent(self):
        broken = {
            "no heading": TEXT.replace("CONSUMER PRICE INDEX - SEPTEMBER 2026", ""),
            "no release clock": TEXT.replace("embargoed until", "until"),
            "wrong weekday": TEXT.replace("Wednesday, October 14", "Thursday, October 14"),
            "release before the reference month ends": TEXT.replace("October 14, 2026", "September 14, 2026").replace("Wednesday", "Monday"),
            "core monthly missing": TEXT.replace("The index for all items less food and energy rose 0.3 percent in September", "The index for core rose 0.3 percent in September"),
            "core yearly ambiguous": TEXT + "The all items less food and energy index rose 2.7 percent over the year.",
            "other month named": TEXT.replace("percent in September, as it did", "percent in August, as it did"),
            "absurd value": TEXT.replace("rose 2.6 percent over the year", "rose 62.6 percent over the year"),
        }
        for name, text in broken.items():
            with self.subTest(name), self.assertRaises(ValueError):
                bls_cpi.parse_release(text)

    def test_a_release_that_states_it_has_no_12_month_change_publishes_the_monthly_changes_alone(self):
        # Dec 2: the October 2026 release (Nov 10) had no 12-month changes (October 2025 was never collected), so the whole release failed
        # (bls-cpi: invalid-source-response from Nov 10) and the October CPI reached the calendar only by hand, 18 days later.
        text = """Transmission of material in this release is embargoed until 8:30 a.m. (ET) Tuesday, November 10, 2026
CONSUMER PRICE INDEX - OCTOBER 2026
The Consumer Price Index for All Urban Consumers (CPI-U) increased 0.4 percent on a seasonally adjusted basis in October after rising 0.6 percent in September, the U.S. Bureau of Labor Statistics reported today.
The index for all items less food and energy rose 0.3 percent in October, as it did in September and August.
October 2026 12-Month Percent Changes BLS did not collect survey data for October 2025 because of a lapse in appropriations. For most CPI series, BLS could not publish October 2025 indexes. As a result, BLS cannot publish 12-month percent changes for October 2026 for indexes where October 2025 data are unavailable.
"""
        result = bls_cpi.parse_release(text)
        self.assertEqual(result["period"], "2026-10")
        self.assertEqual(result["publishedAt"], "2026-11-10T08:30:00-05:00")
        self.assertEqual(result["translationJa"], "米国10月CPI：総合 前月比+0.4%／コア 前月比+0.3%（前年比は公表なし）")
        self.assertTrue(result["title"].startswith("U.S. October CPI: headline +0.4% MoM; core +0.3% MoM"))
        # Without BLS's own statement, a missing 12-month change still fails closed; so does a statement about another month.
        for broken in (text.replace("BLS cannot publish 12-month percent changes for October 2026", "BLS publishes"),
                       text.replace("changes for October 2026", "changes for September 2026")):
            with self.subTest(broken[-120:]), self.assertRaises(ValueError):
                bls_cpi.parse_release(broken)

    def test_only_the_dated_archive_and_the_live_page_are_recognised(self):
        self.assertTrue(bls_cpi.is_page_url("https://www.bls.gov/news.release/cpi.nr0.htm"))
        for url in ("https://www.bls.gov/news.release/cpi.nr0.htm?x=1", "http://www.bls.gov/news.release/archives/cpi_10142026.htm",
                    "https://evil.example/news.release/archives/cpi_10142026.htm", "https://www.bls.gov/news.release/archives/cpi_1014202.htm"):
            self.assertFalse(bls_cpi.is_release_url(url), url)

    def source(self):
        return next(s for s in signals.SOURCES if s["id"] == "bls-cpi")

    def page(self, text=TEXT):
        return "<main>" + "".join(f"<p>{line}</p>" for line in text.splitlines()) + "</main>"

    def test_source_is_the_live_release_page_on_bls_only(self):
        source = self.source()
        self.assertEqual(source["url"], bls_cpi.PAGE)
        self.assertEqual(source["allowedHosts"], ["www.bls.gov"])
        self.assertEqual(source["format"], "document")
        self.assertIs(source["officialUpdates"], True)
        self.assertIn(source, signals.enabled_sources())

    def test_bls_is_fetched_with_the_declared_contact_agent_and_a_failed_route_retries_within_minutes(self):
        source = self.source()
        self.assertIs(source["contactUserAgent"], True)
        seen = {}

        class Response:
            headers = type("H", (), {"get_content_type": lambda self: "text/html"})()
            status = 200
            def read(self, _size=-1):
                return b"" if seen.get("done") else (seen.update(done=True) or b"<main>page</main>")
            def __enter__(self): return self
            def __exit__(self, *exc): return False
            def getheader(self, *_a): return None

        class Opener:
            def open(self, request, timeout=None):
                seen["agent"] = request.get_header("User-agent")
                return Response()

        with patch.dict("os.environ", {"RESEARCH_USER_AGENT": "TechPhaseResearch ops@example.com"}), \
                patch.object(signals, "build_opener", return_value=Opener()):
            try:
                signals.fetch(source, {})
            except Exception:
                pass
        self.assertEqual(seen["agent"], "TechPhaseResearch ops@example.com")
        # Without a contact address nothing is sent at all.
        with patch.dict("os.environ", {"RESEARCH_USER_AGENT": "no-contact"}), self.assertRaises(ValueError):
            signals.fetch(source, {})
        with tempfile.TemporaryDirectory() as directory, monitor.connect(Path(directory) / "test.sqlite") as db:
            signals.schema(db)
            db.execute("INSERT INTO signal_routes(id,checked_at,next_check_at,failures,error) VALUES('bls-cpi',?,?,1,'http-403')",
                       ("2026-10-14T13:12:12+00:00", "2026-10-14T19:12:12+00:00"))
            db.commit()
            for moment, due in (("2026-10-14T13:14:00+00:00", False), ("2026-10-14T13:17:13+00:00", True)):
                with patch.object(signals, "stamp", return_value=moment):
                    self.assertEqual("bls-cpi" in [s["id"] for s in signals.due(db, [source])], due, moment)

    def test_intake_publishes_the_exact_release_once_and_only_while_current(self):
        source = self.source()
        with tempfile.TemporaryDirectory() as directory, monitor.connect(Path(directory) / "test.sqlite") as db:
            with patch.object(signals, "stamp", return_value="2026-10-14T12:30:07+00:00"):
                result = signals.check(db, source, list(monitor.PROVIDERS), lambda *_: {"body": self.page().encode()})
            self.assertEqual(result["status"], "ok")
            reference = datetime(2026, 10, 14, 12, 31, tzinfo=timezone.utc)
            [item] = signals.public_official_updates(db, reference=reference)
            self.assertEqual(item["publisher"], "BLS")
            self.assertEqual(item["tickers"], [])
            self.assertNotIn("newsCategory", item)
            self.assertEqual(item["url"], "https://www.bls.gov/news.release/archives/cpi_10142026.htm")
            self.assertEqual(item["publishedAt"], "2026-10-14T08:30:00-04:00")
            self.assertEqual(item["observedAt"], "2026-10-14T12:30:07+00:00")
            self.assertIn("+0.6% MoM / +3.7% YoY", item["title"])
            self.assertIn("総合 前月比+0.6%・前年比+3.7%", item["translationJa"])
            # The site and the release watch read the same item, so the watch
            # records it as published seven seconds after the scheduled time.
            event = {"id": "cpi-2026-10-14", "kind": "economic", "indicator": "cpi", "phase": "release",
                     "at": datetime(2026, 10, 14, 12, 30, tzinfo=timezone.utc)}
            found = release_watch.match(event, {"officialUpdates": [item]})
            self.assertEqual((found - event["at"]).total_seconds(), 7)
            # Health shows which route is healthy (Oct 14: the summary hid the failing one).
            [route] = release_watch.diagnostics(db, reference)["officialRoutes"]
            self.assertEqual((route["id"], route["succeededAt"], route["error"]), ("bls-cpi", "2026-10-14T12:30:07+00:00", None))
            # An unchanged page adds nothing; the item leaves the feed after a week.
            with patch.object(signals, "stamp", return_value="2026-10-14T12:30:30+00:00"):
                signals.check(db, source, list(monitor.PROVIDERS), lambda *_: {"body": self.page().encode()})
            self.assertEqual(db.execute("SELECT count(*) FROM signal_events WHERE source_id='bls-cpi'").fetchone()[0], 1)
            self.assertEqual(signals.public_official_updates(db, reference=datetime(2026, 10, 22, tzinfo=timezone.utc)), [])
            self.assertEqual(signals.public_official_updates(db, reference=datetime(2026, 10, 14, 12, tzinfo=timezone.utc)), [])

    def test_a_page_that_is_not_a_complete_release_publishes_nothing_and_is_retried(self):
        source = self.source()
        with tempfile.TemporaryDirectory() as directory, monitor.connect(Path(directory) / "test.sqlite") as db:
            pending = self.page(TEXT.replace("CONSUMER PRICE INDEX - SEPTEMBER 2026", "CONSUMER PRICE INDEX - AUGUST 2026"))
            with patch.object(signals, "stamp", return_value="2026-10-14T12:29:50+00:00"):
                signals.check(db, source, list(monitor.PROVIDERS), lambda *_: {"body": pending.encode()})
            self.assertEqual(signals.public_official_updates(db, reference=datetime(2026, 10, 14, 12, 30, tzinfo=timezone.utc)), [])

    def test_the_release_burst_polls_the_page_every_few_seconds_around_the_release(self):
        events = [{"id": "cpi-2026-10-14", "kind": "economic", "indicator": "cpi", "phase": "release",
                   "at": datetime(2026, 10, 14, 12, 30, tzinfo=timezone.utc)}]
        inside = datetime(2026, 10, 14, 12, 30, 5, tzinfo=timezone.utc)
        outside = datetime(2026, 10, 14, 12, 50, tzinfo=timezone.utc)
        self.assertIn("bls-cpi", release_watch.burst_routes(inside, events))
        self.assertIn("x-wallstengine", release_watch.burst_routes(inside, events))
        self.assertNotIn("bls-cpi", release_watch.burst_routes(outside, events))
        # Only a CPI release polls the CPI page.
        events[0]["indicator"] = "jobs"
        self.assertNotIn("bls-cpi", release_watch.burst_routes(inside, events))
        events[0]["indicator"] = "cpi"
        self.assertEqual(signals.source_interval_seconds(self.source(), inside), release_watch.BURST_INTERVAL_SECONDS)


if __name__ == "__main__":
    unittest.main()
