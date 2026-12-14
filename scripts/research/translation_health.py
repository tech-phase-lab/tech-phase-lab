"""Translation failure rate per lane, and an operator alert when one lane fails too often (owner, Dec 1:
「翻訳に関しても一体何回失敗するわけ？いい加減そこは完璧にしてくれよ」).

Every model call of the shared translation ledger (signal_headline_translation_calls) has a lane: official headlines, X posts,
official commentary (research:), home-band short titles (pulse:) and previews. A lane whose calls failed more than 5% of the time
over the last 24 hours, for an hour in a row, opens one critical incident (translation:failure-rate) that names the lane, the rate
and what members see. Counts and codes only.
"""
from datetime import datetime, timezone
import time

import monitor

WINDOW_SECONDS = 86400
# Dec 2 (owner: 「いらない通知ばっかりきてうっとうしい」, 23:09 JST 「ホームの帯の短い見出しが6…%失敗」): only the lanes members read are
# judged, and only a rate that means members miss things. A failed call is retried (every 5 minutes for headlines), so a few percent
# never left anything missing; a hidden headline has its own 15-minute alert (headline_translation.sync_incident).
RATE_LIMIT = 0.20
MIN_CALLS = 20               # a lane with fewer calls in 24 hours is not judged (1 failure of 4 is not a trend)
SUSTAINED_SECONDS = 3600
INCIDENT_KEY = 'translation:failure-rate'
LANES = ('headline', 'x', 'research', 'pulse', 'preview', 'note-article', 'relevance')
# The home-band short titles (pulse) are shown nowhere since Nov 15 and are off by default (#1091); previews are test publications.
ALERT_LANES = frozenset({'headline', 'x', 'research'})
# Dec 14: the Research Note article drafts (note-article:, research_note_article) and the note relevance judgements (relevance:,
# research_note_selection) share the calls ledger but are not translations; they were counted as 'headline'. After the 17:04 and 18:10
# UTC deploys re-drafted the rejected articles (CHECKS 3 and 4, 60 calls, nearly all rejected by the article checks), the headline lane
# read 75-79% failed and translation:failure-rate pushed 「速報の翻訳の過半が失敗」 while every listed headline was translated. They are
# lanes of their own, not judged here: the article lane reports its own state hourly (research-note-article-status).
LANE_SQL = """CASE WHEN source_id LIKE 'preview:%' THEN 'preview' WHEN source_id LIKE 'pulse:%' THEN 'pulse'
  WHEN source_id LIKE 'research:%' THEN 'research' WHEN source_id LIKE 'x-%' THEN 'x'
  WHEN source_id LIKE 'note-article:%' THEN 'note-article' WHEN source_id LIKE 'relevance:%' THEN 'relevance' ELSE 'headline' END"""


def schema(db):
    db.execute('CREATE TABLE IF NOT EXISTS translation_rate_watch(lane TEXT PRIMARY KEY, over_since REAL NOT NULL)')


def rates(db, now=None):
    """{lane: {calls, failed, rate}} over the last 24 hours (finished calls only: done, failed, stale)."""
    now = time.time() if now is None else now
    found = {}
    for row in db.execute('SELECT ' + LANE_SQL + """ AS lane, state, COUNT(*) AS n FROM signal_headline_translation_calls
          WHERE at>=? AND state IN ('done','failed','stale') GROUP BY lane, state""", (now - WINDOW_SECONDS,)):
        lane = found.setdefault(row['lane'], {'calls': 0, 'failed': 0})
        lane['calls'] += row['n']
        lane['failed'] += row['n'] if row['state'] == 'failed' else 0
    for lane in found.values():
        lane['rate'] = round(lane['failed'] / lane['calls'], 4) if lane['calls'] else 0.0
    return found


def over(lane, name=None):
    return (name is None or name in ALERT_LANES) and lane['calls'] >= MIN_CALLS and lane['rate'] > RATE_LIMIT


def status(db, now=None):
    """Health: each lane's 24-hour rate and since when it has been over the limit."""
    now = time.time() if now is None else now
    schema(db)
    watch = {row['lane']: row['over_since'] for row in db.execute('SELECT lane,over_since FROM translation_rate_watch')}
    return {'limit': RATE_LIMIT, 'minCalls': MIN_CALLS, 'sustainedSeconds': SUSTAINED_SECONDS,
            'lanes': {name: {**lane, **({'overSince': datetime.fromtimestamp(watch[name], timezone.utc).isoformat(timespec='seconds')}
                                        if name in watch else {})}
                      for name, lane in sorted(rates(db, now).items())}}


def incident_rates(db, now):
    """What sync_incident decides from (read only); None without the calls table."""
    if not db.execute("SELECT 1 FROM sqlite_master WHERE type='table' AND name='signal_headline_translation_calls'").fetchone():
        return None
    return rates(db, now)


def sync_incident(db, now=None, *, current=None):
    """Open (or keep) the incident while a lane has been over the limit for an hour; resolve it when none is. Returns the issue code.
    Dec 10: `current` is what incident_rates(db, now) read
    (the monitor reads it on a snapshot off the shared lock); None reads it here, as before."""
    now = time.time() if now is None else now
    if not db.execute("SELECT 1 FROM sqlite_master WHERE type='table' AND name='signal_headline_translation_calls'").fetchone():
        return None
    schema(db)
    current = rates(db, now) if current is None else current
    with db:
        for name, lane in current.items():
            if over(lane, name):
                db.execute('INSERT OR IGNORE INTO translation_rate_watch VALUES(?,?)', (name, now))
            else:
                db.execute('DELETE FROM translation_rate_watch WHERE lane=?', (name,))
        db.execute('DELETE FROM translation_rate_watch WHERE lane NOT IN (%s)' % ','.join('?' * len(current)) if current
                   else 'DELETE FROM translation_rate_watch', tuple(current))
    sustained = sorted(((current[row['lane']]['rate'], row['lane']) for row in
                        db.execute('SELECT lane,over_since FROM translation_rate_watch WHERE over_since<=?', (now - SUSTAINED_SECONDS,))
                        if row['lane'] in current), reverse=True)
    at = datetime.fromtimestamp(now, timezone.utc).isoformat()
    if not sustained:
        monitor.resolve_operational_incident(db, INCIDENT_KEY, resolved_at=at)
        return None
    rate, lane = sustained[0]
    # The worst lane and its rate in whole percent, e.g. translation-failure-rate:research:26
    code = 'translation-failure-rate:%s:%d' % (lane, round(rate * 100))
    monitor.record_operational_incident(db, INCIDENT_KEY, 'translation', lane, 'critical', code, seen_at=at)
    return 'translation-failure-rate'
