"""Supervised long-running monitor threads (Dec 1).

Nov 30 15:17 UTC, right after a deploy: the brief-generator thread raised sqlite3.OperationalError "database is locked" while the new
process recovered interrupted jobs, and the thread was gone until the next restart. Nothing in /health said so. Every long-running
monitor thread now runs inside Supervisor.run: an exception is logged as one code-only line (thread name, exception class, the
value-free detail of service.failure_detail), the thread backs off and starts its work again. A target that returns on its own (not
configured, or stopped) is not restarted. status() and issues() put each thread on /health, so a dead or repeatedly failing thread
turns the monitor's health to "degraded" and the production check (production_watch.check_monitor_health) fails.
"""
import json
import os
import threading
import time
from datetime import datetime, timezone

BACKOFF_FIRST_SECONDS = 2
BACKOFF_MAX_SECONDS = 300
# A run that lasted this long before it failed counts as healthy: the failure count starts again from one.
STABLE_RUN_SECONDS = 600
# This many failures in a row (each run shorter than STABLE_RUN_SECONDS) is a health issue.
FAILING_AFTER = 3


def stamp(epoch):
    return datetime.fromtimestamp(epoch, timezone.utc).isoformat(timespec="seconds").replace("+00:00", "Z")


def thread_cpu_seconds(native_id, root="/proc/self/task"):
    """CPU seconds (user + system) one thread has used, from Linux /proc; None elsewhere (Dec 2: which thread keeps the process busy)."""
    try:
        with open(f"{root}/{int(native_id)}/stat") as handle:
            fields = handle.read().rsplit(")", 1)[1].split()
        return round((int(fields[11]) + int(fields[12])) / os.sysconf("SC_CLK_TCK"), 1)
    except (OSError, ValueError, IndexError, TypeError):
        return None


def backoff_seconds(failures):
    return min(BACKOFF_MAX_SECONDS, BACKOFF_FIRST_SECONDS * 2 ** max(0, failures - 1))


class Supervisor:
    def __init__(self, stop_event, detail=None, clock=time.time, log=None):
        self.stop_event = stop_event
        self.detail = detail or (lambda exc: "")
        self.clock = clock
        self.log = log or (lambda line: print(line, flush=True))
        self.lock = threading.Lock()
        self.threads = {}   # name -> threading.Thread
        self.state = {}     # name -> public state (no message, no value)
        self.started = {}   # name -> epoch seconds the current run started
        self.launched = False   # start_all has run: from then on a thread that was never started is a health issue

    def start_all(self):
        """Start every registered thread that has not been started, in the order they were created, and return their names.
        Dec 7: the feed watchdog was created but never started (it sat in "created" on /health with FEED_WATCHDOG=true), because the
        service started its threads from a hand-written list. Starting from the registry means a new thread cannot be left out."""
        with self.lock:
            pending = [(name, worker) for name, worker in self.threads.items() if worker.ident is None]
            self.launched = True
        for _name, worker in pending:
            worker.start()
        return [name for name, _worker in pending]

    def join_all(self, timeouts=None, default=15):
        """Join every started thread (per-name timeouts in seconds, `default` otherwise); the names still alive are returned."""
        timeouts = timeouts or {}
        with self.lock:
            workers = list(self.threads.items())
        for name, worker in workers:
            if worker.ident is not None:
                worker.join(timeout=timeouts.get(name, default))
        return [name for name, worker in workers if worker.is_alive()]

    def thread(self, name, target, *args, restart=True):
        """A daemon thread named `name` that runs target(*args) under supervision. restart=False: a failure is logged and shown on
        /health ("failed") but the work is not started again (one-shot work that must never run twice, such as the X trials)."""
        worker = threading.Thread(target=self.run, args=(name, target, args, restart), name=name, daemon=True)
        with self.lock:
            self.threads[name] = worker
            self.state[name] = {"state": "created", "restarts": 0, "consecutiveFailures": 0, "lastError": None,
                                "lastErrorDetail": None, "lastErrorAt": None, "startedAt": None, "endedAt": None}
        return worker

    def _update(self, name, **values):
        with self.lock:
            self.state[name].update(values)

    def run(self, name, target, args=(), restart=True):
        failures = 0
        while not self.stop_event.is_set():
            started = self.clock()
            with self.lock:
                self.started[name] = started
            self._update(name, state="running", startedAt=stamp(started))
            try:
                target(*args)
            except Exception as exc:
                failures = 1 if self.clock() - started >= STABLE_RUN_SECONDS else failures + 1
                delay = backoff_seconds(failures) if restart else None
                detail = (self.detail(exc) or "")[:200]
                with self.lock:
                    entry = self.state[name]
                    entry.update(state="restarting" if restart else "failed", consecutiveFailures=failures, lastError=type(exc).__name__,
                                 lastErrorDetail=detail or None, lastErrorAt=stamp(self.clock()))
                    entry["restarts"] += 1 if restart else 0
                # Code only: the thread, the exception class and the value-free detail. Never the message (it can carry source data).
                self.log(json.dumps({"event": "thread-restart" if restart else "thread-failed", "thread": name, "error": type(exc).__name__,
                                     "detail": detail or None, "failures": failures, "backoffSeconds": delay}))
                if not restart:
                    return
                self.stop_event.wait(delay)
                continue
            self._update(name, state="ended", endedAt=stamp(self.clock()))
            return
        self._update(name, state="stopped", endedAt=stamp(self.clock()))

    def status(self):
        """name -> state, with whether the thread is alive. "dead": started, not alive, and it never ended on its own."""
        with self.lock:
            items = [(name, dict(entry), self.threads[name], self.started.get(name)) for name, entry in self.state.items()]
        now = self.clock()
        out = {}
        for name, entry, worker, started in items:
            entry["alive"] = worker.is_alive()
            cpu = thread_cpu_seconds(worker.native_id) if entry["alive"] and worker.native_id is not None else None
            if cpu is not None:
                entry["cpuSeconds"] = cpu
            if entry["state"] == "running" and started is not None and now - started >= STABLE_RUN_SECONDS:
                entry["consecutiveFailures"] = 0   # running well again since its last failure
            if entry["state"] in ("running", "restarting") and not entry["alive"] and worker.ident is not None:
                entry["state"] = "dead"
            if entry["state"] == "created" and worker.ident is None and self.launched:
                entry["state"] = "not-started"
            out[name] = entry
        return out

    def issues(self, status=None):
        """Health issues: a thread that died (worker-thread-dead), keeps failing (worker-thread-failing) or was created but never
        started after the service started its threads (worker-thread-not-started)."""
        status = self.status() if status is None else status
        issues = []
        if any(entry["state"] == "dead" for entry in status.values()):
            issues.append("worker-thread-dead")
        if any(entry["state"] == "not-started" for entry in status.values()):
            issues.append("worker-thread-not-started")
        if any(entry["state"] in ("running", "restarting") and entry["consecutiveFailures"] >= FAILING_AFTER
               for entry in status.values()):
            issues.append("worker-thread-failing")
        return issues

    def summary(self, status=None):
        """The short form for /health: counts, and the names of threads that are not well (names only)."""
        status = self.status() if status is None else status
        return {
            "total": len(status),
            "running": sum(entry["state"] == "running" for entry in status.values()),
            "restarting": sorted(name for name, entry in status.items() if entry["state"] == "restarting"),
            "dead": sorted(name for name, entry in status.items() if entry["state"] == "dead"),
            "notStarted": sorted(name for name, entry in status.items() if entry["state"] == "not-started"),
            "failed": sorted(name for name, entry in status.items() if entry["state"] == "failed"),
            "failing": sorted(name for name, entry in status.items()
                              if entry["state"] in ("running", "restarting") and entry["consecutiveFailures"] >= FAILING_AFTER),
            "restartsSinceStart": sum(entry["restarts"] for entry in status.values()),
            # Dec 2: the five threads that used the most CPU since they started (names and seconds only).
            "busiest": [{"thread": name, "cpuSeconds": entry["cpuSeconds"]} for name, entry in
                        sorted(((n, e) for n, e in status.items() if e.get("cpuSeconds") is not None),
                               key=lambda item: -item[1]["cpuSeconds"])[:5]],
            "threads": status,
        }
