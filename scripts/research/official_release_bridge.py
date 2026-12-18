"""Project fetched issuer releases into the existing headline/translation queue.

Only metadata is projected. Research drafts, evidence bodies and approvals remain
private. No additional network requests or provider-budget changes are involved.
"""
from datetime import datetime, timedelta, timezone
import hashlib
import json
import re
from urllib.parse import urlsplit

import monitor
import news_policy
import release_freshness

PREFIX = 'primary-ir-'
VERTIV_DATELINE_LIMIT = 12000
# These newly admitted routes cannot downgrade to legacy headline-only policy
# by removing a configuration flag. This is source scope, never article scope.
CURRENT_DOCUMENT_SOURCES = frozenset({'microsoft-blog'})
POLICY_FIELDS = ('id', 'enabled', 'kind', 'officialUpdates', 'requireCurrentDocument', 'allowedHosts', 'tickers', 'publisherArticleCategories',
                 'articleBodyClass', 'url', 'format')
EVENT_IDENTITY_FIELDS = ('id', 'source_id', 'url', 'sha', 'title', 'published_at', 'published_on',
                         'observed_at', 'tickers_json', 'event_kind', 'truncated')


def vertiv_retained_publication_date(ticker, url, text):
    """Recover only Vertiv's issuer dateline from retained IR release evidence."""
    if ticker != 'VRT' or not isinstance(text, str):
        return None
    try:
        parsed = urlsplit(url)
    except (TypeError, ValueError):
        return None
    if (parsed.scheme != 'https' or parsed.netloc != 'investors.vertiv.com'
            or parsed.query or parsed.fragment):
        return None
    path = re.fullmatch(r'/news/news-details/(\d{4})/Vertiv-[A-Za-z0-9-]+/default\.aspx', parsed.path)
    if not path:
        return None
    # This is the verified release's PRNewswire dateline, not a generic date
    # search. Refuse other/partial datelines rather than selecting one date out
    # of a mixed article or related-release excerpt.
    excerpt = text[:VERTIV_DATELINE_LIMIT]
    markers = re.findall(r'/\s*PRNewswire\s*/', excerpt, re.I)
    datelines = list(re.finditer(
        r'^[ \t]*COLUMBUS\s*,\s*Ohio\s*,\s*'
        r'(?P<month>[A-Za-z]+)\.?\s+(?P<day>\d{1,2})\s*,\s*(?P<year>\d{4})'
        r'\s+/\s*PRNewswire\s*/\s*(?:--|\u2013|\u2014)\s*'
        r'Vertiv\s+Holdings\s+Co\.?\s*\(\s*NYSE\s*:\s*VRT\s*\)(?=[\s,.])',
        excerpt, re.I | re.M,
    ))
    if not datelines or len(datelines) != len(markers):
        return None
    months = {name: number for number, name in enumerate(
        'january february march april may june july august september october november december'.split(), 1
    )}
    dates = set()
    for dateline in datelines:
        if dateline['year'] != path[1] or not excerpt[dateline.end():].strip():
            return None
        try:
            dates.add(datetime(int(dateline['year']), months[dateline['month'].lower()],
                               int(dateline['day'])).date().isoformat())
        except (KeyError, ValueError):
            return None
    return dates.pop() if len(dates) == 1 else None


def publishers():
    return [{'id': PREFIX + ticker, 'name': provider['name'] + ' IR',
             'kind': 'publisher-update', 'officialUpdates': True,
             'allowedHosts': provider['allowedHosts'], 'tickers': [ticker]}
            for ticker, provider in monitor.PROVIDERS.items()]


def revision(title, body_sha, published_on):
    return hashlib.sha256(json.dumps([title, body_sha, published_on], ensure_ascii=False).encode()).hexdigest()


def primary_owned_urls(db, urls):
    """Resolve exact issuer ownership, including withdrawn/stale retained rows.

    Ownership precedes publication eligibility. A supplemental discovery must
    never become a fallback for a held primary, or replace its source clocks.
    The URL-bound lookups use existing indexes, not a scan per candidate; they
    deliberately have no publication window, status or current-SHA filter.
    """
    urls = list(dict.fromkeys(urls))
    owned = set()
    if not urls:
        return owned
    tables = {r[0] for r in db.execute(
        "SELECT name FROM sqlite_master WHERE name IN ('sources','signal_events')")}
    providers = {PREFIX + ticker: ticker for ticker in monitor.PROVIDERS}
    for start in range(0, len(urls), 400):
        batch = urls[start:start + 400]
        marks = ','.join('?' for _ in batch)
        if 'sources' in tables:
            for row in db.execute(f'SELECT url,ticker FROM sources WHERE url IN ({marks})', batch):
                if monitor.article_url(row['url'], row['ticker']) == row['url']:
                    owned.add(row['url'])
        retained = [url for url in batch if url not in owned]
        if 'signal_events' in tables and retained:
            marks = ','.join('?' for _ in retained)
            source_marks = ','.join('?' for _ in providers)
            for row in db.execute(f'''SELECT DISTINCT source_id,url,tickers_json FROM signal_events
              WHERE source_id IN ({source_marks}) AND url IN ({marks})''', [*providers, *retained]):
                ticker = providers[row['source_id']]
                try:
                    matches = json.loads(row['tickers_json'])
                    if (isinstance(matches, list) and ticker in matches
                            and monitor.article_url(row['url'], ticker) == row['url']):
                        owned.add(row['url'])
                except (ValueError, TypeError):
                    continue
    return owned


def source_policy(source):
    return json.dumps({key: source.get(key) for key in POLICY_FIELDS}, sort_keys=True) if source else None


def bind_source_policy(row, source=None, *, db=None, reference=None, category_context=None, article_refresh=False):
    """Carry a private admission snapshot through unlocked fetch/model work."""
    if source is None:
        import signals
        source = next((s for s in signals.SOURCES if s['id'] == row['source_id']), None)
    result = dict(row)
    import feed_category_admission as categories
    if (row['source_id'] in CURRENT_DOCUMENT_SOURCES or categories.required(source, row['source_id'])
            or (source and source.get('requireCurrentDocument'))):
        result['_publication_source_policy'] = source_policy(source)
    if categories.required(source, row['source_id']):
        import signals
        decision = categories.decision(db, source, list(signals.ALIASES), row,
            reference or datetime.now(timezone.utc), context=category_context, article_refresh=article_refresh) if db is not None and source else {}
        result['_publication_category_token'] = decision.get('token')
    return result


def matches_public_snapshot(row, item, reference):
    """Recheck new-route metadata when a caller reuses a request's public list."""
    if row['source_id'].startswith(PREFIX):
        return True
    import signals
    source = next((s for s in signals.SOURCES if s['id'] == row['source_id']), None)
    try:
        # A changed source ID cannot downgrade a retained Microsoft snapshot
        # into a legacy publisher lane with a foreign URL or issuer. Preserve
        # existing reviewed discovery publishers, whose public name may differ.
        if (not item or not source or signals.safe_url(row['url'], source) != row['url']
                or row['url'] != item['url']
                or (source.get('officialUpdates') is True and item['publisher'] != source['name'])):
            return False
        if source.get('tickers'):
            tickers = [ticker for ticker in json.loads(row['tickers_json']) if ticker in source['tickers']][:5]
            if tickers != item['tickers']:
                return False
    except (ValueError, TypeError, KeyError):
        return False
    import feed_category_admission as categories
    if (row['source_id'] not in CURRENT_DOCUMENT_SOURCES and not categories.required(source, row['source_id'])
            and '_publication_source_policy' not in row.keys()):
        return True
    if not item or not news_policy.eligible(row['title']):
        return False
    try:
        def instant(value):
            parsed = datetime.fromisoformat(value.replace('Z', '+00:00'))
            return parsed.replace(tzinfo=parsed.tzinfo or timezone.utc).astimezone(timezone.utc)
        observed = instant(row['observed_at'])
        published = row['published_at'] or row['published_on']
        stamp = instant(published) if published else None
        cutoff = reference - timedelta(days=7)
        if (not cutoff <= observed <= reference or (stamp and not cutoff <= stamp <= reference)
                or (row['event_kind'] == 'baseline' and not published)):
            return False
        publication = {}
        if published and re.fullmatch(r'\d{4}-\d{2}-\d{2}', published):
            publication = {'publishedOn': published}
        elif published and re.search(r'T\d{2}:\d{2}.*(?:Z|[+-]\d{2}:\d{2})$', published):
            publication = {'publishedAt': stamp.isoformat()}
        return bool(row['url'] == item['url'] and news_policy.display_headline(row['title']) == item['title']
                    and observed.isoformat() == item['observedAt']
                    and publication == {key: item[key] for key in ('publishedAt', 'publishedOn') if key in item})
    except (ValueError, TypeError, KeyError):
        return False


def category_contexts(db, rows, *, sources=None):
    """Read each category snapshot once per bounded projection/transaction."""
    import signals
    import feed_category_admission as categories
    configured = {source['id']: source for source in (signals.SOURCES if sources is None else sources)
                  if categories.required(source)}
    return {source_id: categories.read_context(db, source, list(signals.ALIASES),
                [row for row in rows if row['source_id'] == source_id])
            for source_id, source in configured.items()
            if any(row['source_id'] == source_id for row in rows)}


SEC_HOSTS = {'www.sec.gov', 'data.sec.gov'}
MONTHLY_REVENUE_TITLE = re.compile(r'[A-Z][A-Za-z0-9&.\- ]{1,40} (?:January|February|March|April|May|June|July|August|September|October|November|December) 20\d{2} (?:Net )?Revenue Report')


def sec_results_title(evidence_kind, text):
    """Owner, Oct 11: several issuer IR sites refuse our server, so a company's
    earnings press release may reach us only as the exhibit 99.1 of its SEC
    8-K/6-K. Use the release's own heading, verbatim, and only when it is an
    earnings release; other SEC filings stay evidence, never headlines."""
    if not isinstance(text, str):
        return None
    if evidence_kind != 'sec-exhibit-99.1':
        # Owner, Oct 12: TSMC files its monthly revenue report as the 6-K
        # document itself (no exhibit). Use only that exact report heading.
        for line in text[:8000].splitlines()[:80]:
            line = ' '.join(line.split())
            if MONTHLY_REVENUE_TITLE.fullmatch(line):
                return line
        return None
    import release_watch
    for line in text[:4000].splitlines()[:40]:
        line = ' '.join(line.split())
        if (12 <= len(line) <= 220 and release_watch.EARNINGS_TITLE.search(line)
                and not release_watch.NOT_RELEASE.search(line) and re.search(r'[A-Za-z]{3}', line)):
            return line
    return None


def event_title(url, title, evidence_kind, text):
    """The headline an issuer event carries: the source title, or for an SEC
    filing the earnings heading of its exhibit (None when it has none)."""
    if urlsplit(url).hostname in SEC_HOSTS:
        return sec_results_title(evidence_kind, text)
    return title


def is_current(db, row, *, source=None, primary_urls=None, reference=None, category_context=None,
               require_fresh_category=False, article_refresh=False):
    if not row['source_id'].startswith(PREFIX):
        if primary_urls is None:
            primary_urls = primary_owned_urls(db, [row['url']])
        if row['url'] in primary_urls:
            return False
        if source is None:
            import signals
            source = next((s for s in signals.SOURCES if s['id'] == row['source_id']), None)
        import feed_category_admission as categories
        requires_category = (categories.required(source, row['source_id'])
                             or '_publication_category_token' in row.keys())
        requires_document = (requires_category or row['source_id'] in CURRENT_DOCUMENT_SOURCES
                             or '_publication_source_policy' in row.keys()
                             or (source and source.get('requireCurrentDocument')))
        if requires_document:
            import signals
            configured = next((s for s in signals.SOURCES if s['id'] == row['source_id']), None)
            if source is not None and source_policy(source) != source_policy(configured):
                return False
            source = configured
            if (not source or source.get('enabled') is False or source.get('officialUpdates') is not True
                    or source.get('requireCurrentDocument') is not True or source.get('kind') != 'publisher-update'
                    or not source.get('allowedHosts') or not source.get('tickers') or row['truncated']
                    or ('_publication_source_policy' in row.keys()
                        and row['_publication_source_policy'] != source_policy(source))):
                return False
            if requires_category:
                decision = categories.decision(db, source, list(signals.ALIASES), row,
                    reference or datetime.now(timezone.utc), primary_owned_urls=primary_urls,
                    expected_token=(row['_publication_category_token']
                        if '_publication_category_token' in row.keys() else None), context=category_context,
                    require_fresh=require_fresh_category, article_refresh=article_refresh)
                if (not decision['admitted'] or ('_publication_category_token' in row.keys()
                        and row['_publication_category_token'] is None)):
                    return False
            # Newly admitted issuer feeds must retain their own current source
            # identity. No body/copy proof is inherited from an exact-URL peer.
            current = db.execute('''SELECT d.sha,d.title FROM signal_documents d
              JOIN signal_events e ON e.id=? AND e.source_id=d.source_id AND e.url=d.url
              WHERE d.source_id=? AND d.url=? AND e.sha=? AND e.title=?
              AND e.published_at IS ? AND e.published_on IS ? AND e.observed_at=? AND e.truncated=0
              AND e.tickers_json=? AND e.event_kind=?''',
              (row['id'], row['source_id'], row['url'], row['sha'], row['title'], row['published_at'],
               row['published_on'], row['observed_at'], row['tickers_json'], row['event_kind'])).fetchone()
            try:
                import signals
                if signals.safe_url(row['url'], source) != row['url']:
                    return False
                tickers = json.loads(row['tickers_json'])
                return bool(current and current['sha'] == row['sha'] and current['title'] == row['title']
                            and isinstance(tickers, list) and any(
                                ticker in tickers and monitor.article_url(row['url'], ticker) == row['url']
                                for ticker in source.get('tickers', [])))
            except (ValueError, TypeError):
                return False
        return True
    current = db.execute('''SELECT s.title,s.sha256,s.published_on,s.status,s.evidence_kind,
      substr(r.extracted_text,1,4000) AS head FROM sources s
      LEFT JOIN source_revisions r ON r.url=s.url AND r.sha256=s.sha256 WHERE s.url=?''', (row['url'],)).fetchone()
    if not current or current['status'] in {'rejected', 'held'}:
        return False
    title = event_title(row['url'], current['title'], current['evidence_kind'], current['head'])
    return bool(title and revision(title, current['sha256'], current['published_on']) == row['sha'])


def sec_release_already_listed(db, row, title):
    """The company's own IR page already carries this earnings release."""
    import release_watch
    try:
        detected = datetime.fromisoformat(row['detected_at'].replace('Z', '+00:00'))
    except (AttributeError, ValueError):
        return True
    for other_title, other_url, observed in db.execute(
            'SELECT title,url,observed_at FROM signal_events WHERE source_id=?', (PREFIX + row['ticker'],)):
        try:
            other_at = datetime.fromisoformat(str(observed).replace('Z', '+00:00'))
        except ValueError:
            continue
        if (urlsplit(other_url).hostname not in SEC_HOSTS and abs(other_at - detected) <= timedelta(days=3)
                and isinstance(other_title, str) and release_watch.EARNINGS_TITLE.search(other_title)):
            return True
    return False


def sync(db, reference):
    # Some isolated signal databases have no primary monitor tables.
    if not db.execute("SELECT 1 FROM sqlite_master WHERE name='release_events'").fetchone():
        return
    cutoff = (reference - timedelta(days=7)).isoformat()
    # The publisher's stated clock time, kept beside its date when the feed or
    # article states one (owner, Nov 26). Older databases have no such column.
    stated_time = ('s.published_at' if 'published_at' in {column[1] for column in db.execute('PRAGMA table_info(sources)')}
                   else 'NULL')
    rows = db.execute(f'''SELECT e.detected_at,s.url,s.ticker,s.title,s.sha256,s.published_on,{stated_time} AS published_at,
      s.evidence_kind,r.extracted_text
      FROM release_events e JOIN sources s ON s.url=e.url
      JOIN source_revisions r ON r.url=s.url AND r.sha256=s.sha256
      WHERE e.detected_at>=? AND r.extracted_chars>0 AND s.status NOT IN ('rejected','held') ORDER BY e.id DESC LIMIT 500''', (cutoff,)).fetchall()
    for row in rows:
        title = row['title']
        sec = urlsplit(row['url']).hostname in SEC_HOSTS
        if sec:
            title = sec_results_title(row['evidence_kind'], row['extracted_text'])
            if not title or sec_release_already_listed(db, row, title):
                continue
        # Some issuer index links carry no title. Recover only an explicit
        # release heading present in the fetched evidence, never from a URL slug.
        if not title and row['ticker'] == 'MU':
            heading = re.search(r'^Micron Technology,? Inc\.? Reports[^\n]{1,230}Results\s*$',
                                row['extracted_text'][:3000], re.M)
            if heading:
                title = heading[0].strip()
                db.execute('UPDATE sources SET title=? WHERE url=? AND sha256=? AND title IS NULL',
                           (title,row['url'],row['sha256']))
        # Companies collected for the Research Note only (scope "notes", Dec 18) publish nothing to the news feed.
        if monitor.PROVIDERS.get(row['ticker'], {}).get('scope') == 'notes':
            continue
        # Earnings-only companies (scope "earnings") publish their results releases only.
        if monitor.PROVIDERS.get(row['ticker'], {}).get('scope') == 'earnings' and not sec:
            import release_watch
            if not title or not release_watch.EARNINGS_TITLE.search(title) or release_watch.NOT_RELEASE.search(title):
                continue
        if (not title or not news_policy.eligible(title)
                or re.fullmatch(r'(?:read (?:story|more)|learn more|press release|news)', title.strip(), re.I)):
            continue
        try:
            if monitor.article_url(row['url'], row['ticker']) != row['url']:
                continue
            published_on = row['published_on']
            if not published_on:
                recovered = vertiv_retained_publication_date(row['ticker'], row['url'], row['extracted_text'])
                if recovered:
                    updated = db.execute('''UPDATE sources SET published_on=?
                      WHERE url=? AND sha256=? AND (published_on IS NULL OR published_on='')''',
                                         (recovered, row['url'], row['sha256']))
                    if updated.rowcount != 1:
                        continue
                    published_on = recovered
            published = (datetime.fromisoformat(published_on).replace(tzinfo=timezone.utc)
                         if published_on else None)
            observed = datetime.fromisoformat(row['detected_at'].replace('Z', '+00:00'))
            if ((published and not reference - timedelta(days=7) <= published <= reference)
                    or not reference - timedelta(days=7) <= observed <= reference):
                continue
            # Nov 23 (LRCX): a release with no feed date whose own address is dated weeks ago is an old release found again.
            if not published and release_freshness.is_stale(reference, url=row['url'], max_age=timedelta(days=7)):
                continue
        except (KeyError, ValueError, TypeError):
            continue
        published_at = monitor.consistent_publication_time(monitor.original_publication_time(row['published_at']), published_on)
        sha = revision(title, row['sha256'], published_on)
        db.execute('''INSERT OR IGNORE INTO signal_events(
          source_id,url,sha,previous_sha,title,tickers_json,matches_json,event_kind,
          published_at,published_on,observed_at,excerpt,diff,truncated)
          VALUES(?,?,?,'',?,?, '{}','new',?,?,?,'','',0)''',
                   (PREFIX + row['ticker'], row['url'], sha,
                    title, json.dumps([row['ticker']]), published_at, published_on, row['detected_at']))
        if published_at:
            # A row projected before its source carried a clock time gets it now.
            db.execute('''UPDATE signal_events SET published_at=?
              WHERE source_id=? AND url=? AND sha=? AND previous_sha='' AND published_at IS NULL''',
                       (published_at, PREFIX + row['ticker'], row['url'], sha))
