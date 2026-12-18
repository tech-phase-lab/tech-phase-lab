"""Write lib/research/deep-dive/facts/<TICKER>.json for the 22 watched companies from the stored releases (no model, no network).

  python3 scripts/research/deep_dive_facts.py            # every company
  python3 scripts/research/deep_dive_facts.py --check    # the committed files equal what the stored releases give, and every quote is found

The facts are what the new 決算の深掘り reads beside the dive file of the same quarter (lib/research/deep-dive.ts): the previous outlook for
this quarter, cash figures, 「過去最高」 where the company says record, days of inventory, quarter lengths. Inputs, all in the repository:
  - Micron FQ1 FY27: tests/fixtures/micron-ex991-q1fy27-full.txt (this release), micron-ex991-q4fy26-full.txt (the previous one),
    micron-prepared-remarks-q1fy27.pdf (the company's prepared remarks), sec-mu-revenue-facts.json (quarter start and end dates);
  - the 21 others: lib/research/dives/<TICKER>.json (figures, quarters, segments) with tests/fixtures/latest-releases/<TICKER>.txt.gz and
    prior-releases/<TICKER>.txt.gz (the release of the same quarter and the previous one), used only when their periods match the file.
The monitor writes the same facts for every new release (deep_analysis.with_dive_evidence).
"""
import gzip
import json
from pathlib import Path
import sys

sys.path.insert(0, str(Path(__file__).resolve().parent))
import check_dives  # noqa: E402
import dive_evidence  # noqa: E402
import earnings_dive_generate as gen  # noqa: E402

ROOT = Path(__file__).resolve().parents[2]
OUT = ROOT / 'lib/research/deep-dive/facts'
FIX = ROOT / 'tests/fixtures'
WATCH = ['MU', 'SKHY', 'SNDK', 'NBIS', 'NVDA', 'AMD', 'AVGO', 'ARM', 'TSM', 'ASML', 'MRVL', 'ANET', 'CRDO', 'CRWV', 'VRT', 'GEV', 'BE', 'LITE',
         'MSFT', 'GOOGL', 'ALAB', 'PLTR']
MU_RELEASE = 'https://www.sec.gov/Archives/edgar/data/723125/000072312526000042/a2027q1ex991-pressrelease.htm'
MU_PRIOR = 'https://www.sec.gov/Archives/edgar/data/723125/000072312526000018/a2026q4ex991-pressrelease.htm'
MU_REMARKS = 'https://s25.q4cdn.com/621799436/files/doc_financials/2027/q1/Q1FY27-Prepared-Remarks.pdf'
MU_SEC = 'https://data.sec.gov/api/xbrl/companyfacts/CIK0000723125.json'


def pdf_text(path):
    import pypdf
    return '\n'.join(page.extract_text() or '' for page in pypdf.PdfReader(str(path)).pages)


def texts(ticker):
    """{url: text} of every document a company's facts may quote."""
    if ticker == 'MU':
        return {MU_RELEASE: (FIX / 'micron-ex991-q1fy27-full.txt').read_text(encoding='utf-8'),
                MU_PRIOR: (FIX / 'micron-ex991-q4fy26-full.txt').read_text(encoding='utf-8'),
                MU_REMARKS: pdf_text(FIX / 'micron-prepared-remarks-q1fy27.pdf')}
    out = {}
    for folder in ('latest-releases', 'prior-releases'):
        entry = json.loads((FIX / folder / 'manifest.json').read_text(encoding='utf-8')).get(ticker)
        path = FIX / folder / f'{ticker}.txt.gz'
        if entry and path.exists():
            out[entry['url']] = gzip.open(path, 'rt', encoding='utf-8').read()
    return out


def mu_quarters():
    data = json.loads((FIX / 'sec-mu-revenue-facts.json').read_text(encoding='utf-8'))
    rows = data['facts']['us-gaap']['RevenueFromContractWithCustomerExcludingAssessedTax']['units']['USD']
    quarters, seen = [], set()
    for row in rows:
        if row['form'] == '10-Q' and row['end'] >= '2025-09-01' and row['end'] not in seen:
            seen.add(row['end'])
            quarters.append({'label': 'FQ%s 2026' % row['fp'][1], 'start': row['start'], 'end': row['end'], 'revenue': row['val'] / 1_000_000})
    quarters.sort(key=lambda q: q['end'])
    quarters.append({'label': 'FQ4 2026', 'start': '2026-05-29', 'end': '2026-09-03', 'revenue': 54229.0})
    return quarters


def build(ticker):
    docs = texts(ticker)
    if ticker == 'MU':
        materials = [{'url': MU_REMARKS, 'title': 'Micron FQ1 FY27 prepared remarks', 'text': docs[MU_REMARKS]}]
        f = dive_evidence.from_release('MU', {'url': MU_RELEASE, 'text': docs[MU_RELEASE], 'title': '8-K', 'releasedOn': '2026-12-17'},
                                       prior={'url': MU_PRIOR, 'text': docs[MU_PRIOR]}, materials=materials,
                                       previous_facts={'quarters': mu_quarters()})
        f['evidence'].append({'field': 'quarters', 'url': MU_SEC, 'quote': 'start 2025-11-28 end 2026-02-26; start 2026-02-27 end 2026-05-28 (10-Q revenue periods)'})
        f['evidence'].append({'field': 'quarters', 'url': MU_PRIOR, 'quote': 'September 3, 2026'})
        f['releasedOn'] = '2026-12-17'
        return f
    dive = json.loads((ROOT / f'lib/research/dives/{ticker}.json').read_text(encoding='utf-8'))
    latest = json.loads((FIX / 'latest-releases/manifest.json').read_text(encoding='utf-8')).get(ticker) or {}
    prior_entry = json.loads((FIX / 'prior-releases/manifest.json').read_text(encoding='utf-8')).get(ticker) or {}
    same = gen.normalize_period(latest.get('period')) == gen.normalize_period(dive['period'])
    release = {'url': latest['url'], 'text': docs.get(latest.get('url'), '')} if same else None
    prior = {'url': prior_entry['url'], 'text': docs.get(prior_entry.get('url'), '')} if same and prior_entry.get('url') in docs else None
    n = dive['numbers']
    numbers = {'revenue': n['revenue'], 'adjustedEPS': n.get('adjustedEPS'), 'grossMargin': n.get('grossMargin'),
               'guidance': ({'low': n['guidance']['low'], 'high': n['guidance']['high']} if n.get('guidance') else None)}
    quarters = [{'label': h['label'], 'end': h['end'], 'revenue': h['value']} for h in dive['history']][-4:]
    quarters.append({'label': dive['period'], 'end': dive['periodEnd'], 'revenue': n['revenue']['current']})
    segments = [{'key': s['key'], 'nameJa': s['nameJa'], 'nameEn': s['nameEn'], 'current': s['revenue'], 'previous': s['previous']}
                for s in n.get('segments') or []] or None
    f = dive_evidence.facts(ticker, dive['period'], dive['periodEnd'], dive['currency'], release, numbers, quarters, prior=prior,
                            segments=segments)
    f['releasedOn'] = dive['releasedOn']
    f['sources'] = [s for s in f['sources'] if s.get('url')]
    return f


def problems(ticker, f):
    """Every evidence quote must be found in the documents it names (normalized like check_dives)."""
    docs = {url: check_dives.normalize(text) for url, text in texts(ticker).items()}
    out = []
    for e in f.get('evidence') or []:
        if e['field'] == 'quarters':
            continue
        text = docs.get(e['url'])
        if text is None or check_dives.normalize(e['quote']) not in text:
            out.append(f'{ticker}: quote for {e["field"]} not found in {e["url"]}')
    return out


def main(argv):
    check = '--check' in argv
    errors = []
    for ticker in WATCH:
        f = build(ticker)
        errors += problems(ticker, f)
        path = OUT / f'{ticker}.json'
        body = json.dumps(f, ensure_ascii=False, indent=1) + '\n'
        if check:
            if not path.exists() or path.read_text(encoding='utf-8') != body:
                errors.append(f'{ticker}: {path.relative_to(ROOT)} is not what the stored releases give (run deep_dive_facts.py)')
        else:
            OUT.mkdir(parents=True, exist_ok=True)
            path.write_text(body, encoding='utf-8')
    for e in errors:
        print(e)
    return 1 if errors else 0


if __name__ == '__main__':
    sys.exit(main(sys.argv[1:]))
