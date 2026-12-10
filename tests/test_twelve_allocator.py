"""The single Twelve Data credit allocator (scripts/research/twelve_allocator.py) and its endpoint POST /twelve/lease."""
import json
import os
from pathlib import Path
import sys
import threading
from types import SimpleNamespace
import unittest
from unittest.mock import patch
from urllib.error import HTTPError
from urllib.request import Request, urlopen

sys.path.insert(0, str(Path(__file__).resolve().parents[1] / 'scripts/research'))
import service
import twelve_allocator as ta

T0 = 1_795_000_020.0  # 20 seconds into a minute


class Clock:
    def __init__(self, t=T0):
        self.t = t

    def __call__(self):
        return self.t


class Allocator(unittest.TestCase):
    def setUp(self):
        self.addCleanup(lambda: setattr(ta, '_installed', None))

    def test_grants_all_or_nothing_under_each_tier_and_counts_them(self):
        clock, used = Clock(), {'n': 400}
        a = ta.Allocator(read_meter=lambda: used['n'], clock=clock)
        self.assertTrue(a.grant(70, 'user'))     # 400 + 1 (the reading) + 70 = 471 <= 480
        self.assertFalse(a.grant(10, 'user'))    # 481 > 480
        self.assertFalse(a.grant(1, 'background'))
        self.assertTrue(a.grant(100, 'critical'))
        self.assertFalse(a.grant(30, 'critical'))
        self.assertFalse(a.grant(0, 'user'))
        self.assertFalse(a.grant(5, 'everything'))
        self.assertFalse(a.grant(ta.MAX_COST + 1, 'critical'))

    def test_the_meter_is_read_every_few_seconds_and_a_new_minute_starts_from_its_own_reading(self):
        clock, reads = Clock(), []
        a = ta.Allocator(read_meter=lambda: reads.append(clock.t) or 470, clock=clock)
        self.assertFalse(a.grant(20, 'user'))
        a.grant(5, 'user')
        self.assertEqual(len(reads), 1)
        clock.t = T0 + 41  # the next minute
        self.assertTrue(a.grant(5, 'user'))  # 470 + 1 + 5: the previous minute's grants are not carried over
        self.assertEqual(len(reads), 2)

    def test_an_unreadable_meter_falls_back_to_the_own_count_under_the_plan(self):
        # Owner, Dec 10 (twelve-stop-1210): Twelve Data's usage API failed from 05:16Z and every price on the site stopped.
        a = ta.Allocator(read_meter=lambda: None, clock=Clock())
        self.assertTrue(a.grant(1, 'user'))  # members first
        self.assertEqual(a.usage(), 1)
        for _ in range(8):
            self.assertTrue(a.grant(50, 'user'))
        self.assertFalse(a.grant(80, 'user'))  # 401 + 80 is over the members' ceiling of 480: the plan still applies
        self.assertTrue(a.grant(79, 'user'))
        self.assertFalse(a.grant(1, 'warm'))  # the jobs still yield to members
        self.assertEqual(a.stats['unknownMeter'], 12)

    def test_a_meter_failure_is_kept_without_the_key(self):
        body = json.dumps({'code': 500, 'message': 'Quota API is not available', 'status': 'error'}).encode()
        def fail(request, timeout):
            raise ta.urllib.error.HTTPError(request.full_url, 500, 'Internal Server Error', {}, __import__('io').BytesIO(body))
        with patch.object(ta.urllib.request, 'urlopen', fail):
            self.assertIsNone(ta.read_provider_meter({'TWELVE_DATA_API_KEY': 'k' * 32}))
        self.assertEqual(ta.METER_FAILURE, {'reason': 'http-500', 'message': 'Quota API is not available'})
        self.assertNotIn('k' * 32, json.dumps(ta.METER_FAILURE))

    def test_many_threads_asking_at_once_never_pass_the_ceiling(self):
        a = ta.Allocator(read_meter=lambda: 0, clock=Clock())
        granted = []

        def ask():
            for _ in range(50):
                if a.grant(3, 'user'):
                    granted.append(3)
        threads = [threading.Thread(target=ask) for _ in range(20)]
        for t in threads:
            t.start()
        for t in threads:
            t.join()
        self.assertLessEqual(1 + sum(granted), ta.CEILING['user'])
        self.assertGreater(sum(granted), ta.CEILING['user'] - 4)

    def test_the_monitors_own_calls_are_counted_and_its_usage_reads_come_from_the_allocator(self):
        clock = Clock()
        a = ta.install(ta.Allocator(read_meter=lambda: 300, clock=clock))
        self.assertEqual(ta.intercept('api_usage', {}), {'current_usage': 301})
        self.assertIsNone(ta.intercept('quote', {'symbol': 'NVDA'}))
        ta.spent('quote', {'symbol': 'NVDA,MU,AVGO'})
        ta.spent('statistics', {'symbol': 'NVDA'})
        self.assertEqual(a.usage(), 301 + 3 + 50)
        self.assertFalse(a.grant(130, 'user'))  # 354 + 130 > 480

    def test_price_alerts_and_value_check_clients_go_through_it(self):
        for name in ('price_alerts.py', 'value_check.py'):
            source = (Path(__file__).resolve().parents[1] / 'scripts/research' / name).read_text()
            self.assertRegex(source, r"twelve_allocator\.intercept\(path, params(, tier='background')?\)", name)
            self.assertIn('twelve_allocator.spent(path, params)', source, name)


class MembersFirst(unittest.TestCase):
    """Production log, Nov 25: the comparison's job took ~455 credits at the start of every minute and left members ~25 under 480."""

    def test_the_jobs_always_leave_members_the_minimum_reserve(self):
        a = ta.Allocator(read_meter=lambda: 0, clock=Clock())
        self.assertEqual(a.ceiling('warm'), ta.CEILING['user'] - ta.MEMBER_RESERVE_MIN)
        for _ in range(4):
            self.assertTrue(a.grant(100, 'warm'))  # 1 + 400
        self.assertFalse(a.grant(50, 'warm'))     # 451 > 420
        self.assertTrue(a.grant(79, 'user'))      # members still have 480 - 401 = 79
        self.assertLessEqual(ta.CEILING['warm'] + ta.MEMBER_RESERVE_MIN, ta.CEILING['user'])

    def test_the_warm_job_yields_to_what_members_asked_for_in_the_last_minutes(self):
        clock = Clock()
        a = ta.Allocator(read_meter=lambda: 0, clock=clock)
        for _ in range(10):
            self.assertTrue(a.grant(12, 'user'))   # members asked 120 credits this minute
        clock.t += 60                               # the next minute: a reserve of 2 × 120 for members
        self.assertEqual(a.ceiling('warm'), ta.CEILING['user'] - 240)
        self.assertEqual(a.ceiling('background'), ta.CEILING['user'] - 240)
        self.assertEqual(a.ceiling('critical'), ta.CEILING['critical'])
        self.assertTrue(a.grant(100, 'warm'))
        self.assertTrue(a.grant(100, 'warm'))
        self.assertFalse(a.grant(50, 'warm'))       # 201 + 50 > 240
        clock.t += 60 * ta.MEMBER_WINDOW            # members gone for five minutes: back to the minimum reserve
        self.assertEqual(a.ceiling('warm'), ta.CEILING['warm'])

    def test_a_refused_member_stops_the_jobs_for_the_next_minutes(self):
        clock = Clock()
        a = ta.Allocator(read_meter=lambda: 470, clock=clock)
        self.assertFalse(a.grant(24, 'user'))
        self.assertEqual(a.ceiling('warm'), 0)
        clock.t += 60
        self.assertFalse(a.grant(1, 'warm'))
        self.assertFalse(a.grant(1, 'background'))
        self.assertTrue(a.grant(5, 'user'))
        clock.t += 60 * ta.MEMBER_WINDOW
        self.assertGreater(a.ceiling('warm'), 0)

    def test_the_fast_refresh_is_capped_a_minute_and_never_stops_the_jobs(self):
        clock = Clock()
        a = ta.Allocator(read_meter=lambda: 0, clock=clock)
        self.assertTrue(a.grant(100, 'fast'))
        self.assertFalse(a.grant(100, 'fast'))     # 200 > FAST_PER_MINUTE (160)
        self.assertTrue(a.grant(60, 'fast'))       # exactly 160
        self.assertFalse(a.grant(1, 'fast'))
        clock.t += 60
        # The refused fast asks are not a member's refusal: the jobs keep a ceiling, lowered only by the refresh's (capped) asks.
        self.assertEqual(a.ceiling('warm'), ta.CEILING['user'] - ta.FAST_PER_MINUTE)
        self.assertTrue(a.grant(12, 'fast'))       # a new minute: the cap starts again
        clock.t += 60 * ta.MEMBER_WINDOW
        self.assertEqual(a.ceiling('warm'), ta.CEILING['warm'])

    def test_a_viewed_stocks_refresh_goes_through_on_a_busy_session_minute(self):
        # Production, Nov 27 16:11 UTC: the minute's usage was past the old fast ceiling (200), so 4 of 5 refreshes were refused.
        clock = Clock()
        used = {'n': 300}
        a = ta.Allocator(read_meter=lambda: used['n'], clock=clock)
        self.assertTrue(a.grant(1, 'fast'))        # 301 + 1 <= 450
        self.assertEqual(ta.CEILING['fast'], 450)
        self.assertLess(ta.CEILING['fast'], ta.CEILING['user'])
        self.assertLessEqual(ta.CEILING['critical'] + 10, ta.PLAN_CREDITS_PER_MINUTE)
        used['n'] = 445
        clock.t += 60
        self.assertFalse(a.grant(12, 'fast'))      # past 450: the one-minute copy stays
        self.assertTrue(a.grant(12, 'user'))       # members' own reads still fit under 480

    def test_the_jobs_leave_room_for_the_fast_refresh_and_members(self):
        clock = Clock()
        a = ta.Allocator(read_meter=lambda: 0, clock=clock)
        for _ in range(4):
            self.assertTrue(a.grant(12, 'fast'))   # 48 asked for the 15-second refresh
        for _ in range(5):
            self.assertTrue(a.grant(10, 'user'))   # 50 asked by members
        clock.t += 60
        self.assertEqual(a.ceiling('warm'), ta.CEILING['user'] - (2 * 50 + 48))
        self.assertEqual(a.ceiling('background'), ta.CEILING['user'] - (2 * 50 + 48))

    def test_the_monitors_background_jobs_see_the_lowered_ceiling(self):
        clock = Clock()
        a = ta.install(ta.Allocator(read_meter=lambda: 100, clock=clock))
        self.addCleanup(lambda: setattr(ta, '_installed', None))
        self.assertEqual(ta.intercept('api_usage', {}, tier='background'), {'current_usage': 101})
        for _ in range(10):
            a.grant(15, 'user')                     # 150 asked: reserve 300, background ceiling 480 - 300 = 180
        self.assertEqual(ta.intercept('api_usage', {}), {'current_usage': 251})
        self.assertEqual(ta.intercept('api_usage', {}, tier='background'), {'current_usage': 251 + 400 - 180})

    def test_one_summary_line_a_minute_by_tier_and_caller_without_keys(self):
        clock, lines = Clock(), []
        a = ta.Allocator(read_meter=lambda: 10, clock=clock)
        a.log = lambda text, flush=False: lines.append(json.loads(text))
        a.grant(12, 'user', 'quote')
        a.grant(50, 'warm', 'compare-statistics')
        a.grant(100, 'user', 'https://api.twelvedata.com/x?apikey=secret')  # not a label: counted under its tier
        a.record(7)
        self.assertEqual(lines, [])
        clock.t += 60
        a.grant(1, 'user', 'quote')
        self.assertEqual(len(lines), 1)
        line = lines[0]
        self.assertEqual(line['event'], 'twelve-minute')
        self.assertEqual(line['granted'], {'user:quote': 12, 'warm:compare-statistics': 50, 'user': 100})
        self.assertEqual(line['monitor'], 7)
        self.assertEqual(line['meter'], 10)
        self.assertNotIn('secret', json.dumps(line))


    def test_a_pressure_line_and_health_counts_when_members_are_refused_or_the_meter_reaches_80_percent(self):
        """Launch audit, Dec 7: nothing said when the plan's minute ran short. A minute whose meter reached 80% of the plan, or in which
        members were refused, prints one twelve-pressure line; /health counts such minutes over the last hour (aggregate counts only)."""
        clock, used, lines = Clock(), {'n': 100}, []
        a = ta.Allocator(read_meter=lambda: used['n'], clock=clock)
        a.log = lambda text, flush=False: lines.append(json.loads(text))
        a.grant(10, 'user', 'quote')
        clock.t += 60
        a.grant(10, 'user', 'quote')                      # a quiet minute: no pressure line
        self.assertEqual([l['event'] for l in lines], ['twelve-minute'])
        used['n'] = 500                                     # 82% of 610
        clock.t += 60
        a.grant(10, 'warm', 'compare-statistics')
        self.assertFalse(a.grant(30, 'user', 'quote'))      # 500 + 1 + 30 > 480: a member refused
        used['n'] = 100
        clock.t += 60
        a.grant(1, 'user', 'quote')
        pressure = [l for l in lines if l['event'] == 'twelve-pressure']
        self.assertEqual(len(pressure), 1)
        self.assertEqual((pressure[0]['meterPeak'], pressure[0]['memberRefused'], pressure[0]['plan']), (500, 30, 610))
        status = a.public_status()
        self.assertEqual((status['pressureMinutes'], status['memberRefusedMinutes'], status['memberRefusedCredits'], status['meterPeak']), (1, 1, 30, 500))
        self.assertEqual(status['memberReserve'], ta.CEILING['user'])
        clock.t += 60 * (ta.PRESSURE_WINDOW + 1)
        a.grant(1, 'user', 'quote')
        self.assertEqual(a.public_status()['pressureMinutes'], 0, 'an hour later the minute has left the window')
        self.assertNotIn('apikey', json.dumps(lines))

class Endpoint(unittest.TestCase):
    def test_only_the_sites_server_token_and_a_valid_request_get_an_answer(self):
        server = service.ThreadingHTTPServer(('127.0.0.1', 0), service.Handler)
        server.app = SimpleNamespace()
        threading.Thread(target=server.serve_forever, daemon=True).start()
        url = f'http://127.0.0.1:{server.server_port}/twelve/lease'
        previous = ta._installed
        ta.install(ta.Allocator(read_meter=lambda: 470, clock=Clock()))
        post = lambda body, auth='Bearer synthetic-site-token': urlopen(Request(url, method='POST', data=json.dumps(body).encode(), headers={'Authorization': auth, 'Content-Type': 'application/json'}), timeout=3)
        try:
            with patch.dict(os.environ, {'RESEARCH_API_TOKEN': 'synthetic-site-token'}):
                with self.assertRaises(HTTPError) as error:
                    post({'cost': 1, 'tier': 'user'}, auth='Bearer wrong')
                self.assertEqual(error.exception.code, 401)
                with post({'cost': 5, 'tier': 'user', 'caller': 'quote'}) as response:
                    self.assertEqual(json.loads(response.read()), {'ok': True, 'granted': True})
                with post({'cost': 50, 'tier': 'user'}) as response:
                    self.assertEqual(json.loads(response.read()), {'ok': True, 'granted': False})
            ta._installed = None
            with patch.dict(os.environ, {'RESEARCH_API_TOKEN': 'synthetic-site-token'}), self.assertRaises(HTTPError) as error:
                post({'cost': 1, 'tier': 'user'})
            self.assertEqual(error.exception.code, 503)
        finally:
            ta._installed = previous
            server.shutdown()

    def test_resolute_lease_token_opens_only_its_jobs_tiers(self):
        server = service.ThreadingHTTPServer(('127.0.0.1', 0), service.Handler)
        server.app = SimpleNamespace()
        threading.Thread(target=server.serve_forever, daemon=True).start()
        url = f'http://127.0.0.1:{server.server_port}/twelve/lease'
        previous = ta._installed
        ta.install(ta.Allocator(read_meter=lambda: 100, clock=Clock()))
        resolute = 'r' * 40
        post = lambda body, auth: urlopen(Request(url, method='POST', data=json.dumps(body).encode(), headers={'Authorization': auth, 'Content-Type': 'application/json'}), timeout=3)
        try:
            with patch.dict(os.environ, {'RESEARCH_API_TOKEN': 'synthetic-site-token', 'RESOLUTE_TWELVE_LEASE_TOKEN': resolute}):
                with post({'cost': 50, 'tier': 'critical', 'caller': 'resolute-closes'}, 'Bearer ' + resolute) as response:
                    self.assertEqual(json.loads(response.read()), {'ok': True, 'granted': True})
                with self.assertRaises(HTTPError) as error:  # a member page's tier is never RESOLUTE's
                    post({'cost': 1, 'tier': 'user'}, 'Bearer ' + resolute)
                self.assertEqual(error.exception.code, 400)
                with self.assertRaises(HTTPError) as error:
                    post({'cost': 1, 'tier': 'critical'}, 'Bearer ' + 'x' * 40)
                self.assertEqual(error.exception.code, 401)
                # The meter cannot be read: the minute is judged on the allocator's own count (Dec 10).
                ta._installed = ta.Allocator(read_meter=lambda: None, clock=Clock())
                with post({'cost': 50, 'tier': 'critical'}, 'Bearer ' + resolute) as response:
                    self.assertEqual(json.loads(response.read()), {'ok': True, 'granted': True})
            self.assertEqual(ta.Allocator(read_meter=lambda: None, clock=Clock()).decide(5, 'user'), 'granted')
            self.assertEqual(ta.Allocator(read_meter=lambda: 600, clock=Clock()).decide(5, 'user'), 'refused')
            self.assertEqual(ta.Allocator(read_meter=lambda: 0, clock=Clock()).decide(5, 'user'), 'granted')
            # A short token, or one equal to another monitor token, opens nothing.
            self.assertFalse(ta.resolute_token_ok('Bearer short', {'RESOLUTE_TWELVE_LEASE_TOKEN': 'short'}))
            self.assertFalse(ta.resolute_token_ok('Bearer ' + resolute, {'RESOLUTE_TWELVE_LEASE_TOKEN': resolute, 'RESOLUTE_PUSH_TOKEN': resolute}))
            self.assertTrue(ta.resolute_token_ok('Bearer ' + resolute, {'RESOLUTE_TWELVE_LEASE_TOKEN': resolute}))
        finally:
            ta._installed = previous
            server.shutdown()


if __name__ == '__main__':
    unittest.main()
