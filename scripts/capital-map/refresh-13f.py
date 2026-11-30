"""資本マップ: move every 13F portfolio to its newest quarter filed on SEC EDGAR (the quarterly update).

Production audit, Nov 30: the holdings were still 2026-06-30 although the 2026-09-30 13F-HRs were filed by Nov 16. There was no update
job: the earlier import scripts only convert files someone downloaded by hand (docs/CAPITAL-MAP.md, 「定期更新（未実装）」).

For each 13F portfolio in lib/research/capital-map-{disclosures,corporate,additional-managers,additional-corporate}.json (the filer's
CIK comes from its stored SEC URLs):
1. SEC submissions API: the newest report period with a 13F-HR, and the period before it.
2. Per period, the filing to show: the latest 13F-HR/A of type RESTATEMENT when there is one, else the original 13F-HR together with any
   NEW HOLDINGS amendments (each checked against its own cover). Never a guessed filing.
3. Cover and information table from the filing's own folder; the same checks as the earlier importers (report period, form,
   amendment type, row count and value total against the cover; SH/PRN, puts and calls), rows summed per CUSIP + instrument.
4. The quarter shown so far becomes the comparison (`previous`, or capital-map-history.json for the first two files); a snapshot whose
   filing has not changed is kept exactly as stored. Tickers reuse only unambiguous CUSIP mappings already in the map.

ETF snapshots (issuer files) are not touched. A portfolio whose newest quarter is not filed yet stays as it is.

Usage:
  RESEARCH_USER_AGENT="Name contact@domain" python3 scripts/capital-map/refresh-13f.py [--cache DIR] [--checked-on YYYY-MM-DD] [--dry-run]
SEC requires a User-Agent with a contact address; requests stay under 8 a second. Downloads are kept in --cache (re-runs read them).
"""
import argparse
import datetime as dt
import hashlib
import json
import os
from pathlib import Path
import re
import sys
import time
import urllib.request
import xml.etree.ElementTree as ET

ROOT = Path(__file__).resolve().parents[2]
DATA = ROOT / 'lib/research'
# Files whose portfolios carry `previous` themselves; the other two keep it in capital-map-history.json.
INLINE = ('capital-map-additional-managers.json', 'capital-map-additional-corporate.json')
HISTORY_FILES = ('capital-map-disclosures.json', 'capital-map-corporate.json')
CIK_URL = re.compile(r'^https://www\.sec\.gov/Archives/edgar/data/0*(\d+)/')


class Sec:
    def __init__(self, agent, cache):
        if not re.search(r'[\w.+-]+@[\w-]+\.[\w.-]+', agent or ''):
            raise SystemExit('RESEARCH_USER_AGENT must name a contact e-mail address (SEC fair-access rule)')
        self.agent, self.cache, self.last = agent, Path(cache), 0.0
        self.cache.mkdir(parents=True, exist_ok=True)

    def get(self, url, name):
        path = self.cache / name
        if path.exists():
            return path.read_bytes()
        wait = 0.15 - (time.monotonic() - self.last)
        if wait > 0:
            time.sleep(wait)
        request = urllib.request.Request(url, headers={'User-Agent': self.agent})
        for attempt in range(3):
            try:
                with urllib.request.urlopen(request, timeout=60) as response:
                    body = response.read()
                break
            except OSError:
                if attempt == 2:
                    raise
                time.sleep(2 * (attempt + 1))
        self.last = time.monotonic()
        path.write_bytes(body)
        return body


def quarter_label(date):
    return f'{date[:4]} Q{(int(date[5:7]) - 1) // 3 + 1}'


def filings(sec, cik):
    data = json.loads(sec.get(f'https://data.sec.gov/submissions/CIK{cik:010d}.json', f'submissions-{cik}.json'))
    recent = data['filings']['recent']
    out = [dict(form=recent['form'][i], reportDate=recent['reportDate'][i], filingDate=recent['filingDate'][i],
                accessionNumber=recent['accessionNumber'][i]) for i in range(len(recent['form']))
           if recent['form'][i] in ('13F-HR', '13F-HR/A')]
    return data['name'], out


def documents(sec, cik, accession):
    """The filing's cover (primary_doc.xml) and information table, from the filing folder's own listing."""
    folder = f'https://www.sec.gov/Archives/edgar/data/{cik}/{accession.replace("-", "")}/'
    listing = json.loads(sec.get(folder + 'index.json', f'{accession}-index.json'))
    names = [item['name'] for item in listing['directory']['item']]
    tables = [name for name in names if name.lower().endswith('.xml') and name.lower() != 'primary_doc.xml']
    if 'primary_doc.xml' not in names or len(tables) != 1:
        raise ValueError(f'{accession}: cover/table not found ({names})')
    cover_url, table_url = folder + 'primary_doc.xml', folder + tables[0]
    return (cover_url, sec.get(cover_url, f'{accession}-cover.xml'), table_url, sec.get(table_url, f'{accession}-table.xml'))


def parse_report(filing, cover_raw, table_raw, mapping, period):
    """Rows of one filing, checked against its own cover (the checks of import-additional-managers.py)."""
    cover = ET.fromstring(cover_raw)
    rows = ET.fromstring(table_raw).findall('{*}infoTable')
    count = int(cover.findtext('.//{*}tableEntryTotal') or 0)
    total = int(cover.findtext('.//{*}tableValueTotal') or 0)
    report = dt.datetime.strptime(cover.findtext('.//{*}reportCalendarOrQuarter'), '%m-%d-%Y').date().isoformat()
    if report != period or cover.findtext('.//{*}submissionType') != filing['form']:
        raise ValueError(f'{filing["accessionNumber"]}: cover period/form mismatch')
    amendment = (cover.findtext('.//{*}amendmentType') or '').strip().upper() if filing['form'] == '13F-HR/A' else ''
    if len(rows) != count or sum(int(r.findtext('{*}value')) for r in rows) != total:
        raise ValueError(f'{filing["accessionNumber"]}: rows {len(rows)}/{count} or value total do not match the cover')
    positions = []
    for row in rows:
        cusip = row.findtext('{*}cusip').strip().upper()
        instrument = (row.findtext('{*}putCall') or 'stock').strip().lower()
        shares, value = int(row.findtext('.//{*}sshPrnamt')), int(row.findtext('{*}value'))
        unit = row.findtext('.//{*}sshPrnamtType').strip()
        if shares < 0 or value < 0 or instrument not in ('stock', 'put', 'call') or unit not in ('SH', 'PRN'):
            raise ValueError(f'{filing["accessionNumber"]}: unexpected row {cusip}')
        if unit == 'PRN':
            if instrument != 'stock':
                raise ValueError(f'{filing["accessionNumber"]}: PRN option {cusip}')
            instrument = 'bond'
        # An explicit zero-value placeholder row (Thiel, Q1) is not a position.
        if cusip == '000000000' and shares == value == 0:
            continue
        positions.append(dict(securityId=cusip, ticker=mapping.get(cusip, ''), name=row.findtext('{*}nameOfIssuer').strip(),
                              shareClass=row.findtext('{*}titleOfClass').strip(), instrument=instrument, shares=shares, value=value))
    return dict(count=count, total=total, amendment=amendment, positions=positions)


def choose(candidates):
    """The filings that make up a period: the newest RESTATEMENT, else the newest original and the NEW HOLDINGS amendments after it."""
    restated = [f for f in candidates if f['form'] == '13F-HR/A' and f.get('amendment') == 'RESTATEMENT']
    if restated:
        return [max(restated, key=lambda f: (f['filingDate'], f['accessionNumber']))]
    originals = [f for f in candidates if f['form'] == '13F-HR']
    if not originals:
        return []
    original = max(originals, key=lambda f: (f['filingDate'], f['accessionNumber']))
    added = [f for f in candidates if f['form'] == '13F-HR/A' and f.get('amendment') == 'NEW HOLDINGS'
             and f['filingDate'] >= original['filingDate']]
    return [original, *sorted(added, key=lambda f: (f['filingDate'], f['accessionNumber']))]


def snapshot(key, period, parts, template, checked_on):
    grouped = {}
    for part in parts:
        for row in part['report']['positions']:
            position = grouped.setdefault((row['securityId'], row['instrument']), {**row, 'shares': 0, 'value': 0})
            position['shares'] += row['shares']
            position['value'] += row['value']
    holdings = sorted(grouped.values(), key=lambda h: (-h['value'], h['securityId'], h['instrument']))
    if template['holdings'] and 'outstandingShares' in template['holdings'][0]:
        holdings = [{**h, 'outstandingShares': None} for h in holdings]
    main = parts[0]
    accession = main['filing']['accessionNumber']
    dashed = bool(re.search(r'-\d{10}-\d{2}-\d{6}$', template['id']))
    source = {**({'type': '13f'} if 'type' in template['source'] else {}), 'url': main['table_url'], 'coverUrl': main['cover_url'],
              'accession': accession.replace('-', ''), 'checkedOn': checked_on,
              'entryCount': sum(p['report']['count'] for p in parts), 'totalValue': sum(p['report']['total'] for p in parts),
              'sha256': hashlib.sha256(main['table_raw']).hexdigest()}
    if len(parts) > 1:  # NEW HOLDINGS amendments: their accessions and hashes, beside the original's
        source['amendments'] = [{'accession': p['filing']['accessionNumber'].replace('-', ''), 'url': p['table_url'],
                                 'sha256': hashlib.sha256(p['table_raw']).hexdigest()} for p in parts[1:]]
    if sum(h['value'] for h in holdings) != source['totalValue']:
        raise ValueError(f'{key}: holdings do not sum to the cover totals')
    return dict(id=f'{key}-{accession if dashed else accession.replace("-", "")}', asOf=period,
                publishedOn=main['filing']['filingDate'], complete=True, source=source, holdings=holdings)


def mapping_from(files):
    symbols = {}
    def collect(value):
        if isinstance(value, list):
            for item in value:
                collect(item)
        elif isinstance(value, dict):
            if value.get('securityId') and value.get('ticker'):
                symbols.setdefault(value['securityId'], set()).add(value['ticker'])
            for item in value.values():
                if isinstance(item, (list, dict)):
                    collect(item)
    for value in files:
        collect(value)
    return {cusip: next(iter(tickers)) for cusip, tickers in symbols.items() if len(tickers) == 1}


def same_filing(stored, parts):
    return bool(stored) and stored['source']['accession'] == parts[0]['filing']['accessionNumber'].replace('-', '') \
        and len(stored['source'].get('amendments', [])) == len(parts) - 1


def main():
    parser = argparse.ArgumentParser(description=__doc__.split('\n')[0])
    parser.add_argument('--cache', default=str(ROOT / '.research-private/sec-13f'))
    parser.add_argument('--checked-on', default=dt.date.today().isoformat())
    parser.add_argument('--dry-run', action='store_true')
    args = parser.parse_args()
    sec = Sec(os.environ.get('RESEARCH_USER_AGENT', ''), args.cache)
    files = {name: json.loads((DATA / name).read_text()) for name in (*HISTORY_FILES, *INLINE)}
    history = json.loads((DATA / 'capital-map-history.json').read_text())
    mapping = mapping_from([*files.values(), history, json.loads((DATA / 'capital-map-acwi.json').read_text())])
    changed = []
    for name, portfolios in files.items():
        for portfolio in portfolios:
            current = portfolio['current']
            if current['source'].get('type', '13f') != '13f' or portfolio['kind'] == 'etf':
                continue
            cik = int(CIK_URL.match(current['source']['coverUrl']).group(1))
            key = portfolio['id'].removesuffix('-13f')
            _, found = filings(sec, cik)
            periods = sorted({f['reportDate'] for f in found if f['form'] == '13F-HR'}, reverse=True)
            if not periods or periods[0] <= current['asOf']:
                print(f'{portfolio["id"]}: newest filed quarter is still {current["asOf"]}')
                continue
            stored_previous = portfolio.get('previous') if name in INLINE else history.get(portfolio['id'])
            chosen = {}
            for period in periods[:2]:
                candidates = [dict(f) for f in found if f['reportDate'] == period]
                for filing in candidates:
                    if filing['form'] == '13F-HR/A':
                        cover_url, cover_raw, _, _ = documents(sec, cik, filing['accessionNumber'])
                        filing['amendment'] = (ET.fromstring(cover_raw).findtext('.//{*}amendmentType') or '').strip().upper()
                parts = []
                for filing in choose(candidates):
                    cover_url, cover_raw, table_url, table_raw = documents(sec, cik, filing['accessionNumber'])
                    parts.append(dict(filing=filing, cover_url=cover_url, table_url=table_url, table_raw=table_raw,
                                      report=parse_report(filing, cover_raw, table_raw, mapping, period)))
                chosen[period] = parts
            new_period, old_period = periods[0], periods[1]
            new = snapshot(key, new_period, chosen[new_period], current, args.checked_on)
            # The comparison: the stored snapshot when it is that quarter's chosen filing, else rebuilt from SEC (e.g. a later restatement).
            if current['asOf'] == old_period and same_filing(current, chosen[old_period]):
                previous = current
            elif stored_previous and stored_previous['asOf'] == old_period and same_filing(stored_previous, chosen[old_period]):
                previous = stored_previous
            else:
                previous = snapshot(key, old_period, chosen[old_period], current, args.checked_on)
            portfolio['current'] = new
            if name in INLINE:
                portfolio['previous'] = previous
            else:
                history[portfolio['id']] = previous
            if re.search(r'\d{4} Q[1-4]$', portfolio.get('subtitle', '')):
                portfolio['subtitle'] = re.sub(r'\d{4} Q[1-4]$', quarter_label(new_period), portfolio['subtitle'])
            changed.append(portfolio['id'])
            print(f'{portfolio["id"]}: {current["asOf"]} -> {new_period} ({new["source"]["accession"]}, {len(new["holdings"])} positions, '
                  f'${new["source"]["totalValue"]:,}); previous {previous["asOf"]} {previous["source"]["accession"]}')
    if args.dry_run or not changed:
        print(f'{len(changed)} portfolios to update' + (' (dry run)' if args.dry_run else ''))
        return
    for name, portfolios in files.items():
        compact = name in INLINE
        (DATA / name).write_text(json.dumps(portfolios, ensure_ascii=False, **({'separators': (',', ':')} if compact else {'indent': 2})) + '\n')
    (DATA / 'capital-map-history.json').write_text(json.dumps(history, ensure_ascii=False, indent=2) + '\n')
    print(f'{len(changed)} portfolios updated')


if __name__ == '__main__':
    sys.exit(main())
