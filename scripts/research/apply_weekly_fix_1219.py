"""One-off fix to the published 12/19 週刊 Tech Phase PRO (owner, Dec 19: keep the good issue, fix only the top two places by hand, no AI remake).

- 今週のひとこと (lead): the figures list (SOXX 11.2%, SMH 10.2%, QQQ 5.8%, the same numbers as the chart right below) becomes the week's
  meaning in words.
- 今週の主な結論: the 市場 card that repeats the chart (SOXX 11.2% vs QQQ 5.8%) is removed; 「OracleのCloud Infrastructure」 in the 決算 card
  reads 「オラクルのクラウド事業（OCI）」.
Nothing else changes (headline, the other sections, MU/NVDA photos and analysis). Runs once at the monitor's start and changes the row only
while its lead is still the old one, so a second run does nothing. The English edition no longer matches the Japanese, so the service
translates the published issue again (weekly_issues.english_state 'pending'); until then English readers get the Japanese.
"""
import json
import sys
from pathlib import Path

sys.path.insert(0, str(Path(__file__).resolve().parent))
import weekly_issues  # noqa: E402

DAY = "2026-12-19"
OLD_LEAD_START = "半導体ETFのSOXXは週間で11.2%上昇し"
NEW_LEAD = ("エヌビディアが半導体株の反発を牽引したと報じられ、AI・半導体株へ資金が戻った週でした。"
            "一方で、輸出規制や中国需要を巡る報道は残り、AI投資の実需と規制リスクを分けて見る週です。")
OLD_ORACLE, NEW_ORACLE = "OracleのCloud Infrastructure", "オラクルのクラウド事業（OCI）"


def fixed_parts(parts):
    """(parts, removed, renamed): the takeaway cards without the chart-repeating 市場 card, Oracle's business in Japanese."""
    removed, renamed, out = [], 0, []
    for part in parts:
        if part.get("type") == "text" and part.get("items"):
            items = []
            for item in part["items"]:
                text = item.get("text", "")
                if item.get("kind") == "market" and "SOXX" in text and "11.2%" in text:
                    removed.append(text)
                    continue
                if OLD_ORACLE in text:
                    text, renamed = text.replace(OLD_ORACLE, NEW_ORACLE), renamed + 1
                items.append({**item, "text": text})
            if items != part["items"]:
                part = {**part, "items": items, "body": "\n".join(f"・{item['text']}" for item in items)}
        out.append(part)
    return out, removed, renamed


def run(db_path, log=print):
    with weekly_issues.connect(db_path) as db:
        row = db.execute("SELECT * FROM weekly_issues WHERE date=? AND status='published' AND archived_at IS NULL", (DAY,)).fetchone()
        if row is None:
            log(json.dumps({"event": "WEEKLY_FIX_1219", "state": "SKIPPED", "reason": "no-published-issue"}))
            return "skipped"
        if not row["lead"].startswith(OLD_LEAD_START):
            log(json.dumps({"event": "WEEKLY_FIX_1219", "state": "SKIPPED", "reason": "already-changed"}, ensure_ascii=False))
            return "skipped"
        parts, removed, renamed = fixed_parts(json.loads(row["parts"]))
        issue = weekly_issues.validate({"date": row["date"], "headline": row["headline"], "lead": NEW_LEAD, "parts": parts,
                                        "sources": json.loads(row["sources"]), "notes": json.loads(row["notes"] or "[]")})
        with db:
            db.execute("BEGIN IMMEDIATE")
            changed = db.execute("UPDATE weekly_issues SET lead=?, parts=?, updated_at=? WHERE id=? AND lead=?",
                                 (issue["lead"], json.dumps(issue["parts"], ensure_ascii=False), weekly_issues.stamp(), row["id"], row["lead"])).rowcount
        log(json.dumps({"event": "WEEKLY_FIX_1219", "state": "APPLIED" if changed == 1 else "CONFLICT", "id": row["id"][:8],
                        "leadBefore": row["lead"][:120], "leadAfter": issue["lead"], "removedCards": removed, "oracleRenamed": renamed}, ensure_ascii=False))
        return "applied" if changed == 1 else "conflict"
