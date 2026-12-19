import json
import sqlite3
import tempfile
import unittest
from pathlib import Path

import apply_weekly_fix_1219 as fix
import weekly_issues

OLD_LEAD = ("半導体ETFのSOXXは週間で11.2%上昇し、半導体ETFのSMHも10.2%上昇しました。QQQは5.8%上昇し、ハイテク株の反発が市場全体を上回りました。"
            "NVIDIAが半導体反発を牽引したと報じられる一方、輸出規制や中国需要を巡る報道もあり、AI投資の実需と規制リスクを分けて見る週です。")
MARKET = "半導体ETFのSOXXは週間で11.2%上昇し、QQQの5.8%上昇を上回りました。AI・半導体株へ資金が戻る局面だったという見方です。"
ORACLE = ("OracleのCloud Infrastructureは146%増の100億ドルとなり、会社は次四半期のドル建てクラウド売上高成長率を+75%から+81%と見込んでいます。"
          "AIデータセンター容量の供給と収益化が、ソフトウェア株の評価材料になるという見方です。")
PHOTOS = {"type": "text", "heading": "反発の中心は半導体、ただし規制の報道は残りました", "body": "マイクロンとエヌビディアの考察。", "tickers": ["MU", "NVDA"]}


class Fix1219(unittest.TestCase):
    def setUp(self):
        self.path = str(Path(tempfile.mkdtemp()) / "db.sqlite")
        with weekly_issues.connect(self.path) as db:
            item = weekly_issues.save_draft(db, {"id": None, "date": "2026-12-19", "headline": "ナスダック100が週間5.8%高", "lead": OLD_LEAD,
                "parts": [{"type": "text", "heading": "今週の主な結論", "body": f"・{MARKET}\n・{ORACLE}",
                           "items": [{"text": MARKET, "kind": "market"}, {"text": ORACLE, "kind": "earnings"}]}, PHOTOS],
                "sources": [{"title": "s", "url": "https://example.com"}], "notes": []})["item"]
            weekly_issues.publish(db, {"id": item["id"]})

    def row(self):
        with weekly_issues.connect(self.path) as db:
            return db.execute("SELECT * FROM weekly_issues WHERE date='2026-12-19' AND status='published'").fetchone()

    def test_fixes_only_the_top_two_places_once(self):
        logs = []
        self.assertEqual(fix.run(self.path, log=logs.append), "applied")
        row = self.row()
        self.assertEqual(row["lead"], fix.NEW_LEAD)
        self.assertNotRegex(row["lead"], r"\d")
        parts = json.loads(row["parts"])
        self.assertEqual([i["kind"] for i in parts[0]["items"]], ["earnings"], "the chart-repeating 市場 card is gone")
        self.assertTrue(parts[0]["items"][0]["text"].startswith("オラクルのクラウド事業（OCI）は146%増"))
        self.assertEqual(parts[0]["body"], "・" + parts[0]["items"][0]["text"], "the body follows the cards (they stay cards)")
        self.assertEqual(parts[1], PHOTOS, "MU/NVDA section untouched")
        self.assertEqual(row["headline"], "ナスダック100が週間5.8%高")
        self.assertEqual(json.loads(logs[0])["state"], "APPLIED")
        self.assertEqual(fix.run(self.path, log=logs.append), "skipped", "a second run changes nothing")
        self.assertEqual(json.loads(logs[1])["reason"], "already-changed")


if __name__ == "__main__":
    unittest.main()
