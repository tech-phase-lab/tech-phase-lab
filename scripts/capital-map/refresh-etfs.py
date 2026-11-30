"""資本マップ: refresh the ETF holdings (SPY, SMH, SOXX, XLK, XLF and ACWI) from the issuers' daily files.

Audit, Nov 30 (owner: the whole map on the latest filings, not only the 13Fs): the ETF lists were the Oct 8-9 imports. The parsing is
the reviewed import (import-reviewed.py for SPY/XLK/XLF/SOXX/SMH, import-acwi.py for ACWI) without its 13F part, so the 13F portfolios
(refresh-13f.py) are left exactly as they are. Cash, money-market lines and futures stay out; issuer weights are kept as published.

Usage: python3 scripts/capital-map/refresh-etfs.py DIR [--checked-on YYYY-MM-DD]
DIR holds the issuer files downloaded the same day, named SPY.xlsx, XLK.xlsx, XLF.xlsx, SOXX.csv, SMH.xlsx, ACWI.csv (see sources.json and
the ACWI source URL). Needs openpyxl.
"""
import argparse
import csv
import datetime as dt
import hashlib
import io
import json
from pathlib import Path
import re

import openpyxl

ROOT = Path(__file__).resolve().parents[2]
DATA = ROOT / 'lib/research'
ORDER = ['SPY', 'SMH', 'SOXX', 'XLK', 'XLF']
SUBTITLES = {'SPY': 'S&P 500', 'SMH': 'VanEck Semiconductor', 'SOXX': 'iShares Semiconductor', 'XLK': 'Technology', 'XLF': 'Financials'}
ACWI_URL = 'https://www.ishares.com/us/products/239600/ishares-msci-acwi-etf/latest-holdings.csv'


def num(value):
    return float(str(value).replace(',', '').replace('$', '').replace('%', '').strip())


def main():
    parser = argparse.ArgumentParser()
    parser.add_argument('directory')
    parser.add_argument('--checked-on', default=dt.date.today().isoformat())
    args = parser.parse_args()
    source_dir = Path(args.directory)
    urls = json.loads((ROOT / 'scripts/capital-map/sources.json').read_text())
    disclosures = json.loads((DATA / 'capital-map-disclosures.json').read_text())
    old = {p['name']: p for p in disclosures if p['kind'] == 'etf'}

    def source(file, url, count, total):
        raw = (source_dir / file).read_bytes()
        return dict(type='issuer', url=url, coverUrl=url, accession='', checkedOn=args.checked_on, entryCount=count,
                    totalValue=total, sha256=hashlib.sha256(raw).hexdigest())

    def etf(ticker, date, holdings, file, raw_count):
        assert holdings and len({h['securityId'] for h in holdings}) == len(holdings), ticker
        assert all(h['shares'] > 0 and 0 <= h['reportedWeight'] <= 100 for h in holdings), ticker
        assert 98 < sum(h['reportedWeight'] for h in holdings) <= 100.1, ticker
        return dict(id=ticker.lower() + '-etf', kind='etf', name=ticker, subtitle=SUBTITLES[ticker],
                    current=dict(id=ticker.lower() + '-' + date, asOf=date, publishedOn=date, complete=True,
                                 holdings=sorted(holdings, key=lambda h: -h['reportedWeight']),
                                 source=source(file, urls[file], raw_count, round(sum(h['value'] for h in holdings), 2))))

    # CUSIP -> ticker from the 13F portfolios and the SPDR files, as in the reviewed import.
    mapping = {h['securityId']: h['ticker'] for p in disclosures if p['kind'] != 'etf' for h in p['current']['holdings']
               if h['ticker'] and len(h['securityId']) == 9}
    etfs = {}
    for ticker in ('SPY', 'XLK', 'XLF'):
        file = ticker + '.xlsx'
        rows = list(openpyxl.load_workbook(source_dir / file, read_only=True, data_only=True).active.values)
        assert rows[1][1] == ticker and rows[4][:3] == ('Name', 'Ticker', 'Identifier'), file
        date = dt.datetime.strptime(rows[2][1], 'As of %d-%b-%Y').date().isoformat()
        entries = [r for r in rows[5:] if isinstance(r[4], (float, int))]
        holdings = []
        for r in entries:
            # Cash / money market is '-' and futures carry a contract month.
            if not r[1] or r[1] == '-' or re.search(r'\b(?:MAR|JUN|SEP|DEC)\d{2}\b', str(r[0])):
                continue
            symbol = r[1] if re.fullmatch(r'[A-Z][A-Z0-9.-]{0,14}', r[1]) else ''
            if symbol:
                mapping[r[2]] = symbol
            holdings.append(dict(securityId=r[2], ticker=symbol, name=r[0], instrument='stock', shares=r[6], value=0, reportedWeight=r[4]))
        etfs[ticker] = etf(ticker, date, holdings, file, len(entries))
    reverse = {v: k for k, v in mapping.items()}

    file = 'SOXX.csv'
    lines = (source_dir / file).read_text(encoding='utf-8-sig').splitlines()
    assert lines[0].startswith('iShares Semiconductor ETF'), file
    date = dt.datetime.strptime(next(csv.reader([lines[1]]))[1], '%b %d, %Y').date().isoformat()
    start = next(i for i, line in enumerate(lines) if line.startswith('Ticker,Name,'))
    entries = list(csv.DictReader(io.StringIO('\n'.join(lines[start:]))))
    holdings = [dict(securityId=reverse.get(r['Ticker'], 'ticker:' + r['Ticker']), ticker=r['Ticker'], name=r['Name'], instrument='stock',
                     shares=num(r['Quantity']), value=num(r['Market Value']), reportedWeight=num(r['Weight (%)']))
                for r in entries if r.get('Asset Class') == 'Equity']
    etfs['SOXX'] = etf('SOXX', date, holdings, file, len(entries))

    file = 'SMH.xlsx'
    rows = list(openpyxl.load_workbook(source_dir / file, read_only=True, data_only=True).active.values)
    date = dt.datetime.strptime(re.search(r'\d{2}/\d{2}/\d{4}', rows[0][0])[0], '%m/%d/%Y').date().isoformat()
    entries = [r for r in rows[3:] if isinstance(r[0], (int, float))]
    holdings = [dict(securityId=reverse.get(r[1], 'ticker:' + r[1]), ticker=r[1], name=r[2], instrument='stock', shares=num(r[4]),
                     value=num(r[6]), reportedWeight=num(r[8])) for r in entries if r[5] == 'Stock']
    etfs['SMH'] = etf('SMH', date, holdings, file, len(entries))

    for name, portfolio in etfs.items():
        print(name, old[name]['current']['asOf'], '->', portfolio['current']['asOf'], len(portfolio['current']['holdings']))
    disclosures = [p for p in disclosures if p['kind'] != 'etf'] + [etfs[name] for name in ORDER]
    (DATA / 'capital-map-disclosures.json').write_text(json.dumps(disclosures, ensure_ascii=False, indent=2) + '\n')

    # ACWI (import-acwi.py): US listings reuse the ETF security ids; other exchanges are namespaced (no ADR conflation).
    raw = (source_dir / 'ACWI.csv').read_bytes()
    text = raw.decode('utf-8-sig')
    assert text.splitlines()[0] == 'iShares MSCI ACWI ETF'
    as_of = dt.datetime.strptime(next(csv.reader([text.splitlines()[1]]))[1], '%b %d, %Y').date().isoformat()
    known = {h['ticker']: h['securityId'] for p in disclosures if p['kind'] == 'etf' for h in p['current']['holdings'] if h['ticker']}
    holdings = []
    for row in csv.DictReader(io.StringIO(text[text.index('Ticker,Name,'):])):
        if row.get('Asset Class') != 'Equity':
            continue
        ticker = row['Ticker']
        us_listing = row['Exchange'] in {'NYSE', 'NASDAQ'}
        if us_listing:
            ticker = ticker.replace(' ', '.')
        security = (known.get(ticker) if us_listing else None) or 'acwi:' + ':'.join([row['Exchange'], ticker, row['Name']])
        holdings.append(dict(securityId=security, ticker=ticker, name=row['Name'], instrument='stock', shares=num(row['Quantity']),
                             value=num(row['Market Value']), reportedWeight=num(row['Weight (%)'])))
    assert len({h['securityId'] for h in holdings}) == len(holdings)
    assert all(h['shares'] > 0 and h['value'] >= 0 and 0 <= h['reportedWeight'] <= 100 for h in holdings)
    assert 98 < sum(h['reportedWeight'] for h in holdings) <= 100.1
    acwi = dict(id='acwi-etf', kind='etf', name='ACWI', subtitle='MSCI All Country World', current=dict(
        id='acwi-' + as_of, asOf=as_of, publishedOn=as_of, complete=True, holdings=holdings,
        source=dict(type='issuer', url=ACWI_URL, coverUrl='https://www.ishares.com/us/products/239600/ishares-msci-acwi-etf',
                    accession='', checkedOn=args.checked_on, entryCount=len(holdings),
                    totalValue=round(sum(h['value'] for h in holdings), 2), sha256=hashlib.sha256(raw).hexdigest())))
    (DATA / 'capital-map-acwi.json').write_text(json.dumps(acwi, ensure_ascii=False, separators=(',', ':')) + '\n')
    print('ACWI ->', as_of, len(holdings), round(sum(h['reportedWeight'] for h in holdings), 2))


if __name__ == '__main__':
    main()
