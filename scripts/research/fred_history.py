"""Earlier releases of the economic indicators from FRED, for the calendar's history bars (GET /economic-history).

Dec 15 (launch day): the site read FRED itself from its Vercel functions. fredgraph.csv takes 8-11 s a series from anywhere, and
FRED's table page (fred.stlouisfed.org/data/<id>), which answers a plain client in well under a second, also did not answer the
production functions within 8 s, so /api/research/economic-history answered {"series": {}} after 23 s and the bars were empty.
The monitor now reads the table page (fredgraph.csv only when the page fails), keeps the last observations of each series for six
hours, and keeps the last good copy of a series when a later read fails. The site turns the observations into periods
(lib/research/economic-history.ts fromObservations), as it did with FRED's own answer. No key; nothing is written to the database.
"""

import re
import threading
import time
import urllib.request

# The FRED series behind the calendar's indicators (lib/research/economic-history.ts FRED_SERIES).
SERIES = ("ICSA", "PCEPI", "RSAFS", "ADPMNUSNERSA", "PAYEMS", "CPIAUCSL", "PPIFIS", "A191RL1Q225SBEA")
KEEP = 40  # 40 weeks / months / quarters: more than the 14 periods (and the month before) the site uses
FRESH_SECONDS = 6 * 3600
RETRY_SECONDS = 5 * 60  # after a failed read, the next request tries again after five minutes, not on every request
USER_AGENT = "Mozilla/5.0 (compatible; research-monitor/1.0)"

_ROW = re.compile(r"<th[^>]*>\s*(\d{4}-\d{2}-\d{2})\s*</th>\s*<td[^>]*>([^<]*)</td>")
_EXTRA = re.compile(r"#(\d{4}-\d{2}-\d{2})\|([^#<\n]*)")


def _number(raw):
    value = raw.strip().replace(",", "")
    try:
        number = float(value)
    except ValueError:
        return None
    return number if number == number and abs(number) != float("inf") else None


def read_table(html):
    """FRED's table page -> [(date, value)] oldest first. The first 1,000 rows are table rows; a longer series keeps the rest as
    "#YYYY-MM-DD| value" lines in #extra-rows. "." (no value) is skipped. [] when the page has no observations table."""
    start = html.find('id="data-table-observations"')
    if start < 0:
        return []
    page, rows = html[start:], {}
    for pattern in (_ROW, _EXTRA):
        for date, raw in pattern.findall(page):
            value = _number(raw)
            if value is not None:
                rows[date] = value
    return sorted(rows.items())


def read_csv(text):
    """fredgraph.csv ("observation_date,ID" then "YYYY-MM-DD,value") -> [(date, value)] oldest first."""
    rows = {}
    for line in text.strip().splitlines()[1:]:
        parts = line.split(",")
        if len(parts) >= 2 and re.fullmatch(r"\d{4}-\d{2}-\d{2}", parts[0]):
            value = _number(parts[1])
            if value is not None:
                rows[parts[0]] = value
    return sorted(rows.items())


def _get(url, timeout):
    request = urllib.request.Request(url, headers={"User-Agent": USER_AGENT, "Accept": "text/html,text/csv,*/*"})
    with urllib.request.urlopen(request, timeout=timeout) as response:
        return response.read(4_000_000).decode("utf-8", "replace")


def fetch_series(series_id, get=_get):
    """The last KEEP observations of one series: the table page first, fredgraph.csv when the page fails or has no rows."""
    try:
        rows = read_table(get(f"https://fred.stlouisfed.org/data/{series_id}", 15))
    except Exception:
        rows = []
    if not rows:
        rows = read_csv(get(f"https://fred.stlouisfed.org/graph/fredgraph.csv?id={series_id}", 30))
    if not rows:
        raise ValueError("no observations")
    return [[date, value] for date, value in rows[-KEEP:]]


class History:
    """The observations of every series, read at most every six hours; a series that fails keeps its last good copy."""

    def __init__(self, get=_get, clock=time.time):
        self._get, self._clock = get, clock
        self._lock, self._refresh = threading.Lock(), threading.Lock()
        self._series, self._read_at, self._tried_at = {}, 0.0, 0.0

    def _stale(self, now):
        if self._tried_at and now - self._tried_at < RETRY_SECONDS:
            return False
        return now - self._read_at >= FRESH_SECONDS or len(self._series) < len(SERIES)

    def answer(self):
        now = self._clock()
        with self._lock:
            stale = self._stale(now)
        # One refresh at a time; a request arriving during it answers with what is kept.
        if stale and self._refresh.acquire(blocking=not self._series):
            try:
                with self._lock:
                    if not self._stale(self._clock()):
                        stale = False
                if stale:
                    self._tried_at = self._clock()
                    fresh = {}
                    for series_id in SERIES:
                        try:
                            fresh[series_id] = fetch_series(series_id, self._get)
                        except Exception:
                            pass
                    with self._lock:
                        self._series.update(fresh)
                        if fresh:
                            self._read_at = self._tried_at
            finally:
                self._refresh.release()
        with self._lock:
            return {"ok": True, "observations": {key: list(rows) for key, rows in self._series.items()}}


HISTORY = History()
