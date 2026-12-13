"""資本マップ ETF refresh (Dec 12): Invesco's QQQ holdings file, and one security on two lines of the iShares ACWI file."""
import importlib.util
from pathlib import Path
import sys
import types
import unittest

# The parsers under test read CSV only; openpyxl (for the SPDR / VanEck workbooks) is not installed in CI.
sys.modules.setdefault('openpyxl', types.ModuleType('openpyxl'))
spec = importlib.util.spec_from_file_location('refreshetfs', Path(__file__).resolve().parents[1] / 'scripts/capital-map/refresh-etfs.py')
refresh = importlib.util.module_from_spec(spec)
spec.loader.exec_module(refresh)

HEADER = 'Ticker,Company,Share/ Par,% TNA,Class of shares,Sector,CUSIP,Market value'
TAIL = [
    '"USD","CASH & EQUIVALENTS","577,079,505.56","0.13%","Currency","--","CASHUSD00","$577,079,505.56"',
    '"--","CASH COLLATERAL","129,257,766.03","0.03%","Currency Collateral","--","USDMTM","$129,257,766.03"',
    '"NQZ6","NASDAQ 100 E-MINI DEC 26","1,415.00","0.17%","Index Future","Unit/Investment Trust/Other","NQZ6","$736,224,500"',
    '"--","CONTRA FUTURE FUTURE DEC 18 26","-1,415.00","-0.17%","Synthetic Cash","Cash","NQZ6","-$736,224,500"',
    '"USDPDV","USD Pending Dividends","0.00","--","Currency","--","--","$234,094,717.72"',
]


def qqq_file(count):
    rows = [f'"T{chr(65 + n // 26)}{chr(65 + n % 26)}","Company {n}","1,000.00","{99.5 / count:.4f}%","Common Stock","Technology","{n:09d}","$500.50"'
            for n in range(count)]
    rows[1] = rows[1].replace('Common Stock', 'American Depository Receipt - NY')
    return '\ufeff' + '\n'.join([HEADER, *rows, *TAIL, '', '# as of 2026-12-22'])


class QqqTests(unittest.TestCase):
    def test_equity_lines_keep_the_published_weights_and_cash_and_futures_stay_out(self):
        date, holdings, entries = refresh.parse_qqq(qqq_file(101))
        self.assertEqual(date, '2026-12-22')
        self.assertEqual((len(holdings), entries), (101, 106))
        self.assertEqual(holdings[0], dict(securityId='000000000', ticker='TAA', name='Company 0', instrument='stock', shares=1000.0,
                                           value=500.5, reportedWeight=round(99.5 / 101, 4)))
        self.assertEqual(holdings[1]['ticker'], 'TAB')
        self.assertFalse({'USD', '--', 'NQZ6', 'USDPDV'} & {h['ticker'] for h in holdings})

    def test_another_layout_or_a_short_list_is_refused(self):
        with self.assertRaises(AssertionError):
            refresh.parse_qqq(qqq_file(101).replace('% TNA', 'Weight'))
        with self.assertRaises(AssertionError):
            refresh.parse_qqq(qqq_file(101).replace('# as of 2026-12-22', ''))
        with self.assertRaises(AssertionError):
            refresh.parse_qqq(qqq_file(40))


class AcwiTests(unittest.TestCase):
    def test_one_security_on_two_lines_is_one_holding(self):
        head = 'Ticker,Name,Sector,Asset Class,Market Value,Weight (%),Notional Value,Quantity,Price,Location,Exchange,Currency\n'
        rows = ['NVDA,NVIDIA CORP,IT,Equity,"9,000",90.00,"9,000",100,90,United States,NASDAQ,USD',
                '241,ALIBABA HEALTH,Health,Equity,"600",5.00,600,"1,700",0.3,China,Hong Kong Exchanges And Clearing Ltd,HKD',
                '241,ALIBABA HEALTH,Health,Equity,"4",4.50,4,"10",0.3,China,Hong Kong Exchanges And Clearing Ltd,HKD',
                'USD,USD CASH,Cash,Cash,"10",0.40,10,10,1,United States,-,USD']
        holdings = refresh.acwi_holdings(head + '\n'.join(rows) + '\n', {'NVDA': '67066G104'})
        self.assertEqual([h['securityId'] for h in holdings], ['67066G104', 'acwi:Hong Kong Exchanges And Clearing Ltd:241:ALIBABA HEALTH'])
        self.assertEqual((holdings[1]['shares'], holdings[1]['value'], holdings[1]['reportedWeight']), (1710.0, 604.0, 9.5))


if __name__ == '__main__':
    unittest.main()
