"""Generic reader of an SEC results exhibit (owner, Nov 29: every tracked company's figures within about a minute of the filing).

The company-specific parsers (issuer_result_flash.PROFILES) read fixed row labels out of the release's text. When a company changes
its table layout they refuse it, and until a person edits the code the calendar shows only 「決算を発表しました」 (NVIDIA Nov 17:
2.8 hours, PANW Nov 18: 66 minutes, AMAT and CRWV: no parser yet). This reader needs no per-company code. It reads the HTML tables of
the 8-K's EX-99.1 itself and publishes the core figures only when the tables prove them:

- units come from the table ("in millions", "in thousands", "in billions"); without a stated unit, or with two, nothing is read;
- each value column is identified by its own header cells: the period length (three months / quarter vs. six, nine, twelve months,
  fiscal year) and the period end. The reported quarter is the three-month column with the latest end, never a year-to-date or
  prior-year column; a column whose header cannot be read, or two columns with the same latest end, stop the reading;
- revenue must be positive and agree with the statement itself (its components, revenue - cost = gross profit, or revenue - total
  costs = operating income); the diluted EPS must be net income / diluted shares (to the rounding of the printed figures) when the
  statement prints the shares, and have the sign of net income;
- adjusted (non-GAAP) EPS only from a row whose own label says non-GAAP / adjusted, diluted and per share, in a column of the same
  quarter, and only when every such row in the release prints the same figure;
- if any check fails nothing is published (the release keeps its announced line and an alert goes out). Nothing is estimated,
  converted between currencies or taken from outside the filing. The figures are marked method='generic-sec-table'.
"""
import hashlib
import json
import re
import time
from datetime import date, datetime, timedelta, timezone
from decimal import Decimal, InvalidOperation
from html.parser import HTMLParser
from urllib.parse import urlsplit

METHOD = 'generic-sec-table'
VERSION = 'generic-sec-v1'

# ---- HTML tables ------------------------------------------------------------------------------------------------

SPACES = re.compile(r'[\s  -​  　]+')


def squash(text):
    return SPACES.sub(' ', text or '').strip()


class _Tables(HTMLParser):
    """Every table of the document as rows of (column, colspan, text) cells, with the text that stands before it."""

    def __init__(self):
        super().__init__(convert_charrefs=True)
        self.tables = []        # finished tables: {'rows': [...], 'before': str}
        self.stack = []         # open tables (a table inside a cell is read as a table of its own)
        self.text = []          # running text outside tables (the last part is kept as the next table's 'before')
        self.skip = 0

    def handle_starttag(self, tag, attrs):
        tag = tag.lower()
        if tag in ('script', 'style', 'ix:header', 'head'):
            self.skip += 1
            return
        if self.skip:
            return
        values = {k.lower(): (v or '') for k, v in attrs}
        if tag == 'table':
            self.stack.append({'rows': [], 'row': None, 'cell': None, 'pending': {},
                               'before': squash(''.join(self.text))[-600:]})
            self.text = []
        elif not self.stack:
            if tag in ('br', 'p', 'div', 'tr', 'li', 'h1', 'h2', 'h3', 'h4'):
                self.text.append(' ')
        elif tag == 'tr':
            self._end_row()
            self.stack[-1]['row'] = []
        elif tag in ('td', 'th'):
            table = self.stack[-1]
            if table['row'] is None:
                table['row'] = []
            self._end_cell()

            def number(name):
                try:
                    return max(1, min(int(values.get(name) or 1), 50))
                except ValueError:
                    return 1
            table['cell'] = {'span': number('colspan'), 'rows': number('rowspan'), 'text': []}
        elif tag == 'br' and self.stack[-1]['cell'] is not None:
            self.stack[-1]['cell']['text'].append(' ')

    def handle_endtag(self, tag):
        tag = tag.lower()
        if tag in ('script', 'style', 'ix:header', 'head'):
            self.skip = max(0, self.skip - 1)
            return
        if self.skip or not self.stack:
            if tag in ('p', 'div', 'tr', 'li', 'h1', 'h2', 'h3', 'h4'):
                self.text.append(' ')
            return
        if tag in ('td', 'th'):
            self._end_cell()
        elif tag == 'tr':
            self._end_row()
        elif tag == 'table':
            self._end_row()
            table = self.stack.pop()
            self.tables.append({'rows': table['rows'], 'before': table['before']})

    def handle_data(self, data):
        if self.skip:
            return
        if self.stack:
            cell = self.stack[-1]['cell']
            if cell is not None:
                cell['text'].append(data)
        else:
            self.text.append(data)

    def _end_cell(self):
        table = self.stack[-1]
        cell = table['cell']
        if cell is None:
            return
        table['cell'] = None
        if table['row'] is None:
            table['row'] = []
        table['row'].append({'span': cell['span'], 'rows': cell['rows'], 'text': squash(''.join(cell['text']))})

    def _end_row(self):
        table = self.stack[-1]
        self._end_cell()
        row = table['row']
        table['row'] = None
        if row is None:
            return
        # place the cells on the grid (a cell spanning rows above keeps its columns)
        pending = table['pending']
        placed, column = [], 0
        index = len(table['rows'])
        for cell in row:
            while pending.get((index, column)):
                column += 1
            placed.append((column, cell['span'], cell['text']))
            for r in range(1, cell['rows']):
                for c in range(column, column + cell['span']):
                    pending[(index + r, c)] = True
            column += cell['span']
        table['rows'].append(placed)

    def close(self):
        super().close()
        while self.stack:
            self._end_row()
            table = self.stack.pop()
            self.tables.append({'rows': table['rows'], 'before': table['before']})


def html_tables(content):
    """Tables of an HTML document (bytes or str), in document order of their end."""
    if isinstance(content, bytes):
        try:
            content = content.decode('utf-8')
        except UnicodeDecodeError:
            content = content.decode('cp1252', errors='replace')
    parser = _Tables()
    parser.feed(content)
    parser.close()
    return parser.tables


def document_text(content):
    """The visible text of the document on single spaces (for the headline)."""
    if isinstance(content, bytes):
        content = content.decode('utf-8', errors='replace')
    content = re.sub(r'(?is)<(script|style|ix:header|head)\b.*?</\1\s*>', ' ', content)
    content = re.sub(r'(?s)<[^>]+>', ' ', content)
    import html as _html
    return squash(_html.unescape(content))


# ---- cells ------------------------------------------------------------------------------------------------------

NUMBER = re.compile(r'^(\()?\s*(?:US)?\$?\s*(\()?\s*(-|−|–)?\s*(\d{1,3}(?:,\d{3})+|\d+)(\.\d+)?\s*(\))?\s*(%)?\s*(\))?$')
NIL = {'—', '–', '-', '‒', '―', '——', '--'}
FRAGMENT = {'$', 'US$', ')', '(', '%', ')%', '%)', '$(', '($'}
YEAR = re.compile(r'^(?:19|20)\d\d$')


def number(text):
    """A cell as (Decimal, is_percent), or None. '(1,234)' and '-1,234' are negative; a dash is nil."""
    text = text.replace(' ', '').strip()
    if text in NIL:
        return Decimal(0), False
    match = NUMBER.match(text)
    if not match:
        return None
    open1, open2, minus, whole, fraction, close1, percent, close2 = match.groups()
    try:
        value = Decimal(whole.replace(',', '') + (fraction or ''))
    except InvalidOperation:
        return None
    negative = bool(minus) or bool((open1 or open2) and (close1 or close2))
    return (-value if negative else value), bool(percent)


FOOTNOTE = re.compile(r'(?:\s*\((?:\d{1,2}|[a-z]|[ivx]{1,4})\))+$|\s*[*†‡]+$|(?<=[a-z\)])\d$')


def label_key(text):
    """Lower-case label without footnote marks or trailing colon."""
    text = squash(text).lower().replace('’', "'").replace('—', '-').replace('–', '-')
    text = re.sub(r'\s*:\s*$', '', text)
    text = re.sub(r'\s*/\s*(?=\()', ' ', text)   # 'Net income / (loss)' (Nebius), 'Provision for/(benefit from)' (IBM)
    previous = None
    while previous != text:
        previous = text
        text = FOOTNOTE.sub('', text).strip()
        text = re.sub(r'\s*:\s*$', '', text)
    return text


class Row:
    __slots__ = ('index', 'label', 'values', 'section')

    def __init__(self, index, label, values, section):
        self.index, self.label, self.values, self.section = index, label, values, section


def table_rows(rows):
    """(header rows, data rows). A data row has a label and at least one figure; its values are {column: (value, percent)} placed at
    the column of the number's own cell. A ')' or '%' cell next to a number belongs to it."""
    data, header = [], []
    section = ''
    started = False
    for index, row in enumerate(rows):
        label, values, early = None, {}, False
        cells = [c for c in row if c[2]]
        for position, (column, span, text) in enumerate(cells):
            if early:
                break
            if text in FRAGMENT:
                if text.startswith(')') and values:
                    last = max(values)
                    value, percent = values[last]
                    values[last] = (-abs(value), percent or '%' in text)
                elif text.startswith('%') and values:
                    last = max(values)
                    values[last] = (values[last][0], True)
                continue
            read = number(text)
            if read is not None and label is not None:
                value, percent = read
                # '(1,234' with its ')' in the next cell
                if text.lstrip('$ ').startswith('(') and not text.rstrip().endswith(')'):
                    nxt = cells[position + 1][2] if position + 1 < len(cells) else ''
                    if nxt.startswith(')'):
                        value = -abs(value)
                values[column] = (value, percent)
            elif read is not None and label is None:
                # a figure before any label: a header row ('2026 | % of Revenues | 2025', Oracle) or an unlabelled line; never read
                early = True
            elif label is None and re.search(r'[A-Za-z]', text):
                label = text
        figures = {c: v for c, v in values.items() if v is not None}
        # '($ in thousands, except per share amounts) | 2026 | 2025' (SoFi, GE Vernova): the column years, not figures
        years_only = figures and all(not pct and v == v.to_integral_value() and 1990 <= v <= 2099 for v, pct in figures.values()) \
            and all(YEAR.match(text.strip()) for _c, _s, text in cells if number(text) is not None)
        if early or (years_only and not started):
            if not started:
                header.append(row)
            continue
        if label is not None and figures:
            started = True
            data.append(Row(index, label_key(label), figures, section))
        elif label is not None and not figures:
            if started:
                section = label_key(label)
            else:
                header.append(row)
                section = label_key(label)
        elif not started:
            header.append(row)
    return header, data


# ---- column headers ---------------------------------------------------------------------------------------------

QUARTER_HEAD = re.compile(r'\b(?:three|3)[- ]months?\b|\bquarters? ended\b|\b(?:13|14|thirteen|fourteen)[- ]weeks?\b'
                          r'|\b(?:first|second|third|fourth|1st|2nd|3rd|4th) (?:fiscal )?(?:quarter|qtr)\b|\bQ[1-4]\b|\bquarter\b|\bqtr\b', re.I)
LONGER_HEAD = re.compile(r'\b(?:two|three|four|2|3|4) (?:fiscal )?quarters\b|\b(?:six|nine|twelve|6|9|12)[- ]months?\b|\byears? ended\b|\byear\b|\b(?:26|39|52|53)[- ]weeks?\b'
                         r'|\b(?:twenty-six|thirty-nine|fifty-two|fifty-three)[- ]weeks?\b|year[- ]to[- ]date|\bYTD\b|\bfull[- ]year\b'
                         r'|(?<!Q[1-4] )(?<!quarter )\bfiscal (?:year )?(?:19|20)\d\d\b|(?<!Q[1-4] )\bFY ?(?:19|20)?\d\d\b(?! ?Q)', re.I)
MONTHS = {'jan': 1, 'feb': 2, 'mar': 3, 'apr': 4, 'may': 5, 'jun': 6, 'jul': 7, 'aug': 8, 'sep': 9, 'sept': 9, 'oct': 10, 'nov': 11, 'dec': 12}
DATE = re.compile(r'\b(Jan|Feb|Mar|Apr|May|Jun|Jul|Aug|Sept?|Oct|Nov|Dec)[a-z]*\.? (\d{1,2}),? ((?:19|20)\d\d)\b', re.I)
QLABEL = re.compile(r"\bF?Q([1-4])\s*[-' ]?\s*(?:FY|F|Fiscal(?: Year)?)?\s*'?((?:19|20)?\d\d)\b|\b(?:FY|F) ?'?((?:19|20)?\d\d)[- ]?Q([1-4])\b", re.I)
YEARS = re.compile(r'\b((?:19|20)\d\d)\b')
COMPARATIVE = re.compile(r'\b(?:change|growth|variance|increase|decrease|y/y|q/q|yoy|qoq|vs\.?|%|percent|over)\b', re.I)
NOT_REPORTED = re.compile(r'\b(?:pro forma|as adjusted|non-gaap|adjusted|adjustments?|outlook|guidance|forecast|constant currency)\b', re.I)


def header_texts(header, columns):
    """For each value column: the text of every header cell above it, top to bottom."""
    out = {}
    for column in columns:
        parts = []
        for row in header:
            for start, span, text in row:
                if text and start <= column < start + span:
                    parts.append(text)
        out[column] = squash(' '.join(parts))
    return out


def column_period(text):
    """A header as (length, end) with length 'quarter' or 'longer' (None: not stated or both) and end a sortable tuple:
    ('d', date) for a printed date, ('q', year, quarter) for 'Q3 FY26', ('y', year) for a bare year; None when unreadable."""
    # words run together where the release breaks a line inside the cell ("Three MonthsEnded September30, 2026", Bloom Energy)
    text = re.sub(r'(?<=[a-z])(?=[A-Z])', ' ', text)
    text = re.sub(r'\b((?:Jan|Feb|Mar|Apr|May|Jun|Jul|Aug|Sep|Oct|Nov|Dec)[a-z]*\.?)(?=\d)', r'\1 ', text)
    quarter, longer = bool(QUARTER_HEAD.search(text)), bool(LONGER_HEAD.search(text))
    length = 'quarter' if quarter and not longer else 'longer' if longer and not quarter else None
    dates = DATE.findall(text)
    if dates:
        ends = {(int(y), MONTHS[m.lower()[:4] if m.lower().startswith('sept') else m.lower()[:3]], int(d)) for m, d, y in dates}
        if len(ends) != 1:
            return length, None
        y, m, d = ends.pop()
        try:
            return length, ('d', date(y, m, d))
        except ValueError:
            return length, None
    labels = QLABEL.findall(text)
    if labels:
        ends = set()
        for q1, y1, y2, q2 in labels:
            q, y = int(q1 or q2), y1 or y2
            ends.add((int(y) + (2000 if len(y) == 2 else 0), q))
        if len(ends) != 1:
            return length, None
        y, q = ends.pop()
        return 'quarter' if length != 'longer' else None, ('q', y, q)
    years = set(YEARS.findall(text))
    if len(years) == 1:
        return length, ('y', int(years.pop()))
    return length, None


def coverage(header, column):
    """The header cells above a grid column, as ((row, start), ...): columns under the same cells are one value column."""
    return tuple((i, start) for i, row in enumerate(header) for start, span, text in row if text and start <= column < start + span)


def merge_columns(header, data):
    """Re-key every row's figures by value column: a '$' printed in its own cell shifts the number one grid column in some rows
    (Marvell: 'Net revenue $ | 2,739.3' but 'Cost of goods sold | 1,283.7'); both sit under the same header cells. A row with two
    figures under the same header cells keeps neither of them (it is not read)."""
    raw = sorted({c for row in data for c in row.values})
    key = {c: coverage(header, c) for c in raw}
    groups = {}
    for c in raw:
        groups.setdefault(key[c] if key[c] else ('own', c), []).append(c)
    target = {c: min(cols) for cols in groups.values() for c in cols}
    for row in data:
        merged, clash = {}, set()
        for c, v in row.values.items():
            t = target[c]
            if t in merged:
                clash.add(t)
            merged[t] = v
        row.values = {c: v for c, v in merged.items() if c not in clash}


PERIOD_WORDS = re.compile(QUARTER_HEAD.pattern + '|' + LONGER_HEAD.pattern + r'|\b(?:19|20)\d\d\b', re.I)


def misaligned(header, columns):
    """The header rows are not placed like the figures: a cell naming a period stands over no value column (Qualcomm's 'Three Months
    Ended' spans the label column while its dates stand over the figures), or a row of period cells leaves some value columns
    uncovered (Palo Alto Networks: 'October 31,' over the first of its two columns only)."""
    for row in header:
        cells = [(start, span) for start, span, text in row if text and start > 0 and PERIOD_WORDS.search(text)]
        if not cells:
            continue
        if any(not any(start <= c < start + span for c in columns) for start, span in cells):
            return True
        if not all(any(start <= c < start + span for start, span in cells) for c in columns):
            return True
    return False


def ordinal_texts(header, columns):
    """Header text per value column by order: a header row with as many cells (right of the label column) as there are value
    columns names one each, a row with a divisor of that number names consecutive groups. None when a row fits neither."""
    out = {c: [] for c in columns}
    for row in header:
        cells = [(start, text) for start, span, text in row if text and start > 0 and not COMPARATIVE.search(text)]
        if not cells:
            continue
        if len(columns) % len(cells):
            return None
        size = len(columns) // len(cells)
        for i, (_start, text) in enumerate(cells):
            for c in columns[i * size:(i + 1) * size]:
                out[c].append(text)
    return {c: squash(' '.join(parts)) for c, parts in out.items()}


def columns_of(header, data):
    """{column: (length, end)} for every value column of the table, and the header text of each."""
    merge_columns(header, data)
    columns = sorted({c for row in data for c, (_v, pct) in row.values.items() if not pct})
    if not columns:
        raise ValueError('no-value-columns')
    texts = header_texts(header, columns)
    if misaligned(header, columns):
        texts = ordinal_texts(header, columns)
        if texts is None:
            raise ValueError('header-misaligned')
    periods = {c: column_period(texts[c]) for c in columns}
    lengths = {p[0] for p in periods.values() if p[0]}
    # a single period length printed once over the whole header ("Three Months Ended" in one cell that spans nothing)
    if None in {p[0] for p in periods.values()}:
        whole = squash(' '.join(t for row in header for _s, _n, t in row))
        quarter, longer = bool(QUARTER_HEAD.search(whole)), bool(LONGER_HEAD.search(whole))
        if quarter and not longer and lengths <= {'quarter'}:
            periods = {c: ('quarter', p[1]) for c, p in periods.items()}
    return periods, texts


def same_end(a, b):
    return a is not None and b is not None and a == b


def end_before(end, years=1):
    """The end one year earlier, as a matcher."""
    if end[0] == 'd':
        return lambda other: other is not None and other[0] == 'd' and 350 <= (end[1] - other[1]).days <= 380
    if end[0] == 'q':
        return lambda other: other == ('q', end[1] - years, end[2])
    return lambda other: other == ('y', end[1] - years)


def quarter_columns(periods, texts):
    """(current column, year-earlier column or None, current end). The current column is the only three-month column with the
    latest end; columns whose header is a comparison (change, %) or a non-reported basis are not candidates."""
    usable = {c: p for c, p in periods.items() if not COMPARATIVE.search(texts[c]) and not NOT_REPORTED.search(texts[c])}
    quarters = {c: p for c, p in usable.items() if p[0] == 'quarter'}
    if not quarters:
        raise ValueError('quarter-column-missing')
    if any(p[1] is None for p in quarters.values()):
        raise ValueError('column-period-unreadable')
    kinds = {p[1][0] for p in quarters.values()}
    if len(kinds) != 1:
        raise ValueError('column-period-mixed')
    latest = max(p[1] for p in quarters.values())
    current = [c for c, p in quarters.items() if p[1] == latest]
    if len(current) != 1:
        raise ValueError('current-column-ambiguous')
    # the latest end must not be a longer column's alone: a twelve-month column ending later than every quarter is impossible
    ago = [c for c, p in quarters.items() if end_before(latest)(p[1])]
    return current[0], (ago[0] if len(ago) == 1 else None), latest


# ---- units ------------------------------------------------------------------------------------------------------

UNIT = re.compile(r'(?:\bin|\bof|\(|\$|\bus\$|\busd|\bdollars)\s*\$?\s*(thousands|millions|billions)\b'
                  r'|\$\s?(000s|000)\b|\(\$\s?(mm|m|b|bn)\)', re.I)
# "except number of shares, which are reflected in thousands" (Apple), "shares in thousands": a share unit, never the money unit
SHARE_UNIT = re.compile(r'\b(?:number of )?shares?(?: amounts| data| counts)?,?(?: which are)?(?: reflected| presented| stated)?(?: are)? '
                        r'(?:in|of) (thousands|millions|billions)\b|\b(thousands|millions) of shares\b', re.I)
SCALE = {'thousands': Decimal('0.001'), 'millions': Decimal(1), 'billions': Decimal(1000), '000s': Decimal('0.001'), '000': Decimal('0.001'),
         'mm': Decimal(1), 'm': Decimal(1), 'b': Decimal(1000), 'bn': Decimal(1000)}
OTHER_CURRENCY = re.compile(r'€|\beuros?\b|\bNT\$|\bNTD?\b|₩|\bwon\b|\bKRW\b|\bRMB\b|\byen\b|¥|£|\bCHF\b|\bTWD\b', re.I)


def table_units(table, header):
    """(million-dollar scale of the money figures, share scale or None). The table's own header first, else the text just before it."""
    own = squash(' '.join(t for row in header for _s, _n, t in row)) + ' ' + squash(' '.join(t for row in table['rows'][:3] for _s, _n, t in row))
    for scope in (own, table['before'][-300:]):
        scope = re.sub(r'(?i)\bdollars and shares in (thousands|millions|billions)', r'dollars in \1; shares in \1', scope)
        shares = {SCALE[(a or b).lower()] for a, b in SHARE_UNIT.findall(scope)}
        money_scope = SHARE_UNIT.sub(' ', scope)
        found = {(m[0] or m[1] or m[2]).lower() for m in UNIT.findall(money_scope)}
        found = {SCALE[f] for f in found}
        if found:
            if OTHER_CURRENCY.search(scope):
                raise ValueError('currency-not-usd')
            if len(found) != 1:
                raise ValueError('units-ambiguous')
            return found.pop(), (shares.pop() if len(shares) == 1 else None)
    raise ValueError('units-unrecognized')


# ---- rows -------------------------------------------------------------------------------------------------------

REVENUE = re.compile(r'^(?:total )?(?:net )?(?:operating )?(?:revenues?|sales)(?:,? net)?(?: \(note \d+\))?$')
TOTAL = re.compile(r'^total\b')
COST = re.compile(r'^(?:total )?(?:cost of (?:net )?(?:revenues?|sales|goods sold|products sold)|costs? of revenues?)$')
GROSS = re.compile(r'^(?:total )?gross (?:profit|margin)(?: \(loss\))?$')
TOTAL_COSTS = re.compile(r'^total (?:operating )?costs?(?:,| and)? (?:operating )?expenses(?:,? (?:net|& other expense|and other expense))?$')
PRETAX = re.compile(r'^(?:income|earnings|loss|income \(loss\)|\(loss\) income|earnings \(loss\)) (?:from continuing operations )?before (?:provision for )?income tax')
OPEX = re.compile(r'^(?:total )?operating expenses(?:, net)?$')
OPERATING = re.compile(r'^(?:operating (?:income|profit|loss|income \(loss\)|\(loss\) income|loss \(income\)|profit \(loss\))'
                       r'|(?:income|loss|income \(loss\)|\(loss\) income|profit) from operations)$')
NET = re.compile(r'^net (?:income|earnings|loss|profit|income \(loss\)|\(loss\) income|loss \(income\)|earnings \(loss\)|\(loss\) earnings)'
                 r'(?: attributable to (?P<to>.+)| available to (?P<avail>.+))?$')
PER_SHARE = re.compile(r'per (?:class [a-z] (?:and class [a-z] )?)?(?:common |ordinary |diluted )?share|\beps\b|earnings per|loss per|income per', re.I)
SHARE_ROW = re.compile(r'\bshares\b|\bweighted\b|\bshare count\b|\bin computing\b|\bcomputation\b|\bused in\b|\bnumber of\b|\boutstanding\b')
NON_GAAP = re.compile(r'\bnon-?gaap\b|\badjusted\b|\bcore\b|\bpro forma\b')
SPLIT_BASIS = re.compile(r'\bcontinuing\b|\bdiscontinued\b')


def has(row, column):
    """The row prints an amount (not a percentage) in this column."""
    return column in row.values and not row.values[column][1]


def rows_like(data, pattern):
    return [r for r in data if pattern.search(r.label)]


def one_value(rows, column):
    """The single figure these rows print in `column` (several rows printing the same figure count once), or None."""
    values = {r.values[column][0] for r in rows if column in r.values and not r.values[column][1]}
    return values.pop() if len(values) == 1 else None


def tol(*values):
    """Rounding tolerance of printed figures: one unit of the last printed digit per figure, at least 1."""
    places = [-(v.as_tuple().exponent) if v.as_tuple().exponent < 0 else 0 for v in values]
    unit = Decimal(1).scaleb(-max(places)) if places else Decimal(1)
    return max(unit * len(values), Decimal('1') if max(places, default=0) == 0 else unit * len(values))


def revenue_row(data, column):
    candidates = [r for r in rows_like(data, REVENUE) if column in r.values and not r.values[column][1]]
    if not candidates:
        return None
    totals = [r for r in candidates if TOTAL.search(r.label)]
    pick = totals or candidates
    values = {r.values[column][0] for r in pick}
    if len(values) != 1:
        raise ValueError('revenue-row-ambiguous')
    return pick[0]


ADDS = re.compile(r'\bgains?\b|\bincome\b|\bbenefits?\b|\bcredits?\b')


def additive(label):
    """A line that adds to operating income when positive: its label without the bracketed alternative names a gain
    ('Gain (loss) on sales of assets'), never 'Foreign currency (gain) loss, net' or 'Other operating expense (income)'."""
    return bool(ADDS.search(re.sub(r'\([^)]*\)', ' ', label)))


def operating_chain(data, row, column, end_row):
    """revenue - the cost and expense lines between it and `end_row` (operating income, or pre-tax income) == end_row, where a
    'total' line that equals the lines above it since the last total stands for them (Constellation, Netflix, Seagate)."""
    items = []          # (value, additive)
    since = []
    for other in data:
        if other.index <= row.index or other.index >= end_row.index or not has(other, column):
            continue
        value = other.values[column][0]
        if GROSS.search(other.label):
            since = []   # gross profit closes the cost lines: the lines after it are summed afresh
            continue
        # a subtotal: the sum of the two or more lines above it since the last subtotal ('Cost of sales' under its products and
        # services lines, 'Total operating expenses')
        if len(since) >= 2 and abs(sum(v if add else v for v, add in since) - value) <= tol(*[v for v, _a in since], value):
            items = items[:len(items) - len(since)] + [(abs(value), False)]
            since = []
            continue
        add = additive(other.label)
        item = (value if add else abs(value), add)
        items.append(item)
        since.append(item)
    if not items:
        return None
    total = row.values[column][0] - sum(v for v, add in items if not add) + sum(v for v, add in items if add)
    target = end_row.values[column][0]
    return abs(total - target) <= tol(*[v for v, _a in items], row.values[column][0], target)


def revenue_checks(data, row, column):
    """The checks the statement allows on this quarter's revenue; each one True/False. Revenue is consistent with its own table
    when at least one holds."""
    revenue = row.values[column][0]
    out = []
    # the lines right above it that it is the sum of (Product / Services / Total revenue; Vertiv's 'Net sales - products')
    parts = []
    for other in reversed([r for r in data if r.index < row.index]):
        if other.section != row.section or not has(other, column) or other.index != row.index - len(parts) - 1:
            break
        if COST.search(other.label) or GROSS.search(other.label):
            break
        parts.append(other.values[column][0])
    if len(parts) >= 2 and abs(sum(parts) - revenue) <= tol(*parts, revenue):
        out.append(True)
    later = [r for r in data if r.index > row.index and has(r, column)]

    def single(pattern, prefer_total=False):
        found = [r for r in later if pattern.search(r.label)]
        if prefer_total:
            found = [r for r in found if TOTAL.search(r.label)] or found
        values = {r.values[column][0] for r in found}
        return found[0] if len(values) == 1 else None
    cost, gross = single(COST, True), single(GROSS)
    if cost and gross:
        c, g = cost.values[column][0], gross.values[column][0]
        out.append(abs(revenue - abs(c) - g) <= tol(revenue, c, g))
    operating, costs, opex = single(OPERATING), single(TOTAL_COSTS), single(OPEX)
    if operating:
        o = operating.values[column][0]
        if costs:
            c = costs.values[column][0]
            out.append(abs(revenue - abs(c) - o) <= tol(revenue, c, o))
        elif opex:
            # total operating expenses with or without the cost of revenue in it (CoreWeave and Seagate print it inside)
            e = abs(opex.values[column][0])
            c = abs(cost.values[column][0]) if cost and cost.index < opex.index else None
            out.append(abs(revenue - e - o) <= tol(revenue, e, o) or (c is not None and abs(revenue - c - e - o) <= tol(revenue, c, e, o)))
        chain = operating_chain(data, row, column, operating)
        if chain is not None:
            out.append(chain)
    elif costs:
        pretax = single(PRETAX)
        if pretax:
            c, t = costs.values[column][0], pretax.values[column][0]
            out.append(abs(revenue - abs(c) - t) <= tol(revenue, c, t))
    return out


def net_income_rows(data, column):
    """(the net income to publish, the net income the EPS is computed on): 'Net income available to common stockholders' where
    preferred dividends are deducted (Alphabet, Oracle), else the line attributable to the company where the statement splits off
    non-controlling interests, else 'Net income'."""
    owned, available, plain = [], [], []
    for r in data:
        match = NET.match(r.label)
        if not match or not has(r, column):
            continue
        if SPLIT_BASIS.search(r.label) or NON_GAAP.search(r.label) or PER_SHARE.search(r.label) or 'margin' in r.label:
            continue
        to = match['to'] or match['avail'] or ''
        if re.search(r'non-?controlling|minority|redeemable|participating', to):
            continue
        (available if match['avail'] else owned if to else plain).append(r)

    def single(rows, code):
        if not rows:
            return None
        if len({r.values[column][0] for r in rows}) != 1:
            raise ValueError(code)
        return rows[0]
    # Owner, Nov 29: where preferred dividends are deducted, the line available to common stockholders is the net income shown (as the
    # company parsers show it), so both readings of a release always agree.
    basis = single(available, 'net-income-ambiguous')
    published = basis or single(owned, 'net-income-ambiguous') or single(plain, 'net-income-ambiguous')
    return published, basis or published


def diluted_rows(data, column):
    """(EPS rows, share rows) for diluted figures in this column."""
    eps, shares = [], []
    for r in data:
        if column not in r.values or r.values[column][1]:
            continue
        label, section = r.label, r.section
        if not re.search(r'dilut', label):
            continue
        if NON_GAAP.search(label) or NON_GAAP.search(section) or SPLIT_BASIS.search(label) or SPLIT_BASIS.search(section):
            continue
        if SHARE_ROW.search(label) or (not PER_SHARE.search(label) and SHARE_ROW.search(section)):
            shares.append(r)
        elif PER_SHARE.search(label) or PER_SHARE.search(section):
            eps.append(r)
    # 'Diluted income per share:' over 'Net income per share' (Broadcom FY25 Q4): the section names the basis, the line the total
    for r in data:
        if has(r, column) and not re.search(r'dilut|basic', r.label) and re.search(r'dilut', r.section) and not re.search(r'basic', r.section) \
                and PER_SHARE.search(r.section) and not SHARE_ROW.search(r.section) \
                and re.fullmatch(r'net (?:income|earnings|loss|income \(loss\)|earnings \(loss\)) per (?:common )?share', r.label):
            eps.append(r)
    return eps, shares


def eps_consistent(net, shares, eps, money_scale, share_scale):
    """EPS = net income / diluted shares to the rounding of the printed figures. The share unit is the stated one, else any power of
    a thousand (the check needs a unit; the shares are never published)."""
    if shares <= 0:
        return False
    dollars = net * money_scale * Decimal(1000000)
    scales = [share_scale * Decimal(1000000)] if share_scale is not None else [Decimal(1), Decimal(1000), Decimal(1000000), Decimal(1000000000)]
    for scale in scales:
        if abs(dollars / (shares * scale) - eps) <= Decimal('0.015') + abs(eps) * Decimal('0.02'):
            return True
    return False


def statement_reading(table):
    """The income statement figures of one table, or raise ValueError(code) / return None when it is not an income statement."""
    header, data = table_rows(table['rows'])
    if not data or not rows_like(data, REVENUE) or not any(NET.match(r.label) for r in data):
        return None
    if not any(re.search(r'dilut', r.label + ' ' + r.section) for r in data):
        return None
    periods, texts = columns_of(header, data)
    current, ago, end = quarter_columns(periods, texts)
    money, share_scale = table_units(table, header)
    out = {'end': end, 'rows': len(data)}
    for name, column in (('current', current), ('ago', ago)):
        if column is None:
            continue
        try:
            out[name] = column_figures(data, column, money, share_scale)
        except ValueError:
            if name == 'current':
                raise
    return out


def column_figures(data, column, money, share_scale):
    row = revenue_row(data, column)
    if row is None:
        raise ValueError('revenue-row-missing')
    revenue = row.values[column][0]
    if revenue <= 0:
        raise ValueError('revenue-not-positive')
    checks = revenue_checks(data, row, column)
    if not checks:
        raise ValueError('revenue-unchecked')
    # an identity whose lines the labels did not find completely (a cost line outside 'Cost of sales') proves nothing either way;
    # a revenue figure that is not the statement's own fails every one of them
    if not any(checks):
        raise ValueError('revenue-inconsistent')
    net_row, basis_row = net_income_rows(data, column)
    if net_row is None:
        raise ValueError('net-income-missing')
    net, basis = net_row.values[column][0], basis_row.values[column][0]
    eps_rows, share_rows = diluted_rows(data, column)
    eps = one_value(eps_rows, column)
    if eps is None:
        raise ValueError('diluted-eps-missing' if not eps_rows else 'diluted-eps-ambiguous')
    if abs(eps) >= 1000:
        raise ValueError('diluted-eps-implausible')
    if eps != 0 and basis != 0 and (eps > 0) != (basis > 0):
        raise ValueError('eps-sign-mismatch')
    shares = one_value(share_rows, column)
    if share_rows and shares is None:
        raise ValueError('diluted-shares-ambiguous')
    if shares is not None and not eps_consistent(basis, shares, eps, money, share_scale):
        raise ValueError('eps-inconsistent')
    return {'revenue': revenue * money, 'net-income': net * money, 'eps': eps, 'shares-checked': shares is not None}


ADJUSTED_EPS = re.compile(r'(?:non-?gaap|adjusted)')


def adjusted_eps(tables, end):
    """The adjusted / non-GAAP diluted EPS from rows whose own label says so, in the reported quarter's column of each table; one
    figure across the release or None."""
    found = set()
    for table in tables:
        try:
            header, data = table_rows(table['rows'])
        except Exception:  # noqa: BLE001 - one odd table never stops the reading
            continue
        rows = [r for r in data if ADJUSTED_EPS.search(r.label) and ('diluted' in r.label) and PER_SHARE.search(r.label)
                and not SHARE_ROW.search(r.label) and not SPLIT_BASIS.search(r.label)
                and not re.search(r'\b(?:outlook|guidance|forecast|expected)\b', r.label)]
        if not rows:
            continue
        try:
            periods, texts = columns_of(header, data)
            current, _ago, latest = quarter_columns(periods, texts)
        except ValueError:
            continue
        if latest != end:
            continue
        for r in rows:
            if current in r.values and not r.values[current][1]:
                found.add(r.values[current][0])
    if len(found) != 1:
        return None
    value = found.pop()
    return value if abs(value) < 1000 else None


# ---- the release ------------------------------------------------------------------------------------------------

PERIOD_PATTERNS = (
    (re.compile(r'\bFiscal (First|Second|Third|Fourth) Quarter (?:of )?(?:Fiscal )?(?:Year )?(20\d\d)(?!\d)', re.I), 'qfy'),
    # 'Fourth Quarter and Full Year of Fiscal 2026' (Micron), 'Second Quarter of Fiscal Year 2027'
    (re.compile(r'\b(First|Second|Third|Fourth) Quarter (?:of |and (?:Full )?(?:Year )?(?:of )?)?Fiscal(?: Year)? (20\d\d)(?!\d)', re.I), 'qfy'),
    (re.compile(r'\bFiscal(?: Year)? (20\d\d) (First|Second|Third|Fourth) Quarter\b', re.I), 'fyq'),
    (re.compile(r'\bQ([1-4]) (?:and )?(?:FY|Fiscal )(?:Year )?(?:20)?(\d\d)\b', re.I), 'qfy-short'),
    (re.compile(r'\b(First|Second|Third|Fourth)[- ]Quarter (?:and (?:Full[- ])?(?:Fiscal )?Year )?(20\d\d)(?!\d)', re.I), 'qy'),
    (re.compile(r'\bQ([1-4]) (20\d\d)(?!\d)'), 'qy-short'),
)
BARE_QUARTER = re.compile(r'\b(?:(First|Second|Third|Fourth)[- ]Quarter|Q([1-4]))\b', re.I)
ORDINAL = {'first': 1, 'second': 2, 'third': 3, 'fourth': 4}


def calendar_quarter(end):
    """(year, quarter) of a quarter end date; a 52/53-week quarter ending a few days into the next month counts as the month before."""
    shifted = end - timedelta(days=15)
    return shifted.year, (shifted.month - 1) // 3 + 1


def headline_period(text, end=None):
    """'Q3 FY2027' / 'Q3 2026' from the release's first lines, or None. A period whose year (or calendar quarter) does not fit the
    statement's own quarter end is not the release's (Amazon's first lines compare with the "third quarter 2025")."""
    head = text[:700]
    found = []
    for priority, (pattern, kind) in enumerate(PERIOD_PATTERNS):
        for m in pattern.finditer(head):
            if kind == 'qfy':
                q, y, fiscal = ORDINAL[m[1].lower()], int(m[2]), True
            elif kind == 'fyq':
                q, y, fiscal = ORDINAL[m[2].lower()], int(m[1]), True
            elif kind == 'qfy-short':
                q, y, fiscal = int(m[1]), 2000 + int(m[2][-2:]), True
            elif kind == 'qy':
                q, y, fiscal = ORDINAL[m[1].lower()], int(m[2]), False
            else:
                q, y, fiscal = int(m[1]), int(m[2]), False
            found.append((m.start(), priority, q, y, fiscal))
    dated = end[1] if end and end[0] == 'd' else None
    for _start, _priority, q, y, fiscal in sorted(found):
        if dated is None:
            return f'Q{q} FY{y}' if fiscal else f'Q{q} {y}'
        year, quarter = calendar_quarter(dated)
        if fiscal and y in (year, year + 1):
            return f'Q{q} FY{y}'
        if not fiscal and (y, q) == (year, quarter):
            return f'Q{q} {y}'
    if dated is not None:
        bare = BARE_QUARTER.search(head)
        if bare and not found:
            q = ORDINAL[bare[1].lower()] if bare[1] else int(bare[2])
            year, quarter = calendar_quarter(dated)
            if q == quarter:
                return f'Q{q} {year}'
    return None


# ---- the period label ---------------------------------------------------------------------------------------------
# The site's label of a quarter is the one the company's own parser writes (owner, Nov 29): "Q1 FY2027" for a company that names its
# fiscal years, "Q3 2026" for a calendar-year company, Arm's "Q2 FYE27", Lam Research's "Sep 2026 quarter". It is derived from the
# company's fiscal year end as SEC EDGAR states it (submissions fiscalYearEnd, scripts/research/fiscal_year_ends.json) and the
# quarter end printed over the statement's column; a label that cannot be derived with certainty is never shown.

FISCAL = json.loads((__import__('pathlib').Path(__file__).with_name('fiscal_year_ends.json')).read_text())['companies']
_fiscal_year_ends = {}


def fiscal_year_end(ticker, fetch=None):
    """'MMDD' of the company's fiscal year end: the stored SEC value, else (once per process) its SEC submissions document."""
    known = (FISCAL.get(ticker) or {}).get('fiscalYearEnd')
    if known or fetch is None or ticker not in FISCAL:
        return known
    if ticker not in _fiscal_year_ends:
        _fiscal_year_ends[ticker] = None
        try:
            content, _kind = fetch(f"https://data.sec.gov/submissions/CIK{FISCAL[ticker]['cik']}.json", ticker)
            value = json.loads(content).get('fiscalYearEnd')
            _fiscal_year_ends[ticker] = value if isinstance(value, str) and re.fullmatch(r'(0[1-9]|1[0-2])[0-3]\d', value) else None
        except Exception:  # noqa: BLE001 - no label is better than a guessed one
            pass
    return _fiscal_year_ends[ticker]


def fiscal_quarter(end, fye):
    """(fiscal year, quarter) of a quarter ending on `end` for a fiscal year ending each year on `fye` ('MMDD'), named by the calendar
    year its last day falls in. 52/53-week years end a few days either side of the stated day; anything further is uncertain (None)."""
    import calendar
    if not fye or not re.fullmatch(r'(0[1-9]|1[0-2])[0-3]\d', fye):
        return None
    month, day = int(fye[:2]), int(fye[2:])

    def year_end(year):
        return date(year, month, min(day, calendar.monthrange(year, month)[1]))
    year = next(y for y in (end.year - 1, end.year, end.year + 1, end.year + 2) if year_end(y) >= end - timedelta(days=10))
    days = (end - year_end(year - 1)).days
    quarter = round(days / 91.31)
    if quarter not in (1, 2, 3, 4) or abs(days - quarter * 91.31) > 12:
        return None
    return year, quarter


def fiscal_label(ticker, end, fye):
    """The company parser's label for the quarter ending `end` (a date), or None when it cannot be derived with certainty."""
    style = (FISCAL.get(ticker) or {}).get('label')
    if style == 'month':
        return end.strftime('%b %Y') + ' quarter'
    found = fiscal_quarter(end, fye)
    if style is None or found is None:
        return None
    year, quarter = found
    if style == 'fy':
        return f'Q{quarter} FY{year}'
    if style == 'fye':
        return f'Q{quarter} FYE{year % 100:02d}'
    # a calendar-year label only for a fiscal year that is the calendar year (ending in late December or the first days of January)
    month, day = int(fye[:2]), int(fye[2:])
    if not (month == 12 and day >= 20 or month == 1 and day <= 7):
        return None
    return f'Q{quarter} {year}'


def label_numbers(label):
    """(quarter, two-digit year) of a label, for comparing a headline with the derived label."""
    m = re.match(r'Q([1-4]) (?:FYE?)?(?:20)?(\d\d)$', label or '')
    return (int(m[1]), int(m[2])) if m else None


def read_release(content, accepted=None, ticker=None, fye=None, fallback_period=None):
    """The core figures of a results exhibit (HTML), or raise ValueError(code). Returns {'period', 'facts', 'method', 'end'} in the
    shape issuer_result_flash.build takes. `accepted`: the SEC acceptance time; the quarter must end before it, at most 130 days.
    `ticker`/`fye`: the company and its fiscal year end ('MMDD') for the period label; `fallback_period`: the label the company's
    parser gave this release, used when the label cannot be derived."""
    if not isinstance(content, (bytes, str)) or not content:
        raise ValueError('exhibit-empty')
    return read_tables(html_tables(content), document_text(content)[:HEAD_CHARS], accepted, ticker, fye, fallback_period)


HEAD_CHARS = 2000


def read_tables(tables, head, accepted=None, ticker=None, fye=None, fallback_period=None):
    """read_release on a document already split into its tables (html_tables) and the start of its text (the headline)."""
    import issuer_result_flash as flash
    if not tables:
        raise ValueError('no-tables')
    readings, errors = [], []
    for table in tables:
        try:
            reading = statement_reading(table)
        except ValueError as exc:
            errors.append((len(table_rows(table['rows'])[1]), str(exc)))
            continue
        if reading is not None and 'current' in reading:
            readings.append(reading)
    if not readings:
        # the reason of the largest table that looked like an income statement (not of a summary table above it)
        raise ValueError(max(errors, key=lambda e: e[0])[1] if errors else 'income-statement-missing')
    # every table that reads as an income statement of the same quarter must agree (a summary table and the full statement)
    ends = {r['end'] for r in readings}
    if len(ends) != 1:
        latest = max(ends)
        readings = [r for r in readings if r['end'] == latest]
    main = max(readings, key=lambda r: r['rows'])
    for other in readings:
        for key in ('revenue', 'net-income', 'eps'):
            a, b = main['current'][key], other['current'][key]
            if abs(a - b) > max(abs(a) * Decimal('0.006'), Decimal('0.011') if key == 'eps' else Decimal('0.6')):
                raise ValueError('statements-disagree')
    end = main['end']
    if end[0] == 'd' and accepted is not None:
        days = (accepted.date() - end[1]).days
        if not 0 <= days <= 130:
            raise ValueError('quarter-end-implausible')
    headline = headline_period(head, end)
    if ticker is None:  # no company (a test document): the headline's own period, or nothing
        period = headline
    else:
        period = fiscal_label(ticker, end[1], fye) if end[0] == 'd' else None
        # the release's own headline naming another quarter makes the derived label uncertain
        if period and headline and label_numbers(headline) and label_numbers(period) and label_numbers(headline) != label_numbers(period):
            period = None
        period = period or fallback_period
    if not period:
        raise ValueError('period-uncertain')
    current, ago = main['current'], main.get('ago')
    facts = [('revenue', flash.money_millions(current['revenue']), flash.money_millions(ago['revenue']) if ago else None),
             ('eps', flash.per_share(current['eps']), flash.per_share(ago['eps']) if ago else None)]
    adjusted = adjusted_eps(tables, end)
    if adjusted is not None:
        facts.append(('adjusted-eps', flash.per_share(adjusted), None))
    facts.append(('net-income', flash.money_millions(current['net-income']), flash.money_millions(ago['net-income']) if ago else None))
    order = {k: i for i, k in enumerate(flash.ORDER)}
    facts.sort(key=lambda f: order[f[0]])
    return {'period': period, 'facts': facts, 'method': METHOD, 'end': end}


# ---- the live fallback --------------------------------------------------------------------------------------------
# A tracked company's results release ("announced" line, earnings_announce) that has no figures GRACE after detection (at once when the
# company has no parser) is read here from its SEC filing's results exhibit. The company's own parser always wins: when it publishes for
# the same release, the generic row is removed (replace_with_flash). Nothing here calls a model; the only request is the exhibit itself.

GRACE = timedelta(seconds=60)
ALERT_AFTER = timedelta(minutes=3)
ALERT_LOOKBACK = timedelta(hours=36)
SAME_RELEASE = timedelta(days=2)
RETRY_SECONDS = 30
SEC_HOST = 'www.sec.gov'
INCIDENT_PREFIX = 'earnings-figures:'
_tried = {}


def schema(db):
    db.execute('''CREATE TABLE IF NOT EXISTS issuer_result_generic(
      key TEXT PRIMARY KEY, ticker TEXT NOT NULL, url TEXT NOT NULL, exhibit_url TEXT, period TEXT, state TEXT NOT NULL,
      reason TEXT, announced_at TEXT NOT NULL, changed_at TEXT NOT NULL, publication_key TEXT, version TEXT NOT NULL)''')


def instant(value):
    try:
        parsed = datetime.fromisoformat(str(value).replace('Z', '+00:00'))
    except (TypeError, ValueError):
        return None
    return parsed.astimezone(timezone.utc) if parsed.tzinfo else parsed.replace(tzinfo=timezone.utc)


def stamp(value=None):
    return (value or datetime.now(timezone.utc)).isoformat(timespec='milliseconds')


def table_exists(db, name):
    return db.execute("SELECT 1 FROM sqlite_master WHERE name=?", (name,)).fetchone() is not None


def has_figures(db, ticker, at):
    import result_fallback
    return result_fallback.has_figures(db, ticker, at)


def filing_for(db, ticker, at):
    """The company's SEC results filing of this release: an 8-K/6-K whose results exhibit the monitor stored (EX-99.x evidence), accepted
    within two days of the announcement and recognised as a results filing; the latest such. None when not (yet) stored."""
    import earnings_announce
    import monitor
    best = None
    for row in db.execute("""SELECT url,ticker,title,sha256,sec_form,sec_acceptance_datetime,evidence_url,evidence_kind FROM sources
            WHERE ticker=? AND sec_form IN ('8-K','8-K/A','6-K','6-K/A') AND status NOT IN ('held','rejected')
              AND evidence_kind LIKE 'sec-exhibit-99.%' AND evidence_url IS NOT NULL""", (ticker,)).fetchall():
        accepted = instant(monitor.valid_sec_acceptance_datetime(row['sec_acceptance_datetime']))
        if accepted is None or abs(accepted - at) > SAME_RELEASE or urlsplit(row['url']).hostname != SEC_HOST:
            continue
        if urlsplit(row['evidence_url']).hostname != SEC_HOST:
            continue
        if not earnings_announce.is_results_filing(db, {**dict(row), 'sec_form': row['sec_form'].split('/')[0]}):
            continue
        if best is None or accepted > best[1]:
            best = (row, accepted)
    return best


def log(event, **fields):
    print(json.dumps({'event': event, **fields}, ensure_ascii=False), flush=True)


def remember(db, key, ticker, url, state, reason, announced, now, exhibit=None, period=None, publication=None):
    old = db.execute('SELECT state,reason FROM issuer_result_generic WHERE key=?', (key,)).fetchone()
    if old and old['state'] == state and old['reason'] == reason:
        return False
    with db:
        db.execute('''INSERT INTO issuer_result_generic VALUES(?,?,?,?,?,?,?,?,?,?,?) ON CONFLICT(key) DO UPDATE SET
          exhibit_url=excluded.exhibit_url,period=excluded.period,state=excluded.state,reason=excluded.reason,changed_at=excluded.changed_at,
          publication_key=excluded.publication_key,version=excluded.version''',
                   (key, ticker, url, exhibit, period, state, reason, stamp(announced), stamp(now), publication, VERSION))
    log('earnings-generic-' + state, ticker=ticker, ref=key[:12], reason=reason, period=period)
    return True


def publisher(ticker, form):
    import issuer_result_flash as flash
    import monitor
    if ticker in flash.PROFILES:
        return flash.PROFILES[ticker]['publisher']
    return f"{monitor.PROVIDERS.get(ticker, {}).get('name', ticker)} IR (SEC {form.split('/')[0]})"


def specific_period(db, ticker, source):
    """The label the company's parser gives this release (it can read the period of a release whose figures it refuses), or None."""
    import issuer_result_flash as flash
    if ticker not in flash.PROFILES or not source['sha256']:
        return None
    row = db.execute('SELECT extracted_text FROM source_revisions WHERE url=? AND sha256=?', (source['url'], source['sha256'])).fetchone()
    if not row or not row[0]:
        return None
    try:
        return flash.PROFILES[ticker]['parse'](row[0], source['url'])['period']
    except Exception:  # noqa: BLE001 - the parser refused the release: no label from it
        return None


def run_once(path, reference=None, fetch=None):
    """Read the results exhibit of every announced release still without figures past GRACE. Returns the number published."""
    import earnings_announce
    import issuer_result_flash as flash
    import monitor
    reference = reference or datetime.now(timezone.utc)
    fetch = fetch or monitor.fetch
    published = 0
    with monitor.connect(path) as db:
        if not table_exists(db, 'earnings_announcements'):
            return 0
        schema(db)
        flash.schema(db)
        cutoff = (reference - earnings_announce.WINDOW).isoformat()
        for row in db.execute('SELECT ticker,url,period,observed_at FROM earnings_announcements WHERE julianday(observed_at)>=julianday(?) '
                              'ORDER BY julianday(observed_at)', (cutoff,)).fetchall():
            ticker, at = row['ticker'], instant(row['observed_at'])
            if at is None or at > reference or ticker not in monitor.PROVIDERS:
                continue
            if ticker in flash.PROFILES and reference - at < GRACE:
                continue  # the company's own parser has the first minute
            if has_figures(db, ticker, at):
                continue
            found = filing_for(db, ticker, at)
            akey = hashlib.sha256('\0'.join([ticker, row['url']]).encode()).hexdigest()
            if found is None:
                remember(db, akey, ticker, row['url'], 'waiting', 'sec-exhibit-not-stored', at, reference)
                continue
            source, accepted = found
            key = hashlib.sha256('\0'.join([ticker, source['url']]).encode()).hexdigest()
            done = db.execute('SELECT state,exhibit_url,version FROM issuer_result_generic WHERE key=?', (key,)).fetchone()
            if done and done['state'] in ('refused', 'published', 'superseded') and done['exhibit_url'] == source['evidence_url'] \
                    and done['version'] == VERSION:
                continue  # an SEC exhibit never changes: read once
            last = _tried.get(key)
            if last is not None and time.monotonic() - last < RETRY_SECONDS:
                continue
            _tried[key] = time.monotonic()
            started = time.monotonic()
            try:
                content, kind = fetch(source['evidence_url'], ticker)
            except Exception as exc:  # noqa: BLE001 - a failed request is retried; never its text in a log
                remember(db, key, ticker, source['url'], 'waiting', 'exhibit-fetch-' + type(exc).__name__.lower()[:24], at, reference,
                         source['evidence_url'])
                continue
            try:
                if kind != 'text/html':
                    raise ValueError('exhibit-not-html')
                parsed = read_release(content, accepted, ticker, fiscal_year_end(ticker, fetch), specific_period(db, ticker, source))
            except ValueError as exc:
                code = str(exc) if re.fullmatch(r'[a-z0-9-]{1,40}', str(exc)) else 'unreadable'
                remember(db, key, ticker, source['url'], 'refused', code, at, reference, source['evidence_url'])
                continue
            if has_figures(db, ticker, at):
                continue  # the company's parser published while the exhibit was being read
            pkey, payload = flash.build(ticker, source['url'], parsed, stamp(at), publisher(ticker, source['sec_form']))
            payload['reader'] = METHOD
            with db:
                db.execute('INSERT OR IGNORE INTO issuer_result_publications VALUES(?,?,?,?,?,?,?,?,?)',
                           (pkey, ticker, source['url'], parsed['period'], json.dumps(payload, ensure_ascii=False), stamp(at), stamp(),
                            round((time.monotonic() - started) * 1000), VERSION))
            remember(db, key, ticker, source['url'], 'published', None, at, reference, source['evidence_url'], parsed['period'], pkey)
            flash.log_timing(db, pkey, ticker, source['url'], parsed['period'])
            try:
                import result_fallback
                result_fallback.replace_with_flash(db, ticker, at)  # figures from the filing itself win over the deep-analysis reading
            except Exception:  # noqa: BLE001
                print('earnings-generic-fallback-replace-unavailable', flush=True)
            published += 1
    return published


def replace_with_flash(db, ticker, key, observed):
    """The company's own parser published `key` for a release: every generic row of that release stops being served."""
    if observed is None or not table_exists(db, 'issuer_result_publications'):
        return 0
    if table_exists(db, 'issuer_result_generic'):  # the parser read the same release under the same key: that row is now its own
        db.execute("UPDATE issuer_result_generic SET state='superseded',changed_at=? WHERE publication_key=? AND state='published'", (stamp(), key))
    removed = 0
    for row in db.execute('SELECT key,observed_at FROM issuer_result_publications WHERE ticker=? AND version=? AND key<>?',
                          (ticker, VERSION, key)).fetchall():
        seen = instant(row['observed_at'])
        if seen and abs(seen - observed) <= SAME_RELEASE:
            db.execute('DELETE FROM issuer_result_publications WHERE key=?', (row['key'],))
            if table_exists(db, 'issuer_result_generic'):
                db.execute("UPDATE issuer_result_generic SET state='superseded',changed_at=? WHERE publication_key=?", (stamp(), row['key']))
            log('earnings-generic-superseded', ticker=ticker, ref=row['key'][:12])
            removed += 1
    return removed


def missing_reason(db, ticker, url, at):
    """Why a release has no figures: the generic reader's own code for the company's filing, else the parser's."""
    import result_fallback
    if table_exists(db, 'issuer_result_generic'):
        for row in db.execute('SELECT reason,state,announced_at FROM issuer_result_generic WHERE ticker=? ORDER BY changed_at DESC', (ticker,)):
            seen = instant(row['announced_at'])
            if seen and abs(seen - at) <= SAME_RELEASE and row['reason']:
                return row['reason']
    return result_fallback.gap_reason(db, ticker, url, at)


def incident_reading(db, reference):
    """What sync_incident decides from (read only): {'late': {ticker: (url, at, reason)}, 'done': {ticker}}; None without the table."""
    import monitor
    if not table_exists(db, 'earnings_announcements'):
        return None
    late, done = {}, set()
    for row in db.execute('SELECT ticker,url,observed_at FROM earnings_announcements WHERE julianday(observed_at)>=julianday(?)',
                          ((reference - ALERT_LOOKBACK).isoformat(),)).fetchall():
        at = instant(row['observed_at'])
        if at is None or row['ticker'] not in monitor.PROVIDERS or not re.fullmatch(r'[A-Z0-9.-]{1,12}', row['ticker']):
            continue
        if has_figures(db, row['ticker'], at):
            done.add(row['ticker'])
        elif reference - at >= ALERT_AFTER:
            late.setdefault(row['ticker'], (row['url'], at))
    return {'done': done, 'late': {
        ticker: (url, at, re.sub(r'[^A-Za-z0-9._-]', '-', str(missing_reason(db, ticker, url, at) or 'unknown'))[:60])
        for ticker, (url, at) in late.items()}}


def sync_incident(db, reference=None, *, reading=None):
    """Owner alert (Nov 29): a tracked company's results release that has no figures ALERT_AFTER its detection — neither the company's
    parser nor this reader produced them — opens one critical incident per company (the phone push of the incident watch). It resolves
    when figures arrive; one that never gets figures closes quietly after ALERT_LOOKBACK. Codes and tickers only.
    Dec 10: `reading` is what incident_reading(db, reference) read
    (the monitor reads it on a snapshot off the shared lock); None reads it here, as before."""
    import monitor
    if not table_exists(db, 'earnings_announcements'):
        return None
    reference = reference or datetime.now(timezone.utc)
    if reading is None:  # not read yet (or the table appeared after the read): read here
        reading = incident_reading(db, reference)
    late, done = reading['late'], reading['done']
    for ticker, (url, at, reason) in late.items():
        if monitor.record_operational_incident(db, INCIDENT_PREFIX + ticker, 'earnings-figures', ticker, 'critical',
                                               'earnings-figures-missing:%s:%s' % (ticker, reason), seen_at=stamp(reference)) == 'opened':
            log('earnings-figures-missing', ticker=ticker, reason=reason, minutes=int((reference - at).total_seconds() // 60))
    for row in db.execute("SELECT incident_key,opened_at FROM operational_incidents WHERE incident_key LIKE ? AND status!='resolved'",
                          (INCIDENT_PREFIX + '%',)).fetchall():
        ticker = row['incident_key'][len(INCIDENT_PREFIX):]
        if ticker in late:
            continue
        if ticker in done:
            monitor.resolve_operational_incident(db, row['incident_key'], resolved_at=stamp(reference))
            log('earnings-figures-arrived', ticker=ticker)
        else:  # never got figures and is out of the window: closed without a push (dated when it opened, so no phone alert)
            monitor.resolve_operational_incident(db, row['incident_key'], resolved_at=row['opened_at'])
    return 'earnings-figures-missing' if late else None


def diagnostics(db):
    """For /health: the latest generic readings (codes only)."""
    if not table_exists(db, 'issuer_result_generic'):
        return {'readings': []}
    return {'readings': [{'ticker': r['ticker'], 'state': r['state'], 'reason': r['reason'], 'period': r['period'], 'changedAt': r['changed_at']}
                         for r in db.execute('SELECT * FROM issuer_result_generic ORDER BY changed_at DESC LIMIT 10')]}
