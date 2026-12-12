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

HEADER = 'Fund Ticker,Security Identifier,Holding Ticker,Shares/Par Value,MarketValue,Weight,Name,Class of Shares,Sector,Date'


def qqq_file(count):
    rows = [f'QQQ,{n:09d},T{chr(65 + n // 26)}{chr(65 + n % 26)},"1,000",500.5,{99.5 / count},Company {n},Common Stock,Information Technology,12/22/2026'
            for n in range(count)]
    rows.append('QQQ,,USD,"12,345",12345,0.4,U.S. Dollar,Cash,Cash,12/22/2026')
    return '\n'.join([HEADER, *rows, '']) + '\n'


class QqqTests(unittest.TestCase):
    def test_equity_lines_keep_the_published_weights_and_cash_stays_out(self):
        date, holdings, entries = refresh.parse_qqq('﻿' + qqq_file(101))
        self.assertEqual(date, '2026-12-22')
        self.assertEqual((len(holdings), entries), (101, 102))
        self.assertEqual(holdings[0], dict(securityId='000000000', ticker='TAA', name='Company 0', instrument='stock', shares=1000.0,
                                           value=500.5, reportedWeight=99.5 / 101))
        self.assertNotIn('USD', [h['ticker'] for h in holdings])

    def test_another_fund_or_a_short_list_is_refused(self):
        with self.assertRaises(AssertionError):
            refresh.parse_qqq(qqq_file(101).replace('QQQ,', 'QQQM,'))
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
