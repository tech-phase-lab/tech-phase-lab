"""Opt-in Stock News API intake. Private saved queue; never auto-publishes.

Only the API endpoint is fetched. Article/image links are not downloaded.
Run one shared worker against one persistent SQLite database, not per viewer.
"""
import argparse
from datetime import datetime, timedelta, timezone
from email.utils import parsedate_to_datetime
import hashlib
import ipaddress
import json
import os
from pathlib import Path
import re
import sqlite3
import time
from urllib.error import HTTPError
from urllib.parse import parse_qsl, urlencode, urlsplit, urlunsplit
from urllib.request import HTTPRedirectHandler, Request, build_opener

ENDPOINT = "https://stocknewsapi.com/api/v1"
MAX_BYTES = 2_000_000


def stamp():
    return datetime.now(timezone.utc).isoformat(timespec="milliseconds")


def article_url(value):
    """Normalize known tracking params only; never fetch a supplied article URL."""
    url = urlsplit(value)
    if (url.scheme not in {"http", "https"} or not url.hostname or
            url.username or url.password or url.port not in {None, 80, 443} or
            "." not in url.hostname or len(value) > 4096):
        raise ValueError("invalid-article-url")
    try:
        ipaddress.ip_address(url.hostname)
    except ValueError:
        pass
    else:
        raise ValueError("invalid-article-url")
    query = [(k, v) for k, v in parse_qsl(url.query, keep_blank_values=True)
             if not k.lower().startswith("utm_") and k.lower() not in {"fbclid", "gclid"}]
    return urlunsplit((url.scheme, url.netloc.lower(), url.path or "/", urlencode(sorted(query)), ""))


def normalize(row, tickers):
    if not isinstance(row, dict):
        raise ValueError("invalid-news-item")
    url = article_url(row.get("news_url", ""))
    title, text, publisher = (row.get(k) for k in ("title", "text", "source_name"))
    if not all(isinstance(v, str) for v in (title, text, publisher)) or not title.strip() or not publisher.strip():
        raise ValueError("invalid-news-item")
    if len(title) > 2000 or len(text) > 100000 or len(publisher) > 500:
        raise ValueError("news-item-too-large")
    published = parsedate_to_datetime(row.get("date", ""))
    if published.tzinfo is None:
        raise ValueError("news-date-without-timezone")
    tags = row.get("tickers")
    if tickers is None and tags is None:
        tags = []   # general market news carries no ticker list
    if not isinstance(tags, list) or not all(isinstance(t, str) for t in tags):
        raise ValueError("invalid-news-tickers")
    matched = sorted(set(tags) if tickers is None else set(tags) & set(tickers))
    if not matched and tickers is not None:
        return None
    item = {"url": url, "title": title.strip(), "text": text.strip(), "publisher": publisher.strip(),
            "tickers": matched, "publishedAt": published.astimezone(timezone.utc).isoformat()}
    item["id"] = hashlib.sha256(url.encode()).hexdigest()
    item["revision"] = hashlib.sha256(json.dumps(item, sort_keys=True, ensure_ascii=False).encode()).hexdigest()
    # Owner, Nov 15: the topics page marks each story プラス / マイナス / 中立 from the provider's own sentiment. It is kept out of the
    # revision, so a story saved before this change is not treated as corrected (which would drop its reviewed draft).
    feeling = sentiment(row.get("sentiment"))
    if feeling:
        item["sentiment"] = feeling
    return item


SENTIMENTS = {"positive", "negative", "neutral"}


def sentiment(value):
    """The provider's Positive / Negative / Neutral as a lower-case word, or None for anything else."""
    if not isinstance(value, str):
        return None
    value = value.strip().lower()
    return value if value in SENTIMENTS else None


def connect(path):
    db = sqlite3.connect(path, timeout=30)
    db.row_factory = sqlite3.Row
    db.execute("PRAGMA journal_mode=WAL")
    db.executescript("""
      CREATE TABLE IF NOT EXISTS news_intake_state(key TEXT PRIMARY KEY, value TEXT NOT NULL);
      CREATE TABLE IF NOT EXISTS news_api_calls(at TEXT NOT NULL);
      CREATE INDEX IF NOT EXISTS news_calls_at ON news_api_calls(at);
      CREATE TABLE IF NOT EXISTS news_articles(
        id TEXT PRIMARY KEY, revision TEXT NOT NULL, body TEXT NOT NULL,
        first_seen TEXT NOT NULL, last_seen TEXT NOT NULL,
        summary_ja TEXT, summary_en TEXT, draft_revision TEXT, displayed_at TEXT);
    """)
    import news_drafts
    news_drafts.schema(db)
    return db


def state(db, key):
    row = db.execute("SELECT value FROM news_intake_state WHERE key=?", (key,)).fetchone()
    return row[0] if row else None


def put_state(db, key, value):
    db.execute("INSERT INTO news_intake_state VALUES(?,?) ON CONFLICT(key) DO UPDATE SET value=excluded.value", (key, value))


def persisted_error_code(value):
    """Reduce legacy intake state to the single fixed public diagnostic."""
    if value is None or value == "":
        return None
    return "stock-news-intake-failed"


def reserve_call(db, now, cap):
    """Reserve before network I/O, including failed calls; serialize workers."""
    with db:
        db.execute("BEGIN IMMEDIATE")
        month = now[:7]
        used = db.execute("SELECT COUNT(*) FROM news_api_calls WHERE at>=?", (month + "-01",)).fetchone()[0]
        if used >= cap:
            raise ValueError("stock-news-monthly-limit")
        db.execute("INSERT INTO news_api_calls VALUES(?)", (now,))
        db.execute("DELETE FROM news_api_calls WHERE at<?", ((datetime.fromisoformat(now)-timedelta(days=65)).isoformat(),))


class NoRedirect(HTTPRedirectHandler):
    def redirect_request(self, req, fp, code, msg, headers, newurl):
        raise ValueError("stock-news-redirect-blocked")


def page_size():
    """Articles per request. 100 is the provider's documented maximum, but a trial account refused 10 (Nov 10), so the size is a setting."""
    try:
        return min(100, max(1, int(os.environ.get("STOCK_NEWS_ITEMS", "100"))))
    except ValueError:
        return 100


def request_page(tickers, page, token):
    params = {"tickers": ",".join(tickers), "items": page_size(), "page": page, "token": token}
    request = Request(ENDPOINT + "?" + urlencode(params), headers={"Accept": "application/json"})
    # Never propagate exception text/URLs: the provider uses a query-string key.
    try:
        with build_opener(NoRedirect()).open(request, timeout=20) as response:
            if response.headers.get_content_type() != "application/json":
                raise ValueError("stock-news-content-type")
            body = response.read(MAX_BYTES + 1)
        if len(body) > MAX_BYTES:
            raise ValueError("stock-news-response-limit")
        data = json.loads(body)
        if not isinstance(data, dict) or not isinstance(data.get("data"), list) or len(data["data"]) > page_size():
            raise ValueError("stock-news-invalid-response")
        return data["data"]
    except HTTPError as exc:
        raise ValueError(f"stock-news-http-{exc.code}") from None
    except Exception:
        raise ValueError("stock-news-fetch-failed") from None


PROBE_TICKERS = ("NVDA", "MU", "MSFT", "AMD", "TSM")


def probe(stream=None, *, transport=None, clock=time.monotonic, now=None):
    """One request for the owner's connection check (Nov 9). It saves nothing, ignores STOCK_NEWS_ENABLED (the
    automatic intake stays off) and never returns or logs the key or any provider text beyond five headlines."""
    token = os.environ.get("STOCK_NEWS_API_KEY", "").strip()
    if not token:
        raise ValueError("stock-news-key-not-set")
    # The provider rejected items=10 on this account ("outside the allowed range", Nov 10); 3 is its documented default size.
    if stream is not None and stream not in STREAMS:
        raise ValueError("stock-news-unknown-stream")
    if stream is None:
        params = {"tickers": ",".join(PROBE_TICKERS), "items": 3, "token": token}
        request = Request(ENDPOINT + "?" + urlencode(params), headers={"Accept": "application/json"})
    else:   # the home news streams, so the all-ticker technology feed and the general market feed can be checked before they are switched on
        params = {**stream_params(stream), "items": 3, "token": token}
        request = Request(BASE + STREAMS[stream]["path"] + "?" + urlencode(params), headers={"Accept": "application/json"})
    started = clock()
    try:
        if transport is not None:
            data = transport(request)
        else:
            with build_opener(NoRedirect()).open(request, timeout=20) as response:
                if response.headers.get_content_type() != "application/json":
                    raise ValueError("stock-news-content-type")
                body = response.read(MAX_BYTES + 1)
            if len(body) > MAX_BYTES:
                raise ValueError("stock-news-response-limit")
            data = json.loads(body)
    except HTTPError as exc:
        # The provider's message can quote the key, so it is never returned: only a fixed reason code is (Nov 10).
        reason = ""
        try:
            text = exc.read(4096).decode("utf-8", "replace").lower().replace(token.lower(), "")
            if "not a valid api token" in text or "invalid api token" in text or "invalid token" in text:
                reason = "-invalid-key"
            elif "items" in text and ("range" in text or "allowed" in text):
                reason = "-items-range"
            elif "plan" in text or "upgrade" in text or "subscription" in text or "not allowed" in text or "not available" in text:
                reason = "-plan"
            elif "limit" in text or "exceed" in text or "too many" in text or "quota" in text:
                reason = "-limit"
        except Exception:
            reason = ""
        raise ValueError(f"stock-news-http-{exc.code}{reason}") from None
    except ValueError:
        raise
    except Exception:
        raise ValueError("stock-news-fetch-failed") from None
    elapsed = clock() - started
    rows = data.get("data") if isinstance(data, dict) else None
    if not isinstance(rows, list):
        raise ValueError("stock-news-invalid-response")
    now = datetime.now(timezone.utc) if now is None else now
    samples, ages = [], []
    for row in rows[:5]:
        if not isinstance(row, dict):
            continue
        age = None
        try:
            age = round((now - parsedate_to_datetime(row.get("date", ""))).total_seconds() / 60)
            ages.append(age)
        except Exception:
            pass
        tags = row.get("tickers") if isinstance(row.get("tickers"), list) else []
        samples.append({"title": str(row.get("title", ""))[:140], "publisher": str(row.get("source_name", ""))[:60],
                        "tickers": [str(t)[:10] for t in tags][:6], "ageMinutes": age})
    total_pages = data.get("total_pages")
    return {"status": "ok", "responseSeconds": round(elapsed, 2), "articles": len(rows),
            "totalPages": total_pages if isinstance(total_pages, int) else None, "samples": samples,
            "newestAgeMinutes": min(ages) if ages else None, "tickers": list(PROBE_TICKERS) if stream is None else [], "stream": stream}



BASE = "https://stocknewsapi.com"
# Home news (owner, Nov 10): not a watch list but US high-tech news across all tickers, and the market news that moves stocks.
# The provider's "all tickers" and "general market" feeds; the choice of what is shown is made later (see company_wire).
# Owner, Nov 15 (取り込みを広げる): a third stream, "tickers", names the companies explicitly on the Company Ticker News endpoint
# (/api/v1?tickers=...): the 22 watched companies, the first 22 of the earnings watch list and the big tech companies outside the
# provider's Technology sector (Amazon, Alphabet, Meta, Netflix, Tesla), which the "tech" stream never sees.
# Calls (plan 50,000 a month, hard ceiling STOCK_NEWS_MONTHLY_CALL_LIMIT 48,000), in a 31-day month of 2,678,400 seconds:
#   tech every 120 s = 22,320   tickers every 240 s = 11,160   market every 360 s = 7,440   one page each: 40,920 (30 days: 39,600).
# Extra pages (at most three a round) are taken only while the month's calls stay under an even pace to MONTHLY_TARGET (44,000), so
# the busy-feed worst case cannot carry the month past 44,000; the 48,000 ceiling still stops every call.
STREAMS = {
    "tech": {"path": "/api/v1/category", "params": {"section": "alltickers", "sector": "Technology"}, "seconds": 120},
    "tickers": {"path": "/api/v1", "params": {}, "seconds": 240},
    "market": {"path": "/api/v1/category", "params": {"section": "general"}, "seconds": 360},
}
MONTHLY_TARGET = 44000
# The large-cap tech companies the "tickers" stream names beside the 22 watched ones (owner, Dec 6: ハイテク速報 covers the 22 watched
# stocks; 注目トピック covers market news and every other large-cap tech stock). US-listed technology, semiconductors, internet,
# software, AI infrastructure and communication-services platforms with a market capitalisation of roughly $50 billion or more, in
# priority order: the request carries at most MAX_TICKERS symbols, the watched roster and EARNINGS_WATCH_EXTRA first, so this list
# fills exactly the slots left (a test keeps the request at MAX_TICKERS with none of these cut). The watched names (MSFT, GOOGL, ARM,
# TSM, ASML, ANET, PLTR, ...) are on the roster and not repeated here; GOOG is left out as the same company as the watched GOOGL.
# ANT (Anthropic) is not added by default: it has no listing yet and the provider's handling of an unknown ticker is unverified;
# STOCK_NEWS_EXTRA_TICKERS=ANT adds it (ahead of this list) once a probe shows it works. Documented in docs/NEWS-API-INTAKE.md.
LARGE_CAP_TECH = (
    "AAPL", "AMZN", "META", "TSLA", "ORCL", "NFLX", "DELL",
    "CRM", "ADBE", "NOW", "INTU", "IBM", "CSCO",
    "QCOM", "TXN", "INTC", "AMAT", "LRCX", "KLAC", "ADI",
    "UBER", "SHOP", "PANW", "CRWD", "SNPS", "CDNS", "BABA", "SPOT",
)
# The first 22 of the earnings watch list (earnings_backtest.WATCH) that are not on the watched roster; a test keeps them in step.
EARNINGS_WATCH_EXTRA = ("DELL", "AMZN", "ORCL")
MAX_TICKERS = 50   # symbols in one Company Ticker News request (see docs/NEWS-API-INTAKE.md)


def stream_tickers():
    """The symbols the "tickers" stream names: the watched roster, the rest of the first 22 of the earnings watch list,
    STOCK_NEWS_EXTRA_TICKERS (comma list) and LARGE_CAP_TECH, in that order without repeats, at most MAX_TICKERS."""
    import company_wire
    extra = [t.strip().upper() for t in os.environ.get("STOCK_NEWS_EXTRA_TICKERS", "").split(",")]
    chosen = []
    for ticker in [*company_wire.roster(), *EARNINGS_WATCH_EXTRA, *extra, *LARGE_CAP_TECH]:
        if re.fullmatch(r"[A-Z][A-Z0-9.-]{0,9}", ticker) and ticker not in chosen:
            chosen.append(ticker)
    return chosen[:MAX_TICKERS]


def stream_params(name):
    params = dict(STREAMS[name]["params"])
    if name == "tickers":
        params["tickers"] = ",".join(stream_tickers())
    return params


def monthly_calls(db, now):
    return db.execute("SELECT COUNT(*) FROM news_api_calls WHERE at>=?", (now[:7] + "-01",)).fetchone()[0]


def extra_page_allowed(db, now, target=None):
    """A second or third page only while this month's calls are under an even pace to ``target`` (owner, Nov 15)."""
    target = MONTHLY_TARGET if target is None else target
    moment = datetime.fromisoformat(now)
    start = moment.replace(day=1, hour=0, minute=0, second=0, microsecond=0)
    end = (start + timedelta(days=32)).replace(day=1)
    pace = target * (moment - start).total_seconds() / (end - start).total_seconds()
    return monthly_calls(db, now) < pace


def stream_names():
    chosen = [part.strip() for part in os.environ.get("STOCK_NEWS_STREAMS", "").split(",") if part.strip()]
    return [name for name in chosen if name in STREAMS]


def stream_seconds(name):
    try:
        return max(30, int(os.environ.get(f"STOCK_NEWS_{name.upper()}_SECONDS", STREAMS[name]["seconds"])))
    except ValueError:
        return STREAMS[name]["seconds"]


def request_stream(name, page, token):
    params = {**stream_params(name), "items": page_size(), "page": page, "token": token}
    request = Request(BASE + STREAMS[name]["path"] + "?" + urlencode(params), headers={"Accept": "application/json"})
    # Never propagate exception text/URLs: the provider uses a query-string key.
    try:
        with build_opener(NoRedirect()).open(request, timeout=20) as response:
            if response.headers.get_content_type() != "application/json":
                raise ValueError("stock-news-content-type")
            body = response.read(MAX_BYTES + 1)
        if len(body) > MAX_BYTES:
            raise ValueError("stock-news-response-limit")
        data = json.loads(body)
        if not isinstance(data, dict) or not isinstance(data.get("data"), list) or len(data["data"]) > page_size():
            raise ValueError("stock-news-invalid-response")
        return data["data"]
    except HTTPError as exc:
        raise ValueError(f"stock-news-http-{exc.code}") from None
    except Exception:
        raise ValueError("stock-news-fetch-failed") from None


def poll_stream(db, name, *, transport=request_stream):
    """One stream of the home news: its own pace, at most three pages a round (the extra pages only under the month's even pace to
    MONTHLY_TARGET), shared monthly call ceiling. The "tickers" stream keeps only the symbols it asked for."""
    token = os.environ.get("STOCK_NEWS_API_KEY", "").strip()
    if os.environ.get("STOCK_NEWS_ENABLED", "").lower() != "true" or not token or name not in STREAMS:
        return {"status": "disabled", "calls": 0}
    cap = int(os.environ.get("STOCK_NEWS_MONTHLY_CALL_LIMIT", "48000"))
    if not 1 <= cap <= 50000:
        raise ValueError("invalid-stock-news-call-limit")
    now = stamp()
    gate = f"next_poll:{name}"
    with db:
        db.execute("BEGIN IMMEDIATE")
        next_at = state(db, gate)
        if next_at and next_at > now:
            return {"status": "waiting", "calls": 0}
        put_state(db, gate, (datetime.fromisoformat(now) + timedelta(seconds=120)).isoformat())
    initial = state(db, f"started:{name}") is None
    known = {r[0] for r in db.execute("SELECT id FROM news_articles")}
    calls = added = changed = rejected = mirrored = 0
    new_items = []
    try:
        named = stream_tickers() if name == "tickers" else None
        for page in range(1, 4):
            if page > 1 and not extra_page_allowed(db, stamp()):
                break
            reserve_call(db, stamp(), cap)
            calls += 1
            rows = transport(name, page, token)
            size = page_size()
            if not isinstance(rows, list) or len(rows) > size:
                raise ValueError("stock-news-invalid-response")
            items = []
            for row in rows:
                try:
                    item = normalize(row, named)
                    if item:
                        items.append(item)
                except (ValueError, TypeError, AttributeError, OverflowError):
                    rejected += 1
            a, c = save_items(db, items, stamp())
            added += a
            changed += c
            mirrored += mirror_to_wire(db, items, name, known)
            overlap = any(item["id"] in known for item in items)
            new_items += [item for item in items if item["id"] not in known]
            if initial or len(rows) < size or overlap:
                break
        with db:
            put_state(db, f"started:{name}", "1")
            put_state(db, f"last_success:{name}", stamp())
            put_state(db, gate, (datetime.fromisoformat(now) + timedelta(seconds=stream_seconds(name))).isoformat())
        # "mirrored": headline rows newly written for the home, so the translator runs right after this round (owner, Nov 15).
        return {"status": "ok", "stream": name, "calls": calls, "added": added, "changed": changed, "rejected": rejected, "mirrored": mirrored,
                "delay": delay_summary(new_items, datetime.now(timezone.utc)) if not initial else None}
    except Exception:
        # Persist only a fixed code; no secret-bearing URLs or provider bodies.
        with db:
            put_state(db, gate, (datetime.now(timezone.utc) + timedelta(minutes=5)).isoformat())
        return {"status": "error", "stream": name, "calls": calls, "added": added, "mirrored": mirrored, "error": "stock-news-intake-failed"}


def save_items(db, items, now):
    added = changed = 0
    with db:
        for item in items:
            row = db.execute("SELECT revision FROM news_articles WHERE id=?", (item["id"],)).fetchone()
            added += row is None
            changed += row is not None and row[0] != item["revision"]
            if row is not None and row[0] != item["revision"]:
                db.execute("DELETE FROM news_draft_evidence WHERE article_id=?", (item["id"],))
            db.execute("""INSERT INTO news_articles(id,revision,body,first_seen,last_seen)
              VALUES(?,?,?,?,?) ON CONFLICT(id) DO UPDATE SET revision=excluded.revision,
              body=excluded.body,last_seen=excluded.last_seen""", (
                item["id"], item["revision"], json.dumps(item, ensure_ascii=False), now, now))
    return added, changed


def save_draft(db, article_id, revision, japanese, english):
    """One bilingual draft per article revision; rejects stale work after correction."""
    if not all(isinstance(v, str) and 1 <= len(v.strip()) <= 2000 for v in (japanese, english)):
        raise ValueError("both-news-languages-required")
    with db:
        result = db.execute("""UPDATE news_articles SET summary_ja=?,summary_en=?,draft_revision=?
          WHERE id=? AND revision=?""", (japanese.strip(), english.strip(), revision, article_id, revision))
        if result.rowcount != 1:
            raise ValueError("stale-news-draft")
        db.execute("DELETE FROM news_draft_evidence WHERE article_id=?", (article_id,))


def queue(db, limit=20):
    import news_drafts
    items = []
    for row in db.execute("SELECT * FROM news_articles ORDER BY julianday(first_seen) DESC,id LIMIT ?", (max(1, min(50, limit)),)):
        item = json.loads(row["body"])
        delta = (datetime.fromisoformat(row["first_seen"]) - datetime.fromisoformat(item["publishedAt"])).total_seconds()
        current_draft = row["draft_revision"] == row["revision"]
        items.append({**item, "observedAt": row["first_seen"], "lastSeenAt": row["last_seen"],
                      "publicationToIntakeMs": round(delta*1000) if delta >= 0 else None,
                      "summaryJa": row["summary_ja"] if current_draft else None,
                      "summaryEn": row["summary_en"] if current_draft else None,
                      "draftCurrent": current_draft, "displayedAt": row["displayed_at"],
                      "generation": news_drafts.generation_state(db, row["id"], row["revision"]),
                      "review": news_drafts.editorial_state(db, row["id"], row["revision"]),
                      "editVersion": news_drafts.edit_version(db, row)})
    month = stamp()[:7] + "-01"
    calls = db.execute("SELECT COUNT(*) FROM news_api_calls WHERE at>=?", (month,)).fetchone()[0]
    return {"items": items, "callsThisMonth": calls, "lastSuccessAt": state(db, "last_success"),
            "lastError": persisted_error_code(state(db, "last_error")),
            "generationEnabled": os.environ.get("STOCK_NEWS_DRAFTS_ENABLED", "").lower() == "true",
            "publicationEnabled": news_drafts.publication_enabled()}



def delay_summary(items, now):
    """How long after publication the newly found articles reached us (the intake delay, not the display delay)."""
    seconds = sorted(max(0, round((now - datetime.fromisoformat(item["publishedAt"])).total_seconds())) for item in items)
    if not seconds:
        return None
    return {"count": len(seconds), "minSeconds": seconds[0], "medianSeconds": seconds[len(seconds) // 2], "maxSeconds": seconds[-1]}


def mirror_to_wire(db, items, stream=None, known=None):
    """Home news (owner, Nov 10): with STOCK_NEWS_TO_HOME=true the intake also writes its articles into the company headline table,
    so the existing translation, "is it news" judgement, one-line headline and home screens apply to them unchanged.
    The watch-list intake copies the watched companies; the "tech" and "tickers" streams copy the tickers an article names (up to
    three, the watched ones first; "tickers" only among the symbols it asked for); the "market" stream files its articles under MKT. Off by default, so the intake can be measured alone.
    Owner, Nov 15: only articles from the kept publishers (company_wire.KEEP_PUBLISHERS: news organisations and the press-release
    wires) are written, so opinion and analysis outlets are never translated or shown. Articles not in ``known`` (the article ids
    stored before this round) are counted per publisher, kept or dropped, for the day's counts on /health."""
    if os.environ.get("STOCK_NEWS_TO_HOME", "").lower() != "true":
        return 0
    import company_wire
    roster = set(company_wire.roster())
    rows = []
    company_wire.schema(db)
    for item in items:
        kept = company_wire.stock_news_publisher_kept(item["publisher"])
        if known is not None and item["id"] not in known:
            at = datetime.now(timezone.utc).timestamp()
            company_wire.bump(db, ("publisher-kept:" if kept else "publisher-dropped:") + company_wire.publisher_counter(item["publisher"]), 1, at)
            # Owner, Nov 15: the same count per stream (the stream that found the article first), for stockNewsStreams on /health.
            company_wire.bump(db, ("stream-kept:" if kept else "stream-dropped:") + (stream or "watch"), 1, at)
        if not kept:
            continue
        if stream == "market":
            tickers = ["MKT"]
        elif stream in ("tech", "tickers"):
            tickers = sorted((t for t in item["tickers"] if re.fullmatch(r"[A-Z]{1,5}", t)), key=lambda t: (t not in roster, t))[:3]
        else:
            tickers = [t for t in item["tickers"] if t in roster]
        rows += [{"ticker": ticker, "source": "stocknews", "title": item["title"], "publisher": item["publisher"], "url": item["url"],
                  "published": datetime.fromisoformat(item["publishedAt"]), "sentiment": item.get("sentiment"),
                  "summary": item.get("text", "")} for ticker in tickers]
    added = 0
    for ticker in sorted({row["ticker"] for row in rows}):
        name = company_wire.monitor.PROVIDERS.get(ticker, {}).get("name", ticker)
        added += company_wire.store(db, [row for row in rows if row["ticker"] == ticker], name)
    db.commit()
    return added


def poll(db, tickers, *, transport=request_page):
    token = os.environ.get("STOCK_NEWS_API_KEY", "").strip()
    if os.environ.get("STOCK_NEWS_ENABLED", "").lower() != "true" or not token:
        return {"status": "disabled", "calls": 0, "publicationEnabled": False}
    tickers = sorted(set(tickers))
    if not 1 <= len(tickers) <= 50 or not all(re.fullmatch(r"[A-Z][A-Z0-9.-]{0,9}", t) for t in tickers):
        raise ValueError("stock-news-requires-1-to-50-tickers")
    cap = int(os.environ.get("STOCK_NEWS_MONTHLY_CALL_LIMIT", "48000"))
    if not 1 <= cap <= 50000:
        raise ValueError("invalid-stock-news-call-limit")
    now = stamp()
    with db:
        db.execute("BEGIN IMMEDIATE")
        next_at = state(db, "next_poll")
        if next_at and next_at > now:
            return {"status": "waiting", "calls": 0}
        # Lease covers up to five 20-second requests before another worker may run.
        put_state(db, "next_poll", (datetime.fromisoformat(now)+timedelta(seconds=180)).isoformat())
    watch_key = hashlib.sha256(",".join(tickers).encode()).hexdigest()
    initial = state(db, "watch_key") != watch_key
    known = {r[0] for r in db.execute("SELECT id FROM news_articles")}
    calls = added = changed = rejected = mirrored = 0
    saturated = False
    new_items = []
    try:
        for page in range(1, 6):
            reserve_call(db, stamp(), cap)
            calls += 1
            rows = transport(tickers, page, token)
            size = page_size()
            if not isinstance(rows, list) or len(rows) > size:
                raise ValueError("stock-news-invalid-response")
            items = []
            for row in rows:
                try:
                    item = normalize(row, tickers)
                    if item:
                        items.append(item)
                except (ValueError, TypeError, AttributeError, OverflowError):
                    rejected += 1
            a, c = save_items(db, items, stamp())
            added += a
            changed += c
            mirrored += mirror_to_wire(db, items, known=known)
            overlap = any(item["id"] in known for item in items)
            saturated = len(rows) == size and not overlap
            new_items += [item for item in items if item["id"] not in known]
            if initial or len(rows) < size or overlap:
                break
        with db:
            put_state(db, "watch_key", watch_key)
            put_state(db, "last_success", stamp())
            put_state(db, "last_error", "")
            put_state(db, "next_poll", (datetime.fromisoformat(now)+timedelta(seconds=60)).isoformat())
        return {"status": "ok", "calls": calls, "added": added, "changed": changed, "mirrored": mirrored,
                "rejected": rejected, "initialBaseline": initial, "historyIncomplete": saturated,
                "delay": delay_summary(new_items, datetime.now(timezone.utc)) if not initial else None,
                "publicationEnabled": False}
    except Exception:
        # Persist only a fixed code; no secret-bearing URLs or provider bodies.
        with db:
            put_state(db, "last_error", "stock-news-intake-failed")
            put_state(db, "next_poll", (datetime.now(timezone.utc)+timedelta(minutes=5)).isoformat())
        return {"status": "error", "calls": calls, "added": added, "changed": changed,
                "error": "stock-news-intake-failed", "publicationEnabled": False}


if __name__ == "__main__":
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--db", type=Path, required=True)
    parser.add_argument("--tickers", required=True, help="Comma-separated symbols, max 50")
    parser.add_argument("--watch", action="store_true")
    args = parser.parse_args()
    with connect(args.db) as db:
        while True:
            print(json.dumps(poll(db, args.tickers.split(","))), flush=True)
            if not args.watch:
                break
            time.sleep(60)
