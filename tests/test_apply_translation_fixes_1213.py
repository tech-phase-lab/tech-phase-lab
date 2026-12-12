"""The reviewed translation fixes of Dec 12-13 change only the rows that still hold the wrong text, and keep weekly English attached."""
import contextlib
import io
import json
import sqlite3
import sys
import tempfile
import unittest
from pathlib import Path

sys.path.insert(0, str(Path(__file__).resolve().parents[1] / 'scripts' / 'research'))
import apply_translation_fixes_1213 as fixes  # noqa: E402
import company_wire  # noqa: E402
import weekly_issues  # noqa: E402


def article(db, key, title, title_ja, short_ja=''):
    art = company_wire.article_id(title)
    db.execute("""INSERT INTO company_wire(key,ticker,source,title,publisher,url,origin,published_at,first_seen_at,sentiment,article,summary_en)
      VALUES(?,?,?,?,?,?,?,?,?,?,?,?)""", (key, 'MRVL', 'stocknews', title, 'P', 'https://example.com/' + key, 'third-party',
                                          '2026-12-10T00:00:00Z', '2026-12-10T00:00:00Z', '', art, ''))
    db.execute("INSERT INTO company_wire_article_ja(article,title_ja,short_ja,model,created_at) VALUES(?,?,?,?,?)", (art, title_ja, short_ja, 'm', 'now'))
    return art


class Fixes(unittest.TestCase):
    def setUp(self):
        self.dir = tempfile.TemporaryDirectory()
        self.path = str(Path(self.dir.name) / 'automatic.sqlite')
        db = weekly_issues.connect(self.path)
        db.close()
        db = sqlite3.connect(self.path)
        db.row_factory = sqlite3.Row
        cols = {r[1] for r in db.execute("PRAGMA table_info(company_wire)")}
        if not cols:
            company_wire.schema(db)
        company_wire.schema_translation(db)
        db.execute("CREATE TABLE IF NOT EXISTS signal_headline_translations(source_id TEXT, url TEXT, sha TEXT, headline_ja TEXT)")
        self.barclays = article(db, 'k1', 'Marvell Lost 10% in a Week. Barclays Sees 120% Upside From Here',
                                'マーベル、週内で10％下落もバンク・オブ・アメリカは今後120％上昇と予想', 'バンク・オブ・アメリカが上昇予想')
        self.bofa = article(db, 'k2', 'Bank of America warns of a recession trap', 'バンク・オブ・アメリカ、景気後退の罠を警告')
        self.li = article(db, 'k3', "AMD names 'godmother of AI' Fei-Fei Li to its board", 'AMD、AIのゴッドマザー費飛を取締役に')
        self.meta = article(db, 'k4', "Meta's Top Accountant Sees the CPA Brief Expanding (and More Jobs Coming)",
                            'メタ最高会計責任者、CPAブリーフの拡大と雇用増を予見', 'メタ会計責任者、CPA拡大予測')
        db.execute("INSERT INTO signal_headline_translations VALUES('s','u','h','Fitbit Airが12種の新ワークアウトと泳ぐ心拍計測を追加')")
        issue = {"date": "2026-12-05", "headline": "見出し", "lead": "リード", "parts": [],
                 "sources": [{"title": "トランプ氏、3四半期GDPの大幅修正で…", "url": "https://example.com/gdp"}]}
        fp = weekly_issues.fingerprint(issue)
        en = json.dumps({"headline": "QQQ rose 7.0%, while semiconductor ETFs gained 10.0%"})
        db.execute("""INSERT INTO weekly_issues(id,number,status,date,headline,lead,parts,sources,created_at,updated_at,en,en_source)
          VALUES('w1',1,'published',?,?,?,?,?,'now','now',?,?)""",
                   (issue["date"], issue["headline"], issue["lead"], json.dumps([]), json.dumps(issue["sources"], ensure_ascii=False), en, fp))
        db.commit()
        db.close()

    def tearDown(self):
        self.dir.cleanup()

    def run_fixes(self, *args):
        out = io.StringIO()
        with contextlib.redirect_stdout(out):
            fixes.main([*args, '--db', self.path])
        return out.getvalue()

    def value(self, sql, *params):
        db = sqlite3.connect(self.path)
        try:
            return db.execute(sql, params).fetchone()[0]
        finally:
            db.close()

    def test_dry_run_changes_nothing_and_lists_each_row(self):
        out = self.run_fixes('--dry-run')
        self.assertIn('DRY RUN', out)
        for fix in ('P01', 'P23', 'F02', 'B-2', 'P19', 'P16'):
            self.assertIn(fix, out)
        self.assertEqual(self.value("SELECT title_ja FROM company_wire_article_ja WHERE article=?", self.barclays),
                         'マーベル、週内で10％下落もバンク・オブ・アメリカは今後120％上昇と予想')

    def test_apply_changes_only_the_wrong_text_once(self):
        out = self.run_fixes('--apply')
        self.assertIn('APPLIED', out)
        self.assertEqual(self.value("SELECT title_ja FROM company_wire_article_ja WHERE article=?", self.barclays), 'マーベル、週内で10％下落もバークレイズは今後120％上昇と予想')
        self.assertEqual(self.value("SELECT short_ja FROM company_wire_article_ja WHERE article=?", self.barclays), 'バークレイズが上昇予想')
        # A headline that really is about Bank of America keeps its name.
        self.assertEqual(self.value("SELECT title_ja FROM company_wire_article_ja WHERE article=?", self.bofa), 'バンク・オブ・アメリカ、景気後退の罠を警告')
        self.assertEqual(self.value("SELECT title_ja FROM company_wire_article_ja WHERE article=?", self.li), 'AMD、AIのゴッドマザー、フェイフェイ・リーを取締役に')
        self.assertEqual(self.value("SELECT title_ja FROM company_wire_article_ja WHERE article=?", self.meta), 'メタの最高会計責任者、公認会計士の役割拡大と雇用増を見込む')
        self.assertEqual(self.value("SELECT headline_ja FROM signal_headline_translations"), 'Fitbit Air、12種類のワークアウトと水泳中の心拍数測定に対応')
        self.assertIn('第3四半期GDP', self.value("SELECT sources FROM weekly_issues WHERE id='w1'"))
        self.assertIn('QQQ rose 7.0%; SMH gained 10.0%', self.value("SELECT en FROM weekly_issues WHERE id='w1'"))
        # The English edition stays attached to the corrected Japanese issue (no Japanese fallback, no paid retranslation).
        db = sqlite3.connect(self.path)
        db.row_factory = sqlite3.Row
        row = db.execute("SELECT * FROM weekly_issues WHERE id='w1'").fetchone()
        db.close()
        self.assertIsNotNone(weekly_issues.english_edition(row))
        self.assertIn('nothing to change', self.run_fixes('--apply'))


    def env_run(self, value):
        lines = []
        env = {} if value is None else {'TRANSLATION_FIXES_1213': value}
        result = fixes.run_from_env(self.path, env, log=lines.append)
        return result, [json.loads(line) for line in lines]

    def test_env_unset_or_other_runs_nothing(self):
        for value in (None, '', 'yes', 'APPLY'):
            result, lines = self.env_run(value)
            self.assertIsNone(result)
            self.assertEqual(lines, [])
        import service
        self.assertIsNone(service.start_translation_fixes(self.path, {}))

    def test_env_dry_run_logs_rows_and_writes_nothing(self):
        before = self.value("SELECT title_ja FROM company_wire_article_ja WHERE article=?", self.meta)
        result, lines = self.env_run('dry-run')
        self.assertTrue(result)
        self.assertTrue(all(line['event'] == 'TRANSLATION_FIXES_1213' for line in lines))
        rows = [line for line in lines if 'field' in line]
        self.assertIn({'id': 'F02', 'field': 'title_ja', 'old': before}, [{k: r[k] for k in ('id', 'field', 'old')} for r in rows])
        self.assertEqual(lines[-1]['would_change'], len(rows))
        self.assertEqual(self.value("SELECT title_ja FROM company_wire_article_ja WHERE article=?", self.meta), before)

    def test_env_apply_is_idempotent_and_errors_are_swallowed(self):
        _, first = self.env_run('apply')
        self.assertGreater(first[-1]['changed'], 0)
        _, second = self.env_run('apply')
        self.assertEqual(second[-1]['changed'], 0)
        lines = []
        self.assertIsNone(fixes.run_from_env(str(Path(self.dir.name) / 'missing' / 'x.sqlite'), {'TRANSLATION_FIXES_1213': 'apply'}, log=lines.append))
        self.assertIn('error', json.loads(lines[-1]))

    def test_service_starts_the_fixes_in_a_thread_without_waiting(self):
        import service
        thread = service.start_translation_fixes(self.path, {'TRANSLATION_FIXES_1213': 'dry-run'})
        self.assertTrue(thread.daemon)
        thread.join(30)
        self.assertFalse(thread.is_alive())
        source = Path(service.__file__).read_text(encoding='utf-8')
        self.assertIn('    app.start()\n    start_translation_fixes(db_path)\n', source)


if __name__ == '__main__':
    unittest.main()
