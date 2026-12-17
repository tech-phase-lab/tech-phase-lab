"""クジラの足あと 自社株買い: SK hynix and Samsung Electronics treasury-stock filings on DART (owner, Dec 17: "どうせならサムスンも一緒に").

Both companies file in Korea, not with the SEC, so the SEC-based buyback rows (ownership_data.py section 4) never had them.

1. Without a key (always, while OWNERSHIP_DATA_ENABLED=true): the public, keyless RSS of the day's DART filings
   (https://dart.fss.or.kr/api/todayRSS.xml, fetched with dart_watch.fetch). Every RSS_BUSY_SECONDS on Korean weekdays 07:00-20:00 KST
   and every RSS_QUIET_SECONDS otherwise. The RSS carries the newest 50 filings only (about 1.5 hours of filings on Dec 17, 2026 in the
   evening; fewer minutes at midday), so it is read often. A filing is recognised by its company (the RSS creator) and its title:
     주요사항보고서(자기주식취득결정)            a buyback decision, bought directly          -> kind 'decision', trust 0
     주요사항보고서(자기주식취득신탁계약체결결정)  a buyback through a trust contract           -> kind 'decision', trust 1
     자기주식취득결과보고서                     the result report after a direct buyback     -> kind 'completed', trust 0
     신탁계약해지결과보고서 (자기주식취득 신탁)    the result report after a trust ends         -> kind 'completed', trust 1
   Disposals (처분), cancellations (소각) and corrections ([기재정정] ...) are not buybacks or not new, and are not shown.
   The row links to DART's notice viewer; the viewer itself is never fetched (robots.txt disallows /dsaf001/main.do).
2. With OPENDART_API_KEY (dart_api.key(), the same variable the SK hynix results reader uses): ownership_data.py's 'dart' job,
   every 15 minutes in its low-priority child process, reads OpenDART's filing list (list.json, both companies, last 365 days) so a filing
   the RSS missed is still added, and fills in the figures: the decision's planned amount (KRW), period and purpose from
   tsstkAqDecsn.json / tsstkAqTrctrCnsDecsn.json, and for a result report the acquired total read from the report's own text
   (document.xml, accepted only when exactly one total is stated). Without the key rows show with no amount.

The key and the request URL never appear in a log, an error or the database (dart_api.call raises short codes only).
Writes only ownership.sqlite (autocommit: each insert is its own short transaction, never held across a request).
"""
import json
import re
import time
from datetime import date, datetime, timedelta, timezone
from xml.etree import ElementTree

KOREA = timezone(timedelta(hours=9))
RSS_BUSY_SECONDS = 60
RSS_QUIET_SECONDS = 600
LOOKBACK_DAYS = 365
DOCUMENT_TRIES = 6

# Corp codes checked on DART's public company search on Dec 17, 2026 (삼성전자 -> 00126380, SK하이닉스 -> 00164779).
COMPANIES = {
    'SKHY': {'corp': '00164779', 'stock': '000660', 'dart': 'SK하이닉스', 'ja': 'SKハイニックス', 'en': 'SK hynix'},
    # Samsung Electronics: no SEC listing; SSNLF is its U.S. OTC symbol, the one the relationship map shows (stock-chain-map.tsx).
    'SSNLF': {'corp': '00126380', 'stock': '005930', 'dart': '삼성전자', 'ja': 'サムスン電子', 'en': 'Samsung Electronics'},
}
BY_CORP = {c['corp']: t for t, c in COMPANIES.items()}
BY_NAME = {re.sub(r'\s+', '', c['dart']).lower(): t for t, c in COMPANIES.items()}

# Title -> (kind, trust). Spaces are removed before matching. Order matters: the trust forms before the plain ones.
TITLES = (
    (re.compile(r'자기주식취득신탁계약체결결정'), 'decision', 1),
    (re.compile(r'자기주식취득결정'), 'decision', 0),
    (re.compile(r'신탁계약해지결과보고서'), 'completed', 1),
    (re.compile(r'자기주식취득결과보고서'), 'completed', 0),
)
CORRECTION = re.compile(r'^\[[^\]]*\]')          # [기재정정] [첨부정정] [첨부추가] ...
RSS_TITLE = re.compile(r'^(?:\((?:유가|코스닥|코넥스|기타)\)\s*)?(.+?)\s+-\s+(.+)$')

SCHEMA = """
CREATE TABLE IF NOT EXISTS ownership_dart_filings(rcept_no TEXT PRIMARY KEY, ticker TEXT, kind TEXT, trust INTEGER, title TEXT,
  filed TEXT, correction INTEGER, source TEXT, seen_at TEXT, amount_krw REAL, planned_start TEXT, planned_end TEXT, purpose TEXT,
  detail_status TEXT, detail_tries INTEGER DEFAULT 0, detail_at TEXT);
"""
STATE = {'rssAt': 0.0, 'lastRss': None}


def schema(db):
    db.executescript(SCHEMA)


def now_utc():
    return datetime.now(timezone.utc)


def iso(moment=None):
    return (moment or now_utc()).isoformat(timespec='seconds').replace('+00:00', 'Z')


def viewer_url(rcept_no):
    """The link people open (never fetched here: robots.txt disallows the viewer)."""
    return 'https://dart.fss.or.kr/dsaf001/main.do?rcpNo=' + rcept_no


def classify(title):
    """(kind, trust, correction) for a treasury-stock buyback title, else None."""
    if not isinstance(title, str):
        return None
    flat = re.sub(r'\s+', '', title)
    correction = 1 if CORRECTION.match(flat) else 0
    if '처분' in flat or '소각' in flat:
        return None
    for pattern, kind, trust in TITLES:
        if pattern.search(flat):
            if kind == 'completed' and trust and '자기주식' not in flat:
                return None  # a trust termination report not about a treasury-stock trust
            return kind, trust, correction
    return None


def filed_day(rcept_no):
    """YYYY-MM-DD from the 14-digit receipt number (its first eight digits are the filing day in Korea)."""
    try:
        return date(int(rcept_no[:4]), int(rcept_no[4:6]), int(rcept_no[6:8])).isoformat()
    except ValueError:
        return None


def company_of(name):
    return BY_NAME.get(re.sub(r'\s+', '', name or '').lower())


def rss_filings(body):
    """[(ticker, rcept_no, title)] of the two companies' buyback filings in the RSS body."""
    if not isinstance(body, (bytes, bytearray)) or not body or len(body) > 600_000 or b'<!DOCTYPE' in body[:2000].upper() or b'<!ENTITY' in body.upper():
        return []
    try:
        root = ElementTree.fromstring(bytes(body))
    except ElementTree.ParseError:
        return []
    found = []
    for item in root.iter('item'):
        raw = (item.findtext('title') or '').strip()
        link = (item.findtext('link') or item.findtext('guid') or '').strip()
        match = RSS_TITLE.match(raw)
        creator = (item.findtext('{http://purl.org/dc/elements/1.1/}creator') or '').strip()
        ticker = company_of(creator) or (company_of(match[1]) if match else None)
        number = re.search(r'[?&]rcpNo=(\d{14})(?:&|$)', link)
        if not ticker or not number or not link.startswith(('https://dart.fss.or.kr/', 'http://dart.fss.or.kr/')):
            continue
        title = match[2] if match else raw
        if classify(title):
            found.append((ticker, number[1], title[:200]))
    return found


def store(db, ticker, rcept_no, title, source, now=None):
    """One filing, once (the RSS and the API list write the same receipt number). Returns 1 when new."""
    kind = classify(title)
    day = filed_day(rcept_no)
    if not kind or not day or ticker not in COMPANIES:
        return 0
    return db.execute('INSERT OR IGNORE INTO ownership_dart_filings(rcept_no, ticker, kind, trust, title, filed, correction, source, seen_at) '
                      'VALUES(?,?,?,?,?,?,?,?,?)', (rcept_no, ticker, kind[0], kind[1], title[:200], day, kind[2], source, iso(now))).rowcount


def rss_interval(now):
    korea = now.astimezone(KOREA)
    return RSS_BUSY_SECONDS if korea.weekday() < 5 and 7 <= korea.hour < 20 else RSS_QUIET_SECONDS


def rss_once(ownership_path, now=None, reader=None, connect=None):
    """Read the keyless RSS when due and store new buyback filings. Returns the number added (0 when not due or on any error)."""
    now = now or now_utc()
    if time.monotonic() - STATE['rssAt'] < rss_interval(now):
        return 0
    STATE['rssAt'] = time.monotonic()
    if reader is None:
        import dart_watch
        reader = dart_watch.fetch
    try:
        found = rss_filings(reader())
        STATE['lastRss'] = 'ok'
    except Exception:
        STATE['lastRss'] = 'error'
        return 0
    if not found:
        return 0
    if connect is None:
        import ownership_data
        connect = ownership_data.connect
    db = connect(ownership_path)
    try:
        schema(db)
        added = sum(store(db, ticker, number, title, 'rss', now) for ticker, number, title in found)
    finally:
        db.close()
    if added:
        print(json.dumps({'event': 'dart-buybacks', 'source': 'rss', 'added': added}), flush=True)
    return added


# ---- with OPENDART_API_KEY ---------------------------------------------------------------------------------------------------

def _won(value):
    """'2,000,000,000,000' -> 2e12; '-' or blank -> None."""
    digits = re.sub(r'[,\s]', '', str(value or ''))
    return float(digits) if re.fullmatch(r'\d+(?:\.\d+)?', digits) and float(digits) > 0 else None


def _day(value):
    """'2026년 08월 20일' / '2026.08.20' / '2026-08-20' / '20260820' -> '2026-08-20'."""
    m = re.search(r'(20\d\d)\s*[.\-년/]?\s*(\d{1,2})\s*[.\-월/]?\s*(\d{1,2})', str(value or ''))
    if not m:
        return None
    try:
        return date(int(m[1]), int(m[2]), int(m[3])).isoformat()
    except ValueError:
        return None


def decision_details(item, trust):
    """(amount_krw, start, end, purpose) from one tsstkAqDecsn / tsstkAqTrctrCnsDecsn list item."""
    if trust:
        return _won(item.get('ctr_prc')), _day(item.get('ctr_pd_bgd')), _day(item.get('ctr_pd_edd')), (item.get('ctr_pp') or '')[:200]
    common, other = _won(item.get('aqpln_prc_ostk')), _won(item.get('aqpln_prc_estk'))
    amount = (common or 0) + (other or 0) or None
    return amount, _day(item.get('aqexpd_bgd')), _day(item.get('aqexpd_edd')), (item.get('aq_pp') or '')[:200]


TOTAL = re.compile(r'(?:취득\s*(?:가액|금액)\s*(?:총액|합계)|총\s*취득\s*(?:가액|금액)|취득\s*총액)[^0-9]{0,40}?(\d{1,3}(?:,\d{3}){2,})\s*원?')


def acquired_total(text):
    """The acquired total (KRW) stated in a result report: only when the report states exactly one distinct total; otherwise None."""
    found = {float(m[1].replace(',', '')) for m in TOTAL.finditer(' '.join((text or '').split()))}
    return found.pop() if len(found) == 1 else None


def _range(today):
    return (today - timedelta(days=LOOKBACK_DAYS)).strftime('%Y%m%d'), today.strftime('%Y%m%d')


def run_enrich(db, call_fn=None, today=None, document_fn=None):
    """The OpenDART pass ('dart' job). Returns a short detail string; 'no-key' (and no request) without a valid key."""
    import dart_api
    if call_fn is None:
        if dart_api.key()[0] != 'set':
            return 'no-key'
        call_fn = dart_api.call
    document_fn = document_fn or (lambda number: dart_api.document_text(number, call_fn))
    schema(db)
    today = today or datetime.now(KOREA).date()
    start, end = _range(today)
    listed = enriched = 0
    for ticker, company in COMPANIES.items():
        # 1. the filing list: B = 주요사항보고 (decisions), E = 기타공시 (E001 자기주식취득/처분, E002 신탁계약체결/해지: result reports)
        for kind_code in ('B', 'E'):
            page = 1
            while page <= 5:
                data = call_fn('list.json', {'corp_code': company['corp'], 'bgn_de': start, 'end_de': end, 'pblntf_ty': kind_code,
                                             'page_no': str(page), 'page_count': '100'})
                for item in data.get('list') or []:
                    number = item.get('rcept_no') if isinstance(item, dict) else None
                    if isinstance(number, str) and re.fullmatch(r'\d{14}', number) and item.get('corp_code') == company['corp']:
                        listed += store(db, ticker, number, item.get('report_nm') or '', 'list')
                if page >= int(data.get('total_page') or 1):
                    break
                page += 1
        # 2. decision figures: one call per report type covers every decision in the year
        for path, trust in (('tsstkAqDecsn.json', 0), ('tsstkAqTrctrCnsDecsn.json', 1)):
            data = call_fn(path, {'corp_code': company['corp'], 'bgn_de': start, 'end_de': end})
            for item in data.get('list') or []:
                number = item.get('rcept_no') if isinstance(item, dict) else None
                if not isinstance(number, str):
                    continue
                amount, begin, finish, purpose = decision_details(item, trust)
                enriched += db.execute("UPDATE ownership_dart_filings SET amount_krw=?, planned_start=?, planned_end=?, purpose=?, detail_status='ok', "
                                       "detail_at=? WHERE rcept_no=? AND kind='decision'", (amount, begin, finish, purpose, iso(), number)).rowcount
    # 3. result reports: the acquired total from the report's own text (a few tries each, then left without an amount)
    for (number,) in db.execute("SELECT rcept_no FROM ownership_dart_filings WHERE kind='completed' AND correction=0 AND amount_krw IS NULL "
                                "AND coalesce(detail_tries,0)<? AND filed>=?", (DOCUMENT_TRIES, (today - timedelta(days=LOOKBACK_DAYS)).isoformat())).fetchall():
        try:
            total = acquired_total(document_fn(number))
            status = 'ok' if total else 'no-total'
        except Exception as error:
            total, status = None, ('error:' + str(error))[:40]
        db.execute('UPDATE ownership_dart_filings SET amount_krw=?, detail_status=?, detail_tries=coalesce(detail_tries,0)+1, detail_at=? WHERE rcept_no=?',
                   (total, status, iso(), number))
        enriched += bool(total)
    return f'listed={listed}:enriched={enriched}'


# ---- the page ---------------------------------------------------------------------------------------------------------------

def payload_rows(db, today):
    """Buyback rows for クジラの足あと (same shape as the SEC rows, amounts in KRW, each with its DART link)."""
    try:
        schema(db)
    except Exception:
        return []
    since = (today - timedelta(days=LOOKBACK_DAYS)).isoformat()
    rows = db.execute("SELECT rcept_no, ticker, kind, trust, filed, amount_krw, planned_start, planned_end FROM ownership_dart_filings "
                      "WHERE correction=0 AND filed>=? ORDER BY filed DESC, rcept_no DESC", (since,)).fetchall()
    decisions = [r for r in rows if r[2] == 'decision']
    out = []
    for number, ticker, kind, trust, filed, amount, begin, finish in rows:
        company = COMPANIES.get(ticker)
        if not company:
            continue
        row = {'ticker': ticker, 'ja': company['ja'], 'en': company['en'], 'kind': 'authorization' if kind == 'decision' else 'completed',
               'date': filed, 'amount': amount, 'currency': 'KRW', 'trust': bool(trust), 'url': viewer_url(number)}
        if kind == 'decision':
            if begin:
                row['start'] = begin
            if finish:
                row['end'] = finish
        else:
            # the plan this report closes: the newest decision of the same company and form filed before it
            plan = next((d for d in decisions if d[1] == ticker and d[3] == trust and d[4] <= filed), None)
            if plan and plan[7]:
                row['plannedEnd'] = plan[7]
        out.append(row)
    return out
