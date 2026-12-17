"""クジラの足あと 自社株買い from DART (dart_buybacks.py): the keyless RSS rows, the OpenDART figures and the page rows. Fixtures only."""
import json
import os
import sys
import unittest
from datetime import date, datetime, timezone
from pathlib import Path
from unittest import mock

sys.path.insert(0, str(Path(__file__).resolve().parents[1] / 'scripts/research'))
import dart_buybacks as db_mod
import ownership_data as od

FIXTURES = Path(__file__).resolve().parent / 'fixtures' / 'dart'
RSS = (FIXTURES / 'todayRSS-buybacks.xml').read_bytes()
API = json.loads((FIXTURES / 'opendart-responses.json').read_text(encoding='utf-8'))
TODAY = date(2026, 12, 17)
SEOUL_NOON = datetime(2026, 12, 17, 3, 0, tzinfo=timezone.utc)   # Thursday 12:00 KST


def fake_call(log):
    by_corp = {c['corp']: t for t, c in db_mod.COMPANIES.items()}

    def call(path, params, raw=False):
        log.append((path, dict(params)))
        ticker = by_corp[params['corp_code']]
        name = {'list.json': f"list_{ticker}_{params.get('pblntf_ty')}", 'tsstkAqDecsn.json': f'tsstkAqDecsn_{ticker}',
                'tsstkAqTrctrCnsDecsn.json': f'tsstkAqTrctrCnsDecsn_{ticker}'}[path]
        return API[name]
    return call


class Titles(unittest.TestCase):
    def test_known_filing_types_only(self):
        self.assertEqual(db_mod.classify('주요사항보고서(자기주식취득결정)'), ('decision', 0, 0))
        self.assertEqual(db_mod.classify('주요사항보고서(자기주식취득신탁계약체결결정)'), ('decision', 1, 0))
        self.assertEqual(db_mod.classify('자기주식취득결과보고서'), ('completed', 0, 0))
        self.assertEqual(db_mod.classify('자기주식취득신탁계약해지결과보고서'), ('completed', 1, 0))
        self.assertEqual(db_mod.classify('[기재정정]주요사항보고서(자기주식취득결정)'), ('decision', 0, 1))
        for other in ('주요사항보고서(자기주식처분결정)', '자기주식처분결과보고서', '주식소각결정', '영업(잠정)실적(공정공시)', '신탁계약해지결과보고서(특정금전신탁)', None):
            self.assertIsNone(db_mod.classify(other), other)

    def test_rss_keeps_the_two_companies_buyback_filings_on_dart_only(self):
        self.assertEqual(db_mod.rss_filings(RSS), [
            ('SKHY', '20261028000014', '주요사항보고서(자기주식취득결정)'),
            ('SKHY', '20261026000259', '자기주식취득결과보고서'),
            ('SSNLF', '20260821000616', '주요사항보고서(자기주식취득결정)'),
            ('SSNLF', '20261012000421', '자기주식취득결과보고서')])   # not a disposal, a cancellation, 삼성전자서비스 or a non-DART link

    def test_rss_title_without_market_or_creator_still_names_the_company(self):
        body = b'<rss><channel><item><title>SK\xed\x95\x98\xec\x9d\xb4\xeb\x8b\x89\xec\x8a\xa4 - \xec\x9e\x90\xea\xb8\xb0\xec\xa3\xbc\xec\x8b\x9d\xec\xb7\xa8\xeb\x93\x9d\xea\xb2\xb0\xea\xb3\xbc\xeb\xb3\xb4\xea\xb3\xa0\xec\x84\x9c</title>' \
               b'<link>https://dart.fss.or.kr/api/link.jsp?rcpNo=20261026000259</link></item></channel></rss>'
        self.assertEqual(db_mod.rss_filings(body), [('SKHY', '20261026000259', '자기주식취득결과보고서')])

    def test_hostile_or_broken_bodies_give_nothing(self):
        for body in (b'', b'not xml', b'<!DOCTYPE x [<!ENTITY a "b">]><rss/>', RSS + b' ' * 600_001, None):
            self.assertEqual(db_mod.rss_filings(body), [])


class Rss(unittest.TestCase):
    def setUp(self):
        self.db = od.connect(':memory:')
        db_mod.STATE['rssAt'] = 0.0

    def test_rss_rows_show_at_once_without_a_key_and_link_to_dart(self):
        with mock.patch.dict(os.environ, {'OPENDART_API_KEY': ''}):
            added = db_mod.rss_once('x', now=SEOUL_NOON, reader=lambda: RSS, connect=lambda _p: _Keep(self.db))
            self.assertEqual(added, 4)
            self.assertEqual(db_mod.rss_once('x', now=SEOUL_NOON, reader=lambda: RSS, connect=lambda _p: _Keep(self.db)), 0, 'not due yet')
            db_mod.STATE['rssAt'] = 0.0
            self.assertEqual(db_mod.rss_once('x', now=SEOUL_NOON, reader=lambda: RSS, connect=lambda _p: _Keep(self.db)), 0, 'stored once')
        payload = od.public_payload(self.db, companies={'SKHY': ('SKハイニックス', 'SK hynix')}, today=TODAY)
        rows = [b for b in payload['buybacks'] if b.get('currency') == 'KRW']
        self.assertEqual([(r['ticker'], r['kind'], r['date'], r['amount']) for r in rows], [
            ('SKHY', 'authorization', '2026-10-28', None), ('SKHY', 'completed', '2026-10-26', None),
            ('SSNLF', 'completed', '2026-10-12', None), ('SSNLF', 'authorization', '2026-08-21', None)])
        self.assertEqual(rows[0]['url'], 'https://dart.fss.or.kr/dsaf001/main.do?rcpNo=20261028000014')
        self.assertEqual((rows[2]['ja'], rows[2]['en']), ('サムスン電子', 'Samsung Electronics'))
        self.assertTrue(payload['ok'])

    def test_poll_every_minute_on_the_korean_business_day_else_every_ten(self):
        self.assertEqual(db_mod.rss_interval(SEOUL_NOON), 60)
        self.assertEqual(db_mod.rss_interval(datetime(2026, 12, 17, 13, 0, tzinfo=timezone.utc)), 600)   # 22:00 KST
        self.assertEqual(db_mod.rss_interval(datetime(2026, 12, 19, 3, 0, tzinfo=timezone.utc)), 600)    # Saturday

    def test_a_failed_read_writes_nothing(self):
        def broken():
            raise OSError('down')
        self.assertEqual(db_mod.rss_once('x', now=SEOUL_NOON, reader=broken, connect=lambda _p: _Keep(self.db)), 0)
        self.assertEqual(db_mod.STATE['lastRss'], 'error')


class _Keep:
    """Hands the in-memory database to rss_once without letting it close it."""
    def __init__(self, db):
        self.db = db

    def __getattr__(self, name):
        return getattr(self.db, name)

    def close(self):
        pass


class OpenDart(unittest.TestCase):
    def setUp(self):
        self.db = od.connect(':memory:')
        for ticker, number, title in db_mod.rss_filings(RSS):
            db_mod.store(self.db, ticker, number, title, 'rss')

    def test_no_key_no_request(self):
        with mock.patch.dict(os.environ, {'OPENDART_API_KEY': ''}):
            self.assertEqual(db_mod.run_enrich(self.db), 'no-key')
            self.assertFalse(od.dart_key_set())

    def test_list_backfill_decision_figures_and_result_total(self):
        log, documents = [], []

        def document(number):
            documents.append(number)
            return API.get(f'document_{number}', '')
        detail = db_mod.run_enrich(self.db, call_fn=fake_call(log), today=TODAY, document_fn=document)
        self.assertEqual(detail, 'listed=1:enriched=3')   # the Aug 19 decision the RSS never saw; two decisions and one result filled
        self.assertTrue(all(p['bgn_de'] == '20251217' and p['end_de'] == '20261217' for _, p in log))
        self.assertEqual(len(log), 8)    # 2 lists + 2 decision reads per company: well inside DART's daily limit at every 15 minutes
        self.assertNotIn('crtfc_key', json.dumps(log))
        self.assertEqual(sorted(documents), ['20261012000421', '20261026000259'])
        rows = {r['date']: r for r in od.public_payload(self.db, companies={}, today=TODAY)['buybacks'] if r['ticker'] == 'SKHY'}
        self.assertEqual((rows['2026-10-28']['amount'], rows['2026-10-28']['start'], rows['2026-10-28']['end']), (1.5e12, '2026-10-29', '2027-01-28'))
        self.assertEqual(rows['2026-08-19']['amount'], 2e12)
        done = rows['2026-10-26']
        self.assertEqual((done['kind'], done['amount'], done['plannedEnd']), ('completed', 1.95e12, '2026-12-18'))  # 53 days early
        samsung = [r for r in od.public_payload(self.db, companies={}, today=TODAY)['buybacks'] if r['ticker'] == 'SSNLF']
        self.assertTrue(samsung and all(r['amount'] is None for r in samsung))   # never an invented amount
        # a report whose total could not be read is tried a few times, then left without an amount
        for _ in range(db_mod.DOCUMENT_TRIES + 2):
            db_mod.run_enrich(self.db, call_fn=fake_call([]), today=TODAY, document_fn=document)
        self.assertEqual(documents.count('20261012000421'), db_mod.DOCUMENT_TRIES)

    def test_acquired_total_only_when_one_total_is_stated(self):
        self.assertEqual(db_mod.acquired_total('취득가액 총액 1,950,000,000,000 원'), 1.95e12)
        self.assertEqual(db_mod.acquired_total('총 취득금액 : 2,000,000,000,000원 (보통주)'), 2e12)
        self.assertIsNone(db_mod.acquired_total('취득가액 총액 1,000,000,000 원 ... 취득가액 총액 2,000,000,000 원'))
        self.assertIsNone(db_mod.acquired_total('취득 주식수 1,000,000'))

    def test_trust_decision_fields(self):
        item = {'ctr_prc': '3,000,000,000,000', 'ctr_pd_bgd': '2026.11.01', 'ctr_pd_edd': '2027.05.01', 'ctr_pp': '주주가치 제고'}
        self.assertEqual(db_mod.decision_details(item, 1), (3e12, '2026-11-01', '2027-05-01', '주주가치 제고'))

    def test_run_due_skips_the_dart_job_without_a_key(self):
        with mock.patch.dict(os.environ, {'OPENDART_API_KEY': ''}), mock.patch.object(od, 'run_job') as run, \
                mock.patch.object(od, 'last_success', return_value='2999-01-01T00:00:00Z'):
            od.run_due(':memory:')
        run.assert_not_called()
        with mock.patch.dict(os.environ, {'OPENDART_API_KEY': 'a' * 40}), mock.patch.object(od, 'run_job') as run, \
                mock.patch.object(od, 'last_success', side_effect=lambda _db, job: None if job == 'dart' else '2999-01-01T00:00:00Z'):
            od.run_due(':memory:')
        self.assertEqual([c.args[1] for c in run.call_args_list], ['dart'])


if __name__ == '__main__':
    unittest.main()
