"""決算の深掘り (new design, owner Dec 18): the figures the deep dive shows, read and calculated by code, never by a model.

Two layers, both deterministic:

  facts(...)    - figures read from the company's own documents, each with the quoted passage it was read from: the quarter's revenue,
                  EPS, gross margin and next-quarter outlook; the previous release's outlook for THIS quarter (the company's own
                  range, so 「予想を3.4%上回る」 is measured against the midpoint of that range); operating cash flow, capital
                  expenditure, free cash flow and its 「過去最高」 when the company's own text says record; cash, the dividend and a
                  buyback authorization; days of inventory; segment revenue; and the end date (and length) of each recent quarter.
  derived(f)    - what the page and the analysis compare: growth rates, revenue per week when the quarters differ in length,
                  the split of the revenue increase by segment, the outlook midpoint and its growth over this quarter, the gap to the
                  previous outlook, capital expenditure as a share of revenue.
  evidence_lines(f, d)
                - the same calculations written out as one evidence excerpt for the PRO deep analysis model (deep_analysis.py), which
                  copies figures and never calculates them.

The site (lib/research/deep-dive.ts) reads the facts and repeats the same calculations for display; tests check both against
Micron's FQ1 FY27 figures (INSTRUCTIONS 4-3). Every reader here is optional: a figure that cannot be read with certainty is left out,
so the page leaves out the part that needs it (no empty boxes, no guesses).
"""
from datetime import date
from decimal import Decimal, ROUND_HALF_UP
import re

VERSION = 1
# The sectors whose cycle the 「伸びの鈍化・設備投資・在庫」 card follows (INSTRUCTIONS 5-3: semiconductors, memory, equipment).
CYCLICAL = frozenset({'MU', 'SKHY', 'SNDK', 'NVDA', 'AMD', 'AVGO', 'ARM', 'TSM', 'ASML', 'MRVL', 'CRDO', 'ALAB', 'LITE'})

NUM = r'\(?-?\$?\s?(\d{1,3}(?:,\d{3})+(?:\.\d+)?|\d+(?:\.\d+)?)\)?'


def _d(value):
    return Decimal(str(value))


def _r(value, places=1):
    return float(_d(value).quantize(Decimal(1).scaleb(-places), ROUND_HALF_UP))


def pct(now, before, places=1):
    """now / before - 1, in percent, or None."""
    if now is None or before in (None, 0):
        return None
    return _r((_d(now) / _d(before) - 1) * 100, places)


def flat(text):
    return re.sub(r'\s+', ' ', str(text or '')).strip()


def quote_around(text, start, end, side=90):
    return flat(text[max(0, start - side):min(len(text), end + side)])


def variants(value, kind):
    """How a release may print a figure: millions with commas (63,613), billions (63.61 / 63.6), thousands (1,204,570), a per-share
    amount (39.93), a percentage (87.0 / 87)."""
    v = _d(value)
    if kind == 'money':  # a fixed order, so the same figure is always quoted from the same place
        out = [format(v.quantize(Decimal(1), ROUND_HALF_UP), ',f')]
        if v != v.quantize(Decimal(1)):
            out.append(format(v.normalize(), ',f'))
        out += [format((v / 1000).quantize(Decimal(p), ROUND_HALF_UP), 'f') + ' billion' for p in ('0.01', '0.1', '0.001')]
        out.append(format((v * 1000).quantize(Decimal(1), ROUND_HALF_UP), ',f'))
        return [x for i, x in enumerate(out) if x not in ('0', '0 billion') and x not in out[:i]]
    if kind == 'percent':
        return [format(v.quantize(Decimal('0.1'), ROUND_HALF_UP), 'f'), format(v.normalize(), 'f')]
    return [format(v.quantize(Decimal('0.01'), ROUND_HALF_UP), 'f')]


def find_figure(text, value, kind, near=None):
    """A quote of `text` where the figure is printed (nearest to a word of `near` when given), or None."""
    for form in variants(value, kind):  # the exact printing first (87.0 before 87): the nearest of one form only
        found = _find_form(text, form, near)
        if found:
            return found
    return None


def _find_form(text, form, near):
    best = None
    for form in [form]:
        number = form.replace(' billion', '')
        pattern = r'(?<![\d.,])' + re.escape(number) + (r'\s*billion' if form.endswith('billion') else r'(?![\d,]|\.\d)')
        for m in re.finditer(pattern, text or '', re.I):
            score = 0
            if near:
                before = text[max(0, m.start() - 600):m.start()]
                hits = [x.end() for x in re.finditer(near, before, re.I)]
                if not hits:
                    continue
                score = len(before) - hits[-1]
            if best is None or score < best[0]:
                best = (score, m)
    return quote_around(text, best[1].start(), best[1].end(), 80) if best else None


# ---- readers ------------------------------------------------------------------------------------------------------------------

THREE_MONTHS = re.compile(r'three months ended|quarter ended|\b(?:1st|2nd|3rd|4th) Qtr\.|\bQ[1-4]\s*(?:FY)?\'?\d{2}|FQ[1-4]-\d{2}', re.I)
LONGER = re.compile(r'(?:six|nine|twelve) months ended|year ended|fiscal year ended', re.I)
SCALE = re.compile(r'\(?in (millions|thousands|billions)\b', re.I)
SCALE_FACTOR = {'millions': Decimal(1), 'thousands': Decimal('0.001'), 'billions': Decimal(1000)}


TABLE_TITLE = re.compile(r'STATEMENTS? OF|RECONCILIATION|BALANCE SHEETS?|\(in (?:millions|thousands|billions)', re.I)
PERIOD_HEAD = re.compile(THREE_MONTHS.pattern + '|' + LONGER.pattern, re.I)


CELLS = r'(?:\(\d\))*(?!\(\d\))[\s$:]*' + NUM + r'(?!\s*(?:%|billion|million))'


def table_value(text, labels, back=6000):
    """(value in millions, quote) of the quarter's cell of a matching row, when the table it sits in opens with the quarter's own column
    (its first period heading is three months / quarter ended, not a year to date) and declares its unit; None otherwise. The column is
    the newest year of that heading: a table printed oldest first ("2025 2026", Alphabet) gives its second cell, never the year before;
    a trend table of several quarters oldest first is not read (which cell is the quarter is not certain)."""
    for label in labels:
        for m in re.finditer(r'(?<![A-Za-z])' + label + r'(?![A-Za-z])', text, re.I):
            cells, at = [], m.end()
            for _ in range(4):
                cell = re.match(CELLS, text[at:at + 80])
                if not cell:
                    break
                cells.append(cell)
                at += cell.end()
            if not cells:
                continue
            head = text[max(0, m.start() - back):m.start()]
            titles = list(TABLE_TITLE.finditer(head))
            scales = list(SCALE.finditer(head))
            if not titles or not scales:
                continue
            first = PERIOD_HEAD.search(head, titles[-1].start())
            if not first or LONGER.fullmatch(first.group(0)):
                continue
            years = [int(y) for y in re.findall(r'(?<!\d)(20\d\d)(?!\d)', head[first.end():first.end() + 400])][:6]
            if not years or years[0] == max(years):
                index = 0  # newest first (most releases)
            elif len(years) >= 2 and years[1] == max(years) and (len(years) == 2 or years[2] < years[1]):
                index = 1  # "2025 2026" pairs (Alphabet): the second cell is the quarter
            else:
                continue  # a run of quarters oldest first (a trend table): which cell is this quarter is not certain
            if index >= len(cells):
                continue
            value = _d(cells[index][1].replace(',', '')) * SCALE_FACTOR[scales[-1][1].lower()]
            return float(value), quote_around(text, m.start(), m.end() + sum(c.end() for c in cells[:index + 1]), 60)
    return None


def sentence_amount(text, pattern):
    """(value in millions, quote) from a sentence such as "... of $119.15 billion"; None when absent or ambiguous."""
    found = list(re.finditer(pattern, text, re.I))
    if len(found) != 1:
        return None
    m = found[0]
    value = _d(m['n'].replace(',', '')) * (1000 if m['u'].lower().startswith('b') else 1)
    return float(value), quote_around(text, m.start(), m.end(), 40)


OCF_ROWS = (r'(?:GAAP )?net cash provided by(?: \(used in\))? operating activities', r'cash flows? from operations', r'operating cash flow')
CAPEX_ROWS = (r'investments in capital expenditures, net', r'purchases (?:of |related to )property(?:,)? (?:plant )?(?:and|&) equipment(?: and intangible assets)?',
              r'expenditures for property, plant,? and equipment', r'capital expenditures')
FCF_ROWS = (r'adjusted free cash flow', r'free cash flow')
AMOUNT_WORDS = r'\$\s?(?P<n>\d{1,3}(?:,\d{3})*(?:\.\d+)?) (?P<u>billion|million)'


def cash(text):
    """The quarter's cash figures that the release states with certainty."""
    out, quotes = {}, {}
    for key, rows in (('operating', OCF_ROWS), ('capex', CAPEX_ROWS), ('freeCashFlow', FCF_ROWS)):
        got = table_value(text, rows)
        if got:
            out[key], quotes[key] = abs(got[0]), got[1]
            if key == 'freeCashFlow':
                out['freeCashFlowAdjusted'] = bool(re.match(r'(?i)adjusted', re.sub(r'.*?(adjusted free cash flow|free cash flow).*', r'\1', got[1], flags=re.I)))
    if 'freeCashFlow' not in out:
        got = sentence_amount(text, r'(?P<adj>adjusted )?free cash flow(?:\(\d\))? (?:was|of|totaled|reached) (?:a record )?' + AMOUNT_WORDS)
        if got:
            out['freeCashFlow'], quotes['freeCashFlow'] = got
            out['freeCashFlowAdjusted'] = 'adjusted free cash flow' in got[1].lower()
    # Cash flow minus capital expenditure must give the free cash flow (within 5%: an adjusted measure adds small items); a capital
    # expenditure row that does not fit was read from another table or column and is left out rather than shown.
    if all(k in out for k in ('operating', 'capex', 'freeCashFlow')) and abs(out['operating'] - out['capex'] - out['freeCashFlow']) > 0.05 * out['operating']:
        out.pop('capex')
        quotes.pop('capex')
    held = sentence_amount(text, r'ended the quarter with cash,? (?:cash equivalents,? )?(?:and )?(?:marketable )?(?:investments|securities)[^$]{0,80}?of ' + AMOUNT_WORDS)
    if held:
        out['held'], quotes['held'] = held
    dividend = list(re.finditer(r'(?:quarterly|cash) dividend of \$(\d+\.\d{2,3}) per (?:common )?share', text, re.I))
    if len({m[1] for m in dividend}) == 1:
        out['dividendPerShare'] = float(dividend[0][1])
        quotes['dividendPerShare'] = quote_around(text, dividend[0].start(), dividend[0].end(), 40)
    buyback = sentence_amount(text, r'authorized an? ' + AMOUNT_WORDS + r' increase in the amount authorized under its (?:stock|share) repurchase')
    if buyback:
        out['buybackAdded'], quotes['buybackAdded'] = buyback
    return out, quotes


RECORD_FCF = re.compile(r'record (?:adjusted )?free cash flow|free cash flow[^.]{0,40}\ba record\b', re.I)
INVENTORY_DAYS = re.compile(r'days of inventory (?:at|of|was|were) (?P<now>\d{2,3})(?:[^.]{0,40}?an? (?P<dir>decrease|increase) of (?P<chg>\d{1,3}) days)?', re.I)


def record_fcf(texts):
    """The quote where the company itself calls this quarter's free cash flow a record, or None (「過去最高」 only when the material says so)."""
    for text in texts:
        m = RECORD_FCF.search(text or '')
        if m:
            return quote_around(text, m.start(), m.end(), 60)
    return None


def inventory_days(texts):
    for text in texts:
        m = INVENTORY_DAYS.search(text or '')
        if m:
            now = int(m['now'])
            previous = None
            if m['chg']:
                previous = now + int(m['chg']) if m['dir'].lower() == 'decrease' else now - int(m['chg'])
            return {'current': now, 'previous': previous}, quote_around(text, m.start(), m.end(), 40)
    return None


MU_OUTLOOK_MARGIN = re.compile(r'Gross margin\s+Approximately (\d+(?:\.\d+)?)%\s+Approximately (\d+(?:\.\d+)?)%', re.I)


def outlook_margin(text):
    """The non-GAAP gross margin of an outlook table that prints the GAAP figure first and the non-GAAP one second (Micron)."""
    found = list(MU_OUTLOOK_MARGIN.finditer(text or ''))
    if len(found) == 1:
        return float(found[0][2]), quote_around(text, found[0].start(), found[0].end(), 20)
    return None


# ---- the quarters ---------------------------------------------------------------------------------------------------------------

def _day(text):
    return date.fromisoformat(text)


def quarter_spans(quarters):
    """Each quarter with its length in days and weeks (days / 7 when whole), from its own start or the previous quarter's end."""
    out = []
    for i, q in enumerate(quarters):
        days = None
        if q.get('start'):
            days = (_day(q['end']) - _day(q['start'])).days + 1
        elif i > 0 and quarters[i - 1].get('end'):
            days = (_day(q['end']) - _day(quarters[i - 1]['end'])).days
        weeks = days // 7 if days and days % 7 == 0 and 84 <= days <= 105 else None
        out.append({**q, 'days': days, 'weeks': weeks})
    return out


# ---- derived ------------------------------------------------------------------------------------------------------------------

def derived(f):
    """Every comparison the deep dive shows, from the facts alone (pure arithmetic)."""
    out = {}
    rev = f.get('revenue') or {}
    out['revenueQoq'] = pct(rev.get('current'), rev.get('previous'))
    out['revenueYoy'] = pct(rev.get('current'), rev.get('yearAgo'))
    g = f.get('guidance')
    if g:
        mid = (_d(g['low']) + _d(g['high'])) / 2
        out['outlook'] = {'low': g['low'], 'high': g['high'], 'mid': float(mid), 'qoq': pct(mid, rev.get('current'))}
    p = f.get('priorGuidance') or {}
    vs = {}
    if p.get('revenueLow') is not None and p.get('revenueHigh') is not None:
        mid = (_d(p['revenueLow']) + _d(p['revenueHigh'])) / 2
        vs['revenue'] = {'mid': float(mid), 'pct': pct(rev.get('current'), mid)}
    eps = (f.get('eps') or {}).get('value')
    if p.get('epsLow') is not None and p.get('epsHigh') is not None and eps is not None:
        mid = (_d(p['epsLow']) + _d(p['epsHigh'])) / 2
        vs['eps'] = {'mid': float(mid), 'pct': pct(eps, mid)}
    gm = (f.get('grossMargin') or {}).get('current')
    if p.get('grossMargin') is not None and gm is not None:
        vs['grossMargin'] = {'guide': p['grossMargin'], 'points': _r(_d(gm) - _d(p['grossMargin']), 2)}
    out['vsPrior'] = vs
    c = f.get('cash') or {}
    out['operatingQoq'] = pct(c.get('operating'), c.get('operatingPrevious'))
    if c.get('capex') is not None and rev.get('current'):
        out['capexRatio'] = {'current': _r(_d(c['capex']) / _d(rev['current']) * 100),
                             'previous': _r(_d(c['capexPrevious']) / _d(rev['previous']) * 100) if c.get('capexPrevious') is not None and rev.get('previous') else None}
    spans = quarter_spans(f.get('quarters') or [])
    last = spans[-3:]
    if len(last) == 3 and all(q['weeks'] for q in last):
        per = [_d(q['revenue']) / q['weeks'] for q in last]
        out['weeks'] = {'differ': last[-1]['weeks'] != last[-2]['weeks'],
                        'bars': [{'label': q['label'], 'weeks': q['weeks'], 'perWeek': float(v)} for q, v in zip(last, per)],
                        'growth': [pct(per[1], per[0]), pct(per[2], per[1])],
                        'headline': [pct(last[1]['revenue'], last[0]['revenue']), pct(last[2]['revenue'], last[1]['revenue'])]}
    else:
        out['weeks'] = None
    segs = [s for s in f.get('segments') or [] if s.get('current') is not None and s.get('previous') is not None]
    if len(segs) >= 2:
        deltas = [(s, _d(s['current']) - _d(s['previous'])) for s in segs]
        total = sum(d for _, d in deltas)
        if total > 0 and all(d >= 0 for _, d in deltas):
            out['segmentDelta'] = {'total': float(total), 'revenueDelta': float(_d(rev['current']) - _d(rev['previous'])),
                                   'rows': [{'key': s['key'], 'nameJa': s['nameJa'], 'nameEn': s['nameEn'], 'delta': float(d),
                                             'share': _r(d / total * 100)} for s, d in sorted(deltas, key=lambda x: -x[1])]}
    return out


# ---- the evidence excerpt for the model ------------------------------------------------------------------------------------------

def money_words(million, currency='USD'):
    """A million amount written the way the release would ($3.19 billion / $482 million), for the model to copy."""
    mark = {'USD': '$', 'EUR': '€', 'TWD': 'NT$', 'KRW': '₩'}.get(currency, '$')
    value = _d(million)
    if abs(value) >= 1000:
        return '%s%s billion' % (mark, format((value / 1000).quantize(Decimal('0.01'), ROUND_HALF_UP).normalize(), 'f'))
    return '%s%s million' % (mark, format(value.quantize(Decimal('0.1'), ROUND_HALF_UP).normalize(), 'f'))


def signed(value, unit='%'):
    return ('+' if value > 0 else '-' if value < 0 else '') + format(abs(_d(value)), 'f') + unit


def evidence_lines(f, d):
    """One excerpt for the PRO deep analysis: the service's calculations, each with its formula, for the model to copy."""
    cur = f.get('currency') or 'USD'
    lines = []
    if d.get('revenueQoq') is not None:
        lines.append('Revenue change from the previous quarter: %s.' % signed(d['revenueQoq']))
    w = d.get('weeks')
    if w and w['differ']:
        bars = w['bars']
        lines.append('Quarter lengths: %s.' % ', '.join('%s %d weeks' % (b['label'], b['weeks']) for b in bars))
        lines.append('Revenue per week: %s; change per week %s then %s (headline change %s then %s).' % (
            ' -> '.join(money_words(b['perWeek'], cur) for b in bars), signed(w['growth'][0]), signed(w['growth'][1]),
            signed(w['headline'][0]), signed(w['headline'][1])))
    s = d.get('segmentDelta')
    if s:
        lines.append('Revenue increase %s, by segment: %s.' % (money_words(s['revenueDelta'], cur), '; '.join(
            '%s %s (%s%% of the increase)' % (r['nameEn'], money_words(r['delta'], cur), format(_d(r['share']), 'f')) for r in s['rows'])))
    o = d.get('outlook')
    if o and o.get('qoq') is not None:
        lines.append('Next-quarter revenue outlook midpoint %s, %s from this quarter.' % (money_words(o['mid'], cur), signed(o['qoq'])))
        if o['low'] != o['high']:
            lines.append('Next-quarter revenue outlook range: %s to %s.' % (money_words(o['low'], cur), money_words(o['high'], cur)))
    vs = d.get('vsPrior') or {}
    if vs.get('revenue') and vs['revenue']['pct'] is not None:
        lines.append('Revenue against the midpoint of the range the company gave last quarter (%s): %s.' % (money_words(vs['revenue']['mid'], cur), signed(vs['revenue']['pct'])))
    if vs.get('eps') and vs['eps']['pct'] is not None:
        lines.append('EPS against the midpoint of last quarter\'s outlook ($%s): %s.' % (format(_d(vs['eps']['mid']).normalize(), 'f'), signed(vs['eps']['pct'])))
    if vs.get('grossMargin'):
        lines.append('Gross margin against last quarter\'s outlook (%s%%): %s points.' % (format(_d(vs['grossMargin']['guide']).normalize(), 'f'), signed(vs['grossMargin']['points'], '')))
    if d.get('operatingQoq') is not None:
        lines.append('Operating cash flow change from the previous quarter: %s.' % signed(d['operatingQoq']))
    cr = d.get('capexRatio')
    if cr and cr.get('previous') is not None:
        lines.append('Capital expenditure as a share of revenue: %s%% last quarter, %s%% this quarter.' % (cr['previous'], cr['current']))
    inv = f.get('inventoryDays')
    if inv and inv.get('previous') is not None:
        lines.append('Days of inventory: %d last quarter, %d this quarter.' % (inv['previous'], inv['current']))
    if not lines:
        return ''
    return 'Computed by the service from the company\'s own figures (copy these figures exactly; never calculate):\n' + '\n'.join(lines)


# ---- facts --------------------------------------------------------------------------------------------------------------------

def facts(ticker, period, period_end, currency, release, numbers, quarters, prior=None, materials=(), prior_dive=None, segments=None):
    """The facts block (see module doc). `release` / `prior`: {'url', 'text'} of this quarter's and the previous quarter's release;
    `numbers`: the dive's checked numbers (revenue, EPS, gross margin, guidance), `quarters`: [{'label', 'end', 'revenue', 'start'?}]
    oldest first and ending with this quarter; `materials`: [{'url', 'title', 'text'}] from the company's IR site (ir_materials.py);
    `prior_dive`: the previous quarter's dive file (its outlook is this quarter's prior range when the prior release cannot be read)."""
    text = (release or {}).get('text') or ''
    url = (release or {}).get('url')
    evidence = []

    def cite(field, quote, at=None):
        if quote:
            evidence.append({'field': field, 'url': at or url, 'quote': quote})

    rev = numbers.get('revenue') or {}
    out = {'version': VERSION, 'ticker': ticker, 'period': period, 'periodEnd': period_end, 'currency': currency,
           'revenue': {'current': rev.get('current'), 'previous': rev.get('previous'), 'yearAgo': rev.get('yearAgo')},
           'eps': {'value': numbers['adjustedEPS'], 'adjusted': True} if numbers.get('adjustedEPS') is not None else None,
           'grossMargin': numbers.get('grossMargin'),
           'guidance': ({'low': numbers['guidance']['low'], 'high': numbers['guidance']['high']} if numbers.get('guidance') else None),
           'quarters': quarters, 'segments': segments, 'priorGuidance': None, 'cash': None, 'inventoryDays': None}

    # the dive's own figures, quoted from the release the facts describe (the dive file keeps its own evidence too)
    if text:
        for field, value, kind, near in (('revenue.current', rev.get('current'), 'money', r'revenue|net sales|sales'),
                                         ('revenue.previous', rev.get('previous'), 'money', r'revenue|net sales|sales'),
                                         ('eps', (out['eps'] or {}).get('value'), 'share', r'per (?:diluted )?share|EPS'),
                                         ('grossMargin', (out['grossMargin'] or {}).get('current'), 'percent', r'gross margin'),
                                         ('guidance.low', (out['guidance'] or {}).get('low'), 'money', r'outlook|guidance|expect'),
                                         ('guidance.high', (out['guidance'] or {}).get('high'), 'money', r'outlook|guidance|expect')):
            if value is not None:
                cite(field, find_figure(text, value, kind, near))
        g = out['guidance']
        if g and not any(e['field'].startswith('guidance.') for e in evidence):  # an outlook printed as midpoint ± half ($68.0 billion ± $1.5 billion)
            cite('guidance.low', find_figure(text, (_d(g['low']) + _d(g['high'])) / 2, 'money', r'outlook|guidance|expect'))
            cite('guidance.high', next((e['quote'] for e in evidence if e['field'] == 'guidance.low'), None))
        for s in segments or []:
            for key in ('current', 'previous'):
                cite('segments.%s.%s' % (s['key'], key), find_figure(text, s[key], 'money', re.escape(s['nameEn'].split()[0])))
    prior_guidance = {}
    if prior and prior.get('text'):
        read = prior_outlook(ticker, prior['text'], prior.get('url'), prior.get('period'))
        if read.get('revenue') and read['revenue']['currency'] == currency:
            prior_guidance.update(revenueLow=read['revenue']['low'], revenueHigh=read['revenue']['high'])
            cite('priorGuidance.revenue', read['revenue']['quote'], prior['url'])
        if read.get('eps'):
            prior_guidance.update(epsLow=read['eps']['low'], epsHigh=read['eps']['high'])
            cite('priorGuidance.eps', read['eps']['quote'], prior['url'])
        if read.get('grossMargin'):
            prior_guidance['grossMargin'] = read['grossMargin']['value']
            cite('priorGuidance.grossMargin', read['grossMargin']['quote'], prior['url'])
    if not prior_guidance.get('revenueLow') and prior_dive and (prior_dive.get('numbers') or {}).get('guidance'):
        g = prior_dive['numbers']['guidance']
        if g.get('low') and g.get('high') and prior_dive.get('currency') == currency:
            prior_guidance.update(revenueLow=g['low'], revenueHigh=g['high'])
            for e in prior_dive.get('evidence') or []:
                if e.get('field') in ('numbers.guidance.low', 'numbers.guidance.high'):
                    cite('priorGuidance.revenue', e.get('quote'), e.get('url'))
                    break
            if g.get('grossMarginPercent') is not None:
                prior_guidance['grossMargin'] = g['grossMarginPercent']
    out['priorGuidance'] = prior_guidance or None

    figures, quotes = cash(text) if text else ({}, {})
    if figures:
        for key, quote in quotes.items():
            cite('cash.' + key, quote)
        if prior and prior.get('text'):
            before, before_quotes = cash(prior['text'])
            for key, name in (('operating', 'operatingPrevious'), ('capex', 'capexPrevious')):
                if key in before and key in figures:
                    figures[name] = before[key]
                    cite('cash.' + name, before_quotes[key], prior['url'])
        record = record_fcf([text] + [m.get('text') for m in materials])
        if record and 'freeCashFlow' in figures:
            figures['freeCashFlowRecord'] = True
            source = next((m['url'] for m in materials if RECORD_FCF.search(m.get('text') or '')), url) if not RECORD_FCF.search(text) else url
            cite('cash.freeCashFlowRecord', record, source)
        out['cash'] = figures
    inventory = inventory_days([m.get('text') for m in materials] + [text])
    if inventory:
        out['inventoryDays'] = inventory[0]
        source = next((m['url'] for m in materials if INVENTORY_DAYS.search(m.get('text') or '')), url)
        cite('inventoryDays', inventory[1], source)
    out['sources'] = ([{'url': url, 'title': 'Results release', 'kind': 'release'}] if url else []) \
        + ([{'url': prior['url'], 'title': 'Previous results release', 'kind': 'prior-release'}] if prior and prior.get('url') else []) \
        + [{'url': m['url'], 'title': m.get('title') or 'Company material', 'kind': 'ir-material'} for m in materials if m.get('url')]
    out['evidence'] = evidence
    return out


# ---- the previous release's outlook for this quarter -------------------------------------------------------------------------

MARKS = {'$': 'USD', '€': 'EUR', 'NT$': 'TWD', '₩': 'KRW'}
VALUE = r'(NT\$|\$|€|₩)(\d+(?:\.\d+)?)([BM]?)'


def _amount(mark, number, unit):
    return float(_d(number) * {'B': 1000, 'M': 1, '': 1}[unit])


def outlook_range(value):
    """{'low', 'high', 'currency'} in millions from a reader's printed outlook: "$61.5B ± $1.5B", "$13B ± $300M", "$2.7B ± 5%",
    "$465M-$475M", "€11.0B-€12.0B", "$29.4B"; None otherwise."""
    text = str(value or '').strip()
    m = re.fullmatch(VALUE + r' ± ' + VALUE, text)
    if m and m[1] == m[4]:
        mid, plus = _amount(*m.groups()[:3]), _amount(*m.groups()[3:])
        return {'low': mid - plus, 'high': mid + plus, 'currency': MARKS[m[1]]}
    m = re.fullmatch(VALUE + r' ± (\d+(?:\.\d+)?)%', text)
    if m:
        mid = _d(_amount(m[1], m[2], m[3]))
        plus = mid * _d(m[4]) / 100
        return {'low': float(mid - plus), 'high': float(mid + plus), 'currency': MARKS[m[1]]}
    m = re.fullmatch(VALUE + r'-' + VALUE, text)
    if m and m[1] == m[4]:
        return {'low': _amount(*m.groups()[:3]), 'high': _amount(*m.groups()[3:]), 'currency': MARKS[m[1]]}
    m = re.fullmatch(VALUE, text)
    if m:
        value = _amount(*m.groups())
        return {'low': value, 'high': value, 'currency': MARKS[m[1]]}
    return None


def per_share_range(value):
    text = str(value or '').strip()
    m = re.fullmatch(r'\$(\d+(?:\.\d+)?) ± \$(\d+(?:\.\d+)?)', text)
    if m:
        return {'low': float(_d(m[1]) - _d(m[2])), 'high': float(_d(m[1]) + _d(m[2]))}
    m = re.fullmatch(r'\$(\d+(?:\.\d+)?)-\$(\d+(?:\.\d+)?)', text)
    return {'low': float(m[1]), 'high': float(m[2])} if m else None


OUTLOOK_WORDS = re.compile(r'outlook|guidance|expect|anticipat|forecast', re.I)


def outlook_quote(text, number):
    """The passage of the outlook where `number` is printed (the occurrence nearest to an outlook word), or None."""
    best = None
    for m in re.finditer(r'(?<![\d.])' + re.escape(number) + r'(?![\d])', text):
        before = text[max(0, m.start() - 400):m.start()]
        words = [w.end() for w in OUTLOOK_WORDS.finditer(before)]
        if words:
            distance = len(before) - words[-1]
            if best is None or distance < best[0]:
                best = (distance, m)
    return quote_around(text, best[1].start(), best[1].end(), 90) if best else None


def prior_outlook(ticker, text, url, period=None):
    """The previous release's outlook for the quarter after it (= this quarter): revenue range, adjusted EPS range, adjusted gross
    margin, each with its quote. Readers: the results flash parser, then the release-extras outlook reader."""
    import issuer_result_flash as flash
    import release_extras
    facts = {}
    try:
        profile = flash.PROFILES.get(ticker)
        parsed = profile['parse'](text, url) if profile else {'facts': []}
        facts = {f[0]: f[1] for f in parsed['facts'] if f[0].startswith('guidance')}
        period = period or parsed.get('period')
    except Exception:  # noqa: BLE001
        pass
    try:
        for f in release_extras.next_quarter_guidance(flat(text), period) if period else []:
            facts.setdefault(f[0], f[1])
    except Exception:  # noqa: BLE001
        pass
    out = {}
    flat_text = flat(text)
    revenue = outlook_range(facts.get('guidance-revenue'))
    if revenue:
        first = re.search(r'\d+(?:\.\d+)?', facts['guidance-revenue'])[0]
        quote = outlook_quote(flat_text, first) or outlook_quote(flat_text, first.rstrip('0').rstrip('.'))
        if quote:
            out['revenue'] = {**revenue, 'quote': quote}
    eps = per_share_range(facts.get('guidance-adjusted-eps'))
    if eps:
        quote = outlook_quote(flat_text, re.search(r'\d+\.\d+', facts['guidance-adjusted-eps'])[0])
        if quote:
            out['eps'] = {**eps, 'quote': quote}
    margin = facts.get('guidance-adjusted-gross-margin')
    m = re.fullmatch(r'(\d+(?:\.\d+)?)%-(\d+(?:\.\d+)?)%', str(margin or '')) or re.fullmatch(r'(\d+(?:\.\d+)?)%', str(margin or ''))
    if m:
        value = float((_d(m[1]) + _d(m[2])) / 2) if m.lastindex == 2 else float(m[1])
        quote = outlook_quote(flat_text, m[1])
        if quote:
            out['grossMargin'] = {'value': value, 'quote': quote}
    if 'grossMargin' not in out:
        table = outlook_margin(text)
        if table:
            out['grossMargin'] = {'value': table[0], 'quote': table[1]}
    return out


# ---- from a release alone (the monitor, at analysis time) ---------------------------------------------------------------------

MU_SEGMENTS = {'cloud': ('クラウドメモリー', 'Cloud Memory'), 'core': ('コアデータセンター', 'Core Data Center'),
               'client': ('モバイル・PC', 'Mobile and Client'), 'auto': ('車載・組み込み', 'Automotive and Embedded')}
FACTS = __import__('pathlib').Path(__file__).resolve().parents[2] / 'lib/research/deep-dive/facts'


def stored_facts(ticker, folder=None):
    """The committed facts of the company's last reviewed quarter (lib/research/deep-dive/facts/<TICKER>.json), or None."""
    import json
    path = (folder or FACTS) / f'{ticker}.json'
    try:
        return json.loads(path.read_text(encoding='utf-8'))
    except (OSError, ValueError):
        return None


def _money(value):
    m = re.fullmatch(r'\$(-?\d+(?:\.\d+)?)([BM])', str(value or ''))
    return float(_d(m[1]) * (1000 if m[2] == 'B' else 1)) if m else None


def _guidance(value):
    text = str(value or '')
    band = re.fullmatch(r'\$(\d+(?:\.\d+)?)([BM]) ± \$(\d+(?:\.\d+)?)([BM])', text)
    span = re.fullmatch(r'\$(\d+(?:\.\d+)?)([BM])-\$(\d+(?:\.\d+)?)([BM])', text)
    pct_band = re.fullmatch(r'\$(\d+(?:\.\d+)?)([BM]) ± (\d+(?:\.\d+)?)%', text)
    single = re.fullmatch(r'\$(\d+(?:\.\d+)?)([BM])', text)
    s = {'B': 1000, 'M': 1}
    if single:
        value = float(_d(single[1]) * s[single[2]])
        return {'low': value, 'high': value}
    if band:
        mid, plus = _d(band[1]) * s[band[2]], _d(band[3]) * s[band[4]]
        return {'low': float(mid - plus), 'high': float(mid + plus)}
    if span:
        return {'low': float(_d(span[1]) * s[span[2]]), 'high': float(_d(span[3]) * s[span[4]])}
    if pct_band:
        mid = _d(pct_band[1]) * s[pct_band[2]]
        plus = mid * _d(pct_band[3]) / 100
        return {'low': float(mid - plus), 'high': float(mid + plus)}
    return None


def same_quarter_facts(ticker, release, stored, prior=None, materials=()):
    """The committed facts when the release is the quarter they describe (the one-time batch over the latest stored releases): the release's
    own revenue reading equals the stored one. Materials read now are added (their record free cash flow and inventory days)."""
    if not stored or ticker == 'MU' and not stored.get('period'):
        return None
    try:
        if ticker == 'MU':
            import watch_earnings
            current = watch_earnings.parse({'body': release.get('text') or '', 'title': release.get('title') or '', 'url': release.get('url')})['metrics']['revenueMillionUSD']
        else:
            import issuer_result_flash as flash
            parsed = flash.PROFILES[ticker]['parse'](release.get('text') or '', release.get('url'))
            current = _money(next((f[1] for f in parsed['facts'] if f[0] == 'revenue'), None))
    except Exception:  # noqa: BLE001
        return None
    if current is None or abs(current - float((stored.get('revenue') or {}).get('current') or 0)) > 0.5 * max(1, abs(current)) / 100:
        return None
    out = dict(stored)
    if materials:
        record = record_fcf([m.get('text') for m in materials])
        if record and (out.get('cash') or {}).get('freeCashFlow') is not None and not out['cash'].get('freeCashFlowRecord'):
            out['cash'] = {**out['cash'], 'freeCashFlowRecord': True}
            out['evidence'] = list(out.get('evidence') or []) + [{'field': 'cash.freeCashFlowRecord', 'url': materials[0]['url'], 'quote': record}]
        inventory = None if out.get('inventoryDays') else inventory_days([m.get('text') for m in materials])
        if inventory:
            out['inventoryDays'] = inventory[0]
            out['evidence'] = list(out.get('evidence') or []) + [{'field': 'inventoryDays', 'url': materials[0]['url'], 'quote': inventory[1]}]
    return out


def from_release(ticker, release, prior=None, prior_dive=None, materials=(), previous_facts=None):
    """Facts for a new release the monitor just read: the figures from the issuer parsers (Micron's own, or the results flash),
    the quarters continued from the previous dive file or the previous facts, segments where the parser reads them (Micron)."""
    import earnings_dive_generate as gen
    text, url = release.get('text') or '', release.get('url')
    segments = None
    same = same_quarter_facts(ticker, release, previous_facts, prior=prior, materials=materials)
    if same:
        return same
    if ticker == 'MU':
        import watch_earnings
        parsed = watch_earnings.parse({'body': text, 'title': release.get('title') or '', 'url': url})
        m = parsed['metrics']
        period, currency = parsed['period'], 'USD'
        numbers = {'revenue': {'current': m['revenueMillionUSD'], 'previous': m['previousRevenueMillionUSD'], 'yearAgo': m.get('yearAgoRevenueMillionUSD')},
                   'adjustedEPS': m.get('adjustedEPS'),
                   'grossMargin': {'current': m['adjustedGrossMarginPercent'], 'previous': m['previousAdjustedGrossMarginPercent']} if 'adjustedGrossMarginPercent' in m else None,
                   'guidance': {'low': m['guidanceLowMillionUSD'], 'high': m['guidanceHighMillionUSD']} if 'guidanceLowMillionUSD' in m else None}
        if m.get('segments'):
            segments = [{'key': k, 'nameJa': MU_SEGMENTS.get(k, (k, k))[0], 'nameEn': MU_SEGMENTS.get(k, (k, k))[1],
                         'current': s['revenueMillionUSD'], 'previous': s['previousRevenueMillionUSD']} for k, s in m['segments'].items()]
        before = list((previous_facts or {}).get('quarters') or [])
    else:
        import issuer_result_flash as flash
        parsed = flash.PROFILES[ticker]['parse'](text, url)
        f = {fact[0]: fact for fact in parsed['facts']}
        period, currency = gen.normalize_period(parsed.get('period')), (prior_dive or {}).get('currency', 'USD')
        current = _money((f.get('revenue') or [None, None])[1])
        if current is None or not prior_dive or gen.normalize_period(prior_dive.get('period')) == period:
            return None
        eps = f.get('adjusted-eps') or f.get('eps')
        eps_value = re.fullmatch(r'\$(-?\d+(?:\.\d+)?)', str((eps or [None, ''])[1]))
        numbers = {'revenue': {'current': current, 'previous': prior_dive['numbers']['revenue']['current'],
                               'yearAgo': _money((f.get('revenue') or [None, None, None])[2])},
                   'adjustedEPS': float(eps_value[1]) if eps_value and 'adjusted-eps' in f else None,
                   'grossMargin': None, 'guidance': _guidance((f.get('guidance-revenue') or [None, None])[1])}
        before = [{'label': h['label'], 'end': h['end'], 'revenue': h['value']} for h in prior_dive.get('history') or []]
        before.append({'label': prior_dive['period'], 'end': prior_dive['periodEnd'], 'revenue': prior_dive['numbers']['revenue']['current']})
    last_end = before[-1]['end'] if before else None
    end = gen.period_end(text, last_end, release.get('releasedOn'))
    if not end:
        return None
    quarters = (before + [{'label': period, 'end': end, 'revenue': numbers['revenue']['current']}])[-5:]
    return facts(ticker, period, end, currency, {'url': url, 'text': text}, numbers, quarters, prior=prior, materials=materials,
                 prior_dive=prior_dive, segments=segments)
