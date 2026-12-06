"""Stocks opened from the stock search without a logo tile (owner, Dec 6: a stock newly opened in the search gets its logo, made once a day).

The site's server tells the monitor (POST /logos/wanted, lib/research/logo-requests.ts); the daily batch reads the list (POST /logos/wanted/list)
and makes the tiles with the same pipeline as every other logo (scripts/logos/daily_logos.mts). Tickers only, kept in a small SQLite file
beside the monitor's database; a ticker not asked for again in KEEP_SECONDS is removed. The site's server token only."""
import re
import sqlite3
import time
from pathlib import Path

TICKER = re.compile(r'[A-Z0-9][A-Z0-9.\-]{0,14}')
MAX_PER_REQUEST = 10
MAX_LIST = 500
KEEP_SECONDS = 30 * 86_400


def path_for(db_path):
    """A file of its own beside the monitor's database, so these writes never wait on the monitor's own."""
    return Path(db_path).with_name('logo-requests.sqlite')


def connect(path):
    db = sqlite3.connect(str(path), timeout=5)
    db.execute('PRAGMA journal_mode=WAL')
    db.execute('CREATE TABLE IF NOT EXISTS wanted (ticker TEXT PRIMARY KEY, first_at REAL NOT NULL, last_at REAL NOT NULL, '
               'count INTEGER NOT NULL)')
    return db


def want(db, payload, now=None):
    """Records the tickers of one request. Returns how many were recorded."""
    now = time.time() if now is None else now
    tickers = payload.get('tickers') if isinstance(payload, dict) else None
    if not isinstance(tickers, list) or not 1 <= len(tickers) <= MAX_PER_REQUEST:
        raise ValueError('invalid-tickers')
    clean = sorted({t.upper() for t in tickers if isinstance(t, str) and TICKER.fullmatch(t.upper())})
    if not clean:
        raise ValueError('invalid-tickers')
    with db:
        for ticker in clean:
            db.execute('INSERT INTO wanted (ticker, first_at, last_at, count) VALUES (?, ?, ?, 1) ON CONFLICT (ticker) DO UPDATE SET '
                       'last_at = excluded.last_at, count = wanted.count + 1', (ticker, now, now))
        db.execute('DELETE FROM wanted WHERE last_at < ?', (now - KEEP_SECONDS,))
    return len(clean)


def listed(db, now=None):
    """The tickers asked for in the last KEEP_SECONDS, most asked first (at most MAX_LIST)."""
    now = time.time() if now is None else now
    rows = db.execute('SELECT ticker FROM wanted WHERE last_at >= ? ORDER BY count DESC, ticker LIMIT ?',
                      (now - KEEP_SECONDS, MAX_LIST)).fetchall()
    return [r[0] for r in rows]
