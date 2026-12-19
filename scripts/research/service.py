"""Always-on official-source monitor with a small authenticated HTTP API."""

from concurrent.futures import ThreadPoolExecutor, as_completed
from datetime import datetime, timedelta, timezone
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer
import builtins
import errno
import hashlib
import gzip
import hmac
import json
import os
from pathlib import Path
import re
import shutil
import signal
import sqlite3
import subprocess
import sys
import threading
import time
import traceback
from urllib.parse import parse_qs, urlsplit

import monitor
import off_hours
import brief_generator
import incident_delivery
import billing_alert
import cron_report
import persistence
import offsite_backup
import signals
import price_target_reconciliation
import price_target_reader
import signal_source_detail
import retained_source_detail
import stock_news
import company_wire
import large_holder_filings
import leveraged_alerts
import news_drafts
import news_history
import editorial_posts
import questions
import favorite_lists
import saved_research
import research_note_selection
import research_note_article
import thread_supervisor
import note_translation
import question_translation
import headline_translation
import pipeline_status
import preview_summaries
import pulse_titles
import translation_health
import fair_lock
import snapshot_read
import x_market_news
import analyst_news
import general_source_news
import issuer_business_news
import x_stream_runtime
import x_stream_pilot
import x_preflight_service
import x_stream_trial_service
import market_results
import issuer_result_flash
import generic_results
import earnings_patrol
import earnings_dive_generate
import earnings_reconcile
import result_fallback
import dart_api
import dart_buybacks
import dart_watch
import earnings_announce
import earnings_history
import earnings_prior_backfill
import earnings_refill
import value_check
import compare_values
import twelve_allocator
import twelve_copies
import logo_requests
import official_research
import auto_dive
import deep_analysis
import llm_cost
import member_data_retention
import issuer_syndication
import official_research_diagnostics
import official_research_detail
import watch_earnings
import mu_earnings_measurement
import official_channel_probe
import comparison_warm
import radar_refresh
import production_watch
import feed_watchdog
import web_push
import voice_inbox
import event_results
import economic_archive
import fred_history
import indicator_results
import price_alerts
import ownership_data
import weekly_generator
import weekly_translate
import weekly_issues
import release_watch
import original_preview_news


# The preview deployment previously pinned the complete 22-company roster in
# RESEARCH_TICKERS. Keep this one exact roster migration-safe after AMZN was
# deliberately replaced by BE, while continuing to reject typos and arbitrary
# retired tickers in every partial/custom roster.
LEGACY_FULL_TICKERS = (
    "MU", "SKHY", "SNDK", "NBIS", "NVDA", "AMD", "AVGO", "ARM", "TSM", "ASML",
    "MRVL", "ANET", "CRDO", "CRWV", "VRT", "GEV", "DELL", "PLTR", "MSFT", "AMZN",
    "GOOGL", "ORCL",
)
DISCOVERY_OUTAGE_GRACE_SECONDS = 600  # a freshly started process has not polled every source yet
# Dec 7: after that day's deploy the site's freshness check read "delayed" for about ten minutes, because /health carried
# discovery-poll-stale until the new process's first discovery passes completed under the start-up load. The margin added to one
# normal cycle before a durable poll clock counts as stale after a start (AutomaticMonitor.startup_stale_grace_seconds).
STARTUP_STALE_MARGIN_SECONDS = 600
# Dec 10: the discovery poll clock (discovery_poll_batches) is written under the shared database lock, which other workers hold for
# 3-17 s at a time at busy hours (db-lock-slow). With the 60 s monitor threshold the clock briefly read overdue about 100-200 times a
# day (discovery-poll-stale opened and resolved within a minute, the members' 「更新が遅れています」 flickering). The discovery poll counts
# as overdue only after this many seconds; the main cycle (monitor-stale) keeps its own threshold.
DISCOVERY_POLL_STALE_SECONDS = 240
PRIORITY_SEC_TICKERS = ("TSM", "MRVL", "ANET", "VRT", "PLTR")
WEB_PUSH_POLL_SECONDS = 5
# Dec 17: how recent a detected release must be for the earnings body lane (earnings_body_rows), and how often that lane looks.
EARNINGS_BODY_WINDOW = timedelta(hours=2)
EARNINGS_BODY_POLL_SECONDS = 2.0
# Dec 19 (#1594 live; OpenAI 13 releases afterBody 0, MACRO-FED 3 backfilled events with no body): the Research Note's own sources
# (providers.json scope "notes") read the page of a release detected within NOTE_BODY_WINDOW that has no body, or only a feed teaser
# shorter than NOTE_BODY_MIN_CHARS, by a small lane of their own, ahead of the general backlog (where an already-extracted teaser ranks as a
# routine recheck and an unread release waits behind thousands of others). At most NOTE_BODY_LIMIT pages every NOTE_BODY_POLL_SECONDS,
# one per host; each page keeps its own retry wait and its host's access circuit.
NOTE_BODY_WINDOW = timedelta(days=30)
NOTE_BODY_POLL_SECONDS = 30.0
NOTE_BODY_LIMIT = 2
NOTE_BODY_MIN_CHARS = 1200
# Dec 19 (#1597 live: note-body-lane chose the same MACRO-FED page every 30-60 s for 20 minutes): a page the lane has read that is still
# shorter than NOTE_BODY_MIN_CHARS is a short page (the Fed's brief announcements), not a missing body. The lane reads each page at most
# once per NOTE_BODY_RETRY, and logs each page's outcome (note-body-row).
NOTE_BODY_RETRY = 6 * 3600.0
# Nov 17: how often the scheduled demo notice (PUSH_DEMO_TARGET_AT) is checked; the first check is right after boot.
PUSH_DEMO_CHECK_SECONDS = 5
# Waits before a push request that found the database locked is tried again (Nov 16: preferences answered 503, then 200 on a retry).
PUSH_BUSY_RETRY_SECONDS = (0.2, 0.6)
WEB_PUSH_STALE_SECONDS = 30
WEB_PUSH_SLOW_POLL_MS = 10_000
WEB_PUSH_STALLED_SECONDS = 300
# Nov 22: a deploy or restart can make one incident-watch pass fail (SQLITE_BUSY while the new process opens the database). The
# owner's phone alert (and its "recovered" twin) fires only when the watch has kept failing this long; a shorter failure is shown in
# /health's incidentWatch block (healthy=false, failingSince) but never recorded as an incident.
INCIDENT_WATCH_ALERT_SECONDS = 600
OWNERSHIP_CHILD_LIMIT_SECONDS = 6 * 3600  # a 13F quarter plus a first Form 4 pass; the next run resumes what is left
DISCOVERY_METRICS_FLUSH_SECONDS = 5
# Dec 16: the discovery cycle's writes (save_discovery, record_discovery_poll_batch, ...) wait this long for another connection's
# write instead of monitor.connect's five seconds. Since the Dec 15 launch about forty threads and the HTTP handlers write the same
# file, many of them without the shared db_lock; a wait past five seconds raised SQLITE_BUSY, restarted the cycle (ready=False) and
# the site showed 「遅れています」 (22 restarts on Dec 15, 31 on Dec 16). Thirty seconds, as company_wire and ownership_data use.
DISCOVERY_BUSY_TIMEOUT_MS = 30_000
# How long stop() waits for each supervised thread (thread name -> seconds; the values the hand-written join list used). Every other
# thread, including those the old list left out (Dec 7: the feed watchdog), is waited for STOP_JOIN_DEFAULT_SECONDS.
STOP_JOIN_SECONDS = {
    "research-monitor": 15, "brief-generator": 45, "database-backup": 15, "offsite-backup": 15, "release-watch": 15,
    "incident-watch": 15, "incident-delivery": 15, "research-signals": 45, "x-metadata-preflight": 45, "x-filtered-stream": 45,
    "x-receive-only-trial": 45, "stock-news-intake": 25, "company-wire": 25, "large-holder-filings": 25,
    "company-wire-translation": 25, "note-translation": 45, "market-translation": 45, "result-publication": 15,
    "preview-summary": 45, "official-research": 45, "deep-analysis": 45, "research-note-articles": 45,
    "mu-earnings-measurement": 45, "official-channel-probe": 20, "comparison-warm-clock": 60, "radar-refresh-clock": 90,
    "pro-compare-check": 5, "watch-earnings": 10, "earnings-patrol": 10, "earnings-prior-backfill": 10, "web-push-pilot": 15,
    "price-alerts": 15, "value-check": 15, "compare-values": 15, "push-demo-target": 15,
}
STOP_JOIN_DEFAULT_SECONDS = 5
# Dec 2: how often the incident watch runs the module checks (headlines, official research, deep analysis, figures, translation rate,
# model cost, home news). Their alerts wait minutes (3, 15, 60); the monitor's own health is still checked every 5 s.
INCIDENT_MODULE_SYNC_SECONDS = 30


def schema_preparation(*schemas):
    """A snapshot_read prepare step: these schema functions on a connection of the monitor's database, under the shared lock."""
    def prepare(path):
        db = monitor.connect(path)
        for schema in schemas:
            schema(db)
        db.commit()
        return db
    return prepare


def prepare_official_updates(path):
    """A snapshot_read prepare step: the writes signals.public_official_updates makes before it reads (its schema and the release
    bridge's INSERT OR IGNORE), under the shared lock, so the read on the snapshot can pass read_only=True.

    Dec 14: the headline-translation and deep-analysis incident reads and the /health diagnostics (state-detail) called
    public_official_updates without read_only. Whenever a release from the last seven days was on record the bridge's INSERT was refused
    on the snapshot, each of the three fell back to reading under the lock (snapshot-read-fallback, about 70 each per 12 hours since
    Dec 10), and the state-detail fallback alone held the lock about 20% of the time (db-lock-slow locked, holds of 4-35 s). The
    push worker waited 10-30 s for the lock (web-push-slow) and web-push-stale opened and resolved every 10-20 minutes."""
    db = monitor.connect(path)
    signals.prepare_official_updates(db)
    return db


# Dec 10: the schemas the push poll's reads use, prepared under the shared lock before its snapshot (snapshot_read).
WEB_PUSH_SCHEMAS = (monitor.connect, stock_news.connect, editorial_posts.connect, weekly_issues.connect, questions.connect,
                    event_results.connect, schema_preparation(market_results.schema))
# Dec 2: how long the background /live builds and /health reuse the intake lanes' diagnostics (public_state_detail); the monitor's own
# health (discovery, bodies, incidents) is read on every build.
STATE_DETAIL_MAX_AGE_SECONDS = 60
# Dec 2: the public snapshot file is rewritten at most this often after a change, off the shared database lock (flush_snapshot).
SNAPSHOT_WRITE_SECONDS = 30
# Dec 7: the monitor's operating detail needs a token (Handler.health_authorized); /livez stays open for Railway's healthcheck.
HEALTH_PATHS = frozenset({"/health", "/readyz", "/health/news"})
# Dec 2: /health and /readyz answer from a state built at most this long ago (one build shared by concurrent requests).
HEALTH_STATE_MAX_AGE_SECONDS = 10
DISCOVERY_METRICS_MAX_CHECKS = 1000
PUBLICATION_FAILURE_LANES = frozenset({
    "headline-translation-unavailable", "market-translation-unavailable",
    "analyst-news-publication-unavailable", "official-research-unavailable",
    "public-news-unavailable", "preview-summary-unavailable", "news-refresh-unavailable",
    "pulse-title-unavailable", "deep-analysis-unavailable", "research-note-article-unavailable",
})
PUBLICATION_EXCEPTION_CLASSES = {
    value: value.__name__ for module in (builtins, sqlite3) for value in vars(module).values()
    if isinstance(value, type) and issubclass(value, Exception)
}
# Only native SQLite result-code symbols, never an exception's supplied name.
SQLITE_FAILURE_NAMES = {
    value: name for name, value in vars(sqlite3).items()
    if type(value) is int and re.fullmatch(
        r"SQLITE_(?:ERROR|INTERNAL|PERM|ABORT|BUSY|LOCKED|NOMEM|READONLY|INTERRUPT|"
        r"IOERR|CORRUPT|NOTFOUND|FULL|CANTOPEN|PROTOCOL|EMPTY|SCHEMA|TOOBIG|"
        r"CONSTRAINT|MISMATCH|MISUSE|NOLFS|AUTH|FORMAT|RANGE|NOTADB|NOTICE|WARNING)"
        r"(?:_[A-Z0-9]+)*", name)
}


# Worker results after which more queued work may be immediately runnable.
PRODUCTIVE_RESULTS = frozenset({"done", "stale"})
# A feed nobody requested for this long is no longer refreshed in the background.
NEWS_REFRESH_IDLE_SECONDS = 6 * 3600
# At most one background rebuild per feed in this many seconds.
NEWS_REFRESH_MIN_INTERVAL_SECONDS = 10
# Company headlines (/company-wire), Nov 19: building them on every request took 1-2.5 s (Railway p50/p90) and the home band waited
# for it on every open. The last result is served at once and rebuilt in the background after a write: every few seconds while
# someone is reading (the page asks every five), less often otherwise, so the first open after a quiet spell is not slow either.
WIRE_REFRESH_ACTIVE_SECONDS = 600
WIRE_REFRESH_ACTIVE_INTERVAL = 5
WIRE_REFRESH_QUIET_INTERVAL = 20
# The feed covers the last 24 hours, so even an unchanged database is rebuilt this often.
WIRE_REFRESH_MAX_AGE = 60
# /live (the operator intake page and the site's freshness notice), Nov 20: building it took 8-13 s in production, longer than
# the site waits, so it is built in the background every LIVE_REFRESH_INTERVAL seconds while someone asks and served from there.
LIVE_REFRESH_INTERVAL = 15
LIVE_MAX_AGE = 45
# Dec 10: how old the incident watch's health reading may be for a freshness answer to use it instead of an older build's.
FRESHNESS_ISSUES_MAX_AGE_SECONDS = 120
LIVE_IDLE_SECONDS = 600
# Nov 23: a full /live read after a quiet spell waited for a multi-second build and the site fell back to its bundled
# September snapshot. The full payload is kept warm in the background (at most this old) and a full read is answered
# from the newest build up to LIVE_STALE_SERVE_SECONDS old while the background step rebuilds it.
LIVE_WARM_SECONDS = 300
LIVE_STALE_SERVE_SECONDS = 900
LIVE_SLOW_BUILD_SECONDS = 5



def original_preview_enabled():
    """Test-publication ("original preview") lane. Off unless explicitly enabled:
    the owner asked for verified news only (October 7). No intake, model call
    or public card is produced while it is off."""
    return os.environ.get("RESEARCH_ORIGINAL_PREVIEW", "").strip() == "1"

def release_interrupted_jobs(db_path, now=None):
    """Make jobs leased by a previous process due now instead of in 5 minutes.

    A restart (for example a deployment) abandons in-flight model calls. Their
    jobs keep state 'running' with next_at = start + 300 s. Only the schedule
    changes; attempts, call ledger and budgets are untouched.
    """
    now = time.time() if now is None else now
    released = 0
    with monitor.connect(db_path) as db:
        for table in ("signal_headline_translation_jobs", "x_market_jobs", "official_research_jobs", "preview_summary_jobs"):
            if db.execute("SELECT 1 FROM sqlite_master WHERE type='table' AND name=?", (table,)).fetchone():
                released += db.execute(f"UPDATE {table} SET next_at=? WHERE state='running' AND next_at>?",
                                       (now, now)).rowcount
        db.commit()
    return released


# Bump when a validator is relaxed: jobs it rejected with these codes are
# retried once now instead of waiting out their backoff (up to 6 hours).
# validators-4 (Oct 9): 「10年国債」 counts as a maturity; cashtags may drop "$".
# validators-5 (Oct 9): "24-year high" is a lookback; "one million" supports 100万.
# validators-6 (Oct 9): retry once more so the remaining bond rejection reports its source wording.
RELAXED_CHECKS = ("validators-6", tuple(sorted(pulse_titles.VALIDATION_FAILURES)))
VALIDATION_JOB_TABLES = ("signal_headline_translation_jobs", "x_market_jobs", "preview_summary_jobs", "pulse_title_jobs")


def release_relaxed_rejections(db_path, now=None, revision=RELAXED_CHECKS):
    now = time.time() if now is None else now
    marker, kinds = revision
    released = 0
    with monitor.connect(db_path) as db:
        db.execute("CREATE TABLE IF NOT EXISTS validator_releases(revision TEXT PRIMARY KEY, released_at REAL NOT NULL)")
        if db.execute("SELECT 1 FROM validator_releases WHERE revision=?", (marker,)).fetchone():
            return 0
        placeholders = ",".join("?" * len(kinds))
        for table in VALIDATION_JOB_TABLES:
            if db.execute("SELECT 1 FROM sqlite_master WHERE type='table' AND name=?", (table,)).fetchone():
                released += db.execute(f"UPDATE {table} SET next_at=? WHERE state='retry' AND next_at>? "
                                       f"AND failure_kind IN ({placeholders})", (now, now, *kinds)).rowcount
        db.execute("INSERT INTO validator_releases VALUES(?,?)", (marker, now))
        db.commit()
    return released


def log_publication_failure(lane, error):
    """Log bounded type/code metadata without inspecting messages or content."""
    if type(lane) is not str or lane not in PUBLICATION_FAILURE_LANES:
        lane = "publication-unavailable"
    # Custom class names can contain arbitrary text; use their nearest trusted
    # built-in/SQLite base rather than echoing any user-defined name.
    exception_class = next((PUBLICATION_EXCEPTION_CLASSES[base]
                            for base in type(error).__mro__
                            if base in PUBLICATION_EXCEPTION_CLASSES), "Exception")
    code = None
    if isinstance(error, sqlite3.Error):
        try:
            candidate = getattr(error, "sqlite_errorcode", None)
        except Exception:
            candidate = None
        if type(candidate) is int and candidate in SQLITE_FAILURE_NAMES:
            code = candidate
    print(json.dumps({"lane": lane, "exceptionClass": exception_class,
                      "sqliteErrorCode": code, "sqliteErrorName": SQLITE_FAILURE_NAMES.get(code)},
                     separators=(",", ":")), flush=True)


def failure_detail(error):
    """Bounded, value-free detail for a log line: the operating-system error name (ENOSPC, EACCES...), the SQLite result-code name, and the
    code location (file:line:function) where it was raised. Never the message, a path, a value or a class name supplied by data."""
    parts = []
    code = getattr(error, "errno", None) if isinstance(error, OSError) else None
    if type(code) is int and code in errno.errorcode:
        parts.append("errno=" + errno.errorcode[code])
    if isinstance(error, sqlite3.Error):
        try:
            candidate = getattr(error, "sqlite_errorcode", None)
        except Exception:
            candidate = None
        if type(candidate) is int and candidate in SQLITE_FAILURE_NAMES:
            parts.append("sqlite=" + SQLITE_FAILURE_NAMES[candidate])
    frames = traceback.extract_tb(error.__traceback__) if getattr(error, "__traceback__", None) else []
    if frames:
        last = frames[-1]
        parts.append(f"at={Path(last.filename).name}:{int(last.lineno or 0)}:{re.sub(r'[^A-Za-z0-9_<>]', '', str(last.name))[:40]}")
    return " ".join(parts)


def utc_now():
    return datetime.now(timezone.utc).isoformat(timespec="milliseconds")


def positive_int(name, default, minimum):
    try:
        return max(minimum, int(os.environ.get(name, default)))
    except ValueError:
        return default


def configured_tickers(value):
    configured = [item.strip().upper() for item in value.split(",") if item.strip()]
    if not configured:
        return list(monitor.PROVIDERS)
    # A full roster written before a company was added (the 22 of Oct 10, or
    # the older list with AMZN) means "every company", not a frozen subset.
    full_before = {frozenset(LEGACY_FULL_TICKERS),
                   frozenset("BE" if ticker == "AMZN" else ticker for ticker in LEGACY_FULL_TICKERS)}
    if len(set(configured)) == len(configured) == len(LEGACY_FULL_TICKERS) and frozenset(configured) in full_before:
        return list(monitor.PROVIDERS)
    unknown = sorted(set(configured) - set(monitor.PROVIDERS))
    if unknown:
        raise ValueError("Unknown RESEARCH_TICKERS: " + ", ".join(unknown))
    return configured


def timestamp_age_seconds(value):
    if not value:
        return None
    try:
        parsed = datetime.fromisoformat(value.replace("Z", "+00:00"))
        if parsed.tzinfo is None:
            parsed = parsed.replace(tzinfo=timezone.utc)
        return max(0, int((datetime.now(timezone.utc) - parsed.astimezone(timezone.utc)).total_seconds()))
    except (TypeError, ValueError, OverflowError):
        return None


def timestamp_latency_ms(started_at, completed_at):
    """Return a bounded measured interval, or None for invalid/future evidence."""
    try:
        started = datetime.fromisoformat(str(started_at).replace("Z", "+00:00"))
        completed = datetime.fromisoformat(str(completed_at).replace("Z", "+00:00"))
        if started.tzinfo is None or completed.tzinfo is None or completed < started:
            return None
        latency = round((completed - started).total_seconds() * 1000)
        return latency if latency <= 31 * 24 * 60 * 60 * 1000 else None
    except (TypeError, ValueError, OverflowError):
        return None


def timestamp_at_or_after(value, reference):
    """Return whether two timezone-aware timestamps prove post-start activity."""
    try:
        observed = datetime.fromisoformat(str(value).replace("Z", "+00:00"))
        started = datetime.fromisoformat(str(reference).replace("Z", "+00:00"))
        if observed.tzinfo is None or started.tzinfo is None:
            return False
        return observed.astimezone(timezone.utc) >= started.astimezone(timezone.utc)
    except (TypeError, ValueError, OverflowError):
        return False


def bounded_retry_schedule(value, reference):
    """Classify a persisted retry time without letting corrupt values block work."""
    if not value:
        return "due", None
    try:
        current = datetime.fromisoformat(str(reference).replace("Z", "+00:00"))
        scheduled = datetime.fromisoformat(str(value).replace("Z", "+00:00"))
        if current.tzinfo is None or scheduled.tzinfo is None:
            return "invalid", None
        current = current.astimezone(timezone.utc)
        scheduled = scheduled.astimezone(timezone.utc)
        if scheduled <= current:
            return "due", None
        if scheduled <= current + timedelta(days=7):
            return "deferred", scheduled
    except (TypeError, ValueError, OverflowError):
        return "invalid", None
    return "invalid", None


def body_error_kind(error):
    """Return a bounded, URL-free category for a persisted body-fetch error."""
    if error == "http-429":
        return "rateLimited"
    if error in {"http-401", "http-403", "http-451", "verification-page"}:
        return "accessRestricted"
    if error == "timeout":
        return "timeout"
    if error and re.fullmatch(r"http-5\d\d", error):
        return "server"
    if error in {
        "no-extractable-text", "sec-exhibit-unavailable", "pdf-encrypted",
        "pdf-page-limit", "pdf-no-text", "pdf-timeout", "pdf-extract-failed",
        "invalid-pdf",
    }:
        return "extraction"
    if error in {
        "unsupported-content-type", "empty-or-oversized-source",
        "invalid-source-response",
    }:
        return "invalidResponse"
    return "other"


def bounded_future_timestamp(value, reference):
    """Return a valid near-future UTC time, otherwise treat the value as due."""
    _state, scheduled = bounded_retry_schedule(value, reference)
    return scheduled


def active_body_host_backoff_state(db, reference):
    """Load bounded private host circuits and their earliest safe retry."""
    try:
        current = datetime.fromisoformat(str(reference).replace("Z", "+00:00"))
        if current.tzinfo is None:
            return {}, None
        current = current.astimezone(timezone.utc)
    except (TypeError, ValueError, OverflowError):
        return {}, None
    active = {}
    # Do not pre-filter ISO timestamps as text. Valid offsets can invert their
    # lexical ordering relative to UTC (for example 04:30-02:00 is 06:30Z),
    # which could otherwise make a live circuit disappear from both states.
    for row in db.execute("""
      SELECT host,failures,error,retry_at,updated_at
      FROM body_host_backoff LIMIT 10000
    """).fetchall():
        try:
            updated = datetime.fromisoformat(str(row["updated_at"]).replace("Z", "+00:00"))
            retry = datetime.fromisoformat(str(row["retry_at"]).replace("Z", "+00:00"))
            failures = int(row["failures"])
            if updated.tzinfo is None or retry.tzinfo is None:
                continue
            updated = updated.astimezone(timezone.utc)
            retry = retry.astimezone(timezone.utc)
        except (TypeError, ValueError, OverflowError):
            continue
        host = row["host"]
        if (
            monitor.source_hostname(f"https://{host}") != host
            or row["error"] not in monitor.ACCESS_RESTRICTED_ERRORS
            or not 1 <= failures <= 1_000_000
            or updated > current + timedelta(minutes=5)
            or retry <= current
            or retry > updated + timedelta(days=7, minutes=5)
        ):
            continue
        active[host] = retry
    next_probe = min(active.values()).isoformat(timespec="milliseconds") if active else None
    return active, next_probe


def active_body_host_backoffs(db, reference):
    """Return active circuit hostnames for internal queue filtering only."""
    active, _next_probe = active_body_host_backoff_state(db, reference)
    return set(active)


def due_body_host_backoff_state(db, reference):
    """Return valid expired circuit hosts and their evidence-backed due times."""
    try:
        current = datetime.fromisoformat(str(reference).replace("Z", "+00:00"))
        if current.tzinfo is None:
            return {}
        current = current.astimezone(timezone.utc)
    except (TypeError, ValueError, OverflowError):
        return {}
    due = {}
    for row in db.execute("""
      SELECT host,failures,error,retry_at,updated_at
      FROM body_host_backoff LIMIT 10000
    """).fetchall():
        try:
            updated = datetime.fromisoformat(str(row["updated_at"]).replace("Z", "+00:00"))
            retry = datetime.fromisoformat(str(row["retry_at"]).replace("Z", "+00:00"))
            failures = int(row["failures"])
            if updated.tzinfo is None or retry.tzinfo is None:
                continue
            updated = updated.astimezone(timezone.utc)
            retry = retry.astimezone(timezone.utc)
        except (TypeError, ValueError, OverflowError):
            continue
        host = row["host"]
        if (
            monitor.source_hostname(f"https://{host}") == host
            and row["error"] in monitor.ACCESS_RESTRICTED_ERRORS
            and 1 <= failures <= 1_000_000
            and updated <= current + timedelta(minutes=5)
            and updated <= retry <= current
            and retry <= updated + timedelta(days=7, minutes=5)
        ):
            due[host] = retry
    return due


def due_body_host_backoffs(db, reference):
    """Return valid expired circuit hostnames eligible for one private probe."""
    return set(due_body_host_backoff_state(db, reference))


def process_observation_latency_ms(value, started_at):
    """Return bounded post-start latency only for observations not in the future."""
    try:
        observed = datetime.fromisoformat(str(value).replace("Z", "+00:00"))
        started = datetime.fromisoformat(str(started_at).replace("Z", "+00:00"))
        if observed.tzinfo is None or started.tzinfo is None:
            return None
        observed = observed.astimezone(timezone.utc)
        started = started.astimezone(timezone.utc)
        if observed < started or observed > datetime.now(timezone.utc):
            return None
        latency = round((observed - started).total_seconds() * 1000)
        return latency if latency <= 31 * 24 * 60 * 60 * 1000 else None
    except (TypeError, ValueError, OverflowError):
        return None


def priority_source_coverage(state, configured_tickers):
    """Summarize post-start priority checks without exposing source details."""
    configured = [ticker for ticker in PRIORITY_SEC_TICKERS if ticker in configured_tickers]
    companies = state.get("companies") if isinstance(state.get("companies"), dict) else {}
    checked = []
    latencies = []
    for ticker in configured:
        company = companies.get(ticker)
        if not isinstance(company, dict):
            continue
        latency = process_observation_latency_ms(
            company.get("checkedAt"), state.get("startedAt")
        )
        if latency is not None:
            checked.append(company)
            latencies.append(latency)
    healthy = sum(1 for company in checked if company.get("status") in {"ok", "fallback"})
    degraded = len(checked) - healthy
    return {
        "targetCount": len(PRIORITY_SEC_TICKERS),
        "configuredCount": len(configured),
        "checkedSinceStart": len(checked),
        "healthy": healthy,
        "degraded": degraded,
        "pending": len(configured) - len(checked),
        "omitted": len(PRIORITY_SEC_TICKERS) - len(configured),
        "completionLatencyMs": max(latencies) if len(checked) == len(configured) and latencies else None,
    }


def discovery_signature(result, links):
    """Hash bounded discovery evidence so same-URL feed revisions are observed."""
    digest = hashlib.sha256()

    def add(value):
        text = "" if value is None else str(value)
        digest.update(len(text).to_bytes(8, "big"))
        for offset in range(0, len(text), 4096):
            digest.update(text[offset:offset + 4096].encode("utf-8", "replace"))

    for key in (
        "status", "route", "sourceUrl", "sourceFormat", "sourcesChecked",
        "sourcesConfigured", "error",
    ):
        add(result.get(key))
    for url in sorted(links):
        add(url)
        candidate = links[url]
        if isinstance(candidate, dict):
            for key in (
                "title", "publishedOn", "publishedAt", "contentType", "contentBytes", "inlineText",
                "secForm", "secAccession", "secCik", "secFilingDate", "secAcceptanceDateTime",
            ):
                add(candidate.get(key))
        else:
            add(candidate)
    return digest.hexdigest()


def discovery_has_verified_route(result):
    """True when at least one lawful official route completed successfully."""
    route = result.get("route")
    if route is not None:
        return route != "none"
    return result.get("status") in {"ok", "fallback"}


def release_events_allowed(baseline_ready, ticker, result, inserted, verified_sources, cached_sources=()):
    """May the URLs this discovery result added become release events (alerts, drafts, earnings lines)?

    Not before the job's first verified result (the database baseline), and not from the first verified result of a source address
    the ticker never read before: a changed or added route lists releases that already exist (Nov 23: COHR's GlobeNewswire feed
    put three past quarters on phones; LRCX's IR-top PDFs brought October's results back). Records the address as read.
    An address already read counts as known when a completed run named it or its last good response is cached (a supplemental SEC
    route that only becomes the named route when the company feed fails was read every cycle before, so its new filings alert)."""
    source_url = result.get("sourceUrl")
    first_from_source = (discovery_has_verified_route(result) and (ticker, source_url) not in verified_sources
                         and source_url not in (cached_sources or ()))
    if first_from_source:
        verified_sources.add((ticker, source_url))
        if inserted:
            print(json.dumps({"event": "discovery-source-baseline", "ticker": ticker, "baselined": len(inserted)}), flush=True)
    return bool(baseline_ready) and not first_from_source


SOURCE_STATUS_INTERVAL_SECONDS = 3600


class SourceStatusLog:
    """Dec 19 (Research Notes showed nothing newer than Dec 16): one discovery-source-status line per company each hour, with every
    source's outcome counts (ok, reused from cache, failed and the last failure code, the candidates it last listed) and how many URLs
    became release events or were baselined. A newsroom failing beside a healthy SEC route, or a route whose releases were all
    baselined, was silent before."""

    def __init__(self, clock=time.monotonic, interval=SOURCE_STATUS_INTERVAL_SECONDS, emit=None):
        self.clock = clock
        self.interval = interval
        self.emit = emit or (lambda line: print(json.dumps(line, sort_keys=True), flush=True))
        self.lock = threading.Lock()
        self.tickers = {}
        self.next_at = clock() + interval

    def record(self, ticker, outcomes, new_events=0, baselined=0, status=None):
        with self.lock:
            entry = self.tickers.setdefault(ticker, {"polls": 0, "newEvents": 0, "baselined": 0, "status": None, "sources": {}})
            entry["polls"] += 1
            entry["newEvents"] += int(new_events)
            entry["baselined"] += int(baselined)
            entry["status"] = status
            for route, host, code, candidates in outcomes or ():
                source = entry["sources"].setdefault(f"{route}@{host}", {"ok": 0, "cached": 0, "failed": 0, "lastFailure": None,
                                                                        "candidates": 0})
                if code in ("ok", "cached"):
                    source[code] += 1
                    source["candidates"] = int(candidates)
                else:
                    source["failed"] += 1
                    source["lastFailure"] = str(code)[:60]

    def emit_if_due(self, force=False):
        with self.lock:
            if not force and self.clock() < self.next_at:
                return 0
            tickers, self.tickers = self.tickers, {}
            self.next_at = self.clock() + self.interval
        for ticker in sorted(tickers):
            entry = tickers[ticker]
            self.emit({"event": "discovery-source-status", "ticker": ticker, "windowSeconds": self.interval, **entry})
        return len(tickers)


def discovery_requires_backoff(result):
    """Back off only total discovery failures, not a supplemental-route outage."""
    return result.get("status") == "degraded" and not discovery_has_verified_route(result)


def discovery_jobs(tickers):
    """Opt in only configured issuers to independently bounded SEC jobs."""
    jobs = {}
    for ticker in tickers:
        if monitor.PROVIDERS[ticker].get("independentSupplemental"):
            jobs[ticker] = (ticker, "primary")
            jobs[ticker + ":supplemental"] = (ticker, "supplemental")
        else:
            jobs[ticker] = (ticker, None)
    return jobs


def discovery_phase_cache(ticker, phase, current, incoming):
    """A late phase may update only its own validators, never another phase's."""
    if phase is None:
        return incoming
    urls = {source["url"] for source in monitor.monitoring_sources(ticker, scope=phase)}
    return {**{url: state for url, state in current.items() if url not in urls},
            **{url: state for url, state in incoming.items() if url in urls}}


def combined_discovery_state(primary, supplemental):
    """Expose missing/failed SEC coverage without slowing a verified issuer."""
    phases = {"primary": primary, "supplemental": supplemental}
    complete = [state for state in phases.values() if state is not None]
    latest = max(complete, key=lambda state: state["checkedAt"])
    verified = {name: state for name, state in phases.items()
                if state is not None and discovery_has_verified_route(state)}
    missing = any(state is None for state in phases.values())
    failed = any(state is not None and state["status"] == "degraded" for state in phases.values())
    status = ("degraded" if missing or failed else
              "fallback" if any(state["status"] == "fallback" for state in complete) else "ok")
    route = ("primary+supplemental" if len(verified) == 2 else
             "primary" if "primary" in verified else
             "supplemental" if "supplemental" in verified else "none")
    return {
        **latest, "status": status, "route": route,
        "candidates": sum(state["candidates"] for state in complete),
        "error": next((state["error"] for state in complete if state["status"] == "degraded"), None),
        "pendingPhases": [name for name, state in phases.items() if state is None],
        "phases": {name: dict(state) for name, state in phases.items() if state is not None},
    }


def backup_failure_kind(exc):
    """A fixed code for the failed backup, never its message or a path."""
    if isinstance(exc, OSError):
        return {errno.ENOSPC: "no-space", errno.EDQUOT: "quota-exceeded", errno.EACCES: "permission-denied",
                errno.EPERM: "permission-denied", errno.EROFS: "read-only-filesystem",
                errno.EIO: "io-error"}.get(exc.errno, "os-error")
    if isinstance(exc, ValueError) and re.fullmatch(r"(?:backup|database)-[a-z-]{1,40}", str(exc)):
        return str(exc)
    if isinstance(exc, sqlite3.Error):
        return "disk-full" if "full" in str(exc).lower() else "sqlite-error"
    return "other"


def backup_disk(path, database=None):
    """Volume usage, database and retained-backup sizes (aggregate only)."""
    result = {"diskFreeBytes": None, "diskTotalBytes": None, "databaseBytes": None,
              "backupBytes": None, "backupFiles": None}
    try:
        usage = shutil.disk_usage(path if Path(path).exists() else Path(path).parent)
        result.update(diskFreeBytes=usage.free, diskTotalBytes=usage.total)
    except OSError:
        pass
    if database is not None:
        try:
            result["databaseBytes"] = sum(Path(str(database) + suffix).stat().st_size
                                          for suffix in ("", "-wal", "-shm")
                                          if Path(str(database) + suffix).is_file())
        except OSError:
            pass
    try:
        files = [entry for entry in Path(path).iterdir() if entry.is_file() and not entry.is_symlink()]
        result.update(backupBytes=sum(entry.stat().st_size for entry in files), backupFiles=len(files),
                      backupKinds=backup_kinds(files))
    except OSError:
        pass
    return result


def backup_kinds(files):
    """How many files of each shape the backup directory holds, with the timestamp replaced: {'research-STAMP.sqlite': 7, ...}. Shapes only, no
    names, so /health can show what the files are when their count looks wrong (Nov 13: 1,013 files, no way to tell what they were). Names that are not
    ours are reduced to 'other.<extension>'."""
    kinds = {}
    for entry in files:
        match = re.fullmatch(r"research-[0-9]{8}T[0-9]{6}\.[0-9]{6}Z(\.[A-Za-z0-9._-]{1,30})?", entry.name)
        if match:
            shape = "research-STAMP" + (match[1] or "")
        else:           # another name: only its extension, never the name
            extension = re.fullmatch(r".*(\.[A-Za-z0-9]{1,10})", entry.name)
            shape = "other" + (extension[1] if extension else "")
        kinds[shape] = kinds.get(shape, 0) + 1
    return dict(sorted(kinds.items(), key=lambda item: -item[1])[:8])


class AutomaticMonitor:
    def __init__(self, db_path, snapshot_path):
        self.db_path = Path(db_path)
        self.snapshot_path = Path(snapshot_path)
        self.fast_seconds = positive_int("RESEARCH_FAST_POLL_SECONDS", 3, 3)
        self.standard_seconds = positive_int("RESEARCH_STANDARD_POLL_SECONDS", 5, 5)
        self.workers = positive_int("RESEARCH_MAX_WORKERS", 8, 1)
        self.body_interval = positive_int("RESEARCH_BODY_FETCH_INTERVAL_SECONDS", 10, 5)
        self.body_batch = min(100, positive_int("RESEARCH_BODY_FETCH_BATCH", 2, 1))
        # Off-hours pacing (Nov 22): slower background work only while U.S. markets are closed and no release is near.
        self.pacing = off_hours.Pacing()
        self.backup_interval = positive_int("RESEARCH_BACKUP_INTERVAL_SECONDS", 3600, 300)
        self.backup_grace = positive_int("RESEARCH_BACKUP_GRACE_SECONDS", 600, 60)
        self.backup_retention = positive_int("RESEARCH_BACKUP_RETENTION", 24, 2)
        self.monitor_stale_seconds = positive_int("RESEARCH_MONITOR_STALE_SECONDS", 60, 15)
        self.incident_check_seconds = positive_int("RESEARCH_INCIDENT_CHECK_SECONDS", 5, 1)
        self.incident_watch_alert_seconds = INCIDENT_WATCH_ALERT_SECONDS
        self.notification_interval = positive_int("RESEARCH_INCIDENT_DELIVERY_INTERVAL_SECONDS", 5, 1)
        self.notification_max_attempts = min(
            20, positive_int("RESEARCH_INCIDENT_DELIVERY_MAX_ATTEMPTS", 5, 1)
        )
        self.backup_dir = Path(os.environ.get(
            "RESEARCH_BACKUP_DIR", str(self.db_path.parent / "backups")
        ))
        self.auto_drafts_requested = os.environ.get("RESEARCH_AUTO_DRAFTS", "").strip().lower() in {"1", "true", "yes"}
        self.generation_daily_limit = positive_int("RESEARCH_AUTO_DRAFT_DAILY_LIMIT", 20, 1)
        self.generation_token_limit = positive_int("RESEARCH_AUTO_DRAFT_TOKEN_LIMIT", 100_000, 10_000)
        self.generation_max_attempts = positive_int("RESEARCH_AUTO_DRAFT_MAX_ATTEMPTS", 3, 1)
        self.generation_interval = positive_int("RESEARCH_AUTO_DRAFT_INTERVAL_SECONDS", 5, 1)
        try:
            brief_generator.configuration()
            generation_configured = True
        except brief_generator.GenerationUnavailable:
            generation_configured = False
        self.auto_drafts_enabled = self.auto_drafts_requested and generation_configured
        try:
            self.notification_config = incident_delivery.configuration()
            notification_configured = self.notification_config["configured"]
            notification_error = None
        except incident_delivery.DeliveryUnavailable as exc:
            self.notification_config = {"requested": True, "configured": False, "enabled": False}
            notification_configured = False
            notification_error = str(exc)
        self.notification_enabled = bool(self.notification_config.get("enabled"))
        self.web_push_enabled = bool(web_push.configuration()["enabled"])
        self.tickers = configured_tickers(os.environ.get("RESEARCH_TICKERS", ""))
        self.source_status = SourceStatusLog()
        self.signals_enabled = os.environ.get("RESEARCH_SIGNALS_ENABLED", "").lower() in {"1", "true", "yes"}
        self.x_stream_requested = x_stream_runtime.requested()
        self.x_stream_status = {"mode": "waiting"} if self.x_stream_requested else None
        self.priority_completion_latency_ms = None
        # Owner, Nov 15: the translation watch's clocks start at this service start, so a restart never alerts for older history.
        self.started_ts = time.time()
        self.company_wire_watch_at = None
        self.priority_metrics_interval = positive_int(
            "RESEARCH_PRIORITY_METRICS_INTERVAL_SECONDS", 300, 30
        )
        self.priority_metrics_signature = None
        self.next_priority_metrics_at = 0.0
        self.news_cache_seconds = positive_int("RESEARCH_NEWS_CACHE_SECONDS", 2, 0)
        self.translation_workers = min(6, positive_int("RESEARCH_TRANSLATION_WORKERS", 3, 1))
        self.news_cache_lock = threading.Lock()
        self.news_cache = {}
        # A background refresher recomputes each requested feed within about a
        # second of a committed write. While it recomputes, visitors get the
        # previous result (at most STALE_SECONDS old) instead of waiting. The
        # owner chose speed: a withdrawn story may stay visible that long, as if
        # the page had been opened a few seconds earlier. 0 turns this off.
        self.news_stale_seconds = positive_int("RESEARCH_NEWS_STALE_SECONDS", 30, 0)
        self.news_compute_ms = []
        self.news_requested = {}
        # (finished, database version when it began, payload); built once right after start.
        self.wire_cache = None
        self.wire_lock = threading.Lock()
        self.wire_requested_at = time.monotonic()
        self.live_cache = None
        self.live_state_cache = None
        self.live_lock = threading.Lock()
        self.live_requested_at = time.monotonic()
        self.live_full_requested_at = self.live_requested_at
        self.body_probe_urls = set()
        self.body_probe_eligible_at = {}
        self.stop_event = threading.Event()
        self.backup_initial_complete = threading.Event()
        # Dec 2: granted in the order of asking, and a hold over 3 s is logged with its holder (fair_lock.py; the discovery worker
        # waited tens of seconds per source check behind threads that take the lock again right after releasing it).
        self.db_lock = fair_lock.FairLock("db")
        self.snapshot_dirty = threading.Event()
        self.state_lock = threading.Lock()
        self.state = {
            "ready": False,
            "startedAt": utc_now(),
            "lastCycleAt": None,
            "lastCycleDurationMs": None,
            "lastCycleCompanies": 0,
            "lastChangeAt": None,
            "cycles": 0,
            "newSources": 0,
            "sourceChecks": 0,
            "sourceFetchErrors": 0,
            "sourceNotModified": 0,
            "discoveryCache": {
                "persistedSources": 0, "invalidatedSources": 0,
                "conditionalRequests": 0, "notModifiedResponses": 0,
                "freshResponses": 0, "lastUpdatedAt": None,
            },
            "bodyFetch": {
                "lastPollAt": None, "lastBatchAt": None,
                "lastBatchDurationMs": None, "lastBatchChecks": 0,
                "lastBatchErrors": 0, "lastBatchNotModified": 0,
                "healthy": None, "consecutiveFailures": 0, "lastError": None,
                "retrySeconds": 0, "nextRetryAt": None,
            },
            "pendingBodies": 0,
            "bodyBacklog": {
                "eligible": 0, "hostDeferred": 0,
                "activeHostCircuits": 0, "nextHostProbeAt": None,
                "dueHostCircuits": 0, "scheduledHostProbes": 0,
                "retryDeferred": 0, "accessRestricted": 0, "rateLimited": 0,
                "errorKinds": {
                    "accessRestricted": 0, "rateLimited": 0, "timeout": 0,
                    "server": 0, "extraction": 0, "invalidResponse": 0,
                    "other": 0,
                },
                "invalidRetrySchedules": 0,
                "recheckDeferred": 0, "neverFetched": 0,
                "detectedNeverFetched": 0, "baselineNeverFetched": 0,
                "detectedNeverFetchedMeasured": 0, "detectedNeverFetchedUnmeasured": 0,
                "detectedNeverFetchedAgeMaxMs": None,
                "oldestDetectedNeverFetchedAt": None,
                "fairnessScheduled": False,
                "fairnessAgeMs": None,
                "fairnessSharedHost": False,
                "scheduledDetectedNeverFetched": 0,
                "scheduledBaselineNeverFetched": 0,
                "scheduledExtractionPending": 0,
                "scheduledRecheck": 0,
                "extractionPending": 0, "extracted": 0,
                "canonicalAliasRows": 0,
                "canonicalDuplicateGroups": 0,
                "canonicalDuplicateRows": 0,
                "canonicalInvalidRows": 0,
                "total": 0, "measuredAt": None,
            },
            "tickerCount": len(self.tickers),
            "generation": {
                "requested": self.auto_drafts_requested, "configured": generation_configured,
                "enabled": self.auto_drafts_enabled, "dailyLimit": self.generation_daily_limit,
                "tokenLimit": self.generation_token_limit, "maxAttempts": self.generation_max_attempts,
            },
            "backup": {
                "enabled": True, "intervalSeconds": self.backup_interval,
                "graceSeconds": self.backup_grace,
                "retention": min(self.backup_retention, 168), "lastAttemptAt": None,
                "lastSuccessAt": None, "healthy": None, "backupCount": 0,
                "lastError": None,
            },
            # Dec 7: the daily encrypted off-site copy (offsite_backup.py). Off unless TECH_PHASE_EXTERNAL_BACKUP_ENABLED=true.
            "offsiteBackup": offsite_backup.public_state(offsite_backup.load_state(self.db_path.parent)),
            # Dec 7: the hourly member-data retention purge (enforce_data_retention, after each backup). Counts and times only.
            "retentionPurge": {"enabled": member_data_retention.purge_enabled(), "runsAfter": "hourly-backup",
                               "lastRunAt": None, "lastStatus": None, "lastCounts": None, "lastError": None, "runsSinceStart": 0},
            "incidentWatch": {
                "enabled": True, "intervalSeconds": self.incident_check_seconds,
                "lastCheckAt": None, "healthy": None, "lastError": None, "failingSince": None,
            },
            "priorityPersistence": {
                "lastAttemptAt": None, "lastSuccessAt": None,
                "healthy": None, "lastError": None,
            },
            "notification": {
                "requested": self.notification_config["requested"],
                "configured": notification_configured, "enabled": self.notification_enabled,
                "intervalSeconds": self.notification_interval,
                "maxAttempts": self.notification_max_attempts,
                "attempts": 0, "delivered": 0, "lastAttemptAt": None,
                "lastSuccessAt": None, "lastError": notification_error,
            },
            "webPush": {
                "enabled": self.web_push_enabled,
                "status": "waiting" if self.web_push_enabled else "disabled",
                "intervalSeconds": WEB_PUSH_POLL_SECONDS, "activeDevices": 0,
                "maxDevices": web_push.DEVICE_LIMIT,
                "attempted": 0, "accepted": 0, "uncertain": 0,
                "attempted24Hours": 0, "accepted24Hours": 0,
                "uncertain24Hours": 0, "expired24Hours": 0,
                "detectionToAttemptSamples24Hours": 0,
                "detectionToAttemptAverageMs24Hours": None,
                "detectionToAttemptMaxMs24Hours": None,
                "providerResponseSamples24Hours": 0,
                "providerResponseAverageMs24Hours": None,
                "providerResponseMaxMs24Hours": None,
                "detectionToOutcomeSamples24Hours": 0,
                "detectionToOutcomeAverageMs24Hours": None,
                "detectionToOutcomeMaxMs24Hours": None,
                "polls": 0, "failures": 0, "consecutiveFailures": 0,
                "recoveries": 0, "lastPollAt": None, "lastSuccessAt": None,
                "lastFailureAt": None, "lastAttemptAt": None, "lastAcceptedAt": None,
                "lastPollAgeSeconds": None,
                "pollOverdueAfterSeconds": WEB_PUSH_STALE_SECONDS,
                "pollOverdue": False,
            },
            # The Financial Radar's twice-daily refresh (radar_refresh.py): counts and times only, never the URL or secret.
            "radarRefresh": {
                "status": "waiting" if radar_refresh.config() else "off",
                "missing": radar_refresh.missing_settings(),   # setting names only, never values
                "slotsJst": [f"{h:02d}:{m:02d}" for h, m in radar_refresh.SLOTS_JST],
                "slot": None, "refreshed": None, "failed": None, "checkedAt": None, "nextAt": None,
            },
            "companies": {},
        }
        self.publication_wakes = {name: threading.Event() for name in (
            "market", "results", "official", "preview",
            *(f"headlines-{index}" for index in range(self.translation_workers)),
        )}
        # Dec 1: every long-running thread is supervised (thread_supervisor.py; self.workers is the network-worker count): an
        # exception is logged, backed off and restarted, and each thread is on /health ("workerThreads").
        self.supervisor = thread_supervisor.Supervisor(self.stop_event, detail=failure_detail)
        self.thread = self.supervisor.thread("research-monitor", self.run_supervised)
        self.generation_thread = self.supervisor.thread("brief-generator", self.run_generation)
        self.backup_thread = self.supervisor.thread("database-backup", self.run_backup)
        self.offsite_backup_thread = self.supervisor.thread("offsite-backup", self.run_offsite_backup)
        self.release_watch_thread = self.supervisor.thread("release-watch", self.run_release_watch)
        self.incident_thread = self.supervisor.thread("incident-watch", self.run_incident_watch)
        self.notification_thread = self.supervisor.thread("incident-delivery", self.run_notification_delivery)
        self.signals_thread = self.supervisor.thread("research-signals", self.run_signals)
        # The X stream, preflight and trial are one-shot or self-supervised (paid API): a failure is shown, never re-run.
        self.x_stream_thread = (self.supervisor.thread("x-filtered-stream", self.run_x_stream, restart=False)
                                if self.x_stream_requested else None)
        self.x_preflight_thread = (self.supervisor.thread("x-metadata-preflight", self.run_x_preflight, restart=False)
                                   if x_preflight_service.requested() else None)
        self.x_stream_trial_thread = (self.supervisor.thread("x-receive-only-trial", self.run_x_stream_trial, restart=False)
                                      if x_stream_trial_service.requested() else None)
        self.push_thread = self.supervisor.thread("web-push-pilot", self.run_web_push)
        self.price_alert_thread = self.supervisor.thread("price-alerts", self.run_price_alerts)
        self.value_check_thread = self.supervisor.thread("value-check", self.run_value_check)
        self.compare_values_thread = self.supervisor.thread("compare-values", self.run_compare_values)
        self.push_demo_thread = self.supervisor.thread("push-demo-target", self.run_push_demo)
        self.note_translation_thread = self.supervisor.thread("note-translation", self.run_note_translation)
        # Several headline workers translate different articles at once. Each
        # job is leased to one worker in an IMMEDIATE transaction, so no article
        # is translated twice; validation and the daily budget are unchanged.
        self.headline_translation_threads = [
            self.supervisor.thread(f"headline-translation-{index}", self.run_headline_translation, index)
            for index in range(self.translation_workers)]
        self.market_translation_thread = self.supervisor.thread("market-translation", self.run_market_translation)
        self.result_thread = self.supervisor.thread("result-publication", self.run_results)
        self.preview_summary_thread = self.supervisor.thread("preview-summary", self.run_preview_summaries)
        self.news_refresh_thread = self.supervisor.thread("news-refresh", self.run_news_refresh)
        self.wire_refresh_thread = self.supervisor.thread("company-wire-refresh", self.run_company_wire_refresh)
        self.live_refresh_thread = self.supervisor.thread("live-refresh", self.run_live_refresh)
        self.snapshot_thread = self.supervisor.thread("snapshot-writer", self.run_snapshot_writer)
        self.pulse_title_thread = self.supervisor.thread("pulse-titles", self.run_pulse_titles)
        self.official_research_thread = self.supervisor.thread("official-research", self.run_official_research)
        self.deep_analysis_thread = self.supervisor.thread("deep-analysis", self.run_deep_analysis)
        self.auto_dive_thread = self.supervisor.thread("auto-dive", self.run_auto_dive)
        self.note_article_thread = self.supervisor.thread("research-note-articles", self.run_note_articles)
        self.watch_earnings_thread = self.supervisor.thread("watch-earnings", self.run_watch_earnings)
        self.earnings_patrol_thread = self.supervisor.thread("earnings-patrol", self.run_earnings_patrol)
        self.earnings_prior_thread = self.supervisor.thread("earnings-prior-backfill", self.run_earnings_prior_backfill)
        self.mu_measurement_thread = self.supervisor.thread("mu-earnings-measurement", self.run_mu_measurement)
        self.channel_probe = official_channel_probe.Probe()
        self.channel_probe_thread = self.supervisor.thread("official-channel-probe", self.run_channel_probe)
        self.comparison_warm_thread = self.supervisor.thread("comparison-warm-clock", self.run_comparison_warm)
        self.radar_refresh_thread = self.supervisor.thread("radar-refresh-clock", self.run_radar_refresh)
        self.pro_compare_thread = self.supervisor.thread("pro-compare-check", self.run_pro_compare)
        self.feed_watchdog_thread = self.supervisor.thread("feed-watchdog", self.run_feed_watchdog)
        self.weekly_thread = self.supervisor.thread("weekly-auto-draft-clock", self.run_weekly)
        self.ownership_thread = self.supervisor.thread("ownership-data", self.run_ownership)
        self.dart_buyback_thread = self.supervisor.thread("dart-buybacks", self.run_dart_buybacks)
        self.event_results_thread = self.supervisor.thread("event-results", self.run_event_results)
        self.news_thread = self.supervisor.thread("stock-news-intake", self.run_stock_news)
        self.company_wire_thread = self.supervisor.thread("company-wire", self.run_company_wire)
        # Dec 3 (owner): a 5%-plus holder's Schedule 13G / 13D on a watched company, as a company headline (large_holder_filings.py).
        self.large_holder_thread = self.supervisor.thread("large-holder-filings", self.run_large_holder_filings)
        self.company_wire_errors = {}
        # Set by an intake round that stored new headlines; the translator runs right after it (owner, Nov 15: 待たない).
        self.company_wire_arrived = threading.Event()
        self.company_wire_translation_thread = self.supervisor.thread("company-wire-translation", self.run_company_wire_translation)

    def run_x_preflight(self):
        # Startup backup may temporarily require one full extra DB-sized copy.
        # Observe the volume only after that work (or recovery) has completed.
        completed = self.backup_initial_complete.wait(30)
        with self.state_lock:
            backup_ready = completed and self.state["backup"]["healthy"] is True
        x_preflight_service.run_once(self.db_path, self.stop_event, allow_metadata=backup_ready)

    def trial_backup_readiness(self, probe_end_at, margin_seconds):
        now = datetime.now(timezone.utc)
        with self.state_lock:
            backup = dict(self.state["backup"])
        try:
            success = datetime.fromisoformat(backup["lastSuccessAt"].replace("Z", "+00:00")).astimezone(timezone.utc)
            attempted = (datetime.fromisoformat(backup["lastAttemptAt"].replace("Z", "+00:00")).astimezone(timezone.utc)
                         if backup["lastAttemptAt"] else None)
            next_due = success + timedelta(seconds=self.backup_interval)
            healthy = (self.backup_initial_complete.is_set() and backup["healthy"] is True
                       and not self.stop_event.is_set() and (attempted is None or attempted <= success)
                       and next_due > probe_end_at + timedelta(seconds=margin_seconds))
            return {"healthy": healthy, "next_backup_at": next_due.isoformat(), "verified_at": now.isoformat()}
        except (TypeError, ValueError, AttributeError):
            return {"healthy": False, "next_backup_at": None, "verified_at": now.isoformat()}

    def run_x_stream_trial(self):
        if not self.backup_initial_complete.wait(30) or self.stop_event.is_set():
            return
        x_stream_trial_service.run_once(self.db_path, self.stop_event,
                                       backup_readiness=self.trial_backup_readiness)

    def run_x_stream(self):
        if not self.x_stream_requested:
            return
        def report(state):
            with self.state_lock:
                self.x_stream_status = state
        x_stream_pilot.PilotSupervisor(self.db_path, self.tickers, self.stop_event,
                                    self.wake_publication_workers, report=report).run()

    def run_note_translation(self):
        if note_translation.configuration(os.environ) is None:
            return
        while not self.stop_event.is_set():
            try:
                fresh = note_translation.run_once(self.db_path)
                question_translation.run_once(self.db_path)
                question_translation.run_once(self.db_path, target='ja')
                if fresh == 'idle':
                    # One-time redo of English made under an older policy; own share of the daily limit.
                    note_translation.run_backfill_once(self.db_path)
            except Exception:
                print("note-translation-unavailable", flush=True)
            self.stop_event.wait(30)

    def run_headline_translation(self, index=0):
        if headline_translation.configuration(os.environ) is None:
            return
        wake = self.publication_wakes[f"headlines-{index}"]
        while not self.stop_event.is_set():
            wake.clear()
            result = None
            try:
                result = headline_translation.run_once(self.db_path)
            except Exception as exc:
                log_publication_failure("headline-translation-unavailable", exc)
            # A completed job means the queue may hold more: continue almost
            # at once instead of idling 5 s per headline. Failures still wait.
            # Extra workers only help with a backlog; when idle they wait for a
            # new-article wake instead of rescanning the queue every 5 s.
            if not self.stop_event.is_set():
                wake.wait(0.2 if result in PRODUCTIVE_RESULTS else self.idle_wait(5) if index == 0 else 60)

    def run_market_translation(self):
        if headline_translation.configuration(os.environ) is None:
            return
        wake = self.publication_wakes["market"]
        while not self.stop_event.is_set():
            wake.clear()
            result = None
            try:
                result = x_market_news.run_once(self.db_path)
            except Exception as exc:
                log_publication_failure("market-translation-unavailable", exc)
            if not self.stop_event.is_set():
                wake.wait(0.2 if result in PRODUCTIVE_RESULTS else self.idle_wait(5))

    def run_preview_summaries(self):
        # Bilingual one-line summary + detail for original-preview stories.
        if not original_preview_enabled() or headline_translation.configuration(os.environ) is None:
            return
        wake = self.publication_wakes["preview"]
        while not self.stop_event.is_set():
            wake.clear()
            result = None
            try:
                result = preview_summaries.run_once(self.db_path)
            except Exception as exc:
                log_publication_failure("preview-summary-unavailable", exc)
            if not self.stop_event.is_set():
                wake.wait(0.2 if result in PRODUCTIVE_RESULTS else self.idle_wait(5))

    def run_pulse_titles(self):
        # One-line strip titles for published stories whose headline is too long.
        # Dec 1: off unless PULSE_TITLES_ENABLED=true. Since Nov 15 the home band shows only the Stock News stories
        # (lib/research/news-pulse-items.ts homePulseItems), whose short headline comes with their translation; these titles
        # were shown nowhere, and the lane failed 46 of 76 calls in 24 hours of the shared budget.
        if os.environ.get("PULSE_TITLES_ENABLED") != "true" or headline_translation.configuration(os.environ) is None:
            return
        while not self.stop_event.is_set():
            result = None
            try:
                result = pulse_titles.run_once(self.db_path, self.latest_news(max_age=60))
            except Exception as exc:
                log_publication_failure("pulse-title-unavailable", exc)
            if not self.stop_event.is_set():
                self.stop_event.wait(0.5 if result in PRODUCTIVE_RESULTS else self.idle_wait(10))

    def run_news_refresh(self):
        """Recompute each recently requested feed after a write, off the request path."""
        # Build both feeds right after start, so the first visitor after a
        # deployment does not wait for a full rebuild (about 9 s on staging).
        for key in ((False, True) if original_preview_enabled() else (False,)):
            self.news_requested.setdefault(key, time.monotonic())
        while not self.stop_event.wait(1):
            for key, at in list(self.news_requested.items()):
                if time.monotonic() - at > NEWS_REFRESH_IDLE_SECONDS:
                    continue
                try:
                    self.refresh_news(key, min_interval=NEWS_REFRESH_MIN_INTERVAL_SECONDS)
                except Exception as exc:
                    log_publication_failure("news-refresh-unavailable", exc)

    def latest_news(self, max_age=None):
        """The most recently finished feed, for the push change detector.

        It must not start rebuilds of its own: the refresher already rebuilds
        each requested feed, and a second rebuilder doubled the CPU load.
        """
        finished = [entry for entry in self.news_cache.values() if entry]
        if finished:
            return max(finished, key=lambda entry: entry[1])[3]
        return self.public_news(max_age=max_age)

    def refresh_news(self, key, min_interval=0):
        cached = self.news_cache.get(key)
        if cached and cached[2] is not None and cached[2] == self.database_version():
            return False
        # One rebuild takes seconds of CPU; rebuilding after every write kept a
        # core busy and slowed every request. Visitors get the last result.
        if cached and time.monotonic() - cached[1] < min_interval:
            return False
        with self.news_cache_lock:
            started = time.monotonic()
            payload = self.compute_public_news(original_preview=key)
            self.news_cache[key] = (started, time.monotonic(), self.database_version(), payload)
            self.record_news_compute(started)
        return True

    def record_news_compute(self, started):
        samples = getattr(self, "news_compute_ms", None)
        if samples is not None:
            samples.append(round((time.monotonic() - started) * 1000))
            del samples[:-50]

    def news_timing(self):
        samples = sorted(getattr(self, "news_compute_ms", []) or [])
        if not samples:
            return {"samples": 0}
        return {"samples": len(samples), "computeP50Ms": samples[len(samples) // 2],
                "computeMaxMs": samples[-1], "staleSeconds": getattr(self, "news_stale_seconds", 0),
                # Milliseconds per step of the most recent rebuild.
                "lastSteps": dict(getattr(self, "news_compute_steps", {}) or {})}

    def run_results(self):
        # Numerical flashes must not wait for an LLM or require an API key.
        wake = self.publication_wakes["results"]
        # Once at start, off the loop: read SK hynix's Oct 28 notice through OpenDART and keep only a code for /health (no key, no value).
        threading.Thread(target=dart_api.self_check, name="dart-self-check", daemon=True).start()
        while not self.stop_event.is_set():
            wake.clear()
            try:
                if original_preview_enabled():
                    original_preview_news.publish_once(self.db_path)
            except Exception:
                print("original-preview-publication-unavailable", flush=True)
            try:
                analyst_news.run_once(self.db_path)
            except Exception as exc:
                log_publication_failure("analyst-news-publication-unavailable", exc)
            try:
                market_results.run_once(self.db_path, signals.SOURCES)
            except Exception:
                print("result-publication-unavailable", flush=True)
            try:
                # First stage: a company's own results page exists -> one "announced" line with its link, before any figure.
                earnings_announce.run_once(self.db_path)
            except Exception:
                print("earnings-announce-unavailable", flush=True)
            try:
                # SK hynix's results notice on DART (public RSS, no key): the early "announced" line; only requests inside the results window.
                dart_watch.run_once(self.db_path)
            except Exception:
                print("dart-watch-unavailable", flush=True)
            try:
                # The same results through OpenDART (needs OPENDART_API_KEY; no request at all without it): the notice, then its figures.
                dart_api.run_once(self.db_path)
            except Exception:
                print("dart-api-unavailable", flush=True)
            try:
                # Headline numbers copied from the issuer's own results table; no model, no wait (owner, Nov 12).
                issuer_result_flash.run_once(self.db_path)
            except Exception:
                print("issuer-result-flash-unavailable", flush=True)
            try:
                # TSMC's monthly revenue report as its own card, apart from the quarterly results (earnings-card-1202, Dec 2).
                import monthly_revenue
                monthly_revenue.run_once(self.db_path)
            except Exception:
                print("monthly-revenue-unavailable", flush=True)
            try:
                # Still no figures a minute after the release was detected (or no parser for the company): the core figures read from
                # the SEC filing's results exhibit by the generic table reader, only when its own checks pass (owner, Nov 29).
                generic_results.run_once(self.db_path)
            except Exception:
                print("issuer-result-generic-unavailable", flush=True)
            try:
                # Where the parser could not read the table: figures of the release's deep analysis, verified against the stored release.
                result_fallback.run_once(self.db_path)
            except Exception:
                print("issuer-result-fallback-unavailable", flush=True)
            try:
                # A tracked company's results release still without figures 30 minutes after it was announced: one log line.
                result_fallback.report_gaps(self.db_path)
            except Exception:
                print("issuer-result-gaps-unavailable", flush=True)
            if os.environ.get("OFFICIAL_HEADLINE_TRANSLATION_ENABLED") == "true":
                try:
                    x_market_news.publish_direct_once(self.db_path)
                except Exception:
                    print("market-facts-publication-unavailable", flush=True)
            if not self.stop_event.is_set():
                wake.wait(5)

    def run_official_research(self):
        wake = self.publication_wakes["official"]
        while not self.stop_event.is_set():
            wake.clear()
            if time.monotonic() - getattr(self, "_semantic_release_at", -60) >= 60:
                self._semantic_release_at = time.monotonic()
                try:
                    with official_research.connect(self.db_path) as db:
                        official_research.release_early_semantic_holds(db)
                except Exception as exc:
                    log_publication_failure("official-research-unavailable", exc)
            try:
                official_research.run_once(self.db_path)
            except Exception as exc:
                log_publication_failure("official-research-unavailable", exc)
            try:
                issuer_syndication.run_once(self.db_path, datetime.now(timezone.utc))
            except Exception:
                print("issuer-syndication-unavailable", flush=True)
            if time.monotonic() - getattr(self, "_note_relevance_at", -60) >= 60:
                # Research Note (owner, Dec 2): one model check a minute at most, for an issuer note no rule decides.
                self._note_relevance_at = time.monotonic()
                try:
                    state = research_note_selection.run_once(self.db_path)
                    line = research_note_selection.take_status() if state == "budget" else None
                    if line:
                        print(json.dumps(line), flush=True)
                except Exception as exc:
                    # Dec 19: with the exception's type (never its message), so the cause is visible.
                    print(json.dumps({"event": "research-note-relevance-unavailable", "error": type(exc).__name__}), flush=True)
            if not self.stop_event.is_set():
                wake.wait(5)

    def run_note_articles(self):
        # Research Note articles from the full announcement text (owner, Dec 6); idle unless RESEARCH_NOTE_ARTICLES_ENABLED=true.
        # Its own thread: an article takes up to two model calls, which must not hold up the issuer notes.
        # Dec 14: once an hour the lane says what it sees (enabled, candidates, pending, results by state, calls and budget), since its
        # idle / budget / disabled answers are otherwise silent. A busy database (SQLITE_BUSY / locked, e.g. the start-up migrations
        # or a backup holding the lock) is waited out briefly and tried again, not reported as the lane failing.
        last_status = -3600.0
        while not self.stop_event.is_set():
            state = None
            if time.monotonic() - last_status >= 3600:
                try:
                    print(json.dumps(research_note_article.status(self.db_path)), flush=True)
                    last_status = time.monotonic()
                except sqlite3.OperationalError:
                    pass  # A busy database (start-up): the status line is tried again on the next round.
                except Exception as exc:
                    last_status = time.monotonic()
                    log_publication_failure("research-note-article-unavailable", exc)
            try:
                state = research_note_article.run_once(self.db_path)
            except sqlite3.OperationalError as exc:
                if getattr(exc, "sqlite_errorcode", None) in (sqlite3.SQLITE_BUSY, sqlite3.SQLITE_LOCKED) or "locked" in str(exc):
                    print(json.dumps({"event": "research-note-article-busy"}), flush=True)
                    state = "busy"
                else:
                    log_publication_failure("research-note-article-unavailable", exc)
            except Exception as exc:
                log_publication_failure("research-note-article-unavailable", exc)
            self.stop_event.wait(15 if state == "busy" else 60 if state in (None, "idle", "budget", "disabled") else 5)

    def run_deep_analysis(self):
        # PRO analysis by RESEARCH_DEEP_MODEL; idle unless configured.
        while not self.stop_event.is_set():
            try:
                if deep_analysis.run_once(self.db_path) == 'idle' and deep_analysis.regenerate_once(self.db_path) == 'idle':  # Dec 18: once per listed ref
                    # Dec 18: the owner-only draft with the prepared remarks, once per listed ref (none listed yet; never published, never alerted),
                    # then the one-time 決算の深掘り batch for the listed companies (none listed: idle, no request)
                    deep_analysis.log_batch_texts_once(self.db_path)  # Dec 18: each stored batch draft's words to the log, once (no call)
                    if deep_analysis.draft_once(self.db_path) == 'idle' and deep_analysis.dive_batch_once(self.db_path) == 'idle' and deep_analysis.dive_batch_retry_once(self.db_path) == 'idle' and deep_analysis.retry_old_holds(self.db_path) == 'idle':  # flag-gated one-off; idle otherwise
                        if deep_analysis.backfill_roster(self.db_path) == 'idle':  # flag-gated one-off (roster releases without an analysis)
                            deep_analysis.repair_headlines(self.db_path)  # flag-gated one-off (Dec 15: long stored headlines)
            except Exception as exc:
                log_publication_failure("deep-analysis-unavailable", exc)
            self.stop_event.wait(10)

    def run_auto_dive(self):
        # Dec 18 (owner: the deep dive within 30 minutes of a release): its own worker, so a release never waits for the analysis queue.
        # Off unless RESEARCH_DIVE_AUTO=true (no request of any kind); publishing to members off unless RESEARCH_DIVE_AUTO_PUBLISH_HOURS.
        while not self.stop_event.is_set():
            state = "idle"
            try:
                auto_dive.publish_due(self.db_path)
                state = auto_dive.run_once(self.db_path)
            except Exception as exc:
                log_publication_failure("auto-dive-unavailable", exc)
            self.stop_event.wait(5 if state != "idle" else 30)

    def deep_analyses(self, query=None):
        """The PRO deep analyses (the site's server checks membership). Optional `kind`, `subject` (a ticker) and `limit` (1-30)
        narrow the answer; anything else is refused with ValueError."""
        query = query or {}
        kind = (query.get("kind") or [None])[0]
        subject = (query.get("subject") or [None])[0]
        limit = (query.get("limit") or ["30"])[0]
        if kind is not None and kind not in deep_analysis.MEMBER_KINDS:
            raise ValueError("invalid-kind")
        if subject is not None and not re.fullmatch(r"[A-Z]{1,5}(?:[.-][A-Z]{1,2})?", subject):
            raise ValueError("invalid-subject")
        if not re.fullmatch(r"[1-9][0-9]?", limit or "") or int(limit) > 30:
            raise ValueError("invalid-limit")
        with deep_analysis.connect(self.db_path) as db:
            return {"ok": True, "items": deep_analysis.member_view(db, limit=int(limit), kind=kind, subject=subject)}

    def deep_analysis_drafts(self, query=None):
        """The owner-only drafts of one company (Dec 18: the analysis written again with the prepared remarks, for comparison). Read only by
        the site's owner-only route; `subject` (a ticker) is required. Never part of /deep-analyses."""
        query = query or {}
        if set(query) - {"subject"}:
            raise ValueError("invalid-query")
        subject = (query.get("subject") or [None])[0]
        if subject is None or not re.fullmatch(r"[A-Z]{1,5}(?:[.-][A-Z]{1,2})?", subject):
            raise ValueError("invalid-subject")
        with deep_analysis.connect(self.db_path) as db:
            return {"ok": True, "items": auto_dive.view(db, subject) + deep_analysis.draft_view(db, subject)}

    def wake_publication_workers(self):
        # Notifications are local hints, not publication approval. Every worker
        # still enforces its own source, revision, retry and spending gates.
        for wake in self.publication_wakes.values():
            wake.set()

    def run_watch_earnings(self):
        while not self.stop_event.is_set():
            try:
                watch_earnings.run_once(self.db_path)
                watch_earnings.complete_dives(self.db_path)
            except Exception:
                print("watch-earnings-unavailable", flush=True)
            self.stop_event.wait(5)

    def run_earnings_patrol(self):
        """The 監視22銘柄 earnings patrol (earnings_patrol.py): every three hours, and a few minutes after each new results flash of a
        roster company. Off with EARNINGS_PATROL=false. Its problems reach the owner as operational incidents."""
        if not earnings_patrol.enabled():
            print("earnings-patrol-disabled", flush=True)
            return
        schedule = earnings_patrol.Schedule()
        if self.stop_event.wait(120):  # let the monitor open its database first
            return
        while not self.stop_event.is_set():
            now = datetime.now(timezone.utc)
            try:
                with self.db_lock, monitor.connect(self.db_path) as db:
                    newest = earnings_patrol.newest_flash(db)
                trigger = schedule.tick(newest, now)
                if trigger:
                    earnings_patrol.run_once(self.db_path, now, trigger, lock=self.db_lock)
            except Exception as exc:
                print("earnings-patrol-failed " + type(exc).__name__, flush=True)
            self.stop_event.wait(60)

    def run_earnings_prior_backfill(self):
        """Each tracked company's previous quarterly release, read from SEC in the background (earnings_prior_backfill.py): the calendar's
        会社予想 and 上方修正 are read against it. Ten minutes after start, then every six hours; off with EARNINGS_PRIOR_BACKFILL=false."""
        if not earnings_prior_backfill.enabled():
            print("earnings-prior-backfill-disabled", flush=True)
            return
        if self.stop_event.wait(earnings_prior_backfill.FIRST_DELAY_SECONDS):
            return
        while not self.stop_event.is_set():
            try:
                earnings_prior_backfill.run_once(self.db_path, lock=self.db_lock, log=lambda line: print(line, flush=True))
            except Exception as exc:
                print("earnings-prior-backfill-failed " + type(exc).__name__, flush=True)
            try:  # then the blanks of older stored results (earnings_refill.py): payloads only, once per parser version
                earnings_refill.run_once(self.db_path, lock=self.db_lock, log=lambda line: print(line, flush=True))
            except Exception as exc:
                print("earnings-refill-failed " + type(exc).__name__, flush=True)
            self.stop_event.wait(earnings_prior_backfill.INTERVAL.total_seconds())

    def run_event_results(self):
        """Big events (an election) and indicators without a reader of their own (ADP, ISM, FOMC, GDP, retail sales).
        Headline feeds are read while a watch is open; the three official pages (FRB, BEA, Census) on their own, faster around release times."""
        while not self.stop_event.is_set():
            wait = event_results.IDLE_SECONDS
            try:
                config = event_results.load_config()
                if event_results.active(config):
                    event_results.run_once(self.db_path, config=config)
                    wait = event_results.POLL_SECONDS
            except Exception as error:
                print(f"event-results-unavailable {type(error).__name__}", flush=True)
            try:
                indicator_results.run_once(self.db_path)
                wait = min(wait, indicator_results.next_wait())
            except Exception as error:
                print(f"indicator-results-unavailable {type(error).__name__} {failure_detail(error)}".rstrip(), flush=True)
            try:
                # at most every five minutes: a result stays in the headlines for seven days
                # Dec 17: not while a company's results are due (it held the shared lock 10.8 s at 21:00 during MU's release); the
                # archive keeps results that stay in the headlines for seven days, so a later run loses nothing
                if time.monotonic() - getattr(self, "_economic_archive_at", -1e9) >= 300 and not self.hot_tickers():
                    self._economic_archive_at = time.monotonic()
                    self.archive_economic_results()
            except Exception as error:
                print(f"economic-archive-unavailable {type(error).__name__}", flush=True)
            self.stop_event.wait(wait)

    def archive_economic_results(self):
        """Keeps each official BLS/BEA result for good (Nov 28): the news feed shows those headlines for seven days only, and the
        calendar lost the rows after that. Read-only on the headlines; the copy goes to event_results (economic_archive.py)."""
        with self.db_lock, stock_news.connect(self.db_path) as indicator_db:
            updates = signals.public_official_updates(indicator_db, reference=datetime.now(timezone.utc), limit=500, read_only=True)
        with self.db_lock, event_results.connect(self.db_path) as events_db:
            return economic_archive.archive(events_db, updates)

    def run_weekly(self):
        """Once a minute: is it Saturday morning, and has the owner turned the weekly draft on? Off unless turned on."""
        while not self.stop_event.is_set():
            try:
                self.weekly_auto_draft()
            except Exception:
                print("weekly-auto-draft-unavailable", flush=True)
            self.weekly_english()
            self.stop_event.wait(60)

    def weekly_english(self):
        """The English edition asked for by a publication (owner, Nov 30; weekly_translate.py): one issue per minute at most, never while a
        draft is being made, never twice for the same Japanese."""
        if not weekly_generator.LOCK.acquire(blocking=False):
            return
        try:
            weekly_translate.run_pending(self.db_path)
        except Exception as error:
            print(f"weekly-translate-unavailable {type(error).__name__}", flush=True)
        finally:
            weekly_generator.LOCK.release()

    def run_channel_probe(self):
        """Opt-in reachability probe for official earnings channels (OFFICIAL_CHANNEL_PROBE_ENABLED=true); status codes only."""
        while not self.stop_event.is_set():
            if official_channel_probe.enabled():
                try:
                    self.channel_probe.run_once()
                except Exception:
                    print("official-channel-probe-unavailable", flush=True)
                self.stop_event.wait(official_channel_probe.interval_seconds())
            else:
                self.stop_event.wait(300)

    def run_mu_measurement(self):
        while not self.stop_event.is_set():
            try:
                mu_earnings_measurement.run_once(self.db_path, env=os.environ)
            except Exception:
                print("mu-measurement-unavailable", flush=True)
            self.stop_event.wait(5)

    def ownership_path(self):
        return ownership_data.ownership_path(self.db_path)

    def run_ownership(self, popen=subprocess.Popen):
        """大口の動き (owner, Nov 22): 13F institutional totals, FINRA short interest, Form 4 open-market trades and buybacks.
        Off unless OWNERSHIP_DATA_ENABLED=true; every 15 minutes `ownership_data.py run-due` starts only the jobs that are due.
        Nov 22 incident: it runs in its own lower-priority process and writes only ownership.sqlite (never the monitor database),
        so its downloads, its 13F parse, its memory or a crash cannot slow, lock or restart the monitor."""
        if not ownership_data.enabled():
            return
        while not self.stop_event.is_set():
            try:
                code = self.run_child(popen, [sys.executable, str(Path(ownership_data.__file__).resolve()), "run-due",
                                              "--db", self.ownership_path()], OWNERSHIP_CHILD_LIMIT_SECONDS)
                if code:
                    print(json.dumps({"event": "ownership-data-exit", "code": code}), flush=True)
            except Exception as error:
                print(f"ownership-data-unavailable {type(error).__name__} {failure_detail(error)}".rstrip(), flush=True)
            self.stop_event.wait(900)

    def run_dart_buybacks(self):
        """クジラの足あと 自社株買い (owner, Dec 17): SK hynix's and Samsung Electronics' treasury-stock filings from DART's public RSS (no key),
        every minute on Korean weekdays 07:00-20:00 KST and every 10 minutes otherwise (dart_buybacks.rss_once). Off with the other whale
        data (OWNERSHIP_DATA_ENABLED). Writes only ownership.sqlite, one short autocommit insert per new filing. The figures come from the
        ownership child's 'dart' job when OPENDART_API_KEY is set; one line at start says which mode runs (never the key)."""
        if not ownership_data.enabled():
            return
        print(json.dumps({"event": "dart-buybacks", "key": dart_api.key()[0],
                          "mode": "rss+api" if dart_api.key()[0] == "set" else "rss-only"}), flush=True)
        while not self.stop_event.is_set():
            try:
                dart_buybacks.rss_once(self.ownership_path())
            except Exception as error:
                print(f"dart-buybacks-unavailable {type(error).__name__}", flush=True)
            self.stop_event.wait(15)

    def run_child(self, popen, command, limit_seconds):
        """Run a helper process; stop it when the monitor stops or it overruns. Returns its exit code (None when stopped)."""
        child = popen(command, stdin=subprocess.DEVNULL)
        deadline = time.monotonic() + limit_seconds
        try:
            while True:
                code = child.poll()
                if code is not None:
                    return code
                if self.stop_event.wait(2) or time.monotonic() > deadline:
                    return None
        finally:
            if child.poll() is None:
                child.terminate()
                try:
                    child.wait(timeout=10)
                except subprocess.TimeoutExpired:
                    child.kill()
                    child.wait(timeout=10)

    def run_comparison_warm(self):
        # The stock comparison's provider refresh: one call to the site per minute (off unless COMPARISON_WARM_URL and _SECRET are set).
        if not comparison_warm.config():
            return
        while not self.stop_event.is_set():
            result = comparison_warm.run_once()
            alerts = result.pop("leveragedAlerts", None)
            with self.state_lock:
                self.state["comparisonWarm"] = {**result, "leveragedAlerts": len(alerts or []), "checkedAt": utc_now()}
            if result.get("status") == "ok":
                self.sync_leveraged_alerts(alerts or [])
            self.stop_event.wait(comparison_warm.seconds_to_next_minute(time.time()))

    def sync_leveraged_alerts(self, alerts, now=None):
        """Owner, Dec 3: a レバETF fund whose day change is beyond ±100% (the split adjustment stepped in, or could not make it plausible)
        alerts the owner at once, one push per fund a New York trading date (leveraged_alerts.py; delivered as an operational incident)."""
        try:
            with self.db_lock, monitor.connect(self.db_path) as db:
                opened = leveraged_alerts.sync(db, alerts, now)
            for key in opened:
                print(json.dumps({"event": "leveraged-etf-alert", "key": key}), flush=True)
            return opened
        except Exception as error:
            print(f"leveraged-alerts-failed {type(error).__name__}", flush=True)
            return []

    def run_pro_compare(self, check=None):
        """HQ's daily check of the PRO-only Stock Comparison on production (production_watch.monitor_pro_compare): five minutes after
        start, then once a day (three hours after a failure). Off unless the comparison warm settings are set. A failure opens the
        operational incident cron:pro-compare, which the existing incident delivery alerts to the owner; a pass resolves it."""
        check = check or production_watch.monitor_pro_compare
        if not production_watch.monitor_settings():
            print("pro-compare off missing=COMPARISON_WARM_URL(https),COMPARISON_WARM_SECRET(32+)", flush=True)
            return
        if self.stop_event.wait(production_watch.PRO_COMPARE_START_DELAY):
            return
        deferred = False   # the previous run was a first 404, not recorded
        transient = 0      # runs in a row whose only problem was the SEC's figures not being read (not recorded yet)
        while not self.stop_event.is_set():
            wait = production_watch.PRO_COMPARE_INTERVAL
            try:
                outcome = check()
                if (outcome and not outcome[0] and production_watch.transient(outcome[1])
                        and transient < production_watch.PRO_COMPARE_TRANSIENT_RETRIES):
                    # Dec 1: asked again in ten minutes, twice, before the owner is alerted (an SEC refusal clears within minutes).
                    transient += 1
                    print(json.dumps({"event": "pro-compare", "ok": False, "transition": "retrying", "codes": outcome[1]},
                                     separators=(",", ":")), flush=True)
                    self.stop_event.wait(production_watch.PRO_COMPARE_TRANSIENT_RETRY)
                    continue
                transient = 0
                if outcome and not outcome[0] and list(outcome[1]) == ["http-404"] and not deferred:
                    # The site may not have deployed the route yet: asked again in 30 minutes; a second failure in a row is alerted.
                    deferred = True
                    print(json.dumps({"event": "pro-compare", "ok": False, "transition": "deferred", "code": "http-404"}, separators=(",", ":")), flush=True)
                    self.stop_event.wait(production_watch.PRO_COMPARE_NOT_FOUND_RETRY)
                    continue
                deferred = False
                if outcome:
                    ok, codes = outcome
                    with self.db_lock, monitor.connect(self.db_path) as db:
                        transition = cron_report.record(db, {"job": production_watch.MONITOR_JOB, "ok": ok, "codes": codes}, monitor)
                    print(json.dumps({"event": "pro-compare", "ok": ok, "transition": transition}, separators=(",", ":")), flush=True)
                    if not ok:
                        wait = production_watch.PRO_COMPARE_RETRY
            except Exception as exc:
                print(json.dumps({"event": "pro-compare-failed", "error": type(exc).__name__}, separators=(",", ":")), flush=True)
                wait = production_watch.PRO_COMPARE_RETRY
            self.stop_event.wait(wait)

    def run_feed_watchdog(self, evaluate=None):
        """Owner, Dec 7: share prices, dollar-yen, the site's link to the monitor and the price-target stream ticket, read from the site
        every five minutes while they should move; two bad reads in a row open an operational incident (feed_watchdog.py), which the
        incident delivery pushes to the owner's phone. Off unless FEED_WATCHDOG=true. The reads happen outside the database lock."""
        if not feed_watchdog.enabled():
            print("feed-watchdog off (FEED_WATCHDOG is not true)", flush=True)
            return
        evaluate = evaluate or (lambda: feed_watchdog.evaluate(time.time(), production_watch.request, feed_watchdog.site()))
        watchdog = feed_watchdog.Watchdog()
        if self.stop_event.wait(feed_watchdog.START_DELAY):
            return
        while not self.stop_event.is_set():
            try:
                verdicts = evaluate()
                with self.db_lock, monitor.connect(self.db_path) as db:
                    opened, resolved = watchdog.apply(db, verdicts, monitor)
                if opened or resolved or any(verdicts.values()):
                    print(feed_watchdog.log_line(verdicts, opened, resolved), flush=True)
            except Exception as exc:
                print(json.dumps({"event": "feed-watchdog-failed", "error": type(exc).__name__}, separators=(",", ":")), flush=True)
            self.stop_event.wait(feed_watchdog.INTERVAL)

    def run_radar_refresh(self, now=lambda: datetime.now(timezone.utc)):
        # The Financial Radar: every company calculated again at 08:00 and 22:30 JST (off unless the comparison warm settings are set).
        if not radar_refresh.config():
            # Nov 18: this lane was silently off in production for days (the two settings were never set here). Say so once, names only.
            print("radar-refresh off missing=" + (",".join(radar_refresh.missing_settings()) or "-"), flush=True)
            return
        schedule = radar_refresh.Schedule()
        while not self.stop_event.is_set():
            slot = schedule.due(now())
            wait = 60
            if slot:
                result = radar_refresh.run_once(should_stop=self.stop_event.is_set)
                schedule.record(slot, result)
                with self.state_lock:
                    self.state["radarRefresh"] = {**self.state["radarRefresh"], "refreshed": None, "failed": None, "failures": [], "stale": [],
                                                  **result, "slot": radar_refresh.iso(slot), "checkedAt": utc_now()}
                if schedule.done_slot != slot:
                    wait = radar_refresh.RETRY_AFTER
                print(f"radar-refresh {result.get('status')} refreshed={result.get('refreshed')} failed={result.get('failed')}"
                      f" stale={','.join(result.get('stale') or []) or '-'}", flush=True)
            with self.state_lock:
                self.state["radarRefresh"]["nextAt"] = radar_refresh.iso(radar_refresh.next_slot(now()))
            self.stop_event.wait(wait)

    def run_push_demo(self):
        """Nov 17 (owner): the scheduled demo price-target notice for filming (web_push.scheduled_demo_target). Checks the
        PUSH_DEMO_TARGET_AT variable right after boot and then every PUSH_DEMO_CHECK_SECONDS, so a value set shortly before the time
        still fires on time once Railway has restarted the service."""
        if not self.web_push_enabled:
            return
        handled = failed = None
        while not self.stop_event.is_set():
            # Everything inside the try: nothing here can stop this thread or the service; one safe line per failing value.
            value = None
            try:
                value = os.environ.get(web_push.DEMO_TARGET_VARIABLE, "").strip()
                parsed = web_push.parse_demo_target(value) if value and value != handled else None
                # The database is opened only once the time has come (or for a malformed value, to record and log it once).
                if value and value != handled and (parsed is None or time.time() >= parsed[0]):
                    db = web_push.connect(self.db_path)
                    try:
                        web_push.scheduled_demo_target(db, value)
                    finally:
                        db.close()
                    handled = value
            except Exception as exc:
                if failed != value:
                    failed = value
                    print(json.dumps({"event": "push-demo-target-error", "error": type(exc).__name__}), flush=True)
            self.stop_event.wait(PUSH_DEMO_CHECK_SECONDS)

    def run_price_alerts(self):
        """ウォッチリストの価格通知 (Nov 21): off unless PRICE_ALERT_PUSH_ENABLED is "true". A pass every five minutes while the U.S.
        regular session is open; price_alerts.run_once decides, so a closed market or a disabled switch costs nothing."""
        if not self.web_push_enabled:
            return
        while not self.stop_event.is_set():
            wait = price_alerts.CHECK_SECONDS
            if price_alerts.enabled():
                try:
                    db = web_push.connect(self.db_path)
                    try:
                        result = price_alerts.run_once(db)
                    finally:
                        db.close()
                    # A minute with no room for the pass is tried again in the next minute, not five minutes later.
                    if isinstance(result, dict) and result.get("status") == "credits-busy":
                        wait = price_alerts.BUSY_RETRY_SECONDS
                    price_alerts.STATUS["lastError"] = None
                except Exception as error:
                    # The class only: a Twelve Data message can carry the URL and the key.
                    price_alerts.STATUS["lastError"] = type(error).__name__
                    print(json.dumps({"event": "price-alerts-failed", "error": type(error).__name__}), flush=True)
            self.stop_event.wait(wait)

    def value_check_path(self):
        # Its own file next to the monitor database: five years of closes stay out of the main database and its backups
        # (they can be read again from the provider).
        return str(Path(self.db_path).with_name("value-check.sqlite"))

    def run_value_check(self, now=lambda: datetime.now(timezone.utc)):
        """割安判別ツール (Nov 22): off unless VALUE_CHECK_ENABLED is "true". Builds the five-year history once (paced, resumable),
        then one run each weekday after the close (value_check.due), and one make-up run for a missed close (value_check.next_run)."""
        if not value_check.enabled():
            return
        last_day = caught = None
        while not self.stop_event.is_set():
            try:
                db = value_check.connect(self.value_check_path())
                try:
                    plan, slot = value_check.next_run(now(), last_day, value_check.snapshot(db), caught)
                    if plan == "done":
                        last_day = slot
                    if plan in ("due", "first", "catch-up"):
                        result = value_check.run_once(db, should_stop=self.stop_event.is_set)
                        if plan == "due":
                            last_day = slot
                        elif plan == "first":
                            last_day = value_check.due(now(), None) or last_day
                        else:
                            caught = slot
                        print(json.dumps({"event": "value-check-run", "plan": plan, "asOf": result.get("asOf"), "credits": result.get("credits"),
                                          "ranked": {k: len(v["items"]) for k, v in result["universes"].items()},
                                          # the first ten of each list (public tickers), so the ranking can be checked from the logs
                                          "top": {k: [f'{i["ticker"]}:{i["score"]}' for i in v["items"][:10]] for k, v in result["universes"].items()},
                                          "values": len(result.get("values") or {})}),
                              flush=True)
                    elif value_check.ensure_values(db):
                        # A snapshot stored before the comparison's list existed: the list from the stored data, in memory only.
                        print(json.dumps({"event": "value-check-values-derived", "values": len(value_check.DERIVED.get("values") or {})}), flush=True)
                finally:
                    db.close()
            except Exception as error:
                value_check.STATUS["lastError"] = type(error).__name__
                print(json.dumps({"event": "value-check-failed", "error": type(error).__name__}), flush=True)
            self.stop_event.wait(300)

    def run_compare_values(self, now=lambda: datetime.now(timezone.utc)):
        """銘柄比較の割安性 for every comparable company (compare_values.py, owner Nov 26): one step about once a minute, in the
        background tier through the allocator; on with Treasure Hunt (VALUE_CHECK_ENABLED) unless COMPARE_VALUES_ENABLED is "false"."""
        if not value_check.enabled() or os.environ.get("COMPARE_VALUES_ENABLED", "true").strip().lower() == "false":
            return
        clock, last_log = {"at": 0}, 0.0
        while not self.stop_event.is_set():
            try:
                db = value_check.connect(self.value_check_path())
                try:
                    report = compare_values.step(db, now=now(), should_stop=self.stop_event.is_set, last_statement=clock,
                                                 sleep=lambda seconds: self.stop_event.wait(seconds))
                    if any(report.get(k) for k in ("facts", "updated", "backfilled", "statements", "computed")):
                        print(json.dumps({"event": "compare-values-step", **report}), flush=True)
                    if time.time() - last_log > 3600:
                        last_log = time.time()
                        print(json.dumps({"event": "compare-values-coverage", **compare_values.coverage(db)}), flush=True)
                finally:
                    db.close()
            except Exception as error:
                print(json.dumps({"event": "compare-values-failed", "error": type(error).__name__}), flush=True)
            self.stop_event.wait(60)

    def web_push_reads(self, db):
        """What one push poll reads from the database (the earnings flashes, approved news, notes, the weekly drafts and issues,
        answered questions and the economic releases). Dec 10: run on a snapshot off the shared lock (snapshot_read): the poll held
        the lock 3-14 s on most polls for this, mostly parsing and building items, and the discovery worker waited behind it. The
        same reads, in the same order, on the database as it was when the poll took the lock; a part that fails is empty and named,
        as before."""
        unavailable = []
        items = []
        try:
            # Earnings results are announced as soon as they are read (owner, Oct 15).
            items = [*items, *(item for item in market_results.public_feed(db) if item.get("kind") == "earnings")]
        except Exception:
            unavailable.append("web-push-results-unavailable")
        try:
            # Approved stock-news articles; the device's own news choices are applied inside deliver.
            items = [*items, *({**item, "kind": "news"} for item in news_drafts.public_feed(db, limit=10)["items"])]
        except Exception:
            unavailable.append("web-push-news-unavailable")
        try:
            # A new "ひとりごと" is announced to the PR members who turned it on (owner, Nov 2).
            notes = [post for post in editorial_posts.queue(db, 20, True, 0, None)["items"] if post.get("kind") == "notes"]
        except Exception:
            notes = []
            unavailable.append("web-push-notes-unavailable")
        try:
            weekly_drafts = weekly_issues.recent_drafts(db)
        except Exception:
            weekly_drafts = []
            unavailable.append("web-push-weekly-unavailable")
        try:
            weekly_issue_list = weekly_issues.recent_published(db)
        except Exception:
            weekly_issue_list = []
            unavailable.append("web-push-issues-unavailable")
        try:
            answered = questions.recent_answers(db)
        except Exception:
            answered = []
            unavailable.append("web-push-answers-unavailable")
        try:
            # Economic releases whose result the site has already read (BLS, BEA, and the ADP reader).
            updates = signals.public_official_updates(db, reference=datetime.now(timezone.utc), limit=500, read_only=True)
            try:
                route_errors = {row[0]: release_watch.persisted_error_code(row[1]) for row in db.execute(
                    "SELECT id,error FROM signal_routes WHERE id='bls-ppi'")}
            except Exception:
                route_errors = {}
            economic = web_push.economic_items(updates, event_results.public_view(db), route_errors)
        except Exception:
            economic = []
            unavailable.append("web-push-economic-unavailable")
        return {"items": items, "notes": notes, "weeklyDrafts": weekly_drafts, "weeklyIssues": weekly_issue_list,
                "answered": answered, "economic": economic, "unavailable": unavailable}

    def run_web_push(self):
        if not self.web_push_enabled:
            return
        while not self.stop_event.is_set():
            polled_at = utc_now()
            started = time.monotonic()
            lock_wait_ms = lock_hold_ms = 0
            try:
                items = self.public_price_targets()["items"]
                # Dec 2: 98 「スマホ通知の確認の遅れ」 warnings (a poll started more than 30 s ago) in one night. Each poll took the shared
                # database lock seven times, one read after another, and could wait behind the other workers each time (the live build
                # waits up to 7 s for the same lock), so a poll could run past 30 s and a new member notice waited that long. The reads
                # now share one wait, and a poll of 10 s or more logs where its time went (web-push-slow).
                # Dec 10: the lock is held only to start a snapshot (milliseconds); the reads and their parsing run off it.
                holds = []
                reads = snapshot_read.read(self.db_path, self.db_lock, self.web_push_reads, prepare=WEB_PUSH_SCHEMAS,
                                           connect=monitor.connect, label="web-push", holds=holds)
                lock_wait_ms = round(sum(waited for waited, _held in holds) * 1000)
                lock_hold_ms = round(sum(held for _waited, held in holds) * 1000)
                items = [*items, *reads["items"]]
                notes, weekly_drafts, weekly_issue_list = reads["notes"], reads["weeklyDrafts"], reads["weeklyIssues"]
                answered, economic = reads["answered"], reads["economic"]
                for line in reads["unavailable"]:
                    print(line, flush=True)
                read_ms = round((time.monotonic() - started) * 1000)
                if time.monotonic() - getattr(self, "_membership_probe_at", -1e9) >= 600:
                    # Which deployment answers the membership check (production or preview)? Read-only, every ten minutes.
                    self._membership_probe_at = time.monotonic()
                    try:
                        web_push.membership_probe(release_watch.PRODUCTION_OWNER_MEMBER_ID)
                    except Exception:
                        pass
                with web_push.connect(self.db_path) as db:
                    result = web_push.deliver(db, items)
                    web_push.deliver_notes(db, notes)
                    web_push.deliver_weekly_drafts(db, weekly_drafts)
                    web_push.deliver_weekly_issues(db, weekly_issue_list)
                    web_push.deliver_answers(db, answered)
                    web_push.deliver_economic(db, economic)
                poll_ms = round((time.monotonic() - started) * 1000)
                if poll_ms >= WEB_PUSH_SLOW_POLL_MS:
                    # Where a slow poll spent its time: the wait for the lock, the reads, and the sending.
                    print(json.dumps({"event": "web-push-slow", "pollMs": poll_ms, "lockWaitMs": lock_wait_ms, "lockHoldMs": lock_hold_ms,
                                      "readMs": read_ms}), flush=True)
                with self.state_lock:
                    previous = self.state["webPush"]
                    self.state["webPush"] = {
                        **previous, **result, "enabled": True,
                        "lastPollMs": poll_ms, "lastLockWaitMs": lock_wait_ms, "lastLockHoldMs": lock_hold_ms,
                        "maxPollMsSinceStart": max(previous.get("maxPollMsSinceStart") or 0, poll_ms),
                        "slowPollsSinceStart": (previous.get("slowPollsSinceStart") or 0) + int(poll_ms >= WEB_PUSH_SLOW_POLL_MS),
                        "polls": previous["polls"] + 1,
                        "recoveries": previous["recoveries"] + int(
                            previous["consecutiveFailures"] > 0),
                        "consecutiveFailures": 0, "lastPollAt": polled_at,
                        "lastSuccessAt": utc_now(),
                    }
            except Exception:
                with self.state_lock:
                    push = self.state["webPush"]
                    push.update({"status": "error", "polls": push["polls"] + 1,
                                 "failures": push["failures"] + 1,
                                 "consecutiveFailures": push["consecutiveFailures"] + 1,
                                 "lastPollAt": polled_at, "lastFailureAt": utc_now()})
            self.stop_event.wait(WEB_PUSH_POLL_SECONDS)

    def start(self):
        # Complete migrations before translation/result workers open their own
        # connections. Parallel PRAGMA checks followed by ALTER TABLE can race
        # on an existing volume and silently kill the discovery worker.
        with self.db_lock, monitor.connect(self.db_path) as db:
            watch_earnings.schema(db)
        try:
            with self.db_lock, monitor.connect(self.db_path) as db:
                signals.release_x_routes_for_new_token(db)
        except Exception as exc:
            log_publication_failure("x-route-release-unavailable", exc)
        with self.db_lock:
            released = release_interrupted_jobs(self.db_path)
        if released:
            print(json.dumps({"event": "interrupted-jobs-released", "jobs": released}), flush=True)
        with self.db_lock:
            relaxed = release_relaxed_rejections(self.db_path)
        if relaxed:
            print(json.dumps({"event": "relaxed-rejections-released", "jobs": relaxed}), flush=True)
        try:
            with self.db_lock, official_research.connect(self.db_path) as db:
                backlog = official_research.release_research_backlog_once(db, marker='research-backlog-6')
            if backlog:
                print(json.dumps({"event": "research-backlog-released", "jobs": backlog}), flush=True)
        except Exception as exc:
            log_publication_failure("official-research-unavailable", exc)
        # Dec 7: every supervised thread starts from the registry (the feed watchdog was created but never started from the old
        # hand-written list). Threads that are switched off return at once; a thread never started is a /health issue.
        self.supervisor.start_all()

    def stop(self):
        self.stop_event.set()
        self.wake_publication_workers()
        self.supervisor.join_all({**STOP_JOIN_SECONDS, **{f"headline-translation-{index}": 45
                                                          for index in range(self.translation_workers)}},
                                 default=STOP_JOIN_DEFAULT_SECONDS)

    def run_stock_news(self):
        # No schema writes or network activity until explicitly enabled.
        if os.environ.get("STOCK_NEWS_ENABLED", "").lower() != "true" or not os.environ.get("STOCK_NEWS_API_KEY", "").strip():
            return
        tickers = os.environ.get("STOCK_NEWS_TICKERS", "").split(",")
        if tickers == [""]:
            tickers = sorted(set(self.tickers) | signals.X_EXTRA_TICKERS)
        # Home news (owner, Nov 10): STOCK_NEWS_STREAMS="tech,market" reads the provider's all-ticker (technology sector) and general market
        # feeds, each at its own pace, instead of the watch list.
        streams = stock_news.stream_names()
        while not self.stop_event.is_set():
            try:
                # Independent connection: no shared database lock across HTTP.
                with stock_news.connect(self.db_path) as db:
                    if streams:
                        results = {name: stock_news.poll_stream(db, name) for name in streams}
                        result = {"status": "ok" if all(r["status"] in ("ok", "waiting") for r in results.values()) else "error", "streams": results}
                    else:
                        result = stock_news.poll(db, tickers)
                with self.state_lock:
                    self.state["stockNewsIntake"] = {**result, "checkedAt": utc_now()}
                if result.get("mirrored") or any(r.get("mirrored") for r in result.get("streams", {}).values()):
                    self.company_wire_arrived.set()
            except Exception:
                with self.state_lock:
                    self.state["stockNewsIntake"] = {"status": "error", "error": "stock-news-worker-failed"}
            self.stop_event.wait(15 if streams else 60)

    def run_company_wire(self):
        # Read-only headline collection; set COMPANY_WIRE_ENABLED=false to stop it.
        if os.environ.get("COMPANY_WIRE_ENABLED", "true").lower() == "false":
            return
        tickers = company_wire.roster()
        index = 0
        added = 0
        while not self.stop_event.is_set():
            try:
                with company_wire.connect(self.db_path) as db:
                    added += company_wire.poll_company(db, tickers[index % len(tickers)], self.company_wire_errors)
                    if index % len(tickers) == 0:
                        company_wire.prune(db)
            except Exception:
                print("company-wire-failed", flush=True)
            index += 1
            # One intake round is one pass over the roster; what it brought is translated right after it.
            if index % len(tickers) == 0 and added:
                self.company_wire_arrived.set()
                added = 0
            self.stop_event.wait(6)

    def run_large_holder_filings(self):
        """Every large_holder_filings.POLL_SECONDS: the watched companies' new Schedule 13G / 13D filings (SEC, with the monitor's own
        User-Agent and request window). Off with LARGE_HOLDER_FILINGS_ENABLED=false, and idle while the SEC User-Agent has no contact
        address (no request is ever sent without one)."""
        if not large_holder_filings.enabled():
            return
        while not self.stop_event.is_set():
            try:
                monitor.sec_user_agent()
            except ValueError:
                self.stop_event.wait(large_holder_filings.POLL_SECONDS)
                continue
            try:
                with company_wire.connect(self.db_path) as db:
                    result = large_holder_filings.run_once(db)
                with self.state_lock:
                    self.state["largeHolderFilings"] = {**result, "checkedAt": utc_now()}
                if result.get("published"):
                    print(json.dumps({"event": "large-holder-filings", **result}), flush=True)
            except Exception as error:
                print(f"large-holder-filings-failed {type(error).__name__}", flush=True)
            self.stop_event.wait(large_holder_filings.POLL_SECONDS)

    def run_company_wire_translation(self):
        if os.environ.get("COMPANY_WIRE_ENABLED", "true").lower() == "false":
            return
        # Owner, Nov 15 (まとめて訳す・待たない): translate right after every intake round that stored something, everything then
        # waiting in calls of at most 30, each article once. Owner, Nov 16 (呼び出しを1日に均す): a call needs a token of the
        # pacing bucket; headlines left queued without one are sent when the next token arrives, with or without a new intake
        # (company_wire.next_wake), and due retries are looked for at the latest every ten minutes.
        while not self.stop_event.is_set():
            self.company_wire_arrived.clear()
            pause = company_wire.RETRY_WAKE_SECONDS
            try:
                # run_once (inside run_round) records every result (and turns an unexpected error into a code) for the translation watch.
                results = company_wire.run_round(self.db_path)
                # Dec 6 (owner: the LIVE band headline is one line): then the one-line band headlines still missing.
                company_wire.run_band_shorts(self.db_path)
                for index, result in enumerate(results):
                    if company_wire.failing(result):
                        rejected = company_wire.ROUND_REJECTED[index] if index < len(company_wire.ROUND_REJECTED) else None
                        print(company_wire.failure_line(result, rejected), flush=True)
                if "disabled" not in results:
                    pause = company_wire.next_wake(self.db_path) - time.time() + 0.5
                    # A failing step is not repeated at once (the failed headlines wait for their retry time anyway).
                    pause = max(pause, 60 if any(company_wire.failing(result) for result in results) else 1)
            except Exception as error:
                print(f"company-wire-translation-failed {type(error).__name__} {failure_detail(error)}".rstrip(), flush=True)
                pause = 60
            deadline = time.monotonic() + min(pause, company_wire.RETRY_WAKE_SECONDS)
            while not self.stop_event.is_set() and time.monotonic() < deadline:
                if self.company_wire_arrived.wait(min(5, max(0.1, deadline - time.monotonic()))):
                    break

    def compute_company_wire(self):
        with company_wire.connect(self.db_path) as db:
            return company_wire.public_feed(db)

    def company_wire_feed(self):
        """The company headlines, from the last build when it is recent enough (see WIRE_REFRESH_*). A result is reused while it is
        at most news_stale_seconds old (the refresher replaces it within seconds of a write, the same allowance the owner chose for
        the news feed), or while nothing was written since it began. Requests that arrive during a build wait for that build."""
        if not hasattr(self, "wire_lock"):
            return self.compute_company_wire()
        arrived = time.monotonic()
        self.wire_requested_at = arrived
        cached = self.wire_cache
        if cached and self.wire_reusable(cached, arrived):
            return cached[2]
        with self.wire_lock:
            cached = self.wire_cache
            if cached and (cached[0] >= arrived or self.wire_reusable(cached, time.monotonic())):
                return cached[2]
            return self.build_company_wire()

    def wire_reusable(self, cached, at):
        age = at - cached[0]
        if age <= getattr(self, "news_stale_seconds", 0):
            return True
        return age <= WIRE_REFRESH_MAX_AGE and cached[1] is not None and cached[1] == self.database_version()

    def build_company_wire(self):
        """Callers hold wire_lock. The version is read first, so a write during the build is picked up by the next one."""
        version = self.database_version()
        payload = self.compute_company_wire()
        self.wire_cache = (time.monotonic(), version, payload)
        self.trace_company_wire(payload)
        return payload

    def trace_company_wire(self, payload):
        """Dec 17 (「掲載されてから10分ぐらいで消えた」): log one `company-wire-dropped` line (row id, ticker, fixed reason code, never a
        headline) for each row the previous build served that this one no longer shows, or shows in a way the site hides
        (company_wire.feed_drops). The previous build's rows are kept in memory only, so the first build after a start logs nothing.
        A failure here never affects the feed."""
        try:
            previous = getattr(self, "wire_served", None)
            current = company_wire.served_marks(payload, previous)
            if not current and isinstance(payload, dict) and not payload.get("items"):
                return
            if any(company_wire.feed_changes(previous, current)):
                db = company_wire.connect(self.db_path)
                try:
                    drops = company_wire.feed_drops(db, previous, current)
                finally:
                    db.close()
                for line in company_wire.drop_lines(drops):
                    print(line, flush=True)
            self.wire_served = current
        except Exception as exc:
            print(f"company-wire-drop-trace-failed {type(exc).__name__}", flush=True)

    def refresh_company_wire(self):
        """One background step: rebuild when something was written since the last build (or it is WIRE_REFRESH_MAX_AGE old),
        at most every few seconds while someone is reading and less often otherwise; nothing after NEWS_REFRESH_IDLE_SECONDS."""
        now = time.monotonic()
        idle = now - self.wire_requested_at
        if idle > NEWS_REFRESH_IDLE_SECONDS:
            return False
        cached = self.wire_cache
        if cached:
            age = now - cached[0]
            if age < (WIRE_REFRESH_ACTIVE_INTERVAL if idle <= WIRE_REFRESH_ACTIVE_SECONDS else WIRE_REFRESH_QUIET_INTERVAL):
                return False
            if age < WIRE_REFRESH_MAX_AGE and cached[1] is not None and cached[1] == self.database_version():
                return False
        with self.wire_lock:
            self.build_company_wire()
        return True

    def run_company_wire_refresh(self):
        while not self.stop_event.wait(1):
            try:
                self.refresh_company_wire()
            except Exception as exc:
                log_publication_failure("company-wire-refresh-unavailable", exc)
                # Requests still build their own answer; the refresher tries again later instead of every second.
                self.stop_event.wait(30)

    def stock_news_probe(self, payload=None):
        # One request at most once a minute per stream, whoever asks; it never changes the automatic intake setting.
        stream = (payload or {}).get("stream") if isinstance(payload, dict) else None
        if stream not in (None, "tech", "market"):
            raise ValueError("stock-news-unknown-stream")
        with self.state_lock:
            last = self.state.get(f"stockNewsProbeAt:{stream}", 0)
            if time.time() - last < 60:
                raise ValueError("stock-news-probe-wait")
            self.state[f"stockNewsProbeAt:{stream}"] = time.time()
        return stock_news.probe(stream)

    def stock_news_queue(self, limit=20):
        with stock_news.connect(self.db_path) as db:
            return stock_news.queue(db, limit)

    def official_research_detail(self, event_id, expected_source_sha, expected_body_sha):
        return official_research_detail.detail(self.db_path, event_id, expected_source_sha, expected_body_sha)

    def official_research_queue(self, limit=20, view="pending", **cursors):
        return official_research_diagnostics.queue(self.db_path, limit, view, **cursors)

    def generate_news_draft(self, payload):
        with stock_news.connect(self.db_path) as db:
            return news_drafts.generate(db, payload.get("articleId"), payload.get("revision"))

    def retry_news_draft(self, payload):
        with stock_news.connect(self.db_path) as db:
            return news_drafts.retry(db, payload)

    def review_news_draft(self, payload):
        with stock_news.connect(self.db_path) as db:
            return news_drafts.review(
                db, payload.get("articleId"), payload.get("revision"), payload.get("fingerprint"),
                payload.get("decision"), payload.get("reviewer"), payload.get("reason"),
                payload.get("verification"),
            )

    def save_news_draft(self, payload):
        with stock_news.connect(self.db_path) as db:
            return news_drafts.save_manual(db, payload)

    def public_news(self, *, original_preview=False, max_age=None):
        """Serve one shared computation to every visitor.

        - A request that arrives while a computation is running waits and
          reuses the result finished after it arrived (opening a page sends
          several requests at once; they must not recompute one after another).
        - A later request reuses the last result for up to news_cache_seconds
          only if no write was committed since, so withdrawals and corrections
          appear on the next request.
        - ``max_age`` lets the push change-detector accept a slightly older
          result instead of recomputing every second.
        """
        original_preview = bool(original_preview) and original_preview_enabled()
        key = original_preview
        if not getattr(self, "news_cache_seconds", 0) or not hasattr(self, "news_cache_lock"):
            return self.compute_public_news(original_preview=original_preview)
        arrived = time.monotonic()
        if max_age is None and hasattr(self, "news_requested"):
            self.news_requested[key] = arrived
        stale = getattr(self, "news_stale_seconds", 0)
        if stale and max_age is None:
            cached = self.news_cache.get(key)
            # The refresher replaces this within about a second of a write; if
            # it stops, requests fall back to computing synchronously.
            if cached and arrived - cached[1] <= stale:
                return cached[3]
        with self.news_cache_lock:
            cached = self.news_cache.get(key)
            if cached:
                started, finished, version, payload = cached
                age = time.monotonic() - started
                # Produced while this request waited: at most one computation old.
                if finished >= arrived:
                    return payload
                if max_age is not None and age <= max_age:
                    return payload
                if (age < self.news_cache_seconds and version is not None
                        and version == self.database_version()):
                    return payload
            started = time.monotonic()
            payload = self.compute_public_news(original_preview=original_preview)
            # Recorded after the computation, which may itself commit a write.
            self.news_cache[key] = (started, time.monotonic(), self.database_version(), payload)
            self.record_news_compute(started)
            return payload

    def database_version(self):
        try:
            return tuple((stat.st_mtime_ns, stat.st_size) for stat in (
                os.stat(path) for path in (self.db_path, Path(str(self.db_path) + "-wal"))
                if os.path.exists(path)))
        except OSError:
            return None

    def weekly_auto_draft(self, force=False, confirmed=False, request=""):
        """Saturday's weekly draft (or the owner's "make one now"). The model call is slow, so it runs on its own thread and the loop goes on."""
        if not force:
            try:
                with self.db_lock, weekly_issues.connect(self.db_path) as db:
                    if not weekly_generator.due(db, time.time()):
                        return False
            except Exception:
                return False
        if weekly_generator.LOCK.locked():
            return False

        def work():
            try:
                news = weekly_generator.headlines(self.public_news(max_age=3600), time.time())
            except Exception:
                news = []
            if force:
                weekly_generator.generate_now(self.db_path, time.time(), news, confirmed=confirmed, request=request)
            else:
                weekly_generator.run_if_due(self.db_path, time.time(), news)
        threading.Thread(target=work, name="weekly-auto-draft", daemon=True).start()
        return True

    def compute_public_news(self, *, original_preview=False):
        steps = {}
        clock = [time.monotonic()]

        def step(name, value):
            now = time.monotonic()
            steps[name] = round((now - clock[0]) * 1000)
            clock[0] = now
            return value
        with stock_news.connect(self.db_path) as db:
            drafts = step("drafts", news_drafts.public_feed(db))
            reference = datetime.now(timezone.utc)
            # Reuse this request's verified headlines. Research enrichment used
            # to run the same bridge sync and publication scan a second time.
            official = step("official", signals.public_official_updates(db, reference=reference, limit=500))
            research = step("research", official_research.news_projection(db, reference, official))
            market = step("market", x_market_news.public_feed(db))
            analyst = step("analyst", analyst_news.public_feed(db))
            results = step("results", market_results.public_feed(db, earnings_hours=24 * 7, floor=True))
            payload = step("bounded", news_history.bounded(pulse_titles.attach(db, {**drafts, **research,
                "marketUpdates": market, "analystUpdates": analyst, "resultBriefs": results})))
            try:
                # Results of big non-numeric events (an election), each backed by at least two outlets.
                with event_results.connect(self.db_path) as events_db:
                    payload = {**payload, "eventResults": event_results.public_view(events_db)}
            except Exception:
                print("event-results-read-unavailable", flush=True)
            try:
                # Research Note articles written from the full announcement (owner, Dec 6): the app offers only the notes listed here.
                # Dec 8: only the newest that fit the response's size limit; the app reads them all from /research-notes.
                payload = {**payload, "researchNotes": research_note_article.fitted(payload, research_note_article.public_view(db))}
            except Exception:
                print("research-note-articles-read-unavailable", flush=True)
            if original_preview and original_preview_enabled():
                try:
                    return step("preview", pulse_titles.attach(
                        db, original_preview_news.preview_payload(db, payload, reference)))
                except Exception:
                    # Optional test intake must never turn verified news into
                    # an outage, and a read never manufactures a receipt.
                    print("original-preview-read-unavailable", flush=True)
                finally:
                    self.news_compute_steps = steps
            self.news_compute_steps = steps
            return payload

    def posts_queue(self, limit=20, published=False, offset=0, post_id=None):
        with editorial_posts.connect(self.db_path) as db:
            return editorial_posts.queue(db, limit, published, offset, post_id)

    def save_post(self, payload, review=False):
        with editorial_posts.connect(self.db_path) as db:
            return editorial_posts.review(db, payload) if review else editorial_posts.save(db, payload)

    def submit_question(self, payload, owner_post=False):
        with questions.connect(self.db_path) as db:
            return questions.submit(db, payload, owner_post)

    def member_questions(self, owner_key, limit=20, board=False, page=1, owner_view=False):
        with questions.connect(self.db_path) as db:
            return questions.board_queue(db, owner_key, 10, page, owner_view) if board else questions.member_queue(db, owner_key, limit)

    def question_queue(self, view="pending", limit=50):
        # Ensure the answer-candidate table exists even on a fresh database.
        with editorial_posts.connect(self.db_path):
            pass
        with questions.connect(self.db_path) as db:
            return questions.moderation_queue(db, view, limit)

    def review_question(self, payload):
        with editorial_posts.connect(self.db_path):
            pass
        with questions.connect(self.db_path) as db:
            return questions.review(db, payload)

    def answer_question(self, payload):
        with editorial_posts.connect(self.db_path):
            pass
        with questions.connect(self.db_path) as db:
            return questions.answer(db, payload)

    def signal_queue(self, limit=30, view="all", ticker=None):
        with self.db_lock, monitor.connect(self.db_path) as db:
            result = signals.queue(db, limit=limit, view=view, ticker=ticker)
            result["priceTargetReconciliation"] = price_target_reconciliation.report(db)
        return {**result, "enabled": self.signals_enabled, "tickers": self.tickers,
                "workerAlive": self.signals_thread.is_alive()}

    def retained_source_detail(self, source_id, url, expected_sha):
        return retained_source_detail.detail(self.db_path, source_id, url, expected_sha)

    def signal_source_detail(self, event_id):
        return signal_source_detail.detail(self.db_path, event_id)

    def public_price_targets(self):
        return price_target_reader.read(self.db_path)

    def run_signals(self):
        if not self.signals_enabled:
            return
        try:
            import x_replay
            with self.db_lock, monitor.connect(self.db_path) as db:
                replay = x_replay.replay_acquired(db, signals.enabled_sources(), self.tickers)
            if replay['recovered'] or replay['invalidated']:
                self.wake_publication_workers()
        except Exception:
            # A replay problem must not stop fresh intake. Retained evidence
            # remains available for diagnosis and a later repaired restart.
            print('{"event":"signal-replay-error"}', flush=True)
        workers = 3
        # Do not wait for a whole batch: one slow publisher must not postpone
        # every other route's next due check. Keep only one request per source
        # in flight and no executor backlog, with the existing concurrency cap.
        in_flight = {}
        last_dispatched = {}
        dispatch_order = 0
        with ThreadPoolExecutor(max_workers=workers, thread_name_prefix="signal-source") as pool:
            while not self.stop_event.is_set():
                for source_id, (future, _source) in list(in_flight.items()):
                    if not future.done():
                        continue
                    del in_flight[source_id]
                    try:
                        future.result()
                    except Exception:
                        print('{"event":"signal-worker-error"}', flush=True)
                try:
                    with self.db_lock, monitor.connect(self.db_path) as db:
                        pending = signals.due(db)
                    pending = [source for source in pending if source["id"] not in in_flight
                               and not (self.x_stream_requested and source.get("format") == "x-api")]
                    # Oldest-dispatched first prevents frequent routes at the
                    # start of the config from starving the remaining routes.
                    pending.sort(key=lambda source: last_dispatched.get(source["id"], 0))
                    x_due_ids = [source["id"] for source in pending if source.get("format") == "x-api"]
                    x_enabled = not self.x_stream_requested and any(source.get('format') == 'x-api' for source in signals.enabled_sources())
                    selected = pending[:workers - len(in_flight)]
                    if x_enabled:
                        # Reserve one of the existing three slots for X, even
                        # while it is not yet due. Two slow article publishers
                        # cannot consume the lane needed by the next X poll.
                        active_x = sum(source.get('format') == 'x-api'
                                       for _future, source in in_flight.values())
                        active_other = len(in_flight) - active_x
                        selected = [s for s in pending if s.get('format') != 'x-api'][:max(0, 2-active_other)]
                        if not active_x and x_due_ids:
                            # Match the reservation layer's least-served choice;
                            # a source not dispatched must not block the chosen
                            # lane merely because it appears earlier in config.
                            current = datetime.now(timezone.utc)
                            with self.db_lock, monitor.connect(self.db_path) as db:
                                usage = {r['source_id']: r for r in db.execute('''
                                  SELECT source_id,count(*) AS attempts,max(attempted_at) AS latest
                                  FROM signal_x_request_attempts
                                  WHERE datetime(attempted_at)>datetime(?) AND datetime(attempted_at)<=datetime(?)
                                  GROUP BY source_id''',
                                  ((current-timedelta(hours=24)).isoformat(), current.isoformat()))}
                            x_choice = min(x_due_ids, key=lambda source_id: (
                                usage.get(source_id, {'attempts': 0})['attempts'],
                                usage.get(source_id, {'latest': ''})['latest'] or '',
                                x_due_ids.index(source_id),
                            ))
                            selected.insert(0, next(s for s in pending if s['id'] == x_choice))
                    for source in selected:
                        if self.stop_event.is_set():
                            break
                        in_flight[source["id"]] = (pool.submit(self.check_signal_source, source, x_due_ids), source)
                        dispatch_order += 1
                        last_dispatched[source["id"]] = dispatch_order
                except Exception:
                    print('{"event":"signal-worker-error"}', flush=True)
                self.stop_event.wait(1)

    def check_signal_source(self, source, x_due_ids=None):
        if self.x_stream_requested and source.get('format') == 'x-api':
            return  # Supervisor owns guarded stream/reconciliation/fallback.
        if self.stop_event.is_set():
            return
        # Network I/O and article parsing must not hold the shared database lock.
        reservation_error = None
        category_attempt, category_completion = None, None
        with self.db_lock, monitor.connect(self.db_path) as db:
            validators = {}
            try:
                signals.prepare_x_query_window(db, source)
                signals.require_x_polling_storage(db, source)
                category_attempt = signals.category_request_context(db, source, self.tickers)
                validators = (category_attempt['validators'] if category_attempt is not None else
                              signals.validators_for(db, source, self.tickers))
                signals.reserve_x_api_request(db, source, eligible_source_ids=x_due_ids)
            except Exception as exc:
                reservation_error = exc
        started = time.monotonic()
        try:
            if reservation_error:
                raise reservation_error
            response = signals.acquire(category_attempt['source'] if category_attempt is not None else source,
                                       validators, category_attempt['tickers'] if category_attempt is not None else self.tickers)
            if category_attempt is not None:
                # Taxonomy proof needs the actual raw representation. Parse it
                # here, then consume the prefetch guard under the save lock.
                category_completion = signals.prepare_category_response(category_attempt, response)
            elif not response.get("not_modified") and "_items" not in response:
                response["_items"] = signals.parse(source, response.pop("body"), self.tickers)
            failure = None
        except Exception as exc:
            response, failure = None, exc
        def cached_transport(_source, _validators):
            if failure:
                raise failure
            return response
        with self.db_lock, monitor.connect(self.db_path) as db:
            context = ({'category_attempt': category_attempt, 'category_completion': category_completion}
                       if category_attempt is not None else {})
            result = signals.check(db, source, self.tickers, transport=cached_transport, **context)
            if result["status"] != "deferred":
                db.execute("UPDATE signal_routes SET last_duration_ms=? WHERE id=?",
                           (round((time.monotonic() - started) * 1000), source["id"]))
        if result.get("events", 0) > 0:
            # Wake only after the transaction has committed and released the
            # shared lock; no worker should see an uncommitted source revision.
            self.wake_publication_workers()

    def discovery_poll_stale_seconds(self):
        return max(self.monitor_stale_seconds, DISCOVERY_POLL_STALE_SECONDS)

    def startup_stale_grace_seconds(self):
        """Seconds after a start during which the durable discovery and body-fetch clocks are not reported as stale: one normal
        cycle (the discovery overdue threshold, RESEARCH_MONITOR_STALE_SECONDS) plus STARTUP_STALE_MARGIN_SECONDS."""
        return self.discovery_poll_stale_seconds() + STARTUP_STALE_MARGIN_SECONDS

    def interval_for(self, ticker):
        provider = monitor.PROVIDERS[ticker]
        if provider.get("pollSeconds"):
            return max(3, int(provider["pollSeconds"]))
        pacing = getattr(self, "pacing", None)
        if provider["format"] == "rss" or provider.get("automaticSource") == "fallback":
            # The fast lane keeps its pace at all hours unless RESEARCH_OFF_HOURS_FAST_POLL_SECONDS is set.
            if pacing is not None and pacing.fast_seconds and pacing.slows(ticker):
                return max(self.fast_seconds, pacing.fast_seconds)
            return self.fast_seconds
        if pacing is not None and pacing.slows(ticker):
            return max(self.standard_seconds, pacing.standard_seconds)
        return self.standard_seconds

    def current_body_interval(self):
        """Seconds between body-fetch admissions: longer in off-hours (a newly found source is still admitted at once)."""
        pacing = getattr(self, "pacing", None)
        if pacing is not None and pacing.off_hours():
            return max(self.body_interval, pacing.body_interval)
        return self.body_interval

    def idle_wait(self, usual):
        """An idle worker's wait; a wake event still ends it at once."""
        pacing = getattr(self, "pacing", None)
        return pacing.idle(usual) if pacing is not None else usual

    def live_refresh_interval(self):
        pacing = getattr(self, "pacing", None)
        if pacing is not None and pacing.off_hours():
            return max(LIVE_REFRESH_INTERVAL, pacing.live_refresh_seconds)
        return LIVE_REFRESH_INTERVAL

    def live_max_age(self):
        # A cached build stays servable a little past the next background build, so no request waits for a build.
        return max(LIVE_MAX_AGE, self.live_refresh_interval() + 30)

    def collect_discovery_timed(self, ticker, cached_sources=None, source_scope=None):
        """Measure one official-source request separately from its polling interval."""
        started = time.monotonic()
        options = {"source_scope": source_scope} if source_scope is not None else {}
        result, links = monitor.collect_discovery(
            ticker, monitor.fetch, True, cached_sources, **options
        )
        return result, links, max(0, round((time.monotonic() - started) * 1000))

    def derive_health(self, state):
        """Add computed health fields to a private state copy and return issue codes."""
        priority_coverage = self.current_priority_source_coverage(state)
        state["prioritySources"] = priority_coverage
        cycle_age = timestamp_age_seconds(state["lastCycleAt"])
        state["lastCycleAgeSeconds"] = cycle_age
        backup = state["backup"]
        success_age = timestamp_age_seconds(backup["lastSuccessAt"])
        backup["lastSuccessAgeSeconds"] = success_age
        reference_age = success_age
        if reference_age is None:
            reference_age = timestamp_age_seconds(state["startedAt"])
        overdue_after = self.backup_interval + self.backup_grace
        backup["overdueAfterSeconds"] = overdue_after
        backup["overdue"] = reference_age is None or reference_age > overdue_after
        if backup["healthy"] is False:
            backup["status"] = "failed"
        elif backup["overdue"]:
            backup["status"] = "overdue"
        elif backup["healthy"] is True:
            backup["status"] = "ok"
        else:
            backup["status"] = "waiting"
        issues = []
        if state["ready"] and (cycle_age is None or cycle_age > self.monitor_stale_seconds):
            issues.append("monitor-stale")
        if state["ready"] and state.get("lastCycleCompanies", 0) > 0:
            if priority_coverage["pending"]:
                issues.append("priority-source-pending")
            if priority_coverage["degraded"]:
                issues.append("priority-source-degraded")
        if backup["status"] == "failed":
            issues.append("backup-failed")
        elif backup["status"] == "overdue":
            issues.append("backup-overdue")
        offsite = state.get("offsiteBackup")
        if offsite and offsite.get("enabled"):
            offsite_age = timestamp_age_seconds(offsite.get("lastSuccessAt"))
            offsite["lastSuccessAgeSeconds"] = offsite_age
            offsite["overdueAfterSeconds"] = offsite_backup.OVERDUE_SECONDS
            reference = offsite_age if offsite_age is not None else timestamp_age_seconds(state["startedAt"])
            offsite["overdue"] = reference is None or reference > offsite_backup.OVERDUE_SECONDS
            offsite["status"] = ("failed" if offsite.get("healthy") is False else "overdue" if offsite["overdue"]
                                 else "ok" if offsite.get("healthy") is True else "waiting")
            if offsite["status"] in ("failed", "overdue"):
                issues.append("offsite-backup-" + offsite["status"])
        elif offsite is not None:
            offsite["status"] = "disabled"
        watch = state["incidentWatch"]
        if watch["healthy"] is False:
            failing_for = timestamp_age_seconds(watch.get("failingSince"))
            if failing_for is not None and failing_for >= self.incident_watch_alert_seconds:
                issues.append("incident-watch-failed")
        if state["priorityPersistence"]["healthy"] is False:
            issues.append("priority-source-metrics-failed")
        push = state["webPush"]
        push_poll_age = timestamp_age_seconds(push["lastPollAt"])
        if push_poll_age is None and push["enabled"]:
            push_poll_age = timestamp_age_seconds(state["startedAt"])
        push["lastPollAgeSeconds"] = push_poll_age
        push["priceAlerts"] = price_alerts.public_status()
        # The Twelve Data plan's last hour (twelve_allocator.public_status): minutes at 80% of the plan, members refused. Counts only.
        allocator = twelve_allocator.installed()
        state["twelveCredits"] = allocator.public_status() if allocator is not None else None
        push["pollOverdueAfterSeconds"] = WEB_PUSH_STALE_SECONDS
        push["pollOverdue"] = bool(
            push["enabled"]
            and push_poll_age is not None
            and push_poll_age > WEB_PUSH_STALE_SECONDS
        )
        if state["ready"] and push["pollOverdue"] and "monitor-stale" not in issues:
            issues.append("web-push-stale")
        if state["bodyFetch"]["healthy"] is False:
            issues.append("body-fetch-failed")
        durable_body_fetch = state["bodyFetch"].get("durable") or {}
        durable_body_fetch["polledSinceStart"] = timestamp_at_or_after(
            durable_body_fetch.get("lastPolledAt"), state.get("startedAt")
        )
        durable_body_fetch["completedSinceStart"] = timestamp_at_or_after(
            durable_body_fetch.get("lastCompletedAt"), state.get("startedAt")
        )
        # Dec 7: right after a restart the durable poll clocks still hold the previous process's last run, and the first passes of the
        # new process run under the start-up load (job recovery, cache loads, the first backup). For one normal cycle plus a margin
        # (startup_stale_grace_seconds) an overdue durable clock is not reported; afterwards real staleness is reported as before.
        started_age = timestamp_age_seconds(state["startedAt"])
        startup_grace = self.startup_stale_grace_seconds()
        in_startup_grace = started_age is not None and started_age < startup_grace
        state["startupGrace"] = {"graceSeconds": startup_grace, "active": in_startup_grace,
                                 "suppresses": ["discovery-poll-stale", "body-fetch-stale"]}
        if isinstance(state.get("retentionPurge"), dict):
            state["retentionPurge"]["enabled"] = member_data_retention.purge_enabled()   # the variable as read now
        if (
            state["ready"] and durable_body_fetch.get("pollOverdue")
            and "monitor-stale" not in issues and not in_startup_grace
        ):
            issues.append("body-fetch-stale")
        durable_discovery = state.get("discoveryRuns") or {}
        durable_discovery["completedSinceStart"] = timestamp_at_or_after(
            durable_discovery.get("lastCompletedAt"), state.get("startedAt")
        )
        if (
            state["ready"] and durable_discovery.get("lastCompletedAt")
            and durable_discovery.get("pollOverdue")
            and "monitor-stale" not in issues and not in_startup_grace
        ):
            issues.append("discovery-poll-stale")
        outage = state.get("discoveryOutage") or {}
        if state["ready"] and outage.get("allFailing") and started_age is not None and started_age >= DISCOVERY_OUTAGE_GRACE_SECONDS:
            issues.append("discovery-all-sources-failing")
        if monitor.user_agent_normalized():
            issues.append("user-agent-normalized")
        workers = getattr(self, "supervisor", None)
        if workers is not None:
            # Dec 1 (brief-generator died on SQLITE_BUSY after the 11/30 deploy, unseen): every supervised thread, and an issue
            # when one is dead or keeps failing. Names, states, counts, exception classes and value-free details only.
            summary = workers.summary()
            state["workerThreads"] = summary
            issues.extend(workers.issues(summary["threads"]))
        state["health"] = {
            "status": "degraded" if issues else ("ready" if state["ready"] else "starting"),
            "issues": issues,
            "monitorStaleAfterSeconds": self.monitor_stale_seconds,
        }
        return issues

    def current_priority_source_coverage(self, state, remember_completion=False):
        """Keep the first complete post-start measurement stable across repolls."""
        coverage = priority_source_coverage(state, self.tickers)
        measured = coverage["completionLatencyMs"]
        if measured is not None:
            if remember_completion and self.priority_completion_latency_ms is None:
                self.priority_completion_latency_ms = measured
            if self.priority_completion_latency_ms is not None:
                coverage["completionLatencyMs"] = self.priority_completion_latency_ms
        return coverage

    def sync_health_incidents(self, modules=True):
        """Persist health transitions independently of traffic to the HTTP API. modules=False skips the publication, research,
        figures, translation, cost and home-news checks (run_incident_watch runs them every INCIDENT_MODULE_SYNC_SECONDS)."""
        with self.state_lock:
            state = json.loads(json.dumps(self.state))
        with self.db_lock, monitor.connect(self.db_path) as db:
            state["discoveryRuns"] = monitor.discovery_poll_summary(
                db, poll_overdue_after_seconds=self.discovery_poll_stale_seconds()
            )
            state["discoveryOutage"] = monitor.discovery_outage_summary(db)
            state["bodyFetch"]["durable"] = monitor.body_fetch_batch_summary(
                db, poll_overdue_after_seconds=max(360, self.body_interval * 2 + 60)
            )
            issues = self.derive_health(state)
            # Dec 10: the freshness view answers from these (read every incident_check_seconds), never from a build of its own.
            self.health_issues_seen = (time.monotonic(), list(issues))
            if "monitor-stale" in issues:
                monitor.record_operational_incident(
                    db, "monitor:cycle", "monitor", "cycle", "critical", "monitor-stale"
                )
            else:
                monitor.resolve_operational_incident(db, "monitor:cycle")
            backup_issue = next((issue for issue in issues if issue.startswith("backup-")), None)
            if backup_issue:
                monitor.record_operational_incident(
                    db, "backup:database", "backup", "database", "critical", backup_issue
                )
            else:
                monitor.resolve_operational_incident(db, "backup:database")
            offsite_issue = next((issue for issue in issues if issue.startswith("offsite-backup-")), None)
            if offsite_issue:
                monitor.record_operational_incident(db, "backup:offsite", "backup", "offsite", "critical", offsite_issue)
            else:
                monitor.resolve_operational_incident(db, "backup:offsite")
            if "incident-watch-failed" in issues:
                monitor.record_operational_incident(
                    db, "monitor:incident-watch", "monitor", "incident-watch",
                    "critical", "incident-watch-failed"
                )
            else:
                monitor.resolve_operational_incident(db, "monitor:incident-watch")
            worker_issue = next((issue for issue in issues if issue.startswith("worker-thread-")), None)
            if worker_issue:
                monitor.record_operational_incident(
                    db, "monitor:worker-threads", "monitor", "worker-threads", "critical", worker_issue
                )
            else:
                monitor.resolve_operational_incident(db, "monitor:worker-threads")
            if "discovery-all-sources-failing" in issues:
                monitor.record_operational_incident(
                    db, "discovery:all-sources", "official-discovery", "all-sources",
                    "critical", "discovery-all-sources-failing"
                )
            else:
                monitor.resolve_operational_incident(db, "discovery:all-sources")
            if "discovery-poll-stale" in issues:
                monitor.record_operational_incident(
                    db, "discovery:worker", "official-discovery", "worker",
                    "warning", "discovery-poll-stale"
                )
            else:
                monitor.resolve_operational_incident(db, "discovery:worker")
            priority_issue = next((issue for issue in issues if issue in {
                "priority-source-pending", "priority-source-degraded",
            }), None)
            if priority_issue:
                monitor.record_operational_incident(
                    db, "discovery:priority-sources", "official-discovery",
                    "priority-five", "warning", priority_issue
                )
            else:
                monitor.resolve_operational_incident(db, "discovery:priority-sources")
            if "priority-source-metrics-failed" in issues:
                monitor.record_operational_incident(
                    db, "discovery:priority-metrics", "official-discovery",
                    "priority-metrics", "warning", "priority-source-metrics-failed"
                )
            else:
                monitor.resolve_operational_incident(db, "discovery:priority-metrics")
            if "web-push-stale" in issues:
                monitor.record_operational_incident(
                    db, "push:worker", "web-push", "worker",
                    "warning", "web-push-stale"
                )
            else:
                monitor.resolve_operational_incident(db, "push:worker")
            # Dec 2: members' phone notices not going out for five minutes is pushed to the owner (the 30-second warning above is not).
            push_state = state.get("webPush") or {}
            if (state["ready"] and push_state.get("enabled") and (push_state.get("lastPollAgeSeconds") or 0) > WEB_PUSH_STALLED_SECONDS
                    and "monitor-stale" not in issues):
                monitor.record_operational_incident(db, "push:stalled", "web-push", "member-push", "critical", "web-push-stalled")
            else:
                monitor.resolve_operational_incident(db, "push:stalled")
            body_issue = next(
                (issue for issue in issues if issue.startswith("body-fetch-")), None
            )
            if body_issue:
                monitor.record_operational_incident(
                    db, "body:worker", "article-body", "worker", "warning",
                    body_issue
                )
            else:
                monitor.resolve_operational_incident(db, "body:worker")
        if not modules:
            return issues
        for found in self.sync_module_incidents():
            if isinstance(found, list):
                issues.extend(found)
            elif found:
                issues.append(found)
        return issues

    def module_incident_checks(self, now):
        """(name, read, sync, prepare) per module: read(db) only reads (on a snapshot off the shared lock), sync(db, reading) opens or
        resolves the module's incident from it under the lock; prepare runs under the lock before the snapshot."""
        reference = datetime.fromtimestamp(now, timezone.utc)
        checks = [
            ("headline-translation", lambda db: headline_translation.diagnostics(db, env=None, now=now, read_only=True),
             lambda db, state: headline_translation.sync_incident(db, now=now, state=state),
             (schema_preparation(headline_translation.schema), prepare_official_updates)),
            ("official-research", lambda db: official_research.incident_delivery(db, reference, read_only=True),
             lambda db, delivery: official_research.sync_incident(db, reference=reference, delivery=delivery),
             (lambda path: self.prepare_official_research_incident(path, reference),)),
            ("deep-analysis", lambda db: deep_analysis.overdue(db, now, None, read_only=True),
             lambda db, items: deep_analysis.sync_incident(db, now=now, items=items),
             (schema_preparation(deep_analysis.schema, official_research.schema), prepare_official_updates)),
            # Owner, Nov 29: a results release still without figures three minutes after detection pushes an alert at once.
            ("generic-results", lambda db: generic_results.incident_reading(db, reference),
             lambda db, reading: generic_results.sync_incident(db, reference=reference, reading=reading), ()),
            # Owner, Dec 1: a translation lane that fails more than 5% of its calls for an hour alerts the owner (translation_health).
            ("translation-health", lambda db: translation_health.incident_rates(db, now),
             lambda db, current: translation_health.sync_incident(db, now=now, current=current), ()),
            # a warning only: counting the cost never stops or delays a publication
            ("llm-cost", lambda db: llm_cost.today(db, now, None),
             lambda db, state: llm_cost.sync_incident(db, now=now, state=state), (schema_preparation(llm_cost.schema),)),
        ]
        # Owner, Nov 15: the Japanese home news must never empty silently. Checked once a minute (the alerts count in minutes).
        if self.company_wire_watch_at is None or time.monotonic() - self.company_wire_watch_at >= 60:
            self.company_wire_watch_at = time.monotonic()
            checks.append(("company-wire", lambda db: company_wire.translation_health(db, now, os.environ),
                           lambda db, health: company_wire.sync_incident(db, now_ts=now, env=os.environ, started_ts=self.started_ts,
                                                                         health=health),
                           (schema_preparation(company_wire.schema, company_wire.schema_translation),)))
        return checks

    def prepare_official_research_incident(self, path, reference):
        """Under the lock, before the official-research snapshot: the writes its read made first (schema, release bridge)."""
        db = monitor.connect(path)
        official_research.schema(db)
        signals.prepare_official_updates(db, reference)
        return db

    def sync_module_incidents(self):
        """The publication, research, figures, translation, cost and home-news incident checks; what each returns.

        Dec 2: separate from the monitor's own checks. Dec 10 (#1311): one hold per module, after a single hold of all of them lasted
        10-22 s on Dec 9. Each hold still lasted 3-12 s (db-lock-slow sync_health_incidents, 124 holds over 3 s in 90 minutes, 6-8
        threads waiting): the modules read hundreds of rows and computed their state inside the hold. Now each module reads on a
        snapshot off the lock (snapshot_read; the database as it was when the read took the lock) and holds the lock only to open
        or resolve its incident from what it read: the same decision a check that held the lock throughout made at that moment."""
        found = []
        for _name, read, sync, prepare in self.module_incident_checks(time.time()):
            reading = snapshot_read.read(self.db_path, self.db_lock, read, prepare=(monitor.connect, *prepare),
                                         connect=monitor.connect, label=_name)
            with self.db_lock, monitor.connect(self.db_path) as db:
                found.append(sync(db, reading))
        return found

    def check_incident_watch_once(self, modules=True):
        checked_at = utc_now()
        with self.state_lock:
            recovering = self.state["incidentWatch"]["healthy"] is False
        try:
            self.sync_health_incidents(modules=modules)
        except Exception:
            with self.state_lock:
                watch = self.state["incidentWatch"]
                watch.update({
                    "lastCheckAt": checked_at, "healthy": False,
                    "lastError": "incident-watch-failed",
                    "failingSince": watch.get("failingSince") or checked_at,
                })
            return False
        with self.state_lock:
            self.state["incidentWatch"].update({
                "lastCheckAt": checked_at, "healthy": True, "lastError": None, "failingSince": None,
            })
        if recovering:
            # The successful pass above records the watch failure that could not be
            # written while storage was unavailable. A second pass closes it.
            try:
                self.sync_health_incidents()
            except Exception:
                with self.state_lock:
                    self.state["incidentWatch"].update({
                        "healthy": False, "lastError": "incident-watch-failed", "failingSince": checked_at,
                    })
                return False
        return True

    def run_incident_watch(self):
        # Dec 2: the monitor's own health (stale discovery, push, backup, threads) every incident_check_seconds (5 s); the module checks,
        # whose alerts count in minutes, every INCIDENT_MODULE_SYNC_SECONDS. Every 5 s they held the shared database lock for most of
        # each pass and, with the push worker, kept the discovery worker waiting (Dec 1 21:10 UTC, discovery-poll-stale).
        modules_at = None
        while not self.stop_event.is_set():
            now = time.monotonic()
            modules = modules_at is None or now - modules_at >= INCIDENT_MODULE_SYNC_SECONDS
            if self.check_incident_watch_once(modules=modules) and modules:
                modules_at = now
            self.stop_event.wait(self.incident_check_seconds)

    def process_incident_notification(self, transport=incident_delivery.send_webhook):
        if not self.notification_enabled:
            return None
        attempted_at = utc_now()
        with self.db_lock, monitor.connect(self.db_path) as db:
            claim = monitor.claim_incident_notification(
                db, self.notification_config["startAt"], attempted_at
            )
        if not claim:
            return None
        error_code = None
        silent = False
        pushed_opening = False
        try:
            if self.notification_config.get("mode") == "web-push":
                attempted = datetime.fromisoformat(attempted_at.replace("Z", "+00:00"))
                decision, until = incident_delivery.hold_decision(claim, self.state["startedAt"], attempted)
                if decision == "hold":
                    # Not yet: put back unchanged until the hold ends (a restart or a one-minute flap resolves inside it).
                    with self.db_lock, monitor.connect(self.db_path) as db:
                        monitor.defer_incident_notification(db, claim, until)
                    print(incident_delivery.log_line(claim, "held"), flush=True)
                    return "held"
                with self.db_lock, monitor.connect(self.db_path) as db:
                    devices = release_watch.owner_devices(db)
                    unpaired = claim["transition"] == "resolved" and not monitor.opening_was_pushed(db, claim["key"], claim["revision"])
                    # Dec 10 (owner): one push per incident per day; a reopening the same JST day stays in the log and the store.
                    repeated = claim["transition"] == "opened" and incident_delivery.pushed_today(db, claim["key"], attempted)
                if decision == "drop" or unpaired or repeated:
                    silent = True  # the owner never saw the alert (or already did today): no alert and no 「復旧」 either
                else:
                    silent = not incident_delivery.send_owner_push(claim, devices, self.noted(web_push.send))
                    pushed_opening = not silent and claim["transition"] == "opened"
                print(incident_delivery.log_line(claim, "repeated" if repeated and decision != "drop" and not unpaired
                                                 else "silent" if silent else "pushed"), flush=True)
            else:
                transport(self.notification_config, claim)
        except incident_delivery.DeliveryUnavailable:
            error_code = "notification-not-configured"
        except incident_delivery.DeliveryFailed:
            error_code = "notification-delivery-failed"
        except Exception:
            error_code = "notification-worker-failed"
        with self.db_lock, monitor.connect(self.db_path) as db:
            outcome = monitor.finish_incident_notification(
                db, claim, error_code=error_code,
                max_attempts=self.notification_max_attempts,
            )
            if outcome == "delivered" and silent:
                monitor.mark_incident_notification_silent(db, claim)
            if outcome == "delivered" and pushed_opening:
                incident_delivery.note_pushed(db, claim["key"], datetime.fromisoformat(attempted_at.replace("Z", "+00:00")))
        with self.state_lock:
            notification = self.state["notification"]
            notification["attempts"] += 1
            notification["lastAttemptAt"] = attempted_at
            notification["lastError"] = error_code
            if outcome == "delivered":
                notification["delivered"] += 1
                notification["lastSuccessAt"] = utc_now()
        return outcome

    def log_operator_digest(self, now=None):
        """Dec 2, second decision (owner, about the 07:40 push: 「だからなにこれ…いらんだろ」): no daily summary on the owner's phone.
        Once a day at 07:40 JST the counts of what opened in the last 24 hours without a push go to one log line only (HQ's daily check
        reads it, and /health carries the same counts as incidents.unpushed24Hours). Returns the counts, or None when not due."""
        now = now or datetime.now(timezone.utc)
        local = now.astimezone(timezone(timedelta(hours=9)))
        if (local.hour, local.minute) < (incident_delivery.DIGEST_HOUR_JST, incident_delivery.DIGEST_MINUTE_JST):
            return None
        day = local.date().isoformat()
        with self.db_lock, monitor.connect(self.db_path) as db:
            db.execute("CREATE TABLE IF NOT EXISTS operator_digest_days(day TEXT PRIMARY KEY, items INTEGER NOT NULL)")
            if db.execute("SELECT 1 FROM operator_digest_days WHERE day=?", (day,)).fetchone():
                return None
            rows = monitor.unpushed_openings(db, (now - timedelta(days=1)).isoformat(timespec="milliseconds"))
            with db:
                db.execute("INSERT INTO operator_digest_days VALUES(?,?)", (day, len(rows)))
        counts = incident_delivery.digest_counts(rows)
        print(json.dumps({"event": "operator-digest", "day": day, "items": len(rows), "counts": counts}, ensure_ascii=False), flush=True)
        return counts

    def run_notification_delivery(self):
        while not self.stop_event.is_set():
            try:
                self.log_operator_digest()
            except Exception:
                with self.state_lock:
                    self.state["notification"]["lastError"] = "operator-digest-failed"
            try:
                self.process_incident_notification()
            except Exception:
                with self.state_lock:
                    self.state["notification"]["lastError"] = "notification-worker-failed"
            self.stop_event.wait(self.notification_interval)

    def record_priority_source_run_safely(
        self, process_started_at, observed_at, coverage,
    ):
        """Persist optional coverage telemetry without stopping source polling."""
        attempted_at = utc_now()
        try:
            with self.db_lock, monitor.connect(self.db_path) as db:
                monitor.record_priority_source_run(
                    db, process_started_at, observed_at,
                    coverage["targetCount"], coverage["configuredCount"],
                    coverage["healthy"], coverage["degraded"],
                    coverage["completionLatencyMs"],
                )
        except Exception:
            with self.state_lock:
                self.state["priorityPersistence"].update({
                    "lastAttemptAt": attempted_at, "healthy": False,
                    "lastError": "priority-source-metrics-failed",
                })
            return False
        with self.state_lock:
            self.state["priorityPersistence"].update({
                "lastAttemptAt": attempted_at, "lastSuccessAt": attempted_at,
                "healthy": True, "lastError": None,
            })
        return True

    def persist_priority_source_coverage_if_due(
        self, process_started_at, observed_at, coverage, monotonic_now=None,
    ):
        """Refresh bounded durable coverage after changes and on a heartbeat."""
        if coverage["completionLatencyMs"] is None:
            return False
        current = time.monotonic() if monotonic_now is None else monotonic_now
        signature = (coverage["healthy"], coverage["degraded"])
        if (
            signature == self.priority_metrics_signature
            and current < self.next_priority_metrics_at
        ):
            return False
        if not self.record_priority_source_run_safely(
            process_started_at, observed_at, coverage
        ):
            return False
        self.priority_metrics_signature = signature
        self.next_priority_metrics_at = current + self.priority_metrics_interval
        return True

    def read_only_connection(self):
        db = sqlite3.connect(Path(self.db_path).resolve().as_uri() + "?mode=ro", uri=True, timeout=5)
        db.row_factory = sqlite3.Row
        return db

    def public_state_core(self, state, db):
        """What the monitor's own health is judged from (derive_health) and what the dashboard counts: read on every build."""
        state["generation"].update(monitor.generation_queue_stats(
            db, self.generation_daily_limit, self.generation_token_limit
        ))
        state["bodyFetch"]["durable"] = monitor.body_fetch_batch_summary(
            db, poll_overdue_after_seconds=max(360, self.body_interval * 2 + 60)
        )
        state["discoveryRuns"] = monitor.discovery_poll_summary(
            db, poll_overdue_after_seconds=self.discovery_poll_stale_seconds()
        )
        state["discoveryOutage"] = monitor.discovery_outage_summary(db)
        state["prioritySourceRuns"] = monitor.priority_source_run_summary(db)
        state["bodyHostProbes"] = monitor.body_host_probe_summary(db)
        state["incidents"] = monitor.operational_incident_summary(
            db, delivery_enabled=self.notification_enabled
        )
        # Dec 2: what opened in the last 24 hours without a push, by kind (the owner's phone never gets this list).
        state["incidents"]["unpushed24Hours"] = incident_delivery.digest_counts(monitor.unpushed_openings(
            db, (datetime.now(timezone.utc) - timedelta(days=1)).isoformat(timespec="milliseconds")))

    def public_state_detail(self, db=None):
        """The intake lanes' diagnostics (several read up to 500 recent headlines). None of them decides the monitor's health.

        Dec 10: without `db`, each diagnostic reads under a hold of the shared lock of its own. The single hold of all of them lasted
        10-33 s about once a minute on Dec 9 (db-lock-slow public_state, 76 holds over 10 s in two hours); the discovery worker waited
        behind it until /health reported discovery-poll-stale, the site's freshness answered "delayed" and /health took 20.8 s for the
        daily production watch. Waiting threads now go in between the parts (FairLock). The reads are the same as before, on the same
        kind of connection (the read-only connection of #1243 was reverted in #1245)."""
        if db is not None:
            return self.public_state_detail_parts(lambda read: read(db))

        # Dec 10: the three parts still held the lock 4-14 s each (db-lock-slow locked, 113 holds over 3 s in three hours): they read
        # on one snapshot off the lock now (snapshot_read), the database as it was when the build took the lock. A part that turns
        # out to write is read again the way it was before.
        try:
            return snapshot_read.read(self.db_path, self.db_lock,
                                      lambda snap: self.public_state_detail_parts(lambda read: read(snap), read_only=True),
                                      prepare=(monitor.connect, schema_preparation(mu_earnings_measurement.schema, official_research.schema),
                                               prepare_official_updates),
                                      label="state-detail")
        except snapshot_read.WriteRefused:
            pass

        def locked(read):
            with self.db_lock, monitor.connect(self.db_path) as part:
                return read(part)
        return self.public_state_detail_parts(locked)

    def public_state_detail_parts(self, locked, read_only=False):
        """read_only=True on a snapshot after prepare_official_updates: the published-updates reads then make no writes."""
        now = lambda: datetime.now(timezone.utc)  # noqa: E731
        # Dec 10: three holds, not one per diagnostic. With one hold each (#1311) a rebuild queued 17 times behind the other workers
        # (6-10 waiters, 3-8 s holds after the 23:32 UTC deploy) and took about two minutes; three holds of a few seconds each let
        # waiting threads in between without making the rebuild wait that often.
        detail = {"officialChannelProbe": self.channel_probe.diagnostics()}

        def first(db):
            detail["secEvidence"] = monitor.sec_evidence_summary(db, PRIORITY_SEC_TICKERS)
            detail["muEarningsMeasurement"] = mu_earnings_measurement.diagnostics(db)
            intake = signals.operational_summary(db)
            intake["xIntake"] = signals.x_operational_summary(db)
            intake["xMarketNews"] = x_market_news.diagnostics(db)
            return intake

        def second(db):
            detail["releaseWatch"] = release_watch.diagnostics(db, now())
            intake["analystNews"] = analyst_news.diagnostics(db)
            intake["issuerFlash"] = issuer_result_flash.diagnostics(db)
            intake["earningsAnnounce"] = earnings_announce.diagnostics(db)
            detail["earningsPatrol"] = {**earnings_patrol.diagnostics(db), "reconcile": earnings_reconcile.diagnostics(db)}

        def third(db):
            intake["businessNews"] = general_source_news.diagnostics(db, now())
            intake["headlineTranslation"] = headline_translation.diagnostics(db, env=os.environ, read_only=read_only)
            intake["resultPublication"] = market_results.diagnostics(db)
            intake["officialResearch"] = official_research.diagnostics(db, read_only=read_only)
            intake["issuerSyndication"] = issuer_syndication.diagnostics(db)
            intake["issuerBusinessNews"] = issuer_business_news.diagnostics(db, now())
            try:
                detail["companyWireTranslation"] = company_wire.translation_health(db, env=os.environ)
            except Exception:
                detail["companyWireTranslation"] = {"error": "company-wire-translation-unavailable"}
        intake = locked(first)
        locked(second)
        intake["dart"] = dart_api.diagnostics()
        locked(third)
        detail["signalIntake"] = intake
        return detail

    def public_state(self, detail_max_age=0):
        """detail_max_age (seconds): the background /live builds and /health reuse the lanes' diagnostics this long (Dec 2: after
        #1097, db-lock-slow showed public_state holding the shared lock 5-15 s every 15 s, mostly for these diagnostics). The monitor's
        own health is read on every build. A call without an argument reads everything now."""
        with self.state_lock:
            state = json.loads(json.dumps(self.state))
        state["fetchCache"] = monitor.fetch_cache_stats()
        if getattr(self, "pacing", None) is not None:
            state["offHours"] = self.pacing.status()
        state["secAccess"] = {**monitor.SEC_ACCESS.state(), "currentFeed": monitor.EDGAR_CURRENT.state()}
        with self.db_lock, monitor.connect(self.db_path) as db:
            self.public_state_core(state, db)
        cached = getattr(self, "state_detail_cache", None)
        if not (detail_max_age > 0 and cached and time.monotonic() - cached[0] <= detail_max_age):
            # Holds of their own, after the one above (one per diagnostic): threads waiting for the lock go in between.
            cached = (time.monotonic(), self.public_state_detail())
            self.state_detail_cache = cached
        state.update(json.loads(json.dumps(cached[1])))
        if self.x_stream_requested:
            with self.state_lock:
                state["signalIntake"]["xStream"] = dict(self.x_stream_status)
        self.derive_health(state)
        return state

    def health_state(self):
        """/health and /readyz (Dec 2): a public_state built at most HEALTH_STATE_MAX_AGE_SECONDS ago, one build at a time for all
        requests. Each /health read built it anew under the shared database lock (18 s each on Dec 1 21:20 UTC, while the discovery
        worker waited for the same lock). A copy is returned, so callers may add to it."""
        lock = self.__dict__.setdefault("health_lock", threading.Lock())
        with lock:
            cached = getattr(self, "health_cache", None)
            if not (cached and time.monotonic() - cached[0] <= HEALTH_STATE_MAX_AGE_SECONDS):
                cached = (time.monotonic(), self.public_state(detail_max_age=STATE_DETAIL_MAX_AGE_SECONDS))
                self.health_cache = cached
        state = json.loads(json.dumps(cached[1]))
        state["lastCycleAgeSeconds"] = timestamp_age_seconds(state.get("lastCycleAt"))
        return state

    def public_snapshot(self):
        with self.db_lock, monitor.connect(self.db_path) as db:
            return monitor.snapshot(db, recent_per_item=20)

    def build_live(self, full=True):
        """Callers hold live_lock. The intake dashboard's /live payload: full operating state and a byte-bounded snapshot,
        with how long each part took (Nov 20: public_state alone took 4-11 s in production, mostly waiting for db_lock).
        full=False builds only the operating state, all the site's freshness notice reads (Nov 22: the notice asked for /live
        on every page view, which kept the multi-second snapshot rebuilding every 15 s around the clock)."""
        started = time.monotonic()
        state = self.public_state(detail_max_age=STATE_DETAIL_MAX_AGE_SECONDS)
        state_done = time.monotonic()
        if not full:
            previous = self.live_cache
            if previous and "liveBuild" in previous[1]["monitor"]:
                state["liveBuild"] = previous[1]["monitor"]["liveBuild"]
            payload = {"ok": True, "mode": "automatic", "monitor": state}
            self.live_state_cache = (state_done, payload)
            return payload
        try:
            # Dec 2: read-only, without the shared lock (WAL: never waits for or blocks a writer; 3-7 s holds in db-lock-slow).
            locked = time.monotonic()
            db = self.read_only_connection()
            try:
                snapshot = monitor.bounded_live_snapshot(db)
            finally:
                db.close()
        except sqlite3.Error:
            with self.db_lock:
                locked = time.monotonic()
                with monitor.connect(self.db_path) as db:
                    snapshot = monitor.bounded_live_snapshot(db)
        done = time.monotonic()
        omitted = snapshot.get("omitted") or {}
        state["liveBuild"] = {
            "builtAt": utc_now(),
            "stateMs": round((state_done - started) * 1000),
            "snapshotLockWaitMs": round((locked - state_done) * 1000),
            "snapshotMs": round((done - locked) * 1000),
            "snapshotBytes": monitor.encoded_size(snapshot),
            "sources": len(snapshot["sources"]), "omittedSources": omitted.get("sources", 0),
            "history": len(snapshot["history"]), "omittedHistory": omitted.get("history", 0),
        }
        if done - started > LIVE_SLOW_BUILD_SECONDS:
            print(json.dumps({"event": "live-build-slow", **{key: value for key, value in state["liveBuild"].items()
                                                             if key != "builtAt"}}), flush=True)
        payload = {"ok": True, "mode": "automatic", "monitor": state, "snapshot": snapshot}
        self.live_cache = (done, payload)
        self.live_state_cache = (done, {"ok": True, "mode": "automatic", "monitor": state})
        return payload

    def newest_live_state(self):
        """The most recent build that carries the operating state (a full build or a state-only one)."""
        builds = [entry for entry in (getattr(self, "live_state_cache", None), self.live_cache) if entry]
        return max(builds, key=lambda entry: entry[0]) if builds else None

    def live_payload(self, view=None):
        """/live from the last background build when it is at most live_max_age() seconds old, else built now. The cycle age
        and the monitor-stale issue are recomputed for the moment of the answer, so a cached build never hides a stalled
        monitor. view="freshness" answers only the operating state (no snapshot) and never asks for a snapshot build."""
        arrived = time.monotonic()
        self.live_requested_at = arrived
        freshness = view == "freshness"
        if not freshness:
            self.live_full_requested_at = arrived
        latest = self.newest_live_state if freshness else (lambda: self.live_cache)
        max_age = self.live_max_age() if freshness else max(self.live_max_age(), LIVE_STALE_SERVE_SECONDS)
        cached = latest()
        # Dec 10: members saw 「更新が遅れています」 for minutes after the 23:32 UTC deploy while the monitor's cycle kept running. A
        # freshness read that found no recent build built one itself, behind the shared database lock (about 2 minutes then), so
        # the site's 13-second read timed out and it kept aging its last answer (lastCycleAt 23:35) until it read "delayed". The
        # freshness view now never builds when any build exists: the cycle time is the live one and the health issues are the
        # incident watch's own (read every few seconds), so the answer is current without touching the database.
        if freshness and cached and not arrived - cached[0] <= max_age:
            return self.freshness_from(*cached)
        if not (cached and arrived - cached[0] <= max_age):
            with self.live_lock:
                cached = latest()
                if not (cached and time.monotonic() - cached[0] <= max_age):
                    cached = (time.monotonic(), self.build_live(full=not freshness))
        payload = cached[1]
        state = dict(payload["monitor"])
        # Dec 7: off-hours builds are 60 s apart and served up to 90 s, so a build's own lastCycleAt was often older than the
        # 60-second stale limit while the cycle itself ran seconds ago: the site's freshness answered "delayed" about every other
        # minute at night and on weekends (members could see 「更新が遅れています」). The cycle time is the live one, not the build's.
        with self.state_lock:
            current = self.state.get("lastCycleAt")
        current_age, built_age = timestamp_age_seconds(current), timestamp_age_seconds(state.get("lastCycleAt"))
        if current_age is not None and (built_age is None or current_age < built_age):
            state["lastCycleAt"] = current
        age = timestamp_age_seconds(state.get("lastCycleAt"))
        state["lastCycleAgeSeconds"] = age
        health = dict(state.get("health") or {})
        issues = list(health.get("issues") or [])
        if state.get("ready") and (age is None or age > self.monitor_stale_seconds) and "monitor-stale" not in issues:
            issues.append("monitor-stale")
            health["status"] = "degraded"
        elif "monitor-stale" in issues and age is not None and age <= self.monitor_stale_seconds:
            # Dec 10: a build that waited for the database lock measured the cycle age while it waited and kept "monitor-stale"
            # after the cycle had moved on (23:49 UTC: lastCycleAt 4 s old, answer "delayed"). It is decided for this moment.
            issues.remove("monitor-stale")
            if not issues and state.get("ready"):
                health["status"] = "ready"
        if health:
            health["issues"] = issues
            state["health"] = health
        if freshness:
            return self.freshness_from(*cached)
        return {**payload, "monitor": state}

    def freshness_from(self, built_at, payload, max_issue_age=FRESHNESS_ISSUES_MAX_AGE_SECONDS):
        """The freshness answer from a build made at built_at (monotonic): the live cycle time and, when the incident watch read the
        monitor's health after the build (at most max_issue_age seconds ago), its issues. monitor-stale is decided for this moment
        from the live cycle age: a build's own monitor-stale may have been measured while it waited for the database lock."""
        state = dict(payload["monitor"])
        with self.state_lock:
            current = self.state.get("lastCycleAt")
        if current:
            state["lastCycleAt"] = current
        age = timestamp_age_seconds(state.get("lastCycleAt"))
        state["lastCycleAgeSeconds"] = age
        health = dict(state.get("health") or {})
        issues = list(health.get("issues") or [])
        seen = getattr(self, "health_issues_seen", None)
        if seen and seen[0] >= built_at and time.monotonic() - seen[0] <= max_issue_age:
            issues = list(seen[1])
        issues = [issue for issue in issues if issue != "monitor-stale"]
        if state.get("ready") and (age is None or age > self.monitor_stale_seconds):
            issues.append("monitor-stale")
        health["issues"] = issues
        if state.get("ready"):
            health["status"] = "degraded" if issues else "ready"
        state["health"] = health
        return {"ok": payload["ok"], "mode": payload["mode"], "monitor": state}

    def refresh_live(self):
        """One background step while someone asked within LIVE_IDLE_SECONDS: every live_refresh_interval() seconds, the full
        payload when the intake dashboard (or a full /live reader) asked, otherwise only the operating state."""
        now = time.monotonic()
        if now - self.live_requested_at > LIVE_IDLE_SECONDS:
            # Nobody asked lately: keep only the full payload warm, at a slow pace, so the next full read never waits.
            if self.live_cache and now - self.live_cache[0] < LIVE_WARM_SECONDS:
                return False
            with self.live_lock:
                self.build_live(full=True)
            return True
        full = now - getattr(self, "live_full_requested_at", self.live_requested_at) <= LIVE_IDLE_SECONDS
        if not full and (not self.live_cache or now - self.live_cache[0] >= LIVE_WARM_SECONDS):
            full = True
        cached = self.live_cache if full else self.newest_live_state()
        if cached and now - cached[0] < self.live_refresh_interval():
            return False
        with self.live_lock:
            self.build_live(full=full)
        return True

    def run_snapshot_writer(self):
        """The public snapshot file (automatic-snapshot.json), at most once every SNAPSHOT_WRITE_SECONDS after a change."""
        while not self.stop_event.wait(SNAPSHOT_WRITE_SECONDS):
            if self.snapshot_dirty.is_set():
                self.flush_snapshot()

    def flush_snapshot(self):
        """Dec 2: the full snapshot (every source and run, then indented JSON) was rebuilt under the shared database lock after every
        body and every changed discovery result. After #1097, db-lock-slow named those holds (persist_completion 3-10 s,
        save_body_completion 4-5 s) as the most frequent long ones, and discovery stayed behind (discovery-poll-stale). The snapshot is
        now read on its own read-only connection (one read transaction, WAL: it never blocks or waits for a writer) and never takes
        the lock. Returns whether it was written; a failure leaves it due for the next round."""
        self.snapshot_dirty.clear()
        try:
            db = self.read_only_connection()
            try:
                monitor.write_snapshot(db, self.snapshot_path)  # snapshot() reads in one transaction of its own
            finally:
                db.close()
            return True
        except Exception as exc:
            self.snapshot_dirty.set()
            print(json.dumps({"event": "snapshot-write-failed", "error": type(exc).__name__}), flush=True)
            return False

    def run_live_refresh(self):
        while not self.stop_event.wait(1):
            try:
                self.refresh_live()
            except Exception as exc:
                log_publication_failure("live-refresh-unavailable", exc)
                self.stop_event.wait(30)

    def editorial_queue(self, limit=20, review_filter="all"):
        with self.db_lock, monitor.connect(self.db_path) as db:
            return monitor.private_brief_queue(db, limit, review_filter)

    def annual_editorial_queue(self, limit=20, review_filter="all"):
        with self.db_lock, monitor.connect(self.db_path) as db:
            return monitor.annual_filing_brief_queue(db, limit, review_filter)

    def public_annual_brief(self, ticker, accession, source_sha):
        with self.db_lock, monitor.connect(self.db_path) as db:
            return monitor.approved_annual_filing_brief(db, ticker, accession, source_sha)

    def save_annual_brief(self, payload):
        with self.db_lock, monitor.connect(self.db_path) as db:
            return monitor.save_annual_filing_brief_draft(db, payload)

    def decide_annual_brief(self, payload):
        with self.db_lock, monitor.connect(self.db_path) as db:
            return monitor.review_annual_filing_brief(
                db, payload.get("ticker", ""), payload.get("accessionNumber", ""),
                payload.get("sourceSha256", ""), payload.get("decision", ""),
                payload.get("reviewer", ""), payload.get("reason", ""),
                payload.get("validationSha256", ""),
                payload.get("sourceBusiness", ""), payload.get("sourceRisks", ""),
            )

    def save_brief(self, payload):
        with self.db_lock, monitor.connect(self.db_path) as db:
            result = monitor.save_brief_draft(
                db, payload.get("url", ""), payload.get("sha256", ""),
                payload.get("summaryJa", ""), payload.get("impactLabel", ""),
                payload.get("impactJa", ""), payload.get("confidence", ""),
                payload.get("evidence", {}),
            )
            monitor.write_snapshot(db, self.snapshot_path)
            return result

    def generate_brief(self, payload, transport=brief_generator.request_response):
        url, expected_sha = payload.get("url", ""), payload.get("sha256", "")
        with self.db_lock, monitor.connect(self.db_path) as db:
            row = db.execute("SELECT * FROM sources WHERE url=?", (url,)).fetchone()
            if not row or row["sha256"] != expected_sha or row["error"] or not row["extracted_text"]:
                raise ValueError("Source is missing, changed, failed, or has no extracted evidence")
            source = dict(row)
        generated = brief_generator.generate_draft(source, transport=transport)
        draft, audit = generated["draft"], generated["audit"]
        with self.db_lock, monitor.connect(self.db_path) as db:
            result = monitor.save_brief_draft(
                db, url, expected_sha, draft["summaryJa"], draft["impactLabel"],
                draft["impactJa"], draft["confidence"], draft["evidence"],
            )
            db.execute("""
              UPDATE briefs SET generation_provider=?,generation_model=?,generation_response_id=?,
                                generation_source_truncated=?,generation_input_tokens=?,
                                generation_output_tokens=?,generation_total_tokens=? WHERE url=?
            """, (audit["provider"], audit["model"], audit["responseId"], int(audit["sourceTruncated"]),
                  audit.get("inputTokens"), audit.get("outputTokens"), audit.get("totalTokens"), url))
            db.commit()
            monitor.write_snapshot(db, self.snapshot_path)
        return {**result, "generatedBy": audit["provider"], "model": audit["model"],
                "sourceTruncated": audit["sourceTruncated"], "usage": {
                    "inputTokens": audit.get("inputTokens"), "outputTokens": audit.get("outputTokens"),
                    "totalTokens": audit.get("totalTokens"),
                }}

    def generate_brief_budgeted(self, payload, transport=brief_generator.request_response):
        """Apply the same rolling budgets to authenticated manual generation."""
        brief_generator.configuration()
        url, expected_sha = payload.get("url", ""), payload.get("sha256", "")
        with self.db_lock, monitor.connect(self.db_path) as db:
            source = db.execute("SELECT extracted_text FROM sources WHERE url=?", (url,)).fetchone()
            reservation = brief_generator.token_reservation(source["extracted_text"] if source else "")
            claim = monitor.claim_manual_generation(
                db, url, expected_sha, reservation, self.generation_daily_limit, self.generation_token_limit
            )
        error_code = None
        usage = None
        try:
            result = self.generate_brief(payload, transport=transport)
            usage = result.get("usage")
            return result
        except brief_generator.GenerationUnavailable:
            error_code = "generation-not-configured"
            raise
        except brief_generator.GenerationFailed:
            error_code = "generation-failed"
            raise
        except ValueError:
            error_code = "validation-failed"
            raise
        except Exception:
            error_code = "worker-error"
            raise
        finally:
            with self.db_lock, monitor.connect(self.db_path) as db:
                monitor.finish_manual_generation(db, claim, error_code=error_code, usage=usage)

    def decide_brief(self, payload):
        with self.db_lock, monitor.connect(self.db_path) as db:
            result = monitor.review_brief(
                db, payload.get("url", ""), payload.get("sha256", ""),
                payload.get("decision", ""), payload.get("reviewer", ""), payload.get("reason", ""),
                payload.get("validationSha256", ""),
                payload.get("aiVerification") is True,
                payload.get("fullSourceVerification") is True,
            )
            monitor.write_snapshot(db, self.snapshot_path)
            return result

    def hot_tickers(self):
        """Companies whose results are due now (off_hours.hot_tickers: from 90 minutes before a scheduled release or call to an hour
        after it). Empty when the schedule cannot be read."""
        pacing = getattr(self, "pacing", None)
        try:
            return pacing.hot() if pacing is not None else frozenset()
        except Exception:
            return frozenset()

    def loop_lock(self):
        """The shared lock as the discovery and body worker asks for it (Dec 17, MU). While a company's results are due, the worker
        that finds the release and reads its body goes ahead of the ordinary queue (FairLock.urgent; ordinary holders still get every
        fourth turn); at any other time it queues as before."""
        lock = self.db_lock
        if self.hot_tickers() and hasattr(lock, "urgent"):
            return lock.urgent()
        return lock

    def earnings_body_rows(self, hot, excluded_urls=(), limit=2, now=None):
        """Dec 17 (MU: the 8-K was found at 21:06:35, its exhibit stored at about 21:08:50, behind a 2,153-body backlog whose
        selection held the lock 4-12 s per batch): the unread bodies of releases just detected for the companies whose results are
        due, chosen by a small query of their own and read at once, ahead of the backlog. A body on a retry wait keeps it."""
        if not hot:
            return []
        now = now or datetime.now(timezone.utc)
        since = (now - EARNINGS_BODY_WINDOW).isoformat()
        tickers = sorted(hot)
        # read-only and off the shared lock (WAL: a reader neither waits for nor blocks a writer), so looking costs the others nothing
        db = self.read_only_connection()
        try:
            rows = db.execute(
                "SELECT s.*,e.detected_at AS release_detected_at FROM release_events e JOIN sources s ON s.url=e.url "
                "WHERE s.ticker IN (%s) AND s.source_mode='remote' AND s.sha256 IS NULL "
                "AND julianday(e.detected_at)>=julianday(?) "
                "AND (s.next_fetch_at IS NULL OR julianday(s.next_fetch_at)<=julianday(?)) "
                "ORDER BY julianday(e.detected_at) DESC LIMIT 20" % ",".join("?" for _ in tickers),
                (*tickers, since, now.isoformat())).fetchall()
        finally:
            db.close()
        return [row for row in rows if row["url"] not in excluded_urls][:limit]

    def note_body_rows(self, excluded_urls=(), limit=NOTE_BODY_LIMIT, now=None):
        """The Research Note sources' releases still without a full body (NOTE_BODY_* above), newest first, one per host."""
        tickers = sorted(t for t, provider in monitor.PROVIDERS.items() if provider.get("scope") == "notes")
        if not tickers:
            return []
        now = now or datetime.now(timezone.utc)
        db = self.read_only_connection()
        try:
            # Dec 19: read per source, so one source's many short pages (MACRO-FED) cannot fill the list and starve the others.
            rows = []
            for ticker in tickers:
                rows += db.execute(
                    "SELECT s.*,e.detected_at AS release_detected_at FROM release_events e JOIN sources s ON s.url=e.url "
                    "WHERE s.ticker=? AND s.source_mode='remote' AND s.status NOT IN ('held','rejected') "
                    "AND (s.sha256 IS NULL OR coalesce(s.extracted_chars,0)<?) "
                    "AND julianday(e.detected_at)>=julianday(?) "
                    "AND (s.next_fetch_at IS NULL OR julianday(s.next_fetch_at)<=julianday(?)) "
                    "ORDER BY julianday(e.detected_at) DESC LIMIT 60",
                    (ticker, NOTE_BODY_MIN_CHARS, (now - NOTE_BODY_WINDOW).isoformat(), now.isoformat())).fetchall()
            rows.sort(key=lambda row: row["release_detected_at"] or "", reverse=True)
            blocked = active_body_host_backoffs(db, now.isoformat())
        finally:
            db.close()
        chosen, hosts = [], set()
        for row in rows:
            host = monitor.source_hostname(row["url"])
            if row["url"] in excluded_urls or not host or host in blocked or host in hosts or host in monitor.SEC_HOSTS:
                continue
            chosen.append(row)
            hosts.add(host)
            if len(chosen) >= limit:
                break
        return chosen

    BODY_SELECTION_TABLES = ("sources", "release_events", "body_host_backoff")

    def body_selection_db(self):
        """Dec 19 (db-lock-slow: body_candidates held the shared lock 4-6 s per batch after the Research Note backfill, and the members'
        push polls waited 10-22 s behind it): the selection only reads, so it reads on a read-only connection off the shared lock (WAL:
        a reader neither waits for nor blocks a writer). Before the schema exists (a new database), it reads under the lock as before."""
        import contextlib

        @contextlib.contextmanager
        def reader():
            db = None
            try:
                db = self.read_only_connection()
                present = {row[0] for row in db.execute("SELECT name FROM sqlite_master WHERE type='table'")}
                if not set(self.BODY_SELECTION_TABLES) <= present:
                    db.close()
                    db = None
            except sqlite3.Error:
                if db is not None:
                    db.close()
                db = None
            if db is None:
                with self.loop_lock(), monitor.connect(self.db_path) as locked:
                    yield locked
                return
            try:
                yield db
            finally:
                db.close()
        return reader()

    def body_candidates(self, polled_at=None, *, excluded_urls=(),
                        excluded_tickers=(), excluded_hosts=(), max_candidates=None,
                        excluded_sec_tickers=()):
        """Prioritize unseen releases, then missing evidence, then routine rechecks."""
        batch_limit = self.body_batch if max_candidates is None else min(
            self.body_batch, max(0, int(max_candidates))
        )
        due = utc_now()
        polled_at = polled_at or due
        with self.body_selection_db() as db:
            backlog = db.execute("""
              SELECT
                count(*) AS total,
                sum(CASE WHEN sha256 IS NULL THEN 1 ELSE 0 END) AS never_fetched,
                sum(CASE WHEN sha256 IS NULL AND EXISTS (
                  SELECT 1 FROM release_events e WHERE e.url=sources.url
                ) THEN 1 ELSE 0 END) AS detected_never_fetched,
                sum(CASE WHEN sha256 IS NULL AND NOT EXISTS (
                  SELECT 1 FROM release_events e WHERE e.url=sources.url
                ) THEN 1 ELSE 0 END) AS baseline_never_fetched,
                sum(CASE WHEN sha256 IS NOT NULL AND coalesce(extracted_chars,0)=0
                         THEN 1 ELSE 0 END) AS extraction_pending,
                sum(CASE WHEN sha256 IS NOT NULL AND coalesce(extracted_chars,0)>0
                         THEN 1 ELSE 0 END) AS extracted
              FROM sources WHERE source_mode='remote'
            """).fetchone()
            identity_audit = monitor.canonical_source_identity_audit(db)
            schedule_rows = db.execute("""
              SELECT url,next_fetch_at,error
              FROM sources WHERE source_mode='remote'
            """).fetchall()
            schedule_states = [
                (row, *bounded_retry_schedule(row["next_fetch_at"], due))
                for row in schedule_rows
            ]
            deferred_rows = [
                row for row, state, _scheduled in schedule_states
                if state == "deferred"
            ]
            deferred_urls = {row["url"] for row in deferred_rows}
            invalid_retry_schedules = sum(
                1 for _row, state, _scheduled in schedule_states if state == "invalid"
            )
            deferred_with_error = [row for row in deferred_rows if row["error"] is not None]
            eligible_count = len(schedule_rows) - len(deferred_rows)
            retry_deferred = len(deferred_with_error)
            error_kinds = {
                "accessRestricted": 0, "rateLimited": 0, "timeout": 0,
                "server": 0, "extraction": 0, "invalidResponse": 0,
                "other": 0,
            }
            for row in deferred_with_error:
                error_kinds[body_error_kind(row["error"])] += 1
            access_restricted = error_kinds["accessRestricted"]
            rate_limited = error_kinds["rateLimited"]
            recheck_deferred = sum(1 for row in deferred_rows if row["error"] is None)
            detected_waits = []
            for detected in db.execute("""
              SELECT e.detected_at
              FROM sources s JOIN release_events e ON e.url=s.url
              WHERE s.source_mode='remote' AND s.sha256 IS NULL
              LIMIT 10000
            """).fetchall():
                age_ms = timestamp_latency_ms(detected["detected_at"], due)
                if age_ms is not None:
                    detected_waits.append((age_ms, detected["detected_at"]))
            oldest_detected_wait = max(detected_waits, default=None)
            blocked_host_state, next_host_probe_at = active_body_host_backoff_state(db, due)
            blocked_hosts = set(blocked_host_state)
            probe_host_state = due_body_host_backoff_state(db, due)
            probe_hosts = set(probe_host_state)
            ordered = db.execute("""
              SELECT s.url,s.ticker,s.sha256,s.next_fetch_at,e.detected_at
              FROM sources s LEFT JOIN release_events e ON e.url=s.url
              WHERE s.source_mode='remote'
              ORDER BY CASE
                         WHEN e.detected_at IS NOT NULL AND s.sha256 IS NULL THEN 0
                         WHEN s.sha256 IS NOT NULL AND (s.extracted_chars=0
                           OR (s.content_type IS NOT NULL AND s.content_type NOT IN ('text/html','application/pdf'))) THEN 1
                         WHEN e.detected_at IS NOT NULL THEN 2
                         WHEN s.sha256 IS NULL THEN 3
                         ELSE 4
                       END,
                       s.fetch_failures,
                       CASE WHEN s.url LIKE 'https://www.sec.gov/Archives/edgar/data/%'
                            THEN 1 ELSE 0 END,
                       e.detected_at IS NULL, e.detected_at DESC,
                       s.checked_at IS NOT NULL, s.checked_at, s.discovered_at, s.url
            """).fetchall()
            host_deferred = 0
            eligible_candidates = []
            for candidate in ordered:
                if candidate["url"] in deferred_urls:
                    continue
                hostname = monitor.source_hostname(candidate["url"])
                if hostname and hostname in blocked_hosts:
                    host_deferred += 1
                    continue
                if (candidate["url"] in excluded_urls
                        or candidate["ticker"] in excluded_tickers
                        or hostname in excluded_hosts
                        or (candidate["ticker"] in excluded_sec_tickers
                            and hostname in {"www.sec.gov", "data.sec.gov"})):
                    continue
                eligible_candidates.append(candidate)
            eligible_hosts = {
                monitor.source_hostname(candidate["url"])
                for candidate in eligible_candidates
            }
            due_probe_hosts = probe_hosts.intersection(eligible_hosts)

            # Keep the highest-priority evidence candidate first, then reserve
            # spare capacity for expired host circuits and the oldest valid
            # unfetched release. Without the latter fairness slot, a steady
            # stream of newer releases could postpone an older release
            # indefinitely. Recovery probes keep precedence over fairness.
            candidate_order = eligible_candidates
            fairness_applied = False
            fairness_age_ms = None
            fairness_shared_host = False
            oldest_release = None
            if batch_limit > 1 and eligible_candidates:
                probe_candidates = []
                seen_probe_hosts = set()
                for candidate in eligible_candidates:
                    hostname = monitor.source_hostname(candidate["url"])
                    if hostname in probe_hosts and hostname not in seen_probe_hosts:
                        probe_candidates.append(candidate)
                        seen_probe_hosts.add(hostname)
                pinned = [eligible_candidates[0]]
                pinned_urls = {eligible_candidates[0]["url"]}
                for candidate in probe_candidates:
                    if len(pinned) >= batch_limit:
                        break
                    if candidate["url"] not in pinned_urls:
                        pinned.append(candidate)
                        pinned_urls.add(candidate["url"])
                if len(pinned) < batch_limit:
                    valid_unfetched_releases = []
                    for candidate in eligible_candidates:
                        if candidate["sha256"] is not None or candidate["detected_at"] is None:
                            continue
                        age_ms = timestamp_latency_ms(candidate["detected_at"], due)
                        if age_ms is not None:
                            valid_unfetched_releases.append((age_ms, candidate))
                    fairness_age_ms, oldest_release = max(
                        valid_unfetched_releases,
                        key=lambda item: item[0] if item[0] is not None else -1,
                        default=(None, None),
                    )
                    if oldest_release and oldest_release["url"] not in pinned_urls:
                        oldest_host = monitor.source_hostname(oldest_release["url"])
                        shared_host_index = next((
                            index for index, candidate in enumerate(pinned)
                            if oldest_host
                            and monitor.source_hostname(candidate["url"]) == oldest_host
                        ), None)
                        if shared_host_index is not None:
                            displaced = pinned[shared_host_index]
                            pinned[shared_host_index] = oldest_release
                            pinned_urls.remove(displaced["url"])
                            pinned_urls.add(oldest_release["url"])
                            fairness_applied = True
                            fairness_shared_host = True
                        else:
                            pinned.append(oldest_release)
                            pinned_urls.add(oldest_release["url"])
                            fairness_applied = True
                candidate_order = pinned + [
                    candidate for candidate in eligible_candidates
                    if candidate["url"] not in pinned_urls
                ]

            selected_urls = []
            selected_hosts = set()
            for candidate in candidate_order:
                hostname = monitor.source_hostname(candidate["url"])
                if hostname and hostname in selected_hosts:
                    continue
                if len(selected_urls) < batch_limit:
                    selected_urls.append(candidate["url"])
                    if hostname:
                        selected_hosts.add(hostname)
            pending = max(0, eligible_count - host_deferred)
            rows = []
            if selected_urls:
                placeholders = ",".join("?" for _ in selected_urls)
                selected = db.execute(f"""
                  SELECT s.*,e.detected_at AS release_detected_at
                  FROM sources s LEFT JOIN release_events e ON e.url=s.url
                  WHERE s.url IN ({placeholders})
                """, selected_urls).fetchall()
                by_url = {row["url"]: row for row in selected}
                rows = [by_url[url] for url in selected_urls if url in by_url]
            probe_urls = {
                url for url in selected_urls
                if monitor.source_hostname(url) in due_probe_hosts
            }
            fairness_scheduled = bool(
                fairness_applied
                and oldest_release
                and oldest_release["url"] in selected_urls
            )
            scheduled_detected_never_fetched = sum(
                1 for row in rows
                if row["sha256"] is None and row["release_detected_at"] is not None
            )
            scheduled_baseline_never_fetched = sum(
                1 for row in rows
                if row["sha256"] is None and row["release_detected_at"] is None
            )
            scheduled_extraction_pending = sum(
                1 for row in rows
                if row["sha256"] is not None and int(row["extracted_chars"] or 0) == 0
            )
            scheduled_recheck = sum(
                1 for row in rows
                if row["sha256"] is not None and int(row["extracted_chars"] or 0) > 0
            )
        # The heartbeat is the selection's only write: a short hold of the shared lock of its own.
        with self.loop_lock(), monitor.connect(self.db_path) as db:
            monitor.record_body_fetch_poll(db, polled_at, pending)
        self.body_probe_urls = probe_urls
        self.body_probe_eligible_at = {
            url: probe_host_state[monitor.source_hostname(url)].isoformat(
                timespec="milliseconds"
            )
            for url in probe_urls
        }
        with self.state_lock:
            self.state["bodyBacklog"] = {
                "eligible": pending,
                "hostDeferred": host_deferred,
                "activeHostCircuits": len(blocked_hosts),
                "nextHostProbeAt": next_host_probe_at,
                "dueHostCircuits": len(due_probe_hosts),
                "scheduledHostProbes": len(probe_urls),
                "retryDeferred": retry_deferred,
                "accessRestricted": access_restricted,
                "rateLimited": rate_limited,
                "errorKinds": error_kinds,
                "invalidRetrySchedules": invalid_retry_schedules,
                "recheckDeferred": recheck_deferred,
                "neverFetched": int(backlog["never_fetched"] or 0),
                "detectedNeverFetched": int(backlog["detected_never_fetched"] or 0),
                "baselineNeverFetched": int(backlog["baseline_never_fetched"] or 0),
                "detectedNeverFetchedMeasured": len(detected_waits),
                "detectedNeverFetchedUnmeasured": max(
                    0, int(backlog["detected_never_fetched"] or 0) - len(detected_waits)
                ),
                "detectedNeverFetchedAgeMaxMs": (
                    oldest_detected_wait[0] if oldest_detected_wait else None
                ),
                "oldestDetectedNeverFetchedAt": (
                    oldest_detected_wait[1] if oldest_detected_wait else None
                ),
                "fairnessScheduled": fairness_scheduled,
                "fairnessAgeMs": fairness_age_ms if fairness_scheduled else None,
                "fairnessSharedHost": fairness_shared_host if fairness_scheduled else False,
                "scheduledDetectedNeverFetched": scheduled_detected_never_fetched,
                "scheduledBaselineNeverFetched": scheduled_baseline_never_fetched,
                "scheduledExtractionPending": scheduled_extraction_pending,
                "scheduledRecheck": scheduled_recheck,
                "extractionPending": int(backlog["extraction_pending"] or 0),
                "extracted": int(backlog["extracted"] or 0),
                **identity_audit,
                "total": int(backlog["total"] or 0),
                "measuredAt": polled_at,
            }
        return rows, pending

    def begin_body_batch(self, **selection):
        """Select one bounded batch without occupying a network worker."""
        cycle_started = time.monotonic()
        polled_at = utc_now()
        rows, pending = self.body_candidates(polled_at, **selection)
        probe_urls = set(self.body_probe_urls)
        probe_eligible_at = dict(self.body_probe_eligible_at)
        with self.state_lock:
            self.state["pendingBodies"] = pending
            self.state["bodyFetch"]["lastPollAt"] = polled_at
        if not rows:
            with self.state_lock:
                self.state["pendingBodies"] = pending
                self.state["bodyFetch"].update({
                    "lastPollAt": polled_at, "healthy": True,
                    "consecutiveFailures": 0, "lastError": None,
                    "retrySeconds": 0, "nextRetryAt": None,
                })
            return
        return {
            "cycle_started": cycle_started, "polled_at": polled_at,
            "rows": rows, "pending": pending, "probe_urls": probe_urls,
            "probe_eligible_at": probe_eligible_at, "completed": [],
            "saved_outcomes": {}, "saved_at": {}, "failed": False,
        }

    @staticmethod
    def collect_body_timed(row):
        attempted_at = utc_now()
        request_started = time.monotonic()
        try:
            result = monitor.collect_source(row, monitor.fetch)
            error = None
        except Exception as exc:
            result = None
            error = exc
        request_duration_ms = max(
            0, round((time.monotonic() - request_started) * 1000)
        )
        return attempted_at, request_duration_ms, result, error

    def save_body_completion(self, batch, completed):
        """Commit and publish one body without waiting for its batch peers."""
        row, _attempted_at, _request_duration_ms, result, error = completed
        with self.loop_lock(), monitor.connect(self.db_path) as db:
            if error is None:
                outcome = monitor.save_source_check(db, row, result)["status"]
                if not result.get("notModified"):
                    monitor.activate_generation_job(
                        db, row["url"], brief_generator.token_reservation(result["extractedText"])
                    )
            else:
                monitor.save_source_error(db, row, error)
                outcome = None
            if row["url"] in batch["probe_urls"]:
                if error is None:
                    probe_outcome = "recovered"
                elif monitor.source_error_code(error) in monitor.ACCESS_RESTRICTED_ERRORS:
                    probe_outcome = "restricted"
                else:
                    probe_outcome = "failed"
                monitor.record_body_host_probe(
                    db, batch["probe_eligible_at"].get(row["url"]), batch["polled_at"],
                    utc_now(), probe_outcome,
                )
            remaining = db.execute("""
              SELECT error FROM sources
              WHERE ticker=? AND source_mode='remote' AND error IS NOT NULL
              ORDER BY checked_at DESC LIMIT 1
            """, (row["ticker"],)).fetchone()
            if remaining:
                monitor.record_operational_incident(
                    db, f"body:{row['ticker']}", "article-body", row["ticker"], "warning",
                    monitor.public_error(remaining["error"]) or "body-fetch-failed",
                )
            else:
                monitor.resolve_body_incident_if_recovered(db, row["ticker"])
            self.snapshot_dirty.set()  # Dec 2: written by run_snapshot_writer, not under the lock (see SNAPSHOT_WRITE_SECONDS)
        if batch.get("notes"):
            # Dec 19: each page the note body lane read, with what came of it (no page text, no address query string).
            chars = (result or {}).get("extractedChars") if error is None else None
            print(json.dumps({"event": "note-body-row", "ticker": row["ticker"], "host": monitor.source_hostname(row["url"]),
                              "outcome": outcome or "error", "chars": chars,
                              **({"error": monitor.source_error_code(error)} if error is not None else {}),
                              **({"short": True} if isinstance(chars, int) and chars < NOTE_BODY_MIN_CHARS else {})}), flush=True)
        batch["completed"].append(completed)
        batch["saved_outcomes"][row["url"]] = outcome
        batch["saved_at"][row["url"]] = utc_now()
        with self.state_lock:
            self.state["sourceChecks"] += 1
            self.state["sourceFetchErrors"] += int(error is not None)
            self.state["sourceNotModified"] += int(error is None and bool(result.get("notModified")))
            self.state["pendingBodies"] = max(0, self.state["pendingBodies"] - 1)
        if outcome in {"first-fetched", "changed"}:
            self.wake_publication_workers()

    def finish_body_batch(self, batch):
        """Record aggregate metrics; source evidence is already committed."""
        cycle_started = batch["cycle_started"]
        polled_at = batch["polled_at"]
        completed = batch["completed"]
        errors = sum(error is not None for _row, _at, _ms, _result, error in completed)
        not_modified = sum(
            error is None and bool(result.get("notModified"))
            for _row, _at, _ms, result, error in completed
        )
        detection_latencies_ms = []
        eligibility_waits_ms = []
        request_durations_ms = [entry[2] for entry in completed]
        request_success_durations_ms = [entry[2] for entry in completed if entry[4] is None]
        request_error_durations_ms = [entry[2] for entry in completed if entry[4] is not None]
        saved_outcomes = batch["saved_outcomes"]
        with self.db_lock, monitor.connect(self.db_path) as db:
            completed_at = utc_now()
            duration_ms = max(0, round((time.monotonic() - cycle_started) * 1000))
            selection_partitions = {
                "detectedNeverFetched": 0,
                "baselineNeverFetched": 0,
                "extractionPending": 0,
                "recheck": 0,
            }
            selection_errors = dict.fromkeys(selection_partitions, 0)
            selection_not_modified = dict.fromkeys(selection_partitions, 0)
            selection_fetched = dict.fromkeys(selection_partitions, 0)
            selection_updated = dict.fromkeys(selection_partitions, 0)
            for row, attempted_at, request_duration_ms, result, error in completed:
                eligibility_wait = timestamp_latency_ms(
                    row["next_fetch_at"], attempted_at
                )
                if eligibility_wait is not None:
                    eligibility_waits_ms.append(eligibility_wait)
                if row["sha256"] is None:
                    partition = (
                        "detectedNeverFetched"
                        if row["release_detected_at"] is not None
                        else "baselineNeverFetched"
                    )
                elif int(row["extracted_chars"] or 0) == 0:
                    partition = "extractionPending"
                else:
                    partition = "recheck"
                selection_partitions[partition] += 1
                if error is not None:
                    selection_errors[partition] += 1
                elif result.get("notModified"):
                    selection_not_modified[partition] += 1
                else:
                    selection_fetched[partition] += 1
                    if saved_outcomes.get(row["url"]) in {"first-fetched", "changed"}:
                        selection_updated[partition] += 1
                if error is not None or result.get("notModified") or row["sha256"] is not None:
                    continue
                latency = timestamp_latency_ms(
                    row["release_detected_at"], batch["saved_at"][row["url"]]
                )
                if latency is not None:
                    detection_latencies_ms.append(latency)
            monitor.record_body_fetch_batch(
                db, polled_at, completed_at, duration_ms,
                len(completed), errors, not_modified, detection_latencies_ms,
                selection_partitions, selection_errors, selection_not_modified,
                selection_fetched, selection_updated,
                eligibility_waits_ms=eligibility_waits_ms,
                request_durations_ms=request_durations_ms,
                request_success_durations_ms=request_success_durations_ms,
                request_error_durations_ms=request_error_durations_ms,
            )
        with self.state_lock:
            self.state["bodyFetch"].update({
                "lastPollAt": max(self.state["bodyFetch"]["lastPollAt"] or polled_at, polled_at),
                "lastBatchAt": completed_at,
                "lastBatchDurationMs": duration_ms,
                "lastBatchChecks": len(completed),
                "lastBatchErrors": errors,
                "lastBatchNotModified": not_modified,
                "healthy": True,
                "consecutiveFailures": 0,
                "lastError": None,
                "retrySeconds": 0,
                "nextRetryAt": None,
            })

    def fetch_bodies(self, pool):
        """Synchronous entry point retained for manual callers and diagnostics."""
        batch = self.begin_body_batch()
        if batch is None:
            return
        futures = {pool.submit(self.collect_body_timed, row): row for row in batch["rows"]}
        for future in as_completed(futures):
            self.save_body_completion(batch, (futures[future], *future.result()))
        self.finish_body_batch(batch)

    def record_body_fetch_failure(self):
        """Apply the same retry policy to selection, collection, and save faults."""
        with self.state_lock:
            body_fetch = self.state["bodyFetch"]
            failures = body_fetch["consecutiveFailures"] + 1
            retry_seconds = min(300, self.body_interval * (2 ** min(failures, 5)))
            body_fetch.update({
                "lastPollAt": utc_now(),
                "healthy": False,
                "consecutiveFailures": failures,
                "lastError": "body-fetch-failed",
                "retrySeconds": retry_seconds,
                "nextRetryAt": (
                    datetime.now(timezone.utc) + timedelta(seconds=retry_seconds)
                ).isoformat(timespec="milliseconds"),
            })
        return retry_seconds

    def fetch_bodies_safely(self, pool):
        """Keep a body-queue fault from stopping official-source discovery."""
        try:
            self.fetch_bodies(pool)
        except Exception:
            self.record_body_fetch_failure()
            return False
        return True

    def process_generation_job(self):
        if not self.auto_drafts_enabled:
            return None
        with self.db_lock, monitor.connect(self.db_path) as db:
            claim = monitor.claim_generation_job(
                db, self.generation_daily_limit, self.generation_max_attempts, self.generation_token_limit
            )
        if not claim:
            return None
        error_code = None
        usage = None
        retry_after_seconds = None
        try:
            generated = self.generate_brief({"url": claim["url"], "sha256": claim["sha256"]})
            usage = generated.get("usage")
        except brief_generator.GenerationUnavailable:
            error_code = "generation-not-configured"
        except brief_generator.GenerationFailed as exc:
            error_code = "generation-failed"
            retry_after_seconds = exc.retry_after_seconds
        except ValueError:
            error_code = "validation-failed"
        except Exception:
            error_code = "worker-error"
        with self.db_lock, monitor.connect(self.db_path) as db:
            return monitor.finish_generation_job(
                db, claim, error_code=error_code, max_attempts=self.generation_max_attempts,
                usage=usage, retry_after_seconds=retry_after_seconds
            )

    def run_generation(self):
        with self.db_lock, monitor.connect(self.db_path) as db:
            monitor.recover_generation_jobs(db)
        while not self.stop_event.is_set():
            self.process_generation_job()
            self.stop_event.wait(self.generation_interval)

    def perform_backup(self):
        attempted_at = utc_now()
        with self.state_lock:
            self.state["backup"]["lastAttemptAt"] = attempted_at
        try:
            with self.db_lock:
                result = persistence.create_backup(
                    self.db_path, self.backup_dir, self.backup_retention
                )
        except Exception as exc:
            with self.state_lock:
                self.state["backup"].update({
                    "healthy": False, "lastError": "backup-failed",
                    "failureKind": backup_failure_kind(exc), **backup_disk(self.backup_dir, self.db_path),
                })
            with self.db_lock, monitor.connect(self.db_path) as db:
                monitor.record_operational_incident(
                    db, "backup:database", "backup", "database", "critical", "backup-failed"
                )
            return False
        with self.state_lock:
            self.state["backup"].update({
                "healthy": True, "lastSuccessAt": result["createdAt"],
                "backupCount": result["backupCount"], "lastError": None,
                "failureKind": None, **backup_disk(self.backup_dir, self.db_path),
            })
        with self.db_lock, monitor.connect(self.db_path) as db:
            monitor.resolve_operational_incident(db, "backup:database")
        return True

    def noted(self, transport):
        """The transport, then each accepted notice is written down for the app's own banner (Nov 16, web_push.remember_notice).
        For senders called outside a database connection (incident alerts)."""
        return lambda subscription, message: self.note_sent(subscription, message, transport(subscription, message))

    def note_sent(self, subscription, message, code):
        try:
            with self.db_lock:
                db = web_push.connect(self.db_path)
                try:
                    web_push.remember_notice(db, subscription, message, code)
                finally:
                    db.close()
        except Exception as exc:
            print(json.dumps({"event": "push-notice-not-recorded", "error": type(exc).__name__}), flush=True)
        return code

    def release_watch_once(self, now=None, transport=None):
        """Alert the owner about a late or published scheduled result."""
        now = now or datetime.now(timezone.utc)
        with self.db_lock, monitor.connect(self.db_path) as db:
            release_watch.refresh_detections(db, now)
        if not release_watch.active(now):
            return []
        payload = self.public_news()
        if transport is None and web_push.configuration()["enabled"]:
            transport = web_push.send
        with self.db_lock, monitor.connect(self.db_path) as db:
            # Nov 16: each accepted alert is written down for the app's own banner, on the same connection (web_push.noting).
            if transport is not None:
                transport = web_push.noting(db, transport, now.timestamp())
            return release_watch.check(db, payload, now, transport)

    def run_release_watch(self):
        while not self.stop_event.is_set():
            try:
                for alert in self.release_watch_once():
                    print(json.dumps({"event": "release-watch", **alert}), flush=True)
            except Exception as exc:
                print("release-watch-failed " + type(exc).__name__, flush=True)
            self.stop_event.wait(10)

    def run_backup(self):
        # The monitor initializes the schema under this same lock. Waiting for the
        # database file keeps a new deployment from reporting a false backup fault.
        while not self.stop_event.is_set() and not self.db_path.is_file():
            self.stop_event.wait(1)
        if self.stop_event.is_set():
            self.backup_initial_complete.set()
            return
        try:
            recent = persistence.recover_latest_backup(self.backup_dir, self.backup_interval)
        except Exception:
            recent = None
        if recent:
            with self.state_lock:
                self.state["backup"].update({"healthy": True, "lastSuccessAt": recent["createdAt"],
                    "backupCount": recent["backupCount"], "lastError": None})
            self.backup_initial_complete.set()
            remaining = max(0, self.backup_interval - (timestamp_age_seconds(recent["createdAt"]) or 0))
            if self.stop_event.wait(remaining):
                return
        while not self.stop_event.is_set():
            try:
                self.perform_backup()
            finally:
                self.backup_initial_complete.set()
            self.enforce_data_retention()
            self.stop_event.wait(self.backup_interval)

    def run_offsite_backup(self):
        """Dec 7: once a day (RESEARCH_OFFSITE_BACKUP_HOUR_UTC, default 07 UTC), an encrypted copy of the newest hourly snapshot to
        R2, read back and restored in isolation before it counts (offsite_backup.py). A failed day is retried every three hours."""
        if not offsite_backup.enabled():
            return
        self.backup_initial_complete.wait(600)   # the first hourly snapshot (or a recent one found at start) comes first
        while not self.stop_event.is_set():
            with self.state_lock:
                saved = dict(self.state["offsiteBackup"])
            wait = offsite_backup.seconds_until_due(datetime.now(timezone.utc), saved, offsite_backup.hour_utc())
            if wait > 0:
                if self.stop_event.wait(min(wait, 3600)):
                    return
                continue
            self.perform_offsite_backup()

    def perform_offsite_backup(self, urlopen=None):
        attempted_at = utc_now()
        url = os.environ.get("RESEARCH_OFFSITE_BACKUP_PING_URL", "")
        kwargs = {} if urlopen is None else {"urlopen": urlopen}
        started = offsite_backup.ping(url, "start", **kwargs)
        try:
            report = offsite_backup.run_once(self.db_path, self.backup_dir, self.db_lock, **kwargs)
            update = {"lastAttemptAt": attempted_at, "lastSuccessAt": utc_now(), "lastError": None, "lastHttpStatus": None,
                      "lastBytes": report["bytes"], "restoreVerified": report["restore_verified"] is True}
            event = {"event": "TECH_PHASE_RESEARCH_EXTERNAL_BACKUP_OK", "bytes": report["bytes"], "sha256": report["sha256"],
                     "restore_verified": report["restore_verified"], "promotion": False}
            ok = True
        except Exception as exc:
            stage, status = offsite_backup.failure(exc)
            update = {"lastAttemptAt": attempted_at, "lastError": stage, "lastHttpStatus": status}
            event = {"event": "TECH_PHASE_RESEARCH_EXTERNAL_BACKUP_FAILED", "stage": stage, "http_status": status}
            ok = False
        finished = offsite_backup.ping(url, "success" if ok else "fail", **kwargs)
        print(json.dumps({**event, "monitor_start": started, "monitor_finish": finished}), flush=True)
        with self.state_lock:
            current = self.state["offsiteBackup"]
            current.update(update)
            current["healthy"] = ok
            saved = dict(current)
        try:
            offsite_backup.save_state(self.db_path.parent, saved)
        except OSError as exc:
            print(json.dumps({"event": "offsite-backup-state-not-saved", "error": type(exc).__name__}), flush=True)
        try:
            with self.db_lock, monitor.connect(self.db_path) as db:
                if ok:
                    monitor.resolve_operational_incident(db, "backup:offsite")
                else:
                    monitor.record_operational_incident(db, "backup:offsite", "backup", "offsite", "critical", "offsite-backup-failed")
        except Exception as exc:
            print(json.dumps({"event": "offsite-backup-incident-not-recorded", "error": type(exc).__name__}), flush=True)
        return ok

    def enforce_data_retention(self):
        """Nov 20 (owner-approved): purge expired member data after each backup. Off unless RESEARCH_RETENTION_PURGE_ENABLED=true.
        Dec 7: each run (or failure) is on /health's retentionPurge block: when, the status and the counts, never a member id."""
        enabled = member_data_retention.purge_enabled()
        with self.state_lock:
            self.state["retentionPurge"]["enabled"] = enabled
        if not enabled:
            return None
        ran_at = utc_now()
        try:
            db = sqlite3.connect(self.db_path, timeout=20)
            try:
                result = member_data_retention.purge_expired(db)
            finally:
                db.close()
            print(json.dumps({"event": "retention-purge", **result}), flush=True)
            update = {"lastStatus": result.get("status"), "lastError": None,
                      "lastCounts": {key: value for key, value in result.items() if key != "status"}}
        except Exception as exc:
            print(json.dumps({"event": "retention-purge-failed", "error": type(exc).__name__}), flush=True)
            result = None
            update = {"lastStatus": "failed", "lastError": type(exc).__name__}
        with self.state_lock:
            purge = self.state["retentionPurge"]
            purge.update(update, lastRunAt=ran_at)
            purge["runsSinceStart"] += 1
        return result

    def enforce_backup_retention(self):
        """Delete leftover temporaries and the generations the volume cannot hold; the newest verified snapshot and the live database stay."""
        try:
            with self.db_lock:
                result = persistence.enforce_retention(self.backup_dir, self.backup_retention, self.db_path)
            if result["deleted"]:
                print("backup-retention deleted=%d kept=%d freedBytes=%d" % (result["deleted"], result["kept"], result["freedBytes"]), flush=True)
        except Exception as exc:
            print(("backup-retention-failed " + type(exc).__name__ + " " + failure_detail(exc)).rstrip(), flush=True)

    def run_supervised(self):
        failures = 0
        while not self.stop_event.is_set():
            self.enforce_backup_retention()      # before anything writes: a full volume must not keep the monitor down (Nov 13)
            try:
                self.run()
                return
            except Exception as exc:
                failures += 1
                with self.state_lock:
                    self.state["ready"] = False
                # Exception messages can contain source data; log only type.
                print(("research-monitor-restarting " + type(exc).__name__ + " " + failure_detail(exc)).rstrip(), flush=True)
                self.stop_event.wait(min(30, 2 ** min(failures, 5)))

    def run_false_earnings_cleanup(self, env=None):
        """Nov 23 (owner-approved): remove the false COHR/LRCX earnings rows once, at start, before any discovery runs.
        Runs only when FALSE_EARNINGS_CLEANUP=apply and CLEANUP_CONFIRM names the tickers; writes a backup next to the
        database and a marker so it never runs twice. Any failure is logged and the monitor carries on."""
        env = os.environ if env is None else env
        if env.get("FALSE_EARNINGS_CLEANUP") != "apply" or not env.get("CLEANUP_CONFIRM"):
            return None
        marker = Path(self.db_path).with_name("false-earnings-cleanup.done")
        if marker.exists():
            return None
        backup = Path(self.db_path).with_name("false-earnings-cleanup-backup.json")
        try:
            import false_earnings_cleanup
            with self.db_lock:
                code = false_earnings_cleanup.main(["--db", str(self.db_path), "--tickers", env["CLEANUP_CONFIRM"],
                                                    "--apply", "--backup", str(backup)])
            marker.write_text(utc_now())
            print(json.dumps({"event": "false-earnings-cleanup", "code": code, "tickers": env["CLEANUP_CONFIRM"]}), flush=True)
            return code
        except (Exception, SystemExit) as exc:
            print(json.dumps({"event": "false-earnings-cleanup-failed", "error": type(exc).__name__}), flush=True)
            return None

    def discovery_connect(self):
        """The discovery cycle's connection: the monitor schema, with DISCOVERY_BUSY_TIMEOUT_MS for a write to wait its turn."""
        return monitor.connect(self.db_path, busy_timeout_ms=DISCOVERY_BUSY_TIMEOUT_MS)

    def run(self):
        self.run_false_earnings_cleanup()
        jobs = discovery_jobs(self.tickers)
        independent_tickers = {ticker for ticker, phase in jobs.values() if phase == "primary"}

        def body_job_key(row):
            # Only opted-in BE bodies use host-scoped reservations. Other
            # issuers retain the existing whole-ticker exclusion policy.
            if row["ticker"] in independent_tickers:
                return (row["ticker"], monitor.source_hostname(row["url"]))
            return row["ticker"]

        def independent_sec_body(row):
            return (row["ticker"] in independent_tickers and
                    monitor.source_hostname(row["url"]) in {"www.sec.gov", "data.sec.gov"})

        # The primary result is persisted before the first supplemental job is
        # admitted. Subsequent SEC polls have their own completion/backoff clock.
        next_due = {job: float("inf") if phase == "supplemental" else 0.0
                    for job, (_ticker, phase) in jobs.items()}
        phase_states = {}
        signatures = {}
        known = {}
        discovery_caches = {}
        baseline_ready = {}
        failure_streak = {job: 0 for job in jobs}
        next_body_fetch = 0.0
        body_admission_due = 0.0
        next_earnings_body = 0.0
        next_note_body = 0.0
        # Off-hours pacing state: when the usual speed resumes, waits scheduled at the slower pace are pulled in at once.
        pacing = getattr(self, "pacing", None) or off_hours.Pacing(env={"RESEARCH_OFF_HOURS_ENABLED": "false"})
        was_off_hours = pacing.off_hours()
        new_source_seen = False
        source_status = getattr(self, "source_status", None)
        body_admitted_at = float("-inf")
        with self.db_lock, self.discovery_connect() as db:
            invalidated_sources = 0
            for ticker in self.tickers:
                known[ticker] = {row[0] for row in db.execute("SELECT url FROM sources WHERE ticker=?", (ticker,))}
                discovery_caches[ticker], cache_stats = monitor.load_discovery_source_cache(
                    db, ticker, include_stats=True
                )
                invalidated_sources += cache_stats["invalidatedSources"]
            for job, (ticker, phase) in jobs.items():
                phase_urls = [source["url"] for source in monitor.monitoring_sources(ticker, scope=phase)]
                scope_clause = (" AND index_url IN (" + ",".join("?" for _ in phase_urls) + ")"
                                if phase is not None else "")
                params = (ticker, *phase_urls) if phase is not None else (ticker,)
                baseline_ready[job] = db.execute(
                    """SELECT 1 FROM discovery_runs
                       WHERE ticker=? AND (
                         status IN ('ok','fallback')
                         OR (status='degraded' AND route IS NOT NULL AND route!='none')
                       )""" + scope_clause + " LIMIT 1", params,
                ).fetchone() is not None
            # Nov 23: a ticker's first verified result from a source address it never read before (a changed or added route:
            # COHR's GlobeNewswire feed, LRCX's IR-top PDFs) lists releases that already exist. They are baselined, never alerted.
            verified_sources = monitor.verified_discovery_sources(db)
            if not monitor.SEC_ACCESS.state()["userAgentConfigured"]:
                # Never log the value itself; only that SEC requests are withheld.
                print(json.dumps({"event": "sec-user-agent-missing",
                                  "action": "set RESEARCH_USER_AGENT to 'Service name contact@example.com'"}), flush=True)
            try:
                released = monitor.release_long_sec_backoffs(db)
            except sqlite3.OperationalError as exc:
                # Nov 22: a one-off clean-up; a busy database must not restart the monitor (it runs again at the next start).
                print(json.dumps({"event": "sec-backoff-release-deferred", "error": type(exc).__name__,
                                  "detail": failure_detail(exc)}), flush=True)
                released = 0
            if released:
                print(json.dumps({"event": "sec-backoff-released", "filings": released}), flush=True)
            try:
                hosts, pages = monitor.release_verification_backoffs(db)
            except sqlite3.OperationalError as exc:
                print(json.dumps({"event": "verification-backoff-release-deferred", "error": type(exc).__name__}), flush=True)
                hosts, pages = 0, 0
            if hosts or pages:
                print(json.dumps({"event": "verification-backoff-released", "hosts": hosts, "pages": pages}), flush=True)
            monitor.write_snapshot(db, self.snapshot_path)
        with self.state_lock:
            self.state["discoveryCache"].update({
                "persistedSources": sum(len(cache) for cache in discovery_caches.values()),
                "invalidatedSources": invalidated_sources,
            })

        # Retain the existing telemetry row budget: source evidence is saved
        # immediately, but URL-free polling metrics are grouped independently.
        # The bounded list also matches record_discovery_poll_batch's ceiling.
        pending_metrics = []
        next_metrics_flush = time.monotonic() + DISCOVERY_METRICS_FLUSH_SECONDS

        def flush_discovery_metrics(force=False):
            nonlocal next_metrics_flush
            if not pending_metrics or (not force and time.monotonic() < next_metrics_flush):
                return
            first = min(pending_metrics, key=lambda metric: metric[0])
            last = pending_metrics[-1]
            with self.loop_lock(), self.discovery_connect() as db:
                monitor.record_discovery_poll_batch(
                    db, first[1], last[3], max(0, round((last[2] - first[0]) * 1000)),
                    len(pending_metrics), sum(metric[5] for metric in pending_metrics),
                    sum(metric[6] for metric in pending_metrics),
                    (metric[4] for metric in pending_metrics),
                )
            pending_metrics.clear()
            next_metrics_flush = time.monotonic() + DISCOVERY_METRICS_FLUSH_SECONDS

        def persist_completion(job, future, cycle_started, cycle_started_at):
            nonlocal new_source_seen
            ticker, phase = jobs[job]
            try:
                result, links, request_duration_ms = future.result()
            except Exception as exc:
                monitor.discovery_failure_diagnostic(ticker, exc, "job")
                request_duration_ms = max(0, round((time.monotonic() - cycle_started) * 1000))
                result = {
                    "ticker": ticker, "status": "degraded", "route": "none",
                    "sourceUrl": monitor.monitoring_sources(ticker, scope=phase)[0]["url"], "candidates": 0,
                    "error": monitor.source_error_code(exc),
                }
                links = {}
            outcomes = result.pop("_sourceOutcomes", None) or []
            failure_streak[job] = (
                failure_streak[job] + 1 if discovery_requires_backoff(result) else 0
            )
            delay = min(300, self.interval_for(ticker) * (2 ** min(failure_streak[job], 6)))
            next_due[job] = time.monotonic() + delay
            if phase == "primary" and next_due[ticker + ":supplemental"] == float("inf"):
                next_due[ticker + ":supplemental"] = time.monotonic()
            result["nextPollSeconds"] = delay
            collected = [(ticker, result, links, request_duration_ms)]
            changed = False
            new_count = 0
            checked_at = utc_now()
            company_states = {}
            cache_metrics = {
                "conditionalRequests": 0, "notModifiedResponses": 0,
                "freshResponses": 0,
            }
            with self.loop_lock(), self.discovery_connect() as db:
                for ticker, result, links, request_duration_ms in collected:
                    source_cache = discovery_phase_cache(
                        ticker, phase, discovery_caches[ticker],
                        result.get("_sourceCache", discovery_caches[ticker]),
                    )
                    if "_sourceCache" in result:
                        result["_sourceCache"] = source_cache
                    result_cache_metrics = result.pop("_cacheMetrics", {})
                    for metric in cache_metrics:
                        cache_metrics[metric] += int(result_cache_metrics.get(metric, 0))
                    previous_cache = discovery_caches[ticker] or {}
                    cache_changed = source_cache != discovery_caches[ticker]
                    signature = discovery_signature(result, links)
                    new_urls = set(links) - known[ticker]
                    events, baselined = [], 0
                    if signatures.get(job) != signature or new_urls:
                        inserted = monitor.save_discovery(db, ticker, result, links)
                        known[ticker].update(inserted)
                        if inserted:
                            new_source_seen = True
                        if release_events_allowed(baseline_ready[job], ticker, result, inserted, verified_sources,
                                                  cached_sources=previous_cache):
                            events = monitor.add_release_events(db, ticker, inserted)
                            if self.auto_drafts_enabled:
                                for url in events:
                                    source = db.execute("SELECT extracted_text FROM sources WHERE url=?", (url,)).fetchone()
                                    reservation = brief_generator.token_reservation(source["extracted_text"] if source else "")
                                    monitor.queue_generation_job(db, url, reservation)
                            new_count += len(events)
                        else:
                            baselined = len(inserted)
                            if discovery_has_verified_route(result):
                                baseline_ready[job] = True
                        changed = True
                    elif cache_changed:
                        monitor.save_discovery_source_cache(db, ticker, source_cache)
                    discovery_caches[ticker] = source_cache
                    result.pop("_sourceCache", None)
                    signatures[job] = signature
                    if source_status is not None:
                        source_status.record(ticker, outcomes, len(events), baselined, result["status"])
                    incident_key = f"source:{ticker}" + (":supplemental" if phase == "supplemental" else "")
                    if result["status"] == "degraded":
                        monitor.record_operational_incident(
                            db, incident_key, "official-source", ticker, "warning",
                            monitor.public_error(result["error"]) or "source-fetch-failed",
                            checked_at,
                        )
                    else:
                        monitor.resolve_operational_incident(db, incident_key, checked_at)
                    company_state = {
                        "status": result["status"],
                        "route": result["route"],
                        "candidates": result["candidates"],
                        "checkedAt": checked_at,
                        "pollSeconds": result["nextPollSeconds"],
                        "basePollSeconds": self.interval_for(ticker),
                        "nextPollSeconds": result["nextPollSeconds"],
                        "requestDurationMs": request_duration_ms,
                        "error": monitor.public_error(result["error"]),
                    }
                    if phase is not None:
                        phase_states[job] = company_state
                        company_state = combined_discovery_state(
                            phase_states.get(ticker), phase_states.get(ticker + ":supplemental"),
                        )
                    company_states[ticker] = company_state
                if changed:
                    self.snapshot_dirty.set()  # Dec 2: written by run_snapshot_writer, not under the lock

                cycle_duration_ms = max(
                    0, round((time.monotonic() - cycle_started) * 1000)
                )
                completed_at = utc_now()

            pending_metrics.append((
                cycle_started, cycle_started_at, time.monotonic(), completed_at,
                request_duration_ms, int(result["status"] == "degraded"), new_count,
            ))
            if len(pending_metrics) >= DISCOVERY_METRICS_MAX_CHECKS:
                flush_discovery_metrics(force=True)
            if source_status is not None:
                source_status.emit_if_due()

            with self.state_lock:
                self.state["ready"] = True
                self.state["lastCycleAt"] = completed_at
                self.state["lastCycleDurationMs"] = cycle_duration_ms
                self.state["lastCycleCompanies"] = 1
                self.state["cycles"] += 1
                self.state["newSources"] += new_count
                self.state["companies"].update(company_states)
                discovery_cache = self.state["discoveryCache"]
                discovery_cache["persistedSources"] = sum(
                    len(cache) for cache in discovery_caches.values()
                )
                for metric, count in cache_metrics.items():
                    discovery_cache[metric] += count
                discovery_cache["lastUpdatedAt"] = checked_at
                if new_count:
                    self.state["lastChangeAt"] = checked_at
                priority_coverage = self.current_priority_source_coverage(
                    self.state, remember_completion=True
                )
                process_started_at = self.state["startedAt"]

            self.persist_priority_source_coverage_if_due(
                process_started_at, completed_at, priority_coverage
            )

            if changed:
                # Publication workers must only see committed source evidence.
                self.wake_publication_workers()

        # Discovery and bodies share the configured network-worker budget. One
        # slot is reserved for each lane, without a second executor or an
        # executor backlog. A single-worker installation alternates due lanes.
        lane_limit = max(1, self.workers - 1)
        discovery_hosts = {
            job: {
                monitor.source_hostname(source["url"])
                for source in monitor.monitoring_sources(ticker, automatic=True, scope=phase)
                # Shared SEC endpoints retain the actual-request courtesy gate.
                # A separate SEC phase cannot reserve an issuer's article host
                # or reserve SEC hosts against unrelated filing-body workers.
                if monitor.source_hostname(source["url"]) not in {"www.sec.gov", "data.sec.gov"}
            } for job, (ticker, phase) in jobs.items()
        }
        in_flight = {}
        body_futures = {}
        body_batches = []
        note_tried = {}  # url -> monotonic time the note body lane last chose it (NOTE_BODY_RETRY)
        last_lane = "body"
        pool = ThreadPoolExecutor(max_workers=self.workers, thread_name_prefix="source")
        try:
            while not self.stop_event.is_set():
                # Save each completed issuer independently, before dispatching
                # more work or waiting for a different issuer/body request.
                for job, (future, started, started_at) in list(in_flight.items()):
                    if future.done():
                        persist_completion(job, future, started, started_at)
                        del in_flight[job]

                for future, (batch, row) in list(body_futures.items()):
                    if future.done():
                        try:
                            self.save_body_completion(batch, (row, *future.result()))
                        except Exception:
                            batch["failed"] = True
                        batch["in_flight"] -= 1
                        del body_futures[future]
                for batch in list(body_batches):
                    if batch["remaining"] or batch["in_flight"]:
                        continue
                    try:
                        if batch["failed"]:
                            next_body_fetch = max(
                                next_body_fetch, time.monotonic() + self.record_body_fetch_failure()
                            )
                        else:
                            self.finish_body_batch(batch)
                            # Successful persistence clears the global worker
                            # fault; clear its matching scheduler hold too.
                            # Source/host retry schedules remain in the DB.
                            next_body_fetch = body_admission_due
                    except Exception:
                        next_body_fetch = max(
                            next_body_fetch, time.monotonic() + self.record_body_fetch_failure()
                        )
                    body_batches.remove(batch)

                off_hours_now = pacing.off_hours()
                if was_off_hours and not off_hours_now:
                    # Back to the usual speed (04:00 New York, a release ahead, or switched off): no source keeps an
                    # off-hours wait. Failure backoffs are left as they are.
                    resumed = time.monotonic()
                    for job, (ticker, _phase) in jobs.items():
                        if failure_streak[job] == 0 and next_due[job] != float("inf"):
                            next_due[job] = min(next_due[job], resumed + self.interval_for(ticker))
                    if next_body_fetch <= body_admission_due:
                        body_admission_due = min(body_admission_due, body_admitted_at + self.body_interval)
                        next_body_fetch = body_admission_due
                if was_off_hours != off_hours_now:
                    print(json.dumps({"event": "off-hours-pacing", "offHours": off_hours_now,
                                      "reason": pacing.state()[1]}), flush=True)
                was_off_hours = off_hours_now
                if new_source_seen:
                    new_source_seen = False
                    # A newly found page has its body read at the usual pace even in off-hours (never during a failure hold).
                    if off_hours_now and next_body_fetch <= body_admission_due:
                        body_admission_due = min(body_admission_due, body_admitted_at + self.body_interval)
                        next_body_fetch = body_admission_due
                body_rows = [row for batch in body_batches for row in batch["remaining"]]
                body_rows += [row for _batch, row in body_futures.values()]
                hot = self.hot_tickers()
                if hot and time.monotonic() >= next_earnings_body:
                    # Dec 17: a just-detected release of a company whose results are due is read now, ahead of the backlog batch
                    next_earnings_body = time.monotonic() + EARNINGS_BODY_POLL_SECONDS
                    try:
                        urgent_rows = self.earnings_body_rows(hot, excluded_urls={row["url"] for row in body_rows})
                    except Exception as exc:
                        print(json.dumps({"event": "earnings-body-lane-failed", "error": type(exc).__name__}), flush=True)
                        urgent_rows = []
                    if urgent_rows:
                        polled_at = utc_now()
                        body_batches.insert(0, {
                            "cycle_started": time.monotonic(), "polled_at": polled_at, "rows": list(urgent_rows),
                            "pending": self.state.get("pendingBodies", 0), "probe_urls": set(), "probe_eligible_at": {},
                            "completed": [], "saved_outcomes": {}, "saved_at": {}, "failed": False,
                            "remaining": list(urgent_rows), "in_flight": 0, "earnings": True,
                        })
                        body_rows += urgent_rows
                        print(json.dumps({"event": "earnings-body-lane", "tickers": sorted({row["ticker"] for row in urgent_rows}),
                                          "rows": len(urgent_rows)}), flush=True)
                if time.monotonic() >= next_note_body:
                    next_note_body = time.monotonic() + NOTE_BODY_POLL_SECONDS
                    busy_hosts = {monitor.source_hostname(row["url"]) for row in body_rows}
                    tried_since = time.monotonic() - NOTE_BODY_RETRY
                    for url in [url for url, at in note_tried.items() if at < tried_since]:
                        del note_tried[url]
                    try:
                        note_rows = [row for row in self.note_body_rows(excluded_urls={row["url"] for row in body_rows} | set(note_tried))
                                     if monitor.source_hostname(row["url"]) not in busy_hosts]
                        for row in note_rows:
                            note_tried[row["url"]] = time.monotonic()
                    except Exception as exc:
                        print(json.dumps({"event": "note-body-lane-failed", "error": type(exc).__name__}), flush=True)
                        note_rows = []
                    if note_rows:
                        body_batches.insert(0, {
                            "cycle_started": time.monotonic(), "polled_at": utc_now(), "rows": list(note_rows),
                            "pending": self.state.get("pendingBodies", 0), "probe_urls": set(), "probe_eligible_at": {},
                            "completed": [], "saved_outcomes": {}, "saved_at": {}, "failed": False,
                            "remaining": list(note_rows), "in_flight": 0, "notes": True,
                        })
                        body_rows += note_rows
                        print(json.dumps({"event": "note-body-lane", "tickers": sorted({row["ticker"] for row in note_rows}),
                                          "rows": len(note_rows)}), flush=True)
                capacity = self.body_batch - len(body_rows)
                if capacity > 0 and time.monotonic() >= next_body_fetch:
                    try:
                        batch = self.begin_body_batch(
                            excluded_urls={row["url"] for row in body_rows},
                            excluded_tickers={row["ticker"] for row in body_rows
                                              if row["ticker"] not in independent_tickers},
                            excluded_hosts={monitor.source_hostname(row["url"]) for row in body_rows},
                            max_candidates=capacity,
                            # Do not fill a one-row body admission batch with a
                            # SEC body that cannot run while the other worker is
                            # already collecting the BE supplemental chain.
                            excluded_sec_tickers=(independent_tickers if self.workers == 2
                                and any(jobs[job][1] == "supplemental" for job in in_flight) else ()),
                        )
                        if batch is not None:
                            batch["remaining"] = list(batch["rows"])
                            batch["in_flight"] = 0
                            body_batches.append(batch)
                            body_rows += batch["remaining"]
                        # Cadence is admission-based: a slow previous body does
                        # not defer a newly eligible source's next selection.
                        # Across batches, queued plus running rows never exceed
                        # the existing configured body-batch allowance.
                        body_admitted_at = time.monotonic()
                        body_admission_due = body_admitted_at + self.current_body_interval()
                        next_body_fetch = body_admission_due
                    except Exception:
                        next_body_fetch = time.monotonic() + self.record_body_fetch_failure()

                # Pending bodies reserve their ticker/host before another
                # discovery starts there. Existing requests drain naturally;
                # unrelated discovery continues and host courtesy is retained.
                body_tickers = {row["ticker"] for row in body_rows
                                if row["ticker"] not in independent_tickers}
                sec_body_active = any(independent_sec_body(row) for _batch, row in body_futures.values())
                body_hosts = {monitor.source_hostname(row["url"]) for row in body_rows}
                active_hosts = set().union(*(discovery_hosts[job] for job in in_flight))
                current = time.monotonic()
                due = sorted(
                    (job for job in next_due
                     if job not in in_flight and next_due[job] <= current
                     and (jobs[job][1] == "supplemental" or jobs[job][0] not in body_tickers)
                     and not (self.workers == 2 and sec_body_active and jobs[job][1] == "supplemental")
                     and not discovery_hosts[job].intersection(body_hosts)),
                    key=lambda job: next_due[job],
                )
                while len(in_flight) + len(body_futures) < self.workers and not self.stop_event.is_set():
                    active_body_keys = {body_job_key(row) for _batch, row in body_futures.values()}
                    supplemental_active = any(jobs[job][1] == "supplemental" for job in in_flight)
                    body_choice = next(((batch, row) for batch in body_batches
                                        for row in batch["remaining"]
                                        if (row["ticker"] not in in_flight or row["ticker"] in independent_tickers)
                                        and body_job_key(row) not in active_body_keys
                                        and not (self.workers == 2 and supplemental_active and independent_sec_body(row))
                                        and monitor.source_hostname(row["url"]) not in active_hosts), None)
                    body_lane_count = sum(
                        not (self.workers == 2 and independent_sec_body(row))
                        for _batch, row in body_futures.values()
                    )
                    # With two physical workers, a slow supplemental phase may
                    # share the discovery lane while the remaining slot serves
                    # primary discovery or an already-ready body (body wins).
                    # Larger installations keep the existing reserved body lane.
                    supplemental_only = bool(in_flight) and all(
                        jobs[job][1] == "supplemental" for job in in_flight
                    )
                    eligible_due = [job for job in due if not (
                        self.workers == 2 and jobs[job][1] == "supplemental"
                        and any(independent_sec_body(row) for _batch, row in body_futures.values())
                    )]
                    can_discover = bool(eligible_due) and (
                        len(in_flight) < lane_limit
                        or (self.workers == 2 and supplemental_only)
                    )
                    # Give an idle body lane first use of the reserved slot.
                    # With one worker, alternating prevents either lane from
                    # consuming every newly free slot indefinitely.
                    choose_body = body_choice is not None and body_lane_count < lane_limit and (
                        not can_discover or (self.workers > 1 and not body_lane_count)
                        or (self.workers == 1 and last_lane == "discovery")
                    )
                    if choose_body:
                        batch, body_row = body_choice
                        future = pool.submit(self.collect_body_timed, body_row)
                        body_futures[future] = (batch, body_row)
                        batch["remaining"].remove(body_row)
                        batch["in_flight"] += 1
                        last_lane = "body"
                    elif can_discover:
                        job = eligible_due[0]
                        due.remove(job)
                        ticker, phase = jobs[job]
                        started, started_at = time.monotonic(), utc_now()
                        args = (ticker, discovery_caches[ticker])
                        if phase is not None:
                            args += (phase,)
                        future = pool.submit(self.collect_discovery_timed, *args)
                        in_flight[job] = (future, started, started_at)
                        active_hosts.update(discovery_hosts[job])
                        last_lane = "discovery"
                    else:
                        break
                flush_discovery_metrics()
                # Short interruptible waits bound completion/publication latency
                # and stop responsiveness, independent of network timeouts.
                self.stop_event.wait(0.05)
        finally:
            # Running requests cannot be forcibly interrupted, but they perform
            # no DB writes. Do not let shutdown wait for a slow publisher. On a
            # recoverable loop failure drain before supervised restart, avoiding
            # overlapping same-ticker requests across executor generations.
            try:
                flush_discovery_metrics(force=True)
            finally:
                pool.shutdown(wait=not self.stop_event.is_set(), cancel_futures=True)


# The encoded bytes of the shared /news result, by gzip or not: (the result object, its bytes). Replaced when a new result is sent.
SHARED_NEWS_BYTES = {}


class Handler(BaseHTTPRequestHandler):
    server_version = "TechPhaseMonitor/1.0"

    @property
    def app(self):
        return self.server.app

    def shared_news_payload(self, value):
        """True for the one /news result every visitor shares (App.public_news keeps it unchanged until the next computation).
        Launch load (Dec 16): encoding and compressing the ~300 KB feed took a few milliseconds per request under the one interpreter
        lock; it is now done once per computation (SHARED_NEWS_BYTES) and every other request sends the same bytes."""
        cache = getattr(getattr(self, "app", None), "news_cache", None)
        return isinstance(value, dict) and isinstance(cache, dict) and any(entry and entry[3] is value for entry in list(cache.values()))

    def send_json(self, status, value):
        compressed = "gzip" in self.headers.get("Accept-Encoding", "").lower()
        shared = self.shared_news_payload(value)
        hit = SHARED_NEWS_BYTES.get(compressed) if shared else None
        if hit is not None and hit[0] is value:
            payload = hit[1]
        else:
            payload = json.dumps(value, ensure_ascii=False, separators=(",", ":")).encode()
            if compressed:
                payload = gzip.compress(payload, compresslevel=5)
            if shared:
                SHARED_NEWS_BYTES[compressed] = (value, payload)
        self.send_response(status)
        self.send_header("Content-Type", "application/json; charset=utf-8")
        if compressed:
            self.send_header("Content-Encoding", "gzip")
            self.send_header("Vary", "Accept-Encoding")
        self.send_header("Content-Length", str(len(payload)))
        self.send_header("Cache-Control", "no-store")
        self.send_header("X-Content-Type-Options", "nosniff")
        self.end_headers()
        self.wfile.write(payload)

    def send_text(self, status, message):
        """A short plain-text reply: the phone shortcut shows it as it is."""
        payload = message.encode()
        self.send_response(status)
        self.send_header("Content-Type", "text/plain; charset=utf-8")
        self.send_header("Content-Length", str(len(payload)))
        self.send_header("Cache-Control", "no-store")
        self.send_header("X-Content-Type-Options", "nosniff")
        self.send_header("Connection", "close")
        self.end_headers()
        self.wfile.write(payload)
        self.close_connection = True

    def inbox_upload(self):
        """The owner's phone shortcut posts a voice memo here. It signs in with the inbox key, not a login."""
        try:
            length = int(self.headers.get("Content-Length", "0"))
        except ValueError:
            length = 0
        # Behind the platform proxy the last address is the one it saw; earlier ones can be made up by the sender.
        sender = self.headers.get("X-Forwarded-For", "").split(",")[-1].strip() or self.client_address[0]
        try:
            with voice_inbox.connect(self.app.db_path) as db:
                status, message, _ = voice_inbox.receive(db, self.rfile, length, self.headers.get("Content-Type", ""), self.headers.get("Authorization", ""), sender)
            self.send_text(status, message)
        except Exception as error:
            print(f"voice-inbox-error {type(error).__name__}", flush=True)
            self.send_text(500, "受信箱でエラーが起きました。")

    def inbox_two_step(self, path):
        """The shortcut's two small requests around the file itself, which goes straight to the private bucket."""
        try:
            length = int(self.headers.get("Content-Length", "0"))
        except ValueError:
            length = 0
        if 0 < length <= 65536:
            self.rfile.read(length)  # the shortcut may send an empty form; it is not used
        sender = self.headers.get("X-Forwarded-For", "").split(",")[-1].strip() or self.client_address[0]
        try:
            with voice_inbox.connect(self.app.db_path) as db:
                if path == "/inbox/start":
                    status, message = voice_inbox.start(db, self.headers.get("Authorization", ""), sender)
                else:
                    status, message, _ = voice_inbox.finish(db, self.headers.get("Authorization", ""), sender)
            self.send_text(status, message)
        except Exception as error:
            print(f"voice-inbox-error {type(error).__name__}", flush=True)
            self.send_text(500, "受信箱でエラーが起きました。")

    def authorized(self):
        # A dedicated news reader must never inherit legacy token-free access.
        reader = os.environ.get("RESOLUTE_NEWS_READ_TOKEN", "")
        if reader and hmac.compare_digest(self.headers.get("Authorization", ""), "Bearer " + reader):
            return False
        token = os.environ.get("RESEARCH_API_TOKEN")
        if not token:
            return True
        supplied = self.headers.get("Authorization", "")
        return hmac.compare_digest(supplied, "Bearer " + token)

    def news_pipeline_state(self, feed=False):
        try:
            # Aggregate only: stage counts and acquisition-to-publication timing.
            state = pipeline_status.summary(pipeline_status.collect(self.app.db_path))
        except Exception:
            state = {"error": "pipeline-status-unavailable"}
        try:
            state["modelBudget"] = pipeline_status.model_budget(self.app.db_path)
        except Exception:
            state["modelBudget"] = {"error": "model-budget-unavailable"}
        state["newsTiming"] = self.app.news_timing()
        state["recentSummaryRejections"] = pipeline_status.recent_rejections()
        try:
            state["officialResearch"] = pipeline_status.research_failures(self.app.db_path)
        except Exception:
            state["officialResearch"] = {"error": "official-research-status-unavailable"}
        try:
            with deep_analysis.connect(self.app.db_path) as db:
                state["deepAnalysis"] = deep_analysis.diagnostics(db)
        except Exception:
            state["deepAnalysis"] = {"error": "deep-analysis-unavailable"}
        try:
            state["pulseTitles"] = pipeline_status.pulse_titles_status(self.app.db_path)
        except Exception:
            state["pulseTitles"] = {"error": "pulse-titles-unavailable"}
        try:
            # Dec 1: each translation lane's 24-hour failure rate, and since when it has been over 5% (translation_health).
            with headline_translation.connect(self.app.db_path) as db:
                state["translationFailureRate"] = translation_health.status(db)
        except Exception:
            state["translationFailureRate"] = {"error": "translation-failure-rate-unavailable"}
        try:
            # Dec 18 (owner: 「更新されないのが1番問題」): whether a Research Note article was accepted in the last 24 hours while announcements wait.
            with headline_translation.connect(self.app.db_path) as db:
                state["researchNoteFreshness"] = research_note_article.freshness_status(db)
        except Exception:
            state["researchNoteFreshness"] = {"error": "research-note-freshness-unavailable"}
        if feed:  # Only the dedicated news health read; /health is probed often.
            try:
                payload = self.app.public_news(max_age=120)
                state["publicFeed"] = pipeline_status.feed_summary(payload, pending_skips=general_source_news.PENDING_SKIPS)
            except Exception:
                payload = {}
                state["publicFeed"] = {"error": "public-feed-unavailable"}
            try:
                with company_wire.connect(self.app.db_path) as wire_db:
                    state["companyWire"] = company_wire.status(wire_db, dict(self.app.company_wire_errors))
            except Exception:
                state["companyWire"] = {"error": "company-wire-unavailable"}
            try:
                state["companyDelivery"] = pipeline_status.company_delivery(self.app.db_path, payload)
            except Exception:
                state["companyDelivery"] = {"error": "company-delivery-unavailable"}
        return state

    def member_authorized(self):
        # Member data (watchlists, questions, push devices) is never served without the server token: unlike authorized(), an
        # unset RESEARCH_API_TOKEN refuses the request instead of opening the path (privacy audit, Dec 7).
        return bool(os.environ.get("RESEARCH_API_TOKEN")) and self.authorized()

    def health_authorized(self, path):
        """/health, /readyz and /health/news (owner, Dec 7): the monitor's operating detail (lanes, issues, counts, timings) is no longer
        public. They answer with the site's server token (RESEARCH_API_TOKEN, the scheme of every other server read) or the daily cron's
        report token (RESEARCH_CRON_REPORT_TOKEN, which the cron container already holds for its reports; read-only here). An unset token
        never opens them. Railway's healthcheck uses /livez, which stays open and says nothing but that the process answers.
        RESEARCH_HEALTH_ALLOW_ANONYMOUS=true keeps anonymous reads working for a deploy transition; every anonymous read is logged
        (path and a shortened user agent only) so a remaining anonymous reader can be found."""
        if self.member_authorized() or cron_report.token_ok(self.headers.get("Authorization", "")):
            return True
        allowed = os.environ.get("RESEARCH_HEALTH_ALLOW_ANONYMOUS", "").strip().lower() == "true"
        agent = re.sub(r"[^A-Za-z0-9._/;() -]", "?", self.headers.get("User-Agent", "") or "-")[:60]
        print(f"health-anonymous path={path} served={'yes' if allowed else 'no'} ua={agent}", flush=True)
        return allowed

    def editor_authorized(self):
        token = os.environ.get("RESEARCH_EDITOR_TOKEN")
        if not token:
            return False
        supplied = self.headers.get("Authorization", "")
        return hmac.compare_digest(supplied, "Bearer " + token)

    def push_action(self, path, payload):
        db = web_push.connect(self.app.db_path)
        try:
            with db:
                if path in {"/push/member/preferences", "/push/member/save-preferences"}:
                    return web_push.member_preferences(db, payload, save=path.endswith('/save-preferences'))
                if path == "/push/member/register":
                    return web_push.register_member(db, payload, set(self.app.tickers) | signals.X_EXTRA_TICKERS)
                if path == "/push/member/revoke":
                    return web_push.revoke_member(db, payload)
                if path.startswith("/push/member/"):
                    return web_push.member_action(db, payload, path.rsplit("/", 1)[1])
                if path == "/push/status":
                    return web_push.device_status(db, payload)
                if path == "/push/test":
                    return web_push.test_notification(db, payload)
                if path == "/push/remove":
                    return web_push.remove(db, payload)
                return web_push.register(db, payload, set(self.app.tickers) | signals.X_EXTRA_TICKERS)
        finally:
            db.close()

    def read_json(self, max_bytes=64 * 1024):
        try:
            length = int(self.headers.get("Content-Length", "0"))
        except ValueError as exc:
            raise ValueError("invalid-content-length") from exc
        if not 1 <= length <= max_bytes:
            raise ValueError("invalid-request-size")
        try:
            value = json.loads(self.rfile.read(length))
        except (UnicodeDecodeError, json.JSONDecodeError) as exc:
            raise ValueError("invalid-json") from exc
        if not isinstance(value, dict):
            raise ValueError("invalid-json-object")
        return value

    def do_GET(self):
        parsed = urlsplit(self.path)
        path = parsed.path
        if path == "/internal/resolute/news":
            token = os.environ.get("RESOLUTE_NEWS_READ_TOKEN", "")
            privileged = [os.environ.get(key, "") for key in ("RESEARCH_API_TOKEN", "RESEARCH_EDITOR_TOKEN")]
            if len(token) < 32 or token in privileged or not hmac.compare_digest(self.headers.get("Authorization", ""), "Bearer " + token):
                self.send_json(401, {"ok": False, "error": "unauthorized"})
                return
            if parsed.query:
                self.send_json(400, {"ok": False, "error": "invalid-query"})
                return
            try:
                self.send_json(200, self.app.public_news())
            except Exception:
                self.send_json(503, {"ok": False, "error": "news-unavailable"})
            return
        if path == "/watch-earnings":
            if not os.environ.get("RESEARCH_API_TOKEN") or not self.authorized():
                self.send_json(401, {"ok": False})
                return
            try:
                self.send_json(200, watch_earnings.feed(self.app.db_path))
            except Exception:
                self.send_json(503, {"ok": False, "error": "watch-earnings-unavailable"})
            return
        if path == "/value-check/values":
            # The Stock Comparison's valuation list (every comparable company), served apart from Treasure Hunt's ranking so the ranking keeps
            # the size the site in production accepts (reviewer, Nov 26). Only the site's server, which checks PRO membership.
            if not os.environ.get("RESEARCH_API_TOKEN") or not self.authorized():
                self.send_json(401, {"ok": False})
                return
            try:
                db = value_check.connect(self.app.value_check_path())
                try:
                    payload = value_check.values_payload(db)
                finally:
                    db.close()
                self.send_json(200 if payload.get("ok") else 503, payload)
            except Exception:
                self.send_json(503, {"ok": False, "error": "value-check-unavailable"})
            return
        if path == "/value-check":
            # 割安判別ツール: served only to the site's server, which checks PRO membership (the same for every member).
            if not os.environ.get("RESEARCH_API_TOKEN") or not self.authorized():
                self.send_json(401, {"ok": False})
                return
            try:
                db = value_check.connect(self.app.value_check_path())
                try:
                    payload = value_check.public_payload(db)
                finally:
                    db.close()
                self.send_json(200 if payload.get("ok") else 503, payload)
            except Exception:
                self.send_json(503, {"ok": False, "error": "value-check-unavailable"})
            return
        if path == "/ownership":
            # クジラの足あと: served only to the site's server, which checks PRO membership (per-ticker totals; the same for every member).
            if not os.environ.get("RESEARCH_API_TOKEN") or not self.authorized():
                self.send_json(401, {"ok": False})
                return
            try:
                db = ownership_data.connect(self.app.ownership_path())
                try:
                    payload = ownership_data.public_payload(db)
                finally:
                    db.close()
                self.send_json(200 if payload.get("ok") else 503, payload)
            except Exception:
                self.send_json(503, {"ok": False, "error": "ownership-unavailable"})
            return
        if path == "/push/send-log":
            # Nov 16: the last sends for the owner's panel (the website allows owner accounts only): a short device hash, the push
            # service's host, its HTTP status and whether the device is still registered. Never an endpoint, a key or a member.
            if not self.member_authorized():
                self.send_json(401, {"ok": False})
                return
            try:
                with web_push.connect(self.app.db_path) as db:
                    self.send_json(200, {"ok": True, "items": web_push.send_log(db)})
            except Exception:
                self.send_json(503, {"ok": False})
            return
        if path == "/push/config":
            if not self.authorized():
                self.send_json(401, {"ok": False})
                return
            self.send_json(200, {"ok": True, **web_push.configuration(),
                                # ウォッチリストの価格通知 is delivered (PRICE_ALERT_PUSH_ENABLED): the site says so only then (Nov 21).
                                "priceAlerts": price_alerts.enabled(),
                                "tickers": sorted(set(self.app.tickers) | signals.X_EXTRA_TICKERS)})
            return
        if path == "/livez":
            self.send_json(200, {"ok": True, "status": "alive"})
            return
        if path in HEALTH_PATHS and not self.health_authorized(path):
            self.send_json(401, {"ok": False, "error": "unauthorized"})
            return
        if path == "/health/news":
            # The news part of /health on its own: counts, codes and timings only.
            self.send_json(200, self.news_pipeline_state(feed=True))
            return
        if path in {"/health", "/readyz"}:
            state = self.app.health_state()
            if path == "/health":
                state["newsPipeline"] = self.news_pipeline_state()
            self.send_json(200 if path == "/health" or state["ready"] else 503, state)
            return
        if path == "/admin/pipeline":
            # Per-article stages (ids, stages, failure codes, clocks; no titles,
            # URLs or bodies), behind the existing editor token.
            if not self.editor_authorized():
                self.send_json(401, {"ok": False, "error": "unauthorized"})
                return
            try:
                articles = pipeline_status.collect(self.app.db_path)
                self.send_json(200, {"ok": True, "summary": pipeline_status.summary(articles), "articles": articles})
            except Exception:
                self.send_json(503, {"ok": False, "error": "pipeline-status-unavailable"})
            return
        if path == "/weekly/issues":
            if not self.authorized():
                self.send_json(401, {"ok": False, "error": "unauthorized"})
                return
            try:
                query = parse_qs(parsed.query)
                number = int(query["number"][0]) if "number" in query else None
                before = int(query["before"][0]) if "before" in query else None
                with weekly_issues.connect(self.app.db_path) as db:
                    result = weekly_issues.member_issues(db, number, int(query.get("limit", ["6"])[0]), before)
                self.send_json(200, {"ok": True, **result})
            except (TypeError, ValueError) as exc:
                self.send_json(400, {"ok": False, "error": str(exc)})
            except Exception:
                self.send_json(503, {"ok": False, "error": "weekly-unavailable"})
            return
        if path == "/admin/event-results":
            if not self.editor_authorized():
                self.send_json(401, {"ok": False, "error": "unauthorized"})
                return
            try:
                with event_results.connect(self.app.db_path) as db:
                    self.send_json(200, {"ok": True, **event_results.owner_view(db)})
            except Exception:
                self.send_json(503, {"ok": False, "error": "event-results-unavailable"})
            return
        if path == "/admin/weekly":
            if not self.editor_authorized():
                self.send_json(401, {"ok": False, "error": "unauthorized"})
                return
            try:
                with weekly_issues.connect(self.app.db_path) as db:
                    self.send_json(200, {"ok": True, **weekly_issues.owner_view(db), "generation": weekly_generator.status()})
            except Exception:
                self.send_json(503, {"ok": False, "error": "weekly-unavailable"})
            return
        if path in {"/admin/inbox/items", "/admin/inbox/file", "/admin/inbox/key"}:
            if not self.editor_authorized():
                self.send_json(401, {"ok": False, "error": "unauthorized"})
                return
            try:
                with voice_inbox.connect(self.app.db_path) as db:
                    if path == "/admin/inbox/items":
                        result = voice_inbox.items(db)
                    elif path == "/admin/inbox/key":
                        result = voice_inbox.key_status(db)
                    else:
                        result = voice_inbox.file_link(db, parse_qs(parsed.query).get("id", [""])[0])
                self.send_json(200, {"ok": True, **result})
            except voice_inbox.StorageError as error:
                print(f"voice-inbox-link-failed reason={error.reason}", flush=True)
                self.send_json(503, {"ok": False, "error": error.reason})
            except ValueError as exc:
                self.send_json(404 if str(exc) == "inbox-not-found" else 400, {"ok": False, "error": str(exc)})
            except Exception:
                self.send_json(503, {"ok": False, "error": "inbox-unavailable"})
            return
        if path in {"/admin/briefs", "/admin/annual-briefs", "/admin/signals", "/admin/news", "/admin/posts", "/admin/questions", "/admin/official-research"}:
            if not self.editor_authorized():
                self.send_json(401, {"ok": False, "error": "unauthorized"})
                return
            try:
                query = parse_qs(parsed.query, keep_blank_values=True)
                if any(key in query for key in ("retainedSourceId", "retainedUrl")):
                    keys = ("retainedSourceId", "retainedUrl", "expectedSourceSha")
                    if (path != "/admin/official-research" or set(query) != set(keys)
                            or any(len(query.get(key, [])) != 1 for key in keys)):
                        raise ValueError("invalid-retained-selector")
                    values = retained_source_detail.selector(*(query[key][0] for key in keys))
                    detail = self.app.retained_source_detail(*values)
                    self.send_json(200 if detail else 404, {"ok": bool(detail),
                                   **({"detail": detail} if detail else {"error": "source-not-found"})})
                    return
                if "eventId" in query:
                    if path not in {"/admin/signals", "/admin/official-research"} or len(query["eventId"]) != 1:
                        raise ValueError("invalid-event-id")
                    if path == "/admin/official-research":
                        hashes = []
                        for key in ("expectedSourceSha", "expectedBodySha"):
                            values = query.get(key, [])
                            if len(values) != 1:
                                raise ValueError("invalid-revision-hash")
                            hashes.append(official_research_detail.revision_hash(values[0]))
                        detail = self.app.official_research_detail(query["eventId"][0], *hashes)
                    else:
                        if any(key in query for key in ("expectedSourceSha", "expectedBodySha")):
                            raise ValueError("invalid-request")
                        detail = self.app.signal_source_detail(query["eventId"][0])
                    self.send_json(200 if detail else 404, {"ok": bool(detail),
                                   **({"detail": detail} if detail else {"error": "source-not-found"})})
                    return
                if any(key in query for key in ("expectedSourceSha", "expectedBodySha")):
                    raise ValueError("invalid-request")
                limit = int(parse_qs(parsed.query).get("limit", ["20"])[0])
                view = parse_qs(parsed.query).get("view", ["pending" if path == "/admin/official-research" else "all"])[0]
                cursors = {}
                for parameter, argument in (("beforeEventId", "before_event_id"), ("terminalBeforeEventId", "terminal_before_event_id")):
                    if parameter not in query:
                        continue
                    values = query[parameter]
                    if (path != "/admin/official-research" or len(values) != 1
                            or not re.fullmatch(r"[1-9][0-9]{0,15}", values[0])
                            or int(values[0]) > official_research_diagnostics.MAX_EVENT_ID):
                        raise ValueError("invalid-cursor")
                    cursors[argument] = int(values[0])
                queue = (self.app.official_research_queue(limit, view, **cursors) if path == "/admin/official-research" else
                         self.app.question_queue(view, limit) if path == "/admin/questions" else
                         self.app.posts_queue(limit, offset=int(parse_qs(parsed.query).get("offset", ["0"])[0])) if path == "/admin/posts" else
                         self.app.stock_news_queue(limit) if path == "/admin/news" else
                         self.app.signal_queue(limit, view, parse_qs(parsed.query).get("ticker", [None])[0])
                         if path == "/admin/signals" else
                         self.app.annual_editorial_queue(limit, view) if path == "/admin/annual-briefs"
                         else self.app.editorial_queue(
                             limit, view
                         ))
                self.send_json(200, {"ok": True, **queue})
            except (TypeError, ValueError):
                self.send_json(400, {"ok": False, "error": "invalid-request"})
            except Exception:
                self.send_json(503, {"ok": False, "error": "editorial-queue-unavailable"})
            return
        if path == "/annual-brief":
            if not self.authorized():
                self.send_json(401, {"ok": False, "error": "unauthorized"})
                return
            query = parse_qs(parsed.query)
            try:
                brief = self.app.public_annual_brief(
                    query.get("ticker", [""])[0], query.get("accession", [""])[0],
                    query.get("sha256", [""])[0],
                )
                self.send_json(200, {"ok": True, "brief": brief,
                                     "status": "approved" if brief else "pending"})
            except ValueError as exc:
                self.send_json(400, {"ok": False, "error": str(exc)})
            except Exception:
                self.send_json(503, {"ok": False, "error": "annual-brief-unavailable"})
            return
        if path == "/member/erasure-requests":
            # Nov 20 (owner-approved): the member-erasure job reads the members whose Postgres steps are still pending.
            if not os.environ.get("RESEARCH_API_TOKEN") or not self.authorized():
                self.send_json(401, {"ok": False})
                return
            if not member_data_retention.erasure_enabled():
                self.send_json(503, {"ok": False, "error": "disabled"})
                return
            try:
                db = sqlite3.connect(self.app.db_path, timeout=20)
                try:
                    result = member_data_retention.pending_requests(db)
                finally:
                    db.close()
                self.send_json(200, {"ok": True, "requests": result})
            except Exception:
                self.send_json(503, {"ok": False})
            return
        if path == "/saved-research":
            if not os.environ.get("RESEARCH_API_TOKEN") or not self.authorized():
                self.send_json(401, {"ok": False})
                return
            try:
                with saved_research.connect(self.app.db_path) as db:
                    result = saved_research.read(db, self.headers.get("X-Saved-Research-Owner", ""))
                self.send_json(200, {"ok": True, **result})
            except ValueError:
                self.send_json(400, {"ok": False})
            except Exception:
                self.send_json(503, {"ok": False})
            return
        if path == "/favorite-lists":
            if not self.member_authorized():
                self.send_json(401, {"ok": False, "error": "unauthorized"})
                return
            try:
                with favorite_lists.connect(self.app.db_path) as db:
                    result = favorite_lists.read(db, self.headers.get("X-Favorites-Owner", ""))
                self.send_json(200, {"ok": True, **result})
            except ValueError as exc:
                self.send_json(400, {"ok": False, "error": str(exc)})
            except Exception:
                self.send_json(503, {"ok": False, "error": "favorites-unavailable"})
            return
        if path == "/desk-reactions":
            if not os.environ.get("RESEARCH_API_TOKEN") or not self.authorized():
                self.send_json(401, {"ok": False})
                return
            try:
                import desk_reactions
                with desk_reactions.connect(self.app.db_path) as db:
                    result = desk_reactions.read(db, self.headers.get("X-Reaction-Owner", ""), parse_qs(parsed.query).get("postId", [""])[0])
                self.send_json(200, {"ok": True, **result})
            except ValueError as exc:
                self.send_json(400, {"ok": False, "error": str(exc)})
            except Exception:
                self.send_json(503, {"ok": False})
            return
        if path == "/questions":
            if not self.member_authorized():
                self.send_json(401, {"ok": False, "error": "unauthorized"})
                return
            try:
                owner_key =self.headers.get("X-Question-Owner", "")
                limit = int(parse_qs(parsed.query).get("limit", ["20"])[0])
                self.send_json(200, {"ok": True, **self.app.member_questions(owner_key, limit, self.headers.get("X-Question-Audience") == "pro-board", int(parse_qs(parsed.query).get("page", ["1"])[0]), self.headers.get("X-Question-Owner-View") == "1")})
            except (TypeError, ValueError) as exc:
                self.send_json(400, {"ok": False, "error": str(exc)})
            except Exception:
                self.send_json(503, {"ok": False, "error": "question-list-unavailable"})
            return
        if path == "/company-dives":
            # Nov 26 (owner): earnings deep dives built for a new quarter, without any model call (earnings_dive_generate.py: MU's
            # template over the parsed figures and the release's existing deep analysis), that passed every check. Same token as
            # /earnings-results; read only.
            if not self.authorized():
                self.send_json(401, {"ok": False, "error": "unauthorized"})
                return
            try:
                db = earnings_history.connect_read_only(self.app.db_path)
                try:
                    dives = earnings_dive_generate.published(db)
                finally:
                    db.close()
                self.send_json(200, {"ok": True, "dives": dives})
            except Exception:
                self.send_json(503, {"ok": False, "error": "company-dives-unavailable"})
            return
        if path == "/research-notes":
            # Dec 8 (owner: 「いろいろな記事から選べるぐらいにして」): every Research Note article that passed its checks, newest
            # announcement first, each with its announcement's details, so the app offers it after it leaves the news feed. Same token as
            # /news; read only.
            if not self.authorized():
                self.send_json(401, {"ok": False, "error": "unauthorized"})
                return
            try:
                db = earnings_history.connect_read_only(self.app.db_path)
                try:
                    notes = research_note_article.public_view(db)
                    # Dec 19: earnings articles are no longer offered; the ones written before stay readable from a member's saved list.
                    saved_only = research_note_article.saved_only_view(db)
                finally:
                    db.close()
                self.send_json(200, {"ok": True, "notes": notes, "savedOnly": saved_only})
            except Exception:
                self.send_json(503, {"ok": False, "error": "research-notes-unavailable"})
            return
        if path == "/economic-history":
            # Dec 15: FRED's earlier releases of the indicators for the calendar's bars, read here because FRED did not answer the
            # site's Vercel functions in time (fred_history.py). Same token as /news; no database.
            if not self.authorized():
                self.send_json(401, {"ok": False, "error": "unauthorized"})
                return
            try:
                self.send_json(200, fred_history.HISTORY.answer())
            except Exception:
                self.send_json(503, {"ok": False, "error": "economic-history-unavailable"})
            return
        if path == "/economic-results":
            # Nov 28: every stored economic indicator result for the calendar, not only the news feed's newest 20 (and BLS/BEA ones
            # beyond its seven days). Same token as /news; read only.
            if not self.authorized():
                self.send_json(401, {"ok": False, "error": "unauthorized"})
                return
            try:
                with event_results.connect(self.app.db_path) as db:
                    self.send_json(200, economic_archive.answer(db))
            except Exception:
                self.send_json(503, {"ok": False, "error": "economic-results-unavailable"})
            return
        if path == "/earnings-results":
            # Nov 18 (owner): the calendar's results view reads every stored result of a month, not only the news feed's last
            # seven days. Same token as /news; a bounded, validated range; read only.
            if not self.authorized():
                self.send_json(401, {"ok": False, "error": "unauthorized"})
                return
            try:
                earnings_history.parse_range(parse_qs(parsed.query))
            except ValueError:
                self.send_json(400, {"ok": False, "error": "invalid-range"})
                return
            try:
                self.send_json(200, earnings_history.answer(self.app.db_path, parse_qs(parsed.query)))
            except Exception:
                self.send_json(503, {"ok": False, "error": "earnings-results-unavailable"})
            return
        # Production audit, Nov 30: "/deep-analyses" was missing from this list since the endpoint was added (Oct 11), so every request
        # was answered 404 before reaching its handler below and PRO members never saw 決算の深掘り分析.
        if path not in {"/snapshot", "/live", "/price-targets", "/news", "/posts", "/company-wire", "/deep-analysis-drafts", "/deep-analyses"}:
            self.send_json(404, {"ok": False, "error": "not-found"})
            return
        if not self.authorized():
            self.send_json(401, {"ok": False, "error": "unauthorized"})
            return
        try:
            if path == "/posts":
                self.send_json(200, {"ok": True, **self.app.posts_queue(published=True, post_id=parse_qs(parsed.query).get("id", [None])[0])})
                return
            if path == "/news":
                if parse_qs(parsed.query).get("originalPreview") == ["1"]:
                    # The additive preview capability is always authenticated,
                    # even where legacy /news permits a token-free local read.
                    if not os.environ.get("RESEARCH_API_TOKEN", "").strip():
                        self.send_json(401, {"ok": False, "error": "unauthorized"})
                        return
                    self.send_json(200, self.app.public_news(original_preview=True))
                else:
                    self.send_json(200, self.app.public_news())
                return
            if path == "/company-wire":
                self.send_json(200, self.app.company_wire_feed())
                return
            if path == "/price-targets":
                self.send_json(200, self.app.public_price_targets())
                return
            if path in ("/deep-analyses", "/deep-analysis-drafts"):
                # Served only to the site's server, which checks PRO membership (the drafts: the owner accounts only).
                if not os.environ.get("RESEARCH_API_TOKEN", "").strip():
                    self.send_json(401, {"ok": False, "error": "unauthorized"})
                    return
                try:
                    read = self.app.deep_analyses if path == "/deep-analyses" else self.app.deep_analysis_drafts
                    answer = read(parse_qs(parsed.query))
                except ValueError as exc:
                    self.send_json(400, {"ok": False, "error": str(exc)})
                    return
                self.send_json(200, answer)
                return
            if path == "/snapshot":
                self.send_json(200, self.app.public_snapshot())
            else:
                view = parse_qs(parsed.query).get("view", [None])[0]
                self.send_json(200, self.app.live_payload(view="freshness") if view == "freshness" else self.app.live_payload())
        except Exception as exc:
            if path == "/news":
                log_publication_failure("public-news-unavailable", exc)
            self.send_json(503, {"ok": False, "error": "snapshot-unavailable"})

    def do_POST(self):
        reader = os.environ.get("RESOLUTE_NEWS_READ_TOKEN", "")
        if reader and hmac.compare_digest(self.headers.get("Authorization", ""), "Bearer " + reader):
            self.send_json(403, {"ok": False, "error": "read-only"})
            return
        path = urlsplit(self.path).path
        if path == "/value-check/want":
            # The site's server: companies a member compared without a valuation figure go first in compare_values (order only, no call).
            if not os.environ.get("RESEARCH_API_TOKEN") or not self.authorized():
                self.send_json(401, {"ok": False})
                return
            try:
                payload = self.read_json(4096)
                tickers = payload.get("tickers") if isinstance(payload, dict) else None
                compare_values.want(tickers[:10] if isinstance(tickers, list) else [])
            except Exception:
                self.send_json(400, {"ok": False})
                return
            self.send_json(200, {"ok": True})
            return
        if path == "/twelve/lease":
            # The website's instances ask here for each Twelve Data call's credits (twelve_allocator.py): the site's server token, or
            # RESOLUTE's own lease token for its jobs' tiers only (closes, splits, thermometer; lib/resolute/twelve-lease.ts).
            resolute = twelve_allocator.resolute_token_ok(self.headers.get("Authorization", ""))
            if not resolute and (not os.environ.get("RESEARCH_API_TOKEN") or not self.authorized()):
                self.send_json(401, {"ok": False})
                return
            allocator = twelve_allocator.installed()
            if allocator is None:
                self.send_json(503, {"ok": False, "error": "allocator-off"})
                return
            try:
                payload = self.read_json(1024)
                if resolute and payload.get("tier") not in twelve_allocator.RESOLUTE_TIERS:
                    raise ValueError("tier")
                decision = allocator.decide(payload.get("cost"), payload.get("tier"), payload.get("caller"))
            except Exception:
                self.send_json(400, {"ok": False})
                return
            # "meter-unknown": nothing granted, and the caller learns the minute could not be judged (the site shows its last copies;
            # RESOLUTE's alerts keep their own pace).
            self.send_json(200, {"ok": True, "granted": decision == "granted", **({"reason": "meter-unknown"} if decision == "meter-unknown" else {})})
            return
        if path in ("/logos/wanted", "/logos/wanted/list"):
            # Stocks opened from the stock search without a logo tile (logo_requests.py): the site adds one, the daily logo batch
            # (scripts/logos/daily_logos.mts) reads the list. The site's server token only.
            if not os.environ.get("RESEARCH_API_TOKEN") or not self.authorized():
                self.send_json(401, {"ok": False})
                return
            try:
                payload = self.read_json(4096)
                db = logo_requests.connect(logo_requests.path_for(self.app.db_path))
                try:
                    if path.endswith("/list"):
                        self.send_json(200, {"ok": True, "tickers": logo_requests.listed(db)})
                    else:
                        self.send_json(200, {"ok": True, "recorded": logo_requests.want(db, payload)})
                finally:
                    db.close()
            except ValueError as exc:
                self.send_json(400, {"ok": False, "error": str(exc)[:40]})
            except Exception as exc:
                print(json.dumps({"event": "logo-requests-failed", "error": type(exc).__name__}), flush=True)
                self.send_json(503, {"ok": False})
            return
        if path in ("/twelve/copies/get", "/twelve/copies/put"):
            # Durable copies of the site's costly Twelve Data answers (twelve_copies.py): the runtime cache loses them within hours.
            # The site's server token only.
            if not os.environ.get("RESEARCH_API_TOKEN") or not self.authorized():
                self.send_json(401, {"ok": False})
                return
            try:
                payload = self.read_json(64 * 1024)
                db = twelve_copies.connect(twelve_copies.path_for(self.app.db_path))
                try:
                    if path.endswith("/put"):
                        self.send_json(200, {"ok": True, "stored": twelve_copies.put(db, payload)})
                    else:
                        self.send_json(200, {"ok": True, "copies": twelve_copies.get(db, payload)})
                finally:
                    db.close()
            except ValueError as exc:
                self.send_json(400, {"ok": False, "error": str(exc)[:40]})
            except Exception as exc:
                print(json.dumps({"event": "twelve-copies-failed", "error": type(exc).__name__}), flush=True)
                self.send_json(503, {"ok": False})
            return
        if path == "/internal/resolute/push":
            # Nov 17 (owner): RESOLUTE's sender asks for its ③/④ notice to reach the member's phones (web_push.resolute_push). Its own
            # token only; RESOLUTE has already checked the member's rights and settings in its database. Counts only in the answer.
            if not web_push.resolute_token_ok(self.headers.get("Authorization", "")):
                self.send_json(401, {"ok": False, "error": "unauthorized"})
                return
            if not web_push.configuration()["enabled"]:
                self.send_json(503, {"ok": False, "error": "disabled"})
                return
            try:
                payload = self.read_json(4096)
                db = web_push.connect(self.app.db_path)
                try:
                    result = web_push.resolute_push(db, payload)
                finally:
                    db.close()
                self.send_json(200, {"ok": True, **result})
            except ValueError as exc:
                self.send_json(400, {"ok": False, "error": web_push.refusal_reason(exc)})
            except Exception as exc:
                print(json.dumps({"event": "resolute-push-failed", "error": type(exc).__name__}), flush=True)
                self.send_json(503, {"ok": False})
            return
        if path == "/internal/cron-report":
            # Nov 23 (owner): daily cron checks report here instead of crashing; the incident alerts reach the owner once.
            if not cron_report.server_enabled():
                self.send_json(404, {"ok": False, "error": "not-found"})
                return
            header = self.headers.get("Authorization", "")
            billing_only = not cron_report.token_ok(header)
            if billing_only and not cron_report.billing_token_ok(header):
                self.send_json(401, {"ok": False, "error": "unauthorized"})
                return
            try:
                payload = self.read_json(2048)
                if billing_only and not (isinstance(payload, dict) and payload.get("job") in billing_alert.JOBS):
                    self.send_json(401, {"ok": False, "error": "unauthorized"})
                    return
                with self.app.db_lock, monitor.connect(self.app.db_path) as db:
                    transition = cron_report.record(db, payload, monitor)
                self.send_json(200, {"ok": True, "transition": transition})
            except ValueError:
                self.send_json(400, {"ok": False, "error": "invalid-report"})
            except Exception as exc:
                print(json.dumps({"event": "cron-report-failed", "error": type(exc).__name__}), flush=True)
                self.send_json(503, {"ok": False})
            return
        if path == "/inbox/upload":
            self.inbox_upload()
            return
        if path in {"/inbox/start", "/inbox/finish"}:
            self.inbox_two_step(path)
            return
        if path == "/admin/auto-dive/hold":
            if not self.editor_authorized():
                self.send_json(401, {"ok": False, "error": "unauthorized"})
                return
            try:
                self.send_json(200, {"ok": True, **auto_dive.hold(self.app.db_path, self.read_json())})
            except ValueError as exc:
                self.send_json(404 if str(exc) == "auto-dive-not-found" else 400, {"ok": False, "error": str(exc)})
            except Exception:
                self.send_json(503, {"ok": False, "error": "auto-dive-unavailable"})
            return
        if path == "/admin/event-results/withdraw":
            if not self.editor_authorized():
                self.send_json(401, {"ok": False, "error": "unauthorized"})
                return
            try:
                payload = self.read_json()
                with event_results.connect(self.app.db_path) as db:
                    self.send_json(200, {"ok": True, **event_results.withdraw(db, payload)})
            except ValueError as exc:
                self.send_json(404 if str(exc) == "event-result-not-found" else 400, {"ok": False, "error": str(exc)})
            except Exception:
                self.send_json(503, {"ok": False, "error": "event-results-unavailable"})
            return
        if path == "/admin/weekly/generate":
            if not self.editor_authorized():
                self.send_json(401, {"ok": False, "error": "unauthorized"})
                return
            if not weekly_generator.configuration():
                self.send_json(503, {"ok": False, "error": "weekly-not-configured"})
                return
            # Owner, Nov 29: a draft made again for a week that already has one must not appear silently. The first press is answered with
            # what exists for that issue date; the owner's screen shows it and asks, and only a confirmed press makes another draft (a new
            # one: nothing existing is changed).
            try:
                payload = self.read_json(4 * 1024)
                request = weekly_generator.owner_request(payload.get("request"))
                with weekly_issues.connect(self.app.db_path) as db:
                    day, found = weekly_generator.existing(db, time.time())
            except ValueError as exc:
                self.send_json(400, {"ok": False, "error": str(exc)})
                return
            except Exception:
                self.send_json(503, {"ok": False, "error": "weekly-unavailable"})
                return
            confirmed = isinstance(payload, dict) and payload.get("confirm") is True
            if found and not confirmed:
                self.send_json(409, {"ok": False, "error": "weekly-exists", "date": day, "existing": found})
                return
            started = self.app.weekly_auto_draft(force=True, confirmed=confirmed, request=request)
            self.send_json(202 if started else 409, {"ok": started, "error": None if started else "weekly-already-running"})
            return
        if path in {"/admin/weekly/draft", "/admin/weekly/publish", "/admin/weekly/delete", "/admin/weekly/settings", "/admin/weekly/restore"}:
            if not self.editor_authorized():
                self.send_json(401, {"ok": False, "error": "unauthorized"})
                return
            try:
                payload = self.read_json(256 * 1024)
                action = {"/admin/weekly/draft": weekly_issues.save_draft, "/admin/weekly/publish": weekly_issues.publish, "/admin/weekly/delete": weekly_issues.delete, "/admin/weekly/settings": weekly_issues.save_settings, "/admin/weekly/restore": weekly_issues.restore}[path]
                with weekly_issues.connect(self.app.db_path) as db:
                    result = action(db, payload)
                self.send_json(200, {"ok": True, **result})
            except ValueError as exc:
                self.send_json(404 if str(exc) == "weekly-not-found" else 400, {"ok": False, "error": str(exc)})
            except Exception:
                self.send_json(503, {"ok": False, "error": "weekly-unavailable"})
            return
        if path in {"/admin/inbox/rename", "/admin/inbox/read", "/admin/inbox/key"}:
            if not self.editor_authorized():
                self.send_json(401, {"ok": False, "error": "unauthorized"})
                return
            try:
                payload = {} if path == "/admin/inbox/key" else self.read_json()
                with voice_inbox.connect(self.app.db_path) as db:
                    result = voice_inbox.issue_key(db) if path == "/admin/inbox/key" else voice_inbox.rename(db, payload) if path == "/admin/inbox/rename" else voice_inbox.mark_read(db, payload)
                self.send_json(200, {"ok": True, **result})
            except ValueError as exc:
                self.send_json(404 if str(exc) == "inbox-not-found" else 400, {"ok": False, "error": str(exc)})
            except Exception:
                self.send_json(503, {"ok": False, "error": "inbox-unavailable"})
            return
        if path in ("/member/erase", "/member/erasure-requests/ack"):
            # Nov 20 (owner-approved): erase a departed member's monitor data (off unless MEMBER_ERASURE_ENABLED=true; owner
            # accounts always refused). Counts only in the answer and the log; never the member, a key or text.
            if not os.environ.get("RESEARCH_API_TOKEN") or not self.authorized():
                self.send_json(401, {"ok": False})
                return
            if not member_data_retention.erasure_enabled():
                self.send_json(503, {"ok": False, "error": "disabled"})
                return
            try:
                payload = self.read_json(4096)
                db = sqlite3.connect(self.app.db_path, timeout=20)
                try:
                    if path == "/member/erase":
                        result = member_data_retention.erase_member(db, payload)
                    else:
                        result = member_data_retention.acknowledge(db, payload)
                finally:
                    db.close()
                print(json.dumps({"event": "member-erasure", "path": path,
                                  **{k: v for k, v in result.items() if k != "receipt"}}), flush=True)
                self.send_json(200, {"ok": True, **result})
            except ValueError as exc:
                reason = str(exc) if str(exc) in member_data_retention.REFUSALS else "invalid-request"
                self.send_json(409 if reason == "owner-account" else 400, {"ok": False, "error": reason})
            except Exception as exc:
                print(json.dumps({"event": "member-erasure-failed", "error": type(exc).__name__}), flush=True)
                self.send_json(503, {"ok": False})
            return
        if path == "/saved-research":
            if not os.environ.get("RESEARCH_API_TOKEN") or not self.authorized():
                self.send_json(401, {"ok": False})
                return
            try:
                payload = self.read_json(saved_research.LIMIT + 1000)
                with saved_research.connect(self.app.db_path) as db:
                    result = saved_research.save(db, self.headers.get("X-Saved-Research-Owner", ""), payload.get("revision"), payload.get("document"))
                self.send_json(409 if result.get("conflict") else 200, {"ok": not result.get("conflict", False), **result})
            except ValueError:
                self.send_json(400, {"ok": False})
            except Exception:
                self.send_json(503, {"ok": False})
            return
        if path == "/favorite-lists":
            if not self.member_authorized():
                self.send_json(401, {"ok": False, "error": "unauthorized"})
                return
            try:
                payload = self.read_json()
                with favorite_lists.connect(self.app.db_path) as db:
                    result = favorite_lists.save(db, self.headers.get("X-Favorites-Owner", ""), payload.get("revision"), payload.get("document"))
                self.send_json(409 if result.get("conflict") else 200, {"ok": not result.get("conflict", False), **result})
            except ValueError as exc:
                self.send_json(400, {"ok": False, "error": str(exc)})
            except Exception:
                self.send_json(503, {"ok": False, "error": "favorites-unavailable"})
            return
        if path == "/desk-reactions":
            if not os.environ.get("RESEARCH_API_TOKEN") or not self.authorized():
                self.send_json(401, {"ok": False})
                return
            try:
                import desk_reactions
                payload = self.read_json(2000)
                with desk_reactions.connect(self.app.db_path) as db:
                    result = desk_reactions.save(db, self.headers.get("X-Reaction-Owner", ""), payload)
                self.send_json(200, {"ok": True, **result})
            except ValueError as exc:
                self.send_json(400, {"ok": False, "error": str(exc)})
            except Exception:
                self.send_json(503, {"ok": False})
            return
        if path == "/questions":
            if not self.member_authorized():
                self.send_json(401, {"ok": False, "error": "unauthorized"})
                return
            try:
                # Only an authenticated caller (the site's server) gets here; it sets this header for a verified owner account only.
                self.send_json(200, {"ok": True, **self.app.submit_question(self.read_json(), self.headers.get("X-Question-Owner-Post") == "1")})
            except ValueError as exc:
                self.send_json(400, {"ok": False, "error": str(exc)})
            except Exception:
                self.send_json(503, {"ok": False, "error": "question-submit-unavailable"})
            return
        if path in {"/push/register", "/push/remove", "/push/status", "/push/test", "/push/member/register", "/push/member/remove", "/push/member/status", "/push/member/test", "/push/member/revoke", "/push/member/preferences", "/push/member/save-preferences",
                    # Nov 16: the app's own banner for a notice sent to this device (web_push.notice_action).
                    "/push/member/recent-notice", "/push/member/notice-opened", "/push/member/notice-dismissed", "/push/member/notice-status"}:
            if not self.member_authorized():
                self.send_json(401, {"ok": False})
                return
            if not web_push.configuration()["enabled"]:
                self.send_json(503, {"ok": False})
                return
            action = path.rsplit("/", 1)[1]
            try:
                payload = self.read_json()
                # Nov 16: a request that found the database locked by another connection is tried again (at most twice, shortly after),
                # except a test notice: its send may already have gone out, and a second try would be refused for a minute anyway.
                retries = 0 if path.endswith("/test") else len(PUSH_BUSY_RETRY_SECONDS)
                for attempt in range(retries + 1):
                    try:
                        result = self.push_action(path, payload)
                        break
                    except Exception as exc:
                        if attempt >= retries or not web_push.is_busy(exc):
                            raise
                        print(json.dumps({"event": "push-action-retry", "action": action, "attempt": attempt + 1, "error": "database-busy"}), flush=True)
                        time.sleep(PUSH_BUSY_RETRY_SECONDS[attempt])
                self.send_json(200, {"ok": True, **result})
            except ValueError as exc:
                reason = web_push.refusal_reason(exc)
                # One line per refusal with the action and the reason only (never the device, the member or the provider's text).
                print(json.dumps({"event": "push-action-refused", "action": action, "reason": reason}), flush=True)
                self.send_json(400, {"ok": False, "error": reason})
            except Exception as exc:
                # Nov 16: the 503s were silent. One line with the action and the error class only (never the request or the device).
                print(json.dumps({"event": "push-action-failed", "action": action, "error": type(exc).__name__,
                                  "busy": web_push.is_busy(exc)}), flush=True)
                self.send_json(503, {"ok": False})
            return
        if path not in {
            "/admin/posts/draft", "/admin/posts/review", "/admin/questions/review", "/admin/questions/answer",
            "/admin/news/generate", "/admin/news/retry", "/admin/news/review", "/admin/news/draft", "/admin/news/probe",
            "/admin/briefs/generate", "/admin/briefs/draft", "/admin/briefs/review",
            "/admin/annual-briefs/draft", "/admin/annual-briefs/review",
        }:
            self.send_json(404, {"ok": False, "error": "not-found"})
            return
        if not self.editor_authorized():
            self.send_json(401, {"ok": False, "error": "unauthorized"})
            return
        try:
            payload = self.read_json()
            if path == "/admin/questions/answer":
                result = self.app.answer_question(payload)
            elif path == "/admin/questions/review":
                result = self.app.review_question(payload)
            elif path in {"/admin/posts/draft", "/admin/posts/review"}:
                result = self.app.save_post(payload, review=path.endswith("/review"))
            elif path == "/admin/news/probe":
                result = self.app.stock_news_probe(payload)
            elif path == "/admin/news/generate":
                result = self.app.generate_news_draft(payload)
            elif path == "/admin/news/retry":
                result = self.app.retry_news_draft(payload)
            elif path == "/admin/news/review":
                result = self.app.review_news_draft(payload)
            elif path == "/admin/news/draft":
                result = self.app.save_news_draft(payload)
            elif path == "/admin/annual-briefs/draft":
                result = self.app.save_annual_brief(payload)
            elif path == "/admin/annual-briefs/review":
                result = self.app.decide_annual_brief(payload)
            elif path.endswith("/generate"):
                result = self.app.generate_brief_budgeted(payload)
            elif path.endswith("/draft"):
                result = self.app.save_brief(payload)
            else:
                result = self.app.decide_brief(payload)
            self.send_json(200, {"ok": True, **result})
        except brief_generator.GenerationUnavailable:
            self.send_json(503, {"ok": False, "error": "generation-not-configured"})
        except brief_generator.GenerationFailed:
            self.send_json(502, {"ok": False, "error": "generation-failed"})
        except ValueError as exc:
            self.send_json(400, {"ok": False, "error": str(exc)})
        except Exception:
            self.send_json(503, {"ok": False, "error": "editorial-write-unavailable"})

    def log_message(self, message, *args):
        print("%s - %s" % (self.address_string(), message % args), flush=True)


def start_translation_fixes(db_path, env=os.environ):
    """One-off reviewed translation fixes (apply_translation_fixes_1213.py), run once at start only when TRANSLATION_FIXES_1213 is
    "dry-run" or "apply" (set by hand on the service). In its own thread, so the monitor never waits; errors are logged, never raised."""
    if (env.get("TRANSLATION_FIXES_1213") or "").strip() not in ("dry-run", "apply"):
        return None

    def work():
        try:
            import apply_translation_fixes_1213
            apply_translation_fixes_1213.run_from_env(db_path, env)
        except Exception as error:  # noqa: BLE001 - never stops the monitor
            print(json.dumps({"event": "TRANSLATION_FIXES_1213", "error": type(error).__name__}), flush=True)

    thread = threading.Thread(target=work, name="translation-fixes-1213", daemon=True)
    thread.start()
    return thread


def start_weekly_fixes(db_path, env=os.environ):
    """One-off reviewed 週刊 Tech Phase PRO fixes (apply_weekly_fixes_1213.py: P02, P17, P03), run once at start only when WEEKLY_FIXES_1213
    is "dry-run" or "apply" (set by hand on the service). In its own thread, so the monitor never waits; errors are logged, never raised."""
    if (env.get("WEEKLY_FIXES_1213") or "").strip() not in ("dry-run", "apply"):
        return None

    def work():
        try:
            import apply_weekly_fixes_1213
            apply_weekly_fixes_1213.run_from_env(db_path, env)
        except Exception as error:  # noqa: BLE001 - never stops the monitor
            print(json.dumps({"event": "WEEKLY_FIXES_1213", "error": type(error).__name__}), flush=True)

    thread = threading.Thread(target=work, name="weekly-fixes-1213", daemon=True)
    thread.start()
    return thread


def start_weekly_fix_1219(db_path):
    """The owner's Dec 19 fix to the published 12/19 issue (apply_weekly_fix_1219.py): once at start, only while the old lead is there."""
    def work():
        try:
            import apply_weekly_fix_1219
            apply_weekly_fix_1219.run(db_path, log=lambda line: print(line, flush=True))
        except Exception as error:  # noqa: BLE001 - never stops the monitor
            print(json.dumps({"event": "WEEKLY_FIX_1219", "state": "FAILED", "error": type(error).__name__}), flush=True)

    thread = threading.Thread(target=work, name="weekly-fix-1219", daemon=True)
    thread.start()
    return thread


def start_weekly_style(db_path, env=os.environ):
    """One-off 週刊 Tech Phase PRO wording fix (apply_weekly_style_1213.py: names without brackets), run once at start only when
    WEEKLY_STYLE_1213 is "dry-run" or "apply" (set by hand on the service). In its own thread; errors are logged, never raised."""
    if (env.get("WEEKLY_STYLE_1213") or "").strip() not in ("dry-run", "apply"):
        return None

    def work():
        try:
            import apply_weekly_style_1213
            apply_weekly_style_1213.run_from_env(db_path, env)
        except Exception as error:  # noqa: BLE001 - never stops the monitor
            print(json.dumps({"event": "WEEKLY_STYLE_1213", "error": type(error).__name__}), flush=True)

    thread = threading.Thread(target=work, name="weekly-style-1213", daemon=True)
    thread.start()
    return thread


def main():
    root = Path(__file__).resolve().parents[2]
    data_dir = Path(os.environ.get("RESEARCH_DATA_DIR", root / ".research-private"))
    db_path = os.environ.get("RESEARCH_DB_PATH", data_dir / "automatic.sqlite")
    snapshot_path = os.environ.get("RESEARCH_SNAPSHOT_PATH", data_dir / "automatic-snapshot.json")
    host = os.environ.get("HOST", "0.0.0.0")
    port = positive_int("PORT", 8080, 1)
    # Posts that fit none of the stated topics are no longer sent to the model
    # (owner, Oct 10). RESEARCH_SEMANTIC_NEWS=1 restores the old behavior.
    general_source_news.SEMANTIC_ASSESSMENT_ENABLED = os.environ.get("RESEARCH_SEMANTIC_NEWS", "") == "1"
    app = AutomaticMonitor(db_path, snapshot_path)
    # The single Twelve Data credit allocator for the website's instances and this monitor's own jobs (twelve_allocator.py).
    if os.environ.get("TWELVE_DATA_API_KEY", "").strip():
        twelve_allocator.install()
    streaming = os.environ.get("RESEARCH_STREAM_ENABLED", "true").lower() == "true"
    server = ThreadingHTTPServer(("127.0.0.1", 0) if streaming else (host, port), Handler)
    server.app = app

    def shutdown(*_):
        threading.Thread(target=server.shutdown, daemon=True).start()

    if not streaming:
        signal.signal(signal.SIGTERM, shutdown)
        signal.signal(signal.SIGINT, shutdown)
    app.start()
    start_translation_fixes(db_path)
    start_weekly_fixes(db_path)
    start_weekly_style(db_path)
    start_weekly_fix_1219(db_path)
    print(json.dumps({"event": "listening", "host": host, "port": port}), flush=True)
    try:
        if streaming:
            from aiohttp import web
            from stream_gateway import create_gateway
            from stream_gateway import news_revision_reader
            gateway, _ = create_gateway(app.public_price_targets, os.environ.get("RESEARCH_API_TOKEN", ""),
                                       f"http://127.0.0.1:{server.server_port}",
                                       news_reader=news_revision_reader(app.latest_news))
            threading.Thread(target=server.serve_forever, daemon=True).start()
            web.run_app(gateway, host=host, port=port, access_log=None, shutdown_timeout=5)
        else:
            server.serve_forever(poll_interval=0.5)
    finally:
        if streaming:
            server.shutdown()
        app.stop()
        server.server_close()


if __name__ == "__main__":
    main()
