import hashlib
import json
from pathlib import Path
import sys
import tempfile
import unittest
sys.path.insert(0,str(Path(__file__).resolve().parents[1]/'scripts/research'))
import monitor
import watch_earnings as watch
from test_issuer_earnings import BODY

URL='https://investors.micron.com/news/press-release/2026/results/default.aspx'
TITLE='Micron Reports Fiscal Fourth Quarter and Full Year 2026 Results'
TABLES=(Path(__file__).parent/'fixtures/mu-watch-quarterly-tables.txt').read_text()
TABLE_BODY=BODY.replace('Business Outlook',TABLES+'Business Outlook')
# Micron's FQ1 FY27 EX-99.1 as the monitor stores it for the 8-K (SEC text: no space after "Highlights", "THEFIRST").
FQ1_TEXT=(Path(__file__).parent/'fixtures/mu-fq1-fy27-ex991.txt').read_text()
SEC_URL='https://www.sec.gov/Archives/edgar/data/723125/000072312526000042/mu-20261217.htm'
SEC_TITLE='8-K · Item 2.02 Results of Operations and Financial Condition'
SEC_BODY=('EX-99.1\n2\na2027q1ex991-pressrelease.htm\nEX-99.1 EARNINGS RELEASE\nMICRON TECHNOLOGY, INC. REPORTS RECORD RESULTS FOR '
          'THEFIRST QUARTER OF FISCAL 2027\nBOISE, Idaho, December 17, 2026 – Micron Technology, Inc. (Nasdaq: MU) today announced '
          'results for its first quarter of fiscal 2027, which ended December 3, 2026.\nFiscal Q1 2027 Highlights•Revenue of $63.61 '
          'billion versus $54.23 billion for the prior quarter and $13.64 billion for the same period last year•GAAP net income of $47.21 '
          'billion, or $41.19 per diluted share•Non-GAAP net income of $45.90 billion, or $39.93 per diluted share•Operating cash flow '
          'of $48.25 billion versus $43.97 billion for the prior quarter and $8.41 billion for the same period last year\n'
          'Business Outlook\nFQ2-27\nGAAP(1)\nNon-GAAP(2)\nRevenue $68.00 billion ± $1.50 billion $68.00 billion ± $1.50 billion\n'
          'Further information')

class WatchTests(unittest.TestCase):
    def setUp(self):
        self.tmp=tempfile.TemporaryDirectory();self.addCleanup(self.tmp.cleanup)
        self.path=str(Path(self.tmp.name)/'db.sqlite')
        with monitor.connect(self.path):pass
        self.insert()
    def insert(self,body=BODY,url=URL,date='2026-09-30',title=TITLE):
        sha=hashlib.sha256(body.encode()).hexdigest()
        with monitor.connect(self.path) as db:
            db.execute('INSERT OR REPLACE INTO sources(url,ticker,title,published_on,discovered_at,sha256) VALUES(?,?,?,?,?,?)',(url,'MU',title,date,'2026-10-01T00:00:00Z',sha))
            db.execute('INSERT OR REPLACE INTO source_revisions(url,sha256,observed_at,extracted_text,extracted_chars) VALUES(?,?,?,?,?)',(url,sha,'2026-10-01T00:00:01Z',body,len(body)))
    def test_persists_bilingual_snapshot_and_separate_clocks_idempotently(self):
        self.assertEqual(watch.run_once(self.path),'updated')
        snap=watch.feed(self.path)['snapshot']
        self.assertEqual(snap['period'],'FQ4 2026')
        self.assertEqual(snap['metrics']['revenueMillionUSD'],54230)
        self.assertEqual(snap['metrics']['guidanceLowMillionUSD'],60000)
        self.assertEqual(snap['metrics']['guidanceHighMillionUSD'],63000)
        self.assertEqual(snap['metrics']['adjustedEPS'],33.42)
        self.assertNotIn('133.19',json.dumps(snap))
        self.assertEqual(snap['tiles'][0]['value'],{'ja':'542.3億ドル','en':'$54.23B'})
        self.assertEqual(len(snap['cards']),4)
        self.assertIsNone(snap['publishedAt']);self.assertIsNone(snap['sourceToDetectionMs'])
        self.assertGreaterEqual(snap['detectionToPublicMs'],0)
        self.assertEqual(watch.run_once(self.path),'idle')
        self.assertEqual(watch.feed(self.path)['snapshot']['publicAt'],snap['publicAt'])
    def test_negative_eps_and_cash_never_become_positive(self):
        body=BODY.replace('Non-GAAP net income of $38.40 billion, or $33.42','Non-GAAP net loss of $1.40 billion, or $1.42').replace('cash flow of $43.97','cash flow of $-3.97')
        self.insert(body);watch.run_once(self.path);snap=watch.feed(self.path)['snapshot']
        self.assertEqual(snap['metrics']['adjustedEPS'],-1.42)
        self.assertEqual(snap['metrics']['operatingCashFlowMillionUSD'],-3970)
        self.assertIn('マイナス',json.dumps(snap['cards'][2],ensure_ascii=False))
    def test_optional_missing_fields_do_not_block_revenue_or_reuse_old_values(self):
        self.insert(BODY.replace('Non-GAAP net income','Adjusted profit').replace('Operating cash flow','Cash operations').replace('Business Outlook','Outlook'))
        watch.run_once(self.path)
        # Annual boundary still exists: publish revenue, never annual totals.
        self.assertEqual(watch.feed(self.path)['snapshot']['metrics']['revenueMillionUSD'],54230)
        self.assertNotIn('guidanceLowMillionUSD',watch.feed(self.path)['snapshot']['metrics'])
        self.insert(BODY.replace('Non-GAAP net income','Adjusted profit').replace('Operating cash flow','Cash operations'))
        watch.run_once(self.path);snap=watch.feed(self.path)['snapshot']
        self.assertNotIn('adjustedEPS',snap['metrics']);self.assertEqual(snap['tiles'][1]['value']['ja'],'未取得')
    def test_revision_replacement_withdrawal_and_unrecognized_layout(self):
        watch.run_once(self.path);old=watch.feed(self.path)['snapshot']['revision']
        self.insert(BODY.replace('54.23','59.25'));watch.run_once(self.path)
        self.assertNotEqual(watch.feed(self.path)['snapshot']['revision'],old)
        self.assertEqual(watch.feed(self.path)['snapshot']['metrics']['revenueMillionUSD'],59250)
        with monitor.connect(self.path) as db:db.execute("UPDATE sources SET status='held'")
        self.assertIsNone(watch.feed(self.path)['snapshot'])
        self.insert('Micron unsupported quarterly results');watch.run_once(self.path)
        self.assertEqual(watch.feed(self.path)['status'],'partial')
    def test_older_backfill_and_wrong_issuer_do_not_replace_latest(self):
        watch.run_once(self.path)
        self.insert(BODY.replace('Fiscal Q4','Fiscal Q3').replace('FQ1-27','FQ4-26'),url=URL+'?old',date='2026-06-24')
        self.insert(BODY.replace('54.23','999.23'),url='https://evil.example/micron/results')
        watch.run_once(self.path)
        self.assertEqual(watch.feed(self.path)['snapshot']['period'],'FQ4 2026')
    def test_invalid_guidance_year_does_not_mislabel_forecast(self):
        self.insert(BODY.replace('FQ1-27','FQ1-28'));watch.run_once(self.path)
        self.assertIsNone(watch.feed(self.path)['snapshot'])
    def insert_sec(self,body,url=SEC_URL,date='2026-10-07'):  # the pinned test clock (RESEARCH_TEST_NOW) is Oct 8: no future release
        sha=hashlib.sha256(body.encode()).hexdigest()
        with monitor.connect(self.path) as db:
            db.execute('''INSERT OR REPLACE INTO sources(url,ticker,title,discovered_at,sha256,sec_form,sec_filing_date,evidence_kind)
              VALUES(?,?,?,?,?,?,?,?)''',(url,'MU',SEC_TITLE,'2026-12-17T21:06:35Z',sha,'8-K',date,'sec-exhibit-99.1'))
            db.execute('INSERT OR REPLACE INTO source_revisions(url,sha256,observed_at,extracted_text,extracted_chars) VALUES(?,?,?,?,?)',(url,sha,'2026-12-17T21:06:40Z',body,len(body)))
    def test_sec_results_8k_replaces_the_newsroom_quarter(self):
        # Dec 17 (FQ1 FY27): the newsroom page never arrived; the section kept FQ4 2026 while the SEC 8-K carried the new quarter.
        watch.run_once(self.path);self.assertEqual(watch.feed(self.path)['snapshot']['period'],'FQ4 2026')
        self.insert_sec(SEC_BODY);watch.run_once(self.path)
        feed=watch.feed(self.path);snap=feed['snapshot']
        self.assertEqual((feed['status'],snap['period'],snap['releasedOn']),('ready','FQ1 2027','2026-10-07'))
        self.assertEqual(snap['metrics']['revenueMillionUSD'],63610)
        self.assertEqual(snap['metrics']['previousRevenueMillionUSD'],54230)
        self.assertEqual(snap['metrics']['adjustedEPS'],39.93)
        self.assertEqual((snap['metrics']['guidanceLowMillionUSD'],snap['metrics']['guidanceHighMillionUSD']),(66500,69500))
        self.assertEqual(snap['sourceUrl'],SEC_URL)
    def test_sec_8k_without_quarter_highlights_or_of_another_issuer_is_ignored(self):
        watch.run_once(self.path)
        self.insert_sec('Micron Technology declares a quarterly dividend of $0.15 per share.',url=SEC_URL.replace('mu-20261217','mu-20261218'))
        self.insert_sec(SEC_BODY.replace('63.61','99.61'),url=SEC_URL.replace('/723125/','/1045810/'))
        watch.run_once(self.path);feed=watch.feed(self.path)
        self.assertEqual((feed['status'],feed['snapshot']['period']),('ready','FQ4 2026'))
    def test_fq1_ex991_reads_units_margins_cash_and_outlook(self):
        # Dec 18: the FQ1 FY27 EX-99.1 has no annual table, prints one margin outlook, and the FQ4 SEC text ends its unit
        # table with a page number. The dive gets units, margins, the cash table and the EPS outlook.
        p=watch.parse({'title':SEC_TITLE,'body':FQ1_TEXT,'url':SEC_URL});m=p['metrics']
        self.assertEqual((m['adjustedGrossMarginPercent'],m['previousAdjustedGrossMarginPercent']),(87.0,87.0))
        self.assertEqual(m['revenueMillionUSD'],63613)
        self.assertEqual(sorted(m['segments']),['auto','client','cloud','core'])
        self.assertEqual((m['segments']['cloud']['revenueMillionUSD'],m['segments']['cloud']['operatingMarginPercent']),(20909,78))
        self.assertEqual((m['guidanceAdjustedGrossMarginPercent'],m['guidanceGrossMarginBothBases']),(87,True))
        self.assertEqual((m['cashFlowOperatingMillionUSD'],m['netCapexMillionUSD'],m['adjustedFreeCashFlowMillionUSD'],m['cashAndInvestmentsMillionUSD']),(48248,11733,36515,119150))
        self.assertEqual((m['guidanceAdjustedEPS'],m['guidanceAdjustedEPSRange']),(43.5,1.0))
        paged=FQ1_TEXT.replace('36\n%\nBusiness Outlook','36\n%\n2\nBusiness Outlook')
        self.assertNotEqual(paged,FQ1_TEXT)
        self.assertIn('segments',watch.parse({'title':SEC_TITLE,'body':paged,'url':SEC_URL})['metrics'])
        p.update(watch.presentation(p))
        self.assertEqual([t['label']['ja'] for t in p['tiles']],['売上高','営業キャッシュフロー','調整後フリーキャッシュフロー'])
        self.assertEqual(p['tiles'][2]['value']['ja'],'365.15億ドル')
        broken=FQ1_TEXT.replace('36,515','36,516')
        self.assertNotIn('adjustedFreeCashFlowMillionUSD',watch.parse({'title':SEC_TITLE,'body':broken,'url':SEC_URL})['metrics'])
    def test_stored_version_is_read_again_once_and_keeps_its_revision(self):
        self.insert_sec(FQ1_TEXT);watch.run_once(self.path)
        with monitor.connect(self.path) as db:
            key,raw=db.execute("SELECT revision,payload FROM watch_earnings_versions WHERE url=?",(SEC_URL,)).fetchone()
            old=json.loads(raw);old.pop('readVersion');old['metrics'].pop('segments');old['dive']['numbers']['segments']=None
            old['dive']['summary']={'conclusion':[{'ja':'旧','en':'old'}],'cards':{}};old['publicAt']='2026-10-07T21:08:53.901+00:00'
            db.execute('UPDATE watch_earnings_versions SET payload=? WHERE revision=?',(json.dumps(old,ensure_ascii=False),key))
        self.assertEqual(watch.run_once(self.path),'updated')
        watch.complete_dives(self.path)
        snap=watch.feed(self.path)['snapshot']
        self.assertEqual((snap['revision'],snap['publicAt'],snap['readVersion']),(key,'2026-10-07T21:08:53.901+00:00',watch.READ_VERSION))
        self.assertEqual(len(snap['dive']['numbers']['segments']),4)
        self.assertEqual(set(snap['dive']['summary']['cards']),{'growth','change','caution','next'})
        self.assertEqual(watch.run_once(self.path),'idle')
    def test_date_only_never_produces_fake_latency(self):
        self.assertIsNone(watch.latency('2026-09-30','2026-10-01T00:00:00Z'))
        self.assertEqual(watch.latency('2026-09-30T12:00:00Z','2026-09-30T12:00:01Z'),1000)

    def test_tables_match_period_basis_and_segment_totals(self):
        self.insert(TABLE_BODY);watch.run_once(self.path);snap=watch.feed(self.path)['snapshot'];m=snap['metrics']
        self.assertEqual(m['revenueMillionUSD'],54229)
        self.assertEqual(m['previousRevenueMillionUSD'],41456)
        self.assertEqual(m['adjustedGrossMarginPercent'],87)
        self.assertEqual(m['previousAdjustedGrossMarginPercent'],84.9)
        self.assertEqual(m['guidanceAdjustedGrossMarginPercent'],86.25)
        self.assertEqual(m['segments']['core']['revenueMillionUSD'],18002)
        self.assertEqual(m['segments']['cloud']['operatingMarginPercent'],76)
        self.assertEqual(m['segmentResidualMillionUSD'],{'revenueMillionUSD':6,'previousRevenueMillionUSD':8})
        cards=snap['cards']
        self.assertIn('50.7%',cards[0]['detail']['ja'])
        self.assertIn('+2.1ポイント',cards[1]['detail']['ja'])
        self.assertIn('78% → 76%',json.dumps(cards[2],ensure_ascii=False))
        self.assertIn('86.25%',json.dumps(cards[3]))
        self.assertNotIn('81.1%',json.dumps(cards))  # Annual margin is excluded.

    def test_invalid_optional_tables_preserve_highlights_without_stale_facts(self):
        for table in (TABLES.replace('FQ3-26','FQ2-26'),TABLES.replace('in millions','in billions'),TABLES.replace('18,002','180,002'),TABLES.replace('87.0 %','870 %'),TABLES.replace('Percent of revenue','Unknown margin')):
            with self.subTest(table=table[:70]):
                self.insert(BODY.replace('Business Outlook',table+'Business Outlook'))
                watch.run_once(self.path);m=watch.feed(self.path)['snapshot']['metrics']
                self.assertIn('revenueMillionUSD',m)
                if '180,002' in table or 'FQ2-26' in table or 'in billions' in table:
                    self.assertNotIn('segments',m)
                if '870 %' in table or 'Unknown margin' in table or 'FQ2-26' in table or 'in billions' in table:
                    self.assertNotIn('adjustedGrossMarginPercent',m)
        self.insert(BODY);watch.run_once(self.path);m=watch.feed(self.path)['snapshot']['metrics']
        self.assertNotIn('segments',m);self.assertNotIn('adjustedGrossMarginPercent',m)

    def test_margin_decline_and_zero_company_change_do_not_invent_contribution(self):
        parsed=watch.parse({'body':TABLE_BODY,'title':TITLE})
        parsed['metrics']['adjustedGrossMarginPercent']=80
        parsed['metrics']['previousRevenueMillionUSD']=parsed['metrics']['revenueMillionUSD']
        result=watch.presentation(parsed)
        self.assertNotIn('50.7',json.dumps(result))
        self.assertIn('-4.9ポイント',result['cards'][1]['detail']['ja'])
        self.assertIn('粗利益率が前四半期から低下',json.dumps(result,ensure_ascii=False))

    def test_negative_margins_keep_signs_in_both_languages(self):
        body=TABLE_BODY.replace('87.0 %','−7.0 %').replace('76 % 78 % 48 %','−16 % 78 % 48 %').replace('Approximately 86.25%','Approximately -6.25%')
        parsed=watch.parse({'body':body,'title':TITLE})
        self.assertEqual(parsed['metrics']['adjustedGrossMarginPercent'],-7)
        self.assertEqual(parsed['metrics']['segments']['cloud']['operatingMarginPercent'],-16)
        result=watch.presentation(parsed)
        self.assertIn('78% → -16%',json.dumps(result,ensure_ascii=False))
        self.assertIn('-6.25%',json.dumps(result,ensure_ascii=False))

    def test_endpoint_requires_token_and_serves_persisted_revision(self):
        import os
        from types import SimpleNamespace
        from unittest.mock import patch
        import service
        watch.run_once(self.path)
        handler=object.__new__(service.Handler)
        handler.path='/watch-earnings'
        handler.server=SimpleNamespace(app=SimpleNamespace(db_path=self.path))
        results=[];handler.send_json=lambda status,payload:results.append((status,payload))
        for configured,supplied,expected in [('', '',401),('test','',401),('test','Bearer wrong',401),('test','Bearer test',200)]:
            handler.headers={'Authorization':supplied}
            with patch.dict(os.environ,{'RESEARCH_API_TOKEN':configured}):handler.do_GET()
            self.assertEqual(results[-1][0],expected)
        self.assertEqual(results[-1][1]['snapshot']['period'],'FQ4 2026')


class DiveTests(unittest.TestCase):
    """決算の深掘り: the numbers come first, the wording after them (owner, Nov 6)."""
    setUp = WatchTests.setUp
    insert = WatchTests.insert

    def test_numbers_are_stored_with_the_snapshot_and_the_summary_is_added_after(self):
        self.insert(TABLE_BODY)
        watch.run_once(self.path)
        first = watch.feed(self.path)['snapshot']['dive']
        self.assertIsNotNone(first['numbers'])
        self.assertIsNone(first['summary'])           # "まとめ 準備中"
        self.assertIsNone(first['summaryAt'])
        self.assertEqual(watch.complete_dives(self.path), 1)
        second = watch.feed(self.path)['snapshot']['dive']
        self.assertIsNotNone(second['summary'])
        self.assertTrue(second['summaryAt'])
        self.assertEqual(watch.complete_dives(self.path), 0)  # nothing left to add; never rewritten
        self.assertEqual(second['numbers']['revenue']['current'], 54229)
        self.assertEqual(second['numbers']['guidance']['low'], 60000)
        self.assertEqual(len(second['numbers']['segments']), 4)
        self.assertIsNone(second['numbers']['epsEstimate'])  # no estimate has been read: the EPS card is not built

    def test_only_the_cards_whose_figures_were_read_are_built(self):
        self.insert(BODY)  # no segment table in this release layout
        watch.run_once(self.path); watch.complete_dives(self.path)
        dive = watch.feed(self.path)['snapshot']['dive']
        self.assertIsNone(dive['numbers']['segments'])
        self.assertNotIn('growth', dive['summary']['cards'])
        self.assertIn('change', dive['summary']['cards'])
        self.assertIn('next', dive['summary']['cards'])

    def test_a_summary_that_cannot_be_built_stays_empty_with_the_reason(self):
        import earnings_dive
        self.insert(TABLE_BODY)
        watch.run_once(self.path)
        original = earnings_dive.summary
        def broken(numbers): raise ValueError('dive-revenue-baseline-zero')
        earnings_dive.summary = broken
        try:
            watch.complete_dives(self.path)
        finally:
            earnings_dive.summary = original
        dive = watch.feed(self.path)['snapshot']['dive']
        self.assertIsNone(dive['summary'])
        self.assertEqual(dive['summaryReason'], 'dive-revenue-baseline-zero')
        self.assertEqual(watch.complete_dives(self.path), 0)  # it waits for a person; it is not retried every five seconds


class FlatOutlookDiveTests(unittest.TestCase):
    """MU FQ1 FY27 (Dec 18): the same four cards and two conclusion paragraphs as FQ4 2026, when the margin outlook is level."""
    def test_fq1_dive_has_every_fq4_section(self):
        import earnings_dive
        m=watch.parse({'title':SEC_TITLE,'body':FQ1_TEXT,'url':SEC_URL})['metrics']
        s=earnings_dive.summary(earnings_dive.numbers(m))
        self.assertEqual(len(s['conclusion']),2)
        self.assertEqual(list(s['cards']),['growth','change','caution','next'])
        keys={k:[x['key'] for x in v['sections']] for k,v in s['cards'].items()}
        self.assertEqual(keys,{'growth':['happened','good','watch'],'change':['happened','good','watch'],'caution':['happened','means','view'],'next':['happened','view','watch']})
        text=json.dumps(s,ensure_ascii=False)
        for phrase in ('クラウドメモリー部門が伸びを引っ張りました','クラウドメモリーとコア・データセンターの2部門','GAAP・調整後とも',
                       '調整後フリーキャッシュフローは365.15億ドル','手元の現金等は1,191.5億ドル','調整後EPS見通し 43.50ドル（±1.00）','今回の39.93ドルから約8.9%の増加'):
            self.assertIn(phrase,text)
        self.assertNotIn('87%から87%',text)
        self.assertNotIn('伸びが1つの部門に偏っています',text)
        sentences=[x for card in s['cards'].values() for sec in card['sections'] for x in sec['text']['ja'].split('。') if x]
        sentences+=[x for p in s['conclusion'] for x in p['ja'].split('。') if x]
        self.assertEqual(len(sentences),len(set(sentences)))


class DiveWordingTests(unittest.TestCase):
    METRICS = {'revenueMillionUSD': 54229, 'previousRevenueMillionUSD': 41456, 'adjustedGrossMarginPercent': 87.0, 'previousAdjustedGrossMarginPercent': 84.9,
               'guidanceLowMillionUSD': 60000, 'guidanceHighMillionUSD': 63000, 'guidanceAdjustedGrossMarginPercent': 86.25,
               'segments': {'cloud': {'revenueMillionUSD': 20000, 'previousRevenueMillionUSD': 17000, 'operatingMarginPercent': 76, 'previousOperatingMarginPercent': 78},
                            'core': {'revenueMillionUSD': 18002, 'previousRevenueMillionUSD': 11524, 'operatingMarginPercent': 85, 'previousOperatingMarginPercent': 83}}}

    def test_wording_follows_the_owners_template_and_uses_only_calculated_values(self):
        import earnings_dive
        s = earnings_dive.summary(earnings_dive.numbers(self.METRICS))
        self.assertEqual(s['conclusion'][0]['ja'], '売上は前期から約3割増え、コア・データセンター部門が伸びを引っ張りました。')
        self.assertEqual(s['conclusion'][1]['ja'], '一方で、次期の粗利益率の見通しは今回の実績を下回ります。')
        growth = {x['key']: x['text']['ja'] for x in s['cards']['growth']['sections']}
        self.assertIn('115.24億ドルから180.02億ドルへ、64.78億ドル増えました', growth['happened'])
        self.assertIn('そのうちの約51%', growth['good'])
        self.assertEqual(s['cards']['change']['headline']['ja'], '売上は前期比 +30.8%、粗利益率も上昇')
        self.assertEqual(s['cards']['caution']['chips'][0]['text']['ja'], '部門営業利益率 −2pt')
        self.assertIn('約10.6%の増加', s['cards']['next']['sections'][0]['text']['ja'])
        self.assertEqual(s['cards']['change']['chips'][0]['text']['en'], 'Adj. gross margin 84.9% → 87%')

    def test_no_card_for_a_missing_figure_and_no_selling_or_forecasting_words(self):
        import json
        import earnings_dive
        bare = {'revenueMillionUSD': 100, 'previousRevenueMillionUSD': 80}
        s = earnings_dive.summary(earnings_dive.numbers(bare))
        self.assertEqual(set(s['cards']), {'change'})
        text = json.dumps(earnings_dive.summary(earnings_dive.numbers(self.METRICS)), ensure_ascii=False)
        for word in ('買い', '売り', 'おすすめ', '必ず', 'でしょう', 'buy', 'sell', 'will rise', 'guaranteed'):
            self.assertNotIn(word, text, word)
        with self.assertRaises(ValueError):
            earnings_dive.summary(earnings_dive.numbers({'revenueMillionUSD': 100, 'previousRevenueMillionUSD': 0}))
        self.assertIsNone(earnings_dive.numbers({'revenueMillionUSD': 100}))
