"""Reads on a pinned database snapshot, off the monitor's shared database lock (Dec 10).

db-lock-slow on Dec 9-10 (research-monitor-staging): the push worker held the shared lock 3-14 s on most 5-second polls (295 holds
over 3 s in three hours), each incident module 3-12 s, the state diagnostics 4-14 s; 6-10 threads queued behind each hold, so the
discovery worker ran late (discovery-poll-stale / web-push-stale flapped) and /health took 20-89 s. Those holds were spent reading a
few hundred rows and then parsing, sorting and building JSON from them in Python, while the process's other threads competed for
the GIL (about 1.3 of 8 cores): the lock was held for the computing, not for the reading.

`snapshot(path, lock)` takes the lock only to start a read transaction (WAL: the snapshot is the database as it was at that moment,
with no lock-respecting writer half-way through its work) and releases it. The caller then reads and computes off the lock; every
read sees that same moment, exactly as a read that held the lock throughout would have, and writers go on meanwhile (in WAL a
reader never blocks or waits for a writer). The connection refuses writes (PRAGMA query_only): a read that turns out to write is
noticed (`refused`) and `read` runs it again the old way, under the lock on a normal connection, so nothing is ever lost or
changed. commit()/executescript() never end the snapshot early: commit is a no-op and a script runs statement by statement.

This is not the read-only connection of #1243 (reverted in #1245: SQLITE_BUSY and state-read-fallback): the snapshot is started
under the lock on an ordinary read-write connection, schemas are prepared under the lock first, as before, and a write attempt is
detected even when the reader swallows the error.
"""
import json
import sqlite3
import time
from contextlib import contextmanager

# Statements that change the database (sqlite3 authorizer action codes). CREATE TABLE IF NOT EXISTS of an existing table reports an
# INSERT on sqlite_master without writing, so that alone is not counted; creating a missing object reports an UPDATE of it.
_WRITE_ACTIONS = frozenset({
    sqlite3.SQLITE_INSERT, sqlite3.SQLITE_UPDATE, sqlite3.SQLITE_DELETE, sqlite3.SQLITE_ALTER_TABLE,
    sqlite3.SQLITE_CREATE_INDEX, sqlite3.SQLITE_CREATE_TRIGGER, sqlite3.SQLITE_DROP_INDEX, sqlite3.SQLITE_DROP_TABLE,
    sqlite3.SQLITE_DROP_TRIGGER, sqlite3.SQLITE_DROP_VIEW,
})
_SCHEMA_TABLES = frozenset({"sqlite_master", "sqlite_schema", "sqlite_temp_master"})


class WriteRefused(Exception):
    """A read on a snapshot tried to write; it is read again under the lock."""


def is_write_refusal(error):
    return isinstance(error, sqlite3.OperationalError) and "readonly database" in str(error)


def split_script(script):
    """The statements of an executescript() script, one by one (trigger bodies stay whole)."""
    statements, current = [], ""
    for piece in script.split(";"):
        current += piece + ";"
        if sqlite3.complete_statement(current):
            if current.strip(" \t\r\n;"):
                statements.append(current)
            current = ""
    if current.strip(" \t\r\n;"):
        statements.append(current)
    return statements


class SnapshotConnection:
    """Stands in for a sqlite3 connection inside a read. Everything is passed to the real connection except what would end the
    snapshot (commit, rollback, executescript's implicit COMMIT, close)."""

    def __init__(self, db):
        object.__setattr__(self, "_db", db)
        object.__setattr__(self, "refused", False)

    def __getattr__(self, name):
        return getattr(self._db, name)

    def __setattr__(self, name, value):
        if name == "refused":
            object.__setattr__(self, name, value)
        else:
            setattr(self._db, name, value)

    def _guard(self, run, *args):
        try:
            return run(*args)
        except sqlite3.OperationalError as error:
            if is_write_refusal(error):
                self.refused = True
            raise

    def execute(self, *args):
        return self._guard(self._db.execute, *args)

    def executemany(self, *args):
        return self._guard(self._db.executemany, *args)

    def executescript(self, script):
        cursor = self._db.cursor()
        for statement in split_script(script):
            self._guard(cursor.execute, statement)
        return cursor

    def commit(self):
        pass

    def rollback(self):
        pass

    def close(self):
        pass

    def __enter__(self):
        return self

    def __exit__(self, *exc):
        return False


@contextmanager
def snapshot(path, lock, prepare=(), *, clock=time.monotonic, holds=None):
    """A SnapshotConnection on the database as it was while `lock` was held. `prepare` (connect functions) run first under the lock,
    so a missing table or column is created as before. `holds`, a list, receives (seconds waited for the lock, seconds held)."""
    asked = clock()
    with lock:
        taken = clock()
        try:
            for connect in prepare:
                connect(path).close()
            db = sqlite3.connect(path, timeout=5)
            try:
                db.row_factory = sqlite3.Row
                db.execute("PRAGMA busy_timeout = 5000")
                db.execute("PRAGMA query_only = ON")
                db.execute("BEGIN")
                db.execute("SELECT count(*) FROM sqlite_master").fetchone()  # starts the read: the snapshot is now fixed
            except BaseException:
                db.close()
                raise
        finally:
            if holds is not None:
                holds.append((taken - asked, clock() - taken))
    proxy = SnapshotConnection(db)

    def watch(action, table, _column, _database, _trigger):
        if action in _WRITE_ACTIONS and not (action == sqlite3.SQLITE_INSERT and table in _SCHEMA_TABLES):
            proxy.refused = True
        return sqlite3.SQLITE_OK

    db.set_authorizer(watch)
    try:
        yield proxy
    finally:
        db.close()


# A read that had to be read again under the lock twice in a row goes the old way for this long before a snapshot is tried again,
# so a reader that writes on every call does not cost two reads per call. One fallback alone does not count: a table missing after
# a deploy (or in a new database) is created by that first old-way read, and the next snapshot works.
FALLBACK_SECONDS = 600
_fallen_back = {}  # (path, label) -> (fallbacks in a row, old way until)


def read(path, lock, reader, *, prepare=(), connect=None, label="read", log=None, holds=None, clock=time.monotonic):
    """reader(db) on a snapshot, off the lock. If it tried to write (even when it caught the error itself), the result is
    discarded and reader runs again the way it did before: under the lock on connect(path) (one snapshot-read-fallback line),
    and that label reads the old way for FALLBACK_SECONDS. Without `connect`, WriteRefused is raised instead."""
    key = (str(path), label)
    in_a_row, until = _fallen_back.get(key, (0, float("-inf")))
    if clock() >= until:
        with snapshot(path, lock, prepare, holds=holds, clock=clock) as db:
            try:
                result = reader(db)
            except Exception:
                if not db.refused:
                    raise
            else:
                if not db.refused:
                    _fallen_back.pop(key, None)
                    return result
        in_a_row += 1
        _fallen_back[key] = (in_a_row, clock() + FALLBACK_SECONDS if in_a_row >= 2 else float("-inf"))
        (log or (lambda line: print(line, flush=True)))(json.dumps({"event": "snapshot-read-fallback", "read": label}))
    if connect is None:
        raise WriteRefused(label)
    asked = clock()
    with lock:
        taken = clock()
        try:
            with connect(path) as db:
                return reader(db)
        finally:
            if holds is not None:
                holds.append((taken - asked, clock() - taken))
