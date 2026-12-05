"""大量保有の届出 (owner, Dec 3): a 5%-plus holder's Schedule 13G / 13D on one of the 22 watched companies, as a company headline.

The owner saw "Jane Street discloses a 5%+ stake (13G) in …" and wants the same for 監視22銘柄. Each watched company's SEC submissions
list (data.sec.gov) names every Schedule 13G / 13D in which it is the SUBJECT company, but also those it filed itself as a holder (NVIDIA
filed a 13G on Nebius; SK hynix a 13D on Penguin Solutions). So every candidate's own document is read and kept only when its issuer CIK
is the watched company's.

Forms: "SC 13G", "SC 13G/A", "SC 13D", "SC 13D/A" (until Dec 18, 2024) and EDGAR's structured successors "SCHEDULE 13G", "SCHEDULE 13G/A",
"SCHEDULE 13D", "SCHEDULE 13D/A" (XML primary document with the issuer CIK, the reporting persons and the percent of class). A legacy
(non-XML) filing is identified from its EDGAR header (subject company and filer); it has no percent in the title.

A kept filing becomes one row of the company headline table (company_wire, source "sec") with its Japanese title already written here
from fixed wording, so it is never sent to the translator and appears where the company headlines appear: 監視22銘柄's live news and
ハイテク速報, under the same FREE / PRO rules as every other company headline (FREE: 30 minutes late, the latest five, headlines only).

Duplicates: each accession is judged once per company (large_holder_filings). An amendment (/A) is news when it reports a different
percent from that holder's previous filing on the company seen here (or when there is none); one that repeats the same percent is kept
out. Only filings accepted in the last LOOKBACK_HOURS are published, so the first run does not post years of history.

SEC fair access: the monitor's own SEC settings (monitor.sec_user_agent with the contact address, the process-wide 8 requests a second
window, and the shared pause after a 403/429). One pass over the roster every POLL_SECONDS: about 22 small JSON reads, plus one document
per new filing. LARGE_HOLDER_FILINGS_ENABLED=false stops it.
"""
from datetime import datetime, timedelta, timezone
import json
import os
import re
import xml.etree.ElementTree as ET
from urllib.error import HTTPError
from urllib.request import Request, build_opener

import company_wire
import monitor

FORMS = frozenset({'SC 13G', 'SC 13G/A', 'SC 13D', 'SC 13D/A',
                   'SCHEDULE 13G', 'SCHEDULE 13G/A', 'SCHEDULE 13D', 'SCHEDULE 13D/A'})
SOURCE = 'sec'
POLL_SECONDS = 600
LOOKBACK_HOURS = 72
MAX_DOCUMENTS_PER_PASS = 30
MAX_ATTEMPTS = 3
MAX_BYTES = 2_000_000
SUBMISSIONS_MAX_BYTES = 8_000_000
ACCESSION = re.compile(r'^\d{10}-\d{2}-\d{6}$')
DOCUMENT = re.compile(r'^(?:[A-Za-z0-9_]+/)?[A-Za-z0-9][A-Za-z0-9._-]{0,254}$')

# Well-known holders, written the way the Japanese financial press writes them (first match wins; matched on the filer's name).
HOLDERS = (
    (r'jane street', 'Jane Street', 'ジェーン・ストリート'),
    (r'vanguard', 'Vanguard', 'バンガード'),
    (r'blackrock', 'BlackRock', 'ブラックロック'),
    (r'state street', 'State Street', 'ステート・ストリート'),
    (r'\bfmr\b|fidelity', 'Fidelity', 'フィデリティ'),
    (r'capital (?:research|world|international|group)', 'Capital Group', 'キャピタル・グループ'),
    (r't\.? ?rowe price', 'T. Rowe Price', 'T・ロウ・プライス'),
    (r'morgan stanley', 'Morgan Stanley', 'モルガン・スタンレー'),
    (r'goldman sachs', 'Goldman Sachs', 'ゴールドマン・サックス'),
    (r'jp ?morgan', 'JPMorgan', 'JPモルガン'),
    (r'citadel', 'Citadel', 'シタデル'),
    (r'susquehanna', 'Susquehanna', 'サスケハナ'),
    (r'berkshire hathaway', 'Berkshire Hathaway', 'バークシャー・ハザウェイ'),
    (r'softbank', 'SoftBank', 'ソフトバンク'),
    (r'ark (?:investment|invest)', 'ARK Invest', 'アーク・インベスト'),
    (r'geode capital', 'Geode Capital', 'ジオード・キャピタル'),
    (r'wellington management', 'Wellington', 'ウェリントン'),
    (r'invesco', 'Invesco', 'インベスコ'),
    (r'norges bank', 'Norges Bank', 'ノルウェー銀行'),
    (r'bank of america', 'Bank of America', 'バンク・オブ・アメリカ'),
    (r'\bubs\b', 'UBS', 'UBS'),
    (r'baillie gifford', 'Baillie Gifford', 'ベイリー・ギフォード'),
    (r'nvidia', 'NVIDIA', 'エヌビディア'),
    (r'microsoft', 'Microsoft', 'マイクロソフト'),
    (r'alphabet|google', 'Alphabet', 'アルファベット'),
    (r'sk hynix', 'SK hynix', 'SKハイニックス'),
)
SUFFIX = re.compile(r'(?:[\s,]+(?:LLC|L\.?L\.?C\.?|INC\.?|INCORPORATED|CORP\.?|CORPORATION|CO\.?|COMPANY|LTD\.?|LIMITED|L\.?P\.?|LLP|PLC|N\.?V\.?|S\.?A\.?|AG|SE|GMBH|AB|ASA|/[A-Z]{2}/?))+\s*$', re.I)


def enabled(env=None):
    env = os.environ if env is None else env
    return (env.get('LARGE_HOLDER_FILINGS_ENABLED') or 'true').strip().lower() != 'false'


def schema(db):
    company_wire.schema(db)
    company_wire.schema_translation(db)
    db.execute('''CREATE TABLE IF NOT EXISTS large_holder_filings(
      ticker TEXT NOT NULL, accession TEXT NOT NULL, form TEXT NOT NULL, accepted_at TEXT, status TEXT NOT NULL,
      filer_key TEXT, filer_name TEXT, percent REAL, attempts INTEGER NOT NULL DEFAULT 0, checked_at TEXT NOT NULL,
      PRIMARY KEY(ticker, accession))''')


def roster_ciks():
    """{ticker: cik} for the 22 watched companies: the CIK of the monitor's SEC source, else the ownership job's CIK list."""
    import ownership_data
    fallback = {}
    try:
        fallback = ownership_data.cik_map()
    except Exception:
        pass
    out = {}
    for ticker in company_wire.roster():
        provider = monitor.PROVIDERS.get(ticker) or {}
        cik = next((s.get('cik') for s in provider.get('supplementalSources', [])
                    if s.get('format') == 'sec-json' and re.fullmatch(r'\d{10}', str(s.get('cik') or ''))), None)
        cik = int(cik) if cik else fallback.get(ticker)
        if cik:
            out[ticker] = int(cik)
    return out


def company_name(ticker):
    name = str((monitor.PROVIDERS.get(ticker) or {}).get('name') or ticker)
    return name.split(' / ')[0].strip() or ticker


# ---- SEC requests (the monitor's fair-access settings) ------------------------------------------------------------------------

def sec_fetch(url, limit=MAX_BYTES):
    """One SEC GET with the monitor's declared User-Agent, request window and shared pause. Raises on any failure."""
    if not monitor.is_sec_url(url) or not url.startswith('https://'):
        raise ValueError('not-sec')
    monitor.SEC_ACCESS.check()
    headers = {'User-Agent': monitor.sec_user_agent(), 'Accept': 'application/json,application/xml,text/xml,text/html'}
    monitor.wait_for_source_courtesy(url)
    try:
        with build_opener(monitor.NoRedirects()).open(Request(url, headers=headers), timeout=20) as response:
            body = response.read(limit + 1)
    except HTTPError as exc:
        if exc.code in (403, 429):
            monitor.SEC_ACCESS.failed(f'http-{exc.code}', monitor.retry_after_seconds(exc))
        raise
    monitor.SEC_ACCESS.succeeded()
    if not body or len(body) > limit:
        raise ValueError('empty-or-oversized')
    return body


# ---- parsing ---------------------------------------------------------------------------------------------------------------------

def candidates(submissions):
    """The submissions list's Schedule 13G / 13D rows: [{form, accession, acceptedAt, document}], newest first as listed."""
    recent = ((submissions or {}).get('filings') or {}).get('recent') or {}
    columns = [recent.get(k) for k in ('form', 'accessionNumber', 'acceptanceDateTime', 'primaryDocument')]
    if not all(isinstance(c, list) for c in columns):
        return []
    out = []
    for form, accession, accepted, document in zip(*columns):
        if form not in FORMS or not isinstance(accession, str) or not ACCESSION.fullmatch(accession):
            continue
        out.append({'form': form, 'accession': accession, 'acceptedAt': accepted_time(accepted),
                    'document': document if isinstance(document, str) and DOCUMENT.fullmatch(document) else ''})
    return out


def accepted_time(value):
    try:
        parsed = datetime.fromisoformat(str(value).replace('Z', '+00:00'))
    except ValueError:
        return None
    return parsed.astimezone(timezone.utc) if parsed.tzinfo else None


def _local(tag):
    return tag.rsplit('}', 1)[-1]


def _texts(root, *names):
    wanted = set(names)
    return [(node.text or '').strip() for node in root.iter() if _local(node.tag) in wanted and (node.text or '').strip()]


def _percent(text):
    try:
        value = float(str(text).replace('%', '').strip())
    except ValueError:
        return None
    return value if 0 <= value <= 100 else None


def parse_schedule_xml(content):
    """{issuerCik, filerName, filerKey, percent} from a structured SCHEDULE 13G / 13D primary document (any namespace prefix)."""
    head = content[:4096].lower()
    if b'<!doctype' in head or b'<!entity' in content.lower():
        raise ValueError('unsafe-xml')
    root = ET.fromstring(content)
    issuer = next(iter(_texts(root, 'issuerCik', 'issuerCIK')), '')
    if not re.fullmatch(r'\d{1,10}', issuer):
        raise ValueError('no-issuer')
    names = _texts(root, 'reportingPersonName')
    filer = next(iter(_texts(root, 'cik')), '')
    # Item 4 (13G) states the filing's own percent; otherwise the first reporting person's (the cover page lists the parent first).
    item4 = next((node for node in root.iter() if _local(node.tag) == 'item4'), None)
    # ("See Row 11 of cover page" in Item 4 sends the reader to the cover page.)
    own = [p for p in (_percent(t) for t in _texts(item4, 'classPercent')) if p is not None] if item4 is not None else []
    cover = [p for p in (_percent(t) for t in _texts(root, 'classPercent', 'percentOfClass')) if p is not None]
    percent = next(iter(own or cover), None)
    name = names[0] if names else ''
    return {'issuerCik': int(issuer), 'filerName': name, 'filerKey': (filer.lstrip('0') or name.lower())[:80], 'percent': percent}


def parse_header(content):
    """{issuerCik, filerName, filerKey, percent: None} from a legacy filing's EDGAR header (…-index-headers.html)."""
    text = re.sub(r'<[^>]+>', '\n', content.decode('utf-8', 'replace'))
    subject = re.search(r'SUBJECT COMPANY:(.*?)(?:FILED BY:|$)', text, re.S)
    filed_by = re.search(r'FILED BY:(.*?)(?:</SEC-HEADER>|$)', text, re.S)
    issuer = re.search(r'CENTRAL INDEX KEY:\s*(\d{1,10})', subject[1]) if subject else None
    if not issuer:
        raise ValueError('no-issuer')
    name = re.search(r'COMPANY CONFORMED NAME:\s*([^\n]+)', filed_by[1]) if filed_by else None
    filer = re.search(r'CENTRAL INDEX KEY:\s*(\d{1,10})', filed_by[1]) if filed_by else None
    filer_name = ' '.join(name[1].split()) if name else ''
    return {'issuerCik': int(issuer[1]), 'filerName': filer_name,
            'filerKey': (filer[1].lstrip('0') if filer else filer_name.lower())[:80], 'percent': None}


# ---- titles ----------------------------------------------------------------------------------------------------------------------

def holder_names(name):
    """(English, Japanese) display names of a filer: a well-known holder's usual name, else its own name without the legal suffix."""
    for pattern, english, japanese in HOLDERS:
        if re.search(pattern, name or '', re.I):
            return english, japanese
    plain = SUFFIX.sub('', ' '.join((name or '').split())).strip(' ,.') or 'A holder'
    if plain.isupper() and len(plain) > 4:
        plain = ' '.join(w if len(w) <= 3 else w.capitalize() for w in plain.split())
    return plain, plain


def figure(percent):
    return f'{percent:.2f}'.rstrip('0').rstrip('.')


def titles(ticker, form, filer_name, percent):
    """(English, Japanese) headline: who, which stock, how much. Plain and short (owner: 「ジェーン・ストリートがNVDA株を5%超保有」)."""
    en_name, ja_name = holder_names(filer_name)
    owner = en_name + ("'" if en_name.endswith('s') else "'s")
    company = company_name(ticker)
    amendment = form.endswith('/A')
    tag_en = ' (13D)' if '13D' in form else ''
    tag_ja = '（13D）' if '13D' in form else ''
    if percent is not None and percent < 5:
        return (f"{owner} {company} ({ticker}) stake falls below 5% ({figure(percent)}%){tag_en}",
                f'{ja_name}の{ticker}株保有比率が5%未満に（{figure(percent)}%）{tag_ja}')
    if amendment:
        if percent is None:
            return (f'{en_name} amends large-holder filing on {company} ({ticker}){tag_en}',
                    f'{ja_name}が{ticker}株の大量保有報告を変更{tag_ja}')
        return (f"{owner} {company} ({ticker}) stake now {figure(percent)}%{tag_en}",
                f'{ja_name}の{ticker}株保有比率が{figure(percent)}%に{tag_ja}')
    if percent is None:
        return (f'{en_name} discloses 5%+ stake in {company} ({ticker}){tag_en}', f'{ja_name}が{ticker}株を5%超保有{tag_ja}')
    return (f'{en_name} discloses {figure(percent)}% stake in {company} ({ticker}){tag_en}',
            f'{ja_name}が{ticker}株を{figure(percent)}%保有{tag_ja}')


# ---- one pass ------------------------------------------------------------------------------------------------------------------

def document_url(cik, accession, document):
    return f'https://www.sec.gov/Archives/edgar/data/{int(cik)}/{accession.replace("-", "")}/{document}'


def read_filing(cik, filing, fetch):
    """The parsed filing (raises when it cannot be read)."""
    document = filing['document']
    if document.lower().endswith('.xml'):
        # "xslSCHEDULE_13G_X02/primary_doc.xml" is the rendered page; the XML itself sits beside the folder.
        return parse_schedule_xml(fetch(document_url(cik, filing['accession'], document.rsplit('/', 1)[-1])))
    return parse_header(fetch(document_url(cik, filing['accession'], f"{filing['accession']}-index-headers.html")))


def previous_percent(db, ticker, filer_key):
    row = db.execute('''SELECT percent FROM large_holder_filings WHERE ticker=? AND filer_key=? AND status IN ('published','unchanged')
                        ORDER BY accepted_at DESC LIMIT 1''', (ticker, filer_key)).fetchone()
    return (True, row[0]) if row else (False, None)


def mark(db, ticker, filing, status, now, parsed=None, attempts=0):
    parsed = parsed or {}
    db.execute('''INSERT INTO large_holder_filings(ticker, accession, form, accepted_at, status, filer_key, filer_name, percent, attempts, checked_at)
                  VALUES(?,?,?,?,?,?,?,?,?,?) ON CONFLICT(ticker, accession) DO UPDATE SET status=excluded.status,
                  filer_key=excluded.filer_key, filer_name=excluded.filer_name, percent=excluded.percent, attempts=excluded.attempts,
                  checked_at=excluded.checked_at''',
               (ticker, filing['accession'], filing['form'], filing['acceptedAt'].isoformat() if filing['acceptedAt'] else None, status,
                parsed.get('filerKey'), parsed.get('filerName'), parsed.get('percent'), attempts, now.isoformat()))


def publish(db, ticker, cik, filing, parsed, now):
    """One company headline row with its fixed Japanese title (never sent to the translator). Returns True when it was new."""
    title_en, title_ja = titles(ticker, filing['form'], parsed['filerName'], parsed['percent'])
    key = f"sec13:{ticker}:{filing['accession']}"
    article = company_wire.article_id(title_en + ' ' + filing['accession'])
    url = document_url(cik, filing['accession'], filing['document'] or f"{filing['accession']}-index.htm")
    publisher = 'SEC EDGAR (' + filing['form'].replace('SC ', 'Schedule ').replace('SCHEDULE ', 'Schedule ') + ')'
    cursor = db.execute('''INSERT OR IGNORE INTO company_wire(key, ticker, source, title, publisher, url, origin, published_at, first_seen_at, article)
                           VALUES(?,?,?,?,?,?,?,?,?,?)''',
                        (key, ticker, SOURCE, title_en, publisher, url, 'third-party', filing['acceptedAt'].isoformat(), now.isoformat(), article))
    db.execute('''INSERT OR IGNORE INTO company_wire_article_ja(article, title_ja, short_ja, model, created_at) VALUES(?,?,?,?,?)''',
               (article, title_ja, title_ja if len(title_ja) <= 22 else '', 'fixed-wording', now.isoformat()))
    return cursor.rowcount > 0


def process_company(db, ticker, cik, submissions, fetch, now, budget):
    """Judge one company's new Schedule 13G / 13D rows. Returns (published, documents read)."""
    published = read = 0
    since = now - timedelta(hours=LOOKBACK_HOURS)
    for filing in reversed(candidates(submissions)):  # oldest first, so an amendment is compared with the filing before it
        row = db.execute('SELECT status, attempts FROM large_holder_filings WHERE ticker=? AND accession=?',
                         (ticker, filing['accession'])).fetchone()
        if row and row[0] != 'error':
            continue
        attempts = row[1] if row else 0
        if filing['acceptedAt'] is None or filing['acceptedAt'] < since:
            mark(db, ticker, filing, 'old', now)
            db.commit()
            continue
        if read >= budget:
            break
        read += 1
        try:
            parsed = read_filing(cik, filing, fetch)
        except Exception:
            mark(db, ticker, filing, 'error' if attempts + 1 < MAX_ATTEMPTS else 'unreadable', now, attempts=attempts + 1)
            db.commit()
            continue
        if parsed['issuerCik'] != int(cik):
            mark(db, ticker, filing, 'not-subject', now, parsed)  # the company filed it as a holder of another company's shares
            db.commit()
            continue
        if filing['form'].endswith('/A'):
            seen, before = previous_percent(db, ticker, parsed['filerKey'])
            if seen and parsed['percent'] is not None and before is not None and round(before, 2) == round(parsed['percent'], 2):
                mark(db, ticker, filing, 'unchanged', now, parsed)
                db.commit()
                continue
        published += publish(db, ticker, cik, filing, parsed, now)
        mark(db, ticker, filing, 'published', now, parsed)
        db.commit()
    return published, read


def run_once(db, fetch=sec_fetch, now=None, ciks=None):
    """One pass over the watched companies. Returns {status, published, documents, errors}."""
    now = now or datetime.now(timezone.utc)
    schema(db)
    db.commit()  # every write is committed before the next SEC request: no write lock is held across the network (Nov 22 incident)
    ciks = roster_ciks() if ciks is None else ciks
    published = documents = errors = 0
    for ticker, cik in ciks.items():
        try:
            submissions = json.loads(fetch(f'https://data.sec.gov/submissions/CIK{int(cik):010d}.json', SUBMISSIONS_MAX_BYTES))
        except Exception:
            errors += 1
            continue
        added, read = process_company(db, ticker, cik, submissions, fetch, now, max(0, MAX_DOCUMENTS_PER_PASS - documents))
        published += added
        documents += read
    return {'status': 'ok' if errors < len(ciks) or not ciks else 'error', 'published': published, 'documents': documents, 'errors': errors}
