"""TSMC's monthly revenue report as its own card (owner, Dec 2, earnings-card-1202 §7-3: 「TSMCは月次売上も毎月出すので、月次売上のカードも」).

TSMC publishes "TSMC October 2026 Revenue Report" around the 10th of every month (pr.tsmc.com and a 6-K). Its table states this month,
last month, the same month a year earlier and the year to date (NT$ million) with the changes. A card is published from that table:
revenue with its change from a year earlier and from last month, and the year to date with its change.

Kept apart from the quarterly results (issuer_result_publications) on purpose: a monthly report is not a results release, so it never
counts as one for the deep-analysis checks (deep_analysis.roster_silent reads issuer_result_publications only), the earnings patrol or
the results notifications. Nothing is estimated: every value is the table's own and each stated change is checked against its figures.
"""
import hashlib
import json
import re
from datetime import datetime, timedelta, timezone
from decimal import Decimal

import issuer_result_flash as flash
import monitor

VERSION = 'monthly-revenue-v1'
WINDOW = timedelta(days=7)
MONTHS = ('January', 'February', 'March', 'April', 'May', 'June', 'July', 'August', 'September', 'October', 'November', 'December')
TITLE = re.compile(r'TSMC (' + '|'.join(MONTHS) + r') (20\d\d) Revenue Report')
N = r'([\d,]+)'
P = r'(\(?-?[\d.]+\)?)'
TABLE = re.compile(r'\(Unit: ?NT\$ million\) Period (' + '|'.join(MONTHS) + r') (20\d\d) .{0,260}?Net Revenue ' + N + ' ' + N + ' ' + P + ' ' + N + ' ' + P + ' '
                   + N + ' ' + N + ' ' + P + r'(?= |$)')
PUBLISHER = 'TSMC IR (monthly revenue)'


def number(text):
    return Decimal(text.replace(',', ''))


def rate(text):
    text = text.strip()
    negative = text.startswith('(') or text.startswith('-')
    return -Decimal(text.strip('()-')) if negative else Decimal(text)


def parse(text):
    """{'period': '2026-10', 'facts': [...]} from the report, or ValueError when the table does not read or does not add up."""
    flat = ' '.join((text or '').split())
    title = TITLE.search(flat)
    table = TABLE.search(flat)
    if not title or not table or (title[1], title[2]) != (table[1], table[2]):
        raise ValueError('monthly-table-unrecognized')
    month, year = MONTHS.index(table[1]) + 1, int(table[2])
    now, last, mom, ago, yoy, ytd, ytd_ago, ytd_yoy = (number(table[3]), number(table[4]), rate(table[5]), number(table[6]), rate(table[7]),
                                                        number(table[8]), number(table[9]), rate(table[10]))
    # every stated change against its own figures (the table's rounding: one decimal)
    for a, b, stated in ((now, last, mom), (now, ago, yoy), (ytd, ytd_ago, ytd_yoy)):
        if b <= 0 or abs((a / b - 1) * 100 - stated) > Decimal('0.06'):
            raise ValueError('monthly-change-mismatch')
    if not ytd >= now:
        raise ValueError('monthly-ytd-mismatch')
    ntd = lambda millions: 'NT$' + flash.money_millions(millions)[1:]
    signed = lambda d: ('+' if d >= 0 else '-') + format(abs(d), 'f') + '%'
    facts = [('revenue', ntd(now), ntd(ago), (f'売上高（{month}月）', f'Revenue ({MONTHS[month - 1]})'), signed(yoy)),
             ('revenue-mom', signed(mom), None, ('前月比', 'From last month')),
             ('revenue-ytd', ntd(ytd), ntd(ytd_ago), (f'年初来（1〜{month}月）', f'Year to date (Jan–{MONTHS[month - 1][:3]})'), signed(ytd_yoy))]
    return {'period': f'{year}-{month:02d}', 'facts': facts}


def schema(db):
    db.execute('''CREATE TABLE IF NOT EXISTS monthly_revenue_publications(
      key TEXT PRIMARY KEY, ticker TEXT NOT NULL, url TEXT NOT NULL, period TEXT NOT NULL, payload TEXT NOT NULL,
      observed_at TEXT NOT NULL, published_at TEXT NOT NULL, version TEXT NOT NULL)''')


def build(ticker, url, parsed, observed_at):
    key = hashlib.sha256('\0'.join(['monthly', ticker, parsed['period'], url]).encode()).hexdigest()
    number_id = str(int(key[:12], 16))
    facts = [{'key': f[0], 'ja': f[3][0], 'en': f[3][1], 'value': f[1],
              **({'comparisons': {**({'yearAgo': f[2]} if f[2] else {}), **({'growth': f[4]} if len(f) > 4 and f[4] else {})}}
                 if (f[2] or (len(f) > 4 and f[4])) else {})} for f in parsed['facts']]
    year, month = parsed['period'].split('-')
    return key, {
        'id': number_id, 'researchId': 'ir-monthly-' + number_id, 'kind': 'earnings', 'ticker': ticker, 'period': parsed['period'],
        'titleJa': f'{ticker} {int(year)}年{int(month)}月の月次売上：{facts[0]["value"]}', 'titleEn': f'{ticker} {MONTHS[int(month) - 1]} {year} revenue: {facts[0]["value"]}',
        'facts': facts, 'url': url, 'publisher': PUBLISHER, 'publishedAt': observed_at, 'observedAt': observed_at, 'method': VERSION,
    }


def candidates(db, reference):
    """TSMC's stored releases of the last week whose text is a monthly revenue report (its own page or the 6-K)."""
    cutoff = (reference - WINDOW).isoformat()
    for row in db.execute("SELECT s.url,s.sha256,COALESCE(e.detected_at,s.discovered_at) AS detected FROM sources s "
                          "LEFT JOIN release_events e ON e.url=s.url WHERE s.ticker='TSM' AND s.status NOT IN ('held','rejected') "
                          "AND julianday(COALESCE(e.detected_at,s.discovered_at))>=julianday(?)", (cutoff,)).fetchall():
        revision = db.execute('SELECT extracted_text FROM source_revisions WHERE url=? AND sha256=?', (row['url'], row['sha256'])).fetchone()
        text = revision['extracted_text'] if revision else ''
        if text and 'Revenue Report' in text and TITLE.search(' '.join(text.split())):
            yield row['url'], row['detected'], text


def run_once(path, reference=None):
    """Publish every unpublished (or corrected) monthly report found. Returns the number of changes. Never raises on one report."""
    reference = reference or datetime.now(timezone.utc)
    changed = 0
    with monitor.connect(path) as db:
        schema(db)
        if not db.execute("SELECT 1 FROM sqlite_master WHERE name='sources'").fetchone():
            return 0
        for url, detected, text in list(candidates(db, reference)):
            try:
                parsed = parse(text)
            except ValueError:
                continue
            observed = flash.instant(detected) or reference
            key, payload = build('TSM', url, parsed, flash.stamp(observed))
            old = db.execute('SELECT payload FROM monthly_revenue_publications WHERE key=?', (key,)).fetchone()
            if old and json.loads(old['payload'])['facts'] == payload['facts']:
                continue
            # one card per month: the same month from the other address (page and 6-K) is the same report
            if not old and db.execute('SELECT 1 FROM monthly_revenue_publications WHERE ticker=? AND period=?', ('TSM', parsed['period'])).fetchone():
                continue
            with db:
                db.execute('''INSERT INTO monthly_revenue_publications VALUES(?,?,?,?,?,?,?,?)
                  ON CONFLICT(key) DO UPDATE SET payload=excluded.payload,version=excluded.version''',
                           (key, 'TSM', url, parsed['period'], json.dumps(payload, ensure_ascii=False), flash.stamp(observed), flash.stamp(), VERSION))
            changed += 1
    return changed


def public_feed(db, cutoff, until=None):
    """Stored monthly cards inside the window, in the shape of market_results items (kind earnings, researchId ir-monthly-)."""
    if not db.execute("SELECT 1 FROM sqlite_master WHERE name='monthly_revenue_publications'").fetchone():
        return []
    items = []
    for row in db.execute('SELECT payload,observed_at,published_at FROM monthly_revenue_publications WHERE julianday(observed_at)>=julianday(?) '
                          'AND julianday(observed_at)<julianday(?) ORDER BY julianday(observed_at) DESC',
                          (cutoff, until or '9999-12-31T00:00:00+00:00')).fetchall():
        item = json.loads(row['payload'])
        item.update(publicAt=row['published_at'], processingMs=0, sourceToDetectionMs=None,
                    detectionToPublicMs=monitor.stored_latency_ms(row['observed_at'], row['published_at']))
        items.append(item)
    return items
