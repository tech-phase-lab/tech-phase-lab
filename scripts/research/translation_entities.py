"""Names and terms every translation keeps (owner, Dec 13: 「誤翻訳はマジで気をつけて…クレームは絶対にさけなきゃいけない」).

The audits found wrong names and terms in published Japanese: Barclays as バンク・オブ・アメリカ (P01), Fei-Fei Li as 費飛 (P23),
"CPA brief" as CPAブリーフ (F02), Treasuries as 財務省債 (F03) and 3四半期 for 第3四半期. The list lives in
lib/research/translation-glossary.json (shared with the RESOLUTE translators, lib/research/translation-entities.ts) together with
the company spellings (japanese_names.NAMES) and the people (japanese_names.PEOPLE).

issues(ja, en, kept=False) returns what is wrong with a Japanese text ``ja`` for its English ``en`` (either may be the source):
  ('wrong', key, name)    a listed name written in one text whose entity the other text does not name (Bank of America for Barclays);
  ('bad', key, text)      a listed wrong rendering (費飛, 財務省債, CPAブリーフ, 3四半期);
  ('missing', key, name)  with ``kept`` (a headline or a full translation): a listed entity the other text names, missing here.
prompt_line() is the do / don't list every translation prompt carries. validate(...) raises ValueError('changed-names') with the
entity in factual_validation.LAST_NAME_REJECTION (the retry names it) and logs TRANSLATION_ENTITY_MISMATCH.
"""
import json
import re
import sys
from pathlib import Path

_GLOSSARY = None
KATAKANA = r'ァ-ヿ'


def _paths():
    here = Path(__file__).resolve().parent
    return [here.parent.parent / 'lib' / 'research' / 'translation-glossary.json', Path('/app/lib/research/translation-glossary.json')]


def glossary():
    """The shared list, with japanese_names' companies and people added (one entry per entity)."""
    global _GLOSSARY
    if _GLOSSARY is not None:
        return _GLOSSARY
    data = {'entities': [], 'glossary': []}
    for path in _paths():
        try:
            data = json.loads(path.read_text(encoding='utf-8'))
            break
        except (OSError, ValueError):
            continue
    entities = [dict(e) for e in data.get('entities', [])]
    known = {n.lower() for e in entities for n in e.get('en', [])}
    try:
        import japanese_names
        # The company spellings (japanese_names.NAMES) keep their own check (factual_validation.validate_names); the people join here.
        for english, (spelling, variants) in japanese_names.PEOPLE.items():
            if english.lower() not in known:
                entities.append({'key': english.lower(), 'en': [english], 'ja': [spelling], 'bad': list(variants)})
    except Exception:
        pass
    _GLOSSARY = {'entities': entities, 'glossary': list(data.get('glossary', []))}
    return _GLOSSARY


def _latin(name, text):
    """``name`` as a whole word in ``text`` (case kept: a company name, a person, an acronym)."""
    return re.search(r'(?<![A-Za-z0-9])' + re.escape(name) + r'(?![A-Za-z0-9])', text) is not None


def _kana(name, text):
    """A Japanese spelling as a whole katakana word (バンカメ not inside a longer katakana word)."""
    if re.search(r'[' + KATAKANA + r']', name[:1]):
        return re.search(r'(?<![' + KATAKANA + r'])' + re.escape(name) + r'(?![' + KATAKANA + r'])', text) is not None
    return name in text


def _surnames(entity):
    """A person's surname alone counts as naming them (「フアン氏」 for Jensen Huang): the part after the last ・."""
    return [n.rsplit('・', 1)[1] for n in entity.get('ja', []) if '・' in n and len(n.rsplit('・', 1)[1]) >= 2]


def _named(entity, text):
    return (any(_latin(n, text) for n in entity.get('en', [])) or any(_kana(n, text) for n in entity.get('ja', []))
            or any(_kana(n, text) for n in _surnames(entity)))


def _ja_named(entity, text):
    """Named by a Japanese spelling (not by the Latin name, which the other checks compare)."""
    return any(_kana(n, text) for n in entity.get('ja', []) if re.search(r'[^\x00-\x7f]', n))


def issues(ja, en, kept=False):
    ja = ja if isinstance(ja, str) else ''
    en = en if isinstance(en, str) else ''
    out = []
    g = glossary()
    for e in g['entities']:
        for b in e.get('bad', []):
            if b and b in ja:
                out.append(('bad', e['key'], b))
        if _ja_named(e, ja) and not _named(e, en):
            out.append(('wrong', e['key'], next(n for n in e['ja'] if _kana(n, ja))))
        elif kept and _named(e, en) and not _named(e, ja):
            out.append(('missing', e['key'], next(n for n in e['en'] if _latin(n, en)) if any(_latin(n, en) for n in e['en']) else e['en'][0]))
    for t in g['glossary']:
        for b in t.get('bad', []):
            if b and b in ja:
                out.append(('bad', t['key'], b))
        pattern = t.get('badPattern')
        if pattern:
            m = re.search(pattern, ja)
            if m:
                out.append(('bad', t['key'], m.group(0)))
    return out


def _entry(key):
    g = glossary()
    return next((e for e in g['entities'] + g['glossary'] if e.get('key') == key), None)


def fix_hint(found):
    """One short hint per issue for the retry: Barclays=バークレイズ, not 費飛 but フェイフェイ・リー."""
    hints = []
    for kind, key, text in found:
        e = _entry(key) or {}
        good = (e.get('ja') or [''])[0]
        if key == 'quarter' and kind == 'bad':
            good = '第' + text.lstrip('第')
        if kind == 'missing':
            hints.append(f'{text}={good}' if good else text)
        elif kind == 'wrong':
            hints.append(f'not {text}')
        else:
            hints.append(f'{text}>{good}' if good else f'not {text}')
    return '; '.join(hints)


def prompt_line():
    """The do / don't list for a translation prompt (owner, Dec 13): the audited names and terms, explicitly."""
    g = glossary()
    names = []
    for e in g['entities']:
        if not e.get('ja') or e['ja'][0] == e['en'][0] or not (e.get('bad') or e.get('audit')):
            continue
        bad = f" (never {' / '.join(e['bad'])})" if e.get('bad') else ''
        names.append(f"{e['en'][0]} = {e['ja'][0]}{bad}")
    terms = [t['prompt'] + (f" (never {' / '.join(t['bad'])})" if t.get('bad') else '') for t in g['glossary'] if t.get('prompt')]
    return (' NAMES AND TERMS (a wrong name is the worst error: never swap one company, bank or person for another, never write a'
            ' person in kanji from a romanised name, keep every company, bank, person and institution the source names): '
            + '; '.join(names) + '; Bank of America = バンク・オブ・アメリカ. TERMS: ' + '; '.join(terms)
            + '. Examples of past mistakes: Barclays is never バンク・オブ・アメリカ; Fei-Fei Li is フェイフェイ・リー, never 費飛;'
            ' a CPA is 公認会計士, never CPAブリーフ; Treasuries are 米国債, never 財務省債; Q3 is 第3四半期, never 3四半期.')


def log_mismatch(found, lane, attempt=None):
    """TRANSLATION_ENTITY_MISMATCH: kinds and entity keys only (no copy)."""
    try:
        print(json.dumps({'event': 'TRANSLATION_ENTITY_MISMATCH', 'lane': lane, 'issues': [[k, key] for k, key, _ in found][:6],
                          **({'attempt': attempt} if attempt is not None else {})}), file=sys.stdout, flush=True)
    except Exception:
        pass


def validate(ja, en, kept=False, lane='translation'):
    """Raises ValueError('changed-names') when ``issues`` finds anything; the hint goes to factual_validation.LAST_NAME_REJECTION."""
    found = issues(ja, en, kept=kept)
    if not found:
        return
    try:
        import factual_validation
        factual_validation.LAST_NAME_REJECTION[0] = fix_hint(found)[:40]
    except Exception:
        pass
    log_mismatch(found, lane)
    raise ValueError('changed-names')
