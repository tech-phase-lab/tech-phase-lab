"""Check the hand-written 決算の深掘り words (lib/research/deep-dive/authored/<TICKER>.json; guide: docs/DEEP-DIVE-AUTHORING-GUIDE.md).

  python3 scripts/research/check_deep_dive_authored.py            # every authored file
  python3 scripts/research/check_deep_dive_authored.py MU NVDA    # some

Fails (exit 1, one line per problem) unless:
  - the file names its company and the quarter of that company's committed facts (lib/research/deep-dive/facts/<TICKER>.json), or says
    "newerThanFacts": true for a later quarter (then it may not cite the service's computed figures, which are of the older quarter);
  - a calculated figure ({"calc", "of", "given", "text"} under quotes) is made only of numbers of the quotes it names (or numbers named
    under "given" with a reason), and its text shows the result;
  - every quote is found, word for word (whitespace aside), in the stored copy of the document it names (`sources[].fixture`);
  - every text with a figure cites quotes (`cite`) and every figure of its Japanese and English is in them (the site's number check,
    factual_validation.validate_numbers, which reads 465億ドル and $46.5 billion as the same amount), or in the service's computed
    figures (cite "calc": dive_evidence.evidence_lines of the committed facts);
  - the words follow the site's rules: no 今回比 / 見通しの上限を…上回る, no ▲▼, no 「…」 or line break, no advice or target, Japanese money
    units in Japanese (no $), no English words in Japanese except tickers and acronyms, headline at most 20 Japanese characters and no figure,
    three branches (base, upside, reassessment), 2-8 theme cards of the kinds compare2 / timeline / stats3 / bullets.
"""
import json
import re
import sys
from decimal import Decimal
from pathlib import Path

sys.path.insert(0, str(Path(__file__).resolve().parent))
import check_dives  # noqa: E402
import deep_dive_copy  # noqa: E402
import dive_evidence  # noqa: E402
import factual_validation  # noqa: E402

ROOT = Path(__file__).resolve().parents[2]
AUTHORED = ROOT / 'lib/research/deep-dive/authored'
FACTS = ROOT / 'lib/research/deep-dive/facts'
ADVICE = check_dives.FORBIDDEN
CASH_TILES = ('held', 'buybackAdded', 'dividendPerShare', 'capex')
MAX_THEMES = 8  # lib/research/deep-dive.ts MAX_THEMES
WORDS = {1: 'one', 2: 'two', 3: 'three', 4: 'four', 5: 'five', 6: 'six', 7: 'seven', 8: 'eight', 9: 'nine', 10: 'ten'}
FRACTIONS = {('4', '3'): r'three[- ]quarters', ('2', '1'): r'\bhalf\b', ('3', '1'): r'one[- ]third', ('4', '1'): r'one[- ]quarter'}


def source_text(path):
    path = ROOT / path
    if path.suffix == '.pdf':
        import pypdf
        return '\n'.join(page.extract_text() or '' for page in pypdf.PdfReader(str(path)).pages)
    if path.suffix == '.gz':
        import gzip
        return gzip.open(path, 'rt', encoding='utf-8').read()
    return path.read_text(encoding='utf-8')


def qualitative(text, evidence):
    """The Japanese text without the figures that mirror the source's words, not its numbers: 「1桁半ば」 (mid-single-digit), 「20%台前半」
    (low-20s percent), 「4分の3」 (three-quarters), 「約3倍」 (three-to-one), 「11.5億株」 (1,150 in a table in millions). Each is removed only
    when the evidence carries that wording; every other figure is checked as a number."""
    low = evidence.lower()
    if 'single-digit' in low or 'single digit' in low:
        text = re.sub(r'1桁', '', text)
    text = re.sub(r'(\d{2})%台', lambda m: '' if re.search(m[1] + r"s\b", low) else m[0], text)
    for (whole, part), pattern in FRACTIONS.items():
        if re.search(pattern, low):
            text = text.replace(f'{whole}分の{part}', '')
    text = re.sub(r'(\d{1,2})倍', lambda m: '' if WORDS.get(int(m[1])) and re.search(r'\b' + WORDS[int(m[1])] + r'[- ](?:to[- ]one|times)\b', low) else m[0], text)

    def shares(m):
        millions = float(m[1].replace(',', '')) * 100
        return '' if 'in millions' in low and re.search(r'(?<![\d.,])' + format(millions, ',.0f') + r'(?![\d,])', evidence) else m[0]
    text = re.sub(r'(\d[\d,]*(?:\.\d+)?)億株', shares, text)

    def shares_en(m):  # "about 1.15B shares" / "1.15 billion shares" against a table in millions
        millions = float(m[1]) * 1000
        return '' if 'in millions' in low and re.search(r'(?<![\d.,])' + format(millions, ',.0f') + r'(?![\d,])', evidence) else m[0]
    return re.sub(r'(\d+(?:\.\d+)?)\s?(?:B|billion)(?=\b)(?=.{0,40}share)', shares_en, text)


def calculated(q, quotes, calc):
    """A figure the writer calculated: {"calc": "130.0*1000/14/100", "of": [quote ids or "calc"], "given": {"14": "why"}, "text": "92.9"}.
    Every number of the formula must be in the quotes it is made of (check_dives.calc_value; 1, 2, 100 and 1000 are unit changes) or be
    named under "given" with a reason (a week count, say), and the first number of "text" must be the result at its own decimals."""
    of = q.get('of') or []
    unknown = [i for i in of if (i != 'calc' or not calc) and (i not in quotes or 'calc' in quotes[i])]
    if not of or unknown:
        return f'"of" must name quotes of the documents or "calc" ({unknown or "none"})'
    given = q.get('given') or {}
    if any(not str(reason).strip() for reason in given.values()):
        return 'every given number needs its reason'
    base = '\n'.join(calc if i == 'calc' else quotes[i]['text'] for i in of) + ' ' + ' '.join(given)
    try:
        value = check_dives.calc_value(str(q['calc']), base)
    except (ValueError, SyntaxError, ArithmeticError) as exc:
        return str(exc)
    shown = check_dives.NUMBER.findall(str(q.get('text', '')))
    if not shown:
        return 'its text shows no figure'
    first = shown[0].replace(',', '')
    places = len(first.split('.')[1]) if '.' in first else 0
    if abs(abs(value) - Decimal(first)) > Decimal(5) / Decimal(10) ** (places + 1) + Decimal('1e-9'):
        return f'the formula gives {value:.4f}, not {first}'
    return None


def texts(value, cite=None):
    """(item, cite) for every {ja, en} text of a part, with the nearest cite list above it."""
    if isinstance(value, dict):
        cite = value.get('cite', cite)
        if isinstance(value.get('ja'), str) and isinstance(value.get('en'), str):
            yield value, cite
        for key, item in value.items():
            if key not in ('ja', 'en', 'cite'):
                yield from texts(item, cite)
    elif isinstance(value, list):
        for item in value:
            yield from texts(item, cite)


def parts_of(copy):
    """(part key, value) of every separately kept part of the words: headline, bullets[i], themes[i], mix, cycle, cash, branches[i]."""
    for key in ('headline', 'mix', 'cycle', 'cash'):
        if copy.get(key) is not None:
            yield key, copy[key]
    for key in ('bullets', 'themes', 'branches'):
        for i, value in enumerate(copy.get(key) or []):
            yield f'{key}[{i}]', value


def check(ticker, data=None):
    """The problems of one company's authored file (or of `data`, the same shape, for tests); [] when it may be shown."""
    return [message for _, message in check_detail(ticker, data)]


def check_detail(ticker, data=None, docs=None, facts=None):
    """[(part, message)] for one authored file. `docs` ({source key: text}) and `facts` replace the stored copies and the committed facts
    (scripts/research/auto_dive.py checks a model's draft against the documents it was given this way). The part is a key of parts_of,
    'structure' for the shape of the whole, or 'quote:<id>' for a quote or calculation that fails (every part citing it fails with it)."""
    problems = []

    def err(message, part='structure'):
        problems.append((part, message))
    if data is None:
        try:
            data = json.loads((AUTHORED / f'{ticker}.json').read_text(encoding='utf-8'))
        except (OSError, ValueError) as exc:
            return [('structure', f'{ticker}: not readable ({exc})')]
    if facts is None:
        facts = json.loads((FACTS / f'{ticker}.json').read_text(encoding='utf-8'))
    if data.get('ticker') != ticker:
        err(f'{ticker}: ticker field is {data.get("ticker")!r}')
    newer = data.get('newerThanFacts') is True
    if docs is None:
        if newer and not (isinstance(data.get('period'), str) and data['period'] != facts.get('period')):
            err(f'{ticker}: newerThanFacts needs a period other than the committed facts\' {facts.get("period")!r}')
        if not newer and data.get('period') != facts.get('period'):
            err(f'{ticker}: period {data.get("period")!r} is not the committed facts\' quarter {facts.get("period")!r}')
    sources = {s.get('key'): s for s in data.get('sources') or []}
    texts_of = {}
    for key, s in sources.items():
        if not str(s.get('url', '')).startswith('https://'):
            err(f'{ticker}: source {key} needs an https url')
            continue
        if docs is not None:
            if key in docs:
                texts_of[key] = check_dives.normalize(docs[key])
            continue
        if not s.get('fixture'):
            err(f'{ticker}: source {key} needs a stored copy (fixture)')
            continue
        try:
            texts_of[key] = check_dives.normalize(source_text(s['fixture']))
        except OSError:
            err(f'{ticker}: source {key}: the stored copy {s["fixture"]} is missing')
    quotes = data.get('quotes') or {}
    # a file written for a newer quarter than the committed facts (the page shows it once the page's figures reach that quarter) may not
    # cite the service's computed figures, which are of the older quarter
    calc = '' if newer or not facts else dive_evidence.evidence_lines(facts, dive_evidence.derived(facts))
    bad_quotes = set()
    for qid, q in quotes.items():
        if 'calc' in q:
            problem = calculated(q, quotes, calc)
            if problem:
                err(f'{ticker}: calculation {qid}: {problem}', f'quote:{qid}')
                bad_quotes.add(qid)
            continue
        doc = texts_of.get(q.get('source'))
        if doc is None or check_dives.normalize(q.get('text', '')) not in doc:
            err(f'{ticker}: quote {qid} is not found in source {q.get("source")}', f'quote:{qid}')
            bad_quotes.add(qid)
    copy = data.get('copy') or {}
    headline = copy.get('headline') or {}
    if not headline.get('ja') or re.search(r'[0-9０-９]', headline.get('ja', '') + headline.get('en', '')) or len(headline.get('ja', '')) > 20:
        err(f'{ticker}: the headline is required, at most 20 Japanese characters, with no figure', 'headline')
    if not 2 <= len(copy.get('bullets') or []) <= 3:
        err(f'{ticker}: two or three bullets')
    themes = copy.get('themes') or []
    if not 2 <= len(themes) <= MAX_THEMES:
        err(f'{ticker}: 2-{MAX_THEMES} theme cards of the kinds {", ".join(deep_dive_copy.THEME_KINDS)}')
    for i, theme in enumerate(themes):
        if not isinstance(theme, dict) or theme.get('kind') not in deep_dive_copy.THEME_KINDS:
            err(f'{ticker}: theme {i} is not of the kinds {", ".join(deep_dive_copy.THEME_KINDS)}', f'themes[{i}]')
    if sorted(b.get('case') for b in copy.get('branches') or []) != sorted(deep_dive_copy.BRANCH_CASES):
        err(f'{ticker}: the three branches base, upside and reassessment')
    # the cash card shows only these tiles (lib/research/deep-dive.ts): a note on any other key is never seen (Dec 18: NVDA's FCF note)
    for note in (copy.get('cash') or {}).get('notes') or []:
        key = note.get('key') if isinstance(note, dict) else None
        if key not in CASH_TILES:
            err(f'{ticker}: a cash note on {key!r} is never shown (the card has {", ".join(CASH_TILES)}); put it in the readings', 'cash')
        elif not newer and facts and key not in (facts.get('cash') or {}):
            err(f'{ticker}: a cash note on {key!r}, but the facts have no {key} (no tile to carry it)', 'cash')
    # a branch whose reading only restates its own condition says nothing (owner, Dec 18: no circular readings)
    for i, branch in enumerate(copy.get('branches') or []):
        reading = ((branch or {}).get('reading') or {}).get('ja') or ''
        for condition in (branch or {}).get('conditions') or []:
            cond = re.sub(r'(なら|たら|れば|場合)$', '', (condition or {}).get('ja') or '')
            if len(cond) >= 8 and cond in reading:
                err(f'{ticker}: branch {i} reading repeats its condition (circular)', f'branches[{i}]')
    import deep_analysis
    for part, value in parts_of(copy):
        for item, cite in texts(value):
            ja, en = item['ja'], item['en']
            where = f'{ticker}: 「{ja[:24]}」'
            code = deep_dive_copy.wording(ja)
            if code:
                err(f'{where} breaks the words rules ({code})', part)
            if ADVICE.search(ja) or ADVICE.search(en):
                err(f'{where} reads as advice or a target', part)
            if '米ドル' in ja:
                err(f'{where} says 米ドル (the site writes ドル, or ドル建て)', part)
            if '$' in ja or re.search(r'billion|million', ja, re.I):
                err(f'{where} must use Japanese money units', part)
            if deep_analysis.english_in_ja(ja, ticker):
                err(f'{where} carries English words', part)
            figures = re.search(r'\d', ja + en)
            if not figures:
                continue
            ids = cite if isinstance(cite, list) else []
            if not ids:
                err(f'{where} has figures but cites no quote', part)
                continue
            missing = [i for i in ids if (i != 'calc' or newer or not calc) and i not in quotes]
            if missing:
                err(f'{where} cites unknown quotes {missing}', part)
                continue
            broken = [i for i in ids if i in bad_quotes]
            if broken:
                err(f'{where} cites failing quotes {broken}', part)
                continue
            evidence = '\n'.join(calc if i == 'calc' else quotes[i]['text'] for i in ids)
            for lang, text in (('ja', qualitative(ja, evidence)), ('en', qualitative(en, evidence))):
                try:
                    factual_validation.validate_numbers(text, evidence)
                except ValueError:
                    miss = (factual_validation.LAST_NUMBER_REJECTION[0] or {}).get('values')
                    err(f'{where} ({lang}): figures {miss} are not in the cited quotes', part)
    return problems


def main(argv):
    tickers = argv or sorted(p.stem for p in AUTHORED.glob('*.json'))
    problems = [p for t in tickers for p in check(t)]
    for p in problems:
        print(p)
    print(f'{len(tickers)} authored file(s) checked, {len(problems)} problem(s)')
    return 1 if problems else 0


if __name__ == '__main__':
    sys.exit(main(sys.argv[1:]))
