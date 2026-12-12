"""One-off reviewed fixes to 週刊 Tech Phase PRO (owner, Dec 12: 外部監査 P02, P17, P03).

Runs on the research monitor (the service that owns RESEARCH_DB_PATH, default /data/automatic.sqlite):

    python scripts/research/apply_weekly_fixes_1213.py --dry-run     # read only: prints each change, old -> new
    python scripts/research/apply_weekly_fixes_1213.py --apply       # one transaction; only rows still holding the old values

P02  Issue 1 (2026-11-28): BTC's 11/27 close was printed as 59,737.25, the price at 23:00 UTC that the Saturday 08:00 JST run read from the
     still-open daily bar. The finished Twelve Data BTC/USD close of 2026-11-27 (UTC) is 59,923.10, the base issue 2 compared with. The BTC
     card's value, the BTC bar of the week's moves (recomputed from the card's stored previous close, 11/20, the way weekly_market.pct does)
     and any text that states the old close or BTC's old weekly change are corrected, in Japanese and in the English edition. The memo line
     for the owner (notes) is corrected too.
P17  Issue 2 (2026-12-05): the BTC card's 「2022年6月以来の下落率」 reads as "the rate of decline since June 2022"; it means the largest weekly
     decline since then (checked against Twelve Data: -24.1% in the week to 12/4, the largest since the week of 2022-06-13, -29.7%).
     JA 「2022年6月以来最大の週間下落」, EN "Largest weekly drop since June 2022".
P03  Schedule items get the event's moment (`at`, UTC) from the release schedule, so the English page shows the U.S. Eastern date (Broadcom
     reports on Dec 9 after the U.S. close, which is Dec 10 in Japan). Only items whose name and Japan date match exactly one event.

A row is changed only while it still holds the old value, so a second run changes nothing. Changing the Japanese moves its fingerprint; an
English edition that belonged to the old Japanese is kept attached to the corrected one (its own texts are corrected here too), so readers
never fall back to Japanese and nothing is sent for translation again. Nothing else is touched (no timestamps, no other row).
"""
import argparse
import json
import os
import re
import sqlite3
import sys
from datetime import datetime, timedelta, timezone
from decimal import Decimal
from pathlib import Path

# Run from the image (scripts/research next to this file) or piped in on stdin (python - --dry-run): the image keeps them in /app.
sys.path.insert(0, str(Path(__file__).resolve().parent) if "__file__" in globals() else "/app/scripts/research")
import weekly_issues  # noqa: E402
import weekly_market  # noqa: E402

JST = timezone(timedelta(hours=9))
ISSUE_1 = (1, "2026-11-28")
ISSUE_2 = (2, "2026-12-05")
BTC_WRONG, BTC_RIGHT = Decimal("59737.25"), Decimal("59923.10")
BTC_PREVIOUS = Decimal("58951.51")  # Twelve Data BTC/USD close of 2026-11-20, used only when the card has no stored previous close
BTC_WORDS = re.compile(r"BTC|ビットコイン|Bitcoin|bitcoin")
P17_JA = ("2022年6月以来の下落率", "2022年6月以来最大の週間下落")
P17_EN = ("Decline since June 2022", "Largest weekly drop since June 2022")
SCHEDULE_PATH = Path(__file__).resolve().with_name("release_schedule.json") if "__file__" in globals() else Path("/app/scripts/research/release_schedule.json")


def _money(value):
    return f"{value.quantize(Decimal('0.01')):,f}"


def _english_scale(value):
    """The English edition restates a ドル card in K USD (weekly_translate._english_amounts): 59737.25 -> 59.73725."""
    return float((value / 1000).normalize())


def _sentences(text):
    return re.split(r"(?<=[。\n])|(?<=[.!?] )", text)


def _pct_in_btc_sentences(text, old_pct, new_pct):
    """`old_pct`% -> `new_pct`% only inside a sentence that names BTC (never 11.3% or another market's sentence)."""
    pattern = re.compile(r"(?<![\d.])" + re.escape(f"{old_pct:f}") + r"(?=\s*[%％])")
    return "".join(pattern.sub(f"{new_pct:f}", piece) if BTC_WORDS.search(piece) else piece for piece in _sentences(text))


def _close_text(text):
    for wrong, right in ((_money(BTC_WRONG), _money(BTC_RIGHT)), (f"{BTC_WRONG:f}", f"{BTC_RIGHT:f}")):
        text = text.replace(wrong, right)
    return text


def _walk_texts(value, change, path=""):
    """Every string inside `value` (lists and dicts) passed through change(path, text); returns the new value."""
    if isinstance(value, str):
        return change(path, value)
    if isinstance(value, list):
        return [_walk_texts(item, change, f"{path}[{i}]") for i, item in enumerate(value)]
    if isinstance(value, dict):
        return {key: (_walk_texts(item, change, f"{path}.{key}" if path else key) if key not in ("date", "url", "at", "type", "section", "delta")
                      else item) for key, item in value.items()}
    return value


def _btc_card(part):
    return part.get("type") == "numbers" and any("BTC" in (card.get("label") or "") for card in part.get("cards") or ())


def p02(doc, english):
    """(doc, english, changed) for issue 1. `doc` holds the Japanese headline/lead/parts/sources/notes; `english` the edition or None."""
    previous, old_pct = None, None
    for part in doc["parts"]:
        for card in part.get("cards") or ():
            if "BTC" in (card.get("label") or "") and card.get("value") is not None and Decimal(str(card["value"])) == BTC_WRONG:
                previous = Decimal(str(card["previous"])) if card.get("previous") is not None else BTC_PREVIOUS
    if previous is None:
        return doc, english, False
    old_pct, new_pct = weekly_market.pct(BTC_WRONG, previous), weekly_market.pct(BTC_RIGHT, previous)

    def cards(parts, scale):
        for part in parts:
            for card in part.get("cards") or ():
                if "BTC" in (card.get("label") or "") and card.get("value") is not None and abs(card["value"] - scale(BTC_WRONG)) < 1e-9:
                    card["value"] = scale(BTC_RIGHT)
            for bar in part.get("bars") or ():
                if part.get("type") == "moves" and bar.get("label") == "BTC" and Decimal(str(bar.get("value"))) == old_pct:
                    bar["value"] = float(new_pct)

    def texts(path, text):
        return _pct_in_btc_sentences(_close_text(text), old_pct, new_pct)

    doc = json.loads(json.dumps(doc))
    cards(doc["parts"], float)
    doc = _walk_texts(doc, texts)
    if english is not None:
        english = json.loads(json.dumps(english))
        # A card the English edition restated in K USD, or one that kept dollars.
        for part in english.get("parts") or ():
            for card in part.get("cards") or ():
                if "BTC" in (card.get("label") or "") and card.get("value") is not None:
                    if abs(card["value"] - _english_scale(BTC_WRONG)) < 1e-9:
                        card["value"] = _english_scale(BTC_RIGHT)
        cards(english.get("parts") or [], float)
        english = _walk_texts(english, texts)
    return doc, english, True


def p17(doc, english):
    def ja(path, text):
        return text.replace(*P17_JA) if BTC_WORDS.search(text) or ".range" in path else text

    def en(path, text):
        return text.replace(*P17_EN) if BTC_WORDS.search(text) or ".range" in path else text

    def only_btc(value, change):
        value = json.loads(json.dumps(value))
        for i, part in enumerate(value.get("parts") or ()):
            btc = _btc_card(part)
            # The BTC card's range names no market (the card's label does); any other text is changed only where it names BTC.
            walked = _walk_texts(part, lambda path, text: change(path, text) if BTC_WORDS.search(text) else text, f"parts[{i}]")
            if btc:
                walked["cards"] = part["cards"]
                for j, card in enumerate(part["cards"]):
                    if "BTC" in (card.get("label") or "") and isinstance(card.get("range"), str):
                        card["range"] = change(f"parts[{i}].cards[{j}].range", card["range"])
            value["parts"][i] = walked
        for key in ("headline", "lead"):
            if isinstance(value.get(key), str) and BTC_WORDS.search(value[key]):
                value[key] = change(key, value[key])
        return value

    return only_btc(doc, ja), (only_btc(english, en) if english is not None else None)


def schedule_events(path=SCHEDULE_PATH):
    try:
        events = json.loads(Path(path).read_text(encoding="utf-8"))["events"]
    except (OSError, ValueError, KeyError):
        return {}
    import weekly_generator  # the generator's own title rule (「…（10月）」 -> 「…」), so names match what it wrote
    found = {}
    for event in events:
        try:
            moment = datetime.fromisoformat(event["at"].replace("Z", "+00:00"))
            key = (moment.astimezone(JST).date().isoformat(), weekly_generator.plain_title(event["titleJa"]))
        except (KeyError, ValueError, AttributeError, TypeError):
            continue
        found.setdefault(key, set()).add(moment.astimezone(timezone.utc).strftime("%Y-%m-%dT%H:%M:%SZ"))
    return {key: next(iter(moments)) for key, moments in found.items() if len(moments) == 1}


def p03(doc, english, events):
    doc = json.loads(json.dumps(doc))
    english = json.loads(json.dumps(english)) if english is not None else None
    for i, part in enumerate(doc["parts"]):
        if part.get("type") != "schedule":
            continue
        for j, item in enumerate(part.get("items") or ()):
            at = events.get((item.get("date"), item.get("name"))) if not item.get("at") else None
            if not at:
                continue
            item["at"] = at
            try:
                twin = english["parts"][i]["items"][j] if english is not None else None
            except (KeyError, IndexError, TypeError):
                twin = None
            if twin is not None and twin.get("date") == item["date"] and not twin.get("at"):
                twin["at"] = at
    return doc, english


FIELDS = ("headline", "lead", "parts", "sources", "notes")


def _doc(row):
    return {"headline": row["headline"], "lead": row["lead"], "parts": json.loads(row["parts"]), "sources": json.loads(row["sources"]),
            "notes": json.loads(row["notes"] or "[]")}


def _english(row):
    try:
        return json.loads(row["en"]) if row["en"] else None
    except ValueError:
        return None


def _diff(old, new, path=""):
    """[(path, old, new)] of every leaf that differs."""
    if isinstance(old, dict) and isinstance(new, dict):
        out = []
        for key in list(old) + [k for k in new if k not in old]:
            out += _diff(old.get(key), new.get(key), f"{path}.{key}" if path else key)
        return out
    if isinstance(old, list) and isinstance(new, list) and len(old) == len(new):
        return [d for i, (a, b) in enumerate(zip(old, new)) for d in _diff(a, b, f"{path}[{i}]")]
    return [] if old == new else [(path, old, new)]


def plan(db, events=None):
    """[{id, number, fix, field, path, old, new}] of every change and {row id: (new column values, new en_source or None)}, read only."""
    events = schedule_events() if events is None else events
    changes, updates = [], {}
    for row in db.execute("SELECT * FROM weekly_issues ORDER BY number IS NULL, number, created_at"):
        doc, english = _doc(row), _english(row)
        steps = []
        if (row["number"], row["date"]) == ISSUE_1:
            new_doc, new_en, _ = p02(doc, english)
            steps.append(("P02", new_doc, new_en))
            doc, english = new_doc, new_en
        if (row["number"], row["date"]) == ISSUE_2:
            new_doc, new_en = p17(doc, english)
            steps.append(("P17", new_doc, new_en))
            doc, english = new_doc, new_en
        new_doc, new_en = p03(doc, english, events)
        steps.append(("P03", new_doc, new_en))
        before_doc, before_en = _doc(row), _english(row)
        for fix, after_doc, after_en in steps:
            for path, old, new in _diff(before_doc, after_doc):
                changes.append({"id": row["id"], "number": row["number"], "fix": fix, "field": "ja", "path": path, "old": old, "new": new})
            if before_en is not None and after_en is not None:
                for path, old, new in _diff(before_en, after_en):
                    changes.append({"id": row["id"], "number": row["number"], "fix": fix, "field": "en", "path": path, "old": old, "new": new})
            before_doc, before_en = after_doc, after_en
        final_doc, final_en = steps[-1][1], steps[-1][2]
        if final_doc == _doc(row) and final_en == _english(row):
            continue
        values = {field: (final_doc[field] if field in ("headline", "lead") else json.dumps(final_doc[field], ensure_ascii=False)) for field in FIELDS}
        values["en"] = json.dumps(final_en, ensure_ascii=False) if final_en is not None else row["en"]
        source = None
        if row["en"] and row["en_source"] == weekly_issues.fingerprint(weekly_issues.row_issue(row)):
            source = weekly_issues.fingerprint({"date": row["date"], "headline": final_doc["headline"], "lead": final_doc["lead"],
                                                "parts": final_doc["parts"], "sources": final_doc["sources"]})
        updates[row["id"]] = (values, source, {field: row[field] for field in FIELDS + ("en",)})
    return changes, updates


def run(db_path, apply, events=None):
    """Plans (and with `apply`, makes) the changes on the database at `db_path`; one transaction. Returns (changes, counts)."""
    db = sqlite3.connect(str(db_path), timeout=30, isolation_level=None)
    db.row_factory = sqlite3.Row
    try:
        if apply:
            db.execute("BEGIN IMMEDIATE")
        changes, updates = plan(db, events)
        if apply:
            for row_id, (values, source, old) in updates.items():
                sets = ",".join(f"{field}=?" for field in values) + (",en_source=?" if source else "")
                where = " AND ".join(f"{field} IS ?" for field in old)
                cursor = db.execute(f"UPDATE weekly_issues SET {sets} WHERE id=? AND {where}",
                                    (*values.values(), *([source] if source else []), row_id, *old.values()))
                if cursor.rowcount != 1:
                    raise RuntimeError(f"weekly_issues id={row_id} changed while running")
            db.execute("COMMIT")
        counts = {}
        for change in changes:
            counts[change["fix"]] = counts.get(change["fix"], 0) + 1
        return changes, counts
    except BaseException:
        if apply and db.in_transaction:
            db.execute("ROLLBACK")
        raise
    finally:
        db.close()


ENV = "WEEKLY_FIXES_1213"


def run_from_env(db_path, env=os.environ, log=lambda line: print(line, flush=True)):
    """The monitor's start (service.py): WEEKLY_FIXES_1213=dry-run or apply runs this once and logs one JSON line per change (old and new value
    in full) and a summary. Unset or any other value does nothing. Never raises: the monitor always starts."""
    mode = (env.get(ENV) or "").strip()
    if mode not in ("dry-run", "apply"):
        return None
    try:
        changes, counts = run(db_path, mode == "apply")
        for change in changes:
            log(json.dumps({"event": ENV, "mode": mode, **change}, ensure_ascii=False))
        log(json.dumps({"event": ENV, "mode": mode, "summary": True, "changed" if mode == "apply" else "would_change": len(changes),
                        "by_fix": counts}, ensure_ascii=False))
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
    changes, counts = run(args.db, args.apply)
    for change in changes:
        print(f"{change['fix']}\tissue {change['number']}\t{change['field']}:{change['path']}\t"
              f"{json.dumps(change['old'], ensure_ascii=False)}  ->  {json.dumps(change['new'], ensure_ascii=False)}")
    summary = ", ".join(f"{fix} {n}" for fix, n in sorted(counts.items())) or "nothing to change"
    print(("APPLIED " if args.apply else "DRY RUN ") + f"{len(changes)} change(s): {summary}")


if __name__ == "__main__":
    main()
