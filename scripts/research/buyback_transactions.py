"""Japanese notes for an issuer's routine share-buyback transaction reports, written from the table itself (no model call).

Dec 1: ASML publishes "ASML reports transactions under its current share buyback program" every week (a regular update required by
the EU Market Abuse Regulation): one line per trading day with the shares repurchased, the weighted average price and the value. The
model-written note could not pass the checks for this kind of release. A buyback item has to keep every executed amount of the excerpt it
cites (buyback_news.roles), and the excerpt holds the whole table: up to fifteen amounts. Any fact about one day was therefore rejected
(unsupported-number or changed-buyback-amount-role), eight paid attempts each week. The 11/30 report stayed headline-only for days,
and its overdue commentary kept the operator incident publication:official-research open from 11/29.

Here each day's line becomes one fact that cites exactly that line, and the title and summary cite the report's own opening sentence.
The note still goes through official_research.validate, the same checks as a model-written note. When the release does not have that
exact shape, nothing is returned and the ordinary model path runs.
"""
import re

MONTHS = ('Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec')
TITLE = re.compile(r'\breports transactions under (?:its|the) (?:current )?share buyback program', re.I)
OPENING = re.compile(r"[^.\n]*\breports the following transactions, conducted under [^.\n]*share buyback program\.", re.I)
# "23-Nov-26 80,000 €1,231.06 €98,485,160", cells separated by any whitespace (a table may be extracted one cell per line).
ROW = re.compile(r'(?<![\w-])(?P<day>\d{1,2})-(?P<month>' + '|'.join(MONTHS) + r')-(?P<year>\d{2})\s+'
                 r'(?P<shares>\d{1,3}(?:,\d{3})*)\s+€\s?(?P<price>\d{1,3}(?:,\d{3})*\.\d{2})\s+€\s?(?P<value>\d{1,3}(?:,\d{3})+)(?![\d,.])')
PURPOSE = {'ja': '会社が示した狙いは、元の発表文でご確認ください。',
           'en': "See the original release for the company's stated purpose."}
COMPANY_JA = {'ASML': 'ASML'}


def note(row):
    """The note for a routine buyback transaction report, or None when the release is anything else."""
    title, body = row.get('title') or '', row.get('body') or ''
    company = COMPANY_JA.get(row.get('ticker') or '')
    if not company or not TITLE.search(title):
        return None
    opening = OPENING.search(body)
    rows = list(ROW.finditer(body))
    if not opening or not 3 <= len(rows) <= 5:
        return None
    first, last = rows[0], rows[-1]
    span_ja = '%d月%s日〜%d月%s日' % (MONTHS.index(first['month']) + 1, first['day'], MONTHS.index(last['month']) + 1, last['day'])
    span_en = '%s %s to %s %s' % (first['month'], first['day'], last['month'], last['day'])
    quote = opening[0].strip()
    facts = []
    for match in rows:
        month = MONTHS.index(match['month']) + 1
        facts.append({
            'ja': '%d月%s日に自社株%s株を買い戻した（加重平均価格€%s、取得金額€%s）' % (
                month, match['day'], match['shares'], match['price'], match['value']),
            'en': 'On %s %s, %s repurchased %s shares at a weighted average price of €%s, worth €%s' % (
                match['month'], match['day'], company, match['shares'], match['price'], match['value']),
            'evidenceQuote': match[0]})
    return {
        'title': {'ja': '%s、自社株買いの取得実績を報告（%s）' % (company, span_ja),
                  'en': '%s reports the shares it repurchased under its buyback program (%s)' % (company, span_en), 'evidenceQuote': body[opening.start():last.end()].strip()},
        'summary': {'ja': '%sは、現行の自社株買いプログラムのもとで行った取引の内訳を開示した' % company,
                    'en': '%s disclosed the transactions conducted under its current share buyback program' % company,
                    'evidenceQuote': quote},
        'facts': facts,
        'purpose': {**PURPOSE, 'evidenceQuote': quote},
    }


def checked(row, validate):
    """The note after the same checks as a model-written one, or None (the model path runs as before)."""
    candidate = note(row)
    if candidate is None:
        return None
    try:
        return validate(candidate, row['body'], row['title'])
    except ValueError:
        return None
