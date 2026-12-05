"""Operator alert for impossible leveraged-ETF moves (owner, Dec 3).

The site's minute job (app/api/research/compare/warm) reports the マーケット「レバETF」 funds whose provider day change is beyond ±100%
(lib/research/leveraged-etfs.ts leveragedAnomalies): the reverse-split adjustment stepped in ("adjusted"), found no whole ratio ("unknown",
the screen shows —) or still leaves more than ±100% ("over-100"). Each fund opens one critical operational incident per New York trading
date (key leveraged-etf:<FUND>:<YYYYMMDD>), which the existing incident delivery pushes to the owner's phone (incident_delivery.py,
category "leveraged-etf"). The same fund on the same date never alerts twice: its incident stays open for the rest of the date. Incidents
of earlier dates are resolved without a push (there is nothing to restore).
"""
from datetime import datetime, timezone
import re
from zoneinfo import ZoneInfo

import monitor

CATEGORY = 'leveraged-etf'
KINDS = ('adjusted', 'unknown', 'over-100')
NEW_YORK = ZoneInfo('America/New_York')
FUND = re.compile(r'^[A-Z][A-Z0-9]{0,9}$')


def number(value):
    return value if isinstance(value, (int, float)) and not isinstance(value, bool) and abs(value) < 1e7 else None


def parse(alerts):
    """The well-formed alerts of the warm route's answer: [{etf, underlying, raw, adjusted, kind}] (anything else is dropped)."""
    out = []
    for alert in alerts if isinstance(alerts, list) else []:
        if not isinstance(alert, dict):
            continue
        etf, underlying, kind, raw = alert.get('etf'), alert.get('underlying'), alert.get('kind'), number(alert.get('raw'))
        adjusted = number(alert.get('adjusted'))
        if (not isinstance(etf, str) or not FUND.fullmatch(etf) or not isinstance(underlying, str) or not FUND.fullmatch(underlying)
                or kind not in KINDS or raw is None or (alert.get('adjusted') is not None and adjusted is None)):
            continue
        out.append({'etf': etf, 'underlying': underlying, 'raw': raw, 'adjusted': adjusted, 'kind': kind})
    return out[:60]


def figure(value):
    return 'none' if value is None else f'{value:.1f}'


def code(alert):
    """leveraged-change:<kind>:<raw>:<adjusted>:<stock> (only [A-Za-z0-9:._-])."""
    return f"leveraged-change:{alert['kind']}:{figure(alert['raw'])}:{figure(alert['adjusted'])}:{alert['underlying']}"


def sync(db, alerts, now=None):
    """Open one incident per fund and New York date; resolve earlier dates silently. Returns the keys opened this call."""
    now = now or datetime.now(timezone.utc)
    day = now.astimezone(NEW_YORK).strftime('%Y%m%d')
    seen_at = now.isoformat(timespec='milliseconds')
    opened = []
    for alert in parse(alerts):
        key = f"{CATEGORY}:{alert['etf']}:{day}"
        row = db.execute('SELECT status FROM operational_incidents WHERE incident_key=?', (key,)).fetchone()
        if row is not None and row['status'] != 'open':
            continue  # this fund already alerted today (a resolved incident of today is never reopened)
        monitor.record_operational_incident(db, key, CATEGORY, alert['etf'], 'critical', code(alert), seen_at)
        if row is None:
            opened.append(key)
    for row in db.execute("SELECT incident_key FROM operational_incidents WHERE category=? AND status='open'", (CATEGORY,)).fetchall():
        if not row['incident_key'].endswith(':' + day):
            monitor.resolve_operational_incident(db, row['incident_key'], seen_at)
    return opened
