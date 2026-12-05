"""大量保有の届出 (owner, Dec 3): Schedule 13G / 13D on a watched company become one company headline each."""
from datetime import datetime, timedelta, timezone
import json
from pathlib import Path
import sqlite3
import sys
import unittest
from unittest.mock import patch

sys.path.insert(0, str(Path(__file__).resolve().parents[1] / "scripts/research"))
import company_wire
import large_holder_filings as lh
import monitor

NOW = datetime(2026, 12, 3, 12, 0, tzinfo=timezone.utc)
NVDA, NBIS = 1045810, 1513845


def schedule_13g(issuer, holder, item4="7.31", cover="7.31", prefix="", filer="0002100119"):
    p = f"{prefix}:" if prefix else ""
    ns = f'xmlns:{prefix}="http://www.sec.gov/edgar/schedule13g"' if prefix else 'xmlns="http://www.sec.gov/edgar/schedule13g"'
    return (f'<?xml version="1.0" encoding="UTF-8"?><{p}edgarSubmission {ns}><{p}headerData><{p}submissionType>SCHEDULE 13G</{p}submissionType>'
            f'<{p}filerInfo><{p}filer><{p}filerCredentials><{p}cik>{filer}</{p}cik></{p}filerCredentials></{p}filer></{p}filerInfo></{p}headerData>'
            f'<{p}formData><{p}coverPageHeader><{p}issuerInfo><{p}issuerCik>{issuer:010d}</{p}issuerCik><{p}issuerName>X</{p}issuerName></{p}issuerInfo>'
            f'</{p}coverPageHeader><{p}coverPageHeaderReportingPersonDetails><{p}reportingPersonName>{holder}</{p}reportingPersonName>'
            f'<{p}classPercent>{cover}</{p}classPercent></{p}coverPageHeaderReportingPersonDetails>'
            f'<{p}items><{p}item4><{p}classPercent>{item4}</{p}classPercent></{p}item4></{p}items></{p}formData></{p}edgarSubmission>').encode()


SCHEDULE_13D = (b'<?xml version="1.0"?><edgarSubmission xmlns="http://www.sec.gov/edgar/schedule13D"><headerData>'
                b'<submissionType>SCHEDULE 13D</submissionType><filerInfo><filer><filerCredentials><cik>0002120882</cik></filerCredentials>'
                b'</filer></filerInfo></headerData><formData><coverPageHeader><issuerInfo><issuerCIK>0001045810</issuerCIK></issuerInfo>'
                b'</coverPageHeader><reportingPersons><reportingPersonInfo><reportingPersonName>SK hynix Inc.</reportingPersonName>'
                b'<percentOfClass>9.1</percentOfClass></reportingPersonInfo><reportingPersonInfo><reportingPersonName>HYAICO Corporation'
                b'</reportingPersonName><percentOfClass>9.1</percentOfClass></reportingPersonInfo></reportingPersons></formData></edgarSubmission>')

LEGACY_HEADER = (b'<html><body><pre>&lt;SEC-HEADER&gt;\nACCESSION NUMBER: 0000315066-24-002826\nCONFORMED SUBMISSION TYPE: SC 13G/A\n'
                 b'SUBJECT COMPANY:\n\tCOMPANY DATA:\n\t\tCOMPANY CONFORMED NAME:\t\t\tNVIDIA CORP\n\t\tCENTRAL INDEX KEY:\t\t\t0001045810\n'
                 b'FILED BY:\n\tCOMPANY DATA:\n\t\tCOMPANY CONFORMED NAME:\t\t\tFMR LLC\n\t\tCENTRAL INDEX KEY:\t\t\t0000315066\n</pre></body></html>')


def submissions(rows):
    keys = ("form", "accessionNumber", "acceptanceDateTime", "primaryDocument")
    return {"filings": {"recent": {k: [row[i] for row in rows] for i, k in enumerate(keys)}}}


def at(hours_ago):
    return (NOW - timedelta(hours=hours_ago)).strftime("%Y-%m-%dT%H:%M:%S.000Z")


class Fetcher:
    def __init__(self, documents):
        self.documents, self.urls = documents, []

    def __call__(self, url, limit=None):
        self.urls.append(url)
        for suffix, body in self.documents.items():
            if url.endswith(suffix):
                return body() if callable(body) else body
        raise ValueError("missing")


class LargeHolderFilingsTests(unittest.TestCase):
    def setUp(self):
        self.db = sqlite3.connect(":memory:")
        self.db.row_factory = sqlite3.Row
        lh.schema(self.db)

    def tearDown(self):
        self.db.close()

    def rows(self):
        return [tuple(r) for r in self.db.execute('''SELECT w.ticker, w.title, j.title_ja, w.source, w.origin, w.publisher, w.url, w.published_at
                                                      FROM company_wire w JOIN company_wire_article_ja j ON j.article=w.article ORDER BY w.published_at''')]

    def run_company(self, ticker, cik, listing, documents, now=NOW):
        fetch = Fetcher(documents)
        return lh.process_company(self.db, ticker, cik, listing, fetch, now, 30), fetch

    def test_titles_follow_the_owners_example(self):
        self.assertEqual(lh.titles("NVDA", "SCHEDULE 13G", "JANE STREET GROUP, LLC", None),
                         ("Jane Street discloses 5%+ stake in NVIDIA (NVDA)", "ジェーン・ストリートがNVDA株を5%超保有"))
        self.assertEqual(lh.titles("NBIS", "SCHEDULE 13G", "Jane Street Group, LLC", 5.8),
                         ("Jane Street discloses 5.8% stake in Nebius (NBIS)", "ジェーン・ストリートがNBIS株を5.8%保有"))
        self.assertEqual(lh.titles("NVDA", "SCHEDULE 13G/A", "The Vanguard Group", 9.32),
                         ("Vanguard's NVIDIA (NVDA) stake now 9.32%", "バンガードのNVDA株保有比率が9.32%に"))
        self.assertEqual(lh.titles("NBIS", "SCHEDULE 13G/A", "THE GOLDMAN SACHS GROUP, INC.", 4.2),
                         ("Goldman Sachs' Nebius (NBIS) stake falls below 5% (4.2%)", "ゴールドマン・サックスのNBIS株保有比率が5%未満に（4.2%）"))
        self.assertEqual(lh.titles("NVDA", "SCHEDULE 13D", "SK hynix Inc.", 9.1),
                         ("SK hynix discloses 9.1% stake in NVIDIA (NVDA) (13D)", "SKハイニックスがNVDA株を9.1%保有（13D）"))
        self.assertEqual(lh.holder_names("ACME HOLDINGS PARTNERS L.P."), ("Acme Holdings Partners", "Acme Holdings Partners"))

    def test_titles_pass_the_sites_own_headline_filters(self):
        for title in ("Jane Street discloses 5.8% stake in Nebius (NBIS)", "Vanguard's NVIDIA (NVDA) stake now 9.32%",
                      "Goldman Sachs' Nebius (NBIS) stake falls below 5% (4.2%)", "SK hynix discloses 9.1% stake in NVIDIA (NVDA) (13D)",
                      "Vanguard amends large-holder filing on NVIDIA (NVDA)"):
            self.assertFalse(company_wire.hidden_title(title), title)

    def test_a_new_13g_on_the_watched_company_is_one_headline_with_fixed_japanese(self):
        listing = submissions([("SCHEDULE 13G", "0001595888-26-000174", at(2), "xslSCHEDULE_13G_X02/primary_doc.xml")])
        (published, read), fetch = self.run_company("NBIS", NBIS, listing, {"/000159588826000174/primary_doc.xml": schedule_13g(NBIS, "JANE STREET GROUP, LLC", "5.8", "5.8", "sch")})
        self.assertEqual((published, read), (1, 1))
        self.assertEqual(fetch.urls, ["https://www.sec.gov/Archives/edgar/data/1513845/000159588826000174/primary_doc.xml"])
        ticker, title, title_ja, source, origin, publisher, url, published_at = self.rows()[0]
        self.assertEqual((ticker, title, title_ja, source, origin), ("NBIS", "Jane Street discloses 5.8% stake in Nebius (NBIS)",
                                                                       "ジェーン・ストリートがNBIS株を5.8%保有", "sec", "third-party"))
        self.assertEqual(publisher, "SEC EDGAR (Schedule 13G)")
        self.assertEqual(url, "https://www.sec.gov/Archives/edgar/data/1513845/000159588826000174/xslSCHEDULE_13G_X02/primary_doc.xml")
        self.assertEqual(published_at, (NOW - timedelta(hours=2)).isoformat())
        # Never sent to the translator: the Japanese is already stored for the article.
        self.assertEqual(company_wire.candidates(self.db, NOW.timestamp()), [])
        # Shown in the company headline feed (watched company, last 24 hours).
        with patch("time.time", return_value=NOW.timestamp()):
            feed = company_wire.public_feed(self.db, NOW.timestamp())
        self.assertEqual([(i["titleJa"], i["source"]) for i in feed["items"]["NBIS"]], [("ジェーン・ストリートがNBIS株を5.8%保有", "sec")])

    def test_the_same_filing_is_never_repeated(self):
        listing = submissions([("SCHEDULE 13G", "0001595888-26-000174", at(2), "xslSCHEDULE_13G_X02/primary_doc.xml")])
        docs = {"/primary_doc.xml": schedule_13g(NBIS, "Jane Street Group, LLC", "5.8", "5.8")}
        self.run_company("NBIS", NBIS, listing, docs)
        (published, read), fetch = self.run_company("NBIS", NBIS, listing, docs, NOW + timedelta(minutes=10))
        self.assertEqual((published, read, fetch.urls), (0, 0, []))
        self.assertEqual(len(self.rows()), 1)

    def test_a_filing_the_company_made_as_a_holder_of_another_company_is_not_news_about_it(self):
        # NVIDIA's own 13G on Nebius is listed in NVIDIA's submissions too.
        listing = submissions([("SCHEDULE 13G", "0001045810-26-000062", at(1), "xslSCHEDULE_13G_X01/primary_doc.xml")])
        (published, _), _ = self.run_company("NVDA", NVDA, listing, {"/primary_doc.xml": schedule_13g(NBIS, "NVIDIA Corporation", "See Row 11 of cover page", "9.3", "sch")})
        self.assertEqual(published, 0)
        self.assertEqual(self.db.execute("SELECT status FROM large_holder_filings").fetchone()[0], "not-subject")
        # ... and under Nebius it is news, with the cover page's percent (Item 4 points to it).
        (published, _), _ = self.run_company("NBIS", NBIS, listing, {"/primary_doc.xml": schedule_13g(NBIS, "NVIDIA Corporation", "See Row 11 of cover page", "9.3", "sch")})
        self.assertEqual(published, 1)
        self.assertEqual(self.rows()[0][2], "エヌビディアがNBIS株を9.3%保有")

    def test_amendments_with_a_new_percent_are_news_and_a_repeat_is_not(self):
        first = ("SCHEDULE 13G", "0000102909-26-000100", at(30), "xslSCHEDULE_13G_X02/primary_doc.xml")
        changed = ("SCHEDULE 13G/A", "0000102909-26-000200", at(20), "xslSCHEDULE_13G_X02/primary_doc.xml")
        same = ("SCHEDULE 13G/A", "0000102909-26-000300", at(10), "xslSCHEDULE_13G_X02/primary_doc.xml")
        docs = {"/000010290926000100/primary_doc.xml": schedule_13g(NVDA, "The Vanguard Group", "8.1", "8.1", filer="0000102909"),
                "/000010290926000200/primary_doc.xml": schedule_13g(NVDA, "The Vanguard Group", "9.32", "9.32", filer="0000102909"),
                "/000010290926000300/primary_doc.xml": schedule_13g(NVDA, "The Vanguard Group", "9.32", "9.32", filer="0000102909")}
        # The submissions list is newest first; they are judged oldest first.
        (published, read), _ = self.run_company("NVDA", NVDA, submissions([same, changed, first]), docs)
        self.assertEqual((published, read), (2, 3))
        self.assertEqual([r[2] for r in self.rows()], ["バンガードがNVDA株を8.1%保有", "バンガードのNVDA株保有比率が9.32%に"])
        self.assertEqual(self.db.execute("SELECT status FROM large_holder_filings WHERE accession=?", (same[1],)).fetchone()[0], "unchanged")

    def test_13d_and_legacy_forms(self):
        listing = submissions([("SCHEDULE 13D", "0001193125-26-444399", at(3), "xslSCHEDULE_13D_X02/primary_doc.xml"),
                               ("SC 13G/A", "0000315066-24-002826", at(4), "filing.txt")])
        docs = {"/000119312526444399/primary_doc.xml": SCHEDULE_13D, "/0000315066-24-002826-index-headers.html": LEGACY_HEADER}
        (published, _), fetch = self.run_company("NVDA", NVDA, listing, docs)
        self.assertEqual(published, 2)
        self.assertIn("https://www.sec.gov/Archives/edgar/data/1045810/000031506624002826/0000315066-24-002826-index-headers.html", fetch.urls)
        self.assertEqual([r[2] for r in self.rows()], ["フィデリティがNVDA株の大量保有報告を変更", "SKハイニックスがNVDA株を9.1%保有（13D）"])
        self.assertEqual(self.rows()[0][5], "SEC EDGAR (Schedule 13G/A)")

    def test_old_filings_are_recorded_without_reading_them(self):
        listing = submissions([("SC 13G/A", "0000315066-24-002826", "2024-11-12T15:32:12.000Z", "filing.txt"),
                               ("8-K", "0001045810-26-000090", at(1), "nvda.htm")])
        (published, read), fetch = self.run_company("NVDA", NVDA, listing, {})
        self.assertEqual((published, read, fetch.urls), (0, 0, []))
        self.assertEqual([tuple(r) for r in self.db.execute("SELECT accession, status FROM large_holder_filings")], [("0000315066-24-002826", "old")])

    def test_an_unreadable_filing_is_retried_then_given_up(self):
        listing = submissions([("SCHEDULE 13G", "0001595888-26-000174", at(2), "xslSCHEDULE_13G_X02/primary_doc.xml")])
        for expected in ("error", "error", "unreadable"):
            self.run_company("NBIS", NBIS, listing, {})
            self.assertEqual(self.db.execute("SELECT status FROM large_holder_filings").fetchone()[0], expected)
        (_, read), _ = self.run_company("NBIS", NBIS, listing, {})
        self.assertEqual(read, 0)

    def test_unsafe_xml_is_refused(self):
        with self.assertRaises(ValueError):
            lh.parse_schedule_xml(b'<?xml version="1.0"?><!DOCTYPE x [<!ENTITY a "b">]><x>&a;</x>')

    def test_run_once_reads_each_company_list_with_the_monitor_fetcher_contract(self):
        listing = submissions([("SCHEDULE 13G", "0001595888-26-000174", at(2), "xslSCHEDULE_13G_X02/primary_doc.xml")])
        fetch = Fetcher({"/submissions/CIK0001513845.json": json.dumps(listing).encode(),
                         "/primary_doc.xml": schedule_13g(NBIS, "Jane Street Group, LLC", "5.8", "5.8")})
        result = lh.run_once(self.db, fetch=fetch, now=NOW, ciks={"NBIS": NBIS, "NVDA": NVDA})
        self.assertEqual(result, {"status": "ok", "published": 1, "documents": 1, "errors": 1})
        self.assertEqual(fetch.urls[0], "https://data.sec.gov/submissions/CIK0001513845.json")

    def test_the_roster_is_the_22_watched_companies(self):
        ciks = lh.roster_ciks()
        self.assertEqual(set(ciks), set(company_wire.roster()) - ({"SKHY"} - set(ciks)))
        self.assertEqual((ciks["NVDA"], ciks["NBIS"]), (NVDA, NBIS))
        self.assertIn("SNDK", ciks)

    def test_sec_requests_use_the_monitor_user_agent_window_and_pause(self):
        calls = []

        class Response:
            def __init__(self):
                self.body = b"{}"

            def __enter__(self):
                return self

            def __exit__(self, *args):
                return False

            def read(self, limit):
                return self.body

        class Opener:
            def open(self, request, timeout):
                calls.append((request.full_url, request.get_header("User-agent")))
                return Response()

        with patch.dict("os.environ", {"RESEARCH_USER_AGENT": "TechPhaseResearch research@example.com"}), \
                patch.object(lh, "build_opener", return_value=Opener()), \
                patch.object(monitor, "wait_for_source_courtesy") as window:
            self.assertEqual(lh.sec_fetch("https://data.sec.gov/submissions/CIK0001045810.json"), b"{}")
        window.assert_called_once()
        self.assertEqual(calls, [("https://data.sec.gov/submissions/CIK0001045810.json", "TechPhaseResearch research@example.com")])
        with self.assertRaises(ValueError):
            lh.sec_fetch("https://example.com/x")
        with patch.dict("os.environ", {"RESEARCH_USER_AGENT": ""}), self.assertRaises(ValueError):
            lh.sec_fetch("https://data.sec.gov/submissions/CIK0001045810.json")

    def test_switch(self):
        self.assertTrue(lh.enabled({}))
        self.assertFalse(lh.enabled({"LARGE_HOLDER_FILINGS_ENABLED": "false"}))


if __name__ == "__main__":
    unittest.main()
