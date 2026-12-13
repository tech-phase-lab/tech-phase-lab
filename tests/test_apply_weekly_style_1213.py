"""The wording fix of Dec 13 (names without brackets) changes only the exact old phrases, keeps the English edition attached, and runs once."""
import contextlib
import io
import json
import sqlite3
import sys
import tempfile
import unittest
from pathlib import Path

sys.path.insert(0, str(Path(__file__).resolve().parents[1] / 'scripts' / 'research'))
import apply_weekly_style_1213 as style  # noqa: E402
import weekly_issues  # noqa: E402


def issue():
    return {"date": "2026-12-12", "headline": "ナスダック100連動ETF（QQQ）が週間2.2%安", "lead": "今週はナスダック100連動ETF（QQQ）は2.2%下落しました。",
            "parts": [{"type": "numbers", "heading": "今週の指数", "section": "market", "note": "",
                       "cards": [{"label": "半導体ETF（SMH）", "value": 300.0, "previous": 310.0, "outlook": None, "unit": "ドル", "outlookUnit": "",
                                  "range": "12/4→12/11の終値", "delta": "pct", "digits": 2}]},
                      {"type": "text", "heading": "市場", "section": "market", "body": "半導体ETF（SMH）と半導体ETF（SOXX）が下げ、米PPI(生産者物価指数)は予想を上回りました。"},
                      {"type": "schedule", "heading": "次の週の予定", "section": "schedule",
                       "items": [{"date": "2026-12-16", "name": "米国PPI（生産者物価指数）", "comment": "", "at": "2026-12-15T13:30:00Z"}]}],
            "sources": [{"title": "米CPI(消費者物価指数)(2026-12-10)", "url": "https://example.com/cpi"}]}


EN = {"date": "2026-12-12", "headline": "Nasdaq-100 ETF (QQQ) down 2.2% for the week", "lead": "The Nasdaq-100 ETF (QQQ) fell 2.2% this week.",
      "parts": [{"type": "numbers", "heading": "This week's indexes", "section": "market", "note": "",
                 "cards": [{"label": "Semiconductor ETF (SMH)", "value": 300.0, "previous": 310.0, "outlook": None, "unit": "USD", "outlookUnit": "",
                            "range": "Closes Dec 4 → Dec 11", "delta": "pct", "digits": 2}]},
                {"type": "text", "heading": "Market", "section": "market", "body": "SMH and SOXX fell, and U.S. PPI (Producer Price Index) beat forecasts."},
                {"type": "schedule", "heading": "Next week", "section": "schedule",
                 "items": [{"date": "2026-12-16", "name": "U.S. Producer Price Index (PPI)", "comment": "", "at": "2026-12-15T13:30:00Z"}]}],
      "sources": [{"title": "U.S. Consumer Price Index (2026-12-10)", "url": "https://example.com/cpi"}], "kept": [], "model": "m"}


class Style(unittest.TestCase):
    def setUp(self):
        self.dir = tempfile.TemporaryDirectory()
        self.path = str(Path(self.dir.name) / 'automatic.sqlite')
        db = weekly_issues.connect(self.path)
        value = issue()
        db.execute("""INSERT INTO weekly_issues(id,number,status,date,headline,lead,parts,sources,notes,created_at,updated_at,en,en_source,en_state)
          VALUES('w3',3,'published',?,?,?,?,?,'[]','now','now',?,?,'done')""",
                   (value["date"], value["headline"], value["lead"], json.dumps(value["parts"], ensure_ascii=False),
                    json.dumps(value["sources"], ensure_ascii=False), json.dumps(EN, ensure_ascii=False), weekly_issues.fingerprint(value)))
        db.commit()
        db.close()

    def tearDown(self):
        self.dir.cleanup()

    def row(self):
        db = sqlite3.connect(self.path)
        db.row_factory = sqlite3.Row
        try:
            return db.execute("SELECT * FROM weekly_issues WHERE id='w3'").fetchone()
        finally:
            db.close()

    def run_style(self, *args):
        out = io.StringIO()
        with contextlib.redirect_stdout(out):
            style.main([*args, '--db', self.path])
        return out.getvalue()

    def test_dry_run_prints_each_change_and_writes_nothing(self):
        before = dict(self.row())
        out = self.run_style('--dry-run')
        self.assertIn('ja:headline\t"ナスダック100連動ETF（QQQ）が週間2.2%安"  ->  "NASDAQ100に連動するQQQが週間2.2%安"', out)
        self.assertIn('en:lead\t"The Nasdaq-100 ETF (QQQ) fell 2.2% this week."  ->  "The Nasdaq-100 ETF QQQ fell 2.2% this week."', out)
        self.assertEqual(dict(self.row()), before)

    def test_apply_changes_only_the_bracketed_names_and_keeps_the_english_attached(self):
        self.assertIn('APPLIED', self.run_style('--apply'))
        row = self.row()
        parts, en = json.loads(row["parts"]), json.loads(row["en"])
        self.assertEqual(row["lead"], "今週はNASDAQ100に連動するQQQは2.2%下落しました。")
        self.assertEqual(parts[0]["cards"][0]["label"], "半導体ETFのSMH")
        self.assertEqual(parts[0]["cards"][0]["range"], "12/4→12/11の終値")
        self.assertEqual(parts[1]["body"], "半導体ETFのSMHと半導体ETFのSOXXが下げ、米国PPIは予想を上回りました。")
        self.assertEqual(parts[2]["items"][0], {"date": "2026-12-16", "name": "米国PPI", "comment": "", "at": "2026-12-15T13:30:00Z"})
        self.assertEqual(json.loads(row["sources"])[0]["title"], "米国CPI(2026-12-10)")
        self.assertEqual(en["parts"][0]["cards"][0]["label"], "Semiconductor ETF SMH")
        self.assertEqual(en["parts"][1]["body"], "SMH and SOXX fell, and U.S. PPI beat forecasts.")
        self.assertEqual(en["parts"][2]["items"][0]["name"], "U.S. PPI")
        self.assertEqual(en["sources"][0]["title"], "U.S. Consumer Price Index (2026-12-10)", "English without the pattern is left as it is")
        self.assertIsNotNone(weekly_issues.english_edition(row), "the English stays attached to the corrected Japanese")
        self.assertIn('nothing to change', self.run_style('--apply'))

    def test_a_stale_english_edition_is_left_stale(self):
        db = sqlite3.connect(self.path)
        db.execute("UPDATE weekly_issues SET en_source='old'")
        db.commit()
        db.close()
        self.run_style('--apply')
        self.assertEqual(self.row()["en_source"], 'old')

    def test_env_hook(self):
        lines = []
        self.assertIsNone(style.run_from_env(self.path, {}, log=lines.append))
        self.assertEqual(lines, [])
        changes = style.run_from_env(self.path, {style.ENV: 'dry-run'}, log=lines.append)
        self.assertTrue(changes)
        self.assertEqual(json.loads(lines[-1])["would_change"], len(changes))
        style.run_from_env(self.path, {style.ENV: 'apply'}, log=lines.append)
        self.assertEqual(json.loads(lines[-1])["changed"], len(changes))
        import service
        self.assertIsNone(service.start_weekly_style(self.path, {}))
        thread = service.start_weekly_style(self.path, {style.ENV: 'dry-run'})
        thread.join(30)
        self.assertFalse(thread.is_alive())
        self.assertIn('    start_weekly_fixes(db_path)\n    start_weekly_style(db_path)\n', Path(service.__file__).read_text(encoding='utf-8'))


if __name__ == '__main__':
    unittest.main()
