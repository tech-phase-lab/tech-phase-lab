"""One-off reviewed translation fixes before launch (owner, Dec 12: 外部監査 P01, P23, F02, F03, B-2, P15, P16, P19).

Runs on the research monitor (the service that owns RESEARCH_DB_PATH, default /data/automatic.sqlite):

    python scripts/research/apply_translation_fixes_1213.py --dry-run     # read only: prints each row's old -> new text
    python scripts/research/apply_translation_fixes_1213.py --apply       # one transaction; only rows still holding the old text

Every fix names the exact wrong text and the reviewed replacement. A row is changed only when it still holds the wrong text (and, for a
name fix, only when its English headline names the right company or person), so running it twice changes nothing the second time.
Nothing else is touched: no other row, no English source text, no timestamps. P02, P03 and P17 are not here (the owner decides them).
"""
import argparse
import json
import os
import sqlite3
import sys
from pathlib import Path

# Run from the image (scripts/research next to this file) or piped in on stdin (python - --dry-run): the image keeps them in /app.
sys.path.insert(0, str(Path(__file__).resolve().parent) if "__file__" in globals() else "/app/scripts/research")
import weekly_issues  # noqa: E402

# Whole-text fixes: the stored Japanese equals `old` exactly.
WHOLE = [
    ("F02", "company_wire_article_ja", "title_ja", "メタ最高会計責任者、CPAブリーフの拡大と雇用増を予見", "メタの最高会計責任者、公認会計士の役割拡大と雇用増を見込む"),
    ("F02", "company_wire_article_ja", "short_ja", "メタ会計責任者、CPA拡大予測", "メタ会計責任者、会計士の役割拡大を予想"),
    ("F03", "company_wire_article_ja", "title_ja", "株売りから逃れる投資家で財務省債利回りが下落", "株売りを受けて米国債に資金流入、利回り低下"),
    ("F03", "company_wire_article_ja", "short_ja", "投資家逃避で財務省債利回り下落", "米国債に資金流入、利回り低下"),
    ("B-2", "signal_headline_translations", "headline_ja", "Fitbit Airが12種の新ワークアウトと泳ぐ心拍計測を追加", "Fitbit Air、12種類のワークアウトと水泳中の心拍数測定に対応"),
    ("B-2", "signal_headline_translations", "headline_ja", "2027年への詐欺最新動向と対策をGoogleが発表", "Google、2027年に向けた詐欺の最新動向と対策を発表"),
]
# Name fixes in a stock headline's Japanese: only where the English headline names `english` (and not `not_english`).
NAMES = [
    ("P01", "Barclays", "Bank of America", [("バンク・オブ・アメリカ", "バークレイズ")]),
    ("P23", "Fei-Fei Li", None, [("ゴッドマザー費飛", "ゴッドマザー、フェイフェイ・リー"), ("費飛", "フェイフェイ・リー")]),
]
WIRE_COLUMNS = ("title_ja", "short_ja", "summary_ja")
# Weekly PRO: a part of a stored text. `column` "sources" is the Japanese issue (its English edition's fingerprint is kept in step);
# "en" is the stored English edition.
WEEKLY = [
    ("P19", "sources", "トランプ氏、3四半期GDPの大幅修正", "トランプ氏、第3四半期GDPの大幅修正"),
    ("P15", "en", "Semiconductors edged higher as weak employment data and AI stock selection intersected",
     "Chip stocks edge up amid weak jobs data and selective AI buying"),
    ("P16", "en", "QQQ rose 7.0%, while semiconductor ETFs gained 10.0%", "QQQ rose 7.0%; SMH gained 10.0%"),
]


def columns(db, table):
    return {row[1] for row in db.execute(f"PRAGMA table_info({table})")}


def plan(db):
    """[(id, table, key column, key, column, old, new, extra)] of every change, read only."""
    changes = []
    for fix, table, column, old, new in WHOLE:
        if column not in columns(db, table):
            continue
        key = "article" if table == "company_wire_article_ja" else "rowid"
        for row in db.execute(f"SELECT {key} AS k, {column} AS v FROM {table} WHERE {column}=?", (old,)):
            changes.append((fix, table, key, row["k"], column, old, new, None))
    have = columns(db, "company_wire_article_ja")
    for fix, english, not_english, pairs in NAMES:
        rows = db.execute("""SELECT DISTINCT j.article AS k FROM company_wire_article_ja j JOIN company_wire w ON w.article=j.article
          WHERE instr(w.title, ?) > 0 AND (? IS NULL OR instr(w.title, ?) = 0)""", (english, not_english, not_english or "")).fetchall()
        for row in rows:
            for column in WIRE_COLUMNS:
                if column not in have:
                    continue
                value = db.execute(f"SELECT {column} FROM company_wire_article_ja WHERE article=?", (row["k"],)).fetchone()[0] or ""
                new = value
                for wrong, right in pairs:
                    new = new.replace(wrong, right)
                if new != value:
                    changes.append((fix, "company_wire_article_ja", "article", row["k"], column, value, new, None))
    for fix, column, wrong, right in WEEKLY:
        for row in db.execute(f"SELECT * FROM weekly_issues WHERE instr({column}, ?) > 0", (wrong,)):
            value = row[column]
            extra = None
            if column == "sources":
                # Keep the English edition attached: it was made from this Japanese, and the fix does not change what it says.
                before = weekly_issues.fingerprint(weekly_issues.row_issue(row))
                if row["en_source"] == before:
                    after_row = {**dict(row), "sources": value.replace(wrong, right)}
                    extra = weekly_issues.fingerprint(weekly_issues.row_issue(after_row))
            changes.append((fix, "weekly_issues", "id", row["id"], column, value, value.replace(wrong, right), extra))
    return changes


def snippet(old, new):
    """The changed part only, with a little context (a weekly column is a long JSON text)."""
    if len(old) <= 160:
        return f"{old}  ->  {new}"
    start = next(i for i in range(len(old)) if i >= len(new) or old[i] != new[i])
    return f"…{old[max(0, start - 40):start + 80]}…  ->  …{new[max(0, start - 40):start + 80]}…"


def run(db_path, apply, log=print):
    """Plans (and with `apply`, makes) the changes on the database at `db_path`; one transaction. Returns (rows, counts)."""
    db = sqlite3.connect(str(db_path), timeout=30, isolation_level=None)
    db.row_factory = sqlite3.Row
    try:
        if apply:
            db.execute("BEGIN IMMEDIATE")
        changes = plan(db)
        counts, rows = {}, []
        for fix, table, key, value, column, old, new, extra in changes:
            rows.append({"id": fix, "table": table, "key": value, "field": column, "old": old, "new": new})
            if apply:
                cursor = db.execute(f"UPDATE {table} SET {column}=? WHERE {key}=? AND {column}=?", (new, value, old))
                if cursor.rowcount != 1:
                    raise RuntimeError(f"{fix}: {table} {key}={value} changed while running")
                if extra:
                    db.execute("UPDATE weekly_issues SET en_source=? WHERE id=?", (extra, value))
            counts[fix] = counts.get(fix, 0) + 1
        if apply:
            db.execute("COMMIT")
        return rows, counts
    except BaseException:
        if apply and db.in_transaction:
            db.execute("ROLLBACK")
        raise
    finally:
        db.close()


ENV = "TRANSLATION_FIXES_1213"


def run_from_env(db_path, env=os.environ, log=lambda line: print(line, flush=True)):
    """The monitor's start (service.py): TRANSLATION_FIXES_1213=dry-run or apply runs this once and logs one JSON line per row and a
    summary (public article text only). Unset or any other value does nothing. Never raises: the monitor always starts."""
    mode = (env.get(ENV) or "").strip()
    if mode not in ("dry-run", "apply"):
        return None
    try:
        rows, counts = run(db_path, mode == "apply")
        for row in rows:
            old, new = (row["old"], row["new"]) if len(row["old"]) <= 300 else snippet(row["old"], row["new"]).split("  ->  ")
            log(json.dumps({"event": ENV, "mode": mode, "id": row["id"], "table": row["table"], "key": row["key"], "field": row["field"],
                            "old": old, "new": new}, ensure_ascii=False))
        log(json.dumps({"event": ENV, "mode": mode, "summary": True, "changed" if mode == "apply" else "would_change": len(rows),
                        "by_id": counts}, ensure_ascii=False))
        return rows
    except Exception as error:  # noqa: BLE001 - logged and swallowed so the monitor still starts
        log(json.dumps({"event": ENV, "mode": mode, "error": type(error).__name__, "message": str(error)[:300]}, ensure_ascii=False))
        return None


def main(argv=None):
    parser = argparse.ArgumentParser()
    mode = parser.add_mutually_exclusive_group(required=True)
    mode.add_argument("--dry-run", action="store_true")
    mode.add_argument("--apply", action="store_true")
    parser.add_argument("--db", default=os.environ.get("RESEARCH_DB_PATH", str(Path(os.environ.get("RESEARCH_DATA_DIR", "/data")) / "automatic.sqlite")))
    args = parser.parse_args(argv)
    rows, counts = run(args.db, args.apply)
    for row in rows:
        print(f"{row['id']}\t{row['table']}.{row['field']}\t{row['key']}\t{snippet(row['old'], row['new'])}")
    summary = ", ".join(f"{fix} {n}" for fix, n in sorted(counts.items())) or "nothing to change"
    print(("APPLIED " if args.apply else "DRY RUN ") + f"{len(rows)} change(s): {summary}")


if __name__ == "__main__":
    main()
