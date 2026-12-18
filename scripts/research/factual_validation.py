"""Deterministic checks for literal numbers and explicit transaction status.

These checks reject known contradictions; they do not prove semantic accuracy.
"""
import copy as _copy
import re
from decimal import Decimal
from collections import Counter
from datetime import date

from amount_relations import validate_amount_relations
from token_pricing import token_denominators, validate_token_prices


QUANTITY_PATTERN = re.compile(
    r'(?<![\d.,])(?P<before>[+＋\-−]?)\s*(?:[$€£¥]\s*)?'
    r'(?P<after>[+＋\-−]?)\s*(?P<number>\d+(?:,\d{3})*(?:\.\d+)?)\s*(?:[-‑]\s*)?'
    r'(?P<unit>thousand(?![A-Za-z])|million(?![A-Za-z])|billion(?![A-Za-z])|trillion(?![A-Za-z])|percent(?![A-Za-z])|パーセント|[KMBT](?![A-Za-z])|[%％]|百万|千万|十億|百億|千億|千|万|億|兆)',
    re.I,
)
UNIT_SCALE = { 'k': 1000, 'thousand': 1000, '千': 1000,
    'm': 1000000, 'million': 1000000, '万': 10000,
    'b': 1000000000, 'billion': 1000000000, '億': 100000000,
    't': 1000000000000, 'trillion': 1000000000000, '兆': 1000000000000,
    # Japanese financial writing: 40百万ドル, 4千万ドル (Oct 9: both were read
    # as a bare 40 or 4000 and rejected against a $40 million source).
    '百万': 1000000, '千万': 10000000, '十億': 1000000000, '百億': 10000000000, '千億': 100000000000 }
MONTHS = {name: i for i, name in enumerate(('January','February','March','April','May','June','July','August','September','October','November','December'), 1)}
MONTH_ABBREVIATIONS = {'Jan': 1, 'Feb': 2, 'Mar': 3, 'Apr': 4, 'Jun': 6,
    'Jul': 7, 'Aug': 8, 'Sep': 9, 'Sept': 9, 'Oct': 10, 'Nov': 11, 'Dec': 12}
MONTH_VALUES = {**MONTHS, **MONTH_ABBREVIATIONS}


def _calendar_month(token):
    """False for the ordinary words that are spelled like a month ("may", "march") when no day follows them: English writes a month
    with a capital (Dec 1: the verb in "may be waiting" was read as May, a 5 that no Japanese text has). "may 1" is still May 1."""
    return not (token.islower() and token.capitalize() in MONTHS)
# Short month tokens need an explicit following calendar number. This supports
# issuer dates such as "Oct. 1" without treating a bare name like "Mar" as 3.
MONTH_PATTERN = (r'\b(' + '|'.join(MONTHS) + r'|(?:'
                 + '|'.join(MONTH_ABBREVIATIONS) + r')(?=\.?\s+\d))\b\.?')
GENERATION_ORDINALS = {'first': 1, 'second': 2, 'third': 3, 'fourth': 4, 'fifth': 5, 'sixth': 6}
ORDINALS = {'first': 1, 'second': 2, 'third': 3, 'fourth': 4, '一': 1, '二': 2, '三': 3, '四': 4}
# "First quarter", also glued to "the": the text of Micron's SEC exhibit reads "RESULTS FOR THEFIRST QUARTER OF FISCAL 2027"
# (Dec 17, FQ1 FY27); its 第1四半期 headline was rejected 13 times as an unsupported "1" and stayed off the Japanese lists.
SPELLED_QUARTER = re.compile(r'(?:\b|(?<=\bthe))(first|second|third|fourth)[ -]+quarter\b', re.I)
SMALL_NUMBERS = {word: i for i, word in enumerate(
    ('zero', 'one', 'two', 'three', 'four', 'five', 'six', 'seven', 'eight', 'nine', 'ten', 'eleven', 'twelve'))}
RANGE_ENDPOINT = r'(?:\d+(?:\.\d+)?|' + '|'.join(list(SMALL_NUMBERS)[:11]) + r')'
DURATION_RANGE = re.compile(
    r'(?<![A-Za-z0-9_.])(?P<first>' + RANGE_ENDPOINT + r')\s*(?:-to-|to|[–—−\-〜～])\s*'
    r'(?P<last>' + RANGE_ENDPOINT + r')\s*[- ]?\s*'
    r'(?P<unit>seconds?\b|minutes?\b|hours?\b|days?\b|weeks?\b|months?\b|years?\b|年間?|か月|ヶ月|日|時間|分|秒)', re.I)
MW_BASIS = re.compile(
    r'\b(?:per|each)\s+(?:(?P<en>[+\-−]?\d+(?:\.\d+)?|one)\s*)?'
    r'(?:megawatts?\b|MW(?![A-Za-z0-9])|メガワット)'
    r'|(?<![A-Za-z0-9_.])(?P<ja>[+\-−]?\d+(?:\.\d+)?)?\s*'
    r'(?:メガワット|MW(?![A-Za-z0-9]))\s*(?:当たり|あたり|につき|毎)', re.I)
MODEL = re.compile(r'(?<![A-Za-z0-9])(?:A100|H100|GB300\s+NVL72)(?![A-Za-z0-9])', re.I)
YEAR_INTERVAL = re.compile(
    r'(?<![A-Za-z0-9_.])(?P<first>' + RANGE_ENDPOINT + r'|eleven|twelve)'
    r'(?:\s*–\s*(?P<last>' + RANGE_ENDPOINT + r'))?\s*[- ]?\s*(?:years?\b|年間?)', re.I)
USEFUL_LIFE = re.compile(r'\b(?:useful|service)\s+life(?:span)?\b|有効寿命|耐用年数|寿命', re.I)
ESTIMATED_LIFE = re.compile(r'\b(?:estimat\w*|project\w*|expect\w*)\b|推定|見積|予測', re.I)
RESALE_ESTIMATE = re.compile(r'\bbased on\b[^.!?;]{0,80}\b(?:resale|resell)\b', re.I)
OBSERVED_SERVICE = re.compile(
    r'\b(?:commercial(?:ly)?\s+(?:service|use[ds]?|valuable|viable)|in\s+service|'
    r'(?:still|remains?|continued?|continues?)\s+(?:\w+\s+){0,3}(?:used|operat\w*)|'
    r'has\s+(?:been\s+)?operat\w*|lasted)\b|商用(?:サービス|利用)|稼働(?:して|し続け|年数)|使われて|利用されて', re.I)


def duration_ranges(text):
    """Normalize only explicit temporal ranges, never free-standing cardinals."""
    def endpoint(value):
        return str(SMALL_NUMBERS[value.lower()]) if value.lower() in SMALL_NUMBERS else value
    return DURATION_RANGE.sub(lambda m: endpoint(m['first']) + '–' + endpoint(m['last'])
                              + ' ' + m['unit'], text)


def duration_value(value):
    return Decimal(SMALL_NUMBERS.get(value.lower(), value))


def model_year_facts(text):
    """Extract a small set of explicit GPU lifetime/service-age relationships.

    A parallel 'five to six years for H100 and nine to 10 years for GB300
    NVL72' list may share a leading useful-life estimate qualifier. Other
    clauses do not supply a model or duration for one another.
    """
    facts = set()
    for sentence in re.split(r'[.!?。！？;；\n]', duration_ranges(text)):
        models, periods = list(MODEL.finditer(sentence)), list(YEAR_INTERVAL.finditer(sentence))
        if not models or not periods:
            continue
        leading = sentence[:min(models[0].start(), periods[0].start())]
        shared = leading if USEFUL_LIFE.search(leading) else ''
        # Keep explicit continued-service predicates with their subject. Split
        # independent coordinated claims, including the two parallel estimates.
        clauses = re.split(r'\s+(?:and|while|whereas|but)'
                           r'(?!\s+(?:still|remains?|continues?|is|are)\b)\s+'
                           r'|,(?!\s*(?:shipped|introduced|launched|released|first|now|still|remains?|'
                           r'continues?|is|are|was|were|has|have|which|whose)\b)\s*|一方|他方|別の|他の',
                           sentence, flags=re.I)
        for clause in clauses:
            models = list(MODEL.finditer(clause))
            periods = list(YEAR_INTERVAL.finditer(clause))
            for period in periods:
                first = duration_value(period['first'])
                last = duration_value(period['last'] or period['first'])
                if first >= 1000 or last >= 1000:
                    continue  # Calendar years are not service-age intervals.
                before = [m for m in models if m.end() <= period.start()]
                after = [m for m in models if m.start() >= period.end()]
                model = None
                parallel = False
                if after and re.fullmatch(
                        r'\s+(?:of\s+(?:useful|service)\s+life\s+)?for\s+'
                        r'(?:(?:an?|the)\s+)?(?:(?:eight|8)[- ]GPU\s+)?',
                        clause[period.end():after[0].start()], re.I):
                    model = after[0]
                    parallel = True
                elif before and period.start() - before[-1].end() <= 180:
                    model = before[-1]
                    # A second period elsewhere in this clause cannot inherit
                    # the model merely because its digits occur nearby.
                    if any(model.end() < p.start() < period.start() for p in periods
                           if duration_value(p['first']) < 1000):
                        model = None
                if model is None:
                    continue
                # Limit qualification to this relation and a leading list
                # qualifier. A neighboring model's assertion is not evidence.
                left = max((m.end() for m in models if m.end() <= min(model.start(), period.start())), default=0)
                right = min((m.start() for m in models if m.start() >= max(model.end(), period.end())), default=len(clause))
                context = (shared if parallel else '') + ' ' + clause[left:right]
                if USEFUL_LIFE.search(context):
                    estimated = ESTIMATED_LIFE.search(context) or (parallel and shared and RESALE_ESTIMATE.search(sentence))
                    basis = 'estimated-useful-life' if estimated else 'useful-life'
                elif OBSERVED_SERVICE.search(context):
                    basis = 'observed-service-age'
                else:
                    continue
                facts.add((' '.join(model[0].upper().split()), first, last, basis))
    return facts


def quarter_values(text):
    values = []
    values.extend(int(x) for x in re.findall(r'第([1-4])四半期', text))
    values.extend(int(x) for x in re.findall(r'(?<![A-Za-z0-9])Q([1-4])(?![A-Za-z0-9])', text, re.I))
    values.extend(ORDINALS[x.lower()] for x in SPELLED_QUARTER.findall(text))
    values.extend(ORDINALS[x] for x in re.findall(r'第([一二三四])四半期', text))
    return values


def dates(text):
    result = []
    for m in re.finditer(MONTH_PATTERN + r'\s+(\d{1,2})(?!\d)(?:,?\s+(\d{4}))?', text, re.I):
        month = MONTH_VALUES[m[1].capitalize()]
        result.append((int(m[3]) if m[3] else None, month, int(m[2])))
    for year, month, day in re.findall(r'(?:(\d{4})年)?(\d{1,2})月(\d{1,2})日', text):
        result.append((int(year) if year else None, int(month), int(day)))
    for year, month, day in re.findall(r'(?<!\d)(\d{4})-(\d{2})-(\d{2})(?!\d)', text):
        result.append((int(year), int(month), int(day)))
    for day, month, year in re.findall(r'(?<!\d)(\d{1,2})-(' + '|'.join(MONTH_ABBREVIATIONS) + r')-(\d{2,4})(?!\d)', text, re.I):
        result.append((int(year) + (2000 if len(year) == 2 else 0), MONTH_VALUES[month.capitalize()], int(day)))
    for year, month, day in result:
        try:
            date(year or 2000, month, day)
        except ValueError as exc:
            raise ValueError('unsupported-number') from exc
    return result


def numeric_values(text):
    """Canonical exact magnitudes, preserving signs and percent dimensions."""
    text = duration_ranges(text)
    # "Per share" is written 1株当たり in Japanese; the 1 is not a quantity.
    text = re.sub(r'(?:1|１|一)株(?=当たり|あたり)', '株', text)
    text, values = token_denominators(text)
    def target_count(match):
        if re.search(r'[$€£¥]\s*$', text[:match.start()]):
            return match[0]  # A monetary value is not an experimental target count.
        token = match['en'] or match['ja']
        value = Decimal(SMALL_NUMBERS[token.lower()]) if token.lower() in SMALL_NUMBERS else Decimal(token.replace('−', '-').replace(',', ''))
        values.append((value, 'target-count'))
        return ' ' * len(match[0])
    # An explicit experimental target count has its own basis. It cannot
    # license a date, amount, model number, or a different object count.
    text = re.sub(r'(?<![\w.,\-\u2010-\u2015\u2212])(?P<en>[+\-−]?\d+(?:,\d{3})*|' + '|'.join(SMALL_NUMBERS) +
                  r')\s+(?:protein\s+)?targets?\b|(?<![\d.,])(?P<ja>[+\-−]?\d+(?:,\d{3})*)(?:つの|個の|の)(?:タンパク質)?ターゲット',
                  target_count, text, flags=re.I)
    def per_mw(match):
        denominator = match['en'] or match['ja'] or '1'
        value = Decimal(1) if denominator.lower() == 'one' else Decimal(denominator.replace('−', '-'))
        values.append((value, 'per-MW'))
        # An explicit denominator is represented once, with its basis; it must
        # never supply a generic 1 for an invented year, GPU, or GW quantity.
        return ' ' * len(match[0])
    text = MW_BASIS.sub(per_mw, text)
    # Japanese amounts can combine a scaled part and a remainder: 15万6,000.
    # Normalize only contiguous descending integer components, never separate
    # amounts, decimals, or ascending/repeated units.
    def compound(match):
        parts = re.findall(r'(\d+(?:,\d{3})*)([兆億万千]?)', match[0])
        scales = [UNIT_SCALE.get(unit, 1) for _, unit in parts]
        if len(parts) < 2 or any(a <= b for a, b in zip(scales, scales[1:])):
            return match[0]
        if any(Decimal(n.replace(',', '')) * scale >= previous
               for (n, _), scale, previous in zip(parts[1:], scales[1:], scales)):
            return match[0]
        return str(sum(Decimal(n.replace(',', '')) * scale
                       for (n, _), scale in zip(parts, scales)))
    text = re.sub(r'(?<![\d.,])\d+(?:,\d{3})*[兆億万千](?:\d+(?:,\d{3})*[兆億万千])*(?:\d+(?:,\d{3})*)?(?![\d.,])', compound, text)
    remaining = list(text)
    for m in QUANTITY_PATTERN.finditer(text):
        unit = m['unit'].lower()
        if unit in ('k', 'm', 'b', 't') and m.start('number') > 0 and text[m.start('number')-1].isascii() and text[m.start('number')-1].isalpha():
            continue  # Product identifiers such as GH100B are not monetary scales.
        value = Decimal(m['number'].replace(',', ''))
        if (m['after'] or m['before']) in ('-', '−') or (unit in UNIT_SCALE and (m['after'] or m['before']) not in ('+', '＋') and text[:m.start()].rstrip().endswith('(') and text[m.end():].lstrip().startswith(')')):
            value = -value
        unit = m['unit'].lower()
        values.append((value * UNIT_SCALE.get(unit, 1), 'number' if unit in UNIT_SCALE else 'percent'))
        remaining[m.start():m.end()] = ' ' * (m.end() - m.start())
    values.extend((v, 'number') for v in signed_numbers(''.join(remaining)))
    # Spelled calendar terms have numeric Japanese equivalents; no arbitrary
    # number is admitted, and date/quarter relationships are checked separately.
    values.extend((Decimal(MONTH_VALUES[m[1].capitalize()]), 'number') for m in re.finditer(MONTH_PATTERN, text, re.I)
                  if _calendar_month(m[1]) or re.match(r'\s+\d', text[m.end():]))
    # Issuer tables write dates as "5-Oct-26" (ASML's buyback reports): the month
    # name between two numbers is the same calendar month, never an arbitrary number.
    values.extend((Decimal(MONTH_VALUES[m[1].capitalize()]), 'number')
                  for m in re.finditer(r'(?<!\d)\d{1,2}-(' + '|'.join(MONTH_ABBREVIATIONS) + r')-\d{2,4}(?!\d)', text, re.I))
    values.extend((Decimal(ORDINALS[x.lower()]), 'number') for x in SPELLED_QUARTER.findall(text))
    values.extend((Decimal(ORDINALS[x]), 'number') for x in re.findall(r'第([一二三四])四半期', text))
    # "Second-generation" is 第2世代 in Japanese; only the generation ordinal, never a free number.
    values.extend((Decimal(GENERATION_ORDINALS[x.lower()]), 'number')
                  for x in re.findall(r'\b(first|second|third|fourth|fifth|sixth)[ -]+generation\b', text, re.I))
    # A spelled duration is still a factual number, not optional English prose.
    # Restrict this to explicit time units so articles/idioms such as "one of"
    # do not cause blanket rejections of otherwise equivalent translations.
    values.extend((Decimal(SMALL_NUMBERS[x.lower()]), 'number') for x in re.findall(
        r'\b(' + '|'.join(SMALL_NUMBERS) + r')[ -]+(?:seconds?|minutes?|hours?|days?|weeks?|months?|years?)\b', text, re.I))
    # Explicit object/person counts may spell the number before a noun.
    # Exclude 'one of ...' idioms, which do not assert a standalone quantity.
    values.extend((Decimal(SMALL_NUMBERS[m[1].lower()]), 'number') for m in re.finditer(
        r'\b(' + '|'.join(SMALL_NUMBERS) + r')\s+(?!(?:of|another)\b)'
        r'(?:(?!(?:of|another)\b)[A-Za-z0-9.-]+\s+){0,4}'
        r'(?:units?|GPUs?|DPUs?|servers?|devices?|chips?|layers?|encoders?|speakers?|people|persons?|students?|participants?|employees?|halls?)\b', text, re.I))
    return values


def numbers(text):
    return re.findall(r'\d+(?:[.,]\d+)*', text)


def signed_numbers(text):
    values=[]
    pattern=r'(?P<before>[+＋\-−]?)\s*(?:[$€£¥]\s*)?(?P<after>[+＋\-−]?)\s*(?P<number>\d+(?:,\d{3})*(?:\.\d+)?)'
    for match in re.finditer(pattern,text):
        before, after=match['before'],match['after']
        if before and match.start()>0 and text[match.start()-1].isalnum():
            before=''  # A product identifier such as MI-450 is not a negative value.
        sign=after or before
        prefix=text[:match.start()].rstrip()
        suffix=text[match.end():].lstrip()
        accounting=prefix.endswith('(') and suffix.startswith(')')
        value=Decimal(match['number'].replace(',',''))
        if sign in ('-','−') or accounting:
            value=-value
        values.append(value)
    return values


WORD_NUMBERS = {word: index for index, word in enumerate(
    'zero one two three four five six seven eight nine ten eleven twelve'.split())}
WORD_NUMBERS.update({'twenty': 20, 'thirty': 30, 'forty': 40, 'fifty': 50, 'a': 1, 'an': 1})
SCALES = {'thousand': 1000, 'million': 10**6, 'billion': 10**9, 'trillion': 10**12}


def spelled_values(evidence):
    """Spelled magnitudes in the evidence: "one million", "two billion", "a million".

    Evidence only, so a translation may write 100万 or 20億 (Oct 9: a headline
    with "one million" was rejected). Bare number words are deliberately not
    values here; counts like "three targets" keep their scoped handling.
    """
    found = set()
    for match in re.finditer(r'\b([a-z]+)\s+(thousand|million|billion|trillion)\b', evidence.lower()):
        value = WORD_NUMBERS.get(match[1])
        if value is not None:
            found.add((Decimal(value * SCALES[match[2]]), 'number'))
    return found


SPELLED_COUNT_WORDS = ('two', 'three', 'four', 'five', 'six', 'seven', 'eight', 'nine', 'ten', 'eleven', 'twelve')
SPELLED_COUNT = re.compile(r'\b(' + '|'.join(SPELLED_COUNT_WORDS) + r')(?:\s+|-)(?!(?:of|or|to|and|percent|per|times|in|at|by|for)\b)([a-z][a-z-]*)', re.I)
# Japanese counters that carry no object of their own ("3つの…", "3件の…").
GENERIC_COUNTERS = r'つ|個|件|種類|か所|カ所|ヶ所|箇所|拠点|基|台|棟|機種|モデル|チャネル|チャンネル|レーン|コア|層'
# Counters that name their object must match the English noun.
NAMED_COUNTERS = (
    (r'社', {'companies', 'company', 'firms', 'partners', 'customers', 'vendors', 'suppliers', 'businesses'}),
    (r'人|名', {'people', 'employees', 'executives', 'members', 'directors', 'researchers', 'engineers', 'leaders'}),
    (r'カ国|か国|ヶ国', {'countries', 'nations', 'markets'}),
)


def spelled_count_supported(value, text, evidence):
    """Oct 11: a source's "three Google data centers" may be written 3つの….

    Only a count the source spells before a noun, and only where the copy
    writes the digit with that same English noun or a Japanese counter for
    it. A date, month, amount or duration ("3日間", "3月", "$3") never
    borrows it, nor does a digit placed before a different noun.
    """
    if value != value.to_integral_value() or not 2 <= value <= 12:
        return False
    nouns = {m[2].lower() for m in SPELLED_COUNT.finditer(evidence) if SMALL_NUMBERS[m[1].lower()] == value}
    if not nouns:
        return False
    digit = str(int(value))
    for match in re.finditer(r'(?<![\d.,$€£¥A-Za-z_])' + digit + r'(?![\d.,])', text):
        after = text[match.end():]
        word = re.match(r'\s+([A-Za-z][A-Za-z-]*)', after)
        if word and word[1].lower() in nouns:
            return True
        if re.match(r'(?:' + GENERIC_COUNTERS + r')', after):
            return True
        for counter, allowed in NAMED_COUNTERS:
            if re.match(r'(?:' + counter + r')', after) and nouns & allowed:
                return True
    return False


# What decided the last number rejection (values and dates only; diagnostics).
LAST_NUMBER_REJECTION = [{}]


def validate_numbers(text, evidence, check_dates=True):
    # Compare exact quantities rather than numeric spelling: $150B equals
    # 1500億ドル; $15B, 1500万ドル and -1500億ドル do not.
    extra = set(numeric_values(text)) - set(numeric_values(evidence)) - spelled_values(evidence)
    extra = {(v, k) for v, k in extra if not (k == 'number' and spelled_count_supported(v, text, evidence))}
    if extra:
        LAST_NUMBER_REJECTION[0] = {'kind': 'value', 'values': sorted(str(v) + ('%' if k == 'percent' else '') for v, k in extra)[:4],
                                    'sourceValues': sorted({str(v) for v, _ in numeric_values(evidence)})[:8],
                                    # Spelled counts ("two companies") are not values; show
                                    # them so a faithful 2社 can be told from an invented 2.
                                    'sourceWords': sorted({m[0] for m in re.finditer(r'\b(?:' + '|'.join(w for w in WORD_NUMBERS if w not in ('a', 'an')) + r')\b(?:\s+[a-z-]+)?', evidence.lower())})[:6]}
        raise ValueError('unsupported-number')
    validate_token_prices(text, evidence)
    if not set(quarter_values(text)).issubset(set(quarter_values(evidence))):
        LAST_NUMBER_REJECTION[0] = {'kind': 'quarter', 'values': sorted(str(q) for q in set(quarter_values(text)) - set(quarter_values(evidence)))[:4]}
        raise ValueError('unsupported-number')
    source_dates = dates(evidence)
    for year, month, day in (dates(text) if check_dates else ()):
        if not any(month == sm and day == sd and (year is None or year == sy) for sy, sm, sd in source_dates):
            LAST_NUMBER_REJECTION[0] = {'kind': 'date', 'values': ['%s-%s-%s' % (year, month, day)],
                                        'sourceDates': ['%s-%s-%s' % d for d in source_dates][:4]}
            raise ValueError('unsupported-number')
    if not model_year_facts(text).issubset(model_year_facts(evidence)):
        LAST_NUMBER_REJECTION[0] = {'kind': 'model-year'}
        raise ValueError('unsupported-number')


def quantities(values):
    counts = Counter(values)
    ordered = sorted(counts, key=lambda item: (item[1], item[0]))
    return [{'value': str(value), 'dimension': unit, 'count': counts[(value, unit)]}
            for value, unit in ordered[:20]]


def number_checks(item):
    """Explain numeric failures using quantities/relationships, never prose."""
    if not all(isinstance(item.get(key), str) for key in ('ja', 'en', 'evidenceQuote')):
        return []
    result = []
    for language in ('ja', 'en'):
        text, evidence = item[language], item['evidenceQuote']
        unsupported = set(numeric_values(text)) - set(numeric_values(evidence))
        if unsupported:
            result.append({'check': language + '-evidence-quantity',
                           'unsupported': quantities(unsupported), 'truncated': len(unsupported) > 20})
        try:
            validate_token_prices(text, evidence)
        except ValueError:
            result.append({'check': language + '-evidence-token-price'})
        quarters = sorted(set(quarter_values(text)) - set(quarter_values(evidence)))
        if quarters:
            result.append({'check': language + '-evidence-quarter', 'unsupported': quarters})
        try:
            source_dates = dates(evidence)
            unsupported_dates = [list(value) for value in dates(text)
                                 if not any(value[1:] == source[1:] and (value[0] is None or value[0] == source[0])
                                            for source in source_dates)]
            if unsupported_dates:
                result.append({'check': language + '-evidence-date',
                               'unsupported': unsupported_dates[:20], 'truncated': len(unsupported_dates) > 20})
        except ValueError:
            result.append({'check': language + '-invalid-calendar-date'})
        unsupported_facts = sorted(model_year_facts(text) - model_year_facts(evidence))
        if unsupported_facts:
            result.append({'check': language + '-evidence-model-duration', 'unsupported': [
                {'model': model, 'minYears': str(first), 'maxYears': str(last), 'basis': basis}
                for model, first, last, basis in unsupported_facts[:20]],
                'truncated': len(unsupported_facts) > 20})
    ja, en = Counter(numeric_values(item['ja'])), Counter(numeric_values(item['en']))
    if ja != en:
        result.append({'check': 'bilingual-quantity-count', 'jaOnly': quantities((ja - en).elements()),
                       'enOnly': quantities((en - ja).elements()), 'truncated': len(ja - en) > 20 or len(en - ja) > 20})
    for language, other in [('ja', 'en'), ('en', 'ja')]:
        try:
            validate_numbers(item[language], item[other])
        except ValueError:
            result.append({'check': language + '-other-language-numbers'})
    return result


def planned_acquisition(text):
    return bool(re.search(r'\bto acquire\b|\b(?:planned|proposed|pending) acquisition\b|\bacquisition agreement\b', text, re.I))


def validate_acquisition(text, source, language, require_status=False):
    if not planned_acquisition(source):
        return
    completed = (r'買収(?:済み?|を完了|が完了|した|しました)|買収完了' if language == 'ja'
                 else r'\bacquired\b|\bcompleted\b.{0,50}\bacquisition\b|\bacquisition\b.{0,50}\bcompleted\b')
    if re.search(completed, text, re.I):
        raise ValueError('invalid-copy')
    planned = (r'計画|予定|契約|合意|買収へ|買収する方針' if language == 'ja'
               else r'\bto acquire\b|agreement|plans?|intends?|will acquire|proposed|pending')
    if require_status and not re.search(planned, text, re.I):
        raise ValueError('invalid-copy')


SEMANTIC_POLARITIES = (
    (r'\b(?:increas(?:e|ed|es|ing)|ris(?:e|es|ing)|rose|grew|growth|higher|surg(?:e|es|ed|ing))\b|増加|増収|増益|上昇|急騰',
     r'\b(?:decreas(?:e|ed|es|ing)|fall(?:s|ing)?|fell|declin(?:e|ed|es|ing)|lower|drop(?:s|ped|ping)?)\b|減少|減収|減益|下落|急落'),
    (r'\b(?:net income|net profit)\b|純利益', r'\bnet loss\b|純損失'),
)


# Only explicit, translatable comparator identities are recognized. These are
# baseline classes, not publisher/model/article keywords. Unknown comparators
# remain outside this deterministic check; recognized ones must not disappear
# or be replaced merely because the percentage still matches.
COMPARISON_BASELINES = {
    'human-experts': (
        r'(?:human\s+)?experts?\b',
        r'(?:人間の?|ヒトの?|人の)?専門家',
    ),
    'previously-known': (
        r'(?:previously|already)\s+(?:known|identified|detected|recorded)\b',
        r'既知|既存の検出(?:結果|数|量)?|従来知られていた(?:もの|排出)?',
    ),
}
COMPARISON_DIRECTIONS = {
    'more': (r'more|higher|greater|faster', r'多(?:い|く)|高(?:い|く)|大き(?:い|く)|速(?:い|く)'),
    'less': (r'less|fewer|lower|slower', r'少な(?:い|く)|低(?:い|く)|小さ(?:い|く)|遅(?:い|く)'),
}
COMPARISON_PERCENT = (r'(?<![\d.])(?P<amount>\d+(?:\.\d+)?)\s*'
                      r'(?:[%％]|percent\b|パーセント)')
COMPARISON_CLAUSE = r'[^.!?。！？;；\n]'


def percentage_comparisons(text):
    """Bind percent, direction, and an explicit bilingual comparison baseline.

    A baseline mentioned elsewhere cannot supply a missing comparator. Keep
    each match inside its own clause, with the baseline next to than/より/etc.
    This intentionally does not infer identities for arbitrary names or prose.
    """
    result = set()
    for baseline, (english, japanese) in COMPARISON_BASELINES.items():
        for direction, (en_direction, ja_direction) in COMPARISON_DIRECTIONS.items():
            patterns = (
                COMPARISON_PERCENT + r'\s+(?:' + en_direction + r')\b'
                + COMPARISON_CLAUSE + r'{0,90}?\b(?:than|compared (?:with|to)|versus|vs\.?)[ ]+'
                r'(?:the\s+)?(?:' + english + r')',
                r'\b(?:compared (?:with|to)|versus|vs\.?)[ ]+(?:the\s+)?(?:' + english + r')'
                + COMPARISON_CLAUSE + r'{0,90}?' + COMPARISON_PERCENT
                + r'\s+(?:' + en_direction + r')\b',
                r'(?:' + japanese + r')'
                r'(?:(?:の|による|が)(?:検出|測定)(?:する|した)?(?:結果|数|量)?)?'
                r'(?:より(?:も)?|と比べ(?:て)?|と比較して)'
                + COMPARISON_CLAUSE + r'{0,60}?' + COMPARISON_PERCENT
                + r'\s*(?:ほど|程度|約)?(?:' + ja_direction + r')',
            )
            for pattern in patterns:
                result.update((Decimal(match['amount']), direction, baseline)
                              for match in re.finditer(pattern, text, re.I))
    return result


def validate_comparison_baselines(text, evidence):
    source = percentage_comparisons(evidence)
    if not source:
        return
    percentages = {value for value, dimension in numeric_values(text) if dimension == 'percent'}
    required = {relation for relation in source if relation[0] in percentages}
    actual = percentage_comparisons(text)
    if required != {relation for relation in actual if relation[0] in {r[0] for r in required}}:
        raise ValueError('unsupported-comparison-baseline')




def validate_execution_and_capacity(text, evidence):
    """Keep a through-period distinct from a deadline, and ability from action.

    These are narrow relation checks on explicit fiscal periods and financial
    capabilities. Unrelated use of a year or operational capacity is unchanged.
    """
    periods = set(re.findall(r'\bthrough\s+(?:fiscal(?:\s+year)?\s+|FY\s*)(20\d{2})\b', evidence, re.I))
    for year in periods:
        if re.search(r'(?:' + year + r'(?:会計)?年度?|FY\s*' + year + r')[^。;；\n]{0,12}までに', text, re.I):
            raise ValueError('changed-execution-period')
        if re.search(r'\bby\s+(?:the\s+end\s+of\s+)?(?:fiscal(?:\s+year)?\s+|FY\s*)' + year + r'\b', text, re.I):
            raise ValueError('changed-execution-period')
    # Qualify the actual actions in the capacity clause, not another unrelated
    # "can" elsewhere in the announcement or an achieved cash-flow amount.
    topics = (r'\binvest(?:s|ed|ing|ments?)?\b|投資',
              r'\b(?:return(?:s|ed|ing)?\s+capital|capital\s+returns?)\b|株主[^。;；\n]{0,12}(?:還元|資本)|資本還元|株主還元')
    capacity = r'\b(?:capacity|ability)\s+to\b|\b(?:can|able\s+to)\b|能力|余力|可能|できる|行える'
    # Bare coordinated verbs can inherit a shared modal ('can invest and
    # return'). A separately tensed/modal predicate cannot borrow that modal
    # ('can invest and has returned'). Include past forms in the topic match.
    predicate = r'(?:(?:it|they|we|the\s+company)\s+)?(?:has|have|had|is|are|was|were|will|shall|must|can|invests|invested|investing|returns|returned|returning)\b'
    boundary = (r'(?<=[.!?])\s+|[。;；\n]|,\s*(?=' + predicate + r')'
                r'|\b(?:and|but|while|whereas)\s+(?=' + predicate + r')'
                r'|一方|しかし|だが|(?<=できる)が[、]?')
    source_clauses = re.split(boundary, evidence, flags=re.I)
    output_clauses = re.split(boundary, text, flags=re.I)
    for topic in topics:
        if not any(re.search(topic, clause, re.I) and re.search(capacity, clause, re.I) for clause in source_clauses):
            continue
        for clause in output_clauses:
            if re.search(topic, clause, re.I) and not re.search(capacity, clause, re.I):
                raise ValueError('changed-action-capacity')
            # Japanese coordination can retain a 読点 rather than a sentence
            # boundary. Bind an explicit action predicate to its preceding
            # topic; a neighboring investment's できる cannot qualify a capital
            # return already 実施した (or the reverse). Shared noun lists such
            # as 投資と株主還元を行える remain valid.
            starts = [match.start() for item in topics for match in re.finditer(item, clause, re.I)]
            for match in re.finditer(topic, clause, re.I):
                if not re.search(r'[一-龯ぁ-んァ-ン]', match[0]):
                    continue
                end = min((start for start in starts if start > match.start()), default=len(clause))
                predicate_text = clause[match.end():end]
                action = (r'^(?:を|も|は|に|が)?\s*(?:した|している|しており|する)'
                          r'|(?:実施|実行|完了|開始)(?:した|している|しており|する|し(?=[、，]))'
                          r'|行(?:った|っている|っており|う)')
                # 行う能力/することができる qualify this same action, unlike
                # an earlier unrelated investment's ability elsewhere.
                qualified = r'\s*(?:能力|余力|こと(?:が|は|の)(?:できる|可能))'
                if any(not re.match(qualified, predicate_text[action_match.end():])
                       for action_match in re.finditer(action, predicate_text)):
                    raise ValueError('changed-action-capacity')


# Failure codes for the meaning checks below. Every publication lane treats
# them like any other deterministic validation failure: the copy is held and
# the original source remains the only published evidence.
MEANING_FAILURES = frozenset({
    'changed-direction', 'changed-metric-direction', 'changed-negation', 'changed-names',
})

# Shared prompt text, so every model lane is told the same rules that the
# validators below enforce after generation.
MEANING_POLICY = (' Never reverse a direction: rise/increase/raise/beat/upgrade/profit/win/approve must stay '
                  '上昇・増加・引き上げ・上回る・格上げ・黒字・獲得・承認 (and fall/decrease/cut/miss/downgrade/loss/lose/reject '
                  'must stay 下落・減少・引き下げ・下回る・格下げ・赤字・失う・却下), and keep each direction attached to its own '
                  'metric (revenue, margin, EPS, guidance, shares). Keep every negation (not, no, never, fails to, denies) '
                  'as a negation. Keep company names, tickers and person names exactly as written in the source.'
                  + ' ' + 'Translate every clause, including a reversal or contrast ("days after saying it wouldn\'t", "despite",'
                  ' "but"): "X does Y days after saying it wouldn\'t" = 「Yしないと述べた数日後に一転してYする」, never only 「数日でY」.'
                  ' Translate idioms by their meaning, not word by word: "a (market) reckoning" = 市場の厳しい調整 (a painful correction),'
                  ' never 市場評価.')

# PRO audit, Nov 29 (follow-up): two company headlines lost their meaning in Japanese. "Nvidia Brings Back Jensen Huang as CEO, Days
# After Saying It Wouldn't" became 「エヌビディア、わずか数日でジェンセン・ファンCEO復帰を発表」 (the reversal gone), and "…can't save the
# AI trade from a market reckoning" became 「…市場評価から救えない」 (a reckoning is a painful correction, not a valuation). The prompt
# lines above say how to translate both; these checks reject a translation that drops the reversal or keeps the word-for-word idiom.
REVERSAL_EN = re.compile(r"\b(?:hours?|days?|weeks?|months?)\s+after\s+(?:saying|insisting|vowing|denying|ruling\s+out|pledging)\b"
                         r"|\bafter\s+(?:saying|insisting|vowing)\s+(?:it|he|she|they|the\s+\w+)\s+(?:would\s*n['’]?t|wo\s*n['’]?t|would\s+not|will\s+not)\b"
                         r"|\breverses?\s+course\b|\bU-turn\b|\bbacktrack(?:s|ed|ing)?\b|\breversal\b", re.I)
REVERSAL_JA = re.compile(r'一転|翻意|撤回|覆|方針転換|反転|転換|と(?:述べ|言っ|表明し|否定し)てい?た|しないと(?:述べ|言っ|表明)|否定した(?:数日|直後|後)|前言')
IDIOM_RULES = (
    # (English idiom, a Japanese rendering that keeps the literal word and loses the meaning)
    (re.compile(r'\breckoning\b', re.I), re.compile(r'市場評価|評価から')),
    # Audit Dec 8 (A1): mistranslations seen on ハイテク速報, 注目トピック and the home LIVE band.
    # "Nvidia Plunge Sends Samsung Electronics and SK hynix Into the Red" is a share-price fall, not a loss (赤字). A headline about
    # results or losses keeps 赤字.
    (re.compile(r'^(?!.*\b(?:loss(?:es)?|profit|earnings|quarter(?:ly)?|Q[1-4]|results|net income|operating)\b).*\binto the red\b', re.I | re.S),
     re.compile(r'赤字')),
    # "Twitchy Trading Strategies" became 「トゥイッチーな取引戦略」 (a word-for-word loanword).
    (re.compile(r'\btwitchy\b', re.I), re.compile(r'トゥイッチー')),
    # Vice President Vance became 「副社長ヴァンス」.
    (re.compile(r'\bVance\b'), re.compile(r'副社長\s*[・･]?\s*(?:J\s*D\s*[・･.]?\s*)?ヴァンス|ヴァンス\s*副社長')),
    # A contract award ("after Palantir's $79 million award") became 「受賞」 (a prize).
    (re.compile(r'\$\s?\d[\d.,]*\s*(?:[KMB]|million|billion|bn|mln)?\s+(?:[\w-]+\s+){0,2}awards?\b|\baward(?:s|ed)?\b.{0,60}\b(?:contracts?|deals?|orders?)\b'
                r'|\bcontracts?\s+awards?\b', re.I),
     re.compile(r'受賞')),
    # Shares withheld for taxes became 「税金支払いで保留」 (the shares were withheld, that is deducted, to pay the tax).
    (re.compile(r'\bwithh(?:e|o)ld\w*\b.{0,60}\b(?:shares?|tax(?:es)?)\b|\b(?:shares?|tax(?:es)?)\b.{0,60}\bwithh(?:e|o)ld\w*\b', re.I),
     re.compile(r'保留')),
    # "short sellers" became 「空売り手」.
    (re.compile(r'\bshort[- ]sell(?:ers?|ing)\b', re.I), re.compile(r'空売り手')),
    # Owner, Dec 8: "Affair Colored Jensen Huang's Decisions" became 「交際が影響」.
    (re.compile(r'\baffair\b', re.I), re.compile(r'交際')),
)

# Audit Dec 8 (A1): 「…ジェンセン・フアン氏の行動に疑問を投げかけると議員ら」 stopped mid-sentence. A Japanese headline that ends on a
# particle, a comma or 「…と<speaker>ら」 was not translated to its end.
INCOMPLETE_JA = re.compile(r'(?:[をがはや、，,・:：]|の|と|から|より|と[^、。\s]{1,8}ら)\s*$')


def validate_complete(text):
    """A Japanese headline translated to its end: it does not stop on a particle, a comma or 「…と議員ら」."""
    if INCOMPLETE_JA.search((text or '').strip()):
        raise ValueError('incomplete-headline')


# Owner, Dec 18 (「日本語訳が怪しいな」): "Musk sued amid claims Grok AI bot coached man about suicide" became
# 「マスク氏が訴えられる、Grok AIボットが自殺指南とされる主張に関連して」, the English word order copied clause by clause. A Japanese news
# headline leads with the core fact and puts the claim or the cause before it or after it as its own clause; it never ends on a
# connective that waits for a verb (「〜に関連して」「〜をめぐって」「〜を受けて」), never opens with a dictionary-form passive spliced to the
# rest by a comma (「〜が訴えられる、」) and never writes "amid claims" as 「〜とされる主張」. Only new translations are checked (the
# company wire and the official headline lane); stored headlines are not re-sent for this.
HEADLINE_ORDER_POLICY = (
    'Write titleJa as a Japanese financial news headline, not in English word order: lead with the core fact (who did what, or what '
    'happened to whom), then give the claim, reason or background as its own clause. Write an English passive the Japanese way '
    '("X sued" = 「X氏を提訴」 or 「X氏、提訴される」, never 「X氏が訴えられる、」). Write "amid/over claims (that) ..." as 「…と主張」 or '
    '「…巡り」, never 「…とされる主張に関連して」. Never end titleJa on a connective that waits for a verb (「〜に関連して」「〜をめぐって」'
    '「〜を受けて」「〜を背景に」「〜の中で」): such a headline is rejected (previousRejection unnatural-order). Example: "Musk sued amid '
    'claims Grok AI bot coached man about suicide" = 「マスク氏を提訴、AIボットのGrokが男性に自殺を指南したと主張」.\n')
DANGLING_END_JA = re.compile(r'(?:に関連して|に関連し|に関して|をめぐって|を巡って|をめぐり|を巡り|に伴って|に伴い|を受けて|を受け'
                             r'|を背景に|の中で|のなかで|のさなかに?|の最中に)\s*[。．.]?\s*$')
LITERAL_ORDER_JA = re.compile(r'とされる主張|^[^、「」『』]{1,40}(?:られる|される)、')


def validate_headline_order(text):
    """A Japanese headline in Japanese order: no dangling 「〜に関連して」 at its end, no 「〜が訴えられる、」 comma splice and no
    「〜とされる主張」 for "amid claims"."""
    text = (text or '').strip()
    if DANGLING_END_JA.search(text) or LITERAL_ORDER_JA.search(text):
        raise ValueError('unnatural-order')


def validate_reversal(text, evidence):
    """A headline that reports a reversal ("days after saying it wouldn't") keeps it in the translation."""
    if REVERSAL_EN.search(evidence or '') and not REVERSAL_JA.search(text or ''):
        raise ValueError('invalid-copy')


def validate_idioms(text, evidence):
    for english, literal in IDIOM_RULES:
        if english.search(evidence or '') and literal.search(text or ''):
            raise ValueError('invalid-copy')

# Each family is (up English, up Japanese, down English, down Japanese). A
# family only rejects copy that introduces a direction the source contradicts;
# copy that omits a direction is left to the other completeness checks.
DIRECTION_FAMILIES = (
    ('level',
     r"\b(?:ris(?:e|es|ing|en)|rose|increas(?:e|ed|es|ing)|gr(?:ow|ows|ew|own|owing|owth)|gain(?:s|ed|ing)?"
     r"|jump(?:s|ed|ing)?|surg(?:e|es|ed|ing)|soar(?:s|ed|ing)?|climb(?:s|ed|ing)?|rall(?:y|ies|ied|ying)"
     r"|rebound(?:s|ed|ing)?|spik(?:e|es|ed|ing)|higher|rais(?:e|es|ed|ing)|lift(?:s|ed|ing)?|boost(?:s|ed|ing)?"
     r"|hik(?:e|es|ed|ing)|expand(?:s|ed|ing)?|expansion|widen(?:s|ed|ing)?|wider|up\s+[$€£¥]?\d)",
     r'増加|増収|増益|増額|増配|上昇|急騰|高騰|反発|伸び|伸長|引き上げ|上方修正|値上げ|利上げ|拡大|(?:[%％]|ポイント|倍)\s*増(?![資])',
     r"\b(?:fall(?:s|ing|en)?|fell|decreas(?:e|ed|es|ing)|declin(?:e|ed|es|ing)|drop(?:s|ped|ping)?|dip(?:s|ped|ping)?"
     r"|slip(?:s|ped|ping)?|slid(?:e|es|ing)?|plung(?:e|es|ed|ing)|plummet(?:s|ed|ing)?|sink(?:s|ing)?|sank|sunk"
     r"|tumbl(?:e|es|ed|ing)|slump(?:s|ed|ing)?|lower(?:s|ed|ing)?|cut(?:s|ting)?|reduc(?:e|es|ed|ing|tion)"
     r"|trim(?:s|med|ming)?|slash(?:es|ed|ing)?|shrink(?:s|ing)?|shrank|narrow(?:s|ed|ing|er)?|slow(?:s|ed|ing|er|down)?"
     r"|down\s+[$€£¥]?\d)",
     r'減少|減収|減益|(?<!軽)減額|減配|下落|急落|反落|低下|落ち込|引き下げ|下方修正|値下げ|利下げ|削減|縮小|減速|(?:[%％]|ポイント)\s*減(?![資損])'),
    ('quality',
     r'\b(?:improv(?:e|es|ed|ing|ement)|strengthen(?:s|ed|ing)?|better)\b', r'改善|好転|強化',
     r'\b(?:worsen(?:s|ed|ing)?|deteriorat\w*|weaken(?:s|ed|ing)?|worse)\b', r'悪化|弱含|弱体化'),
    ('expectation',
     r'\b(?:beat(?:s|ing)?|exceed(?:s|ed|ing)?|top(?:s|ped)?\s+(?:estimates|expectations|forecasts|consensus)'
     r'|above\s+(?:estimates|expectations|forecasts|consensus))\b',
     r'上回',
     r'\b(?:miss(?:es|ed|ing)?|below\s+(?:estimates|expectations|forecasts|consensus)|f(?:a|e)ll(?:s|ing)?\s+short|shy\s+of)\b',
     r'下回|届かず|届かなかった|未達'),
    ('rating',
     r'\bupgrad(?:e|es|ed|ing)\b', r'格上げ',
     r'\bdowngrad(?:e|es|ed|ing)\b', r'格下げ'),
    ('recommendation',
     r'\b(?:buy|outperform|overweight)\b', r'買い(?:推奨|評価)?|アウトパフォーム|オーバーウェイト',
     r'\b(?:sell|underperform|underweight)\b', r'売り(?!上)|アンダーパフォーム|アンダーウェイト'),
    ('result',
     r'\b(?:net (?:income|profit)|profitab\w*|(?:swung|swings|turned|turns) to (?:a )?profit)\b', r'純利益|黒字',
     r'\b(?:net loss|loss(?:es)?|(?:swung|swings|turned|turns) to (?:a )?loss)\b', r'純損失|赤字|損失'),
    ('award',
     r'\b(?:win(?:s|ning)?|won|awarded)\b', r'獲得|受注|勝ち取|落札',
     r'\b(?:los(?:e|es|ing))\b', r'失う|失った|失注|喪失|逃し|逃す'),
    ('decision',
     r'\b(?:approv(?:e|es|ed|al))\b', r'承認|可決|認可',
     r'\b(?:reject(?:s|ed|ion)?|block(?:s|ed)?)\b', r'却下|否決|阻止'),
)

# Oct 16: validate_semantics' polarity check used a short word list (fall, decline, drop ...) while the direction
# check knows slide, slump, tumble, plunge, rally, jump ... A headline such as "Nvidia rises as Intel and
# AMD slide" was rejected only because "slide" was missing here. Both checks now share one list.
# Used by validate_semantics only: validate_pair keeps the short list, because its both-directions-present
# rule would reject a sentence that honestly says "expanded the business and aims to reduce costs".
WIDE_SEMANTIC_POLARITIES = (
    (DIRECTION_FAMILIES[0][1] + '|' + DIRECTION_FAMILIES[0][2], DIRECTION_FAMILIES[0][3] + '|' + DIRECTION_FAMILIES[0][4]),
    SEMANTIC_POLARITIES[1],
)

# Metrics whose direction must not be swapped with another metric's direction
# in a mixed headline ("revenue rose while margin declined"). Order matters:
# more specific labels are matched first and claim their characters.
DIRECTION_METRICS = (
    ('margin', r'\bmargins?\b', r'利益率|マージン'),
    ('eps', r'\bEPS\b|\bearnings per share\b', r'EPS|1株(?:当たり)?利益|一株当たり利益'),
    ('target', r'\bprice targets?\b|\btarget prices?\b', r'目標株価'),
    ('revenue', r'\brevenues?\b|\bsales\b', r'売上高?|売り上げ|増収|減収'),
    ('profit', r'\b(?:net income|operating income|profits?|earnings)\b', r'利益|増益|減益'),
    ('guidance', r'\bguidance\b|\boutlook\b', r'見通し|ガイダンス|業績予想'),
    ('shares', r'\bshares\b|\bstock\b', r'株価'),
)
CLAUSE_BOUNDARY = (r'[.;!?。；！？\n、,]|\b(?:while|whereas|but|and|as|although|though|despite|after)\b'
                   r'|一方|ものの|にもかかわらず')

# "not only/just/merely/simply X" adds to X; it does not deny it.
NEGATION_EN = (r"\b(?:not(?!\s+(?:only|just|merely|simply)\b)|never|no\s+longer|cannot|fails?\s+to|failed\s+to|unable\s+to|den(?:y|ies|ied)"
               r"|no\s+(?:plans?|intention|change|deal|agreement|evidence|decision))\b|n['’]t\b")
NEGATION_EN_BROAD = NEGATION_EN + (r"|\b(?:no|none|nor|without|delay(?:s|ed)?|postpone(?:s|d)?|halt(?:s|ed)?"
                                   r"|suspend(?:s|ed)?|cancel(?:s|ed|led)?|withdr[ae]w\w*|scrap(?:s|ped)?|shelve[sd]?"
                                   r"|reject(?:s|ed)?|block(?:s|ed)?)\b")
NEGATION_JA = r'しない|しなかった|ではない|でない|せず|否定|見送|ません|なかった|できない'
NEGATION_JA_BROAD = NEGATION_JA + r'|ない|ず|なし|無し|なく|未|不|非|拒否|撤回|中止|断念|停止|失敗|延期'
WHETHER_OR_NOT = r'\b(?:whether\s+or\s+not|or\s+not)\b'
# Dec 13: "Markets Are Freaking Out—and That's Fine With Kevin Warsh" was withheld after three attempts: Japanese says "fine with"
# in the negative (気にしない, 問題ではない, 問題視せず), and the copy-negated rule read that as an added negation. Only these
# acceptance phrases are set aside, and only when the English says someone is fine with, unfazed by or shrugging off something;
# any other negation the copy adds is still rejected.
ACCEPTANCE_EN = re.compile(
    r"\b(?:fine|ok|okay|comfortable|happy)\s+(?:with|by)\b|\b(?:is|are|['’]s|['’]re|seems?|looks?)\s+(?:fine|ok|okay)\b"
    r"|\bun(?:fazed|bothered|worried|troubled|perturbed|daunted)\b|\bshrug(?:s|ged|ging)?\s+off\b|\b(?:stays?|keeps?|remains?)\s+calm\b",
    re.I)
ACCEPTANCE_JA = re.compile(
    r'気に(?:しない|せず|していない|しなかった|留めない|留めず)|(?:問題|心配|懸念|悲観)(?:視)?(?:ではない|でない|はない|ない|しない|せず|していない)'
    r'|動じ(?:ない|ず|ていない)|慌て(?:ない|ず|ていない)|意に介さ(?:ない|ず)|構わない|悪くない')


def _has(pattern, text):
    return bool(re.search(pattern, text, re.I))


# Words of the level family that state no change (GOOGL "Small businesses, big results", Nov 19: a program name, a
# hyphenated property and "jumping between" tasks made the release read as rising, so a correct "cut hours of work" copy
# was rejected, then the opposite, attempt after attempt).
NON_DIRECTIONAL = re.compile(
    r"\bgrow\s+with\s+google\b|\bjump(?:s|ed|ing)?\s+(?:between|into|on\s+board|at\s+the\s+chance)\b"
    r"|\b(?:higher|lower|wider|narrower|slower)-(?!than\b)[a-z]+", re.I)


def directions(text, family):
    _name, up_en, up_ja, down_en, down_ja = family
    text = NON_DIRECTIONAL.sub(' ', text)
    return ({'up'} if _has(up_en, text) or _has(up_ja, text) else set()) | (
        {'down'} if _has(down_en, text) or _has(down_ja, text) else set())


LAST_DIRECTION_REJECTION = [{}]


def validate_directions(text, evidence):
    """Reject copy that states a direction the source only states the other way."""
    for family in DIRECTION_FAMILIES:
        stated, source = directions(text, family), directions(evidence, family)
        for direction in stated - source:
            if ({'up', 'down'} - {direction}) & source:
                LAST_DIRECTION_REJECTION[0] = {'family': family[0], 'copy': direction, 'source': sorted(source)}
                raise ValueError('changed-direction')


def metric_directions(text):
    """Return metric -> direction for clauses with exactly one metric and one direction."""
    level = DIRECTION_FAMILIES[0]
    found = {}
    for clause in re.split(CLAUSE_BOUNDARY, text, flags=re.I):
        remaining, metrics = clause, set()
        for metric, english, japanese in DIRECTION_METRICS:
            pattern = '(?:' + english + ')|(?:' + japanese + ')'
            if _has(pattern, remaining):
                metrics.add(metric)
                remaining = re.sub(pattern, ' ', remaining, flags=re.I)
        stated = directions(clause, level)
        if len(metrics) == 1 and len(stated) == 1:
            found.setdefault(metrics.pop(), set()).update(stated)
    return {metric: values.pop() for metric, values in found.items() if len(values) == 1}


def validate_metric_directions(text, evidence):
    stated, source = metric_directions(text), metric_directions(evidence)
    if any(source.get(metric) not in (None, direction) for metric, direction in stated.items()):
        raise ValueError('changed-metric-direction')


def negated(text, broad=False):
    text = re.sub(WHETHER_OR_NOT, ' ', text, flags=re.I)
    return _has((NEGATION_EN_BROAD + '|' + NEGATION_JA_BROAD) if broad else (NEGATION_EN + '|' + NEGATION_JA), text)


CONTENT_WORD = re.compile(r"[a-z][a-z0-9+&'’-]*[a-z0-9+]|[0-9][0-9.,%]*")
FUNCTION_WORDS = frozenset({
    'the', 'a', 'an', 'it', 'its', 'is', 'are', 'was', 'were', 'be', 'been', 'will', 'would', 'to', 'of', 'in',
    'on', 'at', 'for', 'by', 'with', 'from', 'that', 'this', 'has', 'have', 'had', 'do', 'does', 'did', 'not',
    'never', 'no', 'longer', 'cannot', 'can', 'yet', 'so', 'than', 'they', 'we', 'he', 'she', 'his', 'her',
    'their', 'our', 'us', 'also', 'any', 'into', 'over',
})
NEGATED_CLAUSE_COVERAGE = 0.5
JAPANESE_CHARACTER = re.compile(r'[぀-ヿ一-鿿]')
# One Japanese character carries roughly as much as two English characters.
# Japanese copy whose weighted length is well under the source's is a summary.
TRANSLATION_LENGTH_RATIO = 2.0


def _weighted_length(text):
    return len(text) + len(JAPANESE_CHARACTER.findall(text))


def _content_words(text):
    return {word for word in CONTENT_WORD.findall(text.lower()) if word not in FUNCTION_WORDS}


def _covers_negated_source(text, evidence):
    """Whether the copy restates a negated part of the source (so it must keep the negation).

    A one-line summary may leave out a negated side clause entirely ("Brent rises
    2% as OPEC+ says it will not raise output" -> "Brent rises 2%"). Leaving it
    out is not a reversal; restating it without the negation is.
    """
    if JAPANESE_CHARACTER.search(text) and not JAPANESE_CHARACTER.search(evidence):
        # Cross-language: compare only translation-length copy. Summary-length
        # Japanese is checked against its English counterpart in validate_pair.
        return _weighted_length(evidence) <= TRANSLATION_LENGTH_RATIO * _weighted_length(text)
    if JAPANESE_CHARACTER.search(text) or JAPANESE_CHARACTER.search(evidence):
        return True
    copy = _content_words(text)
    for clause in re.split(CLAUSE_BOUNDARY, re.sub(WHETHER_OR_NOT, ' ', evidence, flags=re.I), flags=re.I):
        if not clause or not negated(clause):
            continue
        words = _content_words(clause)
        # A one-word negated clause ("not today, not tomorrow") is restated only
        # when the copy contains that word; otherwise the copy never repeats it.
        if len(words) == 0 or (len(words) == 1 and words <= copy):
            return True
        if len(words) > 1 and len(words & copy) >= max(2, NEGATED_CLAUSE_COVERAGE * len(words)):
            return True
    return False


# The cue that decided the last negation rejection (diagnostics only).
LAST_NEGATION_REJECTION = [{}]


def _cues(pattern, text):
    return sorted({match.group(0)[:16] for match in re.finditer(pattern, re.sub(WHETHER_OR_NOT, ' ', text, flags=re.I), re.I)})[:4]


def validate_negation(text, evidence, negated_scope=None):
    """A negated source keeps a negation; an affirmative source gains none.

    negated_scope: for copy that sums up many sources at once (the weekly issue's headline and lead), the part of the
    evidence the copy could be restating. The "source is negated" rule then reads only that part: one negated sentence
    anywhere in a week of material is not a reason to reject a headline about something else (Nov 15). The "copy adds
    a negation" rule still reads the whole evidence. None (the default) keeps the rule on the whole evidence."""
    scope = evidence if negated_scope is None else negated_scope
    if negated(scope) and not negated(text, broad=True) and _covers_negated_source(text, scope):
        LAST_NEGATION_REJECTION[0] = {'rule': 'source-negated', 'sourceCues': _cues(NEGATION_EN + '|' + NEGATION_JA, evidence)}
        raise ValueError('changed-negation')
    copy = ACCEPTANCE_JA.sub(' ', text) if ACCEPTANCE_EN.search(evidence) else text
    if negated(copy) and not negated(evidence, broad=True):
        LAST_NEGATION_REJECTION[0] = {'rule': 'copy-negated', 'copyCues': _cues(NEGATION_EN + '|' + NEGATION_JA, text)}
        raise ValueError('changed-negation')


NAME_TOKEN = re.compile(r'[A-Za-z][A-Za-z0-9&.\'’-]*[A-Za-z0-9]|[A-Za-z]')
# Abbreviations a correct translation may introduce for spelled-out English.
NAME_ALLOWANCE = frozenset({
    'q1', 'q2', 'q3', 'q4', 'h1', 'h2', 'fy', 'eps', 'yoy', 'qoq', 'ceo', 'cfo', 'coo', 'cto', 'ai', 'ipo',
    'etf', 'usd', 'us', 'u.s', 'uk', 'eu', 'vs', 'pt', 'sec', 'ir', 'gpu', 'cpu', 'hbm', 'dram', 'nand',
    'k', 'm', 'b', 'bn', 'mn', 'tn', 'x', 'q', 'pce', 'cpi', 'ppi', 'gdp', 'fomc', 'fed', 'frb', 'boj', 'ecb',
    # Units are spelled out in English but abbreviated in Japanese (2MW = 2 megawatts).
    'w', 'kw', 'mw', 'gw', 'kwh', 'mwh', 'gwh', 'twh', 'kb', 'mb', 'gb', 'tb', 'pb', 'nm', 'mhz', 'ghz',
    'gbps', 'tbps', 'kg', 'km', 'mm', 'cm',
})


def _provider_name_groups():
    """Ticker, registered name and common long forms for each monitored company."""
    import json
    from pathlib import Path
    groups = []
    try:
        providers = json.loads((Path(__file__).resolve().parents[2] / 'lib/research/providers.json').read_text())
    except (OSError, ValueError):
        providers = []
    for provider in providers:
        names = {provider.get('ticker', ''), *str(provider.get('name', '')).split(' / ')}
        groups.append({name.lower() for name in names if name})
    groups += [{'tsmc', 'tsm', 'taiwan semiconductor', 'taiwan semiconductor manufacturing'},
               {'amd', 'advanced micro devices'}, {'googl', 'goog', 'google', 'alphabet'},
               {'aws', 'amazon web services', 'amazon'}, {'meta', 'facebook', 'meta platforms'},
               {'openai', 'open ai'}, {'fed', 'frb', 'federal reserve'}, {'boj', 'bank of japan'},
               {'ecb', 'european central bank'}, {'sk hynix', 'skhy', 'hynix'}]
    return groups


NAME_GROUPS = _provider_name_groups()


def _compact(text):
    return re.sub(r'[^a-z0-9&+]', '', text)


def _mentioned(word, english):
    if re.search(r'(?<![a-z])' + re.escape(word) + r'(?![a-z0-9])', english):
        return True
    # The same name spaced or hyphenated differently (S&P500 / S&P 500, Wi-Fi / WiFi).
    # Only for names with digits or symbols, so a short word never matches
    # inside an unrelated longer one.
    compact = _compact(word)
    return len(compact) >= 3 and not word.isalpha() and compact in _compact(english)


# The last unmatched name (one token, for diagnostics; never article text).
LAST_NAME_REJECTION = ['']


# Not \b: a Japanese character after the ticker ($NBISが) is a word character to Python.
CASHTAG = re.compile(r'(?<![A-Za-z0-9])\$[A-Z]{1,6}(?![A-Za-z0-9])')
# An X handle, hashtag or cashtag body, and a run of Latin words in the Japanese copy (spaces, ・ or hyphens between).
SOCIAL_TAG = re.compile(r'(?<![A-Za-z0-9_])[@#$]([A-Za-z][A-Za-z0-9_]*)')
LATIN_RUN = re.compile(r'[A-Za-z][A-Za-z0-9&.\'’]*(?:[ \u3000・·\-_]+[A-Za-z][A-Za-z0-9&.\'’]*)*')


def _camel_parts(word):
    """ChefRobotics -> chef, robotics; NebiusAI -> nebius, ai; H100s -> h100s (one part)."""
    return [part.lower() for part in re.findall(r'[A-Z]+(?![a-z])|[A-Z]?[a-z]+|\d+', word) if part]


def _social_names(en):
    """Words an X post names only inside a handle, hashtag, cashtag or joined compound (@ChefRobotics, #NebiusAI,
    MasterChef): their CamelCase parts, and the whole compounds, so a translation that writes the name out
    ("Chef Robotics") or keeps it ("@ChefRobotics") matches. Plain lowercase handles (@nebiusai) have no parts to split;
    a copy that writes them out is matched by joining its words (see _joined_words)."""
    parts, compounds = set(), set()
    for token in re.findall(r'[@#$]?[A-Za-z][A-Za-z0-9_]*', en):
        body = token.lstrip('@#$')
        pieces = [piece for chunk in body.split('_') for piece in _camel_parts(chunk)]
        if len(pieces) > 1:
            parts.update(piece for piece in pieces if len(piece) >= 2 and not piece.isdigit())
        if token[0] in '@#$' or len(pieces) > 1 or '_' in body:
            compounds.add(re.sub(r'[^a-z0-9]', '', body.lower()))
    return parts, {compound for compound in compounds if len(compound) >= 3}


def _joined_words(ja, compounds):
    """Latin words of the copy that together spell one English compound ("Chef Robotics" for @ChefRobotics)."""
    covered = set()
    for run in LATIN_RUN.finditer(ja):
        words = NAME_TOKEN.findall(run.group(0))
        for start in range(len(words)):
            for end in range(start + 1, len(words) + 1):
                if re.sub(r'[^a-z0-9]', '', ''.join(words[start:end]).lower()) in compounds:
                    covered.update(word.lower().rstrip('.') for word in words[start:end])
    return covered


def _ticker_named(ticker, ja):
    """An English $TICKER may be written as the ticker, a known English name or its one Japanese spelling."""
    import japanese_names
    symbol = ticker[1:]
    if re.search(r'(?<![A-Za-z0-9])' + re.escape(symbol) + r'(?![A-Za-z0-9])', ja):
        return True
    lowered = ja.lower()
    for group in NAME_GROUPS:
        if symbol.lower() not in group:
            continue
        if any(len(alias) >= 3 and _mentioned(alias, lowered) for alias in group):
            return True
        for english, japanese in japanese_names.NAMES.items():
            names = {english.lower(), english.lower().split()[0]}
            if names & group and japanese in ja:
                return True
    return False


def validate_names(ja, en):
    """Tickers must match; Latin-script names in Japanese must appear in English.

    A company may be written differently in each language (Taiwan Semiconductor
    in English, TSMC in Japanese); such known aliases count as the same name.
    X posts name companies through @handles, #hashtags and $cashtags: a
    translation may keep them or write the name out ("Chef Robotics" for
    @ChefRobotics, ネビウス for $NBIS). It may never add a cashtag or a name the
    post does not have.
    """
    ja_tags, en_tags = set(CASHTAG.findall(ja)), set(CASHTAG.findall(en))
    added = sorted(ja_tags - en_tags)
    dropped = sorted(tag for tag in en_tags - ja_tags if not _ticker_named(tag, ja))
    if added or dropped:
        LAST_NAME_REJECTION[0] = (added or dropped)[0][:40]
        raise ValueError('changed-names')
    english = en.lower()
    social_parts, compounds = _social_names(en)
    joined = _joined_words(ja, compounds)
    for token in NAME_TOKEN.findall(ja):
        word = token.lower().rstrip('.')
        if word in NAME_ALLOWANCE or re.fullmatch(r'(?:fy|q[1-4]|h[12])\d*', word):
            continue
        # A unit or abbreviation written against its number (GPU5万基, AI2社).
        if re.fullmatch(r'[a-z]{2,}\d+', word) and re.sub(r'\d+$', '', word) in NAME_ALLOWANCE:
            continue
        # Japanese drops English plurals: "PC" for "PCs", "GPU" for "GPUs".
        if _mentioned(word, english) or (word.isalnum() and (_mentioned(word + 's', english) or _mentioned(word + 'es', english))):
            continue
        if word in social_parts or word in joined or re.sub(r'[^a-z0-9]', '', word) in compounds:
            continue
        if any(word in group and any(_mentioned(alias, english) for alias in group) for group in NAME_GROUPS):
            continue
        LAST_NAME_REJECTION[0] = word[:40]
        raise ValueError('changed-names')
    # A company written with its one Japanese spelling (japanese_names.NAMES) must be named in the English too (owner, Nov 26: "GE
    # HealthCare advances total body PET/CT" became 「GEベルノバ、…」, GE Vernova being the only GE spelling in the list).
    import japanese_names
    for name, spelling in japanese_names.NAMES.items():
        if re.search(r'(?<![ァ-ヿ])' + re.escape(spelling) + r'(?![ァ-ヿ])', ja) and not _glossary_named(name, english):
            LAST_NAME_REJECTION[0] = spelling[:40]
            raise ValueError('changed-names')
    # Owner, Dec 13 (audits P01, P23, F02, F03): a listed bank, person or institution the other text does not name (Bank of America for
    # Barclays), a romanised name in kanji (費飛) or a listed wrong term (財務省債, CPAブリーフ, 3四半期) — translation_entities.py.
    import translation_entities
    translation_entities.validate(ja, en, kept=False)


def validate_entities_kept(ja, en, lane='headline'):
    """A headline or a full translation keeps every listed entity of its source, in either language (translation_entities.py)."""
    import translation_entities
    translation_entities.validate(ja, en, kept=True, lane=lane)


def _glossary_named(name, english):
    """The English names the company (its listed name, its first word when that is three letters or more, or a known alias or ticker)."""
    lowered = name.lower()
    first = lowered.split()[0]
    names = {lowered} | ({first} if len(first) >= 3 else set())
    for group in NAME_GROUPS:
        if lowered in group or first in group:
            names |= group
    return any(_mentioned(alias, english) for alias in names)


def validate_meaning(text, evidence, negated_scope=None, directions=True):
    if directions:  # False only where the clause-by-clause check (direction_clauses) has matched every direction to the source
        validate_directions(text, evidence)
        validate_metric_directions(text, evidence)
    validate_negation(text, evidence, negated_scope=negated_scope)


def validate_semantics(text, evidence, negated_scope=None, directions=True):
    validate_execution_and_capacity(text, evidence)
    validate_amount_relations(text, evidence)
    validate_comparison_baselines(text, evidence)
    if negated_scope is None:
        validate_meaning(text, evidence, directions=directions)
    else:
        validate_meaning(text, evidence, negated_scope=negated_scope, directions=directions)
    if re.search(r'idle GPU tax', evidence, re.I) and re.search(r'課税|税金|税負担', text):
        raise ValueError('invalid-copy')  # Resource overhead metaphor, not taxation.
    future_integration = r'\bwill (?:integrate|work\b[^.!?]{0,240}\bintegration)\b'
    ongoing_integration = r'\b(?:is|are|now)\s+(?:\w+\s+){0,3}integrating\b|\b(?:has|have) integrated\b'
    if (re.search(future_integration, evidence, re.I)
            and not re.search(ongoing_integration, evidence, re.I)
            and re.search(ongoing_integration + r'|統合(?:を進めている|中|した|済み|を完了)', text, re.I)):
        raise ValueError('invalid-copy')
    for positive, negative in (WIDE_SEMANTIC_POLARITIES if directions else ()):
        if re.search(positive,text,re.I) and re.search(negative,evidence,re.I) and not re.search(positive,evidence,re.I):
            raise ValueError('invalid-copy')
        if re.search(negative,text,re.I) and re.search(positive,evidence,re.I) and not re.search(negative,evidence,re.I):
            raise ValueError('invalid-copy')


def validate_pair(ja, en, exact_counts=True, polarity=True):
    """Bilingual agreement. exact_counts=False is for multi-sentence detail,
    where one language may repeat a year or figure the other states once;
    every number must still appear on both sides."""
    validate_execution_and_capacity(ja, en)
    validate_execution_and_capacity(en, ja)
    validate_amount_relations(ja, en)
    validate_amount_relations(en, ja)
    validate_comparison_baselines(ja, en)
    validate_comparison_baselines(en, ja)
    # Multi-sentence detail is checked against its source date by date on each
    # side; between languages a year may be stated on one side only.
    validate_numbers(ja, en, check_dates=exact_counts)
    validate_numbers(en, ja, check_dates=exact_counts)
    if exact_counts and Counter(numeric_values(ja))!=Counter(numeric_values(en)):
        raise ValueError('unsupported-number')
    # Match the outcome being qualified, not a blanket "aim" anywhere in the
    # sentence: a completed acquisition may legitimately have a future purpose.
    for english, japanese, past in (
        (r'improv\w*|enhanc\w*', r'改善|向上', r'improved|enhanced'),
        (r'reduc\w*|cut\w*', r'削減|短縮|低減', r'reduced'),
        (r'increas\w*', r'増加', r'increased'),
        (r'expand\w*', r'拡大|拡張', r'expanded'),
        (r'strengthen\w*', r'強化', r'strengthened'),
    ):
        en_goal = re.search(r'\b(?:to|will|would|could|may) (?:' + english + r')\b', en, re.I)
        ja_achieved = re.search(r'(?:' + japanese + r')(?:させた|した|しました|された|を実現した)', ja)
        ja_goal = re.search(r'(?:' + japanese + r')[^。、]{0,12}(?:目指|目的|狙|見込|予定|ため)', ja)
        en_achieved = re.search(r'\b(?:' + past + r')\b', en, re.I)
        if (en_goal and ja_achieved) or (ja_goal and en_achieved and not en_goal):
            raise ValueError('invalid-copy')
    for positive, negative in (SEMANTIC_POLARITIES if polarity else ()):
        if ((re.search(positive,ja,re.I) and re.search(negative,en,re.I))
                or (re.search(negative,ja,re.I) and re.search(positive,en,re.I))):
            raise ValueError('invalid-copy')
    validate_meaning(ja, en, directions=polarity)
    validate_meaning(en, ja, directions=polarity)
    validate_names(ja, en)


def _cache_checks(*names):
    """Cache the outcome of pure text checks run on every public read.

    The public feed re-validates every stored translation on each request;
    the same strings are checked again and again. Only calls whose arguments
    are plain strings/bools/None are cached; the outcome is either success or
    the ValueError code, which is re-raised unchanged. Other exceptions are
    never cached.
    """
    import functools
    simple = (str, bool, type(None))
    for name in names:
        original = globals()[name]

        @functools.lru_cache(maxsize=16384)
        def outcome(args, kwargs, _original=original):
            try:
                _original(*args, **dict(kwargs))
            except ValueError as exc:
                # What the rejection recorded, so a cached rejection reports the same detail as the first one
                # (Nov 20: a cached rejection left the detail of an earlier, unrelated check in place).
                return str(exc), tuple(_copy.deepcopy(holder[0]) for holder in _REJECTION_DETAILS)
            return None

        @functools.wraps(original)
        def checked(*args, _original=original, _outcome=outcome, **kwargs):
            if not all(isinstance(value, simple) for value in (*args, *kwargs.values())):
                return _original(*args, **kwargs)
            result = _outcome(args, tuple(sorted(kwargs.items())))
            if result is not None:
                code, details = result
                for holder, detail in zip(_REJECTION_DETAILS, details):
                    holder[0] = _copy.deepcopy(detail)
                raise ValueError(code)
        globals()[name] = checked


_REJECTION_DETAILS = (LAST_DIRECTION_REJECTION, LAST_NEGATION_REJECTION, LAST_NAME_REJECTION)
_cache_checks('validate_meaning', 'validate_names')
