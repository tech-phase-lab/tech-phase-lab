"""One-off wording fix to stored 週刊 Tech Phase PRO issues (owner, Dec 13): names without an explanation in brackets. Content unchanged.

Runs on the research monitor (the service that owns RESEARCH_DB_PATH, default /data/automatic.sqlite):

    python scripts/research/apply_weekly_style_1213.py --dry-run     # read only: prints each change, old -> new
    python scripts/research/apply_weekly_style_1213.py --apply       # one transaction; only texts still holding an old phrase

Japanese: only the exact old phrases below (「ナスダック100連動ETF（QQQ）は2.2%下落」 -> 「NASDAQ100に連動するQQQは2.2%下落」, 「半導体ETF（SMH）」 ->
「半導体ETFのSMH」, 「米国PPI（生産者物価指数）」 -> 「米国PPI」 ...). English edition: only the same bracket pattern ("Nasdaq-100 ETF (QQQ)" ->
"Nasdaq-100 ETF QQQ", "U.S. PPI (Producer Price Index)" -> "U.S. PPI"); other English is left as it is. A second run changes nothing.
An English edition that belonged to the old Japanese is kept attached to the corrected one (en_source in step); one that did not stays as it
was (the service makes it for the current Japanese as usual).
"""
import argparse
import json
import os
import re
import sqlite3
import sys
from pathlib import Path

sys.path.insert(0, str(Path(__file__).resolve().parent) if "__file__" in globals() else "/app/scripts/research")
import weekly_issues  # noqa: E402
from apply_weekly_fixes_1213 import FIELDS, _diff, _doc, _english, _walk_texts  # noqa: E402

JA = [
    ("ナスダック100連動ETF（QQQ）", "NASDAQ100に連動するQQQ"),
    ("S&P500連動ETF（SPY）", "S&P500に連動するSPY"),
    ("半導体ETF（SMH）", "半導体ETFのSMH"),
    ("半導体ETF（SOXX）", "半導体ETFのSOXX"),
    ("米国PPI（生産者物価指数）", "米国PPI"), ("米PPI（生産者物価指数）", "米国PPI"), ("米PPI(生産者物価指数)", "米国PPI"),
    ("米国CPI（消費者物価指数）", "米国CPI"), ("米CPI（消費者物価指数）", "米国CPI"), ("米CPI(消費者物価指数)", "米国CPI"),
]
EN = [
    (re.compile(r"\bETF \((QQQ|SPY|SMH|SOXX)\)"), r"ETF \1"),
    (re.compile(r"\b(U\.S\. )?(CPI|PPI) \((?:the )?(?:Consumer|Producer) Price Index\)", re.I), r"\1\2"),
    (re.compile(r"\b(U\.S\. )?(?:Consumer|Producer) Price Index \((CPI|PPI)\)", re.I), r"\1\2"),
]


def ja_text(path, text):
    for old, new in JA:
        text = text.replace(old, new)
    return text


def en_text(path, text):
    for pattern, replacement in EN:
        text = pattern.sub(replacement, text)
    return text


def plan(db):
    """[{id, number, field, path, old, new}] and {row id: (new values, new en_source or None, old values)}, read only."""
    changes, updates = [], {}
    for row in db.execute("SELECT * FROM weekly_issues ORDER BY number IS NULL, number, created_at"):
        doc, english = _doc(row), _english(row)
        new_doc = _walk_texts(doc, ja_text)
        new_en = _walk_texts(english, en_text) if english is not None else None
        for field, before, after in (("ja", doc, new_doc), ("en", english, new_en)):
            if before is not None:
                changes += [{"id": row["id"], "number": row["number"], "field": field, "path": path, "old": old, "new": new}
                            for path, old, new in _diff(before, after)]
        if new_doc == doc and new_en == english:
            continue
        values = {field: (new_doc[field] if field in ("headline", "lead") else json.dumps(new_doc[field], ensure_ascii=False)) for field in FIELDS}
        values["en"] = json.dumps(new_en, ensure_ascii=False) if new_en is not None else row["en"]
        source = None
        if row["en"] and row["en_source"] == weekly_issues.fingerprint(weekly_issues.row_issue(row)):
            source = weekly_issues.fingerprint({"date": row["date"], **{key: new_doc[key] for key in ("headline", "lead", "parts", "sources")}})
        updates[row["id"]] = (values, source, {field: row[field] for field in FIELDS + ("en",)})
    return changes, updates


def run(db_path, apply):
    db = sqlite3.connect(str(db_path), timeout=30, isolation_level=None)
    db.row_factory = sqlite3.Row
    try:
        if apply:
            db.execute("BEGIN IMMEDIATE")
        changes, updates = plan(db)
        if apply:
            for row_id, (values, source, old) in updates.items():
                sets = ",".join(f"{field}=?" for field in values) + (",en_source=?" if source else "")
                where = " AND ".join(f"{field} IS ?" for field in old)
                cursor = db.execute(f"UPDATE weekly_issues SET {sets} WHERE id=? AND {where}",
                                    (*values.values(), *([source] if source else []), row_id, *old.values()))
                if cursor.rowcount != 1:
                    raise RuntimeError(f"weekly_issues id={row_id} changed while running")
            db.execute("COMMIT")
        return changes
    except BaseException:
        if apply and db.in_transaction:
            db.execute("ROLLBACK")
        raise
    finally:
        db.close()


ENV = "WEEKLY_STYLE_1213"


def run_from_env(db_path, env=os.environ, log=lambda line: print(line, flush=True)):
    """The monitor's start (service.py): WEEKLY_STYLE_1213=dry-run or apply runs this once and logs one JSON line per change (old and new in
    full) and a summary. Unset or any other value does nothing. Never raises: the monitor always starts."""
    mode = (env.get(ENV) or "").strip()
    if mode not in ("dry-run", "apply"):
        return None
    try:
        changes = run(db_path, mode == "apply")
        for change in changes:
            log(json.dumps({"event": ENV, "mode": mode, **change}, ensure_ascii=False))
        log(json.dumps({"event": ENV, "mode": mode, "summary": True, "changed" if mode == "apply" else "would_change": len(changes),
                        "issues": sorted({change["number"] for change in changes if change["number"] is not None})}, ensure_ascii=False))
        return changes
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
    changes = run(args.db, args.apply)
    for change in changes:
        print(f"issue {change['number']}\t{change['field']}:{change['path']}\t"
              f"{json.dumps(change['old'], ensure_ascii=False)}  ->  {json.dumps(change['new'], ensure_ascii=False)}")
    print(("APPLIED " if args.apply else "DRY RUN ") + (f"{len(changes)} change(s)" if changes else "nothing to change"))


if __name__ == "__main__":
    main()
