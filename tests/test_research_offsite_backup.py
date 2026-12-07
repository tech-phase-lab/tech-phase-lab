"""Dec 7: the daily encrypted off-site copy of the research database, run inside the monitor (scripts/research/offsite_backup.py)."""
from datetime import datetime, timedelta, timezone
import io
import json
import os
from pathlib import Path
import sqlite3
import sys
import tempfile
import threading
import unittest
import urllib.error
from unittest.mock import patch

ROOT = Path(__file__).resolve().parents[1]
sys.path.insert(0, str(ROOT / 'scripts/research'))
import offsite_backup  # noqa: E402

ENV = {
    'TECH_PHASE_EXTERNAL_BACKUP_ENABLED': 'true',
    'MIRROR_DESTINATION_ENDPOINT': 'https://' + 'a' * 32 + '.r2.cloudflarestorage.com',
    'MIRROR_DESTINATION_BUCKET': 'resolute-backup-external',
    'MIRROR_DESTINATION_REGION': 'auto',
    'MIRROR_DESTINATION_ACCESS_KEY_ID': 'test-access',
    'MIRROR_DESTINATION_SECRET_ACCESS_KEY': 'test-secret',
    'TECH_PHASE_EXTERNAL_KEY_HEX': '11' * 32,
}


class Response(io.BytesIO):
    def __init__(self, status=200, body=b''):
        super().__init__(body)
        self.status = status

    def __enter__(self):
        return self

    def __exit__(self, *args):
        self.close()


class FakeR2:
    """An in-memory bucket behind urlopen: checks the signature header shape, honours If-None-Match, can corrupt or refuse."""

    def __init__(self, corrupt=False, refuse=None):
        self.objects, self.corrupt, self.refuse, self.requests = {}, corrupt, refuse, []

    def __call__(self, request, timeout=None):
        url = request.full_url
        if url.startswith('https://hc-ping.com/'):
            self.requests.append(('PING', url))
            return Response(200)
        method, headers = request.get_method(), {k.lower(): v for k, v in request.header_items()}
        self.requests.append((method, url))
        assert url.startswith('https://' + 'a' * 32 + '.r2.cloudflarestorage.com/resolute-backup-external/'), url
        assert headers['authorization'].startswith('AWS4-HMAC-SHA256 Credential=test-access/'), headers
        assert 'test-secret' not in json.dumps(headers)
        key = url.split('/resolute-backup-external/', 1)[1]
        if self.refuse:
            raise urllib.error.HTTPError(url, self.refuse, 'refused', {}, io.BytesIO(b'<Error>private</Error>'))
        if method == 'PUT':
            assert 'if-none-match' in headers['authorization'].split('SignedHeaders=')[1]
            if key in self.objects and headers.get('if-none-match') == '*':
                raise urllib.error.HTTPError(url, 412, 'exists', {}, io.BytesIO(b''))
            data = request.data.read() if hasattr(request.data, 'read') else request.data
            assert len(data) == int(headers['content-length'])
            self.objects[key] = data
            return Response(200)
        if method == 'GET':
            data = self.objects[key]
            if self.corrupt and key.endswith('.aesgcm'):
                data = data[:-1] + bytes([data[-1] ^ 1])
            return Response(200, data)
        raise AssertionError(method)


def research_db(path):
    db = sqlite3.connect(path)
    db.execute('PRAGMA journal_mode=WAL')
    for table in offsite_backup.persistence.REQUIRED_TABLES:
        db.execute(f'CREATE TABLE {table} (id INTEGER)')
    db.execute('CREATE TABLE member_favorite_lists (owner TEXT, document TEXT)')
    db.execute("INSERT INTO member_favorite_lists VALUES ('fixture-owner', '{\"lists\":[\"NVDA\"]}')")
    db.commit()
    db.close()


class SignatureTests(unittest.TestCase):
    def test_aws_signature_v4_documented_example(self):
        # AWS S3 documentation, "Example: GET Object" (header-based Signature Version 4).
        headers = {'host': 'examplebucket.s3.amazonaws.com', 'range': 'bytes=0-9',
                   'x-amz-content-sha256': 'e3b0c44298fc1c149afbf4c8996fb92427ae41e4649b934ca495991b7852b855',
                   'x-amz-date': '20130524T000000Z'}
        value = offsite_backup.authorization('GET', 'examplebucket.s3.amazonaws.com', '/test.txt', headers, headers['x-amz-content-sha256'],
                                             'AKIAIOSFODNN7EXAMPLE', 'wJalrXUtnFEMI/K7MDENG/bPxRfiCYEXAMPLEKEY', '20130524T000000Z', 'us-east-1')
        self.assertEqual(value, 'AWS4-HMAC-SHA256 Credential=AKIAIOSFODNN7EXAMPLE/20130524/us-east-1/s3/aws4_request,'
                         'SignedHeaders=host;range;x-amz-content-sha256;x-amz-date,'
                         'Signature=f0e8bdb87c964420e857bd35b5d6ed310bd44f0170aba48dd91039c6036bdb41')


class ScheduleTests(unittest.TestCase):
    def at(self, text):
        return datetime.fromisoformat(text).replace(tzinfo=timezone.utc)

    def test_one_success_per_daily_slot_and_three_hour_retries(self):
        now = self.at('2026-12-08T08:00:00')
        self.assertEqual(offsite_backup.seconds_until_due(now, {}, 7), 0)
        done = {'lastAttemptAt': '2026-12-08T07:00:05+00:00', 'lastSuccessAt': '2026-12-08T07:01:00+00:00'}
        self.assertEqual(offsite_backup.seconds_until_due(now, done, 7), 23 * 3600)
        yesterday = {'lastAttemptAt': '2026-12-07T07:00:05+00:00', 'lastSuccessAt': '2026-12-07T07:01:00+00:00'}
        self.assertEqual(offsite_backup.seconds_until_due(now, yesterday, 7), 0)
        self.assertEqual(offsite_backup.seconds_until_due(self.at('2026-12-08T06:00:00'), yesterday, 7), 3600)
        failed = {'lastAttemptAt': '2026-12-08T07:30:00+00:00', 'lastSuccessAt': '2026-12-07T07:01:00+00:00'}
        self.assertEqual(offsite_backup.seconds_until_due(now, failed, 7), 2.5 * 3600)
        self.assertEqual(offsite_backup.seconds_until_due(self.at('2026-12-08T10:31:00'), failed, 7), 0)

    def test_hour_setting(self):
        self.assertEqual(offsite_backup.hour_utc({}), 7)
        self.assertEqual(offsite_backup.hour_utc({'RESEARCH_OFFSITE_BACKUP_HOUR_UTC': '22'}), 22)
        for bad in ('24', '-1', 'x', '7.5'):
            self.assertEqual(offsite_backup.hour_utc({'RESEARCH_OFFSITE_BACKUP_HOUR_UTC': bad}), 7)


class RunTests(unittest.TestCase):
    def setUp(self):
        self.temp = tempfile.TemporaryDirectory()
        self.addCleanup(self.temp.cleanup)
        self.root = Path(self.temp.name)
        self.db = self.root / 'automatic.sqlite'
        research_db(self.db)
        self.backups = self.root / 'backups'
        self.snapshot = offsite_backup.persistence.create_backup(self.db, self.backups, 4)
        self.work = self.root / 'work'
        self.work.mkdir(mode=0o700)

    def run_once(self, store, env=ENV):
        return offsite_backup.run_once(self.db, self.backups, threading.Lock(), env=env, urlopen=store, workdir=str(self.work))

    def test_encrypted_copy_is_read_back_and_restored_before_the_manifest(self):
        store = FakeR2()
        report = self.run_once(store)
        self.assertEqual(report['event'], 'TECH_PHASE_RESEARCH_EXTERNAL_BACKUP_OK')
        self.assertTrue(report['restore_verified'])
        key = report['key']
        self.assertTrue(key.startswith('tech-phase/research/v1/dumps/'))
        self.assertEqual(sorted(store.objects), [key, key + '.json'])
        self.assertNotIn(b'fixture-owner', store.objects[key])          # encrypted at rest
        manifest = json.loads(store.objects[key + '.json'])
        self.assertTrue(manifest['restore_verified'])
        order = [method for method, url in store.requests]
        self.assertEqual(order, ['PUT', 'GET', 'PUT', 'GET'])
        # The pair restores offline with the key alone, into a new private file.
        archive = self.root / 'archive.aesgcm'
        archive.write_bytes(store.objects[key])
        out = self.root / 'recovery'
        out.mkdir(mode=0o700)
        restored = offsite_backup.external.verify_restore(archive, manifest, bytes.fromhex(ENV['TECH_PHASE_EXTERNAL_KEY_HEX']), output=out / 'r.sqlite')
        self.assertTrue(restored['output_written'])
        self.assertEqual(restored['sha256'], manifest['plaintext_sha256'])
        with sqlite3.connect(out / 'r.sqlite') as db:
            self.assertEqual(db.execute('SELECT owner FROM member_favorite_lists').fetchone()[0], 'fixture-owner')
        # Nothing left behind: no staging link, no temporary copies.
        self.assertEqual(list((self.root / offsite_backup.STAGING_DIR).iterdir()), [])
        self.assertEqual(list(self.work.iterdir()), [])
        self.assertTrue(Path(self.backups / self.snapshot['filename']).is_file())

    def test_corrupt_readback_publishes_no_manifest(self):
        store = FakeR2(corrupt=True)
        with self.assertRaises(offsite_backup.external.BackupStageError) as caught:
            self.run_once(store)
        self.assertEqual(offsite_backup.failure(caught.exception), ('download', None))
        self.assertFalse([k for k in store.objects if k.endswith('.json')])

    def test_refused_upload_reports_stage_and_status_only(self):
        with self.assertRaises(offsite_backup.external.BackupStageError) as caught:
            self.run_once(FakeR2(refuse=403))
        self.assertEqual(offsite_backup.failure(caught.exception), ('upload', 403))
        self.assertNotIn('private', str(caught.exception))

    def test_disabled_or_wrong_destination_never_contacts_storage(self):
        for env in ({**ENV, 'TECH_PHASE_EXTERNAL_BACKUP_ENABLED': 'false'}, {**ENV, 'MIRROR_DESTINATION_BUCKET': 'other'},
                    {**ENV, 'MIRROR_DESTINATION_ENDPOINT': 'https://example.com'}, {k: v for k, v in ENV.items() if k != 'TECH_PHASE_EXTERNAL_KEY_HEX'}):
            store = FakeR2()
            with self.assertRaises(offsite_backup.external.BackupStageError) as caught:
                self.run_once(store, env)
            self.assertEqual(offsite_backup.failure(caught.exception), ('configuration', None))
            self.assertEqual(store.requests, [])

    def test_no_recent_local_snapshot(self):
        later = datetime.now(timezone.utc) + timedelta(hours=4)
        with self.assertRaises(offsite_backup.external.BackupStageError) as caught:
            offsite_backup.run_once(self.db, self.backups, threading.Lock(), env=ENV, urlopen=FakeR2(), workdir=str(self.work), now=later)
        self.assertEqual(offsite_backup.failure(caught.exception), ('snapshot', None))

    def test_not_enough_temporary_space(self):
        with patch.object(offsite_backup.shutil, 'disk_usage', return_value=type('Usage', (), {'free': 1})()):
            store = FakeR2()
            with self.assertRaises(offsite_backup.external.BackupStageError) as caught:
                self.run_once(store)
        self.assertEqual(offsite_backup.failure(caught.exception), ('capacity', None))
        self.assertEqual(store.requests, [])
        self.assertEqual(list((self.root / offsite_backup.STAGING_DIR).iterdir()), [])

    def test_small_temp_disk_falls_back_to_a_private_folder_on_the_volume(self):
        tmp = self.root / 'container-tmp'
        tmp.mkdir()
        leftover = self.root / offsite_backup.VOLUME_WORKDIR / 'research-external-interrupted'
        leftover.mkdir(parents=True)
        (leftover / 'snapshot.sqlite').write_bytes(b'old')
        real = offsite_backup.shutil.disk_usage
        usage = lambda path: type('Usage', (), {'free': 1})() if str(path) == str(tmp) else real(path)
        store = FakeR2()
        with patch.object(offsite_backup.tempfile, 'gettempdir', return_value=str(tmp)), \
             patch.object(offsite_backup.shutil, 'disk_usage', side_effect=usage):
            report = offsite_backup.run_once(self.db, self.backups, threading.Lock(), env=ENV, urlopen=store)
        self.assertTrue(report['restore_verified'])
        volume = self.root / offsite_backup.VOLUME_WORKDIR
        self.assertEqual(volume.stat().st_mode & 0o777, 0o700)
        self.assertEqual(list(volume.iterdir()), [])          # the interrupted run's copy and this run's copies are gone
        self.assertEqual(list(tmp.iterdir()), [])

    def test_ping_accepts_only_a_healthchecks_url(self):
        store = FakeR2()
        url = 'https://hc-ping.com/12345678-1234-1234-1234-123456789abc'
        self.assertEqual(offsite_backup.ping(url, 'fail', urlopen=store), 'sent')
        self.assertEqual(store.requests[-1], ('PING', url + '/fail'))
        self.assertEqual(offsite_backup.ping('', 'start', urlopen=store), 'disabled')
        self.assertEqual(offsite_backup.ping('https://example.com/x', 'start', urlopen=store), 'failed')


class MonitorTests(unittest.TestCase):
    def setUp(self):
        global service
        import service
        self.temp = tempfile.TemporaryDirectory()
        self.addCleanup(self.temp.cleanup)
        root = Path(self.temp.name)
        with service.monitor.connect(root / 'automatic.sqlite') as db:   # the monitor's real schema, incidents included
            db.execute('CREATE TABLE IF NOT EXISTS member_favorite_lists (owner TEXT, document TEXT)')
        self.app = service.AutomaticMonitor(root / 'automatic.sqlite', root / 'snapshot.json')
        service.persistence.create_backup(self.app.db_path, self.app.backup_dir, 4)

    def health(self):
        state = json.loads(json.dumps(self.app.state))
        state['startedAt'] = (datetime.now(timezone.utc) - timedelta(hours=1)).isoformat()
        self.app.derive_health(state)
        return state

    def test_disabled_by_default(self):
        with patch.dict(os.environ, {'TECH_PHASE_EXTERNAL_BACKUP_ENABLED': ''}):
            self.app.state['offsiteBackup'] = service.offsite_backup.public_state({})
            self.assertEqual(self.health()['offsiteBackup']['status'], 'disabled')
            self.app.run_offsite_backup()   # returns at once without touching storage

    def test_success_then_failure_reach_health_state_file_and_incident(self):
        store = FakeR2()
        with patch.dict(os.environ, {**ENV, 'RESEARCH_OFFSITE_BACKUP_PING_URL': 'https://hc-ping.com/12345678-1234-1234-1234-123456789abc'}), \
             patch.object(service.offsite_backup.tempfile, 'gettempdir', return_value=self.temp.name):
            self.app.state['offsiteBackup'] = service.offsite_backup.public_state({})
            self.assertTrue(self.app.perform_offsite_backup(urlopen=store))
            health = self.health()
            self.assertEqual(health['offsiteBackup']['status'], 'ok')
            self.assertTrue(health['offsiteBackup']['restoreVerified'])
            self.assertNotIn('offsite-backup-failed', health['health']['issues'])
            text = json.dumps(health['offsiteBackup'])
            for secret in ('resolute-backup-external', 'r2.cloudflarestorage.com', 'test-secret', '11' * 32, 'dumps/'):
                self.assertNotIn(secret, text)
            saved = service.offsite_backup.load_state(self.app.db_path.parent)
            self.assertEqual(saved['lastError'], None)
            self.assertIn(('PING', 'https://hc-ping.com/12345678-1234-1234-1234-123456789abc'), store.requests)

            self.assertFalse(self.app.perform_offsite_backup(urlopen=FakeR2(refuse=403)))
            health = self.health()
            self.assertEqual(health['offsiteBackup']['status'], 'failed')
            self.assertEqual(health['offsiteBackup']['lastError'], 'upload')
            self.assertEqual(health['offsiteBackup']['lastHttpStatus'], 403)
            self.assertIn('offsite-backup-failed', health['health']['issues'])
            with sqlite3.connect(self.app.db_path) as db:
                row = db.execute("SELECT status, last_error_code FROM operational_incidents WHERE incident_key='backup:offsite'").fetchone()
            self.assertEqual(row, ('open', 'offsite-backup-failed'))
            # A restart reads the last result back from the volume.
            self.assertEqual(service.offsite_backup.load_state(self.app.db_path.parent)['lastError'], 'upload')

    def test_overdue_after_a_day_without_success(self):
        with patch.dict(os.environ, ENV):
            old = (datetime.now(timezone.utc) - timedelta(hours=27)).isoformat()
            self.app.state['offsiteBackup'] = service.offsite_backup.public_state({'lastAttemptAt': old, 'lastSuccessAt': old, 'lastError': None})
            health = self.health()
        self.assertEqual(health['offsiteBackup']['status'], 'overdue')
        self.assertIn('offsite-backup-overdue', health['health']['issues'])

    def test_image_contains_the_shared_backup_code(self):
        dockerfile = (ROOT / 'Dockerfile.research-monitor').read_text()
        self.assertIn('COPY scripts/tech-phase/external_research_backup.py scripts/tech-phase/external_research_backup.py', dockerfile)


if __name__ == '__main__':
    unittest.main()
