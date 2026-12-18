"""決算の深掘り, new design (owner, Dec 18; INSTRUCTIONS 6): the words of the deep dive, written in the SAME single model call per release as
the PRO deep analysis (deep_analysis.py; no new call), and checked here part by part.

The reply gains one object, `dive`:
  headline   - the conclusion's headline: one short line, no figures (「売上とEPSは予想超え 伸びは加速」);
  bullets    - two or three points under 「ポイント」; they never repeat a figure the six numbers below already show;
  themes     - two to four theme cards, each of one kind: compare2 (two columns compared), timeline (three dated points), stats3 (three
               figures), bullets, shift3 (before -> now: the cycle card, whose rows the service fills from its own calculations);
               each with a title, a subtitle, its content and one or two readings written as conditions (「〜なら〜と読める」);
  branches   - 想定どおり (base) / 上振れ (upside) / 見直し (reassessment): one to three conditions each, stated with figures, and one reading.

Every figure must appear in the evidence the part cites (the release, the company's own IR material, or the service's calculations,
dive_evidence.evidence_lines); a part that fails any check is dropped and the rest is kept (INSTRUCTIONS 6-2-6). The site's words rules
(INSTRUCTIONS 3) are checked here too: 「今回比」 and 「見通しの上限を…上回る」 are never used, 「予想を3.4%上回る」 is the only form.
"""
import re

THEME_KINDS = ('compare2', 'timeline', 'stats3', 'bullets')
CASH_KEYS = ('held', 'buybackAdded', 'dividendPerShare', 'operating', 'capex', 'freeCashFlow')
BRANCH_CASES = ('base', 'upside', 'reassessment')
# INSTRUCTIONS 3: one comparison wording only. These are rejected in every text of the deep dive (and in check_dives.py).
WORDING_BANNED = re.compile(r'今回比|見通しの上限を.{0,16}上回')
# A reading is a condition, never a forecast (INSTRUCTIONS 6-2-7): 「〜なら〜と読める」「〜が増え始めたら〜側に傾くと読める」.
READING_JA = re.compile(r'なら|たら|れば|場合|限り|としたら|と読め|と読む|合図|見方を')
READING_EN = re.compile(r'\b(?:if|unless|as long as|would|reads?|signal|suggests?)\b', re.I)
HEADLINE_JA_MAX, HEADLINE_EN_MAX = 20, 60
FIGURE = re.compile(r'[0-9０-９]')


def copy_schema():
    return {'type': 'object', 'additionalProperties': False, 'required': ['ja', 'en'],
            'properties': {'ja': {'type': 'string'}, 'en': {'type': 'string'}}}


def schema():
    """The `dive` object of the reply (OpenAI strict JSON schema: every key required; unused lists are empty)."""
    c = copy_schema()
    ids = {'type': 'array', 'minItems': 1, 'maxItems': 4, 'items': {'type': 'string'}}
    row = {'type': 'object', 'additionalProperties': False, 'required': ['label', 'value', 'tone'],
           'properties': {'label': c, 'value': c, 'tone': {'type': 'string', 'enum': ['up', 'down', 'neutral']}}}
    column = {'type': 'object', 'additionalProperties': False, 'required': ['title', 'value', 'note', 'rows', 'verdict', 'tone'],
              'properties': {'title': c, 'value': c, 'note': c, 'rows': {'type': 'array', 'minItems': 0, 'maxItems': 2, 'items': row},
                             'verdict': c, 'tone': {'type': 'string', 'enum': ['up', 'down', 'neutral']}}}
    point = {'type': 'object', 'additionalProperties': False, 'required': ['when', 'label'], 'properties': {'when': c, 'label': c}}
    stat = {'type': 'object', 'additionalProperties': False, 'required': ['label', 'value', 'note'],
            'properties': {'label': c, 'value': c, 'note': c}}
    theme = {'type': 'object', 'additionalProperties': False,
             'required': ['kind', 'title', 'subtitle', 'evidenceIds', 'columns', 'points', 'stats', 'bullets', 'readings'],
             'properties': {'kind': {'type': 'string', 'enum': list(THEME_KINDS)}, 'title': c, 'subtitle': c, 'evidenceIds': ids,
                            'columns': {'type': 'array', 'minItems': 0, 'maxItems': 2, 'items': column},
                            'points': {'type': 'array', 'minItems': 0, 'maxItems': 3, 'items': point},
                            'stats': {'type': 'array', 'minItems': 0, 'maxItems': 3, 'items': stat},
                            'bullets': {'type': 'array', 'minItems': 0, 'maxItems': 4, 'items': c},
                            'readings': {'type': 'array', 'minItems': 1, 'maxItems': 2, 'items': c}}}
    branch = {'type': 'object', 'additionalProperties': False, 'required': ['case', 'conditions', 'reading', 'evidenceIds'],
              'properties': {'case': {'type': 'string', 'enum': list(BRANCH_CASES)},
                             'conditions': {'type': 'array', 'minItems': 1, 'maxItems': 3, 'items': c}, 'reading': c, 'evidenceIds': ids}}
    # Dec 18 (batch: four companies had no branch): all three cases, every time
    readings = {'type': 'array', 'minItems': 0, 'maxItems': 2, 'items': c}
    cycle = {'type': 'object', 'additionalProperties': False, 'required': ['title', 'subtitle', 'readings', 'evidenceIds'],
             'properties': {'title': c, 'subtitle': c, 'readings': readings, 'evidenceIds': ids}}
    note = {'type': 'object', 'additionalProperties': False, 'required': ['key', 'note'],
            'properties': {'key': {'type': 'string', 'enum': list(CASH_KEYS)}, 'note': c}}
    cash = {'type': 'object', 'additionalProperties': False, 'required': ['subtitle', 'notes', 'readings', 'evidenceIds'],
            'properties': {'subtitle': c, 'notes': {'type': 'array', 'minItems': 0, 'maxItems': 3, 'items': note}, 'readings': readings,
                           'evidenceIds': ids}}
    mix = {'type': 'object', 'additionalProperties': False, 'required': ['readings', 'evidenceIds'],
           'properties': {'readings': readings, 'evidenceIds': ids}}
    return {'type': 'object', 'additionalProperties': False,
            'required': ['headline', 'bullets', 'evidenceIds', 'themes', 'mix', 'cycle', 'cash', 'branches'],
            'properties': {'headline': c, 'bullets': {'type': 'array', 'minItems': 2, 'maxItems': 3, 'items': c}, 'evidenceIds': ids,
                           'themes': {'type': 'array', 'minItems': 2, 'maxItems': 4, 'items': theme}, 'mix': mix, 'cycle': cycle, 'cash': cash,
                           'branches': {'type': 'array', 'minItems': 3, 'maxItems': 3, 'items': branch}}}


POLICY = """
The deep dive (`dive`, owner Dec 18; written in this same reply, shown as cards on the company page):
- headline: the conclusion in one short line, Japanese at most 20 characters, English at most 60, with no figures
  (e.g. 「売上とEPSは予想超え 伸びは加速」 / "Revenue and EPS beat the outlook; growth sped up").
- bullets: two or three short points under the headline. Never repeat a figure of the six numbers the page shows next to them (revenue,
  EPS, the next-quarter outlook range, operating cash flow, free cash flow, gross margin); a growth rate that explains them is fine.
- themes: two to four cards about what is specific to this company and quarter, each of one kind:
  compare2 (two columns compared: each with a title, a figure, a short note, up to two rows label/value and a one-phrase verdict),
  timeline (three dated points: when, label), stats3 (three figures: label, value, a short note), bullets (two to four short points;
  a compare2 or timeline card may carry up to three short points too). Use the patterns that fit what the evidence shows: when quarter lengths differ, say that the headline change
  looks slower but per week it is stronger; when one segment brings about half the increase, separate volume from price; when the same price
  rise means different things for two products, compare them in two columns; supply limits (new plants, tools, capital spending) as a
  timeline; prepayments, backlog or deposits as three figures; buyback authorizations and share count as what the cash is used for.
  Fill only the lists of the card's kind; leave the others empty. readings: one or two sentences below the card, each written as a
  condition (「〜なら〜と読める」「〜が増え始めたら〜側に傾くと読める」, "if ..., it reads as ..."), never a forecast or advice.
- mix: one or two readings under the chart of the revenue increase by segment (e.g. which segment grew by volume and which by price), only
  when the evidence says so; otherwise an empty list.
- cycle: the card that follows the cycle (growth slowing, capital expenditure to revenue, days of inventory; the service fills its rows
  from its own calculations): a title naming the year or phase, a subtitle, and one or two readings (e.g. 「設備投資の売上比が上がり始めたら供給が
  増える側へ傾くと読める」). Empty readings when the evidence gives nothing to read.
- cash: what the cash is used for (the service fills the figures: cash held, a buyback authorization, the dividend, cash flow): a subtitle,
  a short note for any of those figures (key + note, e.g. held → 「実質無借金 1,144億ドル」 when the evidence states it), and one reading.
- branches: all three, base (想定どおり), upside (上振れ), reassessment (見直し): one to three conditions each, stated with figures from the evidence that the
  next disclosure can confirm (e.g. 「在庫日数が115日を上回る」); a threshold is always a figure of the evidence (this quarter's value, the
  outlook, the previous value or a computed one), never a new number; and one reading of what that would mean (conditional, no forecast).
Words (Japanese): compare with the company's own outlook only as 「予想を3.4%上回る」 (against the midpoint of the range the company gave last
quarter, which the service computed); never write 「今回比」 or 「見通しの上限を…上回る」. A gross margin difference is 「予想を0.75P上回る」. Growth of the
next-quarter outlook is 「前期比 +6.9%」. Changes are written +0.8% / -0.8% (never ▲▼). 「過去最高」 only where the company's own text says record.
No line breaks, no 「。」 at the end of a headline or title, no text cut with 「…」. Do not mention the share price or market estimates (the page shows
those itself). Every figure must appear in an excerpt the part cites (evidenceIds); the service's calculations are in the excerpt that begins
"Computed by the service": copy those figures, never calculate."""


def _copy(item):
    return isinstance(item, dict) and isinstance(item.get('ja'), str) and isinstance(item.get('en'), str) and item['ja'].strip() != '' and item['en'].strip() != ''


def _texts(value):
    """Every {ja, en} text inside a part."""
    if isinstance(value, dict):
        if set(value) >= {'ja', 'en'} and isinstance(value.get('ja'), str):
            yield value
        for key, item in value.items():
            if key not in ('ja', 'en'):
                yield from _texts(item)
    elif isinstance(value, list):
        for item in value:
            yield from _texts(item)


def wording(text):
    """The site's words rules (INSTRUCTIONS 3) for one Japanese text: a code, or None."""
    if WORDING_BANNED.search(text):
        return 'banned-comparison-wording'
    if re.search(r'[▲▼]', text):
        return 'triangle-sign'
    if '…' in text or '\n' in text or '<br' in text.lower():
        return 'cut-or-break'
    return None


# A condition or reading written as a hypothesis (「〜なら」「〜たら」, every branch condition): its threshold may be any figure of the
# evidence (a computed value, this quarter's figure, the outlook, the previous figure), never an invented one, and its direction is a
# supposition, so the direction and negation matching against the source is not applied to it (factual sentences keep every check).
HYPOTHESIS_JA = re.compile(r'なら|たら|れば|場合|としたら|限り')


def hypothetical(item):
    return isinstance(item, dict) and isinstance(item.get('ja'), str) and bool(HYPOTHESIS_JA.search(item['ja']))


def check_part(part, quote, passes_text, subject, hypotheses=()):
    """Check every text of a part against the evidence it cites (`passes_text(item, quote, hypothesis)` raises ValueError: the deep
    analysis's own number, meaning, money-unit and Japanese-names checks; `hypothesis` for the texts in `hypotheses` (by identity) or
    written as a condition). Returns the reason a part fails, or None."""
    texts = list(_texts(part))
    if not texts:
        return 'empty'
    marked = {id(item) for item in hypotheses}
    for item in texts:
        code = wording(item['ja'])
        if code:
            return code
        try:
            passes_text(item, quote, id(item) in marked or hypothetical(item))
        except (ValueError, TypeError, KeyError, AttributeError) as exc:
            return str(exc)[:80] or type(exc).__name__
    return None


def readings_ok(readings):
    return bool(readings) and all(_copy(r) and READING_JA.search(r['ja']) and READING_EN.search(r['en']) for r in readings)


def bind(value, cite, passes_text, subject, shown_figures=(), diagnose=None):
    """The checked `dive` object, or None when nothing of it passed. `cite(evidenceIds)` gives the cited excerpts joined (None when
    none of the ids exists); `shown_figures`: the figures of the six numbers, which the bullets must not repeat."""
    if not isinstance(value, dict):
        return None

    def reject(kind, reason, item):
        if diagnose:
            diagnose('dive-' + kind, reason, item if isinstance(item, dict) else {}, None)

    quote = cite(value.get('evidenceIds'))
    out = {'headline': None, 'bullets': [], 'themes': [], 'mix': None, 'cycle': None, 'cash': None, 'branches': []}
    headline = value.get('headline')
    if _copy(headline) and quote is not None:
        if FIGURE.search(headline['ja'] + headline['en']) or len(headline['ja'].strip()) > HEADLINE_JA_MAX or len(headline['en'].strip()) > HEADLINE_EN_MAX \
                or headline['ja'].rstrip().endswith('。'):
            reject('headline', 'headline-shape', headline)
        else:
            reason = check_part(headline, quote, passes_text, subject)
            if reason:
                reject('headline', reason, headline)
            else:
                out['headline'] = {'ja': headline['ja'].strip(), 'en': headline['en'].strip()}
    for bullet in value.get('bullets') or []:
        if not _copy(bullet) or quote is None:
            continue
        repeated = [f for f in shown_figures if f and f in bullet['ja']]
        reason = 'repeats-tile-figure' if repeated else check_part(bullet, quote, passes_text, subject)
        if reason:
            reject('bullet', reason, bullet)
        elif len(out['bullets']) < 3:
            out['bullets'].append({'ja': bullet['ja'], 'en': bullet['en']})
    for theme in value.get('themes') or []:
        if not isinstance(theme, dict) or theme.get('kind') not in THEME_KINDS:
            continue
        cited = cite(theme.get('evidenceIds'))
        kind = theme['kind']
        shape = {'compare2': len(theme.get('columns') or []) == 2, 'timeline': len(theme.get('points') or []) == 3,
                 'stats3': 2 <= len(theme.get('stats') or []) <= 3, 'bullets': 2 <= len(theme.get('bullets') or []) <= 4}[kind]
        if cited is None or not shape or not _copy(theme.get('title')) or not readings_ok(theme.get('readings')):
            reject('theme', 'theme-shape', theme)
            continue
        kept = {'kind': kind, 'title': theme['title'], 'subtitle': theme.get('subtitle') if _copy(theme.get('subtitle')) else None,
                'columns': theme.get('columns') if kind == 'compare2' else [], 'points': theme.get('points') if kind == 'timeline' else [],
                'stats': theme.get('stats') if kind == 'stats3' else [], 'bullets': (theme.get('bullets') or [])[:4 if kind == 'bullets' else 3],
                'readings': theme['readings']}
        if any(t['ja'].rstrip().endswith('。') for t in (kept['title'],)):
            reject('theme', 'title-period', theme)
            continue
        reason = check_part({k: v for k, v in kept.items() if k != 'kind'}, cited, passes_text, subject)
        if reason:
            reject('theme', reason, theme)
            continue
        if len(out['themes']) < 4:
            out['themes'].append(kept)
    for key in ('mix', 'cycle', 'cash'):
        part = value.get(key)
        if not isinstance(part, dict):
            continue
        cited = cite(part.get('evidenceIds'))
        readings = [r for r in part.get('readings') or [] if _copy(r)][:2]
        kept = {'readings': readings}
        if key == 'cycle':
            kept.update(title=part.get('title') if _copy(part.get('title')) else None, subtitle=part.get('subtitle') if _copy(part.get('subtitle')) else None)
        if key == 'cash':
            kept.update(subtitle=part.get('subtitle') if _copy(part.get('subtitle')) else None,
                        notes=[n for n in part.get('notes') or [] if isinstance(n, dict) and n.get('key') in CASH_KEYS and _copy(n.get('note'))][:3])
        if cited is None or (readings and not readings_ok(readings)):
            reject(key, 'part-shape', part)
            continue
        if not any(kept.values()):
            continue  # nothing written for this card (no reading the evidence supports): not a rejection
        reason = check_part({k: v for k, v in kept.items() if v}, cited, passes_text, subject)
        if reason:
            reject(key, reason, part)
            continue
        out[key] = kept
    for branch in value.get('branches') or []:
        if not isinstance(branch, dict) or branch.get('case') not in BRANCH_CASES or any(b['case'] == branch['case'] for b in out['branches']):
            continue
        cited = cite(branch.get('evidenceIds'))
        conditions = [c for c in branch.get('conditions') or [] if _copy(c)][:3]
        if cited is None or not conditions or not _copy(branch.get('reading')):
            reject('branch', 'branch-shape', branch)
            continue
        reason = check_part({'conditions': conditions, 'reading': branch['reading']}, cited, passes_text, subject,
                            hypotheses=conditions + [branch['reading']])  # a branch is a supposition throughout
        if reason:
            reject('branch', reason, branch)
            continue
        out['branches'].append({'case': branch['case'], 'conditions': conditions, 'reading': branch['reading']})
    out['branches'].sort(key=lambda b: BRANCH_CASES.index(b['case']))
    if not any(out[k] for k in out):
        return None
    return out
