"""The reviewed 週刊 Tech Phase PRO fixes of Dec 12-13 (P02, P17, P03): only rows still holding the old values change, the English edition
stays attached, and the generator can no longer print an open bitcoin bar as a close or show a Japan date to English readers."""
import contextlib
import io
import json
import sqlite3
import sys
import tempfile
import unittest
from datetime import date, datetime, timedelta, timezone
from pathlib import Path

sys.path.insert(0, str(Path(__file__).resolve().parents[1] / 'scripts' / 'research'))
import apply_weekly_fixes_1213 as fixes  # noqa: E402
import weekly_generator  # noqa: E402
import weekly_issues  # noqa: E402
import weekly_market  # noqa: E402
import weekly_translate  # noqa: E402

JST = timezone(timedelta(hours=9))


def card(label, value, previous, rng):
    return {"label": label, "value": value, "previous": previous, "outlook": None, "unit": "ドル", "outlookUnit": "", "range": rng, "delta": "pct", "digits": 2}


def issue_1():
    return {"date": "2026-11-28", "headline": "QQQが週間7.0%高", "lead": "今週はナスダック100が上昇しました。",
            "parts": [{"type": "numbers", "heading": "今週の指数と金・銀・BTC", "section": "market", "note": "",
                       "cards": [card("ナスダック100連動ETF（QQQ）", 600.5, 561.2, "11/20→11/27の終値"), card("BTC", 59737.25, 58951.51, "11/20→11/27の終値")]},
                      {"type": "moves", "heading": "今週の値動き", "section": "market", "unit": "%", "note": "",
                       "bars": [{"label": "ナスダック100", "value": 7.0, "group": "index"}, {"label": "銀", "value": 1.3, "group": "asset"},
                                {"label": "BTC", "value": 1.3, "group": "asset"}]},
                      {"type": "text", "heading": "市場", "section": "market",
                       "body": "銀は週間で1.3%上昇。BTCは週間で1.3%上昇し、11/27終値は59,737.25ドル。金は11.3%上昇。"}],
            "sources": [{"title": "Twelve Data の日足終値", "url": "https://twelvedata.com/"}]}


def issue_2():
    return {"date": "2026-12-05", "headline": "BTCが急落", "lead": "今週はBTCが下げました。",
            "parts": [{"type": "numbers", "heading": "今週の指数と金・銀・BTC", "section": "market", "note": "",
                       "cards": [card("ナスダック100連動ETF（QQQ）", 590.0, 600.5, "11/27→12/4の終値"), card("BTC", 46018.56, 59923.1, "2022年6月以来の下落率")]},
                      {"type": "moves", "heading": "今週の値動き", "section": "market", "unit": "%", "note": "",
                       "bars": [{"label": "ナスダック100", "value": -1.7, "group": "index"}, {"label": "BTC", "value": -23.2, "group": "asset"}]},
                      {"type": "schedule", "heading": "次の週の予定", "section": "schedule",
                       "items": [{"date": "2026-12-10", "name": "Broadcom 決算（米国市場終了後）", "comment": ""},
                                 {"date": "2026-12-10", "name": "米国CPI（消費者物価指数）", "comment": ""},
                                 {"date": "2026-12-11", "name": "オーナーが書き換えた予定", "comment": ""}]}],
            "sources": [{"title": "Twelve Data の日足終値", "url": "https://twelvedata.com/"}]}


def issue_3():
    return {"date": "2026-12-12", "headline": "BTCが反発", "lead": "今週はBTCが戻しました。",
            "parts": [{"type": "numbers", "heading": "今週の指数と金・銀・BTC", "section": "market", "note": "",
                       "cards": [card("BTC", 46778.48, 45500.0, "12/4→12/11の終値")]},
                      {"type": "moves", "heading": "今週の値動き", "section": "market", "unit": "%", "note": "",
                       "bars": [{"label": "BTC", "value": 2.8, "group": "asset"}]},
                      {"type": "text", "heading": "市場", "section": "market", "body": "BTCは週間で2.8%上昇し、46,778.48ドルで終えました。"}],
            "sources": [{"title": "Twelve Data の日足終値", "url": "https://twelvedata.com/"}]}


def english_of(issue, texts):
    """A stored English edition as weekly_translate makes it: the parts copied (money restated in K USD), then the English texts."""
    edition, _ = weekly_translate.build(issue, {})
    for path, text in texts.items():
        weekly_translate._put(edition, path, text)
    return edition


EN_1 = {"headline": "QQQ rose 7.0% this week", "lead": "The Nasdaq 100 rose this week.", "p0.heading": "Indexes, gold, silver and BTC",
        "p0.cards0.label": "Nasdaq 100 ETF (QQQ)", "p0.cards0.range": "Closes Nov 20 → Nov 27", "p0.cards1.range": "Closes Nov 20 → Nov 27",
        "p1.heading": "This week's moves", "p1.bars0.label": "Nasdaq 100", "p1.bars1.label": "Silver", "p2.heading": "Market",
        "p2.body": "Silver rose 1.3% for the week. BTC rose 1.3% for the week, closing at $59,737.25 on Nov 27. Gold rose 11.3%.",
        "s0.title": "Twelve Data daily closes"}
EN_2 = {"headline": "BTC plunges", "lead": "BTC fell this week.", "p0.heading": "Indexes, gold, silver and BTC", "p0.cards0.label": "Nasdaq 100 ETF (QQQ)",
        "p0.cards0.range": "Closes Nov 27 → Dec 4", "p0.cards1.range": "Decline since June 2022", "p1.heading": "This week's moves",
        "p1.bars0.label": "Nasdaq 100", "p2.heading": "Next week",
        "p2.items0.name": "Broadcom earnings (after U.S. market close)", "p2.items1.name": "U.S. CPI", "p2.items2.name": "An owner's own item",
        "s0.title": "Twelve Data daily closes"}
EN_3 = {"headline": "BTC rebounds", "lead": "BTC recovered this week.", "p0.heading": "Indexes, gold, silver and BTC", "p0.cards0.range": "Closes Dec 4 → Dec 11",
        "p1.heading": "This week's moves", "p2.heading": "Market", "p2.body": "Bitcoin rose 2.8% for the week to about $46.78K (46.8K).",
        "s0.title": "Twelve Data daily closes"}
NOTES_2 = ["【検証】BTC/USD 週間-23.2% = 2026-12-04終値 46,018.56 ÷ 2026-11-27終値 59,923.10 − 1。出典: Twelve Data の日足終値"]
NOTES_1 = ["【検証】BTC/USD 週間+1.3% = 2026-11-27終値 59,737.25 ÷ 2026-11-20終値 58,951.51 − 1。出典: Twelve Data の日足終値"]


class Fixes(unittest.TestCase):
    def setUp(self):
        self.dir = tempfile.TemporaryDirectory()
        self.path = str(Path(self.dir.name) / 'automatic.sqlite')
        db = weekly_issues.connect(self.path)
        for row_id, number, issue, texts, notes in (("w1", 1, issue_1(), EN_1, NOTES_1), ("w2", 2, issue_2(), EN_2, NOTES_2), ("w3", 3, issue_3(), EN_3, [])):
            db.execute("""INSERT INTO weekly_issues(id,number,status,date,headline,lead,parts,sources,notes,created_at,updated_at,en,en_source,en_state)
              VALUES(?,?,'published',?,?,?,?,?,?,'now','now',?,?,'done')""",
                       (row_id, number, issue["date"], issue["headline"], issue["lead"], json.dumps(issue["parts"], ensure_ascii=False),
                        json.dumps(issue["sources"], ensure_ascii=False), json.dumps(notes, ensure_ascii=False),
                        json.dumps(english_of(issue, texts), ensure_ascii=False), weekly_issues.fingerprint(issue)))
        db.commit()
        db.close()

    def tearDown(self):
        self.dir.cleanup()

    def row(self, row_id):
        db = sqlite3.connect(self.path)
        db.row_factory = sqlite3.Row
        try:
            return db.execute("SELECT * FROM weekly_issues WHERE id=?", (row_id,)).fetchone()
        finally:
            db.close()

    def run_fixes(self, *args):
        out = io.StringIO()
        with contextlib.redirect_stdout(out):
            fixes.main([*args, '--db', self.path])
        return out.getvalue()

    def test_dry_run_prints_every_change_and_writes_nothing(self):
        before = dict(self.row("w1"))
        out = self.run_fixes('--dry-run')
        self.assertIn('DRY RUN', out)
        self.assertIn('ja:parts[0].cards[1].value\t59737.25  ->  59923.1', out)
        self.assertIn('ja:parts[1].bars[2].value\t1.3  ->  1.6', out)
        self.assertIn('en:parts[0].cards[1].range\t"Decline since June 2022"  ->  "Largest weekly drop since June 2022"', out)
        self.assertIn('"2026-12-09T21:00:00Z"', out)
        self.assertEqual(dict(self.row("w1")), before)

    def test_p02_corrects_the_close_and_the_weekly_change_in_both_languages(self):
        self.assertIn('APPLIED', self.run_fixes('--apply'))
        row = self.row("w1")
        parts, en = json.loads(row["parts"]), json.loads(row["en"])
        self.assertEqual(parts[0]["cards"][1]["value"], 59923.1)
        self.assertEqual(parts[0]["cards"][1]["previous"], 58951.51, "the base is not touched")
        self.assertEqual(parts[0]["cards"][0]["value"], 600.5, "QQQ is not touched")
        self.assertEqual([bar["value"] for bar in parts[1]["bars"]], [7.0, 1.3, 1.6], "silver's 1.3% stays")
        self.assertEqual(parts[2]["body"], "銀は週間で1.3%上昇。BTCは週間で1.6%上昇し、11/27終値は59,923.10ドル。金は11.3%上昇。")
        self.assertEqual(json.loads(row["notes"]), ["【検証】BTC/USD 週間+1.6% = 2026-11-27終値 59,923.10 ÷ 2026-11-20終値 58,951.51 − 1。出典: Twelve Data の日足終値"])
        # The English card is restated in K USD by weekly_translate: the same quantity.
        self.assertEqual(en["parts"][0]["cards"][1]["unit"], "K USD")
        self.assertAlmostEqual(en["parts"][0]["cards"][1]["value"], 59.9231)
        self.assertEqual([bar["value"] for bar in en["parts"][1]["bars"]], [7.0, 1.3, 1.6])
        self.assertEqual(en["parts"][2]["body"], "Silver rose 1.3% for the week. BTC rose 1.6% for the week, closing at $59,923.10 on Nov 27. Gold rose 11.3%.")
        # The page's badge: 59,923.10 against 58,951.51.
        spec = fixes.CLOSES[(1, "2026-11-28")]
        self.assertEqual(weekly_market.pct(spec["close"], spec["base"]), weekly_market.Decimal("1.6"))
        self.assertIsNotNone(weekly_issues.english_edition(row), "the English stays attached to the corrected Japanese")

    def test_p17_rewords_only_the_btc_record(self):
        self.run_fixes('--apply')
        row = self.row("w2")
        parts, en = json.loads(row["parts"]), json.loads(row["en"])
        self.assertEqual(parts[0]["cards"][1]["range"], "2022年6月以来最大の週間下落")
        self.assertEqual(parts[0]["cards"][0]["range"], "11/27→12/4の終値")
        self.assertEqual(en["parts"][0]["cards"][1]["range"], "Largest weekly drop since June 2022")
        self.assertIsNotNone(weekly_issues.english_edition(row))

    def test_p02_also_corrects_issues_2_and_3_against_the_corrected_base(self):
        self.run_fixes('--apply')
        two, three = self.row("w2"), self.row("w3")
        parts, en = json.loads(two["parts"]), json.loads(two["en"])
        self.assertEqual((parts[0]["cards"][1]["value"], parts[0]["cards"][1]["previous"]), (45500.0, 59923.1))
        self.assertEqual(parts[1]["bars"][1]["value"], -24.1)
        self.assertEqual(json.loads(two["notes"]), ["【検証】BTC/USD 週間-24.1% = 2026-12-04終値 45,500.00 ÷ 2026-11-27終値 59,923.10 − 1。出典: Twelve Data の日足終値"])
        self.assertAlmostEqual(en["parts"][0]["cards"][1]["value"], 45.5)
        self.assertEqual(en["parts"][1]["bars"][1]["value"], -24.1)
        parts, en = json.loads(three["parts"]), json.loads(three["en"])
        self.assertEqual(parts[0]["cards"][0]["value"], 46962.88)
        self.assertEqual(parts[1]["bars"][0]["value"], 3.2)
        self.assertEqual(parts[2]["body"], "BTCは週間で3.2%上昇し、46,962.88ドルで終えました。")
        self.assertEqual(en["parts"][2]["body"], "Bitcoin rose 3.2% for the week to about $46.96K (47.0K).")
        for row in (two, three):
            self.assertIsNotNone(weekly_issues.english_edition(row))

    def test_a_finished_or_out_of_range_close_is_left_alone(self):
        spec = fixes.CLOSES[(3, "2026-12-12")]
        for value in (46962.88, 40000.0):
            doc = {"headline": "h", "lead": "l", "sources": [], "notes": [], "parts": [{"type": "numbers", "heading": "x", "cards": [card("BTC", value, 45500.0, "")]}]}
            self.assertFalse(fixes.p02(doc, None, spec)[2])

    def test_p03_adds_the_moment_of_matching_schedule_items_only(self):
        self.run_fixes('--apply')
        row = self.row("w2")
        items, en_items = json.loads(row["parts"])[2]["items"], json.loads(row["en"])["parts"][2]["items"]
        self.assertEqual(items[0]["at"], "2026-12-09T21:00:00Z", "Broadcom: Dec 9 after the U.S. close")
        self.assertEqual(items[1]["at"], "2026-12-10T13:30:00Z")
        self.assertNotIn("at", items[2], "a name the schedule does not have is left as it is")
        self.assertEqual([item.get("at") for item in en_items], [item.get("at") for item in items])
        self.assertEqual(items[0]["date"], "2026-12-10", "the Japan date stays the date of record")
        # The stored issue still passes the strict copy (the moment is kept).
        self.assertEqual(weekly_issues.validate(weekly_issues.row_issue(row))["parts"][2]["items"][0]["at"], "2026-12-09T21:00:00Z")

    def test_a_second_run_changes_nothing(self):
        self.run_fixes('--apply')
        snapshot = (dict(self.row("w1")), dict(self.row("w2")))
        self.assertIn('nothing to change', self.run_fixes('--apply'))
        self.assertEqual((dict(self.row("w1")), dict(self.row("w2"))), snapshot)

    def test_a_stale_english_edition_is_left_stale(self):
        db = sqlite3.connect(self.path)
        db.execute("UPDATE weekly_issues SET en_source='old' WHERE id='w1'")
        db.commit()
        db.close()
        self.run_fixes('--apply')
        self.assertEqual(self.row("w1")["en_source"], 'old')

    def env_run(self, value):
        lines = []
        result = fixes.run_from_env(self.path, {} if value is None else {fixes.ENV: value}, log=lines.append)
        return result, [json.loads(line) for line in lines]

    def test_env_unset_or_other_runs_nothing(self):
        for value in (None, '', 'yes', 'APPLY'):
            self.assertEqual(self.env_run(value), (None, []))
        import service
        self.assertIsNone(service.start_weekly_fixes(self.path, {}))

    def test_env_dry_run_logs_full_values_and_apply_is_idempotent(self):
        before = self.row("w1")["parts"]
        result, lines = self.env_run('dry-run')
        self.assertTrue(result)
        self.assertIn({"fix": "P02", "field": "ja", "path": "parts[0].cards[1].value", "old": 59737.25, "new": 59923.1},
                      [{k: line[k] for k in ("fix", "field", "path", "old", "new")} for line in lines if "path" in line])
        self.assertEqual(lines[-1]["would_change"], len(lines) - 1)
        self.assertEqual(self.row("w1")["parts"], before)
        _, first = self.env_run('apply')
        self.assertGreater(first[-1]["changed"], 0)
        _, second = self.env_run('apply')
        self.assertEqual(second[-1]["changed"], 0)
        lines = []
        self.assertIsNone(fixes.run_from_env(str(Path(self.dir.name) / 'missing' / 'x.sqlite'), {fixes.ENV: 'apply'}, log=lines.append))
        self.assertIn('error', json.loads(lines[-1]))

    def test_service_starts_the_fixes_in_a_thread_without_waiting(self):
        import service
        thread = service.start_weekly_fixes(self.path, {fixes.ENV: 'dry-run'})
        self.assertTrue(thread.daemon)
        thread.join(30)
        self.assertFalse(thread.is_alive())
        source = Path(service.__file__).read_text(encoding='utf-8')
        self.assertIn('    start_translation_fixes(db_path)\n    start_weekly_fixes(db_path)\n', source)


def prices(friday_close):
    """Daily BTC and QQQ closes for two weeks, the last Friday's BTC close being `friday_close`."""
    def transport(path, params):
        rows = []
        day = date(2026, 11, 16)
        while day <= date(2026, 11, 27):
            if day.weekday() < 5:
                rows.append({"datetime": day.isoformat(), "close": str(friday_close if day == date(2026, 11, 27) else 58951.51)})
            day += timedelta(days=1)
        body = {"status": "ok", "values": rows}
        symbols = params["symbol"].split(",")
        return body if len(symbols) == 1 else {symbol: body for symbol in symbols}
    return transport


class Generator(unittest.TestCase):
    def test_an_open_bitcoin_bar_is_never_printed_as_the_close(self):
        saturday = date(2026, 11, 28)
        early = datetime(2026, 11, 28, 8, 0, tzinfo=JST).timestamp()  # 23:00 UTC Friday: the run that printed 59,737.25
        market = weekly_market.compute(saturday, transport=prices(59737.25), now=early)
        self.assertNotIn("BTC/USD", [item["symbol"] for item in market["assets"]])
        self.assertEqual(market["pending"], ["BTC"])
        self.assertTrue(market["indices"], "the stock indices (closed at 16:00 New York) are still measured")
        later = datetime(2026, 11, 28, 9, 5, tzinfo=JST).timestamp()
        market = weekly_market.compute(saturday, transport=prices(59923.10), now=later)
        btc = next(item for item in market["assets"] if item["symbol"] == "BTC/USD")
        self.assertEqual((btc["close"], btc["pct"], market["pending"]), (weekly_market.Decimal("59923.1"), weekly_market.Decimal("1.6"), []))
        self.assertEqual(weekly_market.settled_at(date(2026, 11, 27)), datetime(2026, 11, 28, 0, 5, tzinfo=timezone.utc).timestamp())

    def test_the_schedule_keeps_the_moment_for_the_english_date(self):
        rows = weekly_generator.upcoming(datetime(2026, 12, 5, 9, 30, tzinfo=JST).timestamp())
        broadcom = next(row for row in rows if row["id"] == "avgo-fq4-2026-call-close")
        self.assertEqual((broadcom["date"], broadcom["at"]), ("2026-12-10", "2026-12-09T21:00:00Z"))
        part = {"type": "schedule", "heading": "次の週の予定", "items": [
            {"date": "2026-12-10", "name": "a", "comment": "", "at": "2026-12-09T21:00:00Z"},
            {"date": "2026-12-10", "name": "b", "comment": "", "at": "2026-12-08T21:00:00Z"},  # not on the Japan date: dropped
            {"date": "2026-12-10", "name": "c", "comment": "", "at": "nonsense"},
            {"date": "2026-12-10", "name": "d", "comment": ""}]}
        items = weekly_issues.validate({"date": "2026-12-05", "headline": "h", "lead": "l", "parts": [part]})["parts"][0]["items"]
        self.assertEqual([item.get("at") for item in items], ["2026-12-09T21:00:00Z", None, None, None])


if __name__ == '__main__':
    unittest.main()
