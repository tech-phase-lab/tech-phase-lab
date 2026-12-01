"""Market expectations for a results card, from news articles the site already stores (owner, Dec 2: 「ネットからでも拾ってきてくれ」).

Twelve Data gives the EPS consensus only (matched on the client, earnings-consensus). Revenue, gross margin and outlook expectations are
read here from the stored company-wire headlines and Stock News API summaries (no new feed, no new paid call), and only where an article
states both figures in one phrase: the company's actual and the expectation ("Sales $540.20M Beat $532.00M Estimate", "revenue of
$3.16 billion vs. $3.15 billion expected", "gross margin of 67.6% versus 67.8% estimated").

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
SOURCES = ('stocknews', 'gnews')  # stored articles; never X posts

MONEY = r'\$\s?(\d{1,3}(?:,\d{3})+(?:\.\d+)?|\d+(?:\.\d+)?)\s?(billion|million|bn|mln|B|M)?\b'
PERCENT = r'(\d{1,2}(?:\.\d+)?)\s?%'
COMPARE = (r'\b(?:vs\.?|versus|beat|beats|beating|top|tops|topped|topping|miss|missed|misses|missing|against|compared (?:with|to)|'
           r'above|below|ahead of|short of|in line with|in-line with|meets?|matched)\b')
EXPECT = r'\b(?:estimates?|estimated|expected|expectations?|consensus|forecasts?|est\b|projected|anticipated|views?|street)'
GAP = r'[^$%]{0,50}?'
MONEY_PAIR = re.compile(MONEY + GAP + COMPARE + r'[^$%]{0,45}?' + MONEY + r'(?P<tail>[^$%]{0,30})', re.I)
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
    first = m.end(2) if m.re is MONEY_PAIR and m.group(2) else m.end(1)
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
    for m in MONEY_PAIR.finditer(text):
        if not expectation(text, m):
            continue
        g = m.groups()
        a, b = amount(g[0], g[1]), amount(g[2], g[3])
        if a is not None and b is not None:
            out.append(('money', a, b))
        elif g[1] is None and g[3] is None and '.' in g[0] and '.' in g[2] and len(g[0].split('.')[1]) == 2:
            out.append(('share', Decimal(g[0]), Decimal(g[2])))  # "$1.36 vs. $1.29 expected": per share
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


def attach(db, payload):
    """`payload` (an issuer flash) with comparisons.consensus / consensusSource added where an article states them. Never raises."""
    try:
        released = instant(payload.get('publishedAt'))
        if released is None or not db.execute("SELECT 1 FROM sqlite_master WHERE name='company_wire'").fetchone():
            return payload
        rows = db.execute('SELECT title, summary_en, publisher, published_at, source FROM company_wire WHERE ticker=? AND source IN (%s) '
                          'AND julianday(published_at) BETWEEN julianday(?) AND julianday(?) ORDER BY julianday(published_at), key'
                          % ','.join('?' for _ in SOURCES),
                          (payload['ticker'], *SOURCES, (released - WINDOW_BEFORE).isoformat(), (released + WINDOW_AFTER).isoformat())).fetchall()
        facts = [dict(f) for f in payload['facts']]
        found = {}
        for row in rows:
            text = ' '.join(f"{row['title']}. {row['summary_en'] or ''}".split())
            publisher = re.sub(r'[\x00-\x1f]', '', str(row['publisher'] or ''))[:60].strip()
            if not publisher:
                continue
            for kind, actual, expected in readings(text):
                matches = []
                for i, fact in enumerate(facts):
                    key = fact['key']
                    if key.startswith('guidance-'):
                        if kind == 'money' and key in ('guidance-revenue',) and any(same(actual, b) for b in bounds(fact['value'])):
                            matches.append(i)
                        continue
                    ours = figure(fact['value'])
                    if ours and ours[0] == kind and same(actual, ours[1]) and key in CONSENSUS_KEYS:
                        matches.append(i)
                if len(matches) == 1 and matches[0] not in found:  # one figure only: the earliest article wins
                    found[matches[0]] = (kind, expected, publisher)
        for i, (kind, expected, publisher) in found.items():
            shown = money_text(expected) if kind == 'money' else f'${expected:.2f}' if kind == 'share' else format(expected.normalize(), 'f') + '%'
            facts[i] = {**facts[i], 'comparisons': {**facts[i].get('comparisons', {}), 'consensus': shown, 'consensusSource': publisher}}
        return {**payload, 'facts': facts} if found else payload
    except Exception:  # noqa: BLE001 - expectations never take a results card down
        return payload


# figures an article may give an expectation for (segments, cash flow and the like are left alone)
CONSENSUS_KEYS = {'revenue', 'data-center-revenue', 'gross-margin', 'adjusted-gross-margin', 'operating-income', 'adjusted-operating-income',
                  'eps', 'adjusted-eps', 'net-income', 'adjusted-net-income'}
