"""Dec 17 (owner): price targets for the major U.S. stocks must not be missed (「Tech Phase解説の動画でNASDAQ100の銘柄はほぼすべて取れる、
メジャーな銘柄は載るって言ってる」). Pins the large-cap universe to the index lists it was built from and every known broker spelling."""
from datetime import datetime, timedelta, timezone
import json
from pathlib import Path
import sqlite3
import sys
import unittest

sys.path.insert(0, str(Path(__file__).resolve().parents[1] / 'scripts/research'))
import signals

# Nasdaq-100: Nasdaq's own list (api.nasdaq.com/api/quote/list-type/nasdaq100, dated Dec 16, 2026, 101 securities) plus the
# Dec 21, 2026 reconstitution additions (Nasdaq press release of Dec 11, 2026: ANT, GM, HLT, KMB, MDLN). Removed members stay listed.
NASDAQ_100 = set("""
    AAPL ABNB ADBE ADI ADP ADSK AEP ALAB ALNY AMAT AMD AMGN AMZN ANT APP ARM ASML AVGO AXON BKNG BKR CCEP CDNS CEG CMCSA
    COST CPRT CRWD CRWV CSCO CSX CTAS DASH DDOG DXCM EXC FANG FAST FER FTNT GEHC GILD GM GOOG GOOGL HLT HON HONA IDXX INTC
    INTU ISRG KDP KLAC KMB LIN LITE LRCX MAR MCHP MDLN MDLZ MELI META MNST MPWR MRNA MRVL MSFT MSTR MU NBIS NFLX NVDA NXPI
    ODFL ORLY PANW PAYX PCAR PDD PEP PLTR PYPL QCOM REGN RKLB ROP ROST SBUX SHOP SNDK SNPS SPCX STX TER TMUS TRI TSLA TTWO
    TXN VRTX WDAY WDC WMT XEL
""".split())
# S&P 100 constituents as listed Dec 17, 2026.
SP_100 = set("""
    AAPL ABBV ABT ACN ADBE AMAT AMD AMGN AMT AMZN ANET AVGO AXP BA BAC BKNG BLK BMY BNY BRK.B C CAT CMCSA COF COP COST CRM
    CSCO CVS CVX DE DELL DHR DIS DUK EMR FDX GD GE GEV GILD GM GOOG GOOGL GS HD IBM INTC INTU ISRG JNJ JPM KO LIN LLY LMT
    LOW LRCX MA MCD MDLZ MDT META MMM MO MRK MS MSFT MU NEE NFLX NOW NVDA ORCL PANW PEP PFE PG PLTR PM QCOM RTX SBUX SCHW
    SNDK SO T TMO TMUS TSLA TXN UBER UNH UNP UPS USB V VZ WFC WMT XOM
""".split())

UNIVERSE = signals.PRICE_TARGET_UNIVERSES['large-cap']
ROOT = Path(__file__).resolve().parents[1]


class UniverseCoverageTests(unittest.TestCase):
    def test_every_nasdaq_100_member_is_covered(self):
        self.assertGreaterEqual(len(NASDAQ_100), 106)
        self.assertEqual(sorted(NASDAQ_100 - UNIVERSE), [])

    def test_every_sp_100_member_is_covered(self):
        self.assertEqual(sorted(SP_100 - UNIVERSE), [])

    def test_sp_500_and_theme_ranking_stocks_are_covered(self):
        for ticker in ('BRK.B', 'BRK-B', 'BF.B', 'BF-B', 'CVNA', 'HOOD', 'RDDT', 'TJX', 'PNC', 'ZTS'):
            self.assertIn(ticker, UNIVERSE)
        theme = json.loads((ROOT / 'lib/research/theme-stock-names.json').read_text())
        self.assertEqual(sorted(set(theme) - UNIVERSE), [])

    def test_every_monitored_and_price_target_route_ticker_is_covered(self):
        # Dec 18: the companies collected for the Research Note only (scope "notes") have no price-target route.
        providers = {p['ticker'] for p in json.loads((ROOT / 'lib/research/providers.json').read_text()) if p.get('scope') != 'notes'}
        self.assertEqual(sorted(providers - UNIVERSE), [])
        for source in signals.SOURCES:
            if source['id'] in signals.PRICE_TARGET_SOURCE_IDS:
                listed = set(source.get('tickers', [])) | set(source.get('extraTickers', []))
                self.assertEqual(sorted(listed - UNIVERSE), [], source['id'])

    def test_universe_file_is_sorted_and_well_formed(self):
        tickers = json.loads((ROOT / 'scripts/research/price_target_universe.json').read_text())['tickers']
        self.assertEqual(tickers, sorted(set(tickers)))
        for ticker in tickers:
            self.assertRegex(ticker, r'^[A-Z]{1,5}(?:[.-][A-Z])?$')


# (as written in the post, shown as)
FIRM_VARIANTS = [
    ('Mizuho Securities', 'Mizuho'), ('Jefferies LLC', 'Jefferies'), ('Citigroup Global Markets', 'Citi'),
    ('Truist Securities', 'Truist'), ('Bank of America Securities', 'BofA'), ('BofA Securities', 'BofA'),
    ('BofA Global Research', 'BofA'), ('Merrill Lynch', 'BofA'), ('Bank of America Merrill Lynch', 'BofA'),
    ('Morgan Stanley & Co.', 'Morgan Stanley'), ('Morgan Stanley & Co. LLC', 'Morgan Stanley'),
    ('Goldman Sachs & Co.', 'Goldman Sachs'), ('Goldman Sachs & Co. LLC', 'Goldman Sachs'),
    ('Wells Fargo Securities', 'Wells Fargo'), ('J.P. Morgan Securities', 'JPMorgan'), ('JPMorgan Securities LLC', 'JPMorgan'),
    ('Barclays Capital', 'Barclays'), ('Deutsche Bank Securities', 'Deutsche Bank'), ('Deutsche Bank AG', 'Deutsche Bank'),
    ('UBS Investment Bank', 'UBS'), ('UBS Securities', 'UBS'), ('Piper Sandler & Co.', 'Piper Sandler'),
    ('Raymond James & Associates', 'Raymond James'), ('Stifel Nicolaus', 'Stifel'), ('KeyBanc Capital Markets', 'KeyBanc'),
    ('Oppenheimer & Co.', 'Oppenheimer'), ('Needham & Company', 'Needham'), ('Needham & Co.', 'Needham'),
    ('Cantor Fitzgerald & Co.', 'Cantor Fitzgerald'), ('Wedbush Securities', 'Wedbush'), ('B. Riley Securities', 'B. Riley'),
    ('D.A. Davidson & Co.', 'D.A. Davidson'), ('Loop Capital Markets', 'Loop Capital'), ('Susquehanna Financial Group', 'Susquehanna'),
    ('BMO Capital Markets', 'BMO'), ('RBC Capital Markets', 'RBC'), ('Nomura Instinet', 'Nomura'), ('Nomura Securities', 'Nomura'),
    ('Macquarie Capital', 'Macquarie'), ('Guggenheim Securities', 'Guggenheim'), ('Guggenheim Partners', 'Guggenheim'),
    ('Northland Capital Markets', 'Northland'), ('William Blair & Company', 'William Blair'), ('Rosenblatt Securities', 'Rosenblatt'),
    ('The Benchmark Company', 'Benchmark'), ('Benchmark Co.', 'Benchmark'), ('Lake Street Capital Markets', 'Lake Street'),
    ('HSBC Global Research', 'HSBC'), ('Daiwa Capital Markets', 'Daiwa'), ('Citizens JMP', 'Citizens'),
    ('Citizens JMP Securities', 'Citizens'), ('Craig-Hallum Capital Group', 'Craig-Hallum'), ('Stephens Inc.', 'Stephens'),
    ('Monness, Crespi, Hardt', 'Monness Crespi'), ('Sanford C. Bernstein', 'Bernstein'), ('Robert W. Baird & Co.', 'Baird'),
    ('Exane BNP Paribas', 'BNP Paribas Exane'), ('Redburn Atlantic', 'Rothschild & Co Redburn'), ('Seaport Global', 'Seaport Research'),
    ('Janney Montgomery Scott', 'Janney'), ('SVB Leerink', 'Leerink Partners'), ('Leerink Partners', 'Leerink Partners'),
    # Brokers that were not known at all.
    ('SMBC Nikko', 'SMBC Nikko'), ('CIBC', 'CIBC'), ('National Bank Financial', 'National Bank Financial'),
    ('Desjardins', 'Desjardins'), ('Gordon Haskett', 'Gordon Haskett'), ('Zelman', 'Zelman'), ('Edward Jones', 'Edward Jones'),
    ('JonesTrading', 'JonesTrading'), ('Chardan', 'Chardan'), ('Rodman & Renshaw', 'Rodman & Renshaw'),
    ('Clear Street', 'Clear Street'), ('BTG Pactual', 'BTG Pactual'), ('Bradesco BBI', 'Bradesco BBI'), ('Haitong', 'Haitong'),
    ('CICC', 'CICC'), ('Huatai', 'Huatai'), ('CITIC Securities', 'CITIC Securities'),
]


class FirmVariantTests(unittest.TestCase):
    def setUp(self):
        self.db = sqlite3.connect(':memory:')
        self.db.row_factory = sqlite3.Row
        signals.schema(self.db)
        self.now = datetime(2026, 12, 17, 14, tzinfo=timezone.utc)
        self.source = next(source for source in signals.SOURCES if source['id'] == 'x-aistocksavvy')
        self.index = 0

    def tearDown(self):
        self.db.close()

    def observe(self, text, ticker='SOFI'):
        self.index += 1
        url = f'https://x.com/AIStockSavvy/status/{self.index}'
        published = (self.now - timedelta(seconds=70)).isoformat()
        observed = (self.now - timedelta(seconds=60)).isoformat()
        self.db.execute('''INSERT INTO signal_events
          (id,source_id,url,sha,title,tickers_json,matches_json,event_kind,published_at,observed_at,excerpt,diff,truncated)
          VALUES(?,?,?,?,?,?,'{}','new',?,?,'','',0)''',
          (self.index, self.source['id'], url, str(self.index), text, json.dumps([ticker]), published, observed))
        row = next(row for row in signals.price_target_rows(self.db, self.now - timedelta(days=7), self.now) if row['id'] == self.index)
        return signals.price_target_observation(row, self.source, self.now)

    def test_each_broker_spelling_publishes_under_its_usual_name(self):
        for written, shown in FIRM_VARIANTS:
            for text in (f'$SOFI | {written} maintains Buy on SoFi Technologies, cuts PT to $20 from $22',
                         f'$SOFI | {written} cuts PT to $20 from $22',
                         f'{written} cuts $SOFI price target to $20 from $22',
                         f'SoFi $SOFI price target cut to $20 from $22 at {written}'):
                with self.subTest(text=text):
                    item, reason = self.observe(text)
                    self.assertEqual(reason, 'eligible')
                    self.assertEqual((item['ticker'], signals.canonical_target_firm(item['firm']), item['previous'], item['latest']),
                                     ('SOFI', shown, 22.0, 20.0))

    def test_newly_covered_large_caps_publish_on_the_large_cap_route(self):
        for ticker in ('ANT', 'GM', 'HLT', 'WDC', 'TER', 'MPWR', 'BNY', 'PNC', 'COIN', 'OKLO'):
            with self.subTest(ticker=ticker):
                item, reason = self.observe(f'${ticker} | Jefferies LLC maintains Buy, raises PT to $120 from $100', ticker)
                self.assertEqual(reason, 'eligible')
                self.assertEqual((item['ticker'], signals.canonical_target_firm(item['firm'])), (ticker, 'Jefferies'))

    def test_unknown_firms_and_small_caps_stay_withheld(self):
        self.assertEqual(self.observe('$SOFI | Example Securities maintains Buy, cuts PT to $20 from $22'),
                         (None, 'firm-not-recognized'))
        self.assertEqual(self.observe('$LMND | Morgan Stanley & Co. maintains Equalweight, cuts PT to $48 from $56', 'LMND'),
                         (None, 'outside-target-universe'))
        # A legal-entity tail does not turn a second broker into the actor.
        self.assertIsNone(self.observe('$SOFI | Jefferies LLC maintains Buy, cuts PT to $20 from $22 after UBS')[0])


if __name__ == '__main__':
    unittest.main()
