"""Scheduled-release burst polling and owner alerts (owner request, Oct 8)."""
from datetime import datetime, timedelta, timezone
import json
import os
import sqlite3
import tempfile
import unittest
from unittest.mock import patch

import release_watch as watch
import signals

AT = datetime(2026, 10, 14, 12, 30, tzinfo=timezone.utc)
CPI = {'id': 'cpi-2026-10-14', 'kind': 'economic', 'indicator': 'cpi', 'phase': 'release', 'at': AT,
       'titleJa': '米国CPI（消費者物価指数）'}
ASML = {'id': 'asml-q3-2026-release', 'kind': 'earnings', 'ticker': 'ASML', 'phase': 'release',
        'at': AT - timedelta(hours=7, minutes=30), 'titleJa': 'ASML 決算発表（2026年Q3）'}
CALL = {'id': 'lrcx-call', 'kind': 'earnings', 'ticker': 'LRCX', 'phase': 'call', 'at': AT, 'titleJa': 'Lam 決算説明会'}


def iso(value):
    return value.isoformat().replace('+00:00', 'Z')


class ReleaseWatchTests(unittest.TestCase):
    def setUp(self):
        self.temp = tempfile.TemporaryDirectory()
        self.addCleanup(self.temp.cleanup)
        self.db = sqlite3.connect(os.path.join(self.temp.name, 'db.sqlite'))
        self.db.row_factory = sqlite3.Row
        self.addCleanup(self.db.close)
        self.db.execute('''CREATE TABLE push_devices (id TEXT PRIMARY KEY, subscription TEXT NOT NULL,
          tickers TEXT NOT NULL, language TEXT NOT NULL, since REAL NOT NULL, active INTEGER NOT NULL DEFAULT 1,
          owner_id TEXT, access_until REAL)''')
        self.db.execute("INSERT INTO push_devices VALUES('owner','{\"endpoint\":\"o\"}','[]','ja',0,1,?,NULL)",
                        (watch.OWNER_MEMBER_ID,))
        self.db.execute("INSERT INTO push_devices VALUES('member','{\"endpoint\":\"m\"}','[\"*\"]','ja',0,1,'user_member',NULL)")
        self.sent = []

    def transport(self, subscription, message):
        self.sent.append((subscription['endpoint'], message))
        return 201

    def test_shipped_schedule_mirrors_the_calendar_and_parses(self):
        events = watch.load_schedule()
        self.assertTrue(any(e['id'] == 'cpi-2026-10-14' and e['at'] == AT for e in events))
        self.assertTrue(all(e['phase'] in {'release', 'call'} for e in events))

    def test_every_shipped_economic_release_is_watched_for_the_missing_alert(self):
        # Dec 2: ADP's calendar row was dropped here (only jobs, CPI, PPI and PCE were kept), so November's ADP result never appeared
        # and no 「⚠ 未掲載」 came. Every indicator release the schedule ships, timed calendar row or alert-only, must survive loading.
        shipped = json.loads(watch.SCHEDULE_PATH.read_text())
        economic = [e for e in [*shipped['events'], *shipped['alertOnly']] if e['kind'] == 'economic' and e['phase'] == 'release']
        loaded = {e['id'] for e in watch.load_schedule()}
        self.assertEqual([e['id'] for e in economic if e['id'] not in loaded], [])
        indicators = {e['indicator'] for e in economic}
        self.assertLessEqual({'jobs', 'cpi', 'ppi', 'pce', 'adp', 'ism', 'ismsvc', 'fomc', 'gdp', 'retail', 'claims'}, indicators)
        self.assertIn('adp-2026-12-02', loaded)

    def test_ism_services_alerts_after_fifteen_minutes_like_manufacturing(self):
        # Dec 6 (owner): ISM非製造業景況指数 is watched like ISM製造業景況指数. The dates are ISM's own (the November reports, Dec 1 and Dec 3).
        loaded = {e['id']: e for e in watch.load_schedule()}
        services, manufacturing = loaded['ismsvc-release-2027-01-07'], loaded['ism-release-2027-01-05']
        self.assertEqual((services['at'], services['titleJa']), (datetime(2027, 1, 7, 15, 0, tzinfo=timezone.utc), 'ISM非製造業景況指数'))
        self.assertEqual(manufacturing['at'], datetime(2027, 1, 5, 15, 0, tzinfo=timezone.utc))
        self.assertNotIn('ism-release-2027-01-04', loaded)
        self.assertEqual(sorted(i for i in loaded if i.startswith('ismsvc-')),
                         ['ismsvc-release-2026-12-03', 'ismsvc-release-2027-01-07', 'ismsvc-release-2027-02-03', 'ismsvc-release-2027-03-03'])
        at = services['at']
        # the manufacturing result of the same month is not the services result
        payload = {'eventResults': [{'id': 'ism-2027-01', 'releasedAt': '2027-01-05T15:00:30+00:00'},
                                    {'id': 'ismsvc-2026-12', 'releasedAt': '2026-12-03T15:00:00+00:00'}]}
        self.assertEqual(watch.check(self.db, payload, at + timedelta(minutes=14, seconds=59), self.transport, [services]), [])
        alerts = watch.check(self.db, payload, at + timedelta(minutes=15), self.transport, [services])
        self.assertEqual([(a['kind'], a['delivered']) for a in alerts], [('missing', 1)])
        self.assertEqual(self.sent[0][1]['title'], '【異常】結果が未掲載：ISM非製造業景況指数')
        self.assertIn('予定時刻から15分', self.sent[0][1]['body'])
        self.db.execute('DELETE FROM release_watch_alerts')
        stored = {'eventResults': [{'id': 'ismsvc-2027-01', 'releasedAt': '2027-01-07T15:03:00+00:00'}]}
        alerts = watch.check(self.db, stored, at + timedelta(minutes=4), self.transport, [services])
        self.assertEqual([(a['kind'], a['delaySeconds']) for a in alerts], [('published', 180)])
        self.assertEqual(watch.burst_routes(at, [services]), set())
        # and the services result never counts for manufacturing
        self.assertEqual(watch.matches(manufacturing, {'eventResults': [{'id': 'ismsvc-2027-01', 'releasedAt': '2027-01-07T15:03:00+00:00'}]}), [])

    def test_a_watched_indicator_without_a_stored_result_alerts_the_owner_after_its_grace(self):
        at = datetime(2026, 12, 2, 13, 15, tzinfo=timezone.utc)
        adp = {'id': 'adp-2026-12-02', 'kind': 'economic', 'indicator': 'adp', 'phase': 'release', 'at': at, 'titleJa': 'ADP雇用統計（11月）'}
        # A preview that merely names ADP, and October's stored result, are not November's result.
        payload = {'officialUpdates': [{'title': 'ADP preview: economists expect 50,000', 'newsCategory': 'economic',
                                        'publishedAt': iso(at + timedelta(minutes=1))}],
                   'eventResults': [{'id': 'adp-2026-10', 'releasedAt': '2026-11-04T13:15:12+00:00'},
                                    {'id': 'expected-jobs-2026-11', 'releasedAt': iso(at + timedelta(minutes=2))}]}
        self.assertEqual(watch.check(self.db, payload, at + timedelta(minutes=14, seconds=59), self.transport, [adp]), [])
        alerts = watch.check(self.db, payload, at + timedelta(minutes=15), self.transport, [adp])
        self.assertEqual([(a['kind'], a['delivered']) for a in alerts], [('missing', 1)])
        self.assertEqual(self.sent[0][1]['title'], '【異常】結果が未掲載：ADP雇用統計（11月）')
        self.assertIn('予定時刻から15分', self.sent[0][1]['body'])
        # The ADP watch's stored result counts as published (recorded, not pushed), and no burst polls X for it.
        self.db.execute('DELETE FROM release_watch_alerts')
        stored = {'eventResults': [{'id': 'adp-2026-11', 'releasedAt': '2026-12-02T13:15:30+00:00'}]}
        alerts = watch.check(self.db, stored, at + timedelta(minutes=4), self.transport, [adp])
        self.assertEqual([(a['kind'], a['delaySeconds']) for a in alerts], [('published', 30)])
        self.assertEqual(watch.burst_routes(at, [adp]), set())

    def test_the_alert_only_indicators_alert_from_their_readers_results(self):
        at = datetime(2026, 12, 9, 19, 0, tzinfo=timezone.utc)
        fomc = {'id': 'fomc-2026-12-09-statement', 'kind': 'economic', 'indicator': 'fomc', 'phase': 'release', 'at': at, 'titleJa': 'FOMC 声明発表'}
        claims = {'id': 'claims-release-2026-12-10', 'kind': 'economic', 'indicator': 'claims', 'phase': 'release',
                  'at': datetime(2026, 12, 10, 13, 30, tzinfo=timezone.utc), 'titleJa': '米国新規失業保険申請件数'}
        self.assertEqual(watch.check(self.db, {}, at + timedelta(minutes=4, seconds=59), self.transport, [fomc]), [])
        self.assertEqual([a['kind'] for a in watch.check(self.db, {}, at + timedelta(minutes=5), self.transport, [fomc])], ['missing'])
        payload = {'eventResults': [{'id': 'claims-2026-12-05', 'releasedAt': '2026-12-10T13:30:00+00:00'}]}
        self.assertEqual([a['kind'] for a in watch.check(self.db, payload, claims['at'] + timedelta(minutes=1), self.transport, [claims])],
                         ['published'])

    def test_burst_covers_one_minute_before_to_fifteen_after_a_release_only(self):
        self.assertEqual(watch.burst_routes(AT - timedelta(seconds=61), [CPI]), set())
        self.assertEqual(watch.burst_routes(AT - timedelta(seconds=60), [CPI]), {'x-wallstengine', 'bls-cpi'})
        self.assertEqual(watch.burst_routes(AT + timedelta(minutes=15), [CPI]), {'x-wallstengine', 'bls-cpi'})
        self.assertEqual(watch.burst_routes(AT + timedelta(minutes=16), [CPI]), set())
        self.assertEqual(watch.burst_routes(AT, [CALL]), set())
        self.assertEqual(watch.burst_routes(ASML['at'], [ASML]), {'x-wallstengine', 'x-tipranks', 'x-tradethenews'})

    def test_burst_route_polls_every_ten_seconds_and_skips_fair_share_pacing(self):
        source = {'id': 'x-wallstengine', 'format': 'x-api', 'intervalSeconds': 30}
        with patch.object(watch, 'load_schedule', return_value=[CPI]):
            self.assertEqual(signals.source_interval_seconds(source, AT), 10)
            self.assertEqual(signals.source_interval_seconds(source, AT + timedelta(hours=1)), 30)

    def test_missing_result_alerts_only_the_owner_once_after_three_minutes(self):
        self.assertEqual(watch.check(self.db, {}, AT + timedelta(minutes=2, seconds=59), self.transport, [CPI]), [])
        alerts = watch.check(self.db, {}, AT + timedelta(minutes=3), self.transport, [CPI])
        self.assertEqual([(a['kind'], a['delivered']) for a in alerts], [('missing', 1)])
        self.assertEqual([endpoint for endpoint, _ in self.sent], ['o'])
        self.assertIn('未掲載', self.sent[0][1]['title'])
        self.assertEqual(watch.check(self.db, {}, AT + timedelta(minutes=4), self.transport, [CPI]), [])

    def test_publication_reports_delay_from_the_scheduled_time(self):
        payload = {'resultBriefs': [{'kind': 'economic', 'ticker': 'ECON', 'titleEn': 'CPI MoM: actual 0.3%',
                                     'titleJa': 'CPI 前月比：結果 0.3%', 'publishedAt': iso(AT + timedelta(seconds=20)),
                                     'publicAt': iso(AT + timedelta(seconds=95))}]}
        alerts = watch.check(self.db, payload, AT + timedelta(minutes=2), self.transport, [CPI])
        self.assertEqual([(a['kind'], a['delaySeconds']) for a in alerts], [('published', 95)])
        # Dec 2: recorded with its delay, not pushed (the owner gets the member's own notice of the figure).
        self.assertEqual(self.sent, [])
        self.assertIn('1分35秒', watch.notification(CPI, 'published', 95)['body'])
        # A later poll neither re-sends nor reports it missing.
        self.assertEqual(watch.check(self.db, payload, AT + timedelta(minutes=5), self.transport, [CPI]), [])

    def test_unrelated_or_stale_results_do_not_count(self):
        payload = {'resultBriefs': [
            {'kind': 'economic', 'titleEn': 'Nonfarm payrolls: actual +29K', 'titleJa': '雇用者数',
             'publishedAt': iso(AT), 'publicAt': iso(AT)},
            {'kind': 'economic', 'titleEn': 'CPI MoM: actual 0.3%', 'titleJa': 'CPI',
             'publishedAt': iso(AT - timedelta(days=30)), 'publicAt': iso(AT - timedelta(days=30))},
            {'kind': 'earnings', 'ticker': 'ASMLX', 'titleEn': 'x', 'titleJa': 'x', 'publishedAt': iso(AT), 'publicAt': iso(AT)},
        ]}
        self.assertIsNone(watch.match(CPI, payload))
        self.assertIsNone(watch.match(ASML, payload))

    def test_official_earnings_release_counts_for_its_ticker(self):
        payload = {'officialUpdates': [{'tickers': ['ASML'], 'researchId': 'ir-result-9', 'title': 'ASML reports Q3',
                                        'publishedAt': iso(ASML['at']), 'observedAt': iso(ASML['at'] + timedelta(seconds=40))}]}
        self.assertEqual(watch.match(ASML, payload), ASML['at'] + timedelta(seconds=40))

    def test_call_event_is_due_at_the_call_and_accepts_earlier_results(self):
        payload = {'resultBriefs': [{'kind': 'earnings', 'ticker': 'LRCX', 'titleEn': 'x', 'titleJa': 'x',
                                     'publishedAt': iso(AT - timedelta(hours=1)), 'publicAt': iso(AT - timedelta(minutes=58))}]}
        alerts = watch.check(self.db, payload, AT - timedelta(minutes=50), self.transport, [CALL])
        self.assertEqual([(a['kind'], a['delaySeconds']) for a in alerts], [('published', -3480)])
        self.assertIn('前', watch.notification(CALL, 'published', -3480)['body'])
        self.assertEqual(watch.check(self.db, {}, AT - timedelta(seconds=1), None, [{**CALL, 'id': 'other'}]), [])
        self.assertEqual([a['kind'] for a in watch.check(self.db, {}, AT, None, [{**CALL, 'id': 'other'}])], ['missing'])

    def test_result_published_eight_hours_before_the_call_is_not_reported_missing(self):
        # Oct 14: ASML's release was 8 hours before its call; a 6-hour window sent a false alert.
        payload = {'resultBriefs': [{'kind': 'earnings', 'ticker': 'LRCX', 'titleEn': 'x', 'titleJa': 'x',
                                     'publishedAt': iso(AT - timedelta(hours=8)), 'publicAt': iso(AT - timedelta(hours=8) + timedelta(seconds=56))}]}
        self.assertEqual(watch.match(CALL, payload), AT - timedelta(hours=8) + timedelta(seconds=56))
        self.assertEqual([a['kind'] for a in watch.check(self.db, payload, AT, self.transport, [CALL])], ['published'])
        self.assertEqual(watch.notification(CALL, 'published', 0)['title'][:6], '【お知らせ】')
        # A result from the previous day is still not this call's result.
        old = {'resultBriefs': [{**payload['resultBriefs'][0], 'publishedAt': iso(AT - timedelta(hours=13))}]}
        self.assertIsNone(watch.match(CALL, old))

    def test_diagnostics_are_read_only_and_name_no_endpoints(self):
        before = list(self.db.iterdump())
        state = watch.diagnostics(self.db, AT - timedelta(minutes=30), [CPI])
        self.assertEqual(list(self.db.iterdump()), before)
        self.assertEqual(state['ownerDevices'], 1)
        self.assertEqual(state['next'][0]['event'], 'cpi-2026-10-14')
        self.assertNotIn('endpoint', json.dumps(state))

    def test_an_estimated_market_close_entry_waits_longer_and_replaces_the_call_alert(self):
        # Oct 15: after-close companies are watched from the close; the call entry stays quiet.
        close = {'id': 'msft-call-close', 'kind': 'earnings', 'ticker': 'MSFT', 'phase': 'release', 'at': AT,
                 'titleJa': 'Microsoft 決算（米国市場終了後）', 'approximate': True}
        call = {'id': 'msft-call', 'kind': 'earnings', 'ticker': 'MSFT', 'phase': 'call', 'at': AT + timedelta(hours=1, minutes=30),
                'titleJa': 'Microsoft 決算説明会'}
        events = [close, call]
        self.assertEqual(watch.check(self.db, {}, AT + timedelta(minutes=3), self.transport, events), [])
        self.assertEqual(watch.check(self.db, {}, AT + timedelta(minutes=9, seconds=59), self.transport, events), [])
        alerts = watch.check(self.db, {}, AT + timedelta(minutes=10), self.transport, events)
        self.assertEqual([(a['event'], a['kind']) for a in alerts], [('msft-call-close', 'missing')])
        self.assertIn('米国市場終了から10分', self.sent[-1][1]['body'])
        # The call entry raises nothing, not even once the call has started.
        self.assertEqual(watch.check(self.db, {}, call['at'] + timedelta(minutes=1), self.transport, events), [])
        payload = {'resultBriefs': [{'kind': 'earnings', 'ticker': 'MSFT', 'publishedAt': iso(AT + timedelta(minutes=2)),
                                     'publicAt': iso(AT + timedelta(minutes=2, seconds=5))}]}
        published = watch.notification(close, 'published', 125)
        self.assertIn('米国市場終了から2分05秒', published['body'])


    def test_published_earnings_result_is_recorded_without_a_second_owner_push(self):
        # Nov 24 (DELL): the owner got 「✅ 掲載」 at 21:06 and the member alert 「決算速報」 at 21:07 for one result. The earnings
        # 掲載 report is now recorded only; 未掲載 (a failure) still pushes, and so does a published indicator result.
        close = {'id': 'dell-call-close', 'kind': 'earnings', 'ticker': 'DELL', 'phase': 'release', 'at': AT,
                 'titleJa': 'Dell 決算（米国市場終了後）', 'approximate': True}
        payload = {'resultBriefs': [{'kind': 'earnings', 'ticker': 'DELL', 'titleEn': 'x', 'titleJa': 'x',
                                     'publishedAt': iso(AT + timedelta(minutes=6)), 'publicAt': iso(AT + timedelta(minutes=6, seconds=6))}]}
        alerts = watch.check(self.db, payload, AT + timedelta(minutes=7), self.transport, [close])
        self.assertEqual(alerts, [{'event': 'dell-call-close', 'kind': 'published', 'delaySeconds': 366, 'delivered': 0, 'pushed': False}])
        self.assertEqual(self.sent, [])
        self.assertEqual(watch.check(self.db, payload, AT + timedelta(minutes=12), self.transport, [close]), [])
        self.assertEqual([r[0] for r in self.db.execute('SELECT kind FROM release_watch_alerts')], ['published'])
        late = {**close, 'id': 'dell-late'}
        alerts = watch.check(self.db, {}, AT + timedelta(minutes=10), self.transport, [late])
        self.assertEqual([(a['kind'], a['delivered']) for a in alerts], [('missing', 1)])
        self.assertIn('未掲載', self.sent[-1][1]['title'])
        owner_alert = {**CALL, 'id': 'owner-economic', 'kind': 'economic', 'indicator': 'cpi', 'phase': 'release'}
        brief = {'kind': 'economic', 'titleEn': 'CPI MoM: actual 0.3%', 'titleJa': 'CPI', 'publishedAt': iso(AT), 'publicAt': iso(AT)}
        alerts = watch.check(self.db, {'resultBriefs': [brief]}, AT + timedelta(minutes=1), self.transport, [owner_alert])
        # Dec 2 (owner: 「いらない通知ばっかりきてうっとうしい」): an indicator's 掲載 is recorded only as well.
        self.assertEqual([(a['kind'], a['delivered'], a.get('pushed')) for a in alerts], [('published', 0, False)])

    def test_published_alert_carries_the_result_numbers(self):
        note = watch.notification(CPI, 'published', 43, '米国10月PPI：総合 前月比+0.3%')
        self.assertEqual(note['body'], '米国10月PPI：総合 前月比+0.3%（予定時刻から43秒）')
        self.assertEqual(note['url'], '/research/calendar')
        self.assertIn('結果を掲載しました', watch.notification(CPI, 'published', 43)['body'])

    def test_numbers_in_the_alert_come_only_from_the_bls_page_never_from_a_post(self):
        ppi = {'id': 'ppi-x', 'kind': 'economic', 'indicator': 'ppi', 'phase': 'release', 'at': AT, 'titleJa': '米国PPI'}
        post = {'publisher': 'Wall St Engine', 'url': 'https://x.com/wallstengine/status/1', 'newsCategory': 'economic', 'title': 'U.S. PPI',
                'translationJa': '米国PPI：コア前月比 0.3%、前年比 6.5%', 'publishedAt': iso(AT + timedelta(seconds=30)), 'observedAt': iso(AT + timedelta(seconds=31))}
        brief = {'kind': 'economic', 'titleJa': '米国PPI 前年比 6.5%', 'titleEn': 'PPI', 'publishedAt': iso(AT + timedelta(seconds=30)), 'publicAt': iso(AT + timedelta(seconds=31))}
        official = {'publisher': 'BLS', 'url': 'https://www.bls.gov/news.release/archives/ppi_11132026.htm', 'title': 'U.S. October PPI', 'translationJa': '米国10月PPI：総合 前月比+0.3%',
                    'publishedAt': iso(AT + timedelta(seconds=40)), 'observedAt': iso(AT + timedelta(seconds=41))}
        result = lambda payload: next((text for _when, text in watch.matches(ppi, payload) if text), '')
        for payload in ({'officialUpdates': [post]}, {'resultBriefs': [brief]}):
            alerts = watch.check(self.db, payload, AT + timedelta(minutes=1), self.transport, [ppi])
            self.assertEqual([a['kind'] for a in alerts], ['published'])
            self.assertNotIn('6.5', result(payload))
            self.db.execute('DELETE FROM release_watch_alerts')
        self.assertEqual(result({'officialUpdates': [post, official]}), '米国10月PPI：総合 前月比+0.3%')
        self.assertEqual(self.sent, [], 'Dec 2: a 掲載 report is recorded only')


class OwnerAccountsTests(unittest.TestCase):
    def test_devices_of_either_owner_account_receive_the_release_alerts(self):
        import sqlite3
        db = sqlite3.connect(':memory:')
        db.row_factory = sqlite3.Row
        db.execute('CREATE TABLE push_devices(id TEXT, subscription TEXT, active INTEGER, owner_id TEXT)')
        for index, owner in enumerate([watch.OWNER_MEMBER_ID, watch.PRODUCTION_OWNER_MEMBER_ID, 'user_someone_else', None]):
            db.execute('INSERT INTO push_devices VALUES(?,?,1,?)', (str(index), '{"endpoint":"e%d"}' % index, owner))
        self.assertEqual(len(watch.owner_devices(db)), 2)


if __name__ == '__main__':
    unittest.main()
