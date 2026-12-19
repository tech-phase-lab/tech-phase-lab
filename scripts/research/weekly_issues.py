"""週刊 Tech Phase PRO: structured issues (owner, Nov 2).

An issue = headline, "今週のひとこと", a list of parts chosen for that week, and sources. A draft is written by the weekly
generator (or by hand), read and fixed by the owner, and published; the number goes up by one at each publication. Numbers on a
card are stored as numbers: the change (+13.4% / -0.75pt) is calculated by the screen, never written by the model."""

import hashlib
import json
import math
import re
import sqlite3
import uuid
from datetime import date as Date, datetime, timedelta, timezone

JST = timezone(timedelta(hours=9))
ISSUE_ID = re.compile(r"[a-f0-9]{8}-[a-f0-9]{4}-4[a-f0-9]{3}-[89ab][a-f0-9]{3}-[a-f0-9]{12}")
TONES = {"up", "down", "flat"}
MAX_PARTS = 12
ARCHIVE_AFTER_DAYS = 28  # owner, Nov 29: a draft older than four weeks leaves the panel for the archive


def stamp():
    return datetime.now(timezone.utc).isoformat(timespec="milliseconds")


def today():
    return datetime.now(JST).date().isoformat()


def connect(path):
    db = sqlite3.connect(path, timeout=20)
    db.row_factory = sqlite3.Row
    db.executescript("""
      CREATE TABLE IF NOT EXISTS weekly_issues(
        id TEXT PRIMARY KEY, number INTEGER, status TEXT NOT NULL CHECK(status IN ('draft','published')),
        date TEXT NOT NULL, headline TEXT NOT NULL, lead TEXT NOT NULL, parts TEXT NOT NULL, sources TEXT NOT NULL,
        notes TEXT NOT NULL DEFAULT '[]', auto INTEGER NOT NULL DEFAULT 0,
        created_at TEXT NOT NULL, updated_at TEXT NOT NULL, published_at TEXT);
      CREATE UNIQUE INDEX IF NOT EXISTS idx_weekly_number ON weekly_issues(number) WHERE number IS NOT NULL;
      CREATE INDEX IF NOT EXISTS idx_weekly_status ON weekly_issues(status,number DESC,created_at DESC);
      CREATE TABLE IF NOT EXISTS weekly_settings(
        id INTEGER PRIMARY KEY CHECK(id=1), auto_publish INTEGER NOT NULL DEFAULT 0, next_number INTEGER NOT NULL DEFAULT 1);
      INSERT OR IGNORE INTO weekly_settings(id) VALUES(1);
    """)
    # The weekly auto-draft (Nov 4): off until the owner turns it on; Saturday 08:00 Japan time unless changed.
    have = {row[1] for row in db.execute("PRAGMA table_info(weekly_settings)")}
    for column, definition in (("generate_enabled", "INTEGER NOT NULL DEFAULT 0"), ("generate_hour", "INTEGER NOT NULL DEFAULT 8"),
                               ("last_generated_week", "TEXT"), ("attempt_week", "TEXT"), ("attempts", "INTEGER NOT NULL DEFAULT 0"),
                               ("next_attempt_at", "REAL NOT NULL DEFAULT 0")):
        if column not in have:
            db.execute(f"ALTER TABLE weekly_settings ADD COLUMN {column} {definition}")
    # The archive (owner, Nov 29): a draft (or a replaced issue) the panel no longer shows, kept so it can be brought back.
    columns = {row[1] for row in db.execute("PRAGMA table_info(weekly_issues)")}
    if "archived_at" not in columns:
        db.execute("ALTER TABLE weekly_issues ADD COLUMN archived_at TEXT")
    # The owner's request for a remade draft (owner, Nov 29: 「直してほしいところ」), shown with the draft. Never shown to readers.
    if "owner_request" not in columns:
        db.execute("ALTER TABLE weekly_issues ADD COLUMN owner_request TEXT NOT NULL DEFAULT ''")
    # The English edition (owner, Nov 30; weekly_translate.py): the edition, the fingerprint of the Japanese it was made from, whether it is
    # asked for ('wanted') / made ('done') / failed, and the fingerprint last sent (never sent twice by itself).
    for column in ("en", "en_source", "en_state", "en_attempt"):
        if column not in columns:
            db.execute(f"ALTER TABLE weekly_issues ADD COLUMN {column} TEXT NOT NULL DEFAULT ''")
    # Dec 1 (owner): a failed request is tried once more about ten minutes later, and texts that fail the checks are asked once more; the
    # counts belong to the Japanese in en_attempt. en_kept: the texts still failing the checks after that (the English is then not shown).
    for column, kind in (("en_failures", "INTEGER NOT NULL DEFAULT 0"), ("en_retry_at", "REAL NOT NULL DEFAULT 0"), ("en_kept", "TEXT NOT NULL DEFAULT ''"),
                         # The version of the checks a 'checks' result came from (weekly_translate.CHECKS_VERSION): a corrected checker asks once more.
                         ("en_checks_version", "TEXT NOT NULL DEFAULT ''")):
        if column not in columns:
            db.execute(f"ALTER TABLE weekly_issues ADD COLUMN {column} {kind}")
    # The short one-line titles of the past-issues list (owner, Dec 6), Japanese and English; '' when none passed the checks (list_title).
    for column in ("list_title", "list_title_en"):
        if column not in columns:
            db.execute(f"ALTER TABLE weekly_issues ADD COLUMN {column} TEXT NOT NULL DEFAULT ''")
    db.commit()
    return db


# ---- checking what is written ------------------------------------------------

# A paragraph break the model wrote escaped once too often: the two characters backslash + n, which the page showed as they are
# (review, Dec 1: "\\n" inside the Dell and Nvidia texts). Turned into a real line break where an issue is saved and where a stored one
# is read, and nowhere else: no other text of the site is touched.
_ESCAPED_BREAK = re.compile(r"\\r\\n|\\n")


def breaks(value):
    """`value` with every escaped line break made a real one: strings, and the strings inside lists and dicts (an issue's parts)."""
    if isinstance(value, str):
        return _ESCAPED_BREAK.sub("\n", value)
    if isinstance(value, list):
        return [breaks(item) for item in value]
    if isinstance(value, dict):
        return {key: breaks(item) for key, item in value.items()}
    return value


def _text(value, field, limit, required=True):
    if value is None and not required:
        return ""
    if not isinstance(value, str) or "\x00" in value:
        raise ValueError(f"invalid-weekly-{field}")
    value = breaks(value).strip()
    if (required and not value) or len(value) > limit:
        raise ValueError(f"invalid-weekly-{field}")
    return value


def _number(value, field, required=False):
    if value is None:
        if required:
            raise ValueError(f"invalid-weekly-{field}")
        return None
    if type(value) not in (int, float) or not math.isfinite(value) or abs(value) > 1e13:
        raise ValueError(f"invalid-weekly-{field}")
    return value


def _list(value, field, limit):
    if not isinstance(value, list) or len(value) > limit:
        raise ValueError(f"invalid-weekly-{field}")
    return value


SECTIONS = ("summary", "earnings", "indicators", "market", "schedule")


def _bad(field):
    raise ValueError(f"invalid-weekly-{field}")


def _schedule_at(value, day):
    """The event's moment as UTC 'YYYY-MM-DDTHH:MM:SSZ' (owner, Dec 12: P03, the English page shows the U.S. Eastern date), or None. Kept only
    when it falls on the item's Japan date, which stays the date of record (a moment that disagrees with it is dropped, never trusted)."""
    if not isinstance(value, str) or len(value) > 40:
        return None
    try:
        moment = datetime.fromisoformat(value.replace("Z", "+00:00"))
    except ValueError:
        return None
    if moment.tzinfo is None or moment.astimezone(JST).date() != day:
        return None
    return moment.astimezone(timezone.utc).strftime("%Y-%m-%dT%H:%M:%SZ")


def _part(raw):
    """One part, strictly. `section` (where it sits in the reading order) is optional so that issues saved before it existed still load."""
    if not isinstance(raw, dict):
        raise ValueError("invalid-weekly-part")
    part = _part_body(raw)
    section = raw.get("section")
    if section is not None:
        if section not in SECTIONS:
            raise ValueError("invalid-weekly-section")
        part["section"] = section
    return part


def _part_body(raw):
    kind = raw.get("type")
    if kind == "highlight":
        return {"type": "highlight", "text": _text(raw.get("text"), "highlight", 200)}
    part = {"type": kind, "heading": _text(raw.get("heading"), "heading", 80)}
    if kind == "text":
        part["body"] = _text(raw.get("body"), "body", 3000)
        if raw.get("tickers") is not None:  # the companies the text is about; the page shows their photos
            tickers = _list(raw.get("tickers"), "tickers", 2)
            if not all(isinstance(t, str) and re.fullmatch(r"[A-Z]{1,6}", t) for t in tickers):
                raise ValueError("invalid-weekly-tickers")
            part["tickers"] = tickers
        if raw.get("items") is not None:  # the takeaway cards: each sentence with the kind of material it rests on (picks its icon)
            part["items"] = [{"text": _text(item.get("text") if isinstance(item, dict) else None, "item", 200),
                              "kind": item.get("kind") if item.get("kind") in ("earnings", "indicators", "market") else _bad("item-kind")}
                             for item in _list(raw.get("items"), "items", 3)]
        if raw.get("breadth") is not None:  # how many of the covered stocks rose and fell this week (owner, Dec 19), computed from closes
            breadth = raw.get("breadth")
            counts = {key: breadth.get(key) if isinstance(breadth, dict) else None for key in ("total", "up", "down")}
            if not all(type(value) is int and 0 <= value <= 500 for value in counts.values()) or counts["up"] + counts["down"] > counts["total"] or not counts["total"]:
                raise ValueError("invalid-weekly-breadth")
            if breadth.get("watched") is not None or breadth.get("left") is not None:
                watched, left = breadth.get("watched"), _list(breadth.get("left") or [], "left", 30)
                if type(watched) is not int or not all(isinstance(t, str) and re.fullmatch(r"[A-Z]{1,6}", t) for t in left) or watched != counts["total"] + len(left):
                    raise ValueError("invalid-weekly-breadth")
                counts.update(watched=watched, left=left)
            part["breadth"] = counts
    elif kind == "numbers":
        cards = []
        for card in _list(raw.get("cards"), "cards", 8):
            if not isinstance(card, dict):
                raise ValueError("invalid-weekly-card")
            delta = card.get("delta")
            if delta not in (None, "pct", "pt"):
                raise ValueError("invalid-weekly-delta")
            item = {"label": _text(card.get("label"), "label", 40), "value": _number(card.get("value"), "value"), "outlook": _number(card.get("outlook"), "outlook"),
                    "previous": _number(card.get("previous"), "previous"), "unit": _text(card.get("unit"), "unit", 12, False), "outlookUnit": _text(card.get("outlookUnit"), "unit", 12, False),
                    "range": _text(card.get("range"), "range", 80, False), "delta": delta}
            if item["value"] is None and item["outlook"] is None:
                raise ValueError("invalid-weekly-card")
            if card.get("digits") is not None:  # fixed decimals (prices: 79.30, not 79.3), owner Nov 21
                if card["digits"] not in (0, 1, 2) or type(card["digits"]) is not int:
                    raise ValueError("invalid-weekly-digits")
                item["digits"] = card["digits"]
            cards.append(item)
        part["cards"] = cards
        part["note"] = _text(raw.get("note"), "note", 600, False)
        if raw.get("compare") is not None:  # result / forecast / previous bars, built by the program from checked figures
            groups = []
            for row in _list(raw.get("compare"), "compare", 8):
                if not isinstance(row, dict):
                    raise ValueError("invalid-weekly-compare")
                values = [{"name": _text(v.get("name") if isinstance(v, dict) else None, "name", 8), "value": _number(v.get("value") if isinstance(v, dict) else None, "value", True)}
                          for v in _list(row.get("values"), "values", 3)]
                if len(values) < 2:
                    raise ValueError("invalid-weekly-compare")
                groups.append({"label": _text(row.get("label"), "label", 40), "unit": _text(row.get("unit"), "unit", 12, False), "values": values})
            part["compare"] = groups
    elif kind == "timeline":
        points = []
        for point in _list(raw.get("points"), "points", 12):
            if not isinstance(point, dict) or point.get("tone", "flat") not in TONES:
                raise ValueError("invalid-weekly-point")
            points.append({"when": _text(point.get("when"), "when", 30), "event": _text(point.get("event"), "event", 120), "comment": _text(point.get("comment"), "comment", 200, False), "tone": point.get("tone", "flat")})
        part["points"] = points
    elif kind == "schedule":
        items = []
        for item in _list(raw.get("items"), "items", 10):
            if not isinstance(item, dict):
                raise ValueError("invalid-weekly-item")
            try:
                day = Date.fromisoformat(item.get("date"))
            except (TypeError, ValueError):
                raise ValueError("invalid-weekly-date") from None
            entry = {"date": day.isoformat(), "name": _text(item.get("name"), "name", 80), "comment": _text(item.get("comment"), "comment", 200, False)}
            at = _schedule_at(item.get("at"), day)
            if at:
                entry["at"] = at
            items.append(entry)
        part["items"] = items
    elif kind == "moves":
        # The week's moves as bars left (down) and right (up) of zero, built by the program from computed closes (owner, Nov 21: "文字ばかり").
        bars = []
        for bar in _list(raw.get("bars"), "bars", 12):
            if not isinstance(bar, dict) or bar.get("group") not in (None, "index", "asset", "stock"):
                raise ValueError("invalid-weekly-bar")
            value = _number(bar.get("value"), "bar", True)
            if abs(value) > 1000:
                raise ValueError("invalid-weekly-bar")
            bars.append({"label": _text(bar.get("label"), "label", 30), "value": value, "group": bar.get("group") or "index"})
        if not bars:
            raise ValueError("invalid-weekly-bars")
        part.update(unit=_text(raw.get("unit"), "unit", 12, False), bars=bars, note=_text(raw.get("note"), "note", 200, False))
    elif kind == "chart":
        bars = []
        for bar in _list(raw.get("bars"), "bars", 10):
            value = _number(bar.get("value") if isinstance(bar, dict) else None, "bar", True)
            if value < 0:
                raise ValueError("invalid-weekly-bar")
            bars.append({"label": _text(bar.get("label"), "label", 30), "value": value})
        part.update(title=_text(raw.get("title"), "title", 60, False), unit=_text(raw.get("unit"), "unit", 12, False), bars=bars, note=_text(raw.get("note"), "note", 200, False))
    else:
        raise ValueError("invalid-weekly-part-type")
    return part


def validate(value):
    """A strict copy of an issue: only the known parts and fields, whatever was sent."""
    if not isinstance(value, dict):
        raise ValueError("invalid-weekly-issue")
    parts = [_part(raw) for raw in _list(value.get("parts", []), "parts", MAX_PARTS)]
    sources = []
    for source in _list(value.get("sources", []), "sources", 30):
        url = source.get("url") if isinstance(source, dict) else None
        if not isinstance(url, str) or not re.fullmatch(r"https://[^\s]{1,990}", url):
            raise ValueError("invalid-weekly-source")
        entry = {"title": _text(source.get("title"), "source", 180), "url": url}
        if source.get("titleEn"):  # the source's own English title (Dec 13): the English edition falls back to it
            entry["titleEn"] = _text(source.get("titleEn"), "source", 180)
        sources.append(entry)
    notes = [_text(note, "note", 300) for note in _list(value.get("notes", []), "notes", 60)]
    day = value.get("date") or today()
    try:
        day = Date.fromisoformat(day).isoformat()
    except (TypeError, ValueError):
        raise ValueError("invalid-weekly-date") from None
    return {"date": day, "headline": _text(value.get("headline"), "headline", 120), "lead": _text(value.get("lead"), "lead", 400), "parts": parts, "sources": sources, "notes": notes}


# ---- the past-issues list title (owner, Dec 6) ----------------------------------

# The list shows a short title of its own; the issue's headline (the top of the issue page) is not changed. A title is a heading of about
# 20 characters (a half-width character counts as half), never a sentence, without brackets, and on one line of the list at a 360px-wide
# screen. One that fails is not used (never cut with "…"): the generator takes its next candidate, and the list falls back.
LIST_TITLE_UNITS = 22  # "20文字くらいまで": full-width characters count 1, half-width 0.5
# The width the title has in the list at 360px is 264px (the screen minus the page, list and row paddings and borders, measured on the built
# page, Dec 6); 8px are kept for fonts that draw a little wider. The estimated widths of the characters at the list's 13.5px are rounded up
# so an estimate that passes fits (the page also swaps a title that still would not fit for the number and date).
LIST_TITLE_WIDTH = 256
LIST_TITLE_FONT = 13.5
_NARROW = {" ": 0.3, ".": 0.3, ",": 0.3, ":": 0.3, ";": 0.3, "'": 0.25, "!": 0.3, "|": 0.3, "i": 0.28, "l": 0.28, "j": 0.3, "I": 0.32,
           "f": 0.36, "t": 0.38, "r": 0.4, "-": 0.4, "%": 0.95, "&": 0.75, "+": 0.62, "/": 0.4, "$": 0.6, "m": 0.9, "w": 0.8, "M": 0.9, "W": 1.0}
_BRACKETS = re.compile(r"[()（）\[\]［］{}｛｝「」『』【】〔〕〈〉《》<>＜＞\"“”‘’]")
_JAPANESE = re.compile(r"[\u3040-\u30ff\u3400-\u9fff\uff01-\uff60]")
# A sentence, not a heading: a closing stop, or a predicate ending (〜しました, 〜でした, 〜です, 〜した ...).
_SENTENCE_JA = re.compile(r"(?:[。．！？!?]|です|ます|ました|でした|ません|でしょう|だった|である|した|った|いた|えた|けた|れた|ている|ていた)$")
_SENTENCE_EN = re.compile(r"(?:[!?]|[a-z]{2,}\.)$")


def _wide(char):
    return bool(_JAPANESE.match(char)) or ord(char) > 0x2E7F


def list_title_width(text):
    """The estimated width in px of `text` in the past-issues list (13.5px), never smaller than the drawn width."""
    em = 0.0
    for char in text:
        if _wide(char):
            em += 1.0
        elif char in _NARROW:
            em += _NARROW[char]
        elif char.isupper() or char.isdigit():
            em += 0.68 if char.isupper() else 0.6
        else:
            em += 0.58
    return em * LIST_TITLE_FONT


def list_title_fits(text):
    return list_title_width(text) <= LIST_TITLE_WIDTH


def list_title(value, lang="ja"):
    """`value` as a list title when it passes every rule of the owner's Dec 6 note, else '' (never shortened here)."""
    if not isinstance(value, str) or "\x00" in value:
        return ""
    value = re.sub(r"\s+", " ", value).strip()
    if not value or _BRACKETS.search(value) or not list_title_fits(value):
        return ""
    if lang == "ja":
        units = sum(1 if _wide(char) else 0.5 for char in value)
        return value if units <= LIST_TITLE_UNITS and not _SENTENCE_JA.search(value) else ""
    return value if not _JAPANESE.search(value) and len(value) <= 2 * LIST_TITLE_UNITS and not _SENTENCE_EN.search(value) else ""


# Issues 1 and 2 were published before list titles existed; the owner wrote their list titles (Dec 6). Keyed by number and date, so an issue
# that replaces one of them keeps its own.
OWNER_LIST_TITLES = {(1, "2026-11-28"): ("QQQ +7.0%、半導体ETF +10.0%", "QQQ +7.0%, Chip ETF +10.0%"),
                     (2, "2026-12-05"): ("雇用の弱さとAI株の選別が交錯", "Weak jobs, choosier AI stocks")}


def _short_date(day):
    try:
        day = Date.fromisoformat(day)
    except (TypeError, ValueError):
        return ""
    return f"{day.month:02d}/{day.day:02d}"


def list_titles(row, edition=None):
    """(Japanese, English) list titles of a published issue: the generated one, else the owner's (issues 1 and 2), else the headline when it
    fits one line, else the number and the date (never a wrapped or cut title)."""
    owner = OWNER_LIST_TITLES.get((row["number"], row["date"]), ("", ""))
    headline = breaks(row["headline"]).strip()
    english = (edition or {}).get("headline", "").strip()
    ja = (list_title(row["list_title"]) or list_title(owner[0]) or (headline if list_title_fits(headline) and "\n" not in headline else "")
          or f"第{row['number']}号 · {_short_date(row['date'])}")
    en = (list_title(row["list_title_en"], "en") or list_title(owner[1], "en") or (english if english and list_title_fits(english) and "\n" not in english else "")
          or f"Issue {row['number']} · {_short_date(row['date'])}")
    return ja, en


# ---- the English edition ------------------------------------------------------

def row_issue(row):
    return {"date": row["date"], "headline": row["headline"], "lead": row["lead"], "parts": json.loads(row["parts"]), "sources": json.loads(row["sources"])}


def fingerprint(issue):
    """The Japanese reader-facing content: an English edition is valid only for this exact text (an owner's edit makes it stale at once)."""
    value = {key: issue[key] for key in ("date", "headline", "lead", "parts", "sources")}
    return hashlib.sha256(json.dumps(value, ensure_ascii=False, sort_keys=True).encode()).hexdigest()


def english_edition(row):
    """The stored English edition when it still belongs to the row's Japanese and every text in it is English, else None (the reader then
    gets the Japanese). Dec 1 (owner): an English issue with Japanese sentences mixed in is never shown."""
    if not row["en"] or row["en_source"] != fingerprint(row_issue(row)):
        return None
    try:
        edition = json.loads(row["en"])
    except ValueError:
        return None
    return None if edition.get("kept") else edition


MAX_FAILURES = 2  # the first request and one more, about ten minutes later (owner, Dec 1)
# The version of the translation checks (weekly_translate.check); a 'checks' result from an earlier version is asked once more.
# 2026-12-01b: a plural such as ETFs keeps its term (issue 1's headline).
# 2026-12-13: CPI, PPI, PCE and FOMC may be written out (the 12/5 and 12/12 issues were left in Japanese); failed published issues retried once.
# 2026-12-13b: a source title that fails the checks takes its original English instead of holding back the edition (issue 3, s3.title).
# 2026-12-13c: checks repair instead of holding back (owner); every issue left without English is translated again.
CHECKS_VERSION = "2026-12-13c"


def english_kept(row):
    try:
        return json.loads(row["en_kept"] or "[]") or (json.loads(row["en"]).get("kept", []) if row["en"] else [])
    except ValueError:
        return []


def english_state(row):
    """For the owner's panel: 'fresh' (matches the Japanese), 'pending' (asked for, or a published issue the service will translate),
    'retry' (the request for this Japanese failed; tried once more about ten minutes later), 'failed' (it failed again), 'checks' (some texts
    failed the number and name checks twice; readers get the Japanese), 'stale' (made from an earlier Japanese) or 'none'."""
    current = fingerprint(row_issue(row))
    if english_edition(row) is not None:
        return "fresh"
    if row["en_attempt"] == current:
        if row["en_checks_version"] != CHECKS_VERSION and (row["en_state"] == "checks" or (row["en_state"] == "failed" and row["status"] == "published")):
            return "pending"  # made by earlier checks (or failed before them): asked once more
        if row["en_state"] in ("checks", "done"):  # "done" here: an edition made before Dec 1 with Japanese texts left in it
            return "checks"
        if row["en_state"] == "failed":
            return "retry" if row["en_failures"] < MAX_FAILURES or row["status"] == "published" else "failed"  # published: tried until it works
        return "pending"
    if row["en_state"] == "wanted" or row["status"] == "published":
        return "pending"
    return "stale" if row["en"] else "none"


def _english_for_reader(edition):
    return {key: edition[key] for key in ("headline", "lead", "parts", "sources")}


# ---- reading -----------------------------------------------------------------

def _issue(row, owner=False):
    # Issues saved before escaped breaks were fixed on saving (issue 1) are fixed here, on reading; the stored row is left as it is.
    value = {"id": row["id"], "number": row["number"], "status": row["status"], "date": row["date"], "headline": breaks(row["headline"]), "lead": breaks(row["lead"]),
             "parts": breaks(json.loads(row["parts"])), "sources": json.loads(row["sources"])}
    edition = english_edition(row)
    if edition:  # the English reader's copy (owner, Nov 30); absent while missing or stale, and the page shows the Japanese
        value["en"] = breaks(_english_for_reader(edition))
    if owner:
        value.update(notes=json.loads(row["notes"]), auto=bool(row["auto"]), updatedAt=row["updated_at"], createdAt=row["created_at"],
                     archivedAt=row["archived_at"], request=row["owner_request"],
                     english={"state": english_state(row), "kept": english_kept(row) if row["en_attempt"] == fingerprint(row_issue(row)) else []})
    return value


def week_of(day):
    """The trading week an issue date belongs to, as its Friday (the same rule as weekly_market.week_of: a Saturday issue is about the
    Monday..Friday just before it, and so is every date up to the next Friday)."""
    day = Date.fromisoformat(day) if isinstance(day, str) else day
    return (day - timedelta(days=(day.weekday() - 4) % 7 or 7)).isoformat()


def same_week(db, day, status=None, archived=False):
    """The issues whose date falls in the same week as `day` (newest first); archived drafts only when asked."""
    rows = db.execute("SELECT * FROM weekly_issues WHERE (? IS NULL OR status=?) ORDER BY created_at DESC", (status, status)).fetchall()
    week = week_of(day)
    return [row for row in rows if week_of(row["date"]) == week and (archived or row["archived_at"] is None)]


def settings(db):
    row = db.execute("SELECT * FROM weekly_settings WHERE id=1").fetchone()
    return {"autoPublish": bool(row["auto_publish"]), "nextNumber": row["next_number"], "generateEnabled": bool(row["generate_enabled"]),
            "generateHour": row["generate_hour"], "lastGenerated": row["last_generated_week"]}


def member_issues(db, number=None, limit=6, before=None):
    """What a PRO member reads: published issues only, newest first; the one asked for (or the latest) in full."""
    limit = max(1, min(int(limit), 30))
    if number is not None and (type(number) is not int or number < 1):
        raise ValueError("invalid-weekly-number")
    if before is not None and (type(before) is not int or before < 1):
        raise ValueError("invalid-weekly-number")
    rows = db.execute("SELECT * FROM weekly_issues WHERE status='published' AND (? IS NULL OR number<?) ORDER BY number DESC LIMIT ?", (before, before, limit + 1)).fetchall()
    latest = db.execute("SELECT MAX(number) FROM weekly_issues WHERE status='published'").fetchone()[0]
    shown = db.execute("SELECT * FROM weekly_issues WHERE status='published' AND number=?", (number if number is not None else latest,)).fetchone() if latest else None
    listed = []
    for row in rows[:limit]:
        edition = english_edition(row)
        short, short_en = list_titles(row, edition)
        listed.append({"number": row["number"], "date": row["date"], "headline": row["headline"], **({"headlineEn": edition["headline"]} if edition else {}),
                       "listTitle": short, "listTitleEn": short_en})
    return {"issues": listed, "hasMore": len(rows) > limit,
            "latest": latest, "issue": _issue(shown) if shown else None}


def tidy(db, day=None):
    """Owner, Nov 29: the panel shows only what needs attention. A draft left over from before its week's issue was published, and a draft
    older than four weeks, go to the archive (still restorable, still deletable). A draft written or brought back after the publication (to
    replace the issue) stays, and so does an old draft brought back in the last four weeks."""
    day = Date.fromisoformat(day or today())
    published = {}
    for row in db.execute("SELECT date,published_at FROM weekly_issues WHERE status='published'"):
        week = week_of(row["date"])
        published[week] = max(published.get(week, ""), row["published_at"] or "")
    now, cutoff = stamp(), (day - timedelta(days=ARCHIVE_AFTER_DAYS)).isoformat()
    with db:
        for row in db.execute("SELECT id,date,updated_at FROM weekly_issues WHERE status='draft' AND archived_at IS NULL").fetchall():
            touched = row["updated_at"] or ""
            if max(row["date"], touched[:10]) < cutoff or touched < published.get(week_of(row["date"]), ""):
                db.execute("UPDATE weekly_issues SET archived_at=? WHERE id=?", (now, row["id"]))


def owner_view(db, day=None):
    tidy(db, day)
    drafts = db.execute("SELECT * FROM weekly_issues WHERE status='draft' AND archived_at IS NULL ORDER BY created_at DESC LIMIT 30").fetchall()
    archive = db.execute("SELECT * FROM weekly_issues WHERE archived_at IS NOT NULL ORDER BY date DESC, created_at DESC LIMIT 40").fetchall()
    return {"drafts": [_issue(row, True) for row in drafts], "archive": [_issue(row, True) for row in archive], "settings": settings(db)}


def recent_drafts(db, hours=3):
    since = (datetime.now(timezone.utc) - timedelta(hours=hours)).isoformat(timespec="milliseconds")
    rows = db.execute("SELECT id,created_at FROM weekly_issues WHERE status='draft' AND archived_at IS NULL AND created_at>=? ORDER BY created_at DESC", (since,)).fetchall()
    return [{"id": row["id"], "createdAt": row["created_at"]} for row in rows]


def recent_published(db, hours=3):
    """Issues published in the last hours, for the "new issue" phone notice (Nov 4)."""
    since = (datetime.now(timezone.utc) - timedelta(hours=hours)).isoformat(timespec="milliseconds")
    rows = db.execute("SELECT id,number,published_at FROM weekly_issues WHERE status='published' AND published_at>=? ORDER BY published_at DESC", (since,)).fetchall()
    return [{"id": row["id"], "number": row["number"], "publishedAt": row["published_at"]} for row in rows]


# ---- writing -----------------------------------------------------------------

def _row(db, issue_id):
    if not isinstance(issue_id, str) or not ISSUE_ID.fullmatch(issue_id):
        raise ValueError("invalid-weekly-id")
    row = db.execute("SELECT * FROM weekly_issues WHERE id=?", (issue_id,)).fetchone()
    if not row:
        raise ValueError("weekly-not-found")
    return row


def _publish(db, issue_id, now, replace=False):
    """Publish one draft. Owner, Nov 29: never two published issues for one week. When the week already has one, publishing is refused
    (weekly-week-published) unless the owner chose to replace it: the old issue then goes back to the archive as a draft (restorable) and the
    new one takes its number. The week's other drafts are archived."""
    row = _row(db, issue_id)
    before = [other for other in same_week(db, row["date"], "published") if other["id"] != issue_id]
    if before and not replace:
        raise ValueError("weekly-week-published")
    if before:
        number = min(other["number"] for other in before)
        for other in before:
            db.execute("UPDATE weekly_issues SET status='draft',number=NULL,published_at=NULL,archived_at=?,updated_at=? WHERE id=?", (now, now, other["id"]))
    else:
        config = db.execute("SELECT next_number FROM weekly_settings WHERE id=1").fetchone()
        highest = db.execute("SELECT COALESCE(MAX(number),0) FROM weekly_issues").fetchone()[0]
        number = max(config["next_number"], highest + 1)
        db.execute("UPDATE weekly_settings SET next_number=? WHERE id=1", (number + 1,))
    db.execute("UPDATE weekly_issues SET status='published',number=?,published_at=?,archived_at=NULL,updated_at=? WHERE id=?", (number, now, now, issue_id))
    # Published without a current English edition (none yet, or the owner edited the Japanese after it was made): ask for it again
    # (owner, Nov 30). The service makes it in the background; until then English readers see the Japanese.
    # Dec 13 (owner: every issue gets its English by itself): the tries a draft used up (a failed request, texts that failed the checks)
    # do not count against the published issue, which gets one fresh round (at most three requests) of its own.
    if english_edition(row) is None:
        db.execute("UPDATE weekly_issues SET en_state='wanted',en_attempt='',en_failures=0,en_retry_at=0,en_kept='' WHERE id=?", (issue_id,))
    for other in same_week(db, row["date"], "draft"):
        if other["id"] != issue_id:
            db.execute("UPDATE weekly_issues SET archived_at=? WHERE id=?", (now, other["id"]))


def save_draft(db, payload):
    """Create a draft, or fix an existing draft. A draft from the generator (auto=true) is published at once when the owner turned that on."""
    value = validate(payload)
    now = stamp()
    with db:
        db.execute("BEGIN IMMEDIATE")
        if payload.get("id") is None:
            issue_id = str(uuid.uuid4())
            # The request is the generator's record of what the owner asked for; a person's later edit of the draft never changes it.
            request = _text(payload.get("request"), "request", 200, False) if payload.get("auto") is True else ""
            # A generated draft asks for its English edition at once (owner, Nov 30: translate when the draft is made or made again).
            # The list titles come with a generated draft (owner, Dec 6); one that fails the rules is not stored and the list falls back.
            db.execute("INSERT INTO weekly_issues(id,status,date,headline,lead,parts,sources,notes,auto,owner_request,created_at,updated_at,en_state,list_title,list_title_en) VALUES(?,'draft',?,?,?,?,?,?,?,?,?,?,?,?,?)",
                       (issue_id, value["date"], value["headline"], value["lead"], json.dumps(value["parts"], ensure_ascii=False), json.dumps(value["sources"], ensure_ascii=False),
                        json.dumps(value["notes"], ensure_ascii=False), int(payload.get("auto") is True), request, now, now, "wanted" if payload.get("auto") is True else "",
                        list_title(payload.get("listTitle")), list_title(payload.get("listTitleEn"), "en")))
            # Automatic publication (owner, Nov 29): only the Saturday run's draft, and only when the week has no published issue yet.
            if (payload.get("auto") is True and payload.get("publishNow", True) is True and settings(db)["autoPublish"]
                    and not same_week(db, value["date"], "published")):
                _publish(db, issue_id, now)
        else:
            row = _row(db, payload["id"])
            if row["status"] != "draft":
                raise ValueError("weekly-already-published")
            if row["archived_at"] is not None:
                raise ValueError("weekly-archived")
            issue_id = row["id"]
            db.execute("UPDATE weekly_issues SET date=?,headline=?,lead=?,parts=?,sources=?,notes=?,updated_at=? WHERE id=?",
                       (value["date"], value["headline"], value["lead"], json.dumps(value["parts"], ensure_ascii=False), json.dumps(value["sources"], ensure_ascii=False),
                        json.dumps(value["notes"], ensure_ascii=False), now, issue_id))
    return {"item": _issue(db.execute("SELECT * FROM weekly_issues WHERE id=?", (issue_id,)).fetchone(), True)}


def restore(db, payload):
    """Bring a draft back as the week's current draft (owner, Nov 29): from the archive, or an earlier version of the week. The week's other
    drafts go to the archive in its place, so nothing is lost and one draft per week is shown. Its content is not changed."""
    with db:
        db.execute("BEGIN IMMEDIATE")
        row = _row(db, payload.get("id"))
        if row["status"] != "draft":
            raise ValueError("weekly-already-published")
        now = stamp()
        for other in same_week(db, row["date"], "draft"):
            if other["id"] != row["id"]:
                db.execute("UPDATE weekly_issues SET archived_at=? WHERE id=?", (now, other["id"]))
        # Brought back to the front: its creation stamp is kept; the panel orders the week's drafts by it, so the others are archived instead.
        db.execute("UPDATE weekly_issues SET archived_at=NULL,updated_at=? WHERE id=?", (now, row["id"]))
    return {"item": _issue(db.execute("SELECT * FROM weekly_issues WHERE id=?", (row["id"],)).fetchone(), True)}


def publish(db, payload):
    with db:
        db.execute("BEGIN IMMEDIATE")
        row = _row(db, payload.get("id"))
        if row["status"] != "draft":
            raise ValueError("weekly-already-published")
        if row["archived_at"] is not None:
            raise ValueError("weekly-archived")
        if not json.loads(row["parts"]) and not row["lead"]:
            raise ValueError("weekly-empty")
        if payload.get("replace") not in (None, True, False):
            raise ValueError("invalid-weekly-replace")
        _publish(db, row["id"], stamp(), payload.get("replace") is True)
    return {"item": _issue(db.execute("SELECT * FROM weekly_issues WHERE id=?", (row["id"],)).fetchone(), True)}


def delete(db, payload):
    with db:
        row = _row(db, payload.get("id"))
        db.execute("DELETE FROM weekly_issues WHERE id=?", (row["id"],))
    return {"deleted": row["id"]}


def save_settings(db, payload):
    with db:
        if "autoPublish" in payload:
            if type(payload["autoPublish"]) is not bool:
                raise ValueError("invalid-weekly-settings")
            db.execute("UPDATE weekly_settings SET auto_publish=? WHERE id=1", (int(payload["autoPublish"]),))
        if "generateEnabled" in payload:
            if type(payload["generateEnabled"]) is not bool:
                raise ValueError("invalid-weekly-settings")
            db.execute("UPDATE weekly_settings SET generate_enabled=? WHERE id=1", (int(payload["generateEnabled"]),))
        if "generateHour" in payload:
            hour = payload["generateHour"]
            if type(hour) is not int or not 0 <= hour <= 23:
                raise ValueError("invalid-weekly-settings")
            db.execute("UPDATE weekly_settings SET generate_hour=? WHERE id=1", (hour,))
        if "nextNumber" in payload:
            number = payload["nextNumber"]
            highest = db.execute("SELECT COALESCE(MAX(number),0) FROM weekly_issues").fetchone()[0]
            if type(number) is not int or number < max(1, highest + 1) or number > 100000:
                raise ValueError("invalid-weekly-settings")
            db.execute("UPDATE weekly_settings SET next_number=? WHERE id=1", (number,))
    return {"settings": settings(db)}
