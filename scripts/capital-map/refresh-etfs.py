"""資本マップ: refresh the ETF holdings (SPY, QQQ, SMH, SOXX, XLK, XLF and ACWI) from the issuers' daily files.

Audit, Nov 30 (owner: the whole map on the latest filings, not only the 13Fs): the ETF lists were the Oct 8-9 imports. The parsing is
the reviewed import (import-reviewed.py for SPY/XLK/XLF/SOXX/SMH, import-acwi.py for ACWI) without its 13F part, so the 13F portfolios
(refresh-13f.py) are left exactly as they are. Cash, money-market lines and futures stay out; issuer weights are kept as published.

Usage: python3 scripts/capital-map/refresh-etfs.py DIR [--checked-on YYYY-MM-DD]
DIR holds the issuer files downloaded the same day, named SPY.xlsx, QQQ.csv, XLK.xlsx, XLF.xlsx, SOXX.csv, SMH.xlsx, ACWI.csv (see
sources.json and the ACWI source URL; VanEck answers with redirects that set cookies, so fetch SMH with a cookie jar: curl -c jar -b jar -L).
A file that is missing from DIR (a download that failed) keeps that fund's current data as it is; nothing is written until every file
present has been read and checked. Needs openpyxl.

QQQ (owner, Dec 12): Invesco's daily holdings CSV (Nasdaq-100). The annual reconstitution takes effect before the open on Dec 21, 2026;
rerun this script with a file downloaded on or after Dec 22 and the new constituents come in as Invesco publishes them.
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
ORDER = ['SPY', 'QQQ', 'SMH', 'SOXX', 'XLK', 'XLF']
SUBTITLES = {'SPY': 'S&P 500', 'QQQ': 'Invesco QQQ · Nasdaq-100', 'SMH': 'VanEck Semiconductor', 'SOXX': 'iShares Semiconductor', 'XLK': 'Technology', 'XLF': 'Financials'}
ACWI_URL = 'https://www.ishares.com/us/products/239600/ishares-msci-acwi-etf/latest-holdings.csv'


def num(value):
    return float(str(value).replace(',', '').replace('$', '').replace('%', '').strip())


def parse_qqq(text):
    """Invesco's holdings CSV: one header row (Fund Ticker, Security Identifier, Holding Ticker, Shares/Par Value, MarketValue, Weight,
    Name, Class of Shares, Sector, Date), one row per line. Cash and other non-equity lines (no holding ticker, or a cash / money-market
    line) stay out; weights are kept as published. Returns (as-of date, holdings, source row count)."""
    lines = text.lstrip('\ufeff').splitlines()
    start = next(i for i, line in enumerate(lines) if 'Holding Ticker' in line)
    entries = [{k.strip(): (v or '').strip() for k, v in r.items() if k} for r in csv.DictReader(io.StringIO('\n'.join(lines[start:])))]
    entries = [r for r in entries if r.get('Fund Ticker') or r.get('Holding Ticker')]
    assert entries and {r['Fund Ticker'] for r in entries} == {'QQQ'}, 'QQQ.csv: not the QQQ holdings file'
    dates = {r['Date'] for r in entries if r.get('Date')}
    assert len(dates) == 1, 'QQQ.csv: expected one holdings date'
    raw_date = dates.pop()
    date = next(dt.datetime.strptime(raw_date, f).date().isoformat() for f in ('%m/%d/%Y', '%Y-%m-%d', '%b %d, %Y', '%d-%b-%Y')
                if _parses(raw_date, f))
    holdings = []
    for r in entries:
        symbol = r['Holding Ticker'].replace(' ', '.').replace('/', '.')
        if not symbol or re.search(r'\b(?:CASH|MONEY MARKET|TREASURY)\b', (r.get('Name', '') + ' ' + r.get('Sector', '')).upper()):
            continue
        assert re.fullmatch(r'[A-Z][A-Z0-9.-]{0,14}', symbol), symbol
        security = r['Security Identifier'] if re.fullmatch(r'[0-9A-Z]{9}', r.get('Security Identifier', '')) else 'ticker:' + symbol
        holdings.append(dict(securityId=security, ticker=symbol, name=r['Name'], instrument='stock', shares=num(r['Shares/Par Value']),
                             value=num(r['MarketValue']), reportedWeight=num(r['Weight'])))
    assert 95 <= len(holdings) <= 110, f'QQQ.csv: {len(holdings)} equity lines; review before import'
    return date, holdings, len(entries)


def _parses(value, fmt):
    try:
        dt.datetime.strptime(value, fmt)
        return True
    except ValueError:
        return False


def acwi_holdings(text, known):
    """ACWI (import-acwi.py): US listings reuse the ETF security ids; other exchanges are namespaced (no ADR conflation). The same
    security listed on two lines of the iShares file (seen Dec 10: two lots of one Hong Kong share) is one holding: its shares, value and
    weight are added together."""
    merged = {}
    for row in csv.DictReader(io.StringIO(text[text.index('Ticker,Name,'):])):
        if row.get('Asset Class') != 'Equity':
            continue
        ticker = row['Ticker']
        us_listing = row['Exchange'] in {'NYSE', 'NASDAQ'}
        if us_listing:
            ticker = ticker.replace(' ', '.')
        security = (known.get(ticker) if us_listing else None) or 'acwi:' + ':'.join([row['Exchange'], ticker, row['Name']])
        holding = dict(securityId=security, ticker=ticker, name=row['Name'], instrument='stock', shares=num(row['Quantity']),
                       value=num(row['Market Value']), reportedWeight=num(row['Weight (%)']))
        if security in merged:
            same = merged[security]
            assert (same['ticker'], same['name']) == (ticker, row['Name']), security
            for key in ('shares', 'value', 'reportedWeight'):
                same[key] = round(same[key] + holding[key], 6)
        else:
            merged[security] = holding
    holdings = list(merged.values())
    assert all(h['shares'] > 0 and h['value'] >= 0 and 0 <= h['reportedWeight'] <= 100 for h in holdings)
    assert 98 < sum(h['reportedWeight'] for h in holdings) <= 100.1
    return holdings


def main():
    parser = argparse.ArgumentParser()
    parser.add_argument('directory')
    parser.add_argument('--checked-on', default=dt.date.today().isoformat())
    args = parser.parse_args()
    source_dir = Path(args.directory)
    urls = json.loads((ROOT / 'scripts/capital-map/sources.json').read_text())
    disclosures = json.loads((DATA / 'capital-map-disclosures.json').read_text())
    old = {p['name']: p for p in disclosures if p['kind'] == 'etf'}
    present = lambda file: (source_dir / file).is_file() and (source_dir / file).stat().st_size > 0  # an empty file is a failed download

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
        if not present(file):
            continue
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

    if present('QQQ.csv'):
        date, holdings, raw_count = parse_qqq((source_dir / 'QQQ.csv').read_text(encoding='utf-8-sig'))
        etfs['QQQ'] = etf('QQQ', date, holdings, 'QQQ.csv', raw_count)

    file = 'SOXX.csv'
    if present(file):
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
    if present(file):
        rows = list(openpyxl.load_workbook(source_dir / file, read_only=True, data_only=True).active.values)
        date = dt.datetime.strptime(re.search(r'\d{2}/\d{2}/\d{4}', rows[0][0])[0], '%m/%d/%Y').date().isoformat()
        entries = [r for r in rows[3:] if isinstance(r[0], (int, float))]
        holdings = [dict(securityId=reverse.get(r[1], 'ticker:' + r[1]), ticker=r[1], name=r[2], instrument='stock', shares=num(r[4]),
                         value=num(r[6]), reportedWeight=num(r[8])) for r in entries if r[5] == 'Stock']
        etfs['SMH'] = etf('SMH', date, holdings, file, len(entries))

    for name in ORDER:
        before = old[name]['current']['asOf'] if name in old else '(new)'
        if name in etfs:
            print(name, before, '->', etfs[name]['current']['asOf'], len(etfs[name]['current']['holdings']))
        elif name in old:
            etfs[name] = old[name]
            print(name, before, 'kept (no file)')
        else:
            print(name, 'not added (no file)')
    disclosures = [p for p in disclosures if p['kind'] != 'etf'] + [etfs[name] for name in ORDER if name in etfs]

    acwi = None
    if present('ACWI.csv'):
        raw = (source_dir / 'ACWI.csv').read_bytes()
        text = raw.decode('utf-8-sig')
        assert text.splitlines()[0] == 'iShares MSCI ACWI ETF'
        as_of = dt.datetime.strptime(next(csv.reader([text.splitlines()[1]]))[1], '%b %d, %Y').date().isoformat()
        known = {h['ticker']: h['securityId'] for p in disclosures if p['kind'] == 'etf' for h in p['current']['holdings'] if h['ticker']}
        holdings = acwi_holdings(text, known)
        assert len({h['securityId'] for h in holdings}) == len(holdings)
        acwi = dict(id='acwi-etf', kind='etf', name='ACWI', subtitle='MSCI All Country World', current=dict(
            id='acwi-' + as_of, asOf=as_of, publishedOn=as_of, complete=True, holdings=holdings,
            source=dict(type='issuer', url=ACWI_URL, coverUrl='https://www.ishares.com/us/products/239600/ishares-msci-acwi-etf',
                        accession='', checkedOn=args.checked_on, entryCount=len(holdings),
                        totalValue=round(sum(h['value'] for h in holdings), 2), sha256=hashlib.sha256(raw).hexdigest())))
        print('ACWI ->', as_of, len(holdings), round(sum(h['reportedWeight'] for h in holdings), 2))
    else:
        print('ACWI kept (no file)')

    # Written only now, after every file present was read and checked.
    (DATA / 'capital-map-disclosures.json').write_text(json.dumps(disclosures, ensure_ascii=False, indent=2) + '\n')
    if acwi:
        (DATA / 'capital-map-acwi.json').write_text(json.dumps(acwi, ensure_ascii=False, separators=(',', ':')) + '\n')


if __name__ == '__main__':
    main()
