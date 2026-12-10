"""Dec 10: reads on a pinned snapshot, off the monitor's shared database lock (snapshot_read.py).

db-lock-slow on Dec 9-10: the push worker held the lock 3-14 s on most polls, each incident module 3-12 s and the state diagnostics
4-14 s, with 6-10 threads waiting, so discovery ran late and discovery-poll-stale / web-push-stale flapped. The lock is now held
only to start a read transaction; the reading and computing run after it is released, on the database as it was at that moment."""
import io
import sqlite3
import sys
import tempfile
import threading
import time
import unittest
from contextlib import redirect_stdout
from pathlib import Path

sys.path.insert(0, str(Path(__file__).resolve().parents[1] / "scripts/research"))
import fair_lock  # noqa: E402
import snapshot_read  # noqa: E402


def plain_connect(path):
    db = sqlite3.connect(path, timeout=5)
    db.row_factory = sqlite3.Row
    db.execute("PRAGMA journal_mode = WAL")
    db.execute("CREATE TABLE IF NOT EXISTS items(id INTEGER PRIMARY KEY, name TEXT NOT NULL)")
    return db


class SnapshotReadTests(unittest.TestCase):
    def setUp(self):
        folder = tempfile.TemporaryDirectory()
        self.addCleanup(folder.cleanup)
        self.path = str(Path(folder.name) / "db.sqlite")
        with plain_connect(self.path) as db:
            db.executemany("INSERT INTO items(name) VALUES(?)", [("a",), ("b",)])
        self.lock = fair_lock.FairLock("db", log=lambda line: None)
        self.lines = []

    def read(self, reader, **kw):
        return snapshot_read.read(self.path, self.lock, reader, prepare=(plain_connect,), connect=plain_connect,
                                  log=self.lines.append, **kw)

    def test_the_lock_is_held_only_to_start_the_snapshot(self):
        seen = []

        def reader(db):
            seen.append(self.lock.locked())
            time.sleep(0.3)  # the parsing and building that used to run inside the hold
            return [row["name"] for row in db.execute("SELECT name FROM items ORDER BY id")]

        holds = []
        self.assertEqual(self.read(reader, holds=holds), ["a", "b"])
        self.assertEqual(seen, [False])
        self.assertEqual(len(holds), 1)
        self.assertLess(holds[0][1], 0.1, "the lock is held for milliseconds, not for the read")
        self.assertEqual(self.lines, [])

    def test_a_writer_goes_on_while_a_snapshot_is_read_and_the_read_keeps_its_moment(self):
        def writer():
            with self.lock, plain_connect(self.path) as db:
                db.execute("INSERT INTO items(name) VALUES('c')")

        def reader(db):
            before = db.execute("SELECT count(*) FROM items").fetchone()[0]
            started = time.monotonic()
            thread = threading.Thread(target=writer)
            thread.start()
            thread.join(5)
            waited = time.monotonic() - started
            db.commit()  # a reader's commit or schema script does not end the snapshot
            db.executescript("CREATE TABLE IF NOT EXISTS items(id INTEGER PRIMARY KEY, name TEXT NOT NULL);")
            with db:
                after = db.execute("SELECT count(*) FROM items").fetchone()[0]
            return before, after, waited

        before, after, waited = self.read(reader)
        self.assertEqual((before, after), (2, 2), "the snapshot is the database as it was when the lock was taken")
        self.assertLess(waited, 2, "the writer did not wait for the read")
        with plain_connect(self.path) as db:
            self.assertEqual(db.execute("SELECT count(*) FROM items").fetchone()[0], 3)

    def test_a_read_that_writes_is_read_again_under_the_lock_even_when_it_hides_the_error(self):
        calls = []

        def reader(db):
            calls.append(self.lock.locked())
            try:
                db.execute("INSERT INTO items(name) VALUES('d')")
            except sqlite3.Error:
                pass  # a reader that swallows its errors must not return a partial result
            return db.execute("SELECT count(*) FROM items").fetchone()[0]

        with redirect_stdout(io.StringIO()):
            self.assertEqual(self.read(reader, label="writer"), 3)
        self.assertEqual(calls, [False, True], "once on the snapshot, then the old way under the lock")
        self.assertEqual(self.lines, ['{"event": "snapshot-read-fallback", "read": "writer"}'])

    def test_a_missing_table_created_inside_the_read_falls_back(self):
        def reader(db):
            db.execute("CREATE TABLE IF NOT EXISTS extra(x)")
            return "done"

        self.assertEqual(self.read(reader), "done")
        self.assertEqual(len(self.lines), 1)
        self.assertEqual(self.read(reader), "done")  # the table exists now: no fallback
        self.assertEqual(len(self.lines), 1)

    def test_a_reader_that_keeps_writing_reads_the_old_way_for_a_while_not_twice_each_time(self):
        now = [1000.0]
        calls = []

        def reader(db):
            calls.append(self.lock.locked())
            db.execute("INSERT INTO items(name) VALUES('e')")
            return "written"

        def run():
            holds = []
            result = self.read(reader, label="keeps-writing", clock=lambda: now[0], holds=holds)
            return result, holds

        self.assertEqual(run()[0], "written")
        self.assertEqual(calls, [False, True])
        run()  # once may be a table created by the old-way read: tried on a snapshot again
        self.assertEqual(calls[2:], [False, True])
        result, holds = run()  # twice in a row: straight to the old way for FALLBACK_SECONDS, one read
        self.assertEqual((result, calls[4:]), ("written", [True]))
        self.assertEqual(len(holds), 1)
        now[0] += snapshot_read.FALLBACK_SECONDS
        run()  # tried on a snapshot again
        self.assertEqual(calls[5:], [False, True])
        self.assertEqual(len(self.lines), 3)

    def test_without_a_fallback_connection_the_refusal_is_raised(self):
        def reader(db):
            db.execute("DELETE FROM items")

        with self.assertRaises(snapshot_read.WriteRefused):
            snapshot_read.read(self.path, self.lock, reader, log=self.lines.append)
        with plain_connect(self.path) as db:
            self.assertEqual(db.execute("SELECT count(*) FROM items").fetchone()[0], 2)

    def test_other_errors_are_raised_as_before(self):
        def reader(db):
            db.execute("SELECT * FROM missing_table")

        with self.assertRaises(sqlite3.OperationalError):
            self.read(reader)
        self.assertEqual(self.lines, [])
        self.assertFalse(self.lock.locked())

    def test_scripts_are_split_into_whole_statements(self):
        script = """CREATE TABLE IF NOT EXISTS a(x);
          CREATE TRIGGER IF NOT EXISTS t AFTER INSERT ON a BEGIN SELECT 1; SELECT 2; END;
          INSERT OR IGNORE INTO a VALUES(';');"""
        parts = snapshot_read.split_script(script)
        self.assertEqual(len(parts), 3)
        self.assertIn("SELECT 2; END;", parts[1])


if __name__ == "__main__":
    unittest.main()
