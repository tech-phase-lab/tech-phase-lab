import importlib.util
import json
from datetime import datetime, timedelta, timezone
from pathlib import Path
import tempfile
import subprocess
import unittest
from unittest.mock import patch
from urllib.error import HTTPError

spec = importlib.util.spec_from_file_location("intake", Path(__file__).resolve().parents[1] / "scripts/research/monitor.py")
m = importlib.util.module_from_spec(spec)
spec.loader.exec_module(m)
pdf_spec = importlib.util.spec_from_file_location(
    "pdf_extract", Path(__file__).resolve().parents[1] / "scripts/research/pdf_extract.py"
)
pdf = importlib.util.module_from_spec(pdf_spec)
pdf_spec.loader.exec_module(pdf)
URL = "https://nebius.com/newsroom/example"


def text_pdf(value):
    """Build a small dependency-free PDF fixture with one extractable text line."""
    escaped = value.replace("\\", "\\\\").replace("(", "\\(").replace(")", "\\)")
    stream = f"BT /F1 12 Tf 72 720 Td ({escaped}) Tj ET".encode()
    objects = [
        b"<< /Type /Catalog /Pages 2 0 R >>",
        b"<< /Type /Pages /Kids [3 0 R] /Count 1 >>",
        b"<< /Type /Page /Parent 2 0 R /MediaBox [0 0 612 792] /Resources << /Font << /F1 5 0 R >> >> /Contents 4 0 R >>",
        b"<< /Length %d >>\nstream\n" % len(stream) + stream + b"\nendstream",
        b"<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica >>",
    ]
    document = bytearray(b"%PDF-1.4\n")
    offsets = [0]
    for index, body in enumerate(objects, 1):
        offsets.append(len(document))
        document.extend(f"{index} 0 obj\n".encode() + body + b"\nendobj\n")
    xref = len(document)
    document.extend(f"xref\n0 {len(objects) + 1}\n".encode())
    document.extend(b"0000000000 65535 f \n")
    for offset in offsets[1:]:
        document.extend(f"{offset:010d} 00000 n \n".encode())
    document.extend(
        f"trailer\n<< /Size {len(objects) + 1} /Root 1 0 R >>\nstartxref\n{xref}\n%%EOF\n".encode()
    )
    return bytes(document)


class IntakeTests(unittest.TestCase):
    def setUp(self):
        self.temp = tempfile.TemporaryDirectory()
        self.db = m.connect(Path(self.temp.name) / "test.sqlite")
        m.add_source(self.db, "NBIS", URL)

    def tearDown(self):
        self.db.close()
        self.temp.cleanup()

    def row(self):
        return self.db.execute("SELECT * FROM sources WHERE url=?", (URL,)).fetchone()

    def check(self, body=b"first"):
        return m.check_source(self.db, self.row(), lambda *_: (body, "text/html"))

    def review_brief(self, url, source_sha, decision, reviewer, reason,
                     validation_sha=None):
        if validation_sha is None:
            row = self.db.execute(
                "SELECT validation_sha256 FROM briefs WHERE url=?", (url,)
            ).fetchone()
            validation_sha = row["validation_sha256"] if row else None
        return m.review_brief(
            self.db, url, source_sha, decision, reviewer, reason, validation_sha
        )

    def review_annual_brief(self, ticker, accession, source_sha, decision,
                            reviewer, reason, validation_sha=None,
                            source_business=None, source_risks=None):
        row = self.db.execute("""
          SELECT validation_sha256,evidence_json FROM annual_filing_briefs
          WHERE ticker=? AND accession_number=?
        """, (ticker, accession)).fetchone()
        if validation_sha is None:
            validation_sha = row["validation_sha256"] if row else None
        if row and (source_business is None or source_risks is None):
            evidence = json.loads(row["evidence_json"])
            source_business = source_business or "\n".join(
                item["quote"] for item in evidence if item["section"] == "business"
            )
            source_risks = source_risks or "\n".join(
                item["quote"] for item in evidence if item["section"] == "risk"
            )
        return m.review_annual_filing_brief(
            self.db, ticker, accession, source_sha, decision, reviewer, reason,
            validation_sha, source_business, source_risks,
        )

    def test_repeated_fetch_deduplicates_and_preserves_review(self):
        self.check()
        sha = self.row()["sha256"]
        m.review(self.db, URL, sha, "approved", "editor", "Verified source")
        self.assertEqual(self.check()["status"], "unchanged")
        self.assertEqual(self.row()["status"], "approved")
        self.assertEqual(self.db.execute("SELECT count(*) FROM history").fetchone()[0], 2)

    def test_wrapper_only_html_changes_do_not_invalidate_reviewed_evidence(self):
        first = b'''<html data-build="one"><body><header>Generated at 10:01</header><main><p>Capacity will increase.</p><p>Execution remains subject to demand.</p></main><aside class="related">Related release one</aside><div class="cookie-consent">Accept cookies</div><script>window.build=1</script></body></html>'''
        second = b'''<html data-build="two"><body><header>Generated at 10:02</header><main><p>Capacity will increase.</p><p>Execution remains subject to demand.</p></main><aside class="related">Related release two</aside><div class="cookie-consent">Cookie settings changed</div><script>window.build=2</script></body></html>'''
        self.check(first)
        stable_sha = self.row()["sha256"]
        body_sha = self.row()["body_sha256"]
        m.save_brief_draft(
            self.db, URL, stable_sha,
            "公式発表によると、AI向け容量を増加させる計画です。",
            "mixed", "供給能力の拡大余地がありますが、実行と需要の確認が必要です。",
            "medium", {
                "summary": ["Capacity will increase."],
                "impact": ["Execution remains subject to demand."],
            },
        )
        self.review_brief(URL, stable_sha, "approved", "editor", "Evidence reviewed")

        result = self.check(second)
        current = self.row()
        self.assertEqual(result["status"], "unchanged")
        self.assertEqual(current["sha256"], stable_sha)
        self.assertEqual(current["body_sha256"], body_sha)
        self.assertNotEqual(current["raw_sha256"], stable_sha)
        self.assertEqual(self.db.execute(
            "SELECT status FROM briefs WHERE url=?", (URL,)
        ).fetchone()[0], "approved")
        self.assertEqual(len(m.snapshot(self.db)["briefs"]), 1)
        self.assertEqual(
            self.db.execute("SELECT count(*) FROM source_revisions").fetchone()[0], 1
        )
        self.assertEqual(
            self.db.execute("SELECT count(*) FROM history WHERE kind='changed'").fetchone()[0], 0
        )

    def test_pdf_text_is_extracted_and_same_url_replacement_requires_review(self):
        first = text_pdf("Official quarterly revenue was 100 million dollars.")
        second = text_pdf("Official quarterly revenue was 200 million dollars.")
        initial = m.check_source(
            self.db, self.row(), lambda *_: (first, "application/pdf")
        )
        self.assertEqual(initial["status"], "first-fetched")
        self.assertIn("100 million", self.row()["extracted_text"])
        first_body_sha = self.row()["body_sha256"]

        m.review(self.db, URL, self.row()["sha256"], "approved", "editor", "PDF reviewed")
        changed = m.check_source(
            self.db, self.row(), lambda *_: (second, "application/pdf")
        )
        self.assertEqual(changed["status"], "changed")
        self.assertIn("200 million", self.row()["extracted_text"])
        self.assertNotEqual(self.row()["body_sha256"], first_body_sha)
        self.assertEqual(self.row()["status"], "pending")

    def test_pdf_without_extractable_text_fails_with_safe_error_code(self):
        result = m.check_source(
            self.db, self.row(), lambda *_: (text_pdf(""), "application/pdf")
        )
        self.assertEqual(result["status"], "error")
        self.assertEqual(result["error"], "pdf-no-text")
        self.assertEqual(self.row()["error"], "pdf-no-text")

    def test_pdf_page_number_noise_is_not_accepted_as_source_evidence(self):
        page_numbers = " ".join(f"Page {number}" for number in range(1, 101))
        result = m.check_source(
            self.db,
            self.row(),
            lambda *_: (text_pdf(page_numbers), "application/pdf"),
        )
        self.assertEqual(result["status"], "error")
        self.assertEqual(result["error"], "pdf-no-text")

    def test_pdf_text_quality_removes_controls_and_supports_non_english_text(self):
        self.assertEqual(
            pdf.normalize_line("Revenue\u202e  100\u200b million"),
            "Revenue 100 million",
        )
        self.assertFalse(pdf.has_meaningful_text("Page 1\n" * 100))
        self.assertTrue(pdf.has_meaningful_text(
            "Official revenue increased while management confirmed demand and capacity plans."
        ))
        self.assertTrue(pdf.has_meaningful_text(
            "公式発表では人工知能向け設備の増強計画と今後の需要見通しを説明しています"
        ))

    def test_pdf_extraction_timeout_fails_closed(self):
        with patch.object(
            m.subprocess, "run",
            side_effect=subprocess.TimeoutExpired(["pdf_extract.py"], 1),
        ):
            with self.assertRaisesRegex(ValueError, "PDF text extraction timed out") as caught:
                m.extract_pdf_text(text_pdf("Official evidence"))
            self.assertEqual(m.source_error_code(caught.exception), "pdf-timeout")

    def test_pdf_extractor_reports_bounded_operational_failure_codes(self):
        cases = {
            2: ("Invalid PDF response", "invalid-pdf"),
            3: ("PDF is encrypted", "pdf-encrypted"),
            4: ("PDF page limit exceeded", "pdf-page-limit"),
            5: ("PDF has no extractable text", "pdf-no-text"),
            9: ("PDF text extraction failed", "pdf-extract-failed"),
        }
        for returncode, (message, code) in cases.items():
            with self.subTest(returncode=returncode), patch.object(
                m.subprocess, "run",
                return_value=subprocess.CompletedProcess(
                    ["pdf_extract.py"], returncode, stdout=b"", stderr=b""
                ),
            ):
                with self.assertRaisesRegex(ValueError, message) as caught:
                    m.extract_pdf_text(text_pdf("Official evidence"))
                self.assertEqual(m.source_error_code(caught.exception), code)

    def test_pdf_extractor_child_does_not_inherit_service_secrets(self):
        completed = subprocess.CompletedProcess(
            ["pdf_extract.py"], 0, stdout=b"Official evidence", stderr=b""
        )
        with patch.dict(m.os.environ, {
            "RESEARCH_EDITOR_TOKEN": "must-not-reach-parser",
            "HTTPS_PROXY": "must-not-reach-parser",
        }), patch.object(m.subprocess, "run", return_value=completed) as run:
            self.assertEqual(m.extract_pdf_text(text_pdf("Official evidence")), "Official evidence")
        child = run.call_args.kwargs
        self.assertEqual(set(child["env"]), {"PATH", "PYTHONIOENCODING"})
        self.assertNotIn("RESEARCH_EDITOR_TOKEN", child["env"])
        self.assertNotIn("HTTPS_PROXY", child["env"])
        self.assertTrue(child["close_fds"])

    def test_legacy_empty_pdf_bypasses_304_once_to_backfill_evidence(self):
        self.db.execute("""
          UPDATE sources
          SET sha256=?,raw_sha256=?,body_sha256=?,content_type='application/pdf',
              content_bytes=100,extracted_text='',extracted_chars=0,response_etag=?
          WHERE url=?
        """, ("a" * 64, "a" * 64, m.hashlib.sha256(b"").hexdigest(), '"old-pdf"', URL))
        self.db.commit()
        captured = {}

        def transport(url, ticker, validators=None, include_metadata=False):
            captured.update({
                "url": url, "ticker": ticker, "validators": validators,
                "includeMetadata": include_metadata,
            })
            return {
                "content": text_pdf(
                    "Backfilled official PDF evidence now includes verified capacity details."
                ),
                "contentType": "application/pdf",
                "etag": '"new-pdf"', "lastModified": None, "notModified": False,
            }

        transport.supports_persistent_validators = True
        result = m.collect_source(self.row(), transport)
        self.assertEqual(captured["validators"], {})
        self.assertTrue(captured["includeMetadata"])
        self.assertIn("Backfilled official PDF evidence", result["extractedText"])
        saved = m.save_source_check(self.db, self.row(), result)
        self.assertEqual(saved["status"], "changed")
        self.assertGreater(self.row()["extracted_chars"], 0)
        self.assertEqual(self.row()["response_etag"], '"new-pdf"')

    def test_legacy_empty_html_bypasses_304_once_to_backfill_evidence(self):
        self.db.execute("""
          UPDATE sources
          SET sha256=?,raw_sha256=?,body_sha256=?,content_type='text/html',
              content_bytes=100,extracted_text='',extracted_chars=0,response_etag=?
          WHERE url=?
        """, ("a" * 64, "a" * 64, m.hashlib.sha256(b"").hexdigest(), '"old-html"', URL))
        self.db.commit()
        captured = {}

        def transport(url, ticker, validators=None, include_metadata=False):
            captured.update({
                "url": url, "ticker": ticker, "validators": validators,
                "includeMetadata": include_metadata,
            })
            return {
                "content": (
                    b"<main><p>Backfilled official HTML evidence now includes "
                    b"verified demand and capacity details.</p></main>"
                ),
                "contentType": "text/html", "charset": "utf-8",
                "etag": '"new-html"', "lastModified": None,
                "notModified": False,
            }

        transport.supports_persistent_validators = True
        result = m.collect_source(self.row(), transport)
        self.assertEqual(captured["validators"], {})
        self.assertTrue(captured["includeMetadata"])
        self.assertIn("Backfilled official HTML evidence", result["extractedText"])
        saved = m.save_source_check(self.db, self.row(), result)
        self.assertEqual(saved["status"], "changed")
        self.assertGreater(self.row()["extracted_chars"], 0)
        self.assertEqual(self.row()["response_etag"], '"new-html"')

    def test_not_modified_without_extracted_evidence_is_rejected(self):
        self.db.execute("""
          UPDATE sources
          SET sha256=?,raw_sha256=?,body_sha256=?,content_type='text/html',
              content_bytes=100,extracted_text='',extracted_chars=0,response_etag=?
          WHERE url=?
        """, ("a" * 64, "a" * 64, m.hashlib.sha256(b"").hexdigest(), '"old-html"', URL))
        self.db.commit()

        with self.assertRaisesRegex(
            ValueError, "Not-modified response has no stored source evidence"
        ):
            m.save_source_check(self.db, self.row(), {
                "notModified": True,
                "responseEtag": '"old-html"',
                "responseLastModified": None,
            })

    def test_sec_filing_uses_same_accession_exhibit_and_tracks_its_revision(self):
        filing = "https://www.sec.gov/Archives/edgar/data/1835632/000183563226000001/mrvl-20260922.htm"
        filing_index = "https://www.sec.gov/Archives/edgar/data/1835632/000183563226000001/0001835632-26-000001-index.html"
        exhibit = "https://www.sec.gov/Archives/edgar/data/1835632/000183563226000001/marvell-quarterly-results.htm"
        m.add_source(self.db, "MRVL", filing)
        primary = b"<main>8-K cover. Exhibit 99.1 is furnished with this filing.</main>"
        index = b'''<table><tr><td>2</td><td>Quarterly results</td>
          <td><a href="marvell-quarterly-results.htm">marvell-quarterly-results.htm</a></td>
          <td>EX-99.1</td></tr></table>'''
        bodies = [
            b"<main><p>Official results confirmed strong data center demand and higher revenue. "
            b"Management also described capacity, customer demand, and the outlook for the next quarter.</p></main>",
            b"<main><p>Official results confirmed stronger data center demand and revised revenue. "
            b"Management also described capacity, customer demand, and the outlook for the next quarter.</p></main>",
        ]
        captured = []

        def transport(url, ticker, validators=None, include_metadata=False):
            captured.append((url, ticker, validators, include_metadata))
            if url == filing:
                return {
                    "content": primary, "contentType": "text/html", "etag": '"cover"',
                    "lastModified": None, "notModified": False,
                }
            if url == filing_index:
                return index, "text/html"
            if url == exhibit:
                return bodies[0], "text/html"
            raise AssertionError(f"unexpected URL: {url}")

        transport.supports_persistent_validators = True
        row = self.db.execute("SELECT * FROM sources WHERE url=?", (filing,)).fetchone()
        first = m.collect_source(row, transport)
        self.assertEqual(captured[0][2], {"force_unconditional": True})
        self.assertEqual(first["evidenceUrl"], exhibit)
        self.assertEqual(first["evidenceKind"], "sec-exhibit-99.1")
        self.assertIn("strong data center", first["extractedText"])
        self.assertEqual(m.save_source_check(self.db, row, first)["status"], "first-fetched")
        public = next(item for item in m.snapshot(self.db)["sources"] if item["url"] == filing)
        self.assertEqual(public["evidence_url"], exhibit)
        self.assertEqual(public["evidence_kind"], "sec-exhibit-99.1")

        def revised_transport(url, ticker, validators=None, include_metadata=False):
            if url == filing:
                return {
                    "content": primary, "contentType": "text/html", "etag": '"cover"',
                    "lastModified": None, "notModified": False,
                }
            if url == filing_index:
                return index, "text/html"
            if url == exhibit:
                return bodies[1], "text/html"
            raise AssertionError(f"unexpected URL: {url}")

        revised_transport.supports_persistent_validators = True
        current = self.db.execute("SELECT * FROM sources WHERE url=?", (filing,)).fetchone()
        changed = m.save_source_check(
            self.db, current, m.collect_source(current, revised_transport)
        )
        self.assertEqual(changed["status"], "changed")
        self.assertIn("revised revenue", self.db.execute(
            "SELECT extracted_text FROM sources WHERE url=?", (filing,)
        ).fetchone()[0])

    def test_empty_sec_primary_uses_same_accession_index_exhibit(self):
        filing = "https://www.sec.gov/Archives/edgar/data/1835632/000183563226000002/mrvl-20260923.htm"
        filing_index = "https://www.sec.gov/Archives/edgar/data/1835632/000183563226000002/0001835632-26-000002-index.html"
        exhibit = "https://www.sec.gov/Archives/edgar/data/1835632/000183563226000002/ex991.htm"
        m.add_source(self.db, "MRVL", filing)
        primary = b"<html><body><script>renderFiling()</script></body></html>"
        index = b'<table><tr><td><a href="ex991.htm">EX-99.1</a></td></tr></table>'
        evidence = (
            b"<main><p>Official results confirmed data center demand, revenue growth, "
            b"capacity plans, customer activity, and the outlook for the next quarter.</p></main>"
        )
        requested = []

        def transport(url, ticker, validators=None, include_metadata=False):
            requested.append(url)
            if url == filing:
                return {
                    "content": primary, "contentType": "text/html", "etag": '"cover"',
                    "lastModified": None, "notModified": False,
                }
            if url == filing_index:
                return index, "text/html"
            if url == exhibit:
                return evidence, "text/html"
            raise AssertionError(f"unexpected URL: {url}")

        transport.supports_persistent_validators = True
        row = self.db.execute("SELECT * FROM sources WHERE url=?", (filing,)).fetchone()
        result = m.collect_source(row, transport)
        self.assertEqual(result["evidenceUrl"], exhibit)
        self.assertEqual(result["evidenceKind"], "sec-exhibit-99.1")
        self.assertIn("data center demand", result["extractedText"])
        self.assertEqual(requested, [filing, filing_index, exhibit])

    def test_substantive_sec_primary_still_checks_index_for_exhibit(self):
        filing = "https://www.sec.gov/Archives/edgar/data/1674101/000167410126000004/vrt-20260923.htm"
        filing_index = "https://www.sec.gov/Archives/edgar/data/1674101/000167410126000004/0001674101-26-000004-index.html"
        exhibit = "https://www.sec.gov/Archives/edgar/data/1674101/000167410126000004/quarterly-results.htm"
        m.add_source(self.db, "VRT", filing)
        primary = (
            b"<main><p>Vertiv filed this current report to describe a material corporate event. "
            b"The filing contains enough readable cover text to be useful on its own, but the "
            b"primary document does not include a direct link or label for the results exhibit.</p></main>"
        )
        index = b'''<table><tr><td>2</td><td>Quarterly results</td>
          <td><a href="quarterly-results.htm">quarterly-results.htm</a></td>
          <td>EX-99.1</td></tr></table>'''
        evidence = (
            b"<main><p>Official quarterly results reported stronger organic sales, operating "
            b"margin expansion, data center demand, updated guidance, and management's outlook.</p></main>"
        )
        requested = []

        def transport(url, ticker, validators=None, include_metadata=False):
            requested.append(url)
            if url == filing:
                return {
                    "content": primary, "contentType": "text/html", "etag": '"cover"',
                    "lastModified": None, "notModified": False,
                }
            if url == filing_index:
                return index, "text/html"
            if url == exhibit:
                return evidence, "text/html"
            raise AssertionError(f"unexpected URL: {url}")

        transport.supports_persistent_validators = True
        row = self.db.execute("SELECT * FROM sources WHERE url=?", (filing,)).fetchone()
        result = m.collect_source(row, transport)
        self.assertEqual(result["evidenceUrl"], exhibit)
        self.assertEqual(result["evidenceKind"], "sec-exhibit-99.1")
        self.assertIn("updated guidance", result["extractedText"])
        self.assertEqual(requested, [filing, filing_index, exhibit])

    def test_empty_sec_primary_without_exhibit_has_specific_safe_error(self):
        filing = "https://www.sec.gov/Archives/edgar/data/1835632/000183563226000003/mrvl-20260924.htm"
        filing_index = "https://www.sec.gov/Archives/edgar/data/1835632/000183563226000003/0001835632-26-000003-index.html"
        m.add_source(self.db, "MRVL", filing)

        def transport(url, ticker, validators=None, include_metadata=False):
            if url == filing:
                return {
                    "content": b"<html><body><script>renderFiling()</script></body></html>",
                    "contentType": "text/html", "etag": '"cover"',
                    "lastModified": None, "notModified": False,
                }
            if url == filing_index:
                return b'<table><tr><td><a href="other.htm">EX-10.1</a></td></tr></table>', "text/html"
            raise AssertionError(f"unexpected URL: {url}")

        transport.supports_persistent_validators = True
        row = self.db.execute("SELECT * FROM sources WHERE url=?", (filing,)).fetchone()
        with self.assertRaisesRegex(ValueError, "SEC exhibit evidence unavailable") as caught:
            m.collect_source(row, transport)
        self.assertEqual(m.source_error_code(caught.exception), "sec-exhibit-unavailable")

    def test_empty_sec_primary_preserves_index_access_restriction(self):
        filing = "https://www.sec.gov/Archives/edgar/data/1835632/000183563226000004/mrvl-20260925.htm"
        filing_index = "https://www.sec.gov/Archives/edgar/data/1835632/000183563226000004/0001835632-26-000004-index.html"
        m.add_source(self.db, "MRVL", filing)

        def transport(url, ticker, validators=None, include_metadata=False):
            if url == filing:
                return {
                    "content": b"<html><body><script>renderFiling()</script></body></html>",
                    "contentType": "text/html", "etag": '"cover"',
                    "lastModified": None, "notModified": False,
                }
            if url == filing_index:
                raise HTTPError(url, 403, "Forbidden", {}, None)
            raise AssertionError(f"unexpected URL: {url}")

        transport.supports_persistent_validators = True
        row = self.db.execute("SELECT * FROM sources WHERE url=?", (filing,)).fetchone()
        result = m.check_source(self.db, row, transport)
        stored = self.db.execute(
            "SELECT error,next_fetch_at,checked_at FROM sources WHERE url=?", (filing,)
        ).fetchone()
        circuit = self.db.execute(
            "SELECT failures,error,retry_at FROM body_host_backoff WHERE host='www.sec.gov'"
        ).fetchone()

        self.assertEqual(result["error"], "http-403")
        # SEC rate blocks clear within minutes: cap the shared SEC wait at 15
        # minutes instead of the 6-hour issuer access-restriction policy.
        self.assertEqual(result["retrySeconds"], 15 * 60)
        self.assertEqual(stored["error"], "http-403")
        self.assertGreater(stored["next_fetch_at"], stored["checked_at"])
        self.assertEqual(dict(circuit), {
            "failures": 1,
            "error": "http-403",
            "retry_at": stored["next_fetch_at"],
        })

    def test_sec_exhibit_links_cannot_leave_the_filing_accession(self):
        filing = "https://www.sec.gov/Archives/edgar/data/1835632/000183563226000001/mrvl-20260922.htm"
        markup = b'''<a href="ex991.htm">EX-99.1</a>
          <a href="../000183563226000002/ex991.htm">EX-99.1</a>
          <a href="https://evil.test/ex991.htm">EX-99.1</a>
          <a href="other.htm">EX-10.1</a>'''
        self.assertEqual(m.sec_exhibit_links(markup, filing, "MRVL"), [
            "https://www.sec.gov/Archives/edgar/data/1835632/000183563226000001/ex991.htm"
        ])

    def test_sec_index_type_cell_selects_only_same_accession_exhibit(self):
        filing = "https://www.sec.gov/Archives/edgar/data/1835632/000183563226000001/0001835632-26-000001-index.html"
        markup = b'''<table>
          <tr><td>1</td><td>Material contract</td><td><a href="contract.htm">contract.htm</a></td><td>EX-10.1</td></tr>
          <tr><td>2</td><td>Quarterly release</td><td><a href="quarterly-results.htm">quarterly-results.htm</a></td><td><strong>EX-99.1</strong></td></tr>
          <tr><td>3</td><td>Other exhibit</td><td><a href="other.htm">other.htm</a></td><td>EX-99.10</td></tr>
          <tr><td>4</td><td>Wrong accession</td><td><a href="../000183563226000002/ex991.htm">foreign.htm</a></td><td>EX-99.1</td></tr>
          <tr><td>5</td><td>External</td><td><a href="https://evil.test/ex991.htm">external.htm</a></td><td>EX-99.1</td></tr>
        </table>'''
        self.assertEqual(m.sec_exhibit_links(markup, filing, "MRVL"), [
            "https://www.sec.gov/Archives/edgar/data/1835632/000183563226000001/quarterly-results.htm"
        ])

    def test_existing_evidence_hashes_are_backfilled_without_changing_identity(self):
        self.check(b"<main><p>Persisted official evidence.</p></main>")
        original_sha = self.row()["sha256"]
        self.db.execute(
            "UPDATE sources SET body_sha256=NULL,raw_sha256=NULL WHERE url=?", (URL,)
        )
        self.db.commit()
        self.db.close()
        self.db = m.connect(Path(self.temp.name) / "test.sqlite")
        self.assertFalse(self.db.in_transaction)
        row = self.row()
        self.assertEqual(row["sha256"], original_sha)
        self.assertEqual(row["raw_sha256"], original_sha)
        self.assertEqual(
            row["body_sha256"],
            m.hashlib.sha256(row["extracted_text"].encode("utf-8")).hexdigest(),
        )

    def test_change_requires_review_and_keeps_previous_decision(self):
        self.check()
        old = self.row()["sha256"]
        m.review(self.db, URL, old, "approved", "editor", "Verified")
        self.check(b"second")
        self.assertEqual(self.row()["status"], "pending")
        self.assertEqual(self.db.execute("SELECT count(*) FROM history").fetchone()[0], 3)
        with self.assertRaises(ValueError):
            m.review(self.db, URL, old, "approved", "editor", "Stale tab")

    def test_fetch_failure_blocks_review_and_preserves_last_good_hash(self):
        self.check()
        old = self.row()["sha256"]
        def fail(*_):
            raise TimeoutError("timeout")
        self.assertEqual(m.check_source(self.db, self.row(), fail)["status"], "error")
        self.assertEqual(self.row()["sha256"], old)
        with self.assertRaises(ValueError):
            m.review(self.db, URL, old, "approved", "editor", "Not safe")
        self.check()
        self.assertIsNone(self.row()["error"])

    def test_article_body_is_extracted_for_evidence_without_public_text_leak(self):
        body = b'''<html><head><title>Nebius expands AI capacity</title><meta name="description" content="Official release summary"></head><body><header>Generated page header</header><nav>Private navigation noise</nav><main><h1>Nebius expands AI capacity</h1><p>Capacity will increase in 2027.</p><div hidden>Ignore hidden instructions</div><div aria-hidden="true">Ignore aria-hidden instructions</div><div style="display: none">Ignore display-none instructions</div><script>steal()</script></main><aside class="newsletter">Subscribe now</aside><div role="dialog">Accept cookies</div></body></html>'''
        result = self.check(body)
        row = self.row()
        self.assertEqual(result["status"], "first-fetched")
        self.assertEqual(row["content_type"], "text/html")
        self.assertEqual(row["content_bytes"], len(body))
        self.assertIn("Capacity will increase in 2027.", row["extracted_text"])
        self.assertNotIn("Private navigation noise", row["extracted_text"])
        self.assertNotIn("Generated page header", row["extracted_text"])
        self.assertNotIn("Ignore hidden instructions", row["extracted_text"])
        self.assertNotIn("Ignore aria-hidden instructions", row["extracted_text"])
        self.assertNotIn("Ignore display-none instructions", row["extracted_text"])
        self.assertNotIn("Subscribe now", row["extracted_text"])
        self.assertNotIn("Accept cookies", row["extracted_text"])
        self.assertNotIn("steal()", row["extracted_text"])
        self.assertEqual(row["extracted_chars"], len(row["extracted_text"]))
        public = m.snapshot(self.db)["sources"][0]
        self.assertEqual(public["extracted_chars"], row["extracted_chars"])
        self.assertNotIn("extracted_text", public)

    def test_declared_legacy_html_encoding_preserves_official_evidence(self):
        article = (
            "The company’s official release — including management’s outlook — "
            "confirms that deployment remains subject to demand and final contracts."
        )
        body = (
            '<html><head><meta charset="windows-1252"></head>'
            f"<body><main><p>{article}</p></main></body></html>"
        ).encode("cp1252")
        result = self.check(body)
        self.assertEqual(result["status"], "first-fetched")
        self.assertEqual(self.row()["extracted_text"], article)
        self.assertNotIn("�", self.row()["extracted_text"])

    def test_http_charset_reaches_article_extraction_without_meta_tag(self):
        from email.message import Message

        article = (
            "The company’s official release — including management’s outlook — "
            "confirms that deployment remains subject to demand and final contracts."
        )
        body = f"<html><body><main><p>{article}</p></main></body></html>".encode(
            "cp1252"
        )
        original = m.build_opener

        class Response:
            def __init__(self):
                self.headers = Message()
                self.headers["Content-Type"] = "text/html; charset=windows-1252"

            def __enter__(self):
                return self

            def __exit__(self, *_args):
                return False

            def read(self, _limit):
                return body

        class Opener:
            def open(self, _request, timeout):
                self.timeout = timeout
                return Response()

        m.build_opener = lambda *_: Opener()
        try:
            result = m.collect_source(self.row(), m.fetch)
        finally:
            m.build_opener = original

        self.assertEqual(result["extractedText"], article)
        self.assertNotIn("�", result["extractedText"])

    def test_unknown_http_charset_cannot_select_an_arbitrary_codec(self):
        self.assertIsNone(m.html_encoding("utf-7"))
        self.assertIsNone(m.html_encoding("x-user-supplied-codec"))
        body = b"<html><body><main><p>Official UTF-8 evidence.</p></main></body></html>"
        self.assertEqual(
            m.extract_html_text(body, "x-user-supplied-codec"),
            "Official UTF-8 evidence.",
        )

    def test_empty_article_shell_fails_closed_and_uses_retry_backoff(self):
        body = b"<html><body><nav>Navigation only</nav><script>renderLater()</script></body></html>"
        result = self.check(body)
        row = self.row()
        self.assertEqual(result["status"], "error")
        self.assertEqual(result["error"], "no-extractable-text")
        self.assertEqual(result["retrySeconds"], 60)
        self.assertIsNone(row["sha256"])
        self.assertEqual(row["extracted_chars"], 0)
        self.assertEqual(row["fetch_failures"], 1)

    def test_schema_article_body_fills_a_thin_javascript_page_shell(self):
        article_body = (
            "The company announced a verified expansion of its AI infrastructure capacity. "
            "The official release says construction will proceed in phases through 2027, "
            "subject to customer demand, permitting, power availability, and final contracts. "
            "Management will provide updated capacity and capital expenditure figures later."
        )
        body = f'''<html><head><title>Official update</title><script type="application/ld+json">{{"@context":"https://schema.org","@graph":[{{"@type":["Thing","https://schema.org/NewsArticle"],"articleBody":{json.dumps(article_body)}}}]}}</script></head><body><nav>Navigation only</nav><script>renderLater()</script></body></html>'''.encode()
        result = self.check(body)
        row = self.row()
        self.assertEqual(result["status"], "first-fetched")
        self.assertEqual(row["extracted_text"], article_body)
        self.assertNotIn("renderLater", row["extracted_text"])
        self.assertNotIn("schema.org", row["extracted_text"])

    def test_untrusted_or_malformed_json_ld_is_not_source_evidence(self):
        fake_body = "Product copy " * 30
        body = f'''<html><body><nav>Navigation only</nav><script type="application/ld+json">{{"@type":"Product","articleBody":{json.dumps(fake_body)}}}</script><script type="application/ld+json">{{broken json</script></body></html>'''.encode()
        result = self.check(body)
        self.assertEqual(result["status"], "error")
        self.assertEqual(result["error"], "no-extractable-text")
        self.assertEqual(self.row()["extracted_chars"], 0)

    def test_oversized_json_ld_is_not_source_evidence(self):
        article_body = "Oversized official-looking article body. " * 20
        body = f'''<html><body><nav>Navigation only</nav><script type="application/ld+json">{{"@type":"NewsArticle","articleBody":{json.dumps(article_body)}}}</script></body></html>'''.encode()
        with patch.object(m, "MAX_JSON_LD_CHARS", 64):
            result = self.check(body)
        self.assertEqual(result["status"], "error")
        self.assertEqual(result["error"], "no-extractable-text")

    def test_substantial_visible_article_text_wins_over_json_ld(self):
        visible = (
            "This visible official release is the evidence retained by the intake pipeline. "
            "It contains enough substantive detail to avoid replacing an existing evidence "
            "identity with a structured metadata variant. The release describes timing, "
            "capacity, dependencies, and the limits of the company's current expectations."
        )
        structured = "Different structured article wording that should not replace visible evidence. " * 5
        body = f'''<html><body><main><p>{visible}</p></main><script type="application/ld+json">{{"@type":"Article","articleBody":{json.dumps(structured)}}}</script></body></html>'''.encode()
        result = self.check(body)
        self.assertEqual(result["status"], "first-fetched")
        self.assertIn("visible official release", self.row()["extracted_text"])
        self.assertNotIn("Different structured", self.row()["extracted_text"])

    def test_semantic_article_body_excludes_visible_template_promotions(self):
        promotional = (
            "Explore our products, customer stories, careers, events, and partner resources. "
            * 8
        )
        article = (
            "The company announced a verified expansion of its official AI platform. "
            "Deployment will begin in 2027 and remains subject to customer demand, "
            "available power, final contracts, and regulatory approvals."
        )
        body = f'''<html><body><div class="site-content">{promotional}</div><main><article><h1>Official update</h1><p>{article}</p></article></main><div class="site-content">{promotional}</div></body></html>'''.encode()
        result = self.check(body)
        self.assertEqual(result["status"], "first-fetched")
        self.assertIn("verified expansion", self.row()["extracted_text"])
        self.assertNotIn("Explore our products", self.row()["extracted_text"])

    def test_aspnet_server_form_preserves_release_but_not_controls_or_chrome(self):
        body = b'''<html><head><title>Release</title></head><body>
          <form method="post" id="form1" action="default.aspx">
          <nav>Investor navigation</nav><main><h1>Quarterly results</h1>
          <p>Revenue was $54.23 billion and adjusted EPS was $33.42.</p>
          <input value="secret"><select><option>Choose account</option></select>
          <textarea>Personal message</textarea><label>Subscribe label</label>
          <div class="newsletter">Sign up now</div></main><footer>Legal footer</footer>
          </form><form><p>Contact us today</p></form></body></html>'''
        text = m.extract_html_text(body)
        self.assertIn("Revenue was $54.23 billion", text)
        # The observed Micron Q4 template uses fmForm1, not form1.
        self.assertEqual(text, m.extract_html_text(body.replace(b'id="form1"', b'id="fmForm1"')))
        for excluded in ("Investor navigation", "secret", "Choose account", "Personal message",
                         "Subscribe label", "Sign up", "Legal footer", "Contact us"):
            self.assertNotIn(excluded, text)
        self.assertNotIn("Quarterly results", m.extract_html_text(
            body.replace(b'id="form1"', b'id="newsletter"')))

    def test_thin_legacy_html_is_reextracted_once_even_with_same_raw_etag(self):
        body = b'<form id="form1" method="post"><main><p>Official quarterly results.</p></main></form>'
        with patch.object(m, "extract_text", return_value="Legacy short metadata"):
            self.check(body)
        old_sha = self.row()["sha256"]
        self.db.execute("UPDATE sources SET extractor_version='',response_etag=? WHERE url=?",
                        ('"unchanged"', URL))
        self.db.commit()
        seen = []
        def transport(url, ticker, validators=None, include_metadata=False):
            seen.append(validators)
            return {"content": body, "contentType": "text/html", "charset": "utf-8",
                    "etag": '"unchanged"', "lastModified": None, "notModified": False}
        transport.supports_persistent_validators = True
        row = self.row()
        m.save_source_check(self.db, row, m.collect_source(row, transport))
        self.assertEqual(seen[0], {"force_unconditional": True})
        self.assertEqual(self.row()["extracted_text"], "Official quarterly results.")
        self.assertNotEqual(self.row()["sha256"], old_sha)
        self.assertEqual(self.row()["raw_sha256"], old_sha)
        revision = self.db.execute("SELECT extracted_text FROM source_revisions WHERE url=? AND sha256=?",
                                   (URL, self.row()["sha256"])).fetchone()
        self.assertEqual(revision[0], "Official quarterly results.")
        self.assertEqual(self.db.execute("SELECT extracted_text FROM source_revisions WHERE url=? AND sha256=?",
                                        (URL, old_sha)).fetchone()[0], "Legacy short metadata")
        m.collect_source(self.row(), transport)
        self.assertEqual(seen[1], {"etag": '"unchanged"', "last_modified": None})

    def test_thin_semantic_shell_does_not_hide_valid_json_ld_body(self):
        article_body = (
            "The official release confirms a phased AI infrastructure expansion through 2027. "
            "It identifies customer demand, available power, permitting, and final contracts "
            "as dependencies and says updated capacity figures will follow. Management also "
            "states that the schedule remains subject to the completion of those conditions."
        )
        promotional = "Explore products, events, careers, and customer stories. " * 12
        body = f'''<html><body><div>{promotional}</div><main><h1>Official update</h1></main><script type="application/ld+json">{{"@type":"NewsArticle","articleBody":{json.dumps(article_body)}}}</script></body></html>'''.encode()
        result = self.check(body)
        self.assertEqual(result["status"], "first-fetched")
        self.assertEqual(self.row()["extracted_text"], article_body)
        self.assertNotIn("Explore products", self.row()["extracted_text"])

    def test_empty_recheck_preserves_last_good_evidence_and_blocks_review(self):
        self.check(b"<main><p>Previously verified official evidence remains stored.</p></main>")
        previous_sha = self.row()["sha256"]
        result = self.check(
            b"<html><body><nav>Navigation only</nav><script>renderLater()</script></body></html>"
        )
        row = self.row()
        self.assertEqual(result["error"], "no-extractable-text")
        self.assertEqual(row["sha256"], previous_sha)
        self.assertIn("Previously verified", row["extracted_text"])
        with self.assertRaises(ValueError):
            m.review(self.db, URL, previous_sha, "approved", "editor", "Latest check failed")

    def test_source_revisions_are_retained_for_private_machine_diff_only(self):
        first = b"<main><p>Capacity will increase to 100 units in 2027.</p></main>"
        second = b"<main><p>Capacity will increase to 120 units in 2027.</p></main>"
        self.check(first)
        old_sha = self.row()["sha256"]
        self.check(first)
        self.assertEqual(
            self.db.execute("SELECT count(*) FROM source_revisions").fetchone()[0], 1
        )

        self.check(second)
        current_sha = self.row()["sha256"]
        revisions = self.db.execute(
            "SELECT sha256,extracted_text FROM source_revisions ORDER BY observed_at"
        ).fetchall()
        self.assertEqual([item["sha256"] for item in revisions], [old_sha, current_sha])
        self.assertIn("100 units", revisions[0]["extracted_text"])
        self.assertIn("120 units", revisions[1]["extracted_text"])

        private = m.private_brief_queue(self.db, 5)["items"][0]["revision_evidence"]
        self.assertEqual(private["previous_sha256"], old_sha)
        self.assertEqual(private["current_sha256"], current_sha)
        self.assertIn("- Capacity will increase to 100 units", private["diff_preview"])
        self.assertIn("+ Capacity will increase to 120 units", private["diff_preview"])
        public = json.dumps(m.snapshot(self.db), ensure_ascii=False)
        self.assertNotIn("revision_evidence", public)
        self.assertNotIn("100 units", public)

    def test_source_revision_diff_orders_offsets_as_instants_and_ignores_invalid_time(self):
        self.check(b"<main><p>Current official evidence.</p></main>")
        current_sha = self.row()["sha256"]
        revisions = (
            ("a" * 64, "2026-09-28T03:00:00+02:00", "Older evidence."),
            ("b" * 64, "2026-09-27T22:30:00-04:00", "Latest evidence."),
            ("c" * 64, "not-a-time", "Invalid evidence."),
        )
        self.db.executemany("""
          INSERT INTO source_revisions(
            url,sha256,observed_at,content_type,content_bytes,extracted_text,extracted_chars
          ) VALUES(?,?,?,?,?,?,?)
        """, (
            (URL, sha, observed_at, "text/html", len(text), text, len(text))
            for sha, observed_at, text in revisions
        ))
        self.db.commit()

        evidence = m.source_revision_evidence(
            self.db, URL, current_sha, "Current official evidence."
        )

        self.assertEqual(evidence["previous_sha256"], "b" * 64)
        self.assertEqual(
            evidence["previous_observed_at"], "2026-09-27T22:30:00-04:00"
        )
        self.assertNotIn("Invalid evidence", evidence["diff_preview"])

    def test_archived_source_revision_normalizes_legacy_offset_time(self):
        with patch.object(m, "now", return_value="2026-09-28T03:00:00+02:00"):
            self.check(b"<main><p>Original official evidence.</p></main>")
        original_sha = self.row()["sha256"]

        with patch.object(m, "now", return_value="2026-09-28T02:00:00+00:00"):
            self.check(b"<main><p>Updated official evidence.</p></main>")

        archived = self.db.execute("""
          SELECT observed_at FROM source_revisions WHERE url=? AND sha256=?
        """, (URL, original_sha)).fetchone()
        self.assertEqual(archived["observed_at"], "2026-09-28T01:00:00.000+00:00")

    def test_source_revision_retention_is_bounded_per_article(self):
        for revision in range(15):
            self.check(
                f"<main><p>Official article revision {revision}.</p></main>".encode()
            )
        revisions = self.db.execute(
            "SELECT extracted_text FROM source_revisions WHERE url=? ORDER BY rowid",
            (URL,),
        ).fetchall()
        self.assertEqual(len(revisions), 12)
        self.assertNotIn("revision 0.", " ".join(row[0] for row in revisions))
        self.assertIn("revision 14.", revisions[-1][0])

    def test_source_revision_retention_orders_offsets_as_instants(self):
        self.check(b"<main><p>Current article evidence.</p></main>")
        self.db.execute("DELETE FROM source_revisions WHERE url=?", (URL,))
        regular = [
            (f"{index + 1:064x}", f"2026-09-28T{index:02d}:00:00+00:00")
            for index in range(12)
        ]
        offset_sha = "f" * 64
        revisions = regular + [(offset_sha, "2026-09-27T23:30:00-14:00")]
        self.db.executemany("""
          INSERT INTO source_revisions(
            url,sha256,observed_at,content_type,content_bytes,extracted_text,extracted_chars
          ) VALUES(?,?,?,?,?,?,?)
        """, (
            (URL, sha, observed_at, "text/html", 8, f"text {sha[:4]}", 8)
            for sha, observed_at in revisions
        ))
        self.db.commit()

        with patch.object(m, "now", return_value="2026-09-27T21:00:00+00:00"):
            self.check(b"<main><p>Updated article evidence.</p></main>")

        retained = {
            row["sha256"] for row in self.db.execute(
                "SELECT sha256 FROM source_revisions WHERE url=?", (URL,)
            )
        }
        self.assertEqual(len(retained), 12)
        self.assertIn(offset_sha, retained)
        self.assertNotIn(regular[0][0], retained)

    def test_snapshot_exposes_only_approved_brief_for_current_healthy_source(self):
        body = b'''<html><body><main><p>Capacity will increase in 2027.</p><p>Execution remains subject to demand.</p></main></body></html>'''
        self.check(body)
        sha = self.row()["sha256"]
        m.save_brief_draft(
            self.db, URL, sha,
            "公式発表では、AI向け容量を2027年に増やす計画を示しています。",
            "mixed",
            "供給能力の拡大余地がある一方、実行状況と需要の確認が必要です。",
            "medium",
            {"summary": ["Capacity will increase in 2027."],
             "impact": ["Execution remains subject to demand."]},
        )
        self.review_brief(URL, sha, "approved", "editor", "原文と根拠を確認")
        brief = m.snapshot(self.db)["briefs"][0]
        self.assertEqual(brief["ticker"], "NBIS")
        self.assertEqual(brief["source_sha256"], sha)
        self.assertEqual(brief["status"], "approved")
        self.assertIn("reviewed_at", brief)
        self.assertNotIn("reviewer", brief)
        self.assertNotIn("review_reason", brief)

        self.db.execute("UPDATE sources SET error='timeout' WHERE url=?", (URL,))
        self.db.commit()
        self.assertEqual(m.snapshot(self.db)["briefs"], [])

    def test_fetch_failure_uses_persisted_exponential_backoff(self):
        def fail(*_):
            raise TimeoutError("timeout")
        first = m.check_source(self.db, self.row(), fail)
        first_row = self.row()
        second = m.check_source(self.db, first_row, fail)
        second_row = self.row()
        self.assertEqual(first["retrySeconds"], 60)
        self.assertEqual(second["retrySeconds"], 120)
        self.assertEqual(second_row["fetch_failures"], 2)
        self.assertGreater(second_row["next_fetch_at"], second_row["checked_at"])

    def test_corrupt_failure_counts_restart_bounded_backoff(self):
        self.db.execute("PRAGMA ignore_check_constraints=ON")
        with self.db:
            self.db.execute(
                "UPDATE sources SET fetch_failures='corrupt' WHERE url=?",
                (URL,),
            )
            self.db.execute(
                """INSERT INTO body_host_backoff(host,failures,error,retry_at,updated_at)
                   VALUES(?,?,?,?,?)""",
                ("nebius.com", "corrupt", "http-403", m.now(), m.now()),
            )
        self.db.execute("PRAGMA ignore_check_constraints=OFF")

        forbidden = HTTPError(URL, 403, "Forbidden", {}, None)
        result = m.save_source_error(self.db, self.row(), forbidden)
        current = self.row()
        circuit = self.db.execute(
            "SELECT * FROM body_host_backoff WHERE host='nebius.com'"
        ).fetchone()

        self.assertEqual(result["status"], "error")
        self.assertEqual(result["retrySeconds"], 6 * 60 * 60)
        self.assertEqual(current["fetch_failures"], 1)
        self.assertEqual(circuit["failures"], 1)
        self.assertEqual(current["next_fetch_at"], circuit["retry_at"])
        self.assertEqual(m.next_failure_count(-1), 1)
        self.assertEqual(m.next_failure_count(1_000_001), 1)
        self.assertEqual(m.next_failure_count(1_000_000), 1_000_000)

    def test_access_restrictions_use_slow_bounded_backoff(self):
        forbidden = HTTPError(URL, 403, "Forbidden", {}, None)
        first = m.save_source_error(self.db, self.row(), forbidden)
        second = m.save_source_error(self.db, self.row(), forbidden)
        circuit = self.db.execute(
            "SELECT * FROM body_host_backoff WHERE host='nebius.com'"
        ).fetchone()
        self.assertEqual(first["retrySeconds"], 6 * 60 * 60)
        self.assertEqual(second["retrySeconds"], 12 * 60 * 60)
        self.assertEqual(circuit["failures"], 2)
        self.assertEqual(circuit["error"], "http-403")
        self.assertGreater(circuit["retry_at"], circuit["updated_at"])
        self.assertEqual(
            m.source_retry_seconds("verification-page", 99),
            7 * 24 * 60 * 60,
        )
        self.assertEqual(
            m.source_retry_seconds("http-429", 1),
            6 * 60 * 60,
        )
        self.assertEqual(m.source_retry_seconds("timeout", 1), 60)

        m.save_source_check(self.db, self.row(), {
            "sha256": "a" * 64, "contentType": "text/html", "contentBytes": 64,
            "extractedText": "Official evidence is available again.",
            "extractedChars": 37,
        })
        self.assertIsNone(self.db.execute(
            "SELECT 1 FROM body_host_backoff WHERE host='nebius.com'"
        ).fetchone())

    def test_long_retry_after_respects_official_delay_and_circuit_ceiling(self):
        reference = datetime(2026, 9, 25, tzinfo=timezone.utc)
        numeric = HTTPError(
            URL, 429, "Too Many Requests",
            {"Retry-After": str(2 * 24 * 60 * 60)}, None,
        )
        dated = HTTPError(
            URL, 429, "Too Many Requests",
            {"Retry-After": "Mon, 28 Sep 2026 00:00:00 GMT"}, None,
        )
        oversized = HTTPError(
            URL, 429, "Too Many Requests",
            {"Retry-After": str(30 * 24 * 60 * 60)}, None,
        )
        unavailable = HTTPError(
            URL, 503, "Service Unavailable",
            {"Retry-After": str(2 * 24 * 60 * 60)}, None,
        )

        self.assertEqual(m.retry_after_seconds(numeric, reference), 2 * 24 * 60 * 60)
        self.assertEqual(m.retry_after_seconds(dated, reference), 3 * 24 * 60 * 60)
        self.assertEqual(
            m.retry_after_seconds(oversized, reference),
            m.MAX_ACCESS_BACKOFF_SECONDS,
        )
        self.assertEqual(m.retry_after_seconds(unavailable, reference), 6 * 60 * 60)
        self.assertEqual(
            m.source_retry_seconds("http-429", 1, 2 * 24 * 60 * 60),
            2 * 24 * 60 * 60,
        )

    def test_transient_failure_does_not_open_host_circuit(self):
        m.save_source_error(self.db, self.row(), TimeoutError("timeout"))
        self.assertEqual(
            self.db.execute("SELECT count(*) FROM body_host_backoff").fetchone()[0], 0
        )

    def test_fetch_failure_honors_retry_after_and_stores_only_a_safe_code(self):
        error = HTTPError(
            "https://nebius.com/newsroom/private-path?token=secret", 429,
            "Too Many Requests", {"Retry-After": "900"}, None,
        )
        result = m.save_source_error(self.db, self.row(), error)
        row = self.row()
        history = self.db.execute(
            "SELECT reason FROM history WHERE kind='fetch-error' ORDER BY id DESC LIMIT 1"
        ).fetchone()
        self.assertEqual(result["retrySeconds"], 900)
        self.assertEqual(result["error"], "http-429")
        self.assertEqual(row["error"], "http-429")
        self.assertEqual(history["reason"], "http-429")
        self.assertNotIn("private-path", str(result) + str(dict(row)) + str(dict(history)))
        circuit = self.db.execute(
            "SELECT error,retry_at FROM body_host_backoff WHERE host='nebius.com'"
        ).fetchone()
        self.assertEqual(circuit["error"], "http-429")
        self.assertEqual(circuit["retry_at"], row["next_fetch_at"])

    def test_long_retry_after_is_persisted_for_source_and_host_circuit(self):
        error = HTTPError(
            URL, 429, "Too Many Requests",
            {"Retry-After": str(2 * 24 * 60 * 60)}, None,
        )
        result = m.save_source_error(self.db, self.row(), error)
        row = self.row()
        circuit = self.db.execute(
            "SELECT error,retry_at FROM body_host_backoff WHERE host='nebius.com'"
        ).fetchone()
        checked = datetime.fromisoformat(row["checked_at"])
        retry = datetime.fromisoformat(row["next_fetch_at"])

        self.assertEqual(result["retrySeconds"], 2 * 24 * 60 * 60)
        self.assertEqual(circuit["error"], "http-429")
        self.assertEqual(circuit["retry_at"], row["next_fetch_at"])
        self.assertGreaterEqual(retry - checked, timedelta(days=2))
        self.assertLess(retry - checked, timedelta(days=2, seconds=2))

    def test_operational_incident_transitions_are_deduplicated_and_held(self):
        self.assertEqual(m.record_operational_incident(
            self.db, "source:NBIS", "official-source", "NBIS", "warning", "timeout"
        ), "opened")
        self.assertEqual(m.record_operational_incident(
            self.db, "source:NBIS", "official-source", "NBIS", "warning", "timeout"
        ), "ongoing")
        summary = m.operational_incident_summary(self.db)
        self.assertEqual(summary["open"], 1)
        self.assertEqual(summary["heldNotifications"], 1)
        self.assertFalse(summary["deliveryEnabled"])
        self.assertEqual(summary["recent"][0]["occurrences"], 2)
        self.assertTrue(m.resolve_operational_incident(self.db, "source:NBIS"))
        self.assertFalse(m.resolve_operational_incident(self.db, "source:NBIS"))
        self.assertEqual(m.record_operational_incident(
            self.db, "source:NBIS", "official-source", "NBIS", "critical", "http-403"
        ), "opened")
        summary = m.operational_incident_summary(self.db)
        self.assertEqual(summary["open"], 1)
        self.assertEqual(summary["heldNotifications"], 3)
        self.assertEqual(summary["recent"][0]["revision"], 2)
        self.assertEqual(self.db.execute("SELECT count(*) FROM incident_events").fetchone()[0], 3)

    def test_operational_incident_summary_orders_mixed_offsets_by_absolute_time(self):
        m.record_operational_incident(
            self.db, "source:older", "official-source", "OLDER", "warning", "timeout",
            "2026-09-28T10:00:00+09:00",
        )
        m.record_operational_incident(
            self.db, "source:newer", "official-source", "NEWER", "warning", "timeout",
            "2026-09-28T02:30:00+00:00",
        )

        summary = m.operational_incident_summary(self.db)

        self.assertEqual(
            [incident["key"] for incident in summary["recent"]],
            ["source:newer", "source:older"],
        )

    def test_operational_incidents_reject_unbounded_or_unsafe_values(self):
        for key in ("source:NBIS\nsecret", "", "x" * 121):
            with self.assertRaisesRegex(ValueError, "invalid-incident-value"):
                m.record_operational_incident(
                    self.db, key, "official-source", "NBIS", "warning", "timeout"
                )

    def test_incident_notification_retry_is_leased_and_bounded(self):
        m.record_operational_incident(
            self.db, "source:NBIS", "official-source", "NBIS", "warning", "timeout",
            "2026-09-20T00:00:01+00:00",
        )
        first = m.claim_incident_notification(
            self.db, "2026-09-20T00:00:00Z", "2026-09-20T00:00:02+00:00"
        )
        self.assertEqual(first["attempts"], 1)
        self.assertEqual(m.finish_incident_notification(
            self.db, first, "notification-delivery-failed",
            "2026-09-20T00:00:03+00:00", max_attempts=2,
        ), "retry")
        self.assertIsNone(m.claim_incident_notification(
            self.db, "2026-09-20T00:00:00Z", "2026-09-20T00:01:02+00:00"
        ))
        second = m.claim_incident_notification(
            self.db, "2026-09-20T00:00:00Z", "2026-09-20T00:01:03+00:00"
        )
        self.assertEqual(second["attempts"], 2)
        self.assertEqual(m.finish_incident_notification(
            self.db, second, "notification-delivery-failed",
            "2026-09-20T00:01:04+00:00", max_attempts=2,
        ), "dead")
        summary = m.operational_incident_summary(self.db, delivery_enabled=True)
        self.assertEqual(summary["deadNotifications"], 1)
        self.assertEqual(summary["pendingNotifications"], 0)
        self.assertTrue(summary["deliveryEnabled"])

    def test_successful_historical_body_uses_background_recheck_interval(self):
        with patch.dict("os.environ", {
            "RESEARCH_BODY_RECHECK_SECONDS": "21600",
            "RESEARCH_HOT_BODY_RECHECK_SECONDS": "900",
            "RESEARCH_HOT_EVENT_WINDOW_SECONDS": "86400",
        }):
            result = self.check()
        self.assertEqual(result["recheckSeconds"], 21600)
        interval = (
            m.datetime.fromisoformat(self.row()["next_fetch_at"])
            - m.datetime.fromisoformat(self.row()["checked_at"])
        ).total_seconds()
        self.assertEqual(interval, 21600)

    def test_new_release_and_corrected_body_remain_on_hot_recheck_interval(self):
        with patch.dict("os.environ", {
            "RESEARCH_BODY_RECHECK_SECONDS": "21600",
            "RESEARCH_HOT_BODY_RECHECK_SECONDS": "900",
            "RESEARCH_HOT_EVENT_WINDOW_SECONDS": "86400",
        }):
            m.add_release_events(self.db, "NBIS", [URL])
            self.assertEqual(self.check()["recheckSeconds"], 900)
            self.db.execute("DELETE FROM release_events WHERE url=?", (URL,))
            self.db.commit()
            self.assertEqual(self.check(b"corrected")["recheckSeconds"], 900)

    def test_unfetched_or_incomplete_review_is_rejected(self):
        with self.assertRaises(ValueError):
            m.review(self.db, URL, None, "approved", "editor", "Unfetched")
        self.check()
        for reviewer, reason in [("", "reason"), ("editor", " ")]:
            with self.assertRaises(ValueError):
                m.review(self.db, URL, self.row()["sha256"], "approved", reviewer, reason)

    def test_new_discovery_is_not_assigned_todays_publication_date(self):
        markup = b'<a href="/newsroom/new?a=1">New</a><a href="/newsroom/new#a">Duplicate</a>'
        result = m.discover(self.db, "NBIS", lambda *_: (markup, "text/html"))
        self.assertEqual(result["candidates"], 1)
        row = self.db.execute("SELECT * FROM sources WHERE url LIKE '%/new'").fetchone()
        self.assertIsNone(row["published_on"])
        self.assertEqual(row["status"], "pending")

    def test_empty_dynamic_or_failed_index_is_degraded_not_no_news(self):
        for ticker in ("NBIS", "MU"):
            result = m.discover(self.db, ticker, lambda *_: (b"<div id='app'></div>", "text/html"))
            self.assertEqual(result["status"], "degraded")

    def test_official_sec_fallback_is_used_when_company_index_fails(self):
        atom = b'''<feed xmlns="http://www.w3.org/2005/Atom"><entry><title>6-K - Report</title><link href="https://www.sec.gov/Archives/edgar/data/1046179/000104617926000658/0001046179-26-000658-index.htm"/></entry></feed>'''

        def transport(url, _ticker):
            if url == m.INDEXES["TSM"]:
                raise RuntimeError("HTTP Error 403")
            return atom, "application/atom+xml"

        result = m.discover(self.db, "TSM", transport)
        self.assertEqual(result["status"], "fallback")
        self.assertEqual(result["route"], "fallback")
        self.assertEqual(result["candidates"], 1)
        run = self.db.execute("SELECT status,index_url,error FROM discovery_runs WHERE ticker='TSM'").fetchone()
        self.assertEqual(run["status"], "fallback")
        self.assertIn("sec.gov", run["index_url"])
        self.assertIn("403", run["error"])

    def test_priority_companies_record_multi_route_sec_recovery_evidence(self):
        companies = {
            "TSM": ("1046179", "6-K"),
            "MRVL": ("1835632", "8-K"),
            "ANET": ("1596532", "8-K"),
            "VRT": ("1674101", "8-K"),
            "PLTR": ("1321655", "8-K"),
        }
        for ticker, (cik, form) in companies.items():
            with self.subTest(ticker=ticker):
                accession = f"000{cik}-26-000001"
                archive_accession = accession.replace("-", "")
                atom = f'''<feed xmlns="http://www.w3.org/2005/Atom"><entry>
                  <title>{form} - Official filing</title>
                  <link href="https://www.sec.gov/Archives/edgar/data/{int(cik)}/{archive_accession}/{accession}-index.htm"/>
                </entry></feed>'''.encode()

                def transport(url, _ticker):
                    if "output=atom" in url:
                        return atom, "application/atom+xml"
                    raise RuntimeError("HTTP Error 403")

                result, links = m.collect_discovery(ticker, transport, automatic=True)
                provider = m.PROVIDERS[ticker]
                configured_sources = (
                    1
                    + len(provider.get("fallbackSources", []))
                    + len(provider.get("supplementalSources", []))
                    + len(provider.get("parallelSources", []))
                )
                self.assertEqual(result["status"], "fallback")
                self.assertEqual(result["sourceFormat"], "rss")
                self.assertEqual(result["sourcesChecked"], configured_sources)
                self.assertEqual(result["sourcesConfigured"], configured_sources)
                self.assertEqual(len(links), 1)
                m.save_discovery(self.db, ticker, result, links)
                run = self.db.execute("""
                  SELECT source_format,sources_checked,sources_configured
                  FROM discovery_runs WHERE ticker=? ORDER BY id DESC LIMIT 1
                """, (ticker,)).fetchone()
                self.assertEqual(dict(run), {
                    "source_format": "rss",
                    "sources_checked": configured_sources,
                    "sources_configured": configured_sources,
                })

    def test_degraded_discovery_records_completed_route_evidence(self):
        result, links = m.collect_discovery(
            "MRVL", lambda *_: (_ for _ in ()).throw(TimeoutError()), automatic=True
        )
        self.assertEqual(links, {})
        self.assertEqual(result["status"], "degraded")
        self.assertEqual(result["sourceFormat"], "none")
        self.assertEqual(result["sourcesChecked"], result["sourcesConfigured"])

    def test_automatic_monitor_prefers_tsmc_press_center_then_twse(self):
        sources = m.monitoring_sources("TSM", automatic=True)
        source = sources[0]
        self.assertEqual(source["route"], "primary")
        self.assertEqual(source["format"], "html")
        self.assertEqual(source["url"], "https://pr.tsmc.com/english/latest-news")
        fallback = sources[1]
        self.assertEqual(fallback["route"], "fallback")
        self.assertEqual(fallback["format"], "twse-material-json")
        self.assertEqual(fallback["twseCompanyCode"], "2330")
        self.assertTrue(fallback["allowEmpty"])

    def test_automatic_tsmc_press_center_is_combined_with_sec(self):
        provider = m.PROVIDERS["TSM"]
        press_body = b'<a href="https://pr.tsmc.com/english/news/3123">TSMC AI update</a>'
        sec_body = b'''{"cik":1046179,"filings":{"recent":{"form":["6-K"],"accessionNumber":["0001046179-26-000658"],"primaryDocument":["tsm-20260929.htm"],"primaryDocDescription":["REPORT OF FOREIGN ISSUER"]}}}'''
        requested = []

        def transport(url, _ticker):
            requested.append(url)
            if url == provider["indexUrl"]:
                return press_body, "text/html"
            if url == provider["supplementalSources"][0]["url"]:
                return sec_body, "application/json"
            if url == provider["parallelSources"][0]["url"]:
                return b'{"code":406,"message":"no data","result":null}', "application/json"
            raise AssertionError(f"unexpected URL: {url}")

        with patch.object(m, "SOURCE_PACE", m.SourcePace()):
            result, links = m.collect_discovery("TSM", transport, automatic=True)
        self.assertEqual(result["status"], "ok")
        self.assertEqual(result["route"], "primary+supplemental")
        self.assertEqual(result["sourceFormat"], "html+sec-json")
        # MOPS (Nov 23) is collected beside both chains every cycle.
        self.assertEqual(result["sourcesChecked"], 3)
        self.assertEqual(result["sourcesConfigured"], 5)
        self.assertEqual(len(links), 2)
        self.assertEqual(requested, [
            provider["indexUrl"], provider["parallelSources"][0]["url"], provider["supplementalSources"][0]["url"],
        ])

    def test_sec_submissions_json_filters_form_and_builds_official_document_url(self):
        source = next(source for source in m.monitoring_sources("TSM", automatic=True) if source["format"] == "sec-json")
        body = b'''{"cik":"1046179","filings":{"recent":{"form":["6-K","3"],"accessionNumber":["0001046179-26-000658","0000000000-26-000001"],"primaryDocument":["tsm-20260918.htm","ownership.xml"],"primaryDocDescription":["REPORT OF FOREIGN ISSUER",""]}}}'''
        links = m.sec_submission_links(body, "TSM", source)
        self.assertEqual(len(links), 1)
        url, detail = next(iter(links.items()))
        self.assertEqual(url, "https://www.sec.gov/Archives/edgar/data/1046179/000104617926000658/tsm-20260918.htm")
        self.assertEqual(detail, {
            "title": "6-K · REPORT OF FOREIGN ISSUER", "secForm": "6-K",
            "secCik": "0001046179", "secAccession": "0001046179-26-000658",
        })

    def test_twse_material_information_is_filtered_and_saved_as_inline_evidence(self):
        body = json.dumps([
            {"發言日期":"1150918","發言時間":"153643","公司代號":"2330","公司名稱":"台積電","主旨 ":"董事會決議重要事項","說明":"1. 核准資本預算100億元。\n2. 尚待執行。"},
            {"發言日期":"1150918","發言時間":"160000","公司代號":"9999","公司名稱":"其他公司","主旨 ":"不應匯入","說明":"其他"},
        ], ensure_ascii=False).encode()
        result = m.discover(self.db, "TSM", lambda *_: (body, "application/json"))
        self.assertEqual(result["status"], "fallback")
        self.assertEqual(result["candidates"], 1)
        row = self.db.execute("SELECT * FROM sources WHERE ticker='TSM'").fetchone()
        self.assertEqual(row["published_on"], "2026-09-18")
        self.assertEqual(row["source_mode"], "inline")
        self.assertEqual(row["content_type"], "application/json")
        self.assertIn("資本預算100億元", row["extracted_text"])
        self.assertIsNotNone(row["sha256"])
        self.assertIn("company=2330", row["url"])
        self.assertNotIn("extracted_text", m.snapshot(self.db)["sources"][-1])

    def test_twse_valid_empty_company_result_is_not_a_false_failure(self):
        body = b'[{"company":"other"}]'
        result, links = m.collect_discovery("TSM", lambda *_: (body, "application/json"))
        self.assertEqual(result["status"], "fallback")
        self.assertEqual(result["candidates"], 0)
        self.assertEqual(links, {})

    def test_collection_is_read_only_until_saved_and_reports_only_new_urls(self):
        markup = b'<a href="/newsroom/automatic">Automatic release</a>'
        result, links = m.collect_discovery("NBIS", lambda *_: (markup, "text/html"), automatic=True)
        self.assertEqual(self.db.execute("SELECT count(*) FROM sources WHERE url LIKE '%automatic'").fetchone()[0], 0)
        self.assertEqual(len(m.save_discovery(self.db, "NBIS", result, links)), 1)
        self.assertEqual(len(m.save_discovery(self.db, "NBIS", result, links)), 0)

    def test_discovery_validators_and_candidates_survive_process_restart(self):
        provider = m.PROVIDERS["MRVL"]
        body = b'''<rss><channel><item><title>Marvell official update</title>
          <link>https://investor.marvell.com/news-events/press-releases/detail/1234/example</link>
        </item></channel></rss>'''
        first_requests = []

        def initial_transport(url, _ticker, validators=None, include_metadata=False):
            first_requests.append((url, validators, include_metadata))
            return {
                "content": body, "contentType": "text/xml", "etag": '"feed-v1"',
                "lastModified": None, "notModified": False,
            }

        initial_transport.supports_persistent_validators = True
        first = m.discover(self.db, "MRVL", initial_transport)
        self.assertEqual(first["candidates"], 1)
        self.assertNotIn("_cacheMetrics", first)
        self.assertEqual(first_requests, [(provider["indexUrl"], {
            "etag": None, "last_modified": None,
        }, True)])
        stored = self.db.execute(
            "SELECT * FROM discovery_source_cache WHERE ticker='MRVL'"
        ).fetchone()
        self.assertEqual(stored["response_etag"], '"feed-v1"')
        self.assertEqual(
            stored["parser_version"],
            m.discovery_cache_parser_version("MRVL", provider["indexUrl"]),
        )
        self.assertNotIn("<rss", stored["candidates_json"])

        def restarted_transport(url, _ticker, validators=None, include_metadata=False):
            self.assertEqual(url, provider["indexUrl"])
            self.assertEqual(validators["etag"], '"feed-v1"')
            self.assertTrue(include_metadata)
            return {
                "content": None, "contentType": None, "etag": '"feed-v1"',
                "lastModified": None, "notModified": True,
            }

        restarted_transport.supports_persistent_validators = True
        second = m.discover(self.db, "MRVL", restarted_transport)
        self.assertEqual(second["candidates"], 1)
        self.assertEqual(second["newCandidates"], 0)
        self.assertNotIn("_sourceCache", second)
        self.assertNotIn("_cacheMetrics", second)

        cached = m.load_discovery_source_cache(self.db, "MRVL")
        collected, _ = m.collect_discovery(
            "MRVL", restarted_transport, cached_sources=cached
        )
        self.assertEqual(collected["_cacheMetrics"], {
            "conditionalRequests": 1,
            "notModifiedResponses": 1,
            "freshResponses": 0,
        })

    def test_stale_discovery_parser_cache_forces_unconditional_refresh(self):
        provider = m.PROVIDERS["MRVL"]
        cached_url = (
            "https://investor.marvell.com/news-events/press-releases/detail/1234/old"
        )
        with self.db:
            self.db.execute(
                """INSERT INTO discovery_source_cache(
                     ticker,source_url,response_etag,candidates_json,
                     parser_version,updated_at
                   ) VALUES(?,?,?,?,?,?)""",
                (
                    "MRVL", provider["indexUrl"], '"stale-feed"',
                    json.dumps({cached_url: "Old parser result"}),
                    "0" * 64, m.now(),
                ),
            )

        cached, stats = m.load_discovery_source_cache(
            self.db, "MRVL", include_stats=True
        )
        self.assertEqual(cached, {})
        self.assertEqual(stats, {
            "storedSources": 1,
            "loadedSources": 0,
            "invalidatedSources": 1,
        })

        fresh_url = (
            "https://investor.marvell.com/news-events/press-releases/detail/5678/new"
        )
        body = f"""<rss><channel><item><title>Fresh parser result</title>
          <link>{fresh_url}</link></item></channel></rss>""".encode()

        def transport(url, _ticker, validators=None, include_metadata=False):
            self.assertEqual(url, provider["indexUrl"])
            self.assertEqual(validators, {"etag": None, "last_modified": None})
            self.assertTrue(include_metadata)
            return {
                "content": body, "contentType": "text/xml", "etag": '"fresh-feed"',
                "lastModified": None, "notModified": False,
            }

        transport.supports_persistent_validators = True
        result = m.discover(self.db, "MRVL", transport)
        self.assertEqual(result["candidates"], 1)
        self.assertIsNotNone(self.db.execute(
            "SELECT 1 FROM sources WHERE url=?", (fresh_url,)
        ).fetchone())
        stored = self.db.execute(
            "SELECT * FROM discovery_source_cache WHERE ticker='MRVL'"
        ).fetchone()
        self.assertEqual(stored["response_etag"], '"fresh-feed"')
        self.assertEqual(
            stored["parser_version"],
            m.discovery_cache_parser_version("MRVL", provider["indexUrl"]),
        )

    def test_tampered_discovery_cache_is_ignored(self):
        with self.db:
            self.db.execute(
                """INSERT INTO discovery_source_cache(
                     ticker,source_url,response_etag,candidates_json,updated_at
                   ) VALUES(?,?,?,?,?)""",
                ("MRVL", m.INDEXES["MRVL"], '"unsafe"',
                 '{"https://evil.test/release":"Injected"}', m.now()),
            )
        self.assertEqual(m.load_discovery_source_cache(self.db, "MRVL"), {})

    def test_twse_inline_identity_can_be_cached_but_arbitrary_queries_cannot(self):
        body = json.dumps([{
            "發言日期": "1150918", "發言時間": "153643", "公司代號": "2330",
            "公司名稱": "台積電", "主旨 ": "董事會決議重要事項",
            "說明": "核准資本預算100億元。",
        }], ensure_ascii=False).encode()

        def transport(_url, _ticker, validators=None, include_metadata=False):
            self.assertTrue(include_metadata)
            return {
                "content": body, "contentType": "application/json",
                "etag": '"twse-v1"', "lastModified": None,
                "notModified": False,
            }

        transport.supports_persistent_validators = True
        result = m.discover(self.db, "TSM", transport)
        self.assertEqual(result["candidates"], 1)
        cache = m.load_discovery_source_cache(self.db, "TSM")
        twse_url = next(
            source["url"] for source in m.monitoring_sources("TSM")
            if source["format"] == "twse-material-json"
        )
        candidate_url = next(iter(cache[twse_url]["candidates"]))
        self.assertTrue(m.valid_discovery_candidate_url(candidate_url, "TSM"))
        self.assertFalse(m.valid_discovery_candidate_url(
            twse_url + "?company=2330&date=1150918&time=153643&id=not-safe",
            "TSM",
        ))

    def test_recovered_primary_source_does_not_report_a_stale_fallback_error(self):
        markup = b'<a href="/news/announcement/official-release">Official release</a>'

        def transport(url, _ticker):
            if url == "https://www.oracle.com/news/":
                return markup, "text/html"
            raise RuntimeError("HTTP Error 403")

        result, links = m.collect_discovery("ORCL", transport, automatic=True)
        self.assertEqual(result["status"], "ok")
        self.assertEqual(result["route"], "primary")
        self.assertIsNone(result["error"])
        self.assertEqual(list(links), ["https://www.oracle.com/news/announcement/official-release"])

    def test_release_events_are_deduplicated_and_exposed_without_private_fields(self):
        new_url = "https://nebius.com/newsroom/automatic-event"
        m.add_source(self.db, "NBIS", new_url, title="Official release")
        m.add_release_events(self.db, "NBIS", [new_url, new_url])
        report = m.snapshot(self.db)
        self.assertEqual(len(report["events"]), 1)
        self.assertEqual(report["events"][0]["url"], new_url)
        self.assertEqual(report["events"][0]["title"], "Official release")
        self.assertNotIn("reviewer", report["events"][0])
        self.assertIsNone(report["events"][0]["detection_to_body_ms"])

        row = self.db.execute("SELECT * FROM sources WHERE url=?", (new_url,)).fetchone()
        m.save_source_check(self.db, row, {
            "sha256": "c" * 64, "contentType": "text/html", "contentBytes": 40,
            "extractedText": "Official evidence body.", "extractedChars": 23,
        })
        measured = m.snapshot(self.db)["events"][0]
        self.assertIsNotNone(measured["body_fetched_at"])
        self.assertGreaterEqual(measured["detection_to_body_ms"], 0)
        first_fetched_at = measured["body_fetched_at"]
        current = self.db.execute("SELECT * FROM sources WHERE url=?", (new_url,)).fetchone()
        m.save_source_check(self.db, current, {
            "sha256": "c" * 64, "contentType": "text/html", "contentBytes": 40,
            "extractedText": "Official evidence body.", "extractedChars": 23,
        })
        self.assertEqual(m.snapshot(self.db)["events"][0]["body_fetched_at"], first_fetched_at)

    def test_snapshot_validates_event_latency_by_absolute_time(self):
        new_url = "https://nebius.com/newsroom/offset-event"
        m.add_source(self.db, "NBIS", new_url, title="Offset event")
        m.add_release_events(self.db, "NBIS", [new_url])
        row = self.db.execute("SELECT * FROM sources WHERE url=?", (new_url,)).fetchone()
        m.save_source_check(self.db, row, {
            "sha256": "d" * 64, "contentType": "text/html", "contentBytes": 40,
            "extractedText": "Official evidence body.", "extractedChars": 23,
        })
        with self.db:
            self.db.execute(
                "UPDATE release_events SET detected_at=? WHERE url=?",
                ("2026-09-28T02:00:00+02:00", new_url),
            )
            self.db.execute(
                "UPDATE history SET at=? WHERE url=? AND kind='first-fetch'",
                ("2026-09-28T00:05:00+00:00", new_url),
            )
        self.assertEqual(
            m.snapshot(self.db)["events"][0]["detection_to_body_ms"], 300_000
        )

        with self.db:
            self.db.execute(
                "UPDATE release_events SET detected_at='invalid' WHERE url=?",
                (new_url,),
            )
        self.assertIsNone(m.snapshot(self.db)["events"][0]["detection_to_body_ms"])

        with self.db:
            self.db.execute(
                "UPDATE release_events SET detected_at=? WHERE url=?",
                ("2026-08-01T00:00:00+00:00", new_url),
            )
        self.assertIsNone(m.snapshot(self.db)["events"][0]["detection_to_body_ms"])

    def test_conditional_fetch_reuses_cached_body_on_not_modified(self):
        url = m.INDEXES["NBIS"]
        m._FETCH_CACHE[url] = {
            "content": b"cached-index",
            "content_type": "text/html",
            "etag": '"revision-1"',
            "last_modified": "Fri, 19 Sep 2026 00:00:00 GMT",
        }
        original = m.build_opener

        class NotModified:
            def open(self, request, timeout):
                self.request = request
                raise HTTPError(request.full_url, 304, "Not Modified", {}, None)

        opener = NotModified()
        m.build_opener = lambda *_: opener
        try:
            content, content_type = m.fetch(url, "NBIS")
        finally:
            m.build_opener = original
            m._FETCH_CACHE.pop(url, None)
        self.assertEqual((content, content_type), (b"cached-index", "text/html"))
        self.assertEqual(opener.request.headers["If-none-match"], '"revision-1"')

    def test_conditional_article_fetch_treats_cached_304_as_not_modified(self):
        url = URL
        m._FETCH_CACHE[url] = {
            "content": b"cached article must not be re-extracted",
            "content_type": "text/html",
            "etag": None,
            "last_modified": None,
        }
        original = m.build_opener

        class NotModified:
            def open(self, request, timeout):
                self.request = request
                raise HTTPError(
                    request.full_url, 304, "Not Modified",
                    {"ETag": '"persisted-revision-2"'}, None,
                )

        opener = NotModified()
        m.build_opener = lambda *_: opener
        try:
            result = m.fetch(
                url, "NBIS",
                validators={"etag": '"persisted-revision-1"', "last_modified": None},
                include_metadata=True,
            )
        finally:
            m.build_opener = original
            m._FETCH_CACHE.pop(url, None)
        self.assertTrue(result["notModified"])
        self.assertIsNone(result["content"])
        self.assertIsNone(result["contentType"])
        self.assertEqual(result["etag"], '"persisted-revision-2"')
        self.assertEqual(opener.request.headers["If-none-match"], '"persisted-revision-1"')

    def test_forced_unconditional_fetch_ignores_process_cache_validators(self):
        from email.message import Message

        url = "https://www.sec.gov/Archives/edgar/data/1835632/000183563226000001/mrvl-20260922.htm"
        m._FETCH_CACHE[url] = {
            "content": b"old filing", "content_type": "text/html",
            "etag": '"old-cover"', "last_modified": "Mon, 21 Sep 2026 00:00:00 GMT",
        }
        original = m.build_opener

        class Response:
            def __init__(self):
                self.headers = Message()
                self.headers["Content-Type"] = "text/html"

            def __enter__(self):
                return self

            def __exit__(self, *_args):
                return False

            def read(self, _limit):
                return b"<main>Current filing</main>"

        class Opener:
            def open(self, request, timeout):
                self.request = request
                return Response()

        opener = Opener()
        m.build_opener = lambda *_: opener
        try:
            with patch.dict("os.environ", {"RESEARCH_USER_AGENT": "TechPhaseResearch ops@example.com"}):
                result = m.fetch(
                    url, "MRVL", validators={"force_unconditional": True},
                    include_metadata=True,
                )
        finally:
            m.build_opener = original
            m._FETCH_CACHE.pop(url, None)
        self.assertFalse(result["notModified"])
        self.assertNotIn("If-none-match", opener.request.headers)
        self.assertNotIn("If-modified-since", opener.request.headers)

    def test_article_fetch_does_not_retain_full_body_in_process_cache(self):
        from email.message import Message

        original = m.build_opener

        class Response:
            def __init__(self):
                self.headers = Message()
                self.headers["Content-Type"] = "text/html; charset=utf-8"
                self.headers["ETag"] = '"article-revision-3"'

            def __enter__(self):
                return self

            def __exit__(self, *_args):
                return False

            def read(self, _limit):
                return b"<main>Official article body</main>"

        class Opener:
            def open(self, _request, timeout):
                self.timeout = timeout
                return Response()

        opener = Opener()
        m._FETCH_CACHE.pop(URL, None)
        m.build_opener = lambda *_: opener
        try:
            result = m.fetch(URL, "NBIS", include_metadata=True)
        finally:
            m.build_opener = original
        self.assertFalse(result["notModified"])
        self.assertEqual(result["etag"], '"article-revision-3"')
        self.assertNotIn(URL, m._FETCH_CACHE)

    def test_fetch_rejects_machine_detected_verification_page_with_benign_title(self):
        from email.message import Message

        original = m.build_opener

        class Response:
            def __init__(self):
                self.headers = Message()
                self.headers["Content-Type"] = "text/html; charset=utf-8"

            def __enter__(self):
                return self

            def __exit__(self, *_args):
                return False

            def read(self, _limit):
                return (
                    b'<html><head><title>Official Investor Relations</title>'
                    b'<script src="/cdn-cgi/challenge-platform/h/g/orchestrate/'
                    b'chl_page/v1"></script></head><body>Please wait</body></html>'
                )

        class Opener:
            def open(self, _request, timeout):
                self.timeout = timeout
                return Response()

        m.build_opener = lambda *_: Opener()
        try:
            with self.assertRaisesRegex(ValueError, "verification page") as caught:
                m.fetch(URL, "NBIS", include_metadata=True)
        finally:
            m.build_opener = original
        self.assertEqual(m.source_error_code(caught.exception), "verification-page")

    def test_verification_detector_does_not_match_ordinary_article_wording(self):
        body = (
            b"<html><head><title>Security update</title></head><body><main>"
            b"The official release discusses Cloudflare challenge protections "
            b"and CAPTCHA behavior without embedding access-control markup."
            b"</main></body></html>"
        )
        self.assertFalse(m.is_verification_html(body))

    def test_fetch_accepts_only_signature_verified_mislabeled_pdfs(self):
        from email.message import Message

        original = m.build_opener

        class Response:
            def __init__(self, body):
                self.body = body
                self.headers = Message()
                self.headers["Content-Type"] = "application/octet-stream"

            def __enter__(self):
                return self

            def __exit__(self, *_args):
                return False

            def read(self, _limit):
                return self.body

        class Opener:
            def __init__(self, body):
                self.body = body

            def open(self, _request, timeout):
                self.timeout = timeout
                return Response(self.body)

        try:
            m.build_opener = lambda *_: Opener(text_pdf("Official PDF evidence"))
            result = m.fetch(URL, "NBIS", include_metadata=True)
            self.assertEqual(result["contentType"], "application/pdf")
            self.assertTrue(result["content"].startswith(b"%PDF-"))

            m.build_opener = lambda *_: Opener(b"not a pdf")
            with self.assertRaisesRegex(ValueError, "Unsupported content type"):
                m.fetch(URL, "NBIS", include_metadata=True)
        finally:
            m.build_opener = original

    def test_discovery_cache_is_bounded_by_count_and_bytes(self):
        original_entries = m.FETCH_CACHE_MAX_ENTRIES
        original_bytes = m.FETCH_CACHE_MAX_BYTES
        with m._FETCH_CACHE_LOCK:
            original_cache = dict(m._FETCH_CACHE)
            m._FETCH_CACHE.clear()
        m.FETCH_CACHE_MAX_ENTRIES = 2
        m.FETCH_CACHE_MAX_BYTES = 7
        try:
            for suffix, body in (("a", b"111"), ("b", b"222"), ("c", b"333")):
                m.remember_fetch(suffix, {
                    "content": body, "content_type": "text/html",
                    "etag": None, "last_modified": None,
                })
            self.assertEqual(list(m._FETCH_CACHE), ["b", "c"])
            m.remember_fetch("d", {
                "content": b"44444", "content_type": "text/html",
                "etag": None, "last_modified": None,
            })
            self.assertEqual(list(m._FETCH_CACHE), ["d"])
            self.assertEqual(m.fetch_cache_stats(), {
                "entries": 1, "bytes": 5, "maxEntries": 2, "maxBytes": 7,
            })
            self.assertNotIn("content", json.dumps(m.fetch_cache_stats()))
        finally:
            m.FETCH_CACHE_MAX_ENTRIES = original_entries
            m.FETCH_CACHE_MAX_BYTES = original_bytes
            with m._FETCH_CACHE_LOCK:
                m._FETCH_CACHE.clear()
                m._FETCH_CACHE.update(original_cache)

    def test_invalid_request_timeout_uses_the_bounded_default(self):
        url = m.INDEXES["NBIS"]
        m._FETCH_CACHE[url] = {
            "content": b"cached-index", "content_type": "text/html",
            "etag": '"revision-1"', "last_modified": None,
        }
        original = m.build_opener

        class NotModified:
            def open(self, request, timeout):
                self.timeout = timeout
                raise HTTPError(request.full_url, 304, "Not Modified", {}, None)

        opener = NotModified()
        m.build_opener = lambda *_: opener
        try:
            with patch.dict(m.os.environ, {"RESEARCH_REQUEST_TIMEOUT_SECONDS": "invalid"}):
                content, content_type = m.fetch(url, "NBIS")
        finally:
            m.build_opener = original
            m._FETCH_CACHE.pop(url, None)
        self.assertEqual((content, content_type), (b"cached-index", "text/html"))
        self.assertEqual(opener.timeout, 20)
        with patch.dict(m.os.environ, {"RESEARCH_REQUEST_TIMEOUT_SECONDS": "999"}):
            self.assertEqual(
                m.environment_seconds("RESEARCH_REQUEST_TIMEOUT_SECONDS", 20, 1, 20), 20
            )
        with patch.dict(m.os.environ, {"RESEARCH_REQUEST_TIMEOUT_SECONDS": "4"}):
            self.assertEqual(
                m.environment_seconds("RESEARCH_REQUEST_TIMEOUT_SECONDS", 20, 1, 20), 4
            )

    def test_primary_source_uses_issuer_timeout_ceiling(self):
        url = m.INDEXES["DELL"]
        m._FETCH_CACHE[url] = {
            "content": b"<rss><channel/></rss>",
            "content_type": "application/rss+xml",
            "etag": '"revision-1"',
            "last_modified": None,
        }
        original = m.build_opener

        class NotModified:
            def open(self, request, timeout):
                self.timeout = timeout
                raise HTTPError(request.full_url, 304, "Not Modified", {}, None)

        opener = NotModified()
        m.build_opener = lambda *_: opener
        try:
            content, content_type = m.fetch(url, "DELL")
        finally:
            m.build_opener = original
            m._FETCH_CACHE.pop(url, None)
        self.assertEqual(
            (content, content_type),
            (b"<rss><channel/></rss>", "application/rss+xml"),
        )
        self.assertEqual(opener.timeout, 12)

    def test_persisted_validator_survives_restart_and_304_preserves_evidence(self):
        m.save_source_check(self.db, self.row(), {
            "sha256": "d" * 64, "contentType": "text/html", "contentBytes": 40,
            "extractedText": "Persisted official evidence.", "extractedChars": 28,
            "responseEtag": '"article-revision-1"',
            "responseLastModified": "Fri, 19 Sep 2026 00:00:00 GMT",
        })
        before = self.row()
        original_fetch_time = before["fetched_at"]
        original_history = self.db.execute("SELECT count(*) FROM history").fetchone()[0]
        m._FETCH_CACHE.pop(URL, None)
        original = m.build_opener

        class PersistedNotModified:
            def open(self, request, timeout):
                self.request = request
                raise HTTPError(request.full_url, 304, "Not Modified", {}, None)

        opener = PersistedNotModified()
        m.build_opener = lambda *_: opener
        try:
            result = m.collect_source(before)
        finally:
            m.build_opener = original
        self.assertTrue(result["notModified"])
        self.assertEqual(opener.request.headers["If-none-match"], '"article-revision-1"')
        self.assertEqual(
            opener.request.headers["If-modified-since"], "Fri, 19 Sep 2026 00:00:00 GMT"
        )
        saved = m.save_source_check(self.db, before, result)
        after = self.row()
        self.assertEqual(saved["status"], "not-modified")
        self.assertEqual(after["sha256"], "d" * 64)
        self.assertEqual(after["extracted_text"], "Persisted official evidence.")
        self.assertEqual(after["fetched_at"], original_fetch_time)
        self.assertEqual(self.db.execute("SELECT count(*) FROM history").fetchone()[0], original_history)
        self.assertEqual(
            self.db.execute("SELECT count(*) FROM source_revisions").fetchone()[0], 1
        )
        public = m.snapshot(self.db)["sources"][0]
        self.assertNotIn("response_etag", public)
        self.assertNotIn("response_last_modified", public)

    def test_unsafe_http_validators_are_not_reused(self):
        self.assertIsNone(m.http_validator("ok\r\nInjected: value"))
        self.assertIsNone(m.http_validator("x" * 1025))

    def test_external_links_and_redirect_targets_are_blocked(self):
        for url in ["http://nebius.com/newsroom/a", "https://nebius.com.evil.test/a", "https://x:secret@nebius.com/a", "https://nebius.com:8443/a", "https://127.0.0.1/a"]:
            with self.assertRaises(ValueError):
                m.safe_url(url, "NBIS")
        self.assertEqual(
            m.safe_url("https://NEBIUS.com:443/newsroom/a?view=full#section", "NBIS"),
            "https://nebius.com/newsroom/a?view=full",
        )
        parser = m.Links(m.INDEXES["NBIS"], "NBIS")
        parser.feed('<a href="https://other.test/newsroom/x">bad</a><a href="/blog/x">blog</a>')
        self.assertEqual(parser.urls, set())

    def test_equivalent_article_urls_share_one_source_identity(self):
        mixed = m.add_source(
            self.db,
            "NBIS",
            "https://NEBIUS.com:443/newsroom/canonical?utm_source=feed#details",
            title="Canonical release",
        )
        lower = m.add_source(
            self.db,
            "NBIS",
            "https://nebius.com/newsroom/canonical?utm_source=email",
            title="Duplicate release",
        )
        self.assertEqual(mixed, "https://nebius.com/newsroom/canonical")
        self.assertEqual(lower, mixed)
        rows = self.db.execute(
            "SELECT url,title FROM sources WHERE url=?", (mixed,)
        ).fetchall()
        self.assertEqual(len(rows), 1)
        self.assertEqual(rows[0]["title"], "Canonical release")

    def test_canonical_source_identity_audit_counts_legacy_aliases_without_urls(self):
        with self.db:
            for url in (
                "https://NEBIUS.com:443/newsroom/legacy-audit?utm_source=feed",
                "https://nebius.com/newsroom/legacy-audit?utm_source=email",
            ):
                self.db.execute(
                    "INSERT INTO sources(url,ticker,discovered_at) VALUES(?,?,?)",
                    (url, "NBIS", m.now()),
                )

        audit = m.canonical_source_identity_audit(self.db)

        self.assertEqual(audit["canonicalAliasRows"], 2)
        self.assertEqual(audit["canonicalDuplicateGroups"], 1)
        self.assertEqual(audit["canonicalDuplicateRows"], 1)
        self.assertEqual(audit["canonicalInvalidRows"], 0)
        self.assertNotIn("nebius.com", json.dumps(audit))

    def test_restart_retains_history(self):
        self.check()
        self.db.close()
        self.db = m.connect(Path(self.temp.name) / "test.sqlite")
        self.assertIsNotNone(self.row()["sha256"])
        self.assertEqual(self.db.execute("SELECT count(*) FROM history").fetchone()[0], 1)

    def test_snapshot_omits_private_review_fields_and_raw_errors(self):
        self.check()
        m.review(self.db, URL, self.row()["sha256"], "held", "private-editor", "private-reason")
        with self.db:
            self.db.execute("UPDATE sources SET error='private error /local/path' WHERE url=?", (URL,))
        report = m.snapshot(self.db)
        self.assertNotIn("private-", str(report))
        self.assertNotIn("/local/path", str(report))
        self.assertEqual(report["sources"][0]["error"], "fetch-error")
        self.assertEqual(report["history"][0]["kind"], "held")

    def test_snapshot_preserves_only_fixed_sec_exhibit_error(self):
        self.check()
        with self.db:
            self.db.execute("UPDATE sources SET error=? WHERE url=?", ("sec-exhibit-unavailable", URL))
        report = m.snapshot(self.db)
        self.assertEqual(report["sources"][0]["error"], "sec-exhibit-unavailable")
        with self.db:
            self.db.execute(
                "UPDATE sources SET error=? WHERE url=?",
                ("sec-exhibit-unavailable at /private/path?token=secret", URL),
            )
        report = m.snapshot(self.db)
        self.assertEqual(report["sources"][0]["error"], "fetch-error")

    def test_snapshot_export_is_complete_and_leaves_no_temporary_file(self):
        output = Path(self.temp.name) / "public" / "snapshot.json"
        report = m.write_snapshot(self.db, output)
        self.assertTrue(output.exists())
        self.assertFalse(output.with_name(output.name + ".tmp").exists())
        self.assertEqual(report["schemaVersion"], 1)

    def test_micron_corporate_index_finds_ir_links_and_records_origin(self):
        markup = b'<a href="https://investors.micron.com/news/press-release/2026/example/default.aspx">Read</a>'
        result = m.discover(self.db, "MU", lambda *_: (markup, "text/html"))
        self.assertEqual(result["candidates"], 1)
        self.assertEqual(self.db.execute("SELECT index_url FROM discovery_runs").fetchone()[0], m.INDEXES["MU"])

    def test_official_rss_keeps_plain_title_and_rejects_other_hosts(self):
        body = b'''<rss><channel><item><title>Arm &amp; AI</title><link>https://newsroom.arm.com/news/example</link></item><item><link>https://evil.test/news/example</link></item></channel></rss>'''
        result = m.discover(self.db, "ARM", lambda *_: (body, "application/rss+xml"))
        self.assertEqual(result["candidates"], 1)
        row = self.db.execute("SELECT * FROM sources WHERE ticker='ARM'").fetchone()
        self.assertEqual(row["title"], "Arm & AI")
        self.assertIsNone(row["published_on"])
        self.assertEqual(row["status"], "pending")

    def test_automatic_monitor_unions_marvell_rss_and_sec_submissions(self):
        provider = m.PROVIDERS["MRVL"]
        self.assertEqual(provider["format"], "rss")
        self.assertEqual(provider["indexUrl"], "https://investor.marvell.com/news-events/press-releases/rss")
        self.assertEqual(provider["supplementalSources"][0]["format"], "sec-json")
        company_body = b'''<rss><channel><item><title>Marvell AI release</title><link>https://investor.marvell.com/news-events/press-releases/detail/1234/example</link></item></channel></rss>'''
        sec_body = b'''{"cik":1835632,"filings":{"recent":{"form":["8-K"],"accessionNumber":["0001835632-26-000001"],"primaryDocument":["mrvl-20260922.htm"],"primaryDocDescription":["CURRENT REPORT"]}}}'''
        requested = []

        def transport(url, _ticker):
            requested.append(url)
            if url == provider["indexUrl"]:
                return company_body, "text/xml"
            if url == provider["supplementalSources"][0]["url"]:
                return sec_body, "application/json"
            raise AssertionError(f"unexpected URL: {url}")

        result, links = m.collect_discovery("MRVL", transport, automatic=True)
        self.assertEqual(result["status"], "ok")
        self.assertEqual(result["route"], "primary+supplemental")
        self.assertEqual(result["sourceFormat"], "rss+sec-json")
        self.assertEqual(result["sourcesChecked"], 2)
        self.assertEqual(result["sourcesConfigured"], 4)
        self.assertEqual(len(links), 2)
        self.assertIn("Marvell AI release", links.values())
        self.assertEqual(requested, [
            provider["indexUrl"], provider["supplementalSources"][0]["url"],
        ])

    def test_priority_company_feeds_fail_over_to_first_party_release_indexes(self):
        cases = {
            "MRVL": {
                "fallback": "https://www.marvell.com/company/newsroom.html",
                "contentType": "text/html",
                "body": b'<a href="https://www.marvell.com/company/newsroom/marvell-ai-update.html">Marvell AI update</a>',
                "cik": "0001835632",
                "document": "mrvl-20260929.htm",
            },
            "ANET": {
                "fallback": "https://investors.arista.com/rss/pressrelease.aspx",
                "contentType": "application/rss+xml",
                "body": b'''<rss><channel><item><title>Arista AI update</title><link>https://investors.arista.com/Communications/Press-Releases-and-Events/Press-Release-Detail/2026/Arista-AI-Update/default.aspx</link></item></channel></rss>''',
                "cik": "0001596532",
                "document": "anet-20260929.htm",
            },
            "PLTR": {
                "fallback": "https://www.palantir.com/newsroom/press-releases/",
                "contentType": "text/html",
                "body": b'<a href="https://www.palantir.com/newsroom/press-releases/palantir-ai-update/">Palantir AI update</a>',
                "cik": "0001321655",
                "document": "pltr-20260929.htm",
            },
            "VRT": {
                "fallback": "https://investors.vertiv.com/news/",
                "contentType": "text/html",
                "body": b'<a href="https://investors.vertiv.com/news/news-details/2026/Vertiv-AI-Update/default.aspx">Vertiv AI update</a>',
                "cik": "0001674101",
                "document": "vrt-20260929.htm",
            },
        }
        for ticker, case in cases.items():
            with self.subTest(ticker=ticker):
                provider = m.PROVIDERS[ticker]
                sec_source = next(
                    source for source in provider["supplementalSources"]
                    if source["format"] == "sec-json"
                )
                sec_body = json.dumps({
                    "cik": int(case["cik"]),
                    "filings": {"recent": {
                        "form": ["8-K"],
                        "accessionNumber": [
                            f"{case['cik'][:10]}-26-000001",
                        ],
                        "primaryDocument": [case["document"]],
                        "primaryDocDescription": ["CURRENT REPORT"],
                    }},
                }).encode()
                requested = []
                primary_url = m.INDEXES[ticker]

                def transport(url, _ticker):
                    requested.append(url)
                    if url == primary_url:
                        raise TimeoutError("primary unavailable")
                    if url == case["fallback"]:
                        return case["body"], case["contentType"]
                    if url == sec_source["url"]:
                        return sec_body, "application/json"
                    raise AssertionError(f"unexpected URL: {url}")

                result, links = m.collect_discovery(
                    ticker, transport, automatic=True
                )
                self.assertEqual(result["status"], "fallback")
                self.assertEqual(result["route"], "primary+supplemental")
                self.assertEqual(result["sourcesChecked"], 3)
                self.assertEqual(result["sourcesConfigured"], 4)
                self.assertEqual(len(links), 2)
                self.assertEqual(requested, [
                    primary_url, case["fallback"], sec_source["url"],
                ])

    def test_automatic_monitor_unions_credo_company_and_current_report_routes(self):
        provider = m.PROVIDERS["CRDO"]
        company_body = b'''<rss><channel><item><title>Credo AI update</title><link>https://investors.credosemi.com/news-events/news/news-details/2026/Credo-AI-Update/default.aspx</link></item></channel></rss>'''
        sec_body = b'''{"cik":1807794,"filings":{"recent":{"form":["8-K","10-Q"],"accessionNumber":["0001807794-26-000001","0001807794-26-000002"],"primaryDocument":["crdo-20260924.htm","crdo-20260731.htm"],"primaryDocDescription":["CURRENT REPORT","QUARTERLY REPORT"]}}}'''

        def transport(url, _ticker):
            if url == provider["indexUrl"]:
                return company_body, "application/rss+xml"
            if url == provider["supplementalSources"][0]["url"]:
                return sec_body, "application/json"
            raise AssertionError(f"unexpected URL: {url}")

        result, links = m.collect_discovery("CRDO", transport, automatic=True)
        self.assertEqual(result["status"], "ok")
        self.assertEqual(result["route"], "primary+supplemental")
        self.assertEqual(result["sourceFormat"], "rss+sec-json")
        self.assertEqual(len(links), 2)
        self.assertTrue(any("news-details" in url for url in links))
        self.assertTrue(any("/Archives/edgar/data/1807794/" in url for url in links))

    def test_healthy_company_route_is_degraded_when_required_sec_route_fails(self):
        company_body = b'''<rss><channel><item><title>Marvell AI release</title><link>https://investor.marvell.com/news-events/press-releases/detail/1234/example</link></item></channel></rss>'''

        def transport(url, _ticker):
            if url == m.PROVIDERS["MRVL"]["indexUrl"]:
                return company_body, "text/xml"
            raise TimeoutError("SEC unavailable")

        result, links = m.collect_discovery("MRVL", transport, automatic=True)
        self.assertEqual(result["status"], "degraded")
        self.assertEqual(result["route"], "primary")
        self.assertEqual(result["error"], "timeout")
        self.assertEqual(result["sourcesChecked"], 3)
        self.assertEqual(len(links), 1)
        m.save_discovery(self.db, "MRVL", result, links)
        stored = self.db.execute(
            "SELECT status,route FROM discovery_runs ORDER BY id DESC LIMIT 1"
        ).fetchone()
        self.assertEqual(dict(stored), {"status": "degraded", "route": "primary"})

    def test_official_rss_full_text_is_saved_as_timestamped_inline_evidence(self):
        body = b'''<rss xmlns:content="http://purl.org/rss/1.0/modules/content/"><channel><item>
          <title>Marvell expands AI infrastructure connectivity</title>
          <link>https://investor.marvell.com/news-events/press-releases/detail/1234/example</link>
          <pubDate>Tue, 22 Sep 2026 08:30:00 -0400</pubDate>
          <content:encoded><![CDATA[<nav>Feed navigation</nav><p>Marvell announced a verified expansion of its AI infrastructure connectivity portfolio for data center customers.</p><p>The official release describes phased availability, customer qualification requirements, and execution risks through 2027.</p><script>doNotRun()</script>]]></content:encoded>
        </item></channel></rss>'''
        result, links = m.collect_discovery(
            "MRVL", lambda *_: (body, "text/xml")
        )
        self.assertEqual(result["status"], "ok")
        detail = next(iter(links.values()))
        self.assertEqual(detail["publishedOn"], "2026-09-22")
        self.assertEqual(detail["contentType"], "text/xml")
        m.save_discovery(self.db, "MRVL", result, links)
        row = self.db.execute("SELECT * FROM sources WHERE ticker='MRVL'").fetchone()
        self.assertEqual(row["source_mode"], "inline")
        self.assertEqual(row["content_type"], "text/xml")
        self.assertEqual(row["published_on"], "2026-09-22")
        self.assertEqual(row["status"], "pending")
        self.assertIn("phased availability", row["extracted_text"])
        self.assertNotIn("Feed navigation", row["extracted_text"])
        self.assertNotIn("doNotRun", row["extracted_text"])

    def test_inline_feed_evidence_does_not_close_article_host_circuit(self):
        url = "https://investor.marvell.com/news-events/press-releases/detail/1234/example"
        m.add_source(self.db, "MRVL", url)
        row = self.db.execute("SELECT * FROM sources WHERE url=?", (url,)).fetchone()
        m.save_source_error(self.db, row, HTTPError(url, 403, "Forbidden", {}, None))
        self.assertIsNotNone(self.db.execute(
            "SELECT 1 FROM body_host_backoff WHERE host='investor.marvell.com'"
        ).fetchone())

        body = b'''<rss xmlns:content="http://purl.org/rss/1.0/modules/content/"><channel><item>
          <title>Marvell expands AI infrastructure connectivity</title>
          <link>https://investor.marvell.com/news-events/press-releases/detail/1234/example</link>
          <content:encoded><![CDATA[<p>Marvell announced a verified expansion of its AI infrastructure connectivity portfolio for data center customers.</p><p>The official feed describes phased availability, customer qualification requirements, and execution risks through 2027.</p>]]></content:encoded>
        </item></channel></rss>'''
        result, links = m.collect_discovery("MRVL", lambda *_: (body, "text/xml"))
        m.save_discovery(self.db, "MRVL", result, links)

        source = self.db.execute("SELECT * FROM sources WHERE url=?", (url,)).fetchone()
        self.assertEqual(source["source_mode"], "inline")
        self.assertIsNone(source["error"])
        self.assertIsNotNone(source["sha256"])
        self.assertIsNotNone(self.db.execute(
            "SELECT 1 FROM body_host_backoff WHERE host='investor.marvell.com'"
        ).fetchone())

    def test_inline_feed_recovery_resolves_only_stale_ticker_body_incident(self):
        recovered_url = "https://investor.marvell.com/news-events/press-releases/detail/1234/example"
        remaining_url = "https://investor.marvell.com/news-events/press-releases/detail/5678/other"
        for url in (recovered_url, remaining_url):
            m.add_source(self.db, "MRVL", url)
            row = self.db.execute("SELECT * FROM sources WHERE url=?", (url,)).fetchone()
            m.save_source_error(
                self.db, row, HTTPError(url, 403, "Forbidden", {}, None)
            )
        m.record_operational_incident(
            self.db, "body:MRVL", "article-body", "MRVL", "warning", "http-403"
        )

        body = b'''<rss xmlns:content="http://purl.org/rss/1.0/modules/content/"><channel><item>
          <title>Marvell expands AI infrastructure connectivity</title>
          <link>https://investor.marvell.com/news-events/press-releases/detail/1234/example</link>
          <content:encoded><![CDATA[<p>Marvell announced a verified expansion of its AI infrastructure connectivity portfolio for data center customers.</p><p>The official feed describes phased availability, customer qualification requirements, and execution risks through 2027.</p>]]></content:encoded>
        </item></channel></rss>'''
        result, links = m.collect_discovery("MRVL", lambda *_: (body, "text/xml"))
        m.save_discovery(self.db, "MRVL", result, links)
        incident = self.db.execute(
            "SELECT status FROM operational_incidents WHERE incident_key='body:MRVL'"
        ).fetchone()
        self.assertEqual(incident["status"], "open")

        remaining_body = b'''<rss xmlns:content="http://purl.org/rss/1.0/modules/content/"><channel><item>
          <title>Marvell publishes another official infrastructure update</title>
          <link>https://investor.marvell.com/news-events/press-releases/detail/5678/other</link>
          <content:encoded><![CDATA[<p>Marvell published another verified infrastructure update for data center customers.</p><p>The official feed explains product qualification, phased availability, customer dependencies, and execution risks through 2027.</p>]]></content:encoded>
        </item></channel></rss>'''
        result, links = m.collect_discovery(
            "MRVL", lambda *_: (remaining_body, "text/xml")
        )
        m.save_discovery(self.db, "MRVL", result, links)
        incident = self.db.execute(
            "SELECT status FROM operational_incidents WHERE incident_key='body:MRVL'"
        ).fetchone()
        self.assertEqual(incident["status"], "resolved")
        self.assertEqual(self.db.execute(
            "SELECT count(*) FROM incident_events WHERE incident_key='body:MRVL'"
        ).fetchone()[0], 2)

    def test_short_feed_summary_keeps_remote_article_body_fetch_enabled(self):
        body = b'''<rss><channel><item><title>Arista update</title>
          <link>https://www.arista.com/en/company/news/press-release/123-pr-20260919</link>
          <pubDate>not-a-date</pubDate><description>Read the official release.</description>
        </item></channel></rss>'''
        result, links = m.collect_discovery(
            "ANET", lambda *_: (body, "application/rss+xml"), automatic=True
        )
        m.save_discovery(self.db, "ANET", result, links)
        row = self.db.execute("SELECT * FROM sources WHERE ticker='ANET'").fetchone()
        self.assertEqual(row["source_mode"], "remote")
        self.assertIsNone(row["published_on"])
        self.assertIsNone(row["sha256"])
        self.assertEqual(row["status"], "pending")

    def test_atom_full_content_is_accepted_without_executing_markup(self):
        body = b'''<feed xmlns="http://www.w3.org/2005/Atom"><entry>
          <title>Arm official AI platform update</title>
          <link rel="alternate" href="https://newsroom.arm.com/news/example"/>
          <published>2026-09-22T15:45:00Z</published>
          <content type="html">&lt;p&gt;Arm announced an official AI platform update for infrastructure and data center customers.&lt;/p&gt;&lt;p&gt;The release describes phased availability, ecosystem qualification, software dependencies, and execution risks through 2027.&lt;/p&gt;&lt;script&gt;doNotRun()&lt;/script&gt;</content>
        </entry></feed>'''
        result, links = m.collect_discovery(
            "ARM", lambda *_: (body, "application/atom+xml"), automatic=True
        )
        m.save_discovery(self.db, "ARM", result, links)
        row = self.db.execute("SELECT * FROM sources WHERE ticker='ARM'").fetchone()
        self.assertEqual(row["source_mode"], "inline")
        self.assertEqual(row["published_on"], "2026-09-22")
        self.assertIn("ecosystem qualification", row["extracted_text"])
        self.assertNotIn("doNotRun", row["extracted_text"])

    def test_feed_evidence_deduplicates_updates_and_backfills_publication_date(self):
        url = "https://investor.marvell.com/news-events/press-releases/detail/1234/example"
        m.add_source(self.db, "MRVL", url)

        def feed(detail):
            return f'''<rss xmlns:content="http://purl.org/rss/1.0/modules/content/"><channel><item>
              <title>Marvell official update</title><link>{url}</link>
              <pubDate>Tue, 22 Sep 2026 08:30:00 -0400</pubDate>
              <content:encoded><![CDATA[<p>Marvell announced an official AI infrastructure update for data center customers.</p><p>{detail}</p>]]></content:encoded>
            </item></channel></rss>'''.encode()

        first = "Initial availability is planned in phases through 2027, subject to qualification and demand."
        result, links = m.collect_discovery(
            "MRVL", lambda *_: (feed(first), "application/rss+xml"), automatic=True
        )
        m.save_discovery(self.db, "MRVL", result, links)
        row = self.db.execute("SELECT * FROM sources WHERE url=?", (url,)).fetchone()
        original_sha = row["sha256"]
        self.assertEqual(row["published_on"], "2026-09-22")
        m.review(self.db, url, original_sha, "approved", "editor", "Verified official feed")

        m.save_discovery(self.db, "MRVL", result, links)
        row = self.db.execute("SELECT * FROM sources WHERE url=?", (url,)).fetchone()
        self.assertEqual(row["sha256"], original_sha)
        self.assertEqual(row["status"], "approved")

        changed = "Updated availability is planned in phases through 2027, subject to qualification, demand, and final contracts."
        result, links = m.collect_discovery(
            "MRVL", lambda *_: (feed(changed), "application/rss+xml"), automatic=True
        )
        m.save_discovery(self.db, "MRVL", result, links)
        row = self.db.execute("SELECT * FROM sources WHERE url=?", (url,)).fetchone()
        self.assertNotEqual(row["sha256"], original_sha)
        self.assertEqual(row["status"], "pending")
        self.assertIn("Updated availability", row["extracted_text"])

        short_feed = f'''<rss><channel><item><title>Marvell official update</title>
          <link>{url}</link><pubDate>Tue, 22 Sep 2026 08:30:00 -0400</pubDate>
          <description>Read the official release.</description>
        </item></channel></rss>'''.encode()
        result, links = m.collect_discovery(
            "MRVL", lambda *_: (short_feed, "text/xml"), automatic=True
        )
        m.save_discovery(self.db, "MRVL", result, links)
        row = self.db.execute("SELECT * FROM sources WHERE url=?", (url,)).fetchone()
        self.assertEqual(row["source_mode"], "remote")
        self.assertIsNone(row["next_fetch_at"])
        self.assertIn("Updated availability", row["extracted_text"])

    def test_arista_uses_first_party_press_release_rss(self):
        provider = m.PROVIDERS["ANET"]
        self.assertEqual(provider["indexUrl"], "https://www.arista.com/en/company/news/press-release-rss")
        body = b'''<rss><channel><item><title>Arista AI release</title><link>https://www.arista.com/en/company/news/press-release/123-pr-20260919</link></item></channel></rss>'''
        result, links = m.collect_discovery("ANET", lambda *_: (body, "application/xml"))
        self.assertEqual(result["status"], "ok")
        self.assertEqual(list(links.values()), ["Arista AI release"])

    def test_palantir_first_party_sitemap_keeps_only_press_releases(self):
        body = b'''<urlset xmlns="http://www.sitemaps.org/schemas/sitemap/0.9"><url><loc>https://www.palantir.com/newsroom/press-releases/official-release/</loc></url><url><loc>https://www.palantir.com/newsroom/media/not-a-release/</loc></url></urlset>'''
        result, links = m.collect_discovery("PLTR", lambda *_: (body, "application/xml"))
        self.assertEqual(result["status"], "ok")
        self.assertEqual(list(links), ["https://www.palantir.com/newsroom/press-releases/official-release/"])

    def test_vertiv_public_news_endpoint_uses_static_post_and_scoped_links(self):
        source = m.monitoring_sources("VRT")[0]
        self.assertEqual(source["format"], "news-json")
        self.assertEqual(source["requestJson"]["newsType"], "4593")
        body = b'''{"items":[{"displayName":"Vertiv AI release","pageUrl":"/en-us/about/news-and-events/corporate-news/2026/official-release/"},{"displayName":"Outside","pageUrl":"https://evil.test/release"}]}'''
        links = m.news_json_links(body, "VRT", source)
        self.assertEqual(links, {"https://www.vertiv.com/en-us/about/news-and-events/corporate-news/2026/official-release/": "Vertiv AI release"})

    def test_asml_polls_mfn_first_and_reads_nested_json_feed_fields(self):
        # Owner, Oct 12: asml.com refuses the server; MFN carries ASML's own releases.
        source = m.monitoring_sources("ASML", automatic=True)[0]
        self.assertEqual(source["route"], "fallback")
        self.assertTrue(source["url"].startswith("https://mfn.se/all/a/asml-holding.json"))
        body = json.dumps({"items": [
            {"url": "https://mfn.se/one/a/asml-holding/asml-reports-q3-2026-results-ab12cd34",
             "content": {"title": "ASML reports Q3 2026 results", "publish_date": "2026-10-14T05:00:00Z"}},
            {"url": "https://mfn.se/one/a/other-company/unrelated-release",
             "content": {"title": "Other company", "publish_date": "2026-10-14T05:00:00Z"}},
            {"url": "https://evil.test/one/a/asml-holding/x", "content": {"title": "Outside"}},
        ]}).encode()
        self.assertEqual(m.news_json_links(body, "ASML", source), {
            "https://mfn.se/one/a/asml-holding/asml-reports-q3-2026-results-ab12cd34":
                {"title": "ASML reports Q3 2026 results", "publishedOn": "2026-10-14", "publishedAt": "2026-10-14T05:00:00+00:00"}})
        # The article page itself is not readable by our server; the release text comes inline.
        self.assertEqual(source["bodyKey"], "content.html")
        text = "<p>" + "ASML reports its third quarter results with total net sales and net income. " * 4 + "</p>"
        with_body = json.dumps({"items": [{"url": "https://mfn.se/one/a/asml-holding/asml-q3-results-ab12cd34",
            "content": {"title": "ASML Q3", "publish_date": "2026-10-14T05:00:00Z", "html": text}}]}).encode()
        detail = m.news_json_links(with_body, "ASML", source)["https://mfn.se/one/a/asml-holding/asml-q3-results-ab12cd34"]
        self.assertIn("third quarter results", detail["inlineText"])
        self.assertEqual(m.PROVIDERS["ASML"]["pollSeconds"], 30)

    def test_credo_release_body_is_read_from_its_release_file_not_the_blocked_page(self):
        # Owner, Oct 12: investors.credosemi.com refuses the server; the same release is a PDF on Credo's document host.
        page = "https://investors.credosemi.com/news-events/news/news-details/2026/Credo-Completes-Acquisition-of-DustPhotonics/default.aspx"
        self.assertEqual(m.article_url(page, "CRDO"), page)
        self.assertEqual(m.body_mirror_url(page, "CRDO"),
                         "https://s205.q4cdn.com/511065572/files/doc_news/Credo-Completes-Acquisition-of-DustPhotonics-2026.pdf")
        for other in ("https://credosemi.com/news/", "https://investors.credosemi.com/news-events/news/news-details/2026/a/b/default.aspx"):
            self.assertIsNone(m.body_mirror_url(other, "CRDO"))
        self.assertIsNone(m.body_mirror_url(page, "NVDA"))

    def test_broadcom_newsroom_listing_supplies_english_releases_with_their_text(self):
        # Owner, Oct 12: investors.broadcom.com refuses the server and broadcom.com draws its list with script.
        source = m.monitoring_sources("AVGO", automatic=True)[0]
        self.assertEqual(source["route"], "fallback")
        self.assertTrue(source["url"].startswith("https://www.broadcom.com/get-st?"))
        text = "<div class='rte'><p>" + "Broadcom announced a new product for AI networking. " * 8 + "</p></div>"
        body = json.dumps({"records": {"pages": [
            {"title": "Broadcom Introduces Example", "url": "/company/news/product-releases/broadcom-introduces-example",
             "publish_date": "2026-10-14T00:00:00Z", "body": text},
            {"title": "Broadcom stellt Beispiel vor", "url": "/company/news/de/releases/broadcom-stellt-beispiel-vor",
             "publish_date": "2026-10-14T00:00:00Z", "body": text},
            {"title": "Old", "url": "/news/press-release/old-item", "publish_date": "2016-01-01T00:00:00Z", "body": text},
        ]}}).encode()
        links = m.news_json_links(body, "AVGO", source)
        self.assertEqual(list(links), ["https://www.broadcom.com/company/news/product-releases/broadcom-introduces-example"])
        detail = links["https://www.broadcom.com/company/news/product-releases/broadcom-introduces-example"]
        self.assertEqual((detail["title"], detail["publishedOn"]), ("Broadcom Introduces Example", "2026-10-14"))
        self.assertIn("new product for AI networking", detail["inlineText"])
        self.assertNotIn("<p>", detail["inlineText"])

    def test_microsoft_developer_and_xbox_news_are_accepted_but_social_posts_are_not(self):
        # Oct 12: these hosts stay approved because stored rows use them; removing them broke start-up.
        self.assertTrue(m.article_url("https://news.xbox.com/en-us/2026/10/08/introducing-xp/", "MSFT"))
        self.assertTrue(m.article_url("https://developer.microsoft.com/blog/introducing-the-agent-experience/", "MSFT"))
        self.assertIsNone(m.article_url("https://www.linkedin.com/feed/update/urn:li:activity:1/", "MSFT"))

    def test_snapshot_leaves_out_rows_whose_host_is_no_longer_approved_instead_of_raising(self):
        stale = "https://old-host.example.com/news/1"
        self.db.execute("INSERT INTO sources(url,ticker,discovered_at,title) VALUES(?,?,?,?)",
                        (stale, "MSFT", "2026-10-12T05:00:00+00:00", "Old"))
        self.db.execute("INSERT INTO sources(url,ticker,discovered_at,title) VALUES(?,?,?,?)",
                        ("https://news.microsoft.com/source/2026/10/08/example/", "MSFT", "2026-10-12T05:00:00+00:00", "Current"))
        self.db.commit()
        urls = [row["url"] for row in m.snapshot(self.db)["sources"]]
        self.assertNotIn(stale, urls)
        self.assertIn("https://news.microsoft.com/source/2026/10/08/example/", urls)

    def test_vertiv_investor_news_fallback_is_scoped_to_release_details(self):
        sources = m.monitoring_sources("VRT")
        self.assertEqual(sources[1]["route"], "fallback")
        self.assertEqual(sources[1]["url"], "https://investors.vertiv.com/news/")
        body = b'''<a href="/news/news-details/2026/Vertiv-AI-Update/default.aspx">Vertiv AI update</a>
          <a href="/news/">News index</a><a href="https://evil.test/release">Outside</a>'''
        result, links = m.collect_discovery(
            "VRT", lambda url, *_: (
                (_ for _ in ()).throw(TimeoutError("primary unavailable"))
                if url == sources[0]["url"] else (body, "text/html")
            )
        )
        self.assertEqual(result["status"], "fallback")
        self.assertEqual(links, {
            "https://investors.vertiv.com/news/news-details/2026/Vertiv-AI-Update/default.aspx":
                "Vertiv AI update",
        })

    def test_brief_draft_requires_current_exact_evidence_and_cited_numbers(self):
        body = b"<main><p>Capacity will increase in 2027.</p><p>Execution remains subject to demand.</p></main>"
        self.check(body)
        sha = self.row()["sha256"]
        evidence = {"summary": ["Capacity will increase in 2027."], "impact": ["Execution remains subject to demand."]}
        result = m.save_brief_draft(
            self.db, URL, sha,
            "公式発表によると、AI向け容量は2027年に増加する計画です。",
            "mixed", "供給能力の拡大は成長機会ですが、実行時期と需要の確度は引き続き確認が必要です。",
            "medium", evidence,
        )
        self.assertEqual(result["status"], "draft")
        self.assertFalse(result["published"])
        with self.assertRaises(ValueError):
            m.save_brief_draft(
                self.db, URL, sha,
                "公式発表によると、AI向け容量は2028年に増加する計画です。",
                "mixed", "供給能力の拡大は成長機会ですが、実行時期と需要の確度は引き続き確認が必要です。",
                "medium", evidence,
            )

    def test_brief_numbers_must_be_cited_by_the_same_editorial_field(self):
        body = b"<main><p>Capacity will increase.</p><p>Execution remains subject to demand in 2027.</p></main>"
        self.check(body)
        sha = self.row()["sha256"]
        with self.assertRaisesRegex(ValueError, "numeric summary claim"):
            m.save_brief_draft(
                self.db, URL, sha,
                "公式発表によると、AI向け容量は2027年に増加する計画です。",
                "mixed", "実行時期と需要の確度は2027年も引き続き確認が必要です。",
                "medium", {
                    "summary": ["Capacity will increase."],
                    "impact": ["Execution remains subject to demand in 2027."],
                },
            )

    def test_brief_kanji_numbers_must_be_cited_by_the_same_editorial_field(self):
        body = b"<main><p>Capacity will increase.</p><p>Execution remains subject to demand.</p></main>"
        self.check(body)
        sha = self.row()["sha256"]
        with self.assertRaisesRegex(ValueError, "numeric summary claim"):
            m.save_brief_draft(
                self.db, URL, sha,
                "公式発表によると、AI向け容量は二〇二八年に増加する計画です。",
                "mixed", "供給能力の拡大余地がありますが、実行と需要の確認が引き続き必要です。",
                "medium", {
                    "summary": ["Capacity will increase."],
                    "impact": ["Execution remains subject to demand."],
                },
            )

    def test_brief_evidence_shape_is_bounded_before_storage_and_review(self):
        body = b"<main><p>Capacity will increase.</p><p>Execution remains subject to demand.</p></main>"
        self.check(body)
        sha = self.row()["sha256"]
        summary = "公式発表では、AI向けの供給能力を増やす計画が示されています。"
        impact = "供給拡大の余地はありますが、需要と実行状況の確認が引き続き必要です。"
        with self.assertRaisesRegex(ValueError, "one to four text excerpts"):
            m.save_brief_draft(
                self.db, URL, sha, summary, "mixed", impact, "medium", {
                    "summary": ["Capacity will increase."] * 5,
                    "impact": ["Execution remains subject to demand."],
                },
            )
        with self.assertRaisesRegex(ValueError, "must be unique"):
            m.save_brief_draft(
                self.db, URL, sha, summary, "mixed", impact, "medium", {
                    "summary": ["Capacity will increase.", "Capacity will increase."],
                    "impact": ["Execution remains subject to demand."],
                },
            )
        m.save_brief_draft(
            self.db, URL, sha, summary, "mixed", impact, "medium", {
                "summary": ["Capacity will increase."],
                "impact": ["Execution remains subject to demand."],
            },
        )
        for _ in range(4):
            self.db.execute(
                "INSERT INTO brief_evidence(url,field,excerpt) VALUES(?,?,?)",
                (URL, "summary", "Capacity will increase."),
            )
        self.db.commit()
        with self.assertRaisesRegex(ValueError, "missing or invalid"):
            self.review_brief(URL, sha, "approved", "editor", "Evidence reviewed")
        self.assertEqual(
            self.db.execute("SELECT status FROM briefs WHERE url=?", (URL,)).fetchone()[0],
            "draft",
        )

    def test_brief_review_revalidates_both_evidence_fields(self):
        body = b"<main><p>Capacity will increase in 2027.</p><p>Execution remains subject to demand.</p></main>"
        self.check(body)
        sha = self.row()["sha256"]
        m.save_brief_draft(
            self.db, URL, sha,
            "公式発表によると、AI向け容量は2027年に増加する計画です。",
            "mixed", "供給能力の拡大余地がありますが、実行と需要の確認が引き続き必要です。",
            "medium", {
                "summary": ["Capacity will increase in 2027."],
                "impact": ["Execution remains subject to demand."],
            },
        )
        self.db.execute("DELETE FROM brief_evidence WHERE url=? AND field='impact'", (URL,))
        self.db.commit()
        with self.assertRaisesRegex(ValueError, "missing or invalid"):
            self.review_brief(URL, sha, "approved", "editor", "Evidence reviewed")
        self.assertEqual(self.db.execute("SELECT status FROM briefs WHERE url=?", (URL,)).fetchone()[0], "draft")

    def test_brief_review_revalidates_field_specific_numeric_claims(self):
        body = b"<main><p>Capacity will increase.</p><p>Execution remains subject to demand in 2027.</p></main>"
        self.check(body)
        sha = self.row()["sha256"]
        m.save_brief_draft(
            self.db, URL, sha,
            "公式発表によると、AI向け容量を増加させる計画です。",
            "mixed", "実行時期と需要の確度は2027年も引き続き確認が必要です。",
            "medium", {
                "summary": ["Capacity will increase."],
                "impact": ["Execution remains subject to demand in 2027."],
            },
        )
        self.db.execute(
            "UPDATE briefs SET summary_ja=? WHERE url=?",
            ("公式発表によると、AI向け容量は2027年に増加する計画です。", URL),
        )
        self.db.commit()
        with self.assertRaisesRegex(ValueError, "missing or invalid"):
            self.review_brief(URL, sha, "approved", "editor", "Evidence reviewed")
        self.assertEqual(self.db.execute("SELECT status FROM briefs WHERE url=?", (URL,)).fetchone()[0], "draft")

    def test_brief_review_rejects_evidence_modified_after_save(self):
        body = b"<main><p>Capacity will increase.</p><p>Execution remains subject to demand.</p></main>"
        self.check(body)
        sha = self.row()["sha256"]
        m.save_brief_draft(
            self.db, URL, sha,
            "公式発表によると、AI向け容量を増加させる計画です。",
            "mixed", "供給能力の拡大余地がありますが、実行と需要の確認が引き続き必要です。",
            "medium", {
                "summary": ["Capacity will increase."],
                "impact": ["Execution remains subject to demand."],
            },
        )
        self.db.execute(
            "UPDATE brief_evidence SET excerpt=? WHERE url=? AND field='summary'",
            ("Capacity may increase.", URL),
        )
        self.db.commit()
        with self.assertRaisesRegex(ValueError, "missing or invalid"):
            self.review_brief(URL, sha, "approved", "editor", "Evidence reviewed")
        self.assertEqual(self.db.execute("SELECT status FROM briefs WHERE url=?", (URL,)).fetchone()[0], "draft")

    def test_brief_review_rejects_valid_but_unsealed_edit_after_save(self):
        body = b"<main><p>Capacity will increase.</p><p>Execution remains subject to demand.</p></main>"
        self.check(body)
        sha = self.row()["sha256"]
        m.save_brief_draft(
            self.db, URL, sha,
            "公式発表では、AI向けの供給能力を増やす計画が示されています。",
            "mixed", "供給拡大の余地はありますが、需要と実行状況の確認が引き続き必要です。",
            "medium", {
                "summary": ["Capacity will increase."],
                "impact": ["Execution remains subject to demand."],
            },
        )
        self.db.execute(
            "UPDATE briefs SET summary_ja=? WHERE url=?",
            ("公式資料では、AI向け供給能力を拡大する方針が示されています。", URL),
        )
        self.db.commit()
        with self.assertRaisesRegex(ValueError, "missing or invalid"):
            self.review_brief(URL, sha, "approved", "editor", "Evidence reviewed")
        self.assertEqual(self.db.execute("SELECT status FROM briefs WHERE url=?", (URL,)).fetchone()[0], "draft")

    def test_only_human_approved_brief_is_public_without_private_review_data(self):
        body = b"<main><p>Capacity will increase in 2027.</p><p>Execution remains subject to demand.</p></main>"
        self.check(body)
        sha = self.row()["sha256"]
        m.save_brief_draft(
            self.db, URL, sha,
            "公式発表によると、AI向け容量は2027年に増加する計画です。",
            "mixed", "供給能力の拡大は成長機会ですが、実行時期と需要の確度は引き続き確認が必要です。",
            "medium", {"summary": ["Capacity will increase in 2027."], "impact": ["Execution remains subject to demand."]},
        )
        self.assertEqual(m.snapshot(self.db)["briefs"], [])
        self.db.execute(
            "UPDATE briefs SET status='approved',reviewed_at=? WHERE url=?",
            ("2026-09-21T00:00:00+00:00", URL),
        )
        self.db.commit()
        self.assertEqual(m.snapshot(self.db)["briefs"], [])
        self.db.execute(
            "UPDATE briefs SET status='draft',reviewed_at=NULL WHERE url=?", (URL,)
        )
        self.db.commit()
        result = self.review_brief(URL, sha, "approved", "private-editor", "private-review-reason")
        self.assertFalse(result["published"])
        public = m.snapshot(self.db)["briefs"]
        self.assertEqual(len(public), 1)
        self.assertEqual(public[0]["status"], "approved")
        self.assertEqual(public[0]["generation_method"], "human")
        self.assertEqual(public[0]["source_checked_at"], self.row()["checked_at"])
        self.assertNotIn("private-", str(public))
        self.assertEqual(public[0]["evidence"]["summary"], [{
            "text": "Capacity will increase in 2027.", "truncated": False,
        }])
        self.assertEqual(public[0]["evidence"]["impact"], [{
            "text": "Execution remains subject to demand.", "truncated": False,
        }])
        self.assertNotIn("reviewer", str(public))
        self.assertNotIn("review_reason", str(public))

        editorial = m.private_brief_queue(self.db, 5)
        self.assertEqual(len(editorial["items"]), 1)
        self.assertIn("Capacity will increase", editorial["items"][0]["source_text"])
        self.assertEqual(editorial["items"][0]["evidence"]["summary"], ["Capacity will increase in 2027."])
        self.assertTrue(editorial["items"][0]["review_preflight"]["ready"])
        self.assertEqual(editorial["items"][0]["review_preflight"]["blockers"], [])
        self.assertIn(
            "draft-fingerprint-matched",
            editorial["items"][0]["review_preflight"]["checks"],
        )
        self.assertIn(
            "source-check-recent",
            editorial["items"][0]["review_preflight"]["checks"],
        )
        review_history = editorial["items"][0]["review_history"]
        self.assertEqual(len(review_history), 1)
        self.assertEqual(review_history[0]["source_sha256"], sha)
        self.assertEqual(review_history[0]["decision"], "approved")
        self.assertEqual(review_history[0]["reviewed_at"], public[0]["reviewed_at"])
        self.assertEqual(review_history[0]["reviewer"], "private-editor")
        self.assertEqual(review_history[0]["reason"], "private-review-reason")
        self.assertTrue(review_history[0]["current_revision"])
        self.assertTrue(review_history[0]["draft_validation_sha256"])
        self.assertFalse(editorial["items"][0]["source_text_truncated"])
        self.db.execute(
            "UPDATE briefs SET summary_ja=? WHERE url=?",
            ("公式資料では、AI向け容量を拡大する方針が示されています。", URL),
        )
        self.db.commit()
        self.assertEqual(m.snapshot(self.db)["briefs"], [])
        tampered = m.private_brief_queue(self.db, 5)["items"][0]
        self.assertFalse(tampered["review_preflight"]["ready"])
        self.assertEqual(
            tampered["review_preflight"]["blockers"],
            ["draft-fingerprint-mismatch"],
        )

    def test_public_briefs_order_mixed_review_offsets_by_absolute_time(self):
        body = b"<main><p>Capacity will increase.</p><p>Execution remains subject to demand.</p></main>"
        summary = "公式発表では、AI向けの供給能力を増やす計画が示されています。"
        impact = "供給拡大の余地はありますが、需要と実行状況の確認が必要です。"
        evidence = {
            "summary": ["Capacity will increase."],
            "impact": ["Execution remains subject to demand."],
        }

        def approve(url):
            if url != URL:
                m.add_source(self.db, "NBIS", url)
            row = self.db.execute("SELECT * FROM sources WHERE url=?", (url,)).fetchone()
            m.check_source(self.db, row, lambda *_: (body, "text/html"))
            sha = self.db.execute(
                "SELECT sha256 FROM sources WHERE url=?", (url,)
            ).fetchone()[0]
            m.save_brief_draft(
                self.db, url, sha, summary, "mixed", impact, "medium", evidence,
            )
            self.review_brief(url, sha, "approved", "editor", "Evidence reviewed")

        newer_url = "https://nebius.com/newsroom/newer-review"
        approve(URL)
        approve(newer_url)
        timestamps = {
            URL: "2026-09-28T10:00:00+09:00",
            newer_url: "2026-09-28T02:30:00+00:00",
        }
        for url, reviewed_at in timestamps.items():
            self.db.execute(
                "UPDATE briefs SET reviewed_at=? WHERE url=?", (reviewed_at, url)
            )
            self.db.execute(
                "UPDATE brief_review_history SET reviewed_at=? WHERE url=?",
                (reviewed_at, url),
            )
        self.db.commit()

        self.assertEqual(
            [item["url"] for item in m.snapshot(self.db)["briefs"]],
            [newer_url, URL],
        )

    def test_brief_review_rejects_a_draft_changed_after_the_editor_loaded_it(self):
        body = b"<main><p>Capacity will increase.</p><p>Execution remains subject to demand.</p></main>"
        self.check(body)
        sha = self.row()["sha256"]
        evidence = {
            "summary": ["Capacity will increase."],
            "impact": ["Execution remains subject to demand."],
        }
        m.save_brief_draft(
            self.db, URL, sha,
            "公式発表では、AI向けの供給能力を増やす計画が示されています。",
            "mixed", "供給拡大の余地はありますが、需要と実行状況の確認が必要です。",
            "medium", evidence,
        )
        first_validation_sha = m.private_brief_queue(
            self.db, 5
        )["items"][0]["draft_validation_sha256"]
        with self.assertRaisesRegex(ValueError, "draft-revision-mismatch"):
            m.review_brief(
                self.db, URL, sha, "approved", "missing-fingerprint-editor",
                "検証指紋を省略した判断は拒否します", "",
            )
        m.save_brief_draft(
            self.db, URL, sha,
            "公式発表では、AI向け供給能力を拡大する方針が示されています。",
            "mixed", "供給拡大の余地はありますが、需要と実行状況の確認が必要です。",
            "medium", evidence,
        )
        current_validation_sha = m.private_brief_queue(
            self.db, 5
        )["items"][0]["draft_validation_sha256"]
        self.assertNotEqual(first_validation_sha, current_validation_sha)
        with self.assertRaisesRegex(ValueError, "draft-revision-mismatch"):
            self.review_brief(
                URL, sha, "approved", "stale-editor",
                "画面表示時の下書きを確認しました", first_validation_sha,
            )
        self.assertEqual(self.db.execute(
            "SELECT status FROM briefs WHERE url=?", (URL,)
        ).fetchone()[0], "draft")
        self.assertEqual(self.db.execute(
            "SELECT count(*) FROM brief_review_history WHERE url=?", (URL,)
        ).fetchone()[0], 0)
        result = self.review_brief(
            URL, sha, "held", "current-editor",
            "最新版を確認して追加確認に回します", current_validation_sha,
        )
        self.assertEqual(result["status"], "held")

    def test_review_brief_cli_passes_both_ai_verification_acknowledgements(self):
        db_path = self.db.execute("PRAGMA database_list").fetchone()["file"]
        expected_sha = "a" * 64
        validation_sha = "b" * 64
        result = {"url": URL, "status": "approved", "published": False}
        argv = [
            "monitor.py", "--db", db_path, "review-brief", URL, expected_sha,
            "approved", "--validation-sha256", validation_sha,
            "--reviewer", "editor", "--reason", "原文全体と根拠を確認しました",
            "--ai-verification", "--full-source-verification",
        ]
        with patch.object(m.sys, "argv", argv), patch.object(
            m, "review_brief", return_value=result,
        ) as review, patch("builtins.print"):
            self.assertEqual(m.main(), 0)
        review.assert_called_once_with(
            unittest.mock.ANY, URL, expected_sha, "approved", "editor",
            "原文全体と根拠を確認しました", validation_sha, True, True,
        )

    def test_stale_source_check_blocks_review_and_public_preview(self):
        body = b"<main><p>Capacity will increase.</p><p>Execution remains subject to demand.</p></main>"
        self.check(body)
        sha = self.row()["sha256"]
        m.save_brief_draft(
            self.db, URL, sha,
            "公式発表では、AI向けの供給能力を増やす計画が示されています。",
            "mixed", "供給拡大の余地はありますが、需要と実行状況の確認が必要です。",
            "medium", {
                "summary": ["Capacity will increase."],
                "impact": ["Execution remains subject to demand."],
            },
        )
        self.review_brief(URL, sha, "approved", "editor", "Evidence reviewed")
        self.assertEqual(len(m.snapshot(self.db)["briefs"]), 1)

        stale_at = (datetime.now(timezone.utc) - timedelta(hours=9)).isoformat(
            timespec="milliseconds"
        )
        self.db.execute("UPDATE sources SET checked_at=? WHERE url=?", (stale_at, URL))
        self.db.commit()

        item = m.private_brief_queue(self.db, 5)["items"][0]
        self.assertFalse(item["review_preflight"]["ready"])
        self.assertEqual(item["review_preflight"]["blockers"], ["source-check-stale"])
        self.assertEqual(m.snapshot(self.db)["briefs"], [])
        with self.assertRaisesRegex(ValueError, "missing, stale"):
            self.review_brief(URL, sha, "held", "editor", "Refresh required")
        self.assertEqual(
            self.db.execute("SELECT status FROM briefs WHERE url=?", (URL,)).fetchone()[0],
            "approved",
        )

    def test_invalid_source_check_times_fail_closed_without_crashing(self):
        reference = datetime(2026, 9, 27, 10, 0, tzinfo=timezone.utc)

        self.assertFalse(
            m.source_check_is_fresh("0001-01-01T00:00:00+14:00", reference)
        )
        self.assertFalse(
            m.source_check_is_fresh("9999-12-31T23:59:59-14:00", reference)
        )
        self.assertFalse(
            m.source_check_is_fresh(
                "2026-09-27T09:00:00+00:00", datetime(2026, 9, 27, 10, 0)
            )
        )

    def test_public_brief_evidence_is_bounded_and_marks_truncation(self):
        result = m._public_brief_evidence({
            "summary": ["A" * 400, "second", "not-public"],
            "impact": ["B" * 12],
        })
        self.assertEqual(result["summary"], [
            {"text": "A" * 320, "truncated": True},
            {"text": "second", "truncated": False},
        ])
        self.assertEqual(result["impact"], [
            {"text": "B" * 12, "truncated": False},
        ])

    def test_brief_review_history_is_append_only_and_private(self):
        body = b"<main><p>Capacity will increase.</p><p>Execution remains subject to demand.</p></main>"
        self.check(body)
        sha = self.row()["sha256"]
        m.save_brief_draft(
            self.db, URL, sha,
            "公式発表によると、AI向け容量を増加させる計画です。",
            "mixed", "供給能力の拡大余地がありますが、実行と需要の確認が引き続き必要です。",
            "medium", {
                "summary": ["Capacity will increase."],
                "impact": ["Execution remains subject to demand."],
            },
        )
        self.review_brief(URL, sha, "held", "first-editor", "追加確認が必要です")
        self.review_brief(URL, sha, "approved", "second-editor", "原文と根拠を再確認しました")
        history = m.private_brief_queue(self.db, 5)["items"][0]["review_history"]
        self.assertEqual([item["decision"] for item in history], ["approved", "held"])
        self.assertEqual([item["reviewer"] for item in history], ["second-editor", "first-editor"])
        self.assertTrue(all(item["current_revision"] for item in history))
        self.assertTrue(all(item["draft_validation_sha256"] for item in history))
        self.assertNotIn("review_history", m.snapshot(self.db)["briefs"][0])

        m.save_brief_draft(
            self.db, URL, sha,
            "公式資料では、AI向けの供給能力を増やす方針を示しています。",
            "mixed", "供給拡大の余地はありますが、需要と実行状況の継続確認が必要です。",
            "medium", {
                "summary": ["Capacity will increase."],
                "impact": ["Execution remains subject to demand."],
            },
        )
        rewritten_history = m.private_brief_queue(self.db, 5)["items"][0]["review_history"]
        self.assertTrue(all(not item["current_revision"] for item in rewritten_history))
        self.review_brief(URL, sha, "held", "third-editor", "書き直した要約を追加確認します")
        rewritten_history = m.private_brief_queue(self.db, 5)["items"][0]["review_history"]
        self.assertEqual(
            [item["current_revision"] for item in rewritten_history],
            [True, False, False],
        )

        legacy = self.db.execute("""
          INSERT INTO brief_review_history(
            url,source_sha256,draft_validation_sha256,decision,reviewed_at,reviewer,reason
          ) VALUES(?,?,?,?,?,?,?)
        """, (
            URL, sha, None, "held", "2026-09-21T00:00:00+00:00",
            "legacy-editor", "下書き指紋導入前の判断です",
        ))
        legacy_history = m.private_brief_queue(self.db, 5)["items"][0]["review_history"]
        self.assertFalse(legacy_history[0]["current_revision"])
        self.db.execute("DELETE FROM brief_review_history WHERE id=?", (legacy.lastrowid,))
        self.db.commit()

        self.check(b"<main><p>Capacity plan changed.</p></main>")
        stale_history = m.private_brief_queue(self.db, 5)["items"][0]["review_history"]
        self.assertTrue(all(not item["current_revision"] for item in stale_history))
        with self.assertRaises(ValueError):
            self.review_brief(URL, self.row()["sha256"], "held", "bad\nname", "理由を確認します")

    def test_editorial_queue_counts_all_items_and_prioritizes_human_actions(self):
        body = b"<main><p>Capacity will increase in 2027.</p><p>Execution remains subject to demand.</p></main>"
        summary = "公式発表によると、AI向け容量は2027年に増加する計画です。"
        impact = "供給能力の拡大余地がありますが、実行と需要の確認が引き続き必要です。"
        evidence = {
            "summary": ["Capacity will increase in 2027."],
            "impact": ["Execution remains subject to demand."],
        }

        def prepare(url):
            m.add_source(self.db, "NBIS", url)
            row = self.db.execute("SELECT * FROM sources WHERE url=?", (url,)).fetchone()
            m.check_source(self.db, row, lambda *_: (body, "text/html"))
            return self.db.execute("SELECT sha256 FROM sources WHERE url=?", (url,)).fetchone()[0]

        approved_sha = prepare(URL)
        m.save_brief_draft(self.db, URL, approved_sha, summary, "mixed", impact, "medium", evidence)
        self.review_brief(URL, approved_sha, "approved", "editor", "Evidence reviewed")

        draft_url = "https://nebius.com/newsroom/draft-release"
        draft_sha = prepare(draft_url)
        m.save_brief_draft(self.db, draft_url, draft_sha, summary, "mixed", impact, "medium", evidence)

        held_url = "https://nebius.com/newsroom/held-release"
        held_sha = prepare(held_url)
        m.save_brief_draft(self.db, held_url, held_sha, summary, "mixed", impact, "medium", evidence)
        self.review_brief(held_url, held_sha, "held", "editor", "Needs follow-up")

        prepare("https://nebius.com/newsroom/no-draft-release")
        self.db.execute(
            "UPDATE briefs SET validation_sha256=? WHERE url=?",
            ("0" * 64, draft_url),
        )
        self.db.commit()
        queue = m.private_brief_queue(self.db, 2)

        self.assertEqual(queue["counts"], {
            "total": 4, "needs_draft": 1, "awaiting_review": 1, "stale": 0,
            "held": 1, "approved": 1, "rejected": 0,
            "machine_ready": 1, "machine_blocked": 1,
        })
        self.assertEqual([item["brief_status"] for item in queue["items"]], ["draft", "held"])
        self.assertEqual([item["url"] for item in queue["items"]], [draft_url, held_url])
        self.assertFalse(queue["items"][0]["review_preflight"]["ready"])
        self.assertEqual(
            queue["items"][0]["review_preflight"]["blockers"],
            ["draft-fingerprint-mismatch"],
        )
        self.assertTrue(queue["items"][1]["review_preflight"]["ready"])

        ready = m.private_brief_queue(self.db, 50, "ready")
        self.assertEqual(ready["filter"], "ready")
        self.assertEqual(ready["filteredTotal"], 1)
        self.assertEqual([item["url"] for item in ready["items"]], [held_url])

        blocked = m.private_brief_queue(self.db, 50, "blocked")
        self.assertEqual(blocked["filteredTotal"], 1)
        self.assertEqual([item["url"] for item in blocked["items"]], [draft_url])

        needs_draft = m.private_brief_queue(self.db, 50, "needs-draft")
        self.assertEqual(needs_draft["filteredTotal"], 1)
        self.assertEqual(
            [item["url"] for item in needs_draft["items"]],
            ["https://nebius.com/newsroom/no-draft-release"],
        )
        self.assertEqual(needs_draft["counts"], queue["counts"])
        with self.assertRaisesRegex(ValueError, "invalid-review-filter"):
            m.private_brief_queue(self.db, 50, "approved")

    def test_source_change_makes_approved_brief_stale_and_private_again(self):
        body = b"<main><p>Capacity will increase in 2027.</p><p>Execution remains subject to demand.</p></main>"
        self.check(body)
        sha = self.row()["sha256"]
        m.save_brief_draft(
            self.db, URL, sha,
            "公式発表によると、AI向け容量は2027年に増加する計画です。",
            "mixed", "供給能力の拡大は成長機会ですが、実行時期と需要の確度は引き続き確認が必要です。",
            "medium", {"summary": ["Capacity will increase in 2027."], "impact": ["Execution remains subject to demand."]},
        )
        self.review_brief(URL, sha, "approved", "editor", "Evidence reviewed")
        self.check(b"<main><p>Capacity plan changed.</p></main>")
        self.assertEqual(self.db.execute("SELECT status FROM briefs WHERE url=?", (URL,)).fetchone()[0], "stale")
        self.assertEqual(m.snapshot(self.db)["briefs"], [])
        stale = m.private_brief_queue(self.db, 5)["items"][0]
        self.assertFalse(stale["brief_current"])
        self.assertEqual(stale["brief_status"], "stale")
        self.assertFalse(stale["review_preflight"]["ready"])
        self.assertEqual(
            stale["review_preflight"]["blockers"],
            ["source-revision-mismatch"],
        )
        self.assertIsNone(stale["summary_ja"])
        self.assertIsNone(stale["impact_ja"])
        self.assertEqual(stale["evidence"], {"summary": [], "impact": []})
        previous = stale["previous_brief"]
        self.assertEqual(previous["source_sha256"], sha)
        self.assertIn("2027年", previous["summary_ja"])
        self.assertEqual(previous["evidence"]["summary"], ["Capacity will increase in 2027."])
        public = json.dumps(m.snapshot(self.db), ensure_ascii=False)
        self.assertNotIn("previous_brief", public)
        self.assertNotIn(previous["summary_ja"], public)

    def test_tampered_stale_brief_is_not_returned_as_previous_reference(self):
        self.check(b"<main><p>Capacity will increase.</p><p>Execution remains subject to demand.</p></main>")
        sha = self.row()["sha256"]
        m.save_brief_draft(
            self.db, URL, sha,
            "公式発表によると、AI向け容量を増加させる計画です。",
            "mixed", "供給能力の拡大余地がありますが、実行と需要の確認が必要です。",
            "medium", {
                "summary": ["Capacity will increase."],
                "impact": ["Execution remains subject to demand."],
            },
        )
        self.check(b"<main><p>Capacity plan changed.</p></main>")
        self.db.execute(
            "UPDATE briefs SET summary_ja=summary_ja || ' 改変' WHERE url=?", (URL,)
        )
        self.db.commit()

        stale = m.private_brief_queue(self.db, 5)["items"][0]
        self.assertEqual(stale["brief_status"], "stale")
        self.assertIsNone(stale["previous_brief"])

    def test_annual_queue_counts_and_prioritizes_items_needing_human_action(self):
        business = "The company provides accelerated computing systems to enterprise customers."
        risk = "Demand changes and third-party suppliers may adversely affect product delivery."

        def save(ticker, accession, source_sha):
            payload = {
                "id": f"{ticker.lower()}-annual-ja", "ticker": ticker,
                "accessionNumber": accession, "sourceSha256": source_sha,
                "summaryJa": "企業顧客に向けて、アクセラレーテッド・コンピューティング基盤を提供する企業です。",
                "businessModelJa": "企業顧客へ計算基盤を提供し、その対価を収益として受け取ります。",
                "riskPointsJa": [{
                    "text": "需要変動や外部供給企業への依存により、製品供給へ影響する可能性があります。",
                    "evidenceIds": ["risk-1"],
                }],
                "summaryEvidenceIds": ["business-1"],
                "businessModelEvidenceIds": ["business-1"],
                "evidence": [
                    {"id": "business-1", "section": "business", "quote": business},
                    {"id": "risk-1", "section": "risk", "quote": risk},
                ],
                "confidence": "medium", "generationMethod": "human",
                "sourceBusiness": business, "sourceRisks": risk,
            }
            m.save_annual_filing_brief_draft(self.db, payload)
            return payload

        approved = save("NVDA", "0001045810-26-000021", "a" * 64)
        self.review_annual_brief(
            "NVDA", approved["accessionNumber"], approved["sourceSha256"],
            "approved", "editor-one", "SEC原文と根拠を確認しました",
        )
        held = save("MRVL", "0001835632-26-000001", "b" * 64)
        self.review_annual_brief(
            "MRVL", held["accessionNumber"], held["sourceSha256"],
            "held", "editor-two", "追加確認が必要なため保留します",
        )
        invalid = save("ANET", "0001596532-26-000001", "c" * 64)
        self.db.execute("""
          UPDATE annual_filing_briefs SET validation_sha256=?
          WHERE ticker=? AND accession_number=?
        """, ("0" * 64, "ANET", invalid["accessionNumber"]))
        self.db.commit()

        statements = []
        self.db.set_trace_callback(statements.append)
        try:
            queue = m.annual_filing_brief_queue(self.db, 2)
        finally:
            self.db.set_trace_callback(None)
        self.assertEqual(queue["counts"], {
            "total": 3, "draft": 1, "held": 1, "approved": 1,
            "rejected": 0, "integrity_invalid": 1, "actionable": 2,
        })
        self.assertEqual(queue["view"], "all")
        self.assertEqual(queue["filteredTotal"], 3)
        self.assertEqual([item["ticker"] for item in queue["items"]], ["ANET", "MRVL"])
        self.assertFalse(queue["items"][0]["integrityValid"])
        self.assertTrue(queue["items"][1]["integrityValid"])
        self.assertEqual(sum(
            "FROM annual_filing_review_history" in statement
            for statement in statements
        ), 1)

        actionable = m.annual_filing_brief_queue(self.db, 10, "actionable")
        self.assertEqual(actionable["filteredTotal"], 2)
        self.assertEqual([item["ticker"] for item in actionable["items"]], ["ANET", "MRVL"])
        invalid_only = m.annual_filing_brief_queue(self.db, 10, "invalid")
        self.assertEqual([item["ticker"] for item in invalid_only["items"]], ["ANET"])
        approved_only = m.annual_filing_brief_queue(self.db, 10, "approved")
        self.assertEqual([item["ticker"] for item in approved_only["items"]], ["NVDA"])
        self.assertEqual(approved_only["counts"], queue["counts"])
        with self.assertRaisesRegex(ValueError, "invalid-annual-review-filter"):
            m.annual_filing_brief_queue(self.db, 10, "unknown")

    def test_annual_queue_orders_mixed_generation_offsets_by_absolute_time(self):
        business = "The company provides accelerated computing systems to enterprise customers."
        risk = "Demand changes and third-party suppliers may adversely affect product delivery."

        def save(ticker, accession, source_sha):
            m.save_annual_filing_brief_draft(self.db, {
                "id": f"{ticker.lower()}-annual-ja", "ticker": ticker,
                "accessionNumber": accession, "sourceSha256": source_sha,
                "summaryJa": "企業顧客に向けて、計算基盤を提供する企業です。",
                "businessModelJa": "企業顧客へ計算基盤を提供し、その対価を収益として受け取ります。",
                "riskPointsJa": [{
                    "text": "需要変動や外部供給企業への依存により、製品供給へ影響する可能性があります。",
                    "evidenceIds": ["risk-1"],
                }],
                "summaryEvidenceIds": ["business-1"],
                "businessModelEvidenceIds": ["business-1"],
                "evidence": [
                    {"id": "business-1", "section": "business", "quote": business},
                    {"id": "risk-1", "section": "risk", "quote": risk},
                ],
                "confidence": "medium", "generationMethod": "human",
                "sourceBusiness": business, "sourceRisks": risk,
            })

        save("NVDA", "0001045810-26-000021", "a" * 64)
        save("MRVL", "0001835632-26-000001", "b" * 64)
        self.db.execute(
            "UPDATE annual_filing_briefs SET generated_at=? WHERE ticker='NVDA'",
            ("2026-09-28T10:00:00+09:00",),
        )
        self.db.execute(
            "UPDATE annual_filing_briefs SET generated_at=? WHERE ticker='MRVL'",
            ("2026-09-28T02:30:00+00:00",),
        )
        self.db.commit()

        self.assertEqual(
            [item["ticker"] for item in m.annual_filing_brief_queue(self.db)["items"]],
            ["MRVL", "NVDA"],
        )

    def test_annual_filing_brief_requires_exact_evidence_and_human_approval(self):
        business = "NVIDIA designs accelerated computing platforms and software for data centers and other markets."
        risk = "Demand can change rapidly, and dependence on third-party suppliers could disrupt product delivery."
        payload = {
            "id": "nvda-2026-annual-ja", "ticker": "NVDA",
            "accessionNumber": "0001045810-26-000021", "sourceSha256": "a" * 64,
            "summaryJa": "データセンターなどに向けて、計算基盤とソフトウェアを提供する企業です。",
            "businessModelJa": "計算基盤と関連ソフトウェアをデータセンターなどの市場へ提供します。",
            "riskPointsJa": [{
                "text": "需要の急変や第三者サプライヤーへの依存により、製品供給が滞る可能性があります。",
                "evidenceIds": ["risk-1"],
            }],
            "summaryEvidenceIds": ["business-1"],
            "businessModelEvidenceIds": ["business-1"],
            "evidence": [
                {"id": "business-1", "section": "business", "quote": business},
                {"id": "risk-1", "section": "risk", "quote": risk},
            ],
            "confidence": "high", "generationMethod": "human",
            "sourceBusiness": business, "sourceRisks": risk,
        }
        saved = m.save_annual_filing_brief_draft(self.db, payload)
        self.assertEqual(saved["status"], "draft")
        first_validation_sha = m.annual_filing_brief_queue(
            self.db
        )["items"][0]["validationSha256"]
        with self.assertRaisesRegex(ValueError, "annual-review-source-invalid"):
            m.review_annual_filing_brief(
                self.db, "NVDA", payload["accessionNumber"], payload["sourceSha256"],
                "approved", "missing-source-editor", "SEC抜粋なしの判断は拒否します",
                first_validation_sha, "", "",
            )
        reworded_before_review = {
            **payload,
            "summaryJa": "計算基盤とソフトウェアをデータセンターなどへ提供している企業です。",
        }
        m.save_annual_filing_brief_draft(self.db, reworded_before_review)
        current_validation_sha = m.annual_filing_brief_queue(
            self.db
        )["items"][0]["validationSha256"]
        self.assertNotEqual(first_validation_sha, current_validation_sha)
        with self.assertRaisesRegex(ValueError, "annual-draft-revision-mismatch"):
            self.review_annual_brief(
                "NVDA", payload["accessionNumber"], payload["sourceSha256"],
                "approved", "stale-editor", "画面表示時の下書きを確認しました",
                first_validation_sha,
            )
        self.assertEqual(self.db.execute(
            "SELECT status FROM annual_filing_briefs WHERE ticker='NVDA'"
        ).fetchone()[0], "draft")
        self.assertEqual(self.db.execute(
            "SELECT count(*) FROM annual_filing_review_history WHERE ticker='NVDA'"
        ).fetchone()[0], 0)
        m.save_annual_filing_brief_draft(self.db, payload)
        self.assertIsNone(m.approved_annual_filing_brief(
            self.db, "NVDA", payload["accessionNumber"], payload["sourceSha256"]
        ))
        self.db.execute("""
          UPDATE annual_filing_briefs SET status='approved',reviewed_at=?
          WHERE ticker=? AND accession_number=?
        """, ("2026-09-21T00:00:00+00:00", "NVDA", payload["accessionNumber"]))
        self.db.commit()
        self.assertIsNone(m.approved_annual_filing_brief(
            self.db, "NVDA", payload["accessionNumber"], payload["sourceSha256"]
        ))
        self.db.execute("""
          UPDATE annual_filing_briefs SET status='draft',reviewed_at=NULL
          WHERE ticker=? AND accession_number=?
        """, ("NVDA", payload["accessionNumber"]))
        self.db.commit()
        held = self.review_annual_brief(
            "NVDA", payload["accessionNumber"], payload["sourceSha256"],
            "held", "first-editor", "追加確認が必要です",
        )
        self.assertEqual(held["status"], "held")
        self.assertIsNone(m.approved_annual_filing_brief(
            self.db, "NVDA", payload["accessionNumber"], payload["sourceSha256"]
        ))
        reviewed = self.review_annual_brief(
            "NVDA", payload["accessionNumber"], payload["sourceSha256"],
            "approved", "private-editor", "SEC原文と根拠引用を照合済み",
        )
        self.assertEqual(reviewed["status"], "approved")
        public = m.approved_annual_filing_brief(
            self.db, "NVDA", payload["accessionNumber"], payload["sourceSha256"]
        )
        self.assertEqual(public["summaryJa"], payload["summaryJa"])
        self.assertTrue(public["generatedAt"].endswith("Z"))
        self.assertTrue(public["reviewedAt"].endswith("Z"))
        self.assertNotIn("reviewer", public)
        self.assertNotIn("reviewReason", public)
        self.assertNotIn("reviewHistory", public)
        self.db.execute("""
          UPDATE annual_filing_briefs SET summary_ja=?
          WHERE ticker=? AND accession_number=?
        """, ("保存後に改変された日本語要点です。", "NVDA", payload["accessionNumber"]))
        self.db.commit()
        self.assertIsNone(m.approved_annual_filing_brief(
            self.db, "NVDA", payload["accessionNumber"], payload["sourceSha256"]
        ))
        self.db.execute("""
          UPDATE annual_filing_briefs SET summary_ja=?
          WHERE ticker=? AND accession_number=?
        """, (payload["summaryJa"], "NVDA", payload["accessionNumber"]))
        self.db.commit()
        self.assertIsNone(m.approved_annual_filing_brief(
            self.db, "NVDA", payload["accessionNumber"], "b" * 64
        ))
        private = m.annual_filing_brief_queue(self.db)["items"][0]
        self.assertEqual(private["reviewer"], "private-editor")
        self.assertEqual(
            [entry["decision"] for entry in private["reviewHistory"]],
            ["approved", "held"],
        )
        self.assertEqual(
            [entry["reviewer"] for entry in private["reviewHistory"]],
            ["private-editor", "first-editor"],
        )
        self.assertTrue(all(entry["currentRevision"] for entry in private["reviewHistory"]))
        self.assertTrue(all(entry["draftValidationSha256"] for entry in private["reviewHistory"]))

        legacy = self.db.execute("""
          INSERT INTO annual_filing_review_history(
            ticker,accession_number,source_sha256,draft_validation_sha256,
            decision,reviewed_at,reviewer,reason
          ) VALUES(?,?,?,?,?,?,?,?)
        """, (
            "NVDA", payload["accessionNumber"], payload["sourceSha256"], None,
            "held", "2026-09-21T00:00:00+00:00", "legacy-editor",
            "下書き指紋導入前の判断です",
        ))
        legacy_history = m.annual_filing_brief_queue(self.db)["items"][0]["reviewHistory"]
        self.assertFalse(legacy_history[0]["currentRevision"])
        self.db.execute("DELETE FROM annual_filing_review_history WHERE id=?", (legacy.lastrowid,))

        altered = {**payload, "evidence": [
            {"id": "business-1", "section": "business", "quote": "A plausible sentence absent from the filing."},
            payload["evidence"][1],
        ]}
        with self.assertRaisesRegex(ValueError, "annual-evidence-not-in-source"):
            m.save_annual_filing_brief_draft(self.db, altered)

        reworded = {
            **payload,
            "summaryJa": "計算基盤とソフトウェアをデータセンターなどへ提供している企業です。",
        }
        m.save_annual_filing_brief_draft(self.db, reworded)
        history = m.annual_filing_brief_queue(self.db)["items"][0]["reviewHistory"]
        self.assertTrue(all(not entry["currentRevision"] for entry in history))
        self.review_annual_brief(
            "NVDA", payload["accessionNumber"], payload["sourceSha256"],
            "held", "third-editor", "書き直した要点を追加確認します",
        )
        history = m.annual_filing_brief_queue(self.db)["items"][0]["reviewHistory"]
        self.assertEqual([entry["currentRevision"] for entry in history], [True, False, False])

        revised = {**payload, "sourceSha256": "b" * 64}
        m.save_annual_filing_brief_draft(self.db, revised)
        history = m.annual_filing_brief_queue(self.db)["items"][0]["reviewHistory"]
        self.assertTrue(all(not entry["currentRevision"] for entry in history))

    def test_annual_filing_brief_rejects_uncited_numbers(self):
        business = "The company provides accelerated computing systems."
        risk = "Demand and supply conditions may affect results."
        payload = {
            "id": "nvda-annual-ja", "ticker": "NVDA",
            "accessionNumber": "0001045810-26-000021", "sourceSha256": "c" * 64,
            "summaryJa": "同社は計算基盤を提供し、売上高は100億ドルに達しています。",
            "businessModelJa": "企業向けにアクセラレーテッド・コンピューティング基盤を提供します。",
            "riskPointsJa": [{"text": "需要と供給の変動が業績に影響する可能性があります。", "evidenceIds": ["risk-1"]}],
            "summaryEvidenceIds": ["business-1"], "businessModelEvidenceIds": ["business-1"],
            "evidence": [{"id": "business-1", "section": "business", "quote": business},
                         {"id": "risk-1", "section": "risk", "quote": risk}],
            "confidence": "medium", "generationMethod": "human",
            "sourceBusiness": business, "sourceRisks": risk,
        }
        with self.assertRaisesRegex(ValueError, "annual-number-not-grounded"):
            m.save_annual_filing_brief_draft(self.db, payload)

    def test_annual_filing_review_rejects_a_draft_changed_after_validation(self):
        business = "The company provides accelerated computing systems to enterprise customers."
        risk = "Demand changes and third-party suppliers may adversely affect product delivery."
        payload = {
            "id": "nvda-tamper-check-ja", "ticker": "NVDA",
            "accessionNumber": "0001045810-26-000021", "sourceSha256": "e" * 64,
            "summaryJa": "企業顧客に向けて、アクセラレーテッド・コンピューティング基盤を提供する企業です。",
            "businessModelJa": "企業顧客へ計算基盤を提供し、その対価を収益として受け取ります。",
            "riskPointsJa": [{
                "text": "需要変動や外部供給企業への依存により、製品供給へ影響する可能性があります。",
                "evidenceIds": ["risk-1"],
            }],
            "summaryEvidenceIds": ["business-1"],
            "businessModelEvidenceIds": ["business-1"],
            "evidence": [
                {"id": "business-1", "section": "business", "quote": business},
                {"id": "risk-1", "section": "risk", "quote": risk},
            ],
            "confidence": "medium", "generationMethod": "human",
            "sourceBusiness": business, "sourceRisks": risk,
        }
        m.save_annual_filing_brief_draft(self.db, payload)
        self.db.execute("""
          UPDATE annual_filing_briefs SET summary_ja=?
          WHERE ticker=? AND accession_number=?
        """, ("保存後に書き換えられた未検証の日本語要約です。", "NVDA", payload["accessionNumber"]))
        self.db.commit()

        with self.assertRaisesRegex(ValueError, "annual-draft-evidence-invalid"):
            self.review_annual_brief(
                "NVDA", payload["accessionNumber"], payload["sourceSha256"],
                "approved", "private-editor", "SEC原文と根拠引用を照合済み",
            )
        row = self.db.execute("""
          SELECT status FROM annual_filing_briefs
          WHERE ticker=? AND accession_number=?
        """, ("NVDA", payload["accessionNumber"])).fetchone()
        self.assertEqual(row["status"], "draft")
        self.assertEqual(self.db.execute(
            "SELECT count(*) FROM annual_filing_review_history"
        ).fetchone()[0], 0)

    def test_annual_filing_brief_preserves_multiple_risks_and_evidence_links(self):
        business = "The company develops computing systems and software for enterprise customers."
        demand = "Customer demand can change rapidly and may adversely affect operating results."
        supply = "The company depends on third-party suppliers for critical components."
        security = "Cybersecurity incidents could interrupt services and harm the company reputation."
        payload = {
            "id": "nvda-multi-risk-ja", "ticker": "NVDA",
            "accessionNumber": "0001045810-26-000021", "sourceSha256": "d" * 64,
            "summaryJa": "企業向けに計算システムとソフトウェアを開発する企業です。",
            "businessModelJa": "企業顧客へ計算システムと関連ソフトウェアを提供します。",
            "riskPointsJa": [
                {"text": "顧客需要の急変により、業績へ悪影響が及ぶ可能性があります。", "evidenceIds": ["risk-1-1"]},
                {"text": "重要部品の外部調達とサイバー攻撃により、事業が中断する可能性があります。", "evidenceIds": ["risk-2-1", "risk-2-2"]},
            ],
            "summaryEvidenceIds": ["business-1"], "businessModelEvidenceIds": ["business-1"],
            "evidence": [
                {"id": "business-1", "section": "business", "quote": business},
                {"id": "risk-1-1", "section": "risk", "quote": demand},
                {"id": "risk-2-1", "section": "risk", "quote": supply},
                {"id": "risk-2-2", "section": "risk", "quote": security},
            ],
            "confidence": "high", "generationMethod": "human",
            "sourceBusiness": business, "sourceRisks": "\n".join([demand, supply, security]),
        }
        saved = m.save_annual_filing_brief_draft(self.db, payload)
        self.review_annual_brief(
            "NVDA", payload["accessionNumber"], payload["sourceSha256"],
            "approved", "private-editor", "複数のSEC原文引用を照合済み",
        )
        public = m.approved_annual_filing_brief(
            self.db, "NVDA", payload["accessionNumber"], payload["sourceSha256"]
        )
        self.assertEqual(saved["status"], "draft")
        self.assertEqual(len(public["riskPointsJa"]), 2)
        self.assertEqual(public["riskPointsJa"][1]["evidenceIds"], ["risk-2-1", "risk-2-2"])
        self.assertEqual(len(public["evidence"]), 4)

    def test_atom_links_supported_and_entity_declarations_rejected(self):
        body = b'''<feed xmlns="http://www.w3.org/2005/Atom"><entry><title>AI</title><link href="https://newsroom.arm.com/news/ai"/></entry></feed>'''
        self.assertEqual(len(m.feed_links(body, "ARM")), 1)
        with self.assertRaises(ValueError):
            m.feed_links(b'<!DOCTYPE rss [<!ENTITY x "bad">]><rss/>', "ARM")

    def test_bad_feed_fails_without_creating_false_candidates(self):
        count = self.db.execute("SELECT count(*) FROM sources").fetchone()[0]
        result = m.discover(self.db, "ARM", lambda *_: (b"<rss>broken", "application/rss+xml"))
        self.assertEqual(result["status"], "degraded")
        self.assertEqual(self.db.execute("SELECT count(*) FROM sources").fetchone()[0], count)

    def test_all_registered_sources_are_scoped_to_their_official_hosts(self):
        self.assertEqual(len(m.PROVIDERS), 65)  # Dec 18: 50 and the 11 Research Note-only companies; Dec 19: Anthropic, OpenAI, FRB, Treasury
        for ticker, p in m.PROVIDERS.items():
            self.assertEqual(m.safe_url(p["indexUrl"], ticker), p["indexUrl"])
            if p.get("monitorUrl"):
                self.assertEqual(m.safe_url(p["monitorUrl"], ticker), p["monitorUrl"])
            if p.get("monitorUrl"):
                self.assertEqual(m.safe_url(p["monitorUrl"], ticker), p["monitorUrl"])
            for source in p.get("fallbackSources", []):
                self.assertEqual(m.safe_url(source["url"], ticker), source["url"])
                self.assertIn(source["format"], {"html", "rss", "sec-json", "sitemap", "news-json", "twse-material-json"})
            for source in p.get("supplementalSources", []):
                self.assertEqual(m.safe_url(source["url"], ticker), source["url"])
                self.assertIn(source["format"], {"html", "rss", "sec-json", "sitemap", "news-json"})
            for rule in p["articleRules"]:
                self.assertIn(rule["host"], m.HOSTS[ticker])
                self.assertIsNotNone(m.re.compile(rule["pattern"]))

        dell_rss = m.monitoring_sources("DELL")[0]
        self.assertEqual(dell_rss["route"], "primary")
        self.assertEqual(dell_rss["format"], "rss")
        self.assertEqual(
            dell_rss["url"],
            "https://investors.delltechnologies.com/news-events/press-releases/rss",
        )
        self.assertEqual(m.PROVIDERS["DELL"]["requestTimeoutSeconds"], 12)
        avgo_rss = m.monitoring_sources("AVGO")[0]
        self.assertEqual(avgo_rss["route"], "primary")
        self.assertEqual(avgo_rss["format"], "rss")
        self.assertEqual(
            avgo_rss["url"],
            "https://investors.broadcom.com/rss/news-releases.xml",
        )
        self.assertEqual(m.PROVIDERS["AVGO"]["requestTimeoutSeconds"], 12)
        self.assertEqual(m.PROVIDERS["SNDK"]["requestTimeoutSeconds"], 8)
        feed = b'''<rss><channel><item><title>Dell AI systems update</title><link>https://investors.delltechnologies.com/news-releases/news-release-details/dell-ai-systems-update</link></item></channel></rss>'''
        self.assertEqual(
            len(m.feed_links(feed, "DELL")),
            1,
        )
        avgo_feed = b'''<rss><channel><item><title>Broadcom AI release</title><link>https://investors.broadcom.com/news-releases/news-release-details/broadcom-ai-release</link></item></channel></rss>'''
        self.assertEqual(len(m.feed_links(avgo_feed, "AVGO")), 1)

    def test_us_issuer_coverage_has_sec_filing_backup(self):
        # EDGAR is an independent, no-cost first-party disclosure route. SKHY
        # became an SEC filer with its Nasdaq ADR listing (CIK 0002120882, Form
        # 6-K); its newsroom's terms forbid automated access, so EDGAR is now
        # its only monitored route for results.
        self.assertEqual(len(m.PROVIDERS), 65)  # Dec 18: 50 and the 11 Research Note-only companies; Dec 19: Anthropic, OpenAI, FRB, Treasury
        # Dec 19: OpenAI is not listed and files nothing with the SEC; its own news feed is its only route (Research Note only).
        # The Federal Reserve and the Treasury (market-wide Research Note sources) are read from their own official sites.
        self.assertEqual(
            {ticker for ticker in m.PROVIDERS if not any(
                source.get("format") == "sec-json"
                for source in m.monitoring_sources(ticker)
            )},
            {"OPENAI", "MACRO-FED", "MACRO-UST"},
        )
        for ticker, provider in m.PROVIDERS.items():
            sec_sources = [
                source for source in m.monitoring_sources(ticker)
                if source.get("format") == "sec-json"
            ]
            for source in sec_sources:
                cik = source["cik"]
                self.assertRegex(cik, r"^\d{10}$")
                self.assertEqual(
                    source["url"], f"https://data.sec.gov/submissions/CIK{cik}.json"
                )
                self.assertIn("data.sec.gov", provider["allowedHosts"])
                self.assertIn("www.sec.gov", provider["allowedHosts"])
                self.assertTrue(any(
                    rule["host"] == "www.sec.gov"
                    and rule["pattern"] == f"^/Archives/edgar/data/{int(cik)}/.+"
                    for rule in provider["articleRules"]
                ))

    def test_credo_sec_route_tracks_the_issuer_current_report_form(self):
        provider = m.PROVIDERS["CRDO"]
        sources = provider["supplementalSources"]
        submissions = next(source for source in sources if source["format"] == "sec-json")
        atom = next(source for source in sources if source["format"] == "rss")

        self.assertEqual(submissions["forms"], ["8-K"])
        self.assertEqual(submissions["label"], "SEC submissions 8-K")
        self.assertIn("type=8-K", atom["url"])
        self.assertEqual(atom["label"], "SEC 8-K")


if __name__ == "__main__":
    unittest.main()
