import base64
from contextlib import redirect_stdout
from datetime import datetime, timezone
from io import StringIO
import os
from pathlib import Path
import sys
import tempfile
import unittest
from unittest.mock import patch
sys.path.insert(0, str(Path(__file__).resolve().parents[1] / 'scripts/research'))
import web_push as push
import signals

def b64(value):
    return base64.urlsafe_b64encode(value).decode().rstrip('=')

def awake(db):
    """These fixtures run at 23:00 Japan time, inside the default おやすみモード; the older tests are about delivery, so each new device starts awake."""
    db.execute("CREATE TRIGGER IF NOT EXISTS test_awake AFTER INSERT ON push_devices BEGIN UPDATE push_devices SET quiet_on=0 WHERE id=NEW.id; END")
    return db

def subscription(host='fcm.googleapis.com'):
    return {'endpoint': f'https://{host}/push/test', 'keys': {'p256dh': b64(b'\x04' + b'k'*64), 'auth': b64(b'a'*16)}}

def event(ticker='MU', source='first'):
    return {'ticker':ticker,'firm':'BofA','previous':100,'latest':120,'publishedAt':'2026-09-26T14:00:00+00:00',
            'observedAt':'2026-09-26T14:00:01+00:00','source':source}

class PushTests(unittest.TestCase):
    def setUp(self):
        self.tmp=tempfile.TemporaryDirectory(); self.db=awake(push.connect(Path(self.tmp.name)/'push.sqlite'))
        self.now=datetime(2026,9,26,14,0,2,tzinfo=timezone.utc).timestamp()
        self.env=patch.dict(os.environ,{'WEB_PUSH_ALLOW_PILOT':'true','WEB_PUSH_ENABLED':'true','WEB_PUSH_PRIVATE_KEY':'test',
            'WEB_PUSH_PUBLIC_KEY':'test','WEB_PUSH_SUBJECT':'mailto:test@example.com'});self.env.start()
    def tearDown(self):
        self.env.stop();self.db.close();self.tmp.cleanup()
    def register(self, now=None):
        push.register(self.db,{'subscription':subscription(),'tickers':['MU'],'language':'ja'}, {'MU','NBIS'},self.now-10 if now is None else now)
    def member_payload(self, owner='user_owner'):
        return {'memberId': owner, 'accessExpiresAt': self.now+60, 'subscription': subscription(), 'allTargets': True}

    def result(self, ticker='TSM', period='Q3', published='2026-09-26T13:59:50+00:00', observed='2026-09-26T14:00:01+00:00'):
        return {'kind': 'earnings', 'ticker': ticker, 'period': period, 'titleJa': ticker + ' Q3決算：純利益NT$763.1B',
                'titleEn': ticker + ' Q3 earnings: Net income NT$763.1B', 'publishedAt': published, 'observedAt': observed}

    def test_earnings_results_reach_a_device_once_per_company_and_quarter_under_the_company_name(self):
        # Oct 15: results are pushed as soon as they are read, whichever account posted them first.
        push.register(self.db, {'subscription': subscription(), 'tickers': ['TSM'], 'language': 'ja'}, {'TSM', 'MU'}, self.now - 10)
        sent = []
        transport = lambda sub, payload: sent.append(payload) or 201
        first = push.deliver(self.db, [self.result(), self.result(period="Q3'26", published='2026-09-26T13:59:58+00:00')],
                             transport, self.now, wall_now=lambda: self.now)
        self.assertEqual((first['attempted'], first['accepted']), (1, 1))
        self.assertEqual(sent[0]['title'], 'TSMC · 決算速報')
        self.assertIn('純利益NT$763.1B', sent[0]['body'])
        self.assertEqual(sent[0]['url'], '/research/news')
        # Posted again later, or by another account: still one notification.
        again = push.deliver(self.db, [self.result(published='2026-09-26T14:00:00+00:00')], transport, self.now + 1, wall_now=lambda: self.now + 1)
        self.assertEqual(again['attempted'], 0)
        self.assertEqual(len(sent), 1)

    def test_skip_reasons_and_device_breakdown_explain_a_missing_earnings_push(self):
        # Nov 12: NBIS results were published and no phone was told, with no way to see why.
        push.SKIPS.clear(); push._LOGGED_SKIPS.clear()
        with patch.dict(os.environ, {'WEB_PUSH_ALLOW_PILOT': 'false'}):
            push.register(self.db, {'subscription': subscription(), 'tickers': ['NBIS'], 'language': 'ja'}, {'NBIS'}, self.now - 10)
            out = push.deliver(self.db, [self.result(ticker='NBIS')], lambda *a: 201, self.now, wall_now=lambda: self.now)
        self.assertEqual(out['attempted'], 0)
        self.assertEqual(out['earningsSkipsSinceStart'], {'device-without-member': 1})
        self.assertEqual((out['deviceBreakdown']['active'], out['deviceBreakdown']['withOwner']), (1, 0))
        push.SKIPS.clear()
        push.deliver(self.db, [self.result(ticker='NBIS', published='2026-09-26T13:00:00+00:00')], lambda *a: 201, self.now, wall_now=lambda: self.now)
        # pilot devices are allowed in this test environment: the late discovery is the reason now
        self.assertEqual(push.SKIPS.get('published-not-fresh'), 1)

    def test_one_result_line_per_earnings_flash_with_counts_and_skip_reasons(self):
        # Next earnings night: one line says company, quarter, how many devices were sent and why others were skipped.
        import io, json
        from contextlib import redirect_stdout
        push.SKIPS.clear(); push._LOGGED_SKIPS.clear(); push.RELEASE_SKIPS.clear()
        push.register(self.db, {'subscription': subscription(), 'tickers': ['TSM'], 'language': 'ja'}, {'TSM'}, self.now - 10)
        out = io.StringIO()
        with redirect_stdout(out):
            push.deliver(self.db, [self.result(), self.result(ticker='MU', published='2026-09-26T13:00:00+00:00')], lambda *a: 201, self.now, wall_now=lambda: self.now)
        lines = [json.loads(l) for l in out.getvalue().splitlines() if '"push-result"' in l]
        self.assertEqual(len(lines), 1)
        self.assertEqual((lines[0]['ticker'], lines[0]['sent'], lines[0]['accepted'], lines[0]['uncertain'], lines[0]['expired']), ('TSM', 1, 1, 0, 0))
        self.assertTrue(lines[0]['quarter'])
        self.assertNotIn('subscription', out.getvalue()); self.assertNotIn('endpoint', out.getvalue())
        self.assertEqual(push.RELEASE_SKIPS[('MU', lines[0]['quarter'])], {'published-not-fresh': 1})

    def test_an_outlook_only_brief_is_not_announced_as_a_result(self):
        brief = {'kind': 'earnings', 'ticker': 'TSM', 'period': 'Q4 2026', 'titleJa': 'TSM Q4 2026 会社見通し：売上高$52.30B-$54.30B',
                 'titleEn': 'TSM Q4 2026 guidance', 'publishedAt': '2026-10-15T07:24:00Z', 'observedAt': '2026-10-15T07:25:00Z',
                 'facts': [{'key': 'guidance-revenue', 'ja': 'x', 'en': 'x', 'value': '$52.30B-$54.30B'}]}
        self.assertIsNone(push.normalize_event(brief))
        self.assertIsNotNone(push.normalize_event({**brief, 'facts': [{'key': 'revenue', 'ja': 'x', 'en': 'x', 'value': '$1B'}]}))

    def test_earnings_results_respect_the_watched_companies_and_freshness(self):
        push.register(self.db, {'subscription': subscription(), 'tickers': ['MU'], 'language': 'ja'}, {'TSM', 'MU'}, self.now - 10)
        sent = []
        transport = lambda sub, payload: sent.append(payload) or 201
        # Another company, a late discovery and unusable data are never pushed.
        late = self.result(ticker='MU', published='2026-09-26T13:00:00+00:00')
        broken = {**self.result(ticker='MU'), 'period': 'unknown'}
        result = push.deliver(self.db, [self.result(), late, broken], transport, self.now, wall_now=lambda: self.now)
        self.assertEqual((result['attempted'], sent), (0, []))

    def test_member_ownership_and_expiry(self):
        payload = self.member_payload()
        push.register_member(self.db, payload, {'MU'}, self.now-10)
        self.assertTrue(push.member_action(self.db, payload, 'status', now=self.now)['registered'])
        other = self.member_payload('user_other')
        self.assertFalse(push.member_action(self.db, other, 'status', now=self.now)['registered'])
        for action in ['remove', 'test']:
            with self.assertRaises(ValueError):
                push.member_action(self.db, other, action, now=self.now)
        with self.assertRaises(ValueError):
            push.register_member(self.db, other, {'MU'}, self.now)
        for expiry in [self.now, True, float('nan')]:
            with self.assertRaises(ValueError):
                push.register_member(self.db, {**payload, 'accessExpiresAt': expiry}, {'MU'}, self.now)
        push.revoke_member(self.db, payload)
        self.assertFalse(push.member_action(self.db, payload, 'status', now=self.now)['registered'])

    def test_status_renews_a_lapsed_cache_from_the_current_membership(self):
        payload = self.member_payload()
        push.register_member(self.db, payload, {'MU'}, self.now - 10)
        later = self.now + 3 * 3600
        # The stored expiry has passed, but the member's access is still valid: the device stays on and the cache is renewed.
        with patch.object(push, 'member_expiry', return_value=later + 3600):
            self.assertTrue(push.member_action(self.db, payload, 'status', now=later)['registered'])
        stored = self.db.execute('SELECT access_until FROM push_devices').fetchone()[0]
        self.assertEqual(stored, later + 3600)
        # Access that really ended (or cannot be checked) is still reported as off, and a revoked device is never revived.
        for answer in (0, later - 1):
            self.db.execute('UPDATE push_devices SET access_until=?', (self.now + 1,))
            with patch.object(push, 'member_expiry', return_value=answer):
                self.assertFalse(push.member_action(self.db, payload, 'status', now=later)['registered'])
        push.revoke_member(self.db, payload)
        with patch.object(push, 'member_expiry', return_value=later + 3600):
            self.assertFalse(push.member_action(self.db, payload, 'status', now=later)['registered'])

    def test_member_delivery_rechecks_current_entitlement_and_preserves_dedup(self):
        push.register_member(self.db, self.member_payload(), {'MU'}, self.now-10)
        calls=[]
        transport=lambda *args: calls.append(args) or 201
        for expiry in [0, self.now-1, float('nan'), True]:
            result=push.deliver(self.db,[event()],transport,self.now,wall_now=lambda:self.now,entitlement=lambda owner:expiry)
            self.assertEqual(result['attempted'],0)
        self.assertEqual(calls,[])
        result=push.deliver(self.db,[event()],transport,self.now,wall_now=lambda:self.now,entitlement=lambda owner:self.now+60)
        self.assertEqual(result['accepted'],1)
        result=push.deliver(self.db,[event()],transport,self.now,wall_now=lambda:self.now,entitlement=lambda owner:self.fail('duplicate rechecked'))
        self.assertEqual(result['attempted'],0)
        self.assertEqual(len(calls),1)

    def test_member_test_delivery_rechecks_entitlement(self):
        payload=self.member_payload()
        push.register_member(self.db,payload,{'MU'},self.now-10)
        with patch.object(push,'member_expiry',return_value=0):
            with self.assertRaises(ValueError):
                push.member_action(self.db,payload,'test',lambda *_:self.fail('unauthorized'),self.now)
        with patch.object(push,'member_expiry',return_value=self.now+60):
            self.assertTrue(push.member_action(self.db,payload,'test',lambda *_:201,self.now)['accepted'])

    def test_device_status_checks_registration_and_keys(self):
        self.assertFalse(push.device_status(self.db, {'subscription': subscription()})['registered'])
        self.register()
        self.assertTrue(push.device_status(self.db, {'subscription': subscription()})['registered'])
        changed = subscription(); changed['keys']['auth'] = b64(b'b'*16)
        self.assertFalse(push.device_status(self.db, {'subscription': changed})['registered'])
        push.remove(self.db, {'subscription': subscription()})
        self.assertFalse(push.device_status(self.db, {'subscription': subscription()})['registered'])

    def test_test_notification_in_english_says_it_works(self):
        push.register(self.db, {'subscription': subscription(), 'tickers': ['MU'], 'language': 'en'}, {'MU', 'NBIS'}, self.now - 10)
        calls = []
        push.test_notification(self.db, {'subscription': subscription()}, lambda sub, message: calls.append(message) or 201, self.now)
        self.assertEqual((calls[0]['title'], calls[0]['body']), ('Test notification', 'Notifications are working.'))

    def test_test_notification_requires_registration_and_limits_retries(self):
        payload = {'subscription': subscription()}
        with self.assertRaises(ValueError):
            push.test_notification(self.db, payload, lambda *_: self.fail('unregistered'), self.now)
        self.register(); calls=[]
        transport=lambda sub, message: calls.append(message) or 201
        self.assertTrue(push.test_notification(self.db, payload, transport, self.now)['accepted'])
        self.assertEqual(calls[0]['url'], '/research/notifications')
        # Members are told it works, never asked to press a button (Nov 16).
        self.assertEqual((calls[0]['title'], calls[0]['body']), ('テスト通知', '通知は正しく届いています。'))
        self.assertNotIn('押して', calls[0]['body'])
        self.assertEqual(push.test_notification(self.db, payload, transport, self.now+1)['retryAfter'], 60)
        self.assertEqual(len(calls), 1)
        self.assertFalse(push.test_notification(self.db, payload, lambda *_: 0, self.now+61)['accepted'])
        self.assertEqual(push.test_notification(self.db, payload, transport, self.now+62)['retryAfter'], 60)
        self.assertTrue(push.test_notification(self.db, payload, lambda *_: 410, self.now+122)['expired'])
        self.assertFalse(push.device_status(self.db, payload)['registered'])

    def test_test_failure_reports_safe_diagnostics(self):
        self.register()
        payload = {'subscription': subscription()}
        output = StringIO()
        with redirect_stdout(output):
            rejected = push.test_notification(self.db, payload, lambda *_: 401, self.now)
            def broken(*_):
                raise TypeError('secret endpoint and key material')
            failed = push.test_notification(self.db, payload, broken, self.now + 61)
        self.assertEqual((rejected['providerStatus'], rejected['failureKind']), (401, None))
        self.assertEqual((failed['providerStatus'], failed['failureKind']), (0, 'TypeError'))
        self.assertNotIn('secret endpoint', output.getvalue())
        self.assertNotIn(subscription()['endpoint'], output.getvalue())

    def test_vapid_subject_uses_origin_for_contact_url_with_path(self):
        self.assertEqual(push.vapid_subject('https://example.com/research/notifications?x=1'),
                         'https://example.com')
        self.assertEqual(push.vapid_subject('mailto:admin@example.com'), 'mailto:admin@example.com')
        for value in ['http://example.com/path', 'https://admin@example.com/path', 'invalid']:
            with self.assertRaises(ValueError):
                push.vapid_subject(value)

    def test_saved_targets_deliver_once_per_language_across_replay_and_restart(self):
        signals.schema(self.db)
        for lang, host in [('ja', 'fcm.googleapis.com'), ('en', 'web.push.apple.com')]:
            push.register_member(self.db, {
                'memberId': 'user_' + lang, 'accessExpiresAt': self.now + 3600,
                'subscription': subscription(host), 'allTargets': True, 'language': lang,
            }, {'MU'}, self.now - 30)
        reference = datetime.fromtimestamp(self.now, timezone.utc)
        for index, source in enumerate(['x-tipranks', 'x-thefly']):
            self.db.execute('''INSERT INTO signal_events(source_id,url,sha,previous_sha,title,tickers_json,
              matches_json,event_kind,published_at,observed_at,excerpt,diff,truncated)
              VALUES(?,?,?,?,?,?,?,?,?,?,?,?,0)''', (
                source, f'https://x.com/example/status/{index + 1}', str(index), '',
                'MU price target raised to $120 from $100 at BofA', '["MU"]', '{}', 'new',
                datetime.fromtimestamp(self.now - 20, timezone.utc).isoformat(),
                datetime.fromtimestamp(self.now - 10 + index, timezone.utc).isoformat(), '', ''))
        self.db.commit()
        items = signals.public_price_targets(self.db, now=reference)['items']
        self.assertEqual(len(items), 1)
        sent = []
        transport = lambda _, message: sent.append(message) or 201
        result = push.deliver(self.db, items, transport, self.now,
                              wall_now=lambda: self.now, entitlement=lambda _: self.now + 3600)
        self.assertEqual(result['accepted'], 2)
        self.assertEqual({message['title'] for message in sent},
                         {'MU · 目標株価の変更', 'MU · Price target update'})
        self.assertTrue(all('100' in message['body'] and '120' in message['body'] for message in sent))
        self.db.close(); self.db = push.connect(Path(self.tmp.name) / 'push.sqlite')
        replay = signals.public_price_targets(self.db, now=reference)['items']
        result = push.deliver(self.db, replay, transport, self.now + 1,
                              wall_now=lambda: self.now + 1, entitlement=lambda _: self.now + 3600)
        self.assertEqual(result['attempted'], 0)
        self.assertEqual(len(sent), 2)

    def test_filters_and_deduplicates_across_sources_and_restart(self):
        self.register(); calls=[]
        send=lambda sub,payload: calls.append(payload) or 201
        self.assertEqual(push.deliver(self.db,[event('NBIS'),event(),event(source='second')],send,self.now)['accepted'],1)
        self.db.close();self.db=push.connect(Path(self.tmp.name)/'push.sqlite')
        push.deliver(self.db,[event()],send,self.now)
        self.assertEqual(len(calls),1)

    def test_invalid_events_are_skipped_without_stopping_later_delivery(self):
        self.register(); calls=[]
        invalid = [
            None,
            {**event(), 'publishedAt':'2026-09-26T14:00:00'},
            {**event(), 'publishedAt':'0001-01-01T00:00:00+14:00'},
            {**event(), 'observedAt':'9999-12-31T23:59:59-14:00'},
            {**event(), 'observedAt':None},
            {**event(), 'previous':float('nan')},
            {**event(), 'latest':float('inf')},
            {**event(), 'firm':''},
            {**event(), 'ticker':'../MU'},
        ]
        result = push.deliver(
            self.db, [*invalid, event()], lambda _, payload: calls.append(payload) or 201,
            self.now)
        self.assertEqual(result['attempted'], 1)
        self.assertEqual(result['accepted'], 1)
        self.assertEqual(len(calls), 1)
        self.assertEqual(calls[0]['title'], 'MU · 目標株価の変更')
    def test_recently_observed_old_publication_does_not_push(self):
        self.register()
        stale = {**event(), "publishedAt": "2026-09-25T14:00:00+00:00"}
        self.assertEqual(push.deliver(self.db, [stale], lambda *_: self.fail("stale publication"), self.now)["attempted"], 0)

    def test_registration_never_backfills(self):
        self.register(self.now)
        self.assertEqual(push.deliver(self.db,[event()],lambda *_: self.fail('old event'),self.now)['attempted'],0)
    def test_ambiguous_delivery_is_not_retried(self):
        self.register()
        self.assertEqual(push.deliver(self.db,[event()],lambda *_: 0,self.now)['uncertain'],1)
        push.deliver(self.db,[event()],lambda *_: self.fail('duplicate'),self.now)
    def test_expired_subscription_removed(self):
        self.register();push.deliver(
            self.db,[event()],lambda *_:410,self.now,wall_now=lambda:self.now)
        self.assertEqual(self.db.execute('SELECT COUNT(*) FROM push_devices').fetchone()[0],0)
        status=push.public_status(self.db,self.now)
        self.assertEqual(status['activeDevices'],0)
        self.assertEqual(status['expired24Hours'],1)
    def test_disabled_never_sends(self):
        self.register()
        with patch.dict(os.environ,{'WEB_PUSH_ENABLED':'false'}):
            self.assertEqual(push.deliver(self.db,[event()],lambda *_:self.fail('network'),self.now)['status'],'disabled')
    def test_rejects_arbitrary_host_and_malformed_keys(self):
        for host in ['localhost','127.0.0.1','fcm.googleapis.com.attacker.example']:
            with self.assertRaises(ValueError):push.validate_subscription(subscription(host))
        sub=subscription();sub['keys']['auth']='a'
        with self.assertRaises(ValueError):push.validate_subscription(sub)
    def test_remove_forgets_device_and_ledger(self):
        self.register();push.deliver(self.db,[event()],lambda *_:201,self.now)
        push.remove(self.db,{'subscription':subscription()})
        self.assertEqual(self.db.execute('SELECT COUNT(*) FROM push_deliveries').fetchone()[0],0)
    def test_limit_and_ticker_validation(self):
        with self.assertRaises(ValueError):push.register(self.db,{'subscription':subscription(),'tickers':['BAD']},{'MU'})

    def test_all_targets_includes_new_tickers_without_reregistering(self):
        push.register(self.db, {'subscription':subscription(),'allTargets':True}, {'MU'}, self.now-10)
        self.assertEqual(push.deliver(self.db,[event('AAPL'),event('TSLA')],lambda *_:201,self.now)['accepted'],2)
        self.assertEqual(push.deliver(self.db,[event('AAPL')],lambda *_:self.fail('duplicate'),self.now)['attempted'],0)

    def test_public_status_is_persistent_and_contains_no_subscription_details(self):
        self.register()
        monotonic = iter([10.0, 10.25])
        result=push.deliver(self.db,[event()],lambda *_:201,self.now,
            lambda:next(monotonic),lambda:self.now)
        self.assertEqual(result['activeDevices'],1)
        self.assertEqual(result['attempted24Hours'],1)
        self.assertEqual(result['accepted24Hours'],1)
        self.assertEqual(result['uncertain24Hours'],0)
        self.assertEqual(result['detectionToAttemptSamples24Hours'],1)
        self.assertEqual(result['detectionToAttemptAverageMs24Hours'],1000)
        self.assertEqual(result['detectionToAttemptMaxMs24Hours'],1000)
        self.assertEqual(result['providerResponseSamples24Hours'],1)
        self.assertEqual(result['providerResponseAverageMs24Hours'],250)
        self.assertEqual(result['providerResponseMaxMs24Hours'],250)
        self.assertEqual(result['detectionToOutcomeSamples24Hours'],1)
        self.assertEqual(result['detectionToOutcomeAverageMs24Hours'],1250)
        self.assertEqual(result['detectionToOutcomeMaxMs24Hours'],1250)
        self.assertIsNotNone(result['lastAttemptAt'])
        self.assertNotIn('endpoint', result)
        self.assertNotIn('subscription', result)

    def test_latency_excludes_missing_future_and_over_seven_day_observations(self):
        with self.db:
            rows = [
                ('missing', self.now - 3, None),
                ('future', self.now - 2, self.now),
                ('old', self.now - 1, self.now - push.DELIVERY_RETENTION_SECONDS - 2),
            ]
            self.db.executemany('''INSERT INTO push_deliveries
                (device_id,event_key,status,attempted_at,observed_at)
                VALUES('device',?,'accepted',?,?)''', rows)
        status = push.public_status(self.db, self.now)
        self.assertEqual(status['attempted24Hours'], 3)
        self.assertEqual(status['detectionToAttemptSamples24Hours'], 0)
        self.assertIsNone(status['detectionToAttemptAverageMs24Hours'])
        self.assertIsNone(status['detectionToAttemptMaxMs24Hours'])

    def test_public_status_excludes_future_attempt_rows(self):
        with self.db:
            self.db.execute('''INSERT INTO push_deliveries
                (device_id,event_key,status,attempted_at,observed_at,provider_duration_ms)
                VALUES('device','future','accepted',?,?,100)''',
                (self.now + 1, self.now))
        status = push.public_status(self.db, self.now)
        self.assertEqual(status['attempted24Hours'], 0)
        self.assertEqual(status['detectionToAttemptSamples24Hours'], 0)
        self.assertEqual(status['providerResponseSamples24Hours'], 0)
        self.assertEqual(status['detectionToOutcomeSamples24Hours'], 0)
        self.assertIsNone(status['lastAttemptAt'])

    def test_invalid_provider_duration_is_not_reported_or_added_to_total(self):
        self.register()
        monotonic = iter([10.0, 70.001])
        result = push.deliver(
            self.db, [event()], lambda *_: 201, self.now,
            lambda: next(monotonic), lambda: self.now)
        self.assertEqual(result['attempted24Hours'], 1)
        self.assertEqual(result['detectionToAttemptSamples24Hours'], 1)
        self.assertEqual(result['providerResponseSamples24Hours'], 0)
        self.assertEqual(result['detectionToOutcomeSamples24Hours'], 0)
        self.assertIsNone(result['providerResponseAverageMs24Hours'])
        self.assertIsNone(result['detectionToOutcomeAverageMs24Hours'])

    def test_each_device_records_its_actual_attempt_start(self):
        self.register()
        second = subscription('web.push.apple.com')
        second['endpoint'] = 'https://web.push.apple.com/push/second'
        push.register(self.db, {'subscription':second,'tickers':['MU'],'language':'en'},
            {'MU'}, self.now - 10)
        wall = iter([self.now, self.now + 2])
        monotonic = iter([10.0, 10.1, 20.0, 20.1])
        result = push.deliver(self.db, [event()], lambda *_: 201, self.now,
            lambda: next(monotonic), lambda: next(wall))
        self.assertEqual(result['attempted'], 2)
        self.assertEqual(result['detectionToAttemptSamples24Hours'], 2)
        self.assertEqual(result['detectionToAttemptAverageMs24Hours'], 2000)
        self.assertEqual(result['detectionToAttemptMaxMs24Hours'], 3000)
        attempts = [row[0] for row in self.db.execute(
            'SELECT attempted_at FROM push_deliveries ORDER BY attempted_at')]
        self.assertEqual(attempts, [self.now, self.now + 2])

    def test_existing_delivery_ledger_migrates_without_inventing_latency(self):
        self.db.close()
        path = Path(self.tmp.name)/'legacy.sqlite'
        legacy = __import__('sqlite3').connect(path)
        legacy.execute('''CREATE TABLE push_deliveries (
            device_id TEXT NOT NULL, event_key TEXT NOT NULL, status TEXT NOT NULL,
            attempted_at REAL NOT NULL, PRIMARY KEY(device_id,event_key))''')
        legacy.execute("INSERT INTO push_deliveries VALUES('device','event','accepted',?)", (self.now,))
        legacy.commit(); legacy.close()
        self.db = push.connect(path)
        status = push.public_status(self.db, self.now)
        self.assertEqual(status['attempted24Hours'], 1)
        self.assertEqual(status['detectionToAttemptSamples24Hours'], 0)
        self.assertIsNone(status['detectionToAttemptAverageMs24Hours'])
        self.assertEqual(status['providerResponseSamples24Hours'], 0)
        self.assertEqual(status['detectionToOutcomeSamples24Hours'], 0)

    def test_notebook_notice_goes_out_once_on_sunday_night_to_pro_devices(self):
        sunday = datetime(2026, 10, 25, 12, 0, tzinfo=timezone.utc).timestamp()  # Sunday 21:00 JST
        push.register_member(self.db, {**self.member_payload(), 'accessExpiresAt': sunday + 3600}, {'MU'}, sunday - 10)
        sent = []
        transport = lambda sub, payload: sent.append(payload) or 201
        entitlement = lambda owner: sunday + 3600
        first = push.deliver_weekly(self.db, transport, sunday, wall_now=lambda: sunday, entitlement=entitlement)
        self.assertEqual((first['attempted'], first['accepted']), (1, 1))
        self.assertEqual((sent[0]['title'], sent[0]['url']), ('銘柄手帳', '/research/notebook'))
        again = push.deliver_weekly(self.db, transport, sunday + 600, wall_now=lambda: sunday + 600, entitlement=entitlement)
        self.assertEqual(again['attempted'], 0)
        self.assertEqual(len(sent), 1)

    def test_notebook_notice_stays_quiet_outside_the_sunday_window_and_when_switched_off_or_lapsed(self):
        sunday = datetime(2026, 10, 25, 12, 0, tzinfo=timezone.utc).timestamp()
        self.assertIsNone(push.notebook_week_key(sunday - 86400))            # Saturday night
        self.assertIsNone(push.notebook_week_key(sunday - 4 * 3600))         # Sunday 17:00 JST
        self.assertIsNone(push.notebook_week_key(sunday + 3 * 3600))         # Monday 00:00 JST
        self.assertEqual(push.notebook_week_key(sunday), 'notebook-2026-W43')
        sent = []
        transport = lambda sub, payload: sent.append(payload) or 201
        push.register_member(self.db, {**self.member_payload(), 'accessExpiresAt': sunday + 3600, 'weeklyNotebook': False}, {'MU'}, sunday - 10)
        push.deliver_weekly(self.db, transport, sunday, wall_now=lambda: sunday, entitlement=lambda owner: sunday + 3600)
        self.assertEqual(sent, [])
        push.register_member(self.db, {**self.member_payload(), 'accessExpiresAt': sunday + 3600}, {'MU'}, sunday - 5)
        push.deliver_weekly(self.db, transport, sunday, wall_now=lambda: sunday, entitlement=lambda owner: sunday - 1)
        self.assertEqual(sent, [])


class RefusalReasonTests(unittest.TestCase):
    def test_refusals_carry_a_safe_reason_and_unknown_text_never_leaks(self):
        self.assertEqual(push.refusal_reason(ValueError('not-owned')), 'not-owned')
        self.assertEqual(push.refusal_reason(ValueError('expired-membership')), 'expired-membership')
        self.assertEqual(push.refusal_reason(ValueError('https://push.example/endpoint/secret')), 'invalid-registration')

    def test_a_pro_member_whose_access_is_already_over_is_logged_not_silent(self):
        import io, contextlib, json as _json
        class Response:
            def __init__(self, body): self.body = body
            def __enter__(self): return self
            def __exit__(self, *a): return False
            def read(self, n): return self.body
        past = _json.dumps({'ok': True, 'pro': True, 'accessExpiresAt': 1.0, 'environment': 'preview'}).encode()
        class Opener:
            def open(self, request, timeout): return Response(past)
        out = io.StringIO()
        with patch.dict(os.environ, {'WEB_PUSH_MEMBERSHIP_URL': 'https://example.com/m', 'RESEARCH_API_TOKEN': 't'}), \
             patch.object(push, 'build_opener', lambda *a: Opener()), contextlib.redirect_stdout(out):
            self.assertEqual(push.member_expiry('user_x'), 1.0)
        self.assertIn('"result": "access-over"', out.getvalue())
        self.assertEqual(push.MEMBERSHIP_STATE['result'], 'access-over')
        self.assertNotIn('user_x', out.getvalue())
        self.assertEqual(push.MEMBERSHIP_STATE['environment'], 'preview')   # the health field that shows a preview deployment answers


class MemberResultTextTests(unittest.TestCase):
    def test_dec_2_a_members_notice_leaves_out_how_many_outlets_reported_the_figure(self):
        """Owner, Dec 2: 「製造業景況指数 55.4（50が拡大と縮小の境目）（1社が同じ数字を報道）」: the count is how the figure is checked."""
        event = {'id': 'ism-2026-12', 'releasedAt': '2026-12-01T15:00:00Z',
                 'resultJa': '製造業景況指数 55.4（50が拡大と縮小の境目）（1社が同じ数字を報道）',
                 'resultEn': 'Manufacturing PMI 55.4 (50 divides expansion from contraction) (the same figure from 1 outlets)'}
        [item] = push.economic_items([], [event])
        self.assertEqual(item['ja'], '製造業景況指数 55.4（50が拡大と縮小の境目）')
        self.assertEqual(item['en'], 'Manufacturing PMI 55.4 (50 divides expansion from contraction)')
        self.assertEqual(push.member_result('当選確実：A候補（3社が当確を報道）'), '当選確実：A候補')
        self.assertEqual(push.member_result('前月比+0.3%（予想+0.2%）'), '前月比+0.3%（予想+0.2%）')
