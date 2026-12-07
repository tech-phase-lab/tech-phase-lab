"""Site feed watchdog: an instant phone alert when a feed members see stops during the hours it should move (owner, Dec 7).

The monitor already alerts the owner for its own lanes (monitor-stale, threads, publication, translations, earnings figures, release
times, the home news). What nobody watched between the daily checks were the site's own feeds: share prices from Twelve Data, the
dollar-yen rate, the site's link to the monitor and the price-target stream's ticket. Every FEED_WATCHDOG_INTERVAL seconds this reads
the same public answers a visitor's browser reads (anonymous GETs to techphase.app) and opens one critical operational incident per feed
after two bad reads in a row (about ten minutes), so the existing incident delivery pushes it to the owner's phone once; two good reads
resolve it (and the resolution is pushed). A feed that is not expected to move now (the market is closed) resolves any open incident.

    feed:quotes       U.S. regular session, 15 minutes after the open: the newest of NVDA/AAPL/MSFT/SPY is older than 20 minutes
    feed:fx           FX hours (Sunday 17:30 to Friday 17:00 New York, not Dec 25 / Jan 1): USD/JPY older than 30 minutes
    feed:site-monitor the site's /api/research/freshness answers "unreachable" (the site cannot read the monitor)
    feed:pt-stream    the site gives no price-target stream ticket (members' instant price-target alerts on the page stop)

Off unless FEED_WATCHDOG=true. FEED_WATCHDOG_SITE_URL overrides the site (https only). Only fixed codes and counts are recorded; no
title, figure, URL or credential. Read-only towards the site.
"""
import json
import os
import time
from datetime import datetime, timezone
from urllib.parse import urlsplit
from zoneinfo import ZoneInfo

import production_watch

ET = ZoneInfo("America/New_York")
INTERVAL = 300
START_DELAY = 300          # after a restart, the site and the monitor settle first (the incident delivery also holds start-up openings)
OPEN_AFTER = 2             # bad reads in a row before an incident opens
RESOLVE_AFTER = 2          # good reads in a row before it resolves
QUOTE_TICKERS = ("NVDA", "AAPL", "MSFT", "SPY")
QUOTE_MAX_AGE = 20 * 60
FX_MAX_AGE = 30 * 60
INCIDENT_PREFIX = "feed:"
CATEGORY = "site-feed"
FEEDS = ("quotes", "fx", "site-monitor", "pt-stream")


def enabled(env=None):
    return (os.environ if env is None else env).get("FEED_WATCHDOG", "").strip().lower() == "true"


def site(env=None):
    env = os.environ if env is None else env
    value = str(env.get("FEED_WATCHDOG_SITE_URL") or production_watch.SITE).rstrip("/")
    parts = urlsplit(value)
    return value if parts.scheme == "https" and parts.hostname and not parts.username and not parts.password else production_watch.SITE


def _calendar():
    try:
        import price_alerts
        return price_alerts.HOLIDAYS, price_alerts.EARLY_CLOSE
    except Exception:
        return frozenset(), frozenset()


def regular_minutes(now):
    """Minutes since the U.S. regular open at epoch `now`, or None outside the regular session (NYSE holidays and early closes)."""
    holidays, early = _calendar()
    local = datetime.fromtimestamp(now, ET)
    day = local.strftime("%Y-%m-%d")
    if local.weekday() >= 5 or day in holidays:
        return None
    minutes = local.hour * 60 + local.minute
    close = 13 * 60 if day in early else 16 * 60
    return minutes - (9 * 60 + 30) if 9 * 60 + 30 <= minutes < close else None


def fx_hours(now):
    local = datetime.fromtimestamp(now, ET)
    if local.strftime("%m-%d") in ("12-25", "01-01") or local.weekday() == 5:
        return False
    minutes = local.hour * 60 + local.minute
    if local.weekday() == 6:
        return minutes >= 17 * 60 + 30
    if local.weekday() == 4:
        return minutes < 17 * 60
    return True


def _newest(values):
    times = [production_watch.parse_time(value) for value in values]
    times = [t for t in times if t is not None]
    return max(times).timestamp() if times else None


def evaluate(now, fetch, base):
    """{feed: None (not expected to move now), "" (good) or an error code}. `fetch(url, timeout)` is production_watch.request."""
    out = {}
    minutes = regular_minutes(now)
    if minutes is None or minutes < 15:
        out["quotes"] = None
    else:
        status, data, _, error = fetch(base + "/api/research/market/quotes?tickers=" + ",".join(QUOTE_TICKERS), 30)
        quotes = (data or {}).get("quotes") or {} if status == 200 and not error else None
        newest = _newest([q.get("asOf") for q in quotes.values() if isinstance(q, dict)]) if isinstance(quotes, dict) else None
        out["quotes"] = ("feed-unavailable:quotes" if quotes is None else "feed-stale:quotes" if newest is None or now - newest > QUOTE_MAX_AGE else "")
    if not fx_hours(now):
        out["fx"] = None
    else:
        status, data, _, error = fetch(base + "/api/research/market/snapshot", 30)
        quote = (((data or {}).get("quotes") or {}).get("USD/JPY") or {}) if status == 200 and not error else None
        newest = _newest([quote.get("asOf")]) if isinstance(quote, dict) else None
        out["fx"] = ("feed-unavailable:fx" if quote is None else "feed-stale:fx" if newest is None or now - newest > FX_MAX_AGE else "")
    status, data, _, error = fetch(base + "/api/research/freshness", 30)
    out["site-monitor"] = ("feed-unavailable:site-monitor" if status != 200 or error or not isinstance(data, dict)
                           else "feed-unreachable:site-monitor" if data.get("status") == "unreachable" else "")
    status, data, _, error = fetch(base + "/api/research/price-targets/stream", 30)
    ticket = isinstance(data, dict) and data.get("ok") is True and isinstance(data.get("url"), str) and isinstance(data.get("ticket"), str)
    out["pt-stream"] = "" if status == 200 and not error and ticket else "feed-unavailable:pt-stream"
    return out


class Watchdog:
    """Counts bad and good reads per feed and opens / resolves the incidents (monitor.record_operational_incident)."""

    def __init__(self):
        self.bad = {feed: 0 for feed in FEEDS}
        self.good = {feed: 0 for feed in FEEDS}
        self.last = {}

    def apply(self, db, verdicts, monitor, at=None):
        at = at or datetime.now(timezone.utc).isoformat(timespec="milliseconds")
        opened, resolved = [], []
        for feed in FEEDS:
            verdict = verdicts.get(feed)
            key = INCIDENT_PREFIX + feed
            if verdict:
                self.bad[feed] += 1
                self.good[feed] = 0
                if self.bad[feed] >= OPEN_AFTER:
                    monitor.record_operational_incident(db, key, CATEGORY, feed, "critical", verdict, seen_at=at)
                    opened.append(feed)
                continue
            self.bad[feed] = 0
            self.good[feed] = self.good[feed] + 1 if verdict == "" else RESOLVE_AFTER  # not expected to move now: resolve at once
            if self.good[feed] >= RESOLVE_AFTER and monitor.resolve_operational_incident(db, key, resolved_at=at):
                resolved.append(feed)
        self.last = {"checkedAt": at, "verdicts": {feed: verdicts.get(feed) for feed in FEEDS}}
        return opened, resolved


def log_line(verdicts, opened, resolved):
    return json.dumps({"event": "feed-watchdog", "verdicts": verdicts, "opened": opened, "resolved": resolved}, separators=(",", ":"))


def run_once(watchdog, db, monitor, now=None, fetch=None, env=None):
    now = time.time() if now is None else now
    verdicts = evaluate(now, fetch or production_watch.request, site(env))
    return verdicts, watchdog.apply(db, verdicts, monitor)
