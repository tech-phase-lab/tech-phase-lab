"""資本マップ 13F refresh (audit, Nov 30): which filings make up a quarter, and the cover checks."""
import importlib.util
from pathlib import Path
import unittest

spec = importlib.util.spec_from_file_location('refresh13f', Path(__file__).resolve().parents[1] / 'scripts/capital-map/refresh-13f.py')
refresh = importlib.util.module_from_spec(spec)
spec.loader.exec_module(refresh)

COVER = '''<edgarSubmission xmlns="http://www.sec.gov/edgar/thirteenffiler"><headerData><submissionType>{form}</submissionType></headerData>
<formData><coverPage><reportCalendarOrQuarter>09-30-2026</reportCalendarOrQuarter>{amendment}</coverPage>
<summaryPage><tableEntryTotal>{count}</tableEntryTotal><tableValueTotal>{total}</tableValueTotal></summaryPage></formData></edgarSubmission>'''
ROW = '''<infoTable><nameOfIssuer>{name}</nameOfIssuer><titleOfClass>COM</titleOfClass><cusip>{cusip}</cusip><value>{value}</value>
<shrsOrPrnAmt><sshPrnamt>{shares}</sshPrnamt><sshPrnamtType>{unit}</sshPrnamtType></shrsOrPrnAmt>{put}</infoTable>'''


def table(*rows):
    return ('<informationTable xmlns="http://www.sec.gov/edgar/document/thirteenf/informationtable">' + ''.join(
        ROW.format(name=n, cusip=c, value=v, shares=s, unit=u, put=f'<putCall>{p}</putCall>' if p else '') for n, c, v, s, u, p in rows)
        + '</informationTable>').encode()


class RefreshTests(unittest.TestCase):
    def test_a_restatement_replaces_new_holdings_add_to_the_original(self):
        original = {'form': '13F-HR', 'filingDate': '2026-10-15', 'accessionNumber': 'a'}
        added = {'form': '13F-HR/A', 'filingDate': '2026-11-16', 'accessionNumber': 'b', 'amendment': 'NEW HOLDINGS'}
        restated = {'form': '13F-HR/A', 'filingDate': '2026-11-20', 'accessionNumber': 'c', 'amendment': 'RESTATEMENT'}
        self.assertEqual(refresh.choose([original, added]), [original, added])
        self.assertEqual(refresh.choose([original, added, restated]), [restated])
        self.assertEqual(refresh.choose([added]), [])

    def test_rows_must_match_their_own_cover(self):
        filing = {'form': '13F-HR', 'accessionNumber': 'x'}
        rows = table(('NVIDIA', '67066G104', 100, 10, 'SH', ''), ('NVIDIA', '67066G104', 5, 1, 'SH', 'Put'),
                     ('NOTE', '123456AB1', 7, 1000, 'PRN', ''))
        report = refresh.parse_report(filing, COVER.format(form='13F-HR', amendment='', count=3, total=112).encode(), rows,
                                      {'67066G104': 'NVDA'}, '2026-09-30')
        self.assertEqual([(r['ticker'], r['instrument']) for r in report['positions']], [('NVDA', 'stock'), ('NVDA', 'put'), ('', 'bond')])
        with self.assertRaises(ValueError):
            refresh.parse_report(filing, COVER.format(form='13F-HR', amendment='', count=3, total=999).encode(), rows, {}, '2026-09-30')
        with self.assertRaises(ValueError):
            refresh.parse_report(filing, COVER.format(form='13F-HR', amendment='', count=3, total=112).encode(), rows, {}, '2026-06-30')

    def test_the_snapshot_sums_per_cusip_and_instrument_and_keeps_the_file_style(self):
        part = lambda accession, positions, count, total: {
            'filing': {'accessionNumber': accession, 'filingDate': '2026-11-14'}, 'cover_url': 'c', 'table_url': 't', 'table_raw': b'x',
            'report': {'count': count, 'total': total, 'positions': positions}}
        row = lambda shares, value: {'securityId': '67066G104', 'ticker': 'NVDA', 'name': 'NVIDIA', 'shareClass': 'COM',
                                     'instrument': 'stock', 'shares': shares, 'value': value}
        template = {'id': 'berkshire-000119312526352200', 'source': {}, 'holdings': [{'outstandingShares': None}]}
        snap = refresh.snapshot('berkshire', '2026-09-30', [part('0001193125-26-463399', [row(1, 10), row(2, 20)], 2, 30)], template, '2026-11-30')
        self.assertEqual(snap['id'], 'berkshire-000119312526463399')
        self.assertEqual(snap['holdings'], [{**row(3, 30), 'outstandingShares': None}])
        dashed = refresh.snapshot('thiel', '2026-09-30', [part('0001315863-26-000787', [row(1, 10)], 1, 10), part('0001315863-26-000900', [row(1, 5)], 1, 5)],
                                  {'id': 'thiel-0001315863-26-000593', 'source': {'type': '13f'}, 'holdings': []}, '2026-11-30')
        self.assertEqual(dashed['id'], 'thiel-0001315863-26-000787')
        self.assertEqual((dashed['source']['type'], dashed['source']['entryCount'], dashed['source']['totalValue']), ('13f', 2, 15))
        self.assertEqual([a['accession'] for a in dashed['source']['amendments']], ['000131586326000900'])


if __name__ == '__main__':
    unittest.main()
