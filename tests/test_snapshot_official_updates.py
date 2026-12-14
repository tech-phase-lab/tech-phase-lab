"""Dec 14: the published-updates reads on a snapshot make their writes under the lock first, and read with read_only=True.

Production (research-monitor-staging), Dec 10-14: snapshot-read-fallback for headline-translation, deep-analysis and state-detail about
70 times each per 12 hours. Each of them called signals.public_official_updates without read_only, whose release bridge runs an
INSERT OR IGNORE for every release of the last seven days; the snapshot refused it and the read went back to the shared lock. The
state-detail fallback (db-lock-slow holder locked:3011) held the lock 4-35 s at a time, about a fifth of the day; the push worker
waited 10-30 s for it (web-push-slow) and web-push-stale opened and resolved every 10-20 minutes."""
import io
import json
import os
import sys
import tempfile
import threading
import unittest
from contextlib import redirect_stdout
from datetime import datetime, timedelta, timezone
from pathlib import Path
from unittest import mock

sys.path.insert(0, str(Path(__file__).resolve().parents[1] / "scripts/research"))
import deep_analysis  # noqa: E402
import headline_translation  # noqa: E402
import monitor  # noqa: E402
import official_research  # noqa: E402
import service  # noqa: E402
import signals  # noqa: E402
import snapshot_read  # noqa: E402

URL = 'https://nebius.com/newsroom/nebius-acquires-inferize-to-strengthen-nebius-token-factorys-production-inference-stack'
TITLE = "Nebius acquires Inferize to strengthen Nebius Token Factory’s production inference stack"
DEEP_ENV = {"OPENAI_API_KEY": "test-key-0123456789abcdef", "RESEARCH_DEEP_MODEL": "gpt-5-mini"}


def add_recent_release(path):
    """A release detected an hour ago with its fetched text: the release bridge projects it into signal_events."""
    now = datetime.now(timezone.utc)
    detected = (now - timedelta(hours=1)).isoformat(timespec="seconds")
    with headline_translation.connect(path) as db:
        db.execute('''INSERT INTO sources(url,ticker,title,published_on,discovered_at,sha256) VALUES(?,?,?,?,?,?)''',
                   (URL, 'NBIS', TITLE, now.date().isoformat(), detected, 'body-v1'))
        db.execute('INSERT INTO release_events(url,ticker,detected_at) VALUES(?,?,?)', (URL, 'NBIS', detected))
        db.execute('''INSERT INTO source_revisions(url,sha256,observed_at,extracted_text,extracted_chars) VALUES(?,?,?,?,?)''',
                   (URL, 'body-v1', detected, 'PRIVATE BODY', 12))


def bridged(path):
    with monitor.connect(path) as db:
        return db.execute("SELECT count(*) FROM signal_events WHERE url=?", (URL,)).fetchone()[0]


class SnapshotReadsTests(unittest.TestCase):
    def setUp(self):
        folder = tempfile.TemporaryDirectory()
        self.addCleanup(folder.cleanup)
        self.path = str(Path(folder.name) / "monitor.sqlite")
        with monitor.connect(self.path) as db:
            official_research.schema(db)
            deep_analysis.schema(db)
        add_recent_release(self.path)
        self.lock = threading.Lock()

    def snapshot(self, reader, prepare=()):
        return snapshot_read.read(self.path, self.lock, reader, prepare=(monitor.connect, *prepare), label="test")

    def test_the_old_reads_write_on_a_snapshot(self):
        """The cause: without read_only the bridge's INSERT is refused on the snapshot (a fallback under the lock in production)."""
        now = datetime.now(timezone.utc).timestamp()
        for reader in (lambda db: headline_translation.diagnostics(db, env={}, now=now),
                       lambda db: official_research.diagnostics(db)):
            with self.assertRaises(snapshot_read.WriteRefused):
                self.snapshot(reader)
        self.assertEqual(bridged(self.path), 0)

    def test_read_only_after_the_prepared_writes_reads_the_same_without_writing(self):
        now = datetime.now(timezone.utc).timestamp()
        headline = self.snapshot(lambda db: headline_translation.diagnostics(db, env={}, now=now, read_only=True),
                                 (service.prepare_official_updates,))
        self.assertEqual(bridged(self.path), 1, "the bridge's write was made under the lock")
        research = self.snapshot(lambda db: official_research.diagnostics(db, read_only=True), (service.prepare_official_updates,))
        with monitor.connect(self.path) as db:
            self.assertEqual(headline, headline_translation.diagnostics(db, env={}, now=now))
            expected = official_research.diagnostics(db)
        self.assertEqual(json.dumps(research, sort_keys=True, default=str), json.dumps(expected, sort_keys=True, default=str))
        self.assertEqual(headline["eligible"], 1)

    def test_deep_analysis_overdue_reads_on_a_snapshot(self):
        now = datetime.now(timezone.utc).timestamp()
        with mock.patch.object(official_research, "candidates", wraps=official_research.candidates) as candidates:
            items = self.snapshot(lambda db: deep_analysis.overdue(db, now, DEEP_ENV, read_only=True),
                                  (service.prepare_official_updates,))
        self.assertTrue(candidates.called, "the read reached the published-updates read")
        self.assertTrue(all(call.kwargs.get("read_only") for call in candidates.call_args_list))
        with monitor.connect(self.path) as db:
            self.assertEqual(items, deep_analysis.overdue(db, now, DEEP_ENV))


class MonitorSnapshotTests(unittest.TestCase):
    def setUp(self):
        folder = tempfile.TemporaryDirectory()
        self.addCleanup(folder.cleanup)
        self.app = service.AutomaticMonitor(Path(folder.name) / "monitor.sqlite", Path(folder.name) / "snapshot.json")
        with monitor.connect(self.app.db_path) as db:
            official_research.schema(db)
            # A fresh database: the first reads create their lanes' tables (in production they exist), as the old way did.
            self.app.public_state_detail(db)
        add_recent_release(self.app.db_path)

    def test_state_diagnostics_do_not_fall_back_to_the_lock(self):
        with redirect_stdout(io.StringIO()) as out:
            detail = self.app.public_state_detail()
        self.assertNotIn("snapshot-read-fallback", out.getvalue())
        self.assertEqual(bridged(self.app.db_path), 1)
        with monitor.connect(self.app.db_path) as db:
            locked = self.app.public_state_detail(db)
        self.assertEqual(detail["signalIntake"]["headlineTranslation"], locked["signalIntake"]["headlineTranslation"])
        self.assertEqual(json.dumps(detail["signalIntake"]["officialResearch"], sort_keys=True, default=str),
                         json.dumps(locked["signalIntake"]["officialResearch"], sort_keys=True, default=str))

    def test_incident_modules_do_not_fall_back_to_the_lock(self):
        with mock.patch.dict(os.environ, DEEP_ENV), redirect_stdout(io.StringIO()) as out:
            self.app.sync_health_incidents()
        self.assertNotIn("snapshot-read-fallback", out.getvalue())
        self.assertEqual(bridged(self.app.db_path), 1)


if __name__ == "__main__":
    unittest.main()
