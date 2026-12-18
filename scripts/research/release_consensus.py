"""Market expectations for a results card (owner, Dec 2: 「ネットからでも拾ってきてくれ」; earnings-card-1202 §3, §7-2).

Only the expectation is taken from these sources; every actual stays the company's own figure. Sources, first found wins per figure:
1. Wall St Engine's results post on X (already read by the X intake route `from:wallstengine`, so no extra X API reads):
   "Revenue: $540.2M (Est. $532.0M)", "Q3 Guidance: Revenue: $645M-$655M (Est. $647M)";
2. stored news (company-wire: Stock News API, Google News) where an article states both figures in one phrase: the company's actual and
   the expectation ("Sales $540.20M Beat $532.00M Estimate", "revenue of $3.16 billion vs. $3.15 billion expected");
3. (on the page) Twelve Data's EPS consensus, matched on its EPS basis.
The source's name is never shown on the page or in the copy for X (§3); it is kept in the stored payload only as `consensusFrom` for
audits ("x" / "news") and dropped by the site's validator.

Rules (no model, nothing estimated):
- the article's actual must equal the release's own figure (to the article's rounding), so the expectation belongs to that figure and its
  basis (an EPS that equals the adjusted EPS is the adjusted consensus; one equal to neither is ignored);
- articles from 2 hours before to 48 hours after the release, of the same company; X posts are never a source;
- the earliest article that states an expectation for a figure is cited (its publisher is shown); a figure no article states stays empty.
"""
import re
from datetime import datetime, timedelta, timezone
from decimal import Decimal, InvalidOperation

WINDOW_BEFORE = timedelta(hours=2)
WINDOW_AFTER = timedelta(hours=48)
SOURCES = ('stocknews', 'gnews')  # stored articles (X posts are read separately, from the results accounts only)
# signal source ids of the results accounts already read by the X intake routes (no extra X reads), in order of preference:
# Wall St Engine, then Trade The News ("Q3 Adj EPS $1.11 v $1.10e; Rev $3.16B v $3.15Be"). Walter Bloomberg (@DeItaone) and Stock
# Market News (@StockMKTNewz) are in no route: reading them would add X API reads, so they are not used (Dec 2).
X_SOURCES = ('x-wallstengine', 'x-tradethenews')
X_ACCOUNTS = ('wallstengine', 'trade_the_news')

MONEY = r'\$\s?(\d{1,3}(?:,\d{3})+(?:\.\d+)?|\d+(?:\.\d+)?)\s?(billion|million|bn|mln|B|M)?\b'
PERCENT = r'(\d{1,2}(?:\.\d+)?)\s?%'
COMPARE = (r'\b(?:vs\.?|versus|beat|beats|beating|top|tops|topped|topping|miss|missed|misses|missing|against|compared (?:with|to)|'
           r'above|below|ahead of|short of|in line with|in-line with|meets?|matched)\b')
EXPECT = r'\b(?:estimates?|estimated|expected|expectations?|consensus|forecasts?|est\b|projected|anticipated|views?|street)'
GAP = r'[^$%]{0,50}?'
MONEY_PAIR = re.compile(MONEY + GAP + COMPARE + r'[^$%]{0,45}?' + MONEY + r'(?P<tail>[^$%]{0,30})', re.I)
# an outlook range or band against one expectation: "revenue guidance $66.5B-$69.5B vs $67.64B expected", "$66.5 billion to $69.5 billion,
# above the $67.64 billion expected", "$68 billion, plus or minus $1.5 billion, vs. $67.64 billion expected" (Micron, Dec 17)
RANGE_PAIR = re.compile(MONEY + r'\s?(?P<join>-|–|to|,?\s?(?:±|\+/-|plus or minus))\s?' + MONEY + GAP + COMPARE + r'[^$%]{0,45}?' + MONEY
                        + r'(?P<tail>[^$%]{0,30})', re.I)
PERCENT_PAIR = re.compile(PERCENT + GAP + COMPARE + r'[^$%]{0,45}?' + PERCENT + r'(?P<tail>[^$%]{0,30})', re.I)


def amount(number, unit):
    try:
        value = Decimal(number.replace(',', ''))
    except InvalidOperation:
        return None
    unit = (unit or '').lower()
    return value * 1000 if unit in ('billion', 'bn', 'b') else value if unit in ('million', 'mln', 'm') else None


def figure(value):
    """A fact value ("$540.189M", "$3.1552B", "$1.36", "67.6%") -> (kind, Decimal in millions / dollars / percent)."""
    m = re.fullmatch(r'\$(-?\d+(?:\.\d+)?)([BM]?)', value or '')
    if m:
        n = Decimal(m[1])
        return ('money', n * 1000) if m[2] == 'B' else ('money', n) if m[2] == 'M' else ('share', n)
    m = re.fullmatch(r'(\d+(?:\.\d+)?)%', value or '')
    return ('percent', Decimal(m[1])) if m else None


def bounds(value):
    """A guidance value -> the amounts an article may quote for it (low, high and midpoint), in millions."""
    m = re.fullmatch(r'\$(\d+(?:\.\d+)?)([BM]) ± (\d+(?:\.\d+)?)%', value or '')
    if m:
        mid = Decimal(m[1]) * (1000 if m[2] == 'B' else 1)
        return [mid, mid * (1 - Decimal(m[3]) / 100), mid * (1 + Decimal(m[3]) / 100)]
    # "$68.0B ± $1.5B" (Micron, Dec 17): the band in dollars; before Dec 18 it was read as nothing, so its outlook expectation was lost
    m = re.fullmatch(r'\$(\d+(?:\.\d+)?)([BM]) ± \$(\d+(?:\.\d+)?)([BM])', value or '')
    if m:
        mid = Decimal(m[1]) * (1000 if m[2] == 'B' else 1)
        half = Decimal(m[3]) * (1000 if m[4] == 'B' else 1)
        return [mid, mid - half, mid + half]
    ends = [figure(p if p.startswith('$') else '$' + p) for p in (value or '').split('-$')]
    if all(e and e[0] == 'money' for e in ends) and len(ends) in (1, 2):
        lo, hi = ends[0][1], ends[-1][1]
        return [lo, hi, (lo + hi) / 2]
    return []


def same(article, ours):
    """The article's rounded figure equals ours: within half a unit of the article's last printed digit (and 0.6% for amounts)."""
    if ours == 0:
        return article == 0
    return abs(article - ours) <= max(abs(ours) * Decimal('0.006'), Decimal('0.005'))


def money_text(millions):
    return '$' + format(Decimal(millions / 1000).quantize(Decimal('0.0001')).normalize(), 'f') + 'B' if millions >= 1000 \
        else '$' + format(Decimal(millions).quantize(Decimal('0.001')).normalize(), 'f') + 'M'


def expectation(text, m):
    """The second figure of the pair is an expectation: an expectation word between the two figures or right after the second, and no
    word of a past period there ("compared with $268.0M a year ago; analysts expected ..." is a year-ago figure, not the consensus)."""
    first = m.end(4) if m.re is RANGE_PAIR and m.group(4) else m.end(3) if m.re is RANGE_PAIR \
        else m.end(2) if m.re is MONEY_PAIR and m.group(2) else m.end(1)
    between = text[first:m.start('tail')]
    after = m.group('tail')
    hit = re.search(EXPECT, between + after[:20], re.I)
    if not hit:
        return False
    before_hit = (between + after)[:hit.start()]
    return not re.search(r'(?i)\b(?:year|quarter|prior|previous|last|earlier|ago|sequential)', before_hit)


def readings(text):
    """(kind, actual, expected) pairs an article states in one phrase."""
    out = []
    ranges = [m.span() for m in RANGE_PAIR.finditer(text)]
    for m in MONEY_PAIR.finditer(text):
        if not expectation(text, m) or any(a <= m.start() < b for a, b in ranges):
            continue  # the high end or the half-width of a range is not a figure of its own
        g = m.groups()
        a, b = amount(g[0], g[1]), amount(g[2], g[3])
        if a is not None and b is not None:
            out.append(('money', a, b))
        elif g[1] is None and g[3] is None and '.' in g[0] and '.' in g[2] and len(g[0].split('.')[1]) == 2:
            out.append(('share', Decimal(g[0]), Decimal(g[2])))  # "$1.36 vs. $1.29 expected": per share
    for m in RANGE_PAIR.finditer(text):
        if not expectation(text, m):
            continue
        g = m.groups()  # low or middle, its unit, the join, high or half, its unit, expected, its unit
        a, b, e = amount(g[0], g[1] or g[4]), amount(g[3], g[4]), amount(g[5], g[6])
        if a is None or b is None or e is None:
            continue
        band = g[2].strip(' ,').lower() in ('±', '+/-', 'plus or minus')
        lo, hi = (a - b, a + b) if band else (a, b)
        if lo < hi:
            out.append(('money', (lo, hi), e))
    for m in PERCENT_PAIR.finditer(text):
        if expectation(text, m) and re.search(r'(?i)margin', text[max(0, m.start() - 60):m.end()]):
            out.append(('percent', Decimal(m[1]), Decimal(m[2])))
    return out


def instant(value):
    try:
        at = datetime.fromisoformat(str(value).replace('Z', '+00:00'))
    except ValueError:
        return None
    return at if at.tzinfo else at.replace(tzinfo=timezone.utc)


X_VALUE = r'(-?\$?\s?\d[\d,]*(?:\.\d+)?\s?(?:B|M|K|billion|million|bn|%)?(?:\s?(?:-|–|to)\s?\$?\d[\d,]*(?:\.\d+)?\s?(?:B|M|billion|million|%)?)?)'
X_LINE = re.compile(r'(?P<label>[A-Za-z][A-Za-z .&/()\'-]{1,50}?)\s*:\s*' + X_VALUE + r'[^()\n]{0,40}?\((?:Est\.?|est\.?|Estimate|estimate|Consensus|consensus|exp\.?)\s*:?\s*'
                    + X_VALUE + r'\)')
RESULTS_HEAD = re.compile(r'(?i)\b(?:metrics|highlights|results)\b')
GUIDANCE_HEAD = re.compile(r'(?i)\b(?:guidance|outlook|guide|sees)\b')


def x_number(text):
    """"$540.2M" -> ('money', 540.2); "$1.36" -> ('share', 1.36); "67.6%" -> ('percent', 67.6); "$645M-$655M" -> ('money', (645, 655))."""
    text = text.strip().replace('–', '-').replace(' to ', '-')
    parts = [p.strip() for p in re.split(r'\s?-\s?(?=\$|\d)', text) if p.strip()]
    read = []
    for part in parts:
        m = re.fullmatch(r'(-?)\$?\s?(\d[\d,]*(?:\.\d+)?)\s?(B|M|K|billion|million|bn|%)?', part)
        if not m:
            return None
        unit = (m[3] or '').lower()
        value = Decimal(m[2].replace(',', '')) * (-1 if m[1] else 1)
        if unit == '%':
            read.append(('percent', value))
        elif unit in ('b', 'billion', 'bn'):
            read.append(('money', value * 1000))
        elif unit in ('m', 'million'):
            read.append(('money', value))
        elif unit == 'k':
            read.append(('money', value / 1000))
        elif '$' in part and '.' in m[2] and len(m[2].split('.')[1]) == 2:
            read.append(('share', value))
        else:
            return None
    if not read or len({k for k, _ in read}) != 1:
        return None
    if len(read) == 1:
        return read[0]
    # a range: the second number may carry the unit for both ("$645-$655M")
    kind = read[-1][0]
    return (kind, (read[0][1], read[-1][1]))


TTN_PAIR = re.compile(r'(?P<label>Adj(?:usted)?\.? EPS|EPS|Rev(?:enue)?|Sales|(?:Adj(?:usted)?\.? )?Gross Margin)\s*:?\s*' + X_VALUE + r'(?:\s*\+/-\s*\$?[\d.]+[%BM]?)?\s+(?:v|vs\.?)\s+'
                      + X_VALUE + r'e\b', re.I)


def ttn_readings(text):
    """Trade The News: "Q3 Adj EPS $1.11 v $1.10e; Rev $3.16B v $3.15Be" and "Sees Q4 Rev $3.9B +/- 5% v $3.85Be" (after 'Sees': the outlook)."""
    out = []
    for part in re.split(r';|\n', text):
        section = 'guidance' if re.search(r'(?i)\b(?:sees|guides?|outlook)\b', part) else 'results'
        for m in TTN_PAIR.finditer(part):
            actual, expected = x_number(m[2]), x_number(m[3])
            if actual and expected and actual[0] == expected[0] and not isinstance(expected[1], tuple):
                out.append((section, m['label'], actual[0], actual[1], expected[1]))
    return out


def x_readings(text):
    """(section, kind, actual, expected) from a results post: section is 'results' until a guidance heading, 'guidance' after it."""
    out = []
    section = 'results'
    for line in re.split(r'\n|🔹|🔸|•|◆|▪️|➡️|(?<=\))\s*[;|]', text):
        line = line.strip()
        if not line:
            continue
        m = X_LINE.search(line)
        head = line[:m.start()] if m else line
        if GUIDANCE_HEAD.search(head) or (m and GUIDANCE_HEAD.search(m['label'])):
            section = 'guidance'
        elif RESULTS_HEAD.search(head):  # "Other Q2 Metrics:" after the outlook: this quarter's figures again
            section = 'results'
        if not m:
            continue
        actual, expected = x_number(m[2]), x_number(m[3])
        if not actual or not expected or actual[0] != expected[0] or isinstance(expected[1], tuple):
            continue
        out.append((section, m['label'].strip(), actual[0], actual[1], expected[1]))
    return out


def x_posts(db, ticker, released):
    """Results posts of the results accounts about `ticker` ($TICKER), from the release to 48 hours after it, oldest first."""
    rows = []
    for table in ('signal_documents', 'signal_x_acquisition'):
        if not db.execute("SELECT 1 FROM sqlite_master WHERE name=?", (table,)).fetchone():
            continue
        time_column = 'first_seen_at' if table == 'signal_documents' else 'COALESCE(published_at, first_seen_at)'
        for source in X_SOURCES:
            rows += db.execute(f'SELECT url, title, text, {time_column} AS at FROM {table} WHERE source_id=? '
                               f'AND julianday({time_column}) BETWEEN julianday(?) AND julianday(?)',
                               (source, (released - timedelta(minutes=5)).isoformat(), (released + WINDOW_AFTER).isoformat())).fetchall()
    seen, out = set(), []
    for row in sorted(rows, key=lambda r: str(r['at'])):
        account = re.match(r'https://x\.com/([A-Za-z0-9_]+)/status/\d+', row['url'] or '')
        text = ' '.join(filter(None, [row['title'], row['text']])) if row['text'] != row['title'] else row['text']
        if (not account or account[1].lower() not in X_ACCOUNTS or row['url'] in seen
                or not re.search(r'\$' + re.escape(ticker) + r'\b', text or '')):
            continue
        seen.add(row['url'])
        out.append(text.replace('\r', ''))
    return out


def match_fact(facts, section, kind, actual):
    """The single fact this (section, kind, actual) belongs to, or None."""
    hits = []
    for i, fact in enumerate(facts):
        key = fact['key']
        if section == 'guidance':
            if not key.startswith('guidance-') or key.startswith('guidance-fy-'):
                continue
            if kind == 'money' and key in ('guidance-revenue', 'guidance-operating-expenses', 'guidance-adjusted-operating-expenses'):
                ours = bounds(fact['value'])
                theirs = actual if isinstance(actual, tuple) else (actual,)
                if ours and all(any(same(t, b) for b in ours) for t in theirs):
                    hits.append(i)
            elif kind == 'percent' and 'gross-margin' in key:
                m = re.fullmatch(r'(\d+(?:\.\d+)?)%(?:-(\d+(?:\.\d+)?)%)?', fact['value'])
                theirs = actual if isinstance(actual, tuple) else (actual,)
                if m and all(t in (Decimal(m[1]), Decimal(m[2] or m[1]), (Decimal(m[1]) + Decimal(m[2] or m[1])) / 2) for t in theirs):
                    hits.append(i)
            elif kind == 'share' and 'eps' in key:
                m = re.fullmatch(r'\$(\d+\.\d+)(?: ± \$(\d+\.\d+)|-\$(\d+\.\d+))?', fact['value'])
                if m and not isinstance(actual, tuple):
                    mid = Decimal(m[1]) if m[2] or not m[3] else (Decimal(m[1]) + Decimal(m[3])) / 2
                    if same(actual, mid):
                        hits.append(i)
            continue
        if key.startswith('guidance-') or key not in CONSENSUS_KEYS or isinstance(actual, tuple):
            continue
        ours = figure(fact['value'])
        if ours and ours[0] == kind and same(actual, ours[1]):
            hits.append(i)
    return hits[0] if len(hits) == 1 else None


def shown(kind, expected):
    return money_text(expected) if kind == 'money' else f'${expected:.2f}' if kind == 'share' else format(expected.normalize(), 'f') + '%'


def attach(db, payload):
    """`payload` (an issuer flash) with comparisons.consensus added where a source states it. Never raises."""
    try:
        released = instant(payload.get('publishedAt'))
        if released is None:
            return payload
        facts = [dict(f) for f in payload['facts']]
        for f in facts:  # a figure no source states any more loses its expectation
            if 'consensus' in (f.get('comparisons') or {}):
                f['comparisons'] = {k: v for k, v in f['comparisons'].items() if k not in ('consensus', 'consensusSource', 'consensusFrom')}
                if not f['comparisons']:
                    del f['comparisons']
        found = {}
        for text in x_posts(db, payload['ticker'], released):
            for section, _label, kind, actual, expected in x_readings(text) or ttn_readings(text):
                i = match_fact(facts, section, kind, actual)
                if i is not None and i not in found:
                    found[i] = (kind, expected, 'x')
        if db.execute("SELECT 1 FROM sqlite_master WHERE name='company_wire'").fetchone():
            rows = db.execute('SELECT title, summary_en, published_at FROM company_wire WHERE ticker=? AND source IN (%s) '
                              'AND julianday(published_at) BETWEEN julianday(?) AND julianday(?) ORDER BY julianday(published_at), key'
                              % ','.join('?' for _ in SOURCES),
                              (payload['ticker'], *SOURCES, (released - WINDOW_BEFORE).isoformat(), (released + WINDOW_AFTER).isoformat())).fetchall()
            for row in rows:
                text = ' '.join(f"{row['title']}. {row['summary_en'] or ''}".split())
                for kind, actual, expected in readings(text):
                    i = match_fact(facts, 'results', kind, actual)
                    if i is None and kind == 'money':
                        i = match_fact(facts, 'guidance', kind, actual)
                    if i is not None and i not in found:
                        found[i] = (kind, expected, 'news')
        for i, (kind, expected, origin) in found.items():
            facts[i] = {**facts[i], 'comparisons': {**facts[i].get('comparisons', {}), 'consensus': shown(kind, expected), 'consensusFrom': origin}}
        return {**payload, 'facts': facts}
    except Exception:  # noqa: BLE001 - expectations never take a results card down
        return payload


# figures an article may give an expectation for (segments, cash flow and the like are left alone)
CONSENSUS_KEYS = {'revenue', 'data-center-revenue', 'gross-margin', 'adjusted-gross-margin', 'operating-income', 'adjusted-operating-income',
                  'eps', 'adjusted-eps', 'net-income', 'adjusted-net-income'}
