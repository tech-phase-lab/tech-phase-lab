"""More figures from the company's own results release (owner, Nov 23: the results card showed revenue and EPS only and was "unusable").

The table parsers (issuer_result_flash) stay the source of the headline figures. This adds, from the same release text, only what the
release states in fixed wording: non-GAAP (adjusted) EPS and net income, free cash flow, operating cash flow, ending ARR, Data Center
revenue, the GAAP gross margin, and the company's own guidance (next quarter and full year: revenue and adjusted EPS).

Rules (no model, no estimate):
- a figure is read only where its label, its number and its unit stand together in one sentence or one guidance-table row;
- a figure the release states twice with different values is ambiguous and left out;
- a key the table parser already gave is never replaced;
- the prior-year figure is kept only when the same sentence states it ("compared to $283.6 million");
- a stated growth rate ("grew 25% year-over-year") is kept as the release states it.
"""
import json
import re
from decimal import Decimal

import issuer_result_flash as flash

AMOUNT = r'\$\s?(\d{1,3}(?:,\d{3})+(?:\.\d+)?|\d+(?:\.\d+)?)\s?(billion|million)\b'
PER_SHARE = r'\$(\d+\.\d{2})\b'
PRIOR_AMOUNT = r'(?:,? compared to (a (?:net )?loss of )?' + AMOUNT + r')?'
PRIOR_SHARE = r'(?:,? compared (?:to|with) (a (?:net )?loss of )?' + PER_SHARE + r')?'
GAP = r'[^$.;•]{0,120}?'
# a growth rate stated right after the figure, year over year only (Salesforce, Dec 2: "$4.14, up 27% Y/Y")
STATED_UP = r'(?:,? (up|down) \(?(\d+(?:\.\d+)?)%\)? (?:Y/Y|year[- ]over[- ]year))?'
NOT_RANGE = r'(?!\s*(?:to|-|\u2013|and)\s*\$)'

LABELS = {
    'adjusted-eps': ('調整後EPS', 'Adjusted EPS'),
    'adjusted-net-income': ('調整後純利益', 'Adjusted net income'),
    'free-cash-flow': ('フリーキャッシュフロー', 'Free cash flow'),
    'operating-cash-flow': ('営業キャッシュフロー', 'Operating cash flow'),
    'arr': ('ARR', 'ARR'),
    'data-center-revenue': ('データセンター売上高', 'Data Center revenue'),
    'gross-margin': ('粗利益率', 'Gross margin'),
    'cash-and-investments': ('現金・短期投資', 'Cash and short-term investments'),
    'adjusted-gross-margin': ('調整後粗利益率', 'Adjusted gross margin'),
    'adjusted-operating-income': ('調整後営業利益', 'Adjusted operating income'),
}

# key, pattern, kind ('amount' | 'share' | 'percent'). Groups: value [+ unit], then optional prior (loss flag, value [, unit]).
SENTENCES = (
    # never a range: "Non-GAAP diluted net income per share of $4.05 to $4.35" is Lumentum's outlook, not its result (Nov 28)
    ('adjusted-eps', re.compile(r'(?i:non-GAAP (?:diluted )?(?:net income|earnings) per (?:diluted )?share)' + GAP + r' (?:was|of) '
                                + PER_SHARE + NOT_RANGE + PRIOR_SHARE + STATED_UP), 'share'),
    # "record non-GAAP diluted EPS of $9.45" (Dell), "non-GAAP diluted EPS was $1.22" (KLA): the words right before the figure, so an
    # outlook ("non-GAAP diluted EPS guidance of $29.68") never matches
    ('adjusted-eps', re.compile(r'(?<![A-Za-z-])(?i:non-GAAP (?:fully )?diluted EPS) (?:was|of) ' + PER_SHARE + NOT_RANGE + PRIOR_SHARE), 'share'),
    ('adjusted-net-income', re.compile(r'(?i:non-GAAP net income)(?: attributable to [A-Za-z .,]{1,40}?)? (?:was|of) ' + AMOUNT
                                       + PRIOR_AMOUNT), 'amount'),
    ('free-cash-flow', re.compile(r'(?i:free cash flow) (?:was|totaled) ' + AMOUNT + PRIOR_AMOUNT), 'amount'),
    ('operating-cash-flow', re.compile(r'(?i:net cash (?:generated|provided) (?:from|by) operat(?:ions|ing activities)|cash flow from operations)'
                                       r' (?:was|totaled) ' + AMOUNT + PRIOR_AMOUNT), 'amount'),
    ('data-center-revenue', re.compile(r'(?<![A-Za-z])Data Center revenue (?:of|was) ' + AMOUNT + r'(?:, up (\d+)% from a year ago)?'), 'amount'),
    ('gross-margin', re.compile(r'(?<![A-Za-z-])GAAP gross margin (?:was|of) (\d+(?:\.\d+)?)%(?:, compared to (\d+(?:\.\d+)?)%)?'), 'percent'),
    # "Ending cash and short-term investment balance of $872.6 million" (Credo, Dec 1)
    ('cash-and-investments', re.compile(r'(?i:ending cash(?:, cash equivalents)? and (?:short-term |marketable )?investments?(?: balance)?) (?:of|was) '
                                        + AMOUNT + PRIOR_AMOUNT), 'amount'),
)
ARR = re.compile(r'(?i:(?:ending )?(?:annual recurring revenue(?: \(ARR\))?|ARR)) (?:grew|increased|rose) (\d+(?:\.\d+)?)%'
                 r' (?:year[- ]over[- ]year )?to ' + AMOUNT)

# Guidance table: "Q3 FY27 Guidance Full Year FY27 Guidance  Total revenue $1,523.2 - $1,529.2 million $5,991.1 - $6,011.1 million ..."
TABLE_HEAD = re.compile(r'\b(Q[1-4] FY\s?\d{2,4}) Guidance(?: (Full Year FY\s?\d{2,4}) Guidance)?\b')
CELL = r'\$\s?([\d,]+(?:\.\d+)?)(?: ?[-–] ?\$\s?([\d,]+(?:\.\d+)?))?(?: (million|billion))?'
TABLE_ROWS = (('revenue', r'Total revenue'), ('adjusted-eps', r'Non-GAAP net income per share[^$]{0,120}?diluted(?: \(\d\))*'))
# Sentence guidance: "Revenue is expected to be $108.0 billion, plus or minus 2%" / "revenue in the range of $1.52 billion to $1.53 billion"
OUTLOOK_PLUS_MINUS = re.compile(r'(?<![A-Za-z])Revenue is expected to be ' + AMOUNT + r', plus or minus (\d+(?:\.\d+)?)%')
OUTLOOK_RANGE = re.compile(r'(?i:(?:total )?revenue) (?:is expected to be |expected to be |of )?(?:in the range of|between) '
                           + AMOUNT.replace(r'\s?(billion|million)\b', r'\s?(billion|million)?') + r' (?:and|to|-) ' + AMOUNT)


MAX_FACTS = 40  # lib/research/market-results.ts accepts the same number (Dec 15: every figure the release states)
OUTLOOK_HEADING = re.compile(r'(?:Financial|Business) Outlook\b|\bOutlook(?=[A-Z•:])')


def millions(number, unit):
    value = Decimal(number.replace(',', ''))
    return value * 1000 if unit and unit.lower() == 'billion' else value


def short(year_label):
    """'FY27' / 'FY 2027' -> 'FY27'."""
    digits = re.sub(r'\D', '', year_label)
    return 'FY' + digits[-2:]


def one(matches):
    """The single value the release states (several identical statements count once); None when it states different values."""
    values = {m for m in matches}
    return next(iter(values)) if len(values) == 1 else None


def sentence_facts(head):
    found = []
    # a key may have several wordings: their readings are pooled, so two different figures stay ambiguous and are left out
    for key, kind in dict.fromkeys((k, kind) for k, _p, kind in SENTENCES):
        rows = []
        for m in (m for k, pattern, _k in SENTENCES if k == key for m in pattern.finditer(head)):
            g = m.groups()
            if kind == 'share':
                value = flash.per_share(Decimal(g[0]))
                prior = None if len(g) < 3 or g[2] is None else flash.per_share(-Decimal(g[2]) if g[1] else Decimal(g[2]))
                growth = (('+' if g[3] == 'up' else '-') + g[4] + '%') if len(g) > 4 and g[4] else None
                rows.append((value, prior, growth))
            elif kind == 'amount' and key == 'data-center-revenue':
                rows.append((flash.money_millions(millions(g[0], g[1])), None, ('+' + g[2] + '%') if g[2] else None))
            elif kind == 'amount':
                value = flash.money_millions(millions(g[0], g[1]))
                prior = None
                if g[3] is not None:
                    amount = millions(g[3], g[4])
                    prior = flash.money_millions(-amount if g[2] else amount)
                rows.append((value, prior, None))
            else:
                rows.append((g[0] + '%', (g[1] + '%') if g[1] else None, None))
        picked = one(rows) if rows else None
        if picked is None and rows and len({r[0] for r in rows}) == 1:
            # the same figure, once with its comparison and once without: keep the comparison only when no sentence states another
            priors, growths = {r[1] for r in rows if r[1]}, {r[2] for r in rows if r[2]}
            picked = (rows[0][0], priors.pop() if len(priors) == 1 else None, growths.pop() if len(growths) == 1 else None)
        if picked:
            found.append((key, *picked))
    arr = {(flash.money_millions(millions(m[2], m[3])), '+' + m[1] + '%') for m in ARR.finditer(head)}
    if len(arr) == 1:
        value, growth = next(iter(arr))
        found.append(('arr', value, None, growth))
    return found


def table_guidance(text):
    heads = list(TABLE_HEAD.finditer(text))
    if len(heads) != 1:
        return []
    head = heads[0]
    columns = [head[1]] + ([head[2]] if head[2] else [])
    block = text[head.end():head.end() + 2500]
    out = []
    for key, label in TABLE_ROWS:
        rows = re.findall(r'(?<![A-Za-z])' + label + r' ' + ' '.join([CELL] * len(columns)) + r'(?= |$)', block)
        if len(rows) != 1:
            continue
        cells = [rows[0][i * 3:(i + 1) * 3] for i in range(len(columns))]
        for index, (low, high, unit) in enumerate(cells):
            if key == 'revenue':
                if not unit:
                    break
                lo, hi = millions(low, unit), millions(high or low, unit)
                if lo <= 0 or hi < lo:
                    break
                value = flash.money_millions(lo) if lo == hi else flash.money_millions(lo) + '-' + flash.money_millions(hi)
            else:
                if unit or '.' not in low or (high and '.' not in high):
                    break
                lo, hi = Decimal(low), Decimal(high or low)
                if hi < lo:
                    break
                value = flash.per_share(lo) if lo == hi else flash.per_share(lo) + '-' + flash.per_share(hi)
            quarter = index == 0
            span = columns[index].split()[0] + ' ' + short(columns[index]) if quarter else short(columns[index])
            name = {'revenue': ('売上高', 'revenue'), 'adjusted-eps': ('調整後EPS', 'adjusted EPS')}[key]
            ja = f'会社予想 {name[0]}（{span}）' if quarter else f'会社予想 通期{name[0]}（{span}）'
            en = f'Guidance {name[1]} ({span})' if quarter else f'Full-year guidance {name[1]} ({span})'
            out.append(('guidance-' + ('' if quarter else 'fy-') + key, value, None, None, (ja, en)))
    return out


def sentence_guidance(text):
    plus_minus = {(flash.money_millions(millions(m[1], m[2])), m[3]) for m in OUTLOOK_PLUS_MINUS.finditer(text)}
    if len(plus_minus) == 1:
        value, band = next(iter(plus_minus))
        return [('guidance-revenue', f'{value} ± {band}%', None, None, ('会社予想 売上高（次四半期）', 'Guidance revenue (next quarter)'))]
    ranges = set()
    for m in OUTLOOK_RANGE.finditer(text):
        sentence = text[max(0, m.start() - 200):m.start()]
        sentence = sentence[sentence.rfind('.') + 1:]
        if re.search(r'(?i)full[- ]year|(?<!quarter of )fiscal (?:year )?20\d\d\b(?! (?:first|second|third|fourth) quarter)', sentence):
            continue
        unit = m[4]
        lo, hi = millions(m[1], m[2] or unit), millions(m[3], unit)
        if 0 < lo < hi:
            ranges.add(flash.money_millions(lo) + '-' + flash.money_millions(hi))
    if len(ranges) == 1:
        return [('guidance-revenue', ranges.pop(), None, None, ('会社予想 売上高（次四半期）', 'Guidance revenue (next quarter)'))]
    return []


# The next quarter's outlook in the wordings the tracked companies use (Nov 28). Groups: (low|mid, unit[, high|band, unit]) for revenue;
# each match must sit under (or in) a phrase naming the quarter after the release's own ("For the third quarter of 2026", "Second Quarter
# of Fiscal 2027 Financial Outlook", "fiscal first quarter 2027"), so a full-year outlook or another quarter is never taken.
N = r'(\d{1,3}(?:,\d{3})*(?:\.\d+)?)'
UNIT = r' (billion|million)'
NEXT_REVENUE = (
    ('band', re.compile(r'expects revenue to be approximately \$' + N + UNIT + r', plus or minus \$' + N + UNIT)),               # AMD
    ('pct', re.compile(r'expects revenue to be approximately \$' + N + UNIT + r', plus or minus (\d+(?:\.\d+)?)%')),            # AMD (Q3 2026)
    ('band', re.compile(r'•Revenue of \$' + N + UNIT + r', plus or minus \$' + N + UNIT)),                                         # STX
    ('band', re.compile(r'Total revenues are expected to be in a range of \$' + N + UNIT + r' \+/- \$' + N + UNIT)),              # KLAC
    ('band-millions', re.compile(r'Total revenue \$ ' + N + r' \+/- \$ ' + N + r'(?= Non-GAAP)')),                                # AMAT table, in millions
    ('pct', re.compile(r'Net revenue is expected to be \$' + N + UNIT + r' \+/- (\d+(?:\.\d+)?)%')),                           # MRVL
    ('single', re.compile(r'•Revenue of approximately \$' + N + UNIT + r';')),                                                    # ANET
    ('range-one-unit', re.compile(r'•Revenue of \$' + N + r' - \$?' + N + UNIT + r';')),                                              # ANET (Q3 2026)
    ('range', re.compile(r'(?<![A-Za-z])revenue of \$' + N + UNIT + r' to \$' + N + UNIT)),                                        # LITE
    ('range', re.compile(r'•Revenue within a range of \$' + N + UNIT + r' to \$' + N + UNIT)),                                     # ALAB
    # CRDO: a bullet in the SEC exhibit and the PDF, none on the IR page (the body the monitor reads, Dec 1)
    ('range', re.compile(r'(?:•|Outlook )Revenue is expected to be between \$' + N + UNIT + r' and \$' + N + UNIT)),               # CRDO
    ('range-one-unit', re.compile(r'total revenue to be in the range of \$' + N + r'-' + N + UNIT)),                              # META
)
NEXT_EPS = (
    ('range', re.compile(r'(?i:non-GAAP) diluted net income per share (?:between|of) \$(\d+\.\d\d) (?:and|to|-) \$(\d+\.\d\d)')),  # ANET, LITE
    ('band', re.compile(r'Non-GAAP diluted EPS is expected to be in a range of \$(\d+\.\d\d) \+/- \$(\d+\.\d\d)')),           # KLAC
    ('band', re.compile(r'Non-GAAP diluted EPS of \$(\d+\.\d\d), plus or minus \$(\d+\.\d\d)')),                              # STX
    ('band', re.compile(r'Non-GAAP diluted EPS \$ (\d+\.\d\d) \+/- \$ (\d+\.\d\d)')),                                        # AMAT
    ('band', re.compile(r'Non-GAAP diluted net income per share is expected to be \$(\d+\.\d\d) \+/- \$(\d+\.\d\d)')),          # MRVL
)
# Dec 2 (owner: 「数字少なすぎ」): the GAAP EPS and the gross margins of the same next-quarter outlook, where the release states them.
NEXT_GAAP_EPS = (
    ('band', re.compile(r'(?<![A-Za-z-])GAAP diluted net income per share is expected to be \$(\d+\.\d\d) \+/- \$(\d+\.\d\d)')),  # MRVL
)
PCT = r'(\d{1,2}(?:\.\d+)?)%'
NEXT_MARGIN = (
    ('guidance-gross-margin', re.compile(r'(?<![A-Za-z-])GAAP gross margin is expected to be (?:between )?' + PCT + r' (?:to|and) ' + PCT),
     ('次四半期見通し 粗利益率', 'Next-quarter guidance Gross margin')),                                                       # MRVL, CRDO
    ('guidance-adjusted-gross-margin', re.compile(r'(?i:non-GAAP) gross margin is expected to be (?:between )?' + PCT + r' (?:to|and) ' + PCT),
     ('次四半期見通し 調整後粗利益率', 'Next-quarter guidance Adjusted gross margin')),
    # TSMC: "Gross profit margin is expected to be between 65% and 67%; Operating profit margin is expected to be between 56.5% and 58.5%"
    ('guidance-gross-margin', re.compile(r'Gross profit margin is expected to be between ' + PCT + r' and ' + PCT),
     ('次四半期見通し 粗利益率', 'Next-quarter guidance Gross margin')),
    ('guidance-operating-margin', re.compile(r'Operating profit margin is expected to be between ' + PCT + r' and ' + PCT),
     ('次四半期見通し 営業利益率', 'Next-quarter guidance Operating margin')),
)
QUARTER_NAMES = ('first', 'second', 'third', 'fourth')
QUARTER_PHRASE = re.compile(r'(?i)\b(?:(first|second|third|fourth)[- ]quarter (?:of )?(?:fiscal (?:year )?)?(20\d\d)'
                            r'|fiscal (first|second|third|fourth) quarter (20\d\d)|Q([1-4]) FY ?(20\d\d))\b')


def following_quarter(period):
    """'Q2 2026' -> (3, 2026); 'Q4 FY2026' -> (1, 2027); None for any other period."""
    m = re.fullmatch(r'Q([1-4]) (?:FYE?)?(20\d\d|\d\d)', period or '')  # 'Q2 FYE27': Arm's own name for its fiscal year
    return (int(m[1]) % 4 + 1, (int(m[2]) if len(m[2]) == 4 else 2000 + int(m[2])) + (m[1] == '4')) if m else None


def named_quarter(before):
    """The last quarter named in `before` (the text up to an outlook figure), as (quarter, year), or None."""
    found = list(QUARTER_PHRASE.finditer(before))
    if not found:
        return None
    g = found[-1].groups()
    if g[0]:
        return QUARTER_NAMES.index(g[0].lower()) + 1, int(g[1])
    if g[2]:
        return QUARTER_NAMES.index(g[2].lower()) + 1, int(g[3])
    return int(g[4]), int(g[5])


def next_quarter_guidance(text, period):
    """[guidance-revenue, guidance-adjusted-eps] of the next quarter where the release states them in one of the wordings above."""
    want = following_quarter(period)
    if not want:
        return []
    out = []
    revenue = set()
    for kind, pattern in NEXT_REVENUE:
        for m in pattern.finditer(text):
            if named_quarter(text[max(0, m.start() - 500):m.end()]) != want:
                continue
            g = m.groups()
            if kind == 'band':
                value = f'{flash.money_millions(millions(g[0], g[1]))} \u00b1 {flash.money_millions(millions(g[2], g[3]))}'
            elif kind == 'band-millions':
                value = f'{flash.money_millions(millions(g[0], "million"))} \u00b1 {flash.money_millions(millions(g[1], "million"))}'
            elif kind == 'pct':
                value = f'{flash.money_millions(millions(g[0], g[1]))} \u00b1 {g[2]}%'
            elif kind == 'single':
                value = flash.money_millions(millions(g[0], g[1]))
            else:
                lo, hi = (millions(g[0], g[2]), millions(g[1], g[2])) if kind == 'range-one-unit' else (millions(g[0], g[1]), millions(g[2], g[3]))
                if not 0 < lo < hi:
                    continue
                value = flash.money_millions(lo) + '-' + flash.money_millions(hi)
            revenue.add((value, m.end()))
    if len({v for v, _ in revenue}) != 1:
        return []
    value, at = min(revenue, key=lambda r: r[1])
    out.append(('guidance-revenue', value, None, None, ('次四半期見通し 売上高', 'Next-quarter guidance Revenue')))
    eps = set()
    for kind, pattern in NEXT_EPS:
        for m in pattern.finditer(text, at, at + 900):  # in the same outlook, after its revenue
            a, b = Decimal(m[1]), Decimal(m[2])
            if kind == 'range' and a < b:
                eps.add(flash.per_share(a) + '-' + flash.per_share(b))
            elif kind == 'band':
                eps.add(f'{flash.per_share(a)} \u00b1 {flash.per_share(b)}')
    if len(eps) == 1:
        out.append(('guidance-adjusted-eps', eps.pop(), None, None, ('次四半期見通し 調整後EPS', 'Next-quarter guidance Adjusted EPS')))
    out += same_outlook(text, at)
    return out


OPEX_VALUE = r' (?:are|is) expected to be (?:approximately |between )?\$' + N + UNIT + r'(?: (?:and|to) \$' + N + UNIT + r')?'
NEXT_OPEX = (
    ('guidance-operating-expenses', re.compile(r'(?<![A-Za-z-])GAAP operating expenses' + OPEX_VALUE),
     ('次四半期見通し 営業費用', 'Next-quarter guidance Operating expenses')),                                                 # MRVL, CRDO
    ('guidance-adjusted-operating-expenses', re.compile(r'(?i:non-GAAP) operating expenses' + OPEX_VALUE),
     ('次四半期見通し 調整後営業費用', 'Next-quarter guidance Adjusted operating expenses')),
)


def same_outlook(text, at):
    """The GAAP EPS and gross margins stated in the same outlook, right after its revenue (within 900 characters): each only when the
    release states one value for it there."""
    out = []
    gaap = {f'{flash.per_share(Decimal(m[1]))} \u00b1 {flash.per_share(Decimal(m[2]))}'
            for _kind, pattern in NEXT_GAAP_EPS for m in pattern.finditer(text, at, at + 900)}
    if len(gaap) == 1:
        out.append(('guidance-eps', gaap.pop(), None, None, ('次四半期見通し EPS', 'Next-quarter guidance EPS')))
    for key, pattern, labels in NEXT_OPEX:
        found = set()
        for m in pattern.finditer(text, max(0, at - 50), at + 900):
            g = m.groups()
            if g[2] is None:
                found.add(flash.money_millions(millions(g[0], g[1])))
            elif 0 < millions(g[0], g[1]) < millions(g[2], g[3]):
                found.add(flash.money_millions(millions(g[0], g[1])) + '-' + flash.money_millions(millions(g[2], g[3])))
        if len(found) == 1:
            out.append((key, found.pop(), None, None, labels))
    for key, pattern, labels in NEXT_MARGIN:
        found = {(m[1], m[2]) for m in pattern.finditer(text, max(0, at - 50), at + 900) if Decimal(m[1]) < Decimal(m[2])}
        if len(found) == 1:
            lo, hi = found.pop()
            out.append((key, f'{lo}%-{hi}%', None, None, labels))
    return out


# ---- figures some companies print only in their own table shapes (earnings-card-1202 §7-3: the previous quarter of every watched company
# read, Dec 2). Each pattern is specific to one layout; a figure is taken only when the whole row reads.
D = r'(\d+(?:\.\d+)?)'
TABLE_MARGINS = (
    # Dell: "Percentage of Total Net Revenue: Gross margin 21.0 % 20.7 % ..." (this quarter, a year earlier, then year to date)
    ('dell', re.compile(r'Percentage of Total Net Revenue: Gross margin ' + D + r' ?% ' + D + r' ?%'), (('gross-margin', 1, 2),)),
    # Micron: "Gross margin 47,047 35,056 5,054 47,204 35,199 5,169 Percent of revenue 86.8 % 84.6 % 44.7 % 87.0 % 84.9 % 45.7 %"
    # (GAAP this quarter, last quarter, a year earlier, then the same three non-GAAP)
    # Arm: "Gross margin (%) 97.1% 97.4% 97.9% 98.2%" (GAAP this quarter, a year earlier, then non-GAAP)
    ('arm', re.compile(r'Gross margin \(%\) ' + D + r' ?% ' + D + r' ?% ' + D + r' ?% ' + D + r' ?%'), (('gross-margin', 1, 2), ('adjusted-gross-margin', 3, 4))),
    ('micron', re.compile(r'Gross margin [\d,]+ [\d,]+ [\d,]+ [\d,]+ [\d,]+ [\d,]+ Percent of revenue ' + D + r' ?% ' + D + r' ?% ' + D + r' ?% '
                          + D + r' ?% ' + D + r' ?% ' + D + r' ?%'), (('gross-margin', 1, 3), ('adjusted-gross-margin', 4, 6))),
)


def table_margins(flat):
    out = []
    for _name, pattern, picks in TABLE_MARGINS:
        found = {m.groups() for m in pattern.finditer(flat)}
        if len(found) != 1:
            continue
        g = found.pop()
        out += [(key, g[now - 1] + '%', g[ago - 1] + '%', None) for key, now, ago in picks]
    return out


NUM = r'(\(?-?[\d,]+(?:\.\d+)?\)?)'


def nebius_statement(flat):
    """Nebius prints its statement with the year-earlier column first (2025 2026): operating income and diluted EPS read from it, each
    checked (revenues - total operating costs = operating income; net income / diluted shares = EPS) in both columns."""
    t = re.sub(r'\(([\d,.]+) \)', r'(\1)', flat)
    head = re.search(r'Consolidated Statements of Operations \(in millions of U\.S\. dollars.{0,200}?Revenues ' + NUM + ' ' + NUM, t)
    if not head:
        return []
    block = t[head.start():head.start() + 3000]
    val = lambda x: flash.signed(x)
    rev = [val(head[1]), val(head[2])]
    total = re.search(r'Total operating costs and expenses ' + NUM + ' ' + NUM, block)
    op = re.search(r'Income / \(loss\) from operations ' + NUM + ' ' + NUM, block)
    out = []
    if total and op and all(abs(rev[i] - val(total[i + 1]) - val(op[i + 1])) <= Decimal('0.15') for i in (0, 1)):
        out.append(('operating-income', flash.money_millions(val(op[2])), flash.money_millions(val(op[1])), None, ('営業損益', 'Operating income / (loss)')))
    net = re.search(r'Net income / \(loss\) ' + NUM + ' ' + NUM + ' ' + NUM, block)
    eps = re.search(r'Net income / \(loss\) per Class A and Class B share: Basic ' + NUM + ' ' + NUM + ' ' + NUM + ' ' + NUM + ' Diluted ' + NUM + ' ' + NUM, block)
    shares = re.search(r'per share computation: Basic [\d,]+ [\d,]+ [\d,]+ [\d,]+ Diluted ([\d,]+) ([\d,]+)', block)
    if net and eps and shares:
        n = [val(net[1]), val(net[2])]
        e = [val(eps[5]), val(eps[6])]
        sh = [Decimal(shares[1].replace(',', '')) / 1_000_000, Decimal(shares[2].replace(',', '')) / 1_000_000]
        if all(sh[i] > 0 and abs(n[i] / sh[i] - e[i]) <= Decimal('0.015') + abs(e[i]) * Decimal('0.02') for i in (0, 1)):
            out.append(('eps', flash.per_share(e[1]), flash.per_share(e[0]), None, ('EPS（希薄化後）', 'Diluted EPS')))
    return out


def broadcom_highlights(flat):
    """Broadcom's 'Financial Highlights' table (GAAP and non-GAAP, this quarter and a year earlier) and its revenue by segment."""
    m = re.search(r'Financial Highlights GAAP Non-GAAP \(Dollars in millions, except per share data\) Q(\d) (\d\d) Q\1 (\d\d) Change Q\1 \2 Q\1 \3 Change (.{0,700})', flat)
    if not m:
        return []
    block, out = m[4], []
    cell = r'\$ ([\d,]+(?:\.\d+)?) \$ ([\d,]+(?:\.\d+)?) [+-]\d+ % '
    for key, label, kind in (('adjusted-operating-income', 'Operating income', 'amount'), ('adjusted-net-income', 'Net income', 'amount'),
                             ('adjusted-eps', r'Earnings per common share - diluted', 'share')):
        r = re.search(label + ' ' + cell + cell, block)
        if not r:
            continue
        a, b = Decimal(r[3].replace(',', '')), Decimal(r[4].replace(',', ''))
        out.append((key, flash.per_share(a) if kind == 'share' else flash.money_millions(a), flash.per_share(b) if kind == 'share' else flash.money_millions(b), None))
    seg = re.search(r'(?:Net r|R)evenue by segment \(Dollars in millions\) Q\d \d\d Q\d \d\d Change Semiconductor solutions \$ ([\d,]+) \d+ % \$ ([\d,]+) \d+ % [+-]\d+ % '
                    r'Infrastructure software ([\d,]+) \d+ ([\d,]+) \d+ [+-]\d+ % Total (?:net )?revenue \$ ([\d,]+) 100 % \$ ([\d,]+) 100 %', flat)
    if seg:
        v = [Decimal(x.replace(',', '')) for x in seg.groups()]
        if v[0] + v[2] == v[4] and v[1] + v[3] == v[5]:  # the segments add up in both columns
            out += [('segment-semiconductor-revenue', flash.money_millions(v[0]), flash.money_millions(v[1]), None, ('半導体ソリューション', 'Semiconductor solutions')),
                    ('segment-software-revenue', flash.money_millions(v[2]), flash.money_millions(v[3]), None, ('インフラソフトウェア', 'Infrastructure software'))]
    # Dec 15: the cash-flow table under the highlights ("Cash flow from operations $ 14,289 $ 7,703 +85 % Free cash flow $ 13,344 $ 7,466 +79 %")
    cf = re.search(r'\(Dollars in millions\) Q(\d) (\d\d) Q\1 (\d\d) Change Cash flow from operations \$ ([\d,]+) \$ ([\d,]+) [+-]\d+ % '
                   r'Free cash flow \$ ([\d,]+) \$ ([\d,]+) [+-]\d+ %', flat[m.start():m.end() + 1500])
    if cf and int(cf[2]) - int(cf[3]) == 1:
        v = [Decimal(x.replace(',', '')) for x in cf.groups()[3:]]
        out += [('operating-cash-flow', flash.money_millions(v[0]), flash.money_millions(v[1]), None),
                ('free-cash-flow', flash.money_millions(v[2]), flash.money_millions(v[3]), None)]
    return out


def tsmc_table(flat):
    """TSMC: the gross margin of this quarter and a year earlier from its own table (Net sales and Gross profit, NT$ million)."""
    m = re.search(r'Net sales ([\d,]+) ([\d,]+) -?[\d.]+ [\d,]+ -?[\d.]+ Gross profit ([\d,]+) ([\d,]+) ', flat)
    if not m or 'TSMC' not in flat[:4000]:
        return []
    v = [Decimal(x.replace(',', '')) for x in m.groups()]
    if not (v[0] > 0 and v[1] > 0):
        return []
    q = lambda a, b: format((a / b * 100).quantize(Decimal('0.1')), 'f') + '%'
    out = [('gross-margin', q(v[2], v[0]), q(v[3], v[1]), None)]
    # earnings-card-1202 §7-1: TSMC's EPS per share (NT$) and per ADR unit (US$), both as the release prints them
    adr = {m[1] for m in re.finditer(r'diluted earnings per share of NT\$\d+\.\d\d \(US\$(\d+\.\d\d) per ADR unit\)', flat)}
    if len(adr) == 1:
        out.append(('adr-eps', flash.per_share(Decimal(adr.pop())), None, None, ('EPS（ADR1単位）', 'EPS per ADR unit')))
    outlook = re.search(r'expects the overall performance for (?:first|second|third|fourth) quarter 20\d\d to be as follows(.{0,600})', flat)
    if outlook:
        for key, label, ja in (('guidance-gross-margin', 'Gross profit margin', '粗利益率'), ('guidance-operating-margin', 'Operating profit margin', '営業利益率')):
            g = re.search(label + r' is expected to be between ' + PCT + r' and ' + PCT, outlook[1])
            if g:
                out.append((key, f'{g[1]}%-{g[2]}%', None, None, (f'次四半期見通し {ja}', f'Next-quarter guidance {label}')))
    return out


QUARTER_WORD = {'first': 1, 'second': 2, 'third': 3, 'fourth': 4}
AMOUNT_B = r'\$' + N + r' (billion|million)'


def company_outlooks(flat, period):
    """The next quarter's outlook in layouts the sentence readers above do not know (Dec 2): Amazon, Sandisk's outlook table, Vertiv's
    midpoints, Arm's guidance table, ASML's euros. Only for the quarter after the release's own."""
    want = following_quarter(period)
    out = []
    if not want:
        return out
    m = re.search(r'(First|Second|Third|Fourth) Quarter (20\d\d) Guidance\s?•\s?Net sales are expected to be between ' + AMOUNT_B + ' and ' + AMOUNT_B, flat)
    if m and (QUARTER_WORD[m[1].lower()], int(m[2])) == want:  # Amazon
        lo, hi = millions(m[3], m[4]), millions(m[5], m[6])
        if 0 < lo < hi:
            out.append(('guidance-revenue', flash.money_millions(lo) + '-' + flash.money_millions(hi), None, None, ('次四半期見通し 売上高', 'Next-quarter guidance Revenue')))
    m = re.search(r'Business Outlook for Fiscal (First|Second|Third|Fourth) Quarter of (20\d\d).{0,120}?GAAP Non-GAAP(?:\(\d\))? Revenue \$([\d,]+) - \$([\d,]+) '
                  r'Gross Margin ' + D + r'% - ' + D + r'% ' + D + r'% - ' + D + r'% Operating Expenses \$([\d,]+) - \$([\d,]+) \$([\d,]+) - \$([\d,]+)', flat)
    if m and (QUARTER_WORD[m[1].lower()], int(m[2])) == want:  # Sandisk (in millions)
        rng = lambda a, b: flash.money_millions(millions(a, 'million')) + '-' + flash.money_millions(millions(b, 'million'))
        out += [('guidance-revenue', rng(m[3], m[4]), None, None, ('次四半期見通し 売上高', 'Next-quarter guidance Revenue')),
                ('guidance-gross-margin', f'{m[5]}%-{m[6]}%', None, None, ('次四半期見通し 粗利益率', 'Next-quarter guidance Gross margin')),
                ('guidance-adjusted-gross-margin', f'{m[7]}%-{m[8]}%', None, None, ('次四半期見通し 調整後粗利益率', 'Next-quarter guidance Adjusted gross margin')),
                ('guidance-operating-expenses', rng(m[9], m[10]), None, None, ('次四半期見通し 営業費用', 'Next-quarter guidance Operating expenses')),
                ('guidance-adjusted-operating-expenses', rng(m[11], m[12]), None, None, ('次四半期見通し 調整後営業費用', 'Next-quarter guidance Adjusted operating expenses'))]
        eps = re.search(r'N/A \$(\d+\.\d\d) - \$(\d+\.\d\d) Diluted Shares', flat[m.end():m.end() + 600])
        if eps:
            out.append(('guidance-adjusted-eps', flash.per_share(Decimal(eps[1])) + '-' + flash.per_share(Decimal(eps[2])), None, None,
                        ('次四半期見通し 調整後EPS', 'Next-quarter guidance Adjusted EPS')))
    m = re.search(r'Expects (first|second|third|fourth) quarter (20\d\d) net sales of \$([\d,]+) million', flat)
    if m and (QUARTER_WORD[m[1].lower()], int(m[2])) == want:  # Vertiv: the midpoint of its range
        out.append(('guidance-revenue', flash.money_millions(millions(m[3], 'million')), None, None, ('次四半期見通し 売上高（中央値）', 'Next-quarter guidance Revenue (midpoint)')))
        e = re.search(r'quarter ' + m[2] + r' diluted EPS of \$(\d+\.\d\d) and adjusted diluted EPS of \$(\d+\.\d\d), each at the midpoint', flat)
        if e:
            out += [('guidance-eps', flash.per_share(Decimal(e[1])), None, None, ('次四半期見通し EPS（中央値）', 'Next-quarter guidance EPS (midpoint)')),
                    ('guidance-adjusted-eps', flash.per_share(Decimal(e[2])), None, None, ('次四半期見通し 調整後EPS（中央値）', 'Next-quarter guidance Adjusted EPS (midpoint)'))]
    m = re.search(r'Q([1-4]) FYE(\d\d)Guidance Q([1-4]) FYE(\d\d)Results Q([1-4]) FYE(\d\d)Guidance Revenue \$([\d.]+)bn \+/- \$(\d+)m \$([\d.]+)bn '
                  r'\$([\d.]+)bn \+/- \$(\d+)m Non-GAAP operating expense(?: \(\d\))? ~\$(\d+)m \$(\d+)m ~\$(\d+)m Non-GAAP fully diluted earnings per share'
                  r'(?: \(\d\))? \$(\d+\.\d\d) \+/- \$(\d+\.\d\d) \$(\d+\.\d\d) \$(\d+\.\d\d) \+/- \$(\d+\.\d\d)', flat)
    if m and (int(m[5]), 2000 + int(m[6])) == want:  # Arm's guidance table: last quarter's guidance, its result, next quarter's guidance
        out += [('guidance-revenue', f'{flash.money_millions(millions(m[10], "billion"))} ± {flash.money_millions(Decimal(m[11]))}', None, None,
                 ('次四半期見通し 売上高', 'Next-quarter guidance Revenue')),
                ('guidance-adjusted-operating-expenses', flash.money_millions(Decimal(m[14])), None, None, ('次四半期見通し 調整後営業費用（約）', 'Next-quarter guidance Adjusted operating expenses (approx.)')),
                ('guidance-adjusted-eps', f'{flash.per_share(Decimal(m[18]))} ± {flash.per_share(Decimal(m[19]))}', None, None,
                 ('次四半期見通し 調整後EPS', 'Next-quarter guidance Adjusted EPS'))]
    m = re.search(r'forward-looking guidance for Q([1-4]) FY (20\d\d): •Total revenues are expected to grow between ' + D + r'% and ' + D + r'% in constant currency and USD\.'
                  r'.{0,220}?Non-GAAP earnings per share is expected to be between \$(\d+\.\d\d) and \$(\d+\.\d\d) in constant currency and between '
                  r'\$(\d+\.\d\d) and \$(\d+\.\d\d) in USD', flat)
    if m and (int(m[1]), int(m[2])) == want:  # Oracle: revenue as growth (constant currency and USD alike), EPS in USD
        out += [('guidance-revenue-growth', f'{m[3]}%-{m[4]}%', None, None, ('次四半期見通し 売上高の伸び（前年比）', 'Next-quarter guidance Revenue growth')),
                ('guidance-adjusted-eps', flash.per_share(Decimal(m[7])) + '-' + flash.per_share(Decimal(m[8])), None, None,
                 ('次四半期見通し 調整後EPS', 'Next-quarter guidance Adjusted EPS'))]
    m = re.search(r'ASML expects Q([1-4]) (20\d\d) total net sales between €(\d+(?:\.\d+)?) billion and €(\d+(?:\.\d+)?) billion, and a gross margin '
                  r'(?:around|of approximately|between) (\d+(?:\.\d+)?)%', flat)
    if m and (int(m[1]), int(m[2])) == want:  # ASML, in euros as it reports
        out += [('guidance-revenue', f'€{m[3]}B-€{m[4]}B', None, None, ('次四半期見通し 売上高', 'Next-quarter guidance Revenue')),
                ('guidance-gross-margin', f'{m[5]}%', None, None, ('次四半期見通し 粗利益率（前後）', 'Next-quarter guidance Gross margin (around)'))]
    return out


# ---- the outlook in the common wordings (Dec 10) ------------------------------------------------------------------------------
# After Broadcom's FY26 Q4 card lost its guidance, the outlook is also read in the wordings most releases share, as a fallback that only
# ADDS: it runs after every reader above and gives nothing for a horizon those already gave. A figure is taken only when
# - its line names revenue or sales itself (no segment, subscription, backlog, ARR or per-share line: the word right before it must be
#   "Total", a verb such as "expects", a period or a table heading), and the gap before the amount holds no other figure;
# - the last period phrase before it names the quarter after the release's own ("For the fiscal second quarter 2027, we expect:",
#   "fourth quarter FY27 revenue guidance", "Q1 FY27 Estimates", "For the quarter ending December 27, 2026") or the fiscal year in
#   progress (after a fourth quarter: the next one), and an outlook word (expect, guidance, outlook, target, forecast, estimate) stands
#   between that phrase and the figure;
# - the release states one value for that horizon (the same range in a bullet and a table counts once).
REV_WORD = r'(?:[Tt]otal (?:net )?|[Nn]et )?(?:[Rr]evenues?|[Ss]ales)'
BULLETS = ('•', '●', '◦', '▪', '–')
REV_BEFORE = re.compile(r'(?:^|[•●◦▪;)(]|(?i:guidance|outlook|targets?|expects?|follows|estimates?)\d?:|\b(?:[Tt]otal|[Nn]et|expects?|expected|its|our|of|the|FY\'?\d\d|20\d\d|year|quarter|Q[1-4]|Estimates\d?'
                        r'|[Gg]uidance|[Oo]utlook|[Tt]argets?|GAAP|Non-GAAP|raising|raises|providing|initiates?))\s*$')
UNIT_WORD = r'(?:\s?([BbMm])illion|([BM]))\b'
MONEY = r'\$\s?(\d{1,3}(?:,\d{3})*(?:\.\d+)?)'
OUTLOOK_VALUE = re.compile(
    REV_WORD + r'(?P<gap>[^$.;•●◦▪%]{0,80}?)'
    r'(?:' + MONEY + r'(?:' + UNIT_WORD + r')?\s?(?:to|and|-|–)\s?' + MONEY + UNIT_WORD
    + r'|' + MONEY + UNIT_WORD + r',? (?:\+/-|plus or minus|±) ?' + MONEY + UNIT_WORD
    + r'|' + MONEY + UNIT_WORD + r',? (?:\+/-|plus or minus|±) ?(\d+(?:\.\d+)?)%'
    + r'|(?:approximately|about|of) ' + MONEY + UNIT_WORD + r'(?! ?(?:to|and|-|–|\+/-|plus or minus|±)\s?\$))')
GAP_REFUSED = re.compile(r'(?i)backlog|run[- ]rate|\bARR\b|obligation|booking|order|per share|\bEPS\b|margin|growth|increase|decrease|'
                         r'compared|prior|previous|from|up |down |was|were|record|reported|grew|rose|fell')
CLAUSE_REFUSED = re.compile(r'(?i)generat|acqui|headquarter|\bbusiness\b|division|segment|annual')
OUTLOOK_WORD = re.compile(r'(?i)expect|guidance|outlook|target|forecast|estimate')
HORIZON = re.compile(
    r"(?i)\b(?:(?P<q1>first|second|third|fourth)[- ]quarter(?: of)?(?: fiscal(?: year)?)? ?(?:FY ?|')?(?P<y1>(?:20)?\d\d)\b"
    r"|fiscal (?P<q2>first|second|third|fourth) quarter (?:of )?(?:fiscal )?(?:FY ?)?(?P<y2>(?:20)?\d\d)\b"
    r"|Q(?P<q3>[1-4]) ?(?:FY|F|fiscal(?: year)?)? ?'?(?P<y3>(?:20)?\d\d)\b"
    r"|quarter ending (?P<m4>January|February|March|April|May|June|July|August|September|October|November|December) \d{1,2}, (?P<y4>20\d\d)"
    r"|(?:full[- ]year|fiscal year|fiscal|year) (?:of )?(?:fiscal )?(?:FY ?)?'?(?P<y5>(?:20)?\d\d)\b"
    r"|\bFY ?'?(?P<y6>(?:20)?\d\d)\b(?! ?Q[1-4])"
    r"|(?P<y7>20\d\d) (?:financial )?(?:guidance|outlook))")


def _amount(number, unit_word, unit_letter):
    unit = (unit_word or unit_letter or '').lower()
    if unit not in ('b', 'm'):
        return None
    return millions(number, 'billion' if unit == 'b' else 'million')


def _year(text):
    return int(text) if len(text) == 4 else 2000 + int(text)


def _horizon(m):
    """('quarter', (q, year)) / ('month', (month, year)) / ('year', year) of a HORIZON match."""
    g = m.groupdict()
    for q, y in (('q1', 'y1'), ('q2', 'y2')):
        if g[q]:
            return 'quarter', (QUARTER_NAMES.index(g[q].lower()) + 1, _year(g[y]))
    if g['q3']:
        return 'quarter', (int(g['q3']), _year(g['y3']))
    if g['m4']:
        return 'month', (MONTHS.index(g['m4'].lower()) + 1, int(g['y4']))
    return 'year', _year(g['y5'] or g['y6'] or g['y7'])


def _release_horizons(period):
    """(the next quarter as ('quarter', (q, y)) or ('month', (m, y)), the fiscal year an outlook may cover) for a release period."""
    nxt = following_quarter(period)
    if nxt:
        m = re.fullmatch(r'Q([1-4]) (?:FYE?)?(20\d\d|\d\d)', period)
        quarter, year = int(m[1]), _year(m[2])
        return ('quarter', nxt), (year + 1 if quarter == 4 else year)
    m = re.fullmatch(r'([A-Z][a-z]{2}) (20\d\d) quarter', period or '')  # Lam: 'Sep 2026 quarter'
    if m:
        month = [x[:3] for x in MONTHS].index(m[1].lower()) + 1
        nxt_month, nxt_year = (month + 3, int(m[2])) if month <= 9 else (month - 9, int(m[2]) + 1)
        return ('month', (nxt_month, nxt_year)), None
    return None, None


def _outlook_value(m):
    g = m.groups()  # gap, then the alternatives' groups in order
    lo, lo_w, lo_l, hi, hi_w, hi_l = g[1:7]
    if lo is not None:  # a range: the low end may borrow the high end's unit ("$10.3 to $10.5 billion")
        a = _amount(lo, lo_w, lo_l) if (lo_w or lo_l) else _amount(lo, hi_w, hi_l)
        b = _amount(hi, hi_w, hi_l)
        return flash.money_millions(a) + '-' + flash.money_millions(b) if a is not None and b is not None and 0 < a < b else None
    mid, mid_w, mid_l, band, band_w, band_l = g[7:13]
    if mid is not None:
        a, b = _amount(mid, mid_w, mid_l), _amount(band, band_w, band_l)
        return f'{flash.money_millions(a)} ± {flash.money_millions(b)}' if a and b and 0 < b < a else None
    mid, mid_w, mid_l, pct = g[13:17]
    if mid is not None:
        a = _amount(mid, mid_w, mid_l)
        return f'{flash.money_millions(a)} ± {pct}%' if a and Decimal(pct) < 50 else None
    one, one_w, one_l = g[17:20]
    a = _amount(one, one_w, one_l)
    return flash.money_millions(a) if a and a > 0 else None


WORD_NUMBERS = {w: i for i, w in enumerate(('zero', 'one', 'two', 'three', 'four', 'five', 'six', 'seven', 'eight', 'nine', 'ten', 'eleven',
                                            'twelve', 'thirteen', 'fourteen', 'fifteen'))}
FY_GROWTH = re.compile(r'(?i)expects? full[- ]year (constant currency )?revenue growth (?:in the range of |of )?(\d+|[a-z]+)(?:-to-| to |-)(\d+|[a-z]+)(?: percent|%)')


def same_value(a, b):
    """'$130.0B ± 3%' and '$130B ± 3%' are the same outlook (each number compared as a number)."""
    canon = lambda v: re.sub(r'\d+(?:\.\d+)?', lambda m: format(Decimal(m[0]).normalize(), 'f'), str(v or '').replace(' ', ''))
    return canon(a) == canon(b)


def reported_millions(value):
    """'$12.874176B' -> 12874.176 (millions); None for anything else."""
    m = re.fullmatch(r'\$(\d+(?:\.\d+)?)([BM])', value or '')
    return Decimal(m[1]) * (1000 if m[2] == 'B' else 1) if m else None


def _range_millions(value):
    """'$4.313B-$4.513B' -> (4313, 4513) in millions; None for anything else (a single figure, a band, another currency)."""
    parts = (value or '').split('-')
    if len(parts) != 2:
        return None
    lo, hi = (reported_millions(p) for p in parts)
    return (lo, hi) if lo is not None and hi is not None and 0 < lo < hi else None


def with_stated_ranges(stated, common):
    """`stated` with a single next-quarter or full-year revenue figure replaced by the range the same release states for it (Dec 10,
    VRT): Vertiv's "Expects fourth quarter 2026 net sales of $4,413 million ... at the midpoint of guidance" is the middle of its table's
    "Net sales $4,313M - $4,513M". The card and the deep dive's range check need the range: a midpoint read as the outlook made the
    patrol report a mismatch. Replaced only when the common reader found exactly that range for the same key and its middle is the
    single figure (to its rounding); otherwise `stated` is kept as it is."""
    ranges = {f[0]: f for f in common if f[0] in ('guidance-revenue', 'guidance-fy-revenue') and _range_millions(f[1])}
    out = []
    for fact in stated:
        single = reported_millions(fact[1]) if fact[0] in ranges else None
        lo_hi = _range_millions(ranges[fact[0]][1]) if single is not None else None
        if lo_hi and abs((lo_hi[0] + lo_hi[1]) / 2 - single) <= single * Decimal('0.0005'):
            out.append(ranges[fact[0]])
        else:
            out.append(fact)
    return out


def stated_outlook(flat, period, revenue=None):
    """[guidance-revenue (next quarter), guidance-fy-revenue (the fiscal year)] in the common wordings above, each only when the release
    states one value for it; plus Netflix-style forecast tables and a full-year revenue growth range. `revenue` (this quarter's reported
    revenue in millions, when known) checks a forecast table's own reported column."""
    nxt, fiscal = _release_horizons(period)
    if not nxt:
        return []
    found = {'quarter': set(), 'year': set()}
    for m in OUTLOOK_VALUE.finditer(flat):
        if not REV_BEFORE.search(flat[max(0, m.start() - 40):m.start()]) or GAP_REFUSED.search(m['gap']):
            continue
        # the clause the figure stands in (since the last bullet, sentence end or semicolon): never an acquired business's or a
        # segment's sales, and a single figure (not a range or a band) only with an outlook word in that clause itself
        back = flat[max(0, m.start() - 300):m.start()]
        clause = back[max(*(back.rfind(mark) for mark in BULLETS), back.rfind('. '), back.rfind('; ')) + 1:] + m['gap']
        if CLAUSE_REFUSED.search(clause) or (m.groups()[17] is not None and not OUTLOOK_WORD.search(clause)):
            continue
        before = flat[max(0, m.start() - 600):m.start() + len(m.group(0).split('$')[0])]
        horizons = list(HORIZON.finditer(before))
        if not horizons:
            continue
        last = horizons[-1]
        if not OUTLOOK_WORD.search(before[last.start():]):
            continue
        kind, when = _horizon(last)
        value = _outlook_value(m)
        if value is None:
            continue
        if (kind, when) == nxt:
            found['quarter'].add(value)
        elif kind == 'year' and fiscal is not None and when == fiscal:
            found['year'].add(value)
    # a forecast table: "(in millions except per share data) Q3'25 Q4'25 Q1'26 Q2'26 Q3'26 Q4'26 Forecast Revenue $ 11,510 ... $ 13,442"
    for m in re.finditer(r"((?:Q[1-4]'\d\d ){2,7})Forecast Revenue((?: \$ [\d,]+(?:\.\d+)?){2,8})", flat):
        heads = re.findall(r"Q([1-4])'(\d\d)", m[1])
        cells = [Decimal(x.replace(',', '')) for x in re.findall(r'\$ ([\d,]+(?:\.\d+)?)', m[2])]
        units = re.search(r'\(in (millions|billions)[^)]{0,40}\)\s*$', flat[max(0, m.start() - 80):m.start()])
        if len(heads) != len(cells) or not units:
            continue
        scale = Decimal(1000) if units[1] == 'billions' else Decimal(1)
        reported = re.fullmatch(r'Q([1-4]) (20\d\d)', period or '')
        if not reported or (int(heads[-2][0]), 2000 + int(heads[-2][1])) != (int(reported[1]), int(reported[2])) \
                or nxt != ('quarter', (int(heads[-1][0]), 2000 + int(heads[-1][1]))):
            continue
        if revenue is not None and abs(cells[-2] * scale - revenue) > scale:
            continue
        found['quarter'].add(flash.money_millions(cells[-1] * scale))
    out = []
    if len(found['quarter']) == 1:
        out.append(('guidance-revenue', found['quarter'].pop(), None, None, ('次四半期見通し 売上高', 'Next-quarter guidance Revenue')))
    if len(found['year']) == 1:
        out.append(('guidance-fy-revenue', found['year'].pop(), None, None, ('通期見通し 売上高', 'Full-year guidance Revenue')))
    growth = set()
    for m in FY_GROWTH.finditer(flat):
        lo, hi = (int(x) if x.isdigit() else WORD_NUMBERS.get(x.lower()) for x in (m[2], m[3]))
        if lo is not None and hi is not None and 0 <= lo < hi < 100:
            growth.add((f'{lo}%-{hi}%', bool(m[1])))
    if len(growth) == 1 and fiscal is not None:
        value, constant = growth.pop()
        out.append(('guidance-fy-revenue-growth', value, None, None,
                    ('通期見通し 売上高の伸び（為替一定）', 'Full-year guidance Revenue growth (constant currency)') if constant
                    else ('通期見通し 売上高の伸び', 'Full-year guidance Revenue growth')))
    return out


MONTHS = ('january', 'february', 'march', 'april', 'may', 'june', 'july', 'august', 'september', 'october', 'november', 'december')
ACQUISITION = re.compile(r'(?:On ([A-Z][a-z]+) (\d{1,2}), (20\d\d), )?(?:the Company|[A-Z][A-Za-z]+(?: Technology)?(?:, Inc\.)?|we) '
                         r'(?:entered into|signed) (?:a definitive |an |a )?(?:merger )?agreement to acquire [A-Z][A-Za-z0-9.&\- ]{1,60}? \((?:“|")([A-Z][A-Za-z0-9&\-]{1,30})(?:”|")\)')
CLOSE_BY = re.compile(r'(?i)\bclose (?:by|before|in) the end of (?:calendar |fiscal )?(?:year )?(20\d\d)')


def release_points(flat):
    """Facts for 「決算資料のポイント」 (earnings-card-1202 §4-7), only as the release states them: an agreed acquisition (the target's short
    name the release defines, the date it was agreed and the year it aims to close). The page writes the sentence from these fields."""
    points = []
    found = {m[4]: m for m in ACQUISITION.finditer(flat)}
    if len(found) == 1:
        m = next(iter(found.values()))
        point = {'kind': 'acquisition', 'target': m[4]}
        if m[1] and m[1].lower() in MONTHS:
            point['agreedOn'] = f'{m[3]}-{MONTHS.index(m[1].lower()) + 1:02d}-{int(m[2]):02d}'
        close = {c[1] for c in CLOSE_BY.finditer(flat)}
        if len(close) == 1:
            point['closeBy'] = close.pop()
        points.append(point)
    return points


# ---- the GAAP-to-non-GAAP reconciliation tables (Dec 15, owner: 「取得の段階で全部とれるようにしなさい」) ---------------------------------
# ORCL's card showed its adjusted EPS without the year-earlier figure, ADBE's none at all: both releases print them only in their
# reconciliation table. A non-GAAP row is read only from a table whose GAAP row of the same measure gives exactly the GAAP figures the
# table parser already read (this quarter and a year earlier), so the columns are known to be those two quarters.
CELL_NUM = r'\$? ?(\(?[\d,]+(?:\.\d+)?\)?)'
RECONCILED = (
    # (non-GAAP key, GAAP key, GAAP row label, non-GAAP row label)
    ('adjusted-eps', 'eps', r'GAAP diluted (?:net income|earnings) per (?:common )?share', r'Non-GAAP diluted (?:net income|earnings) per (?:common )?share'),
    ('adjusted-operating-income', 'operating-income', r'GAAP (?:operating income|income from operations)',
     r'Non-GAAP (?:operating income|income from operations)'),
    ('adjusted-net-income', 'net-income', r'GAAP net income(?: attributable to [A-Za-z .,]{1,40}?)?', r'Non-GAAP net income(?: attributable to [A-Za-z .,]{1,40}?)?'),
)


def _cell(text, scale):
    negative = text.startswith('(')
    value = Decimal(text.strip('()').replace(',', '')) * scale
    return -value if negative else value


def reconciled_non_gaap(flat, facts):
    """[(adjusted key, this quarter, a year earlier, None)] from a reconciliation table whose first two columns are this quarter and the
    same quarter a year earlier (Adobe: 'Three Months Ended ... Twelve Months Ended'), proven by the GAAP row matching the parsed figures."""
    known = {f[0]: f for f in facts}
    out = []
    for key, gaap_key, gaap_label, non_label in RECONCILED:
        gaap = known.get(gaap_key)
        if key in known or not gaap or len(gaap) < 3 or not gaap[2]:
            continue
        found = set()
        # footnote marks after a label ("Non-GAAP net income (3) $ 1,039", ServiceNow) are skipped, never read as a figure
        note = r'(?: ?\(\d\))*'
        for m in re.finditer(r'(?<![A-Za-z-])' + gaap_label + note + r' ' + CELL_NUM + r' ' + CELL_NUM + r'(?= )', flat):
            for scale in (Decimal(1), Decimal('0.001')):
                fmt = (lambda v: flash.per_share(v)) if key == 'adjusted-eps' else (lambda v: flash.money_millions(v))
                if key == 'adjusted-eps' and scale != 1:
                    continue
                try:
                    now, ago = _cell(m[1], scale), _cell(m[2], scale)
                except Exception:  # noqa: BLE001
                    continue
                if (fmt(now), fmt(ago)) != (gaap[1], gaap[2]):
                    continue
                r = re.compile(r'(?<![A-Za-z-])' + non_label + note + r' ' + CELL_NUM + r' ' + CELL_NUM + r'(?= )').search(flat, m.end(), m.end() + 2500)
                if r:
                    a, b = _cell(r[1], scale), _cell(r[2], scale)
                    if key != 'adjusted-eps' or (a > 0 and b > 0):
                        found.add((fmt(a), fmt(b)))
        if len(found) == 1:
            a, b = found.pop()
            out.append((key, a, b, None))
    return out


def oracle_reconciliation(flat):
    """Oracle's 'RECONCILIATION OF SELECTED GAAP MEASURES TO NON-GAAP MEASURES' (three months first): each row GAAP, Adj., Non-GAAP for
    this year and then a year earlier. A row is taken only when GAAP + Adj. = Non-GAAP in both years; the non-GAAP EPS also has to be
    the non-GAAP net income available to common shareholders over the diluted shares (to the cent)."""
    m = re.search(r'RECONCILIATION OF SELECTED GAAP MEASURES TO NON-GAAP MEASURES ?\(1\) \(\$ in millions, except per share data\) Three Months Ended', flat)
    if not m or 'Oracle' not in flat[:3000]:
        return []
    block = flat[m.end():m.end() + 3000]
    n = r'\$? ?(\(?[\d,]+(?:\.\d+)?\s?\)?|—)'
    def row(label, cells=6):
        r = re.findall(label + ' ' + ' '.join([n] * cells) + '(?= )', block)
        if len(r) != 1:
            return None
        try:
            return [Decimal(0) if c == '—' else _cell(c.replace(' ', ''), Decimal(1)) for c in r[0]]
        except Exception:  # noqa: BLE001
            return None
    out = []
    adds = lambda v: abs(v[0] + v[1] - v[2]) <= 1 and abs(v[3] + v[4] - v[5]) <= 1
    op = row('OPERATING INCOME')
    if op and adds(op):
        out.append(('adjusted-operating-income', flash.money_millions(op[2]), flash.money_millions(op[5]), None))
    common = row('NET INCOME AVAILABLE TO COMMON SHAREHOLDERS')
    if common and adds(common):
        out.append(('adjusted-net-income', flash.money_millions(common[2]), flash.money_millions(common[5]), None))
        eps = row('DILUTED EARNINGS PER SHARE ATTRIBUTABLE TO COMMON SHAREHOLDERS', 4)
        shares = row('DILUTED WEIGHTED AVERAGE COMMON SHARES OUTSTANDING')
        if eps and shares and shares[2] > 0 and shares[5] > 0 \
                and abs(common[2] / shares[2] - eps[1]) <= Decimal('0.01') and abs(common[5] / shares[5] - eps[3]) <= Decimal('0.01'):
            out.append(('adjusted-eps', flash.per_share(eps[1]), flash.per_share(eps[3]), None))
    return out


def oracle_outlook(flat, period):
    """Oracle's 'Guidance for Q3 FY 2027' bullets (Dec 14: constant currency and USD stated apart) and 'Guidance for Full FY 2027'. The
    USD figures are taken (the card's currency); a full-year floor ('above $90 billion') is kept as a floor ('>$90B')."""
    want = following_quarter(period)
    out = []
    if not want or 'Oracle' not in flat[:3000]:
        return out
    m = re.search(r'forward-looking guidance for Q([1-4]) FY ?(20\d\d): ?(.{0,900}?)Guidance for Full FY ?(20\d\d)(.{0,400})', flat)
    if not m or (int(m[1]), int(m[2])) != want:
        return out
    q, fy = m[3], m[5]
    usd = r'(?:in constant currency and USD|in constant currency and between (\d+)% and (\d+)% in USD)'
    g = re.search(r'Total revenues are expected to grow between (\d+)% and (\d+)% ' + usd, q)
    if g:
        lo, hi = (g[3], g[4]) if g[3] else (g[1], g[2])
        if int(lo) < int(hi):
            out.append(('guidance-revenue-growth', f'{lo}%-{hi}%', None, None, ('次四半期見通し 売上高の伸び（前年比・ドル建て）', 'Next-quarter guidance Revenue growth (USD)')))
    e = re.search(r'Non-GAAP earnings per share ?\d? is expected to be between \$(\d+\.\d\d) and \$(\d+\.\d\d)(?: in constant currency and between \$(\d+\.\d\d) and \$(\d+\.\d\d))? in (?:constant currency and )?USD', q)
    if e:
        lo, hi = (e[3], e[4]) if e[3] else (e[1], e[2])
        if Decimal(lo) < Decimal(hi):
            out.append(('guidance-adjusted-eps', flash.per_share(Decimal(lo)) + '-' + flash.per_share(Decimal(hi)), None, None,
                        ('次四半期見通し 調整後EPS', 'Next-quarter guidance Adjusted EPS')))
    _nxt, fiscal = _release_horizons(period)
    if int(m[4]) == fiscal:
        floor = lambda word: '>' if word == 'above' else '>=' if 'least' in word else ''
        r = re.search(r'expect total revenue (above|of at least|to be at least|of) \$(\d+(?:\.\d+)?) billion', fy)
        if r:
            out.append(('guidance-fy-revenue', floor(r[1]) + flash.money_millions(millions(r[2], 'billion')), None, None,
                        ('通期見通し 売上高', 'Full-year guidance Revenue')))
        r = re.search(r'non-GAAP earnings per share ?\d? (above|of at least|to be at least|of) \$(\d+\.\d\d)', fy)
        if r:
            out.append(('guidance-fy-adjusted-eps', floor(r[1]) + flash.per_share(Decimal(r[2])), None, None,
                        ('通期見通し 調整後EPS', 'Full-year guidance Adjusted EPS')))
    return out


def eps_targets(flat, period):
    """Per-share outlooks in two layouts (Dec 15):
    - Adobe: "first quarter FY2027 targets: Total revenue $7.30 billion to $7.35 billion Earnings per share1 GAAP: $5.70 to $5.75 Non-GAAP:
      $7.30 to $7.35 1Targets assume non-GAAP operating margin of ~46.5%" and the same for the fiscal year;
    - Salesforce: "Q4 FY27 Guidance GAAP Non-GAAP(1) Revenue ... Diluted net income per share $1.42 - $1.44 $3.39 - $3.41" and
      "Full Year FY27 Guidance GAAP Non-GAAP(1) ... Operating margin 20.0% 34.3% Diluted net income per share $10.63 - $10.65 $17.31 - $17.33".
    Each horizon is the next quarter or the fiscal year in progress, named right before the figures."""
    nxt, fiscal = _release_horizons(period)
    out = []
    if not nxt:
        return out
    def horizon(before):
        found = list(HORIZON.finditer(before))
        if not found:
            return None
        kind, when = _horizon(found[-1])
        return 'quarter' if (kind, when) == nxt else 'year' if kind == 'year' and fiscal is not None and when == fiscal else None
    rng = lambda a, b: flash.per_share(Decimal(a)) + '-' + flash.per_share(Decimal(b)) if Decimal(a) < Decimal(b) else (flash.per_share(Decimal(a)) if a == b else None)
    seen = {}
    def add(key, value, labels):
        if value is None:
            return
        seen.setdefault(key, (set(), labels))[0].add(value)
    for m in re.finditer(r'targets: Total revenue \$[\d.]+ billion to \$[\d.]+ billion Earnings per share ?\d? GAAP: \$(\d+\.\d\d) to \$(\d+\.\d\d) Non-GAAP: '
                         r'\$(\d+\.\d\d) to \$(\d+\.\d\d)(?: ?\d?Targets assume non-GAAP operating margin of ~?(\d+(?:\.\d+)?)%)?', flat):
        h = horizon(flat[max(0, m.start() - 120):m.start()])
        if not h:
            continue
        p = '' if h == 'quarter' else 'fy-'
        span = ('次四半期見通し', 'Next-quarter guidance') if h == 'quarter' else ('通期見通し', 'Full-year guidance')
        add(f'guidance-{p}eps', rng(m[1], m[2]), (f'{span[0]} EPS', f'{span[1]} EPS'))
        add(f'guidance-{p}adjusted-eps', rng(m[3], m[4]), (f'{span[0]} 調整後EPS', f'{span[1]} Adjusted EPS'))
        if m[5]:
            add(f'guidance-{p}adjusted-operating-margin', f'{m[5]}%', (f'{span[0]} 調整後営業利益率', f'{span[1]} Adjusted operating margin'))
    for m in re.finditer(r'(Q[1-4] FY ?\d\d|Full Year FY ?\d\d) Guidance GAAP Non-GAAP ?(?:\(\d\))? (.{0,700}?)(?= Q[1-4] FY ?\d\d Guidance| Full Year FY ?\d\d Guidance| \(1\)|$)', flat):
        h = horizon(m[1].replace('Full Year', 'fiscal year'))
        if not h:
            continue
        p = '' if h == 'quarter' else 'fy-'
        span = ('次四半期見通し', 'Next-quarter guidance') if h == 'quarter' else ('通期見通し', 'Full-year guidance')
        e = re.search(r'Diluted net income per share \$(\d+\.\d\d) - \$(\d+\.\d\d) \$(\d+\.\d\d) - \$(\d+\.\d\d)', m[2])
        if e:
            add(f'guidance-{p}eps', rng(e[1], e[2]), (f'{span[0]} EPS', f'{span[1]} EPS'))
            add(f'guidance-{p}adjusted-eps', rng(e[3], e[4]), (f'{span[0]} 調整後EPS', f'{span[1]} Adjusted EPS'))
        o = re.search(r'(?<![A-Za-z-])Operating margin (\d+(?:\.\d+)?)% (\d+(?:\.\d+)?)%', m[2])
        if o:
            add(f'guidance-{p}operating-margin', f'{o[1]}%', (f'{span[0]} 営業利益率', f'{span[1]} Operating margin'))
            add(f'guidance-{p}adjusted-operating-margin', f'{o[2]}%', (f'{span[0]} 調整後営業利益率', f'{span[1]} Adjusted operating margin'))
    for key, (values, labels) in seen.items():
        if len(values) == 1:
            out.append((key, values.pop(), None, None, labels))
    return out


MARGIN_OUTLOOK = re.compile(r'(?<![A-Za-z-])(?:(?P<non>[Nn]on-GAAP) )?operating (?:margin(?: ?\(\d\))? of|income guidance of approximately) ~?(?P<v>\d+(?:\.\d+)?)(?:%| percent)(?! (?:to|-))')


def margin_outlooks(flat, period):
    """An operating-margin outlook stated as one rate (Dec 15): Snowflake's "For the fourth quarter of fiscal 2027, the company expects:
    ... •Non-GAAP operating margin(2) of 15.5%" and Broadcom's "First quarter non-GAAP operating income guidance of approximately 66
    percent of projected revenue". The last period phrase before the figure must name the next quarter or the fiscal year in progress,
    with an outlook word between them; one value per horizon."""
    nxt, fiscal = _release_horizons(period)
    if not nxt:
        return []
    found = {}
    for m in MARGIN_OUTLOOK.finditer(flat):
        before = flat[max(0, m.start() - 600):m.start()]
        horizons = list(HORIZON.finditer(before))
        if not horizons or not OUTLOOK_WORD.search(before[horizons[-1].start():] + m[0]):
            continue
        if re.search(r'(?i)previous|prior|was\s*$|compared', flat[max(0, m.start() - 40):m.start()]):
            continue
        kind, when = _horizon(horizons[-1])
        h = 'quarter' if (kind, when) == nxt else 'year' if kind == 'year' and fiscal is not None and when == fiscal else None
        if not h:
            continue
        key = 'guidance-' + ('' if h == 'quarter' else 'fy-') + ('adjusted-' if m['non'] else '') + 'operating-margin'
        found.setdefault(key, set()).add(m['v'] + '%')
    out = []
    for key, values in found.items():
        if len(values) == 1:
            span = ('次四半期見通し', 'Next-quarter guidance') if '-fy-' not in key else ('通期見通し', 'Full-year guidance')
            name = ('調整後営業利益率', 'Adjusted operating margin') if 'adjusted' in key else ('営業利益率', 'Operating margin')
            out.append((key, values.pop(), None, None, (f'{span[0]} {name[0]}', f'{span[1]} {name[1]}')))
    return out


def cash_flow_sentences(flat):
    """Oracle (Dec 14): "Oracle generated Q2 operating cash flow of $6.4 billion" and "Free cash flow for the quarter was negative $24.4
    billion" (a quarter's figures named as such; one value each)."""
    out = []
    ocf = {flash.money_millions(millions(m[1], m[2])) for m in re.finditer(r'\bQ[1-4] operating cash flow of ' + AMOUNT, flat)}
    if len(ocf) == 1:
        out.append(('operating-cash-flow', ocf.pop(), None, None))
    fcf = {flash.money_millions((-1 if m[1] else 1) * millions(m[2], m[3]))
           for m in re.finditer(r'(?i:free cash flow) for the quarter was (negative )?' + AMOUNT, flat)}
    if len(fcf) == 1:
        out.append(('free-cash-flow', fcf.pop(), None, None))
    return out


MU_CELL = r'\$? ?(\(?[\d,]+\)?)'
MU_PCT = r'(\d+(?:\.\d+)?) ?%'
# Micron's business units as its 'Quarterly Business Unit Financial Results' table names them (fiscal 2026 onwards)
MU_UNITS = (('cmbu', 'Cloud Memory', ('クラウドメモリー', 'Cloud Memory')),
            ('cdbu', 'Core Data Center', ('コアデータセンター', 'Core Data Center')),
            ('mcbu', 'Mobile and Client', ('モバイル・クライアント', 'Mobile & Client')),
            ('aebu', 'Automotive and Embedded', ('車載・組み込み', 'Auto & Embedded')))


def _mu_millions(cell):
    """'(10,774)' -> Decimal(10774) as a positive outflow; '33,199' -> Decimal(33199)."""
    return Decimal(cell.strip('()').replace(',', ''))


def _mu_money(value):
    return flash.money_millions(value)


def _mu_section(flat, label, fn):
    try:
        return fn()
    except Exception:  # noqa: BLE001 - one unreadable section never takes the others (or the flash) down
        print(json.dumps({'event': 'micron-extra-unreadable', 'section': label}), flush=True)
        return []


def micron_tables(flat, period):
    """Micron's results release (owner, Dec 17: 「取得できる範囲は全部書くように」): everything its fixed tables print beyond the
    statement the table parser reads. Each section is read on its own and left out when its layout or totals do not check out:
    - 'Quarterly Financial Results': GAAP and non-GAAP operating expenses, non-GAAP operating income and net income;
    - 'Quarterly Business Unit Financial Results': revenue of the four units (their sum must be the quarter's revenue) with their
      gross and operating margins;
    - the cash-flow reconciliation: operating cash flow, capital expenditures (net) and adjusted free cash flow (OCF - capex = FCF);
    - cash, marketable investments and restricted cash, and the quarterly dividend declared;
    - the Business Outlook table: gross margin, operating expenses and GAAP EPS (the revenue and non-GAAP EPS come from the parser).
    Every figure is the release's own; nothing is computed except the checks."""
    if 'micron technology' not in flat[:4000].lower() or not period:
        return []
    m = re.fullmatch(r'Q([1-4]) FY(20\d\d)', period)
    if not m:
        return []
    quarter, year = int(m.group(1)), int(m.group(2))
    tag = f'FQ{quarter}-{year % 100:02d}'
    out = []

    def summary():
        at = flat.find('Quarterly Financial Results (in millions')
        if at < 0:
            return []
        block = flat[at:at + 1200]
        if not re.search(r'GAAP\(\d\) Non-GAAP\(\d\) ' + tag + r' FQ\d-\d\d FQ\d-\d\d ' + tag, block):
            return []
        six = r' ' + r' '.join([r'\$? ?([\d,]+)'] * 6)
        row = lambda label: re.search(r'(?<![\w-])' + label + six + r'(?![\d,])', block)
        revenue, opex, op, net = row('Revenue'), row('Operating expenses'), row('Operating income'), row('Net income')
        if not (revenue and opex and op and net):
            return []
        r = [_mu_millions(c) for c in revenue.groups()]
        e, o, n = ([_mu_millions(c) for c in x.groups()] for x in (opex, op, net))
        gross = row('Gross margin')
        if not gross:
            return []
        g = [_mu_millions(c) for c in gross.groups()]
        # each basis: gross margin - operating expenses = operating income, for this quarter and a year earlier
        if r[0] != r[3] or any(abs(g[i] - e[i] - o[i]) > 1 for i in (0, 2, 3, 5)):
            return []
        return [('operating-expenses', _mu_money(e[0]), _mu_money(e[2]), None, ('営業費用', 'Operating expenses')),
                ('adjusted-operating-expenses', _mu_money(e[3]), _mu_money(e[5]), None, ('調整後営業費用', 'Adjusted operating expenses')),
                ('adjusted-operating-income', _mu_money(o[3]), _mu_money(o[5]), None),
                ('adjusted-net-income', _mu_money(n[3]), _mu_money(n[5]), None)]

    def units():
        at = flat.find('Quarterly Business Unit Financial Results')
        if at < 0:
            return []
        block = flat[at:at + 1400]
        if not block.startswith('Quarterly Business Unit Financial Results ' + tag):
            return []
        total = re.search(r'Quarterly Financial Results \(in millions[^$]{0,200}?Revenue \$ ([\d,]+) \$ [\d,]+ \$ ([\d,]+)', flat)
        facts, now, ago = [], Decimal(0), Decimal(0)
        for code, name, labels in MU_UNITS:
            rev = re.search(name + r' Business Unit Revenue \$ ([\d,]+) \$ [\d,]+ \$ ([\d,]+)(?: Gross margin ' + MU_PCT + r' ' + MU_PCT + r' '
                            + MU_PCT + r'(?: Operating margin ' + MU_PCT + r' ' + MU_PCT + r' ' + MU_PCT + r')?)?', block)
            if not rev:
                return []
            cur, prior = _mu_millions(rev.group(1)), _mu_millions(rev.group(2))
            now, ago = now + cur, ago + prior
            ja, en = labels
            facts.append((f'segment-{code}-revenue', _mu_money(cur), _mu_money(prior), None, labels))
            if rev.group(3):
                facts.append((f'segment-{code}-gross-margin', rev.group(3) + '%', rev.group(5) + '%', None, (ja + ' 粗利益率', en + ' gross margin')))
            if rev.group(6):
                facts.append((f'segment-{code}-operating-margin', rev.group(6) + '%', rev.group(8) + '%', None, (ja + ' 営業利益率', en + ' operating margin')))
        # the four units are nearly the whole company: their revenue adds up to the quarter's, less a small unprinted remainder
        # ('All Other': $6M of $54,229M in Q4 FY26); a misread row is far outside half a percent
        if not total:
            return []
        for units_sum, whole in ((now, _mu_millions(total.group(1))), (ago, _mu_millions(total.group(2)))):
            if not -4 <= whole - units_sum <= max(Decimal(4), whole * Decimal('0.005')):
                return []
        return facts

    def cash_flow():
        at = flat.find('GAAP net cash provided by operating activities')
        if at < 0:
            return []
        block = flat[at:at + 900]
        three = r' \$? ?(\(?[\d,]+\)?) \$? ?(\(?[\d,]+\)?) \$? ?(\(?[\d,]+\)?)'
        ocf = re.match(r'GAAP net cash provided by operating activities' + three, block)
        capex = re.search(r'Investments in capital expenditures, net' + three, block)
        fcf = re.search(r'Adjusted free cash flow' + three, block)
        if not (ocf and capex and fcf) or any(c.startswith('(') for c in (*ocf.groups(), *fcf.groups())):
            return []
        o, c, f = ([_mu_millions(x) for x in m.groups()] for m in (ocf, capex, fcf))
        if any(abs(o[i] - c[i] - f[i]) > 1 for i in (0, 2)):
            return []
        # the highlights state the quarter's capex in billions ("$10.77 billion for the fourth quarter"): it must agree
        stated = re.search(r'Investments in capital expenditures, net(?:\(\d\))? were \$(\d+(?:\.\d+)?) billion for the', flat)
        if stated and abs(Decimal(stated.group(1)) * 1000 - c[0]) > Decimal('5.5'):
            return []
        return [('operating-cash-flow', _mu_money(o[0]), _mu_money(o[2]), None),
                ('capex', _mu_money(c[0]), _mu_money(c[2]), None, ('設備投資（純額）', 'Capital expenditures, net')),
                ('free-cash-flow', _mu_money(f[0]), _mu_money(f[2]), None, ('調整後フリーキャッシュフロー', 'Adjusted free cash flow'))]

    def cash_and_dividend():
        facts = []
        # 'cash, marketable investments, and restricted cash' (Q4 FY26); 'cash, marketable investments in debt securities, and restricted
        # cash' (Q1 FY27)
        cash = re.findall(r'Micron ended the (?:year|quarter) with cash, marketable investments(?: in debt securities)?, and restricted cash of '
                          r'\$(\d+(?:\.\d+)?) billion', flat)
        if len(cash) == 1:
            facts.append(('cash-and-investments', f'${cash[0]}B', None, None, ('現金・有価証券', 'Cash, investments and restricted cash')))
        dividend = re.findall(r'declared a quarterly dividend of \$(\d+\.\d\d) per share', flat)
        if len(set(dividend)) == 1:
            facts.append(('dividends', f'${dividend[0]}', None, None, ('四半期配当（1株あたり）', 'Quarterly dividend per share')))
        return facts

    def outlook():
        want = f'FQ{quarter % 4 + 1}-{(year + (quarter == 4)) % 100:02d}'
        at = flat.find('Business Outlook The following table presents Micron')
        if at < 0:
            return []
        block = flat[at:at + 700]
        if (want + ' GAAP') not in block:
            return []
        facts = []
        gm = re.search(r'Gross margin Approximately ' + MU_PCT + r'(?: Approximately ' + MU_PCT + r')?(?= Operating expenses)', block)
        if gm and not gm.group(2):
            # one figure for both bases (Q1 FY27: 'Gross margin Approximately 87%'): the outlook as printed, no basis named
            facts.append(('guidance-gross-margin', gm.group(1) + '%', None, None, ('次四半期見通し 粗利益率', 'Next-quarter guidance Gross margin')))
        elif gm:
            facts += [('guidance-gross-margin', gm.group(1) + '%', None, None, ('次四半期見通し 粗利益率', 'Next-quarter guidance Gross margin')),
                      ('guidance-adjusted-gross-margin', gm.group(2) + '%', None, None, ('次四半期見通し 調整後粗利益率', 'Next-quarter guidance Adjusted gross margin'))]
        opex = re.search(r'Operating expenses Approximately \$(\d+(?:\.\d+)?) billion Approximately \$(\d+(?:\.\d+)?) billion', block)
        if opex:
            facts += [('guidance-operating-expenses', f'${opex.group(1)}B', None, None, ('次四半期見通し 営業費用', 'Next-quarter guidance Operating expenses')),
                      ('guidance-adjusted-operating-expenses', f'${opex.group(2)}B', None, None, ('次四半期見通し 調整後営業費用', 'Next-quarter guidance Adjusted operating expenses'))]
        eps = re.search(r'Diluted earnings per share \$(\d+\.\d\d) \u00b1 \$(\d+\.\d\d) \$\d+\.\d\d \u00b1 \$\d+\.\d\d', block)
        if eps:
            facts.append(('guidance-eps', f'${eps.group(1)} \u00b1 ${eps.group(2)}', None, None, ('次四半期見通し EPS', 'Next-quarter guidance EPS')))
        return facts

    for label, fn in (('summary', summary), ('units', units), ('cash-flow', cash_flow), ('cash', cash_and_dividend), ('outlook', outlook)):
        out += _mu_section(flat, label, fn)
    return out


def supplement(text, parsed):
    """`parsed` with the extra figures appended (keys it already has are kept as they are). Never raises: on any error the
    table parser's result is returned unchanged."""
    try:
        flat = ' '.join((text or '').split())
        outlook = OUTLOOK_HEADING.search(flat)
        head = flat[:outlook.start()] if outlook else flat[:12000]
        have = {f[0] for f in parsed['facts']}
        extra = []
        # the table parser's own revenue outlook stays; the company layouts still add the rest of that outlook (ASML's gross margin)
        stated = company_outlooks(flat, parsed.get('period')) if 'guidance-revenue' in have else (
            next_quarter_guidance(flat, parsed.get('period')) or company_outlooks(flat, parsed.get('period')) or sentence_guidance(flat))
        facts_now = list(parsed['facts'])
        # Dec 10: the outlook in the common wordings, after every reader above (it only fills a horizon they left empty)
        reported = next((f[1] for f in parsed['facts'] if f[0] == 'revenue'), None)
        common_all = stated_outlook(flat, parsed.get('period'), reported_millions(reported))
        stated = with_stated_ranges(stated, common_all)  # a midpoint never stands for a range the release states (VRT, Dec 10)
        common = [f for f in common_all
                  if not any(g[0].startswith('guidance-') and same_value(g[1], f[1]) for g in [*parsed['facts'], *stated])]
        period = parsed.get('period')
        more = oracle_reconciliation(flat) + reconciled_non_gaap(flat, parsed['facts']) + cash_flow_sentences(flat)
        outlook_more = oracle_outlook(flat, period) + eps_targets(flat, period) + margin_outlooks(flat, period)
        for fact in [(*f, None) if len(f) == 3 else f for f in parsed.get('tables', [])] + micron_tables(flat, period) + table_margins(flat) + nebius_statement(flat) + broadcom_highlights(flat) + tsmc_table(flat) + more + sentence_facts(head) + table_guidance(flat) + stated + common + outlook_more:
            if fact[0] in have:
                # the same figure without its year-earlier value: a table that prints both fills it in (TSMC's gross margin)
                i = next(i for i, f in enumerate(facts_now) if f[0] == fact[0])
                if fact[1] == facts_now[i][1] and len(facts_now[i]) > 2 and facts_now[i][2] is None and fact[2]:
                    facts_now[i] = (facts_now[i][0], facts_now[i][1], fact[2], *facts_now[i][3:])
                continue
            if fact[0] in {e[0] for e in extra}:
                continue
            if fact[0] == 'guidance-revenue' and 'guidance-revenue' in have:
                continue
            extra.append(fact)
        points = release_points(flat)
        if points:
            parsed = {**parsed, 'points': points}
        if facts_now != list(parsed['facts']) or 'tables' in parsed:
            parsed = {k: v for k, v in {**parsed, 'facts': facts_now}.items() if k != 'tables'}
        if not extra:
            return parsed
        facts = list(parsed['facts'])
        # results figures go before the outlook, the outlook stays last
        at = next((i for i, f in enumerate(facts) if f[0].startswith('guidance-') or f[0] == 'capex-guidance'), len(facts))
        for key, value, prior, growth, *labels in extra:
            ja, en = labels[0] if labels else LABELS.get(key) or flash.LABELS[key]
            fact = (key, value, prior, (ja, en), growth) if growth else (key, value, prior, (ja, en))
            if key.startswith('guidance-'):
                facts.append(fact)
            else:
                facts.insert(at, fact)
                at += 1
        return {**parsed, 'facts': facts[:MAX_FACTS]}
    except Exception:  # noqa: BLE001 - the extra figures never take the headline figures down
        return parsed
