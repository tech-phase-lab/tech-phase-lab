"""A first-come, first-served lock for the monitor's shared database lock (Dec 2).

Dec 1 21:10 UTC onward (JST Dec 2 06:10), right after a deploy and during the MRVL/CRDO results: techphase.app showed members the
「遅れ」 notice for over 15 minutes although the monitor kept running. /health said discovery-poll-stale (and web-push-stale): the
discovery worker finished 7 source checks in 150-230 s, while each request took about 2 s (it normally finishes about 50 a minute).
Every other HTTP answer that does not touch the database (/twelve/lease, about 0.1 s) stayed fast, so the process was not short of CPU;
the discovery worker was waiting for the shared database lock (snapshotLockWaitMs up to 28 s in live-build-slow, /health 18 s).

threading.Lock is not fair: a thread that releases it and asks again at once usually gets it back before a thread that has been
waiting. The incident watch (every 5 s) and the push worker (eight short holds every 5 s) release and take the lock again all the time,
so the discovery worker, which needs it once per source check, could wait tens of seconds each time. FairLock hands the lock to
waiters in the order they asked. It also writes one line (`db-lock-slow`: the function that held it, for how long, how long it had
waited) when a hold is longer than SLOW_HOLD_SECONDS, so the next slow holder is named in the logs. No values, only code names.
"""
import collections
import json
import sys
import threading
import time

SLOW_HOLD_SECONDS = 3.0


def _caller(depth):
    try:
        frame = sys._getframe(depth)
        return f"{frame.f_code.co_name}:{frame.f_lineno}"
    except ValueError:
        return "unknown"


class FairLock:
    """Drop-in for threading.Lock (acquire/release/locked/with), granted in the order of asking."""

    def __init__(self, name="lock", slow_hold_seconds=SLOW_HOLD_SECONDS, log=None, clock=time.monotonic):
        self.name = name
        self.slow_hold_seconds = slow_hold_seconds
        self._log = log or (lambda line: print(line, flush=True))
        self._clock = clock
        self._condition = threading.Condition(threading.Lock())
        self._waiters = collections.deque()
        self._held = False
        self._holder = None
        self._held_at = 0.0
        self._waited = 0.0

    def acquire(self, blocking=True, timeout=-1, _depth=2):
        asked = self._clock()
        with self._condition:
            if not self._held and not self._waiters:
                self._take(asked, asked, _depth)
                return True
            if not blocking:
                return False
            ticket = object()
            self._waiters.append(ticket)
            deadline = None if timeout is None or timeout < 0 else asked + timeout
            try:
                while self._held or self._waiters[0] is not ticket:
                    remaining = None if deadline is None else deadline - self._clock()
                    if remaining is not None and remaining <= 0:
                        self._leave(ticket)
                        return False
                    self._condition.wait(remaining)
            except BaseException:
                self._leave(ticket)
                raise
            self._waiters.popleft()
            self._take(asked, self._clock(), _depth)
            return True

    def _leave(self, ticket):
        """A waiter that gives up leaves the queue; the next one may be able to go now."""
        try:
            self._waiters.remove(ticket)
        except ValueError:
            pass
        self._condition.notify_all()

    def _take(self, asked, now, depth):
        self._held = True
        self._held_at = now
        self._waited = now - asked
        self._holder = _caller(depth + 1)

    def release(self):
        with self._condition:
            if not self._held:
                raise RuntimeError("release unlocked lock")
            held_for = self._clock() - self._held_at
            holder, waited, queued = self._holder, self._waited, len(self._waiters)
            self._held = False
            self._holder = None
            self._condition.notify_all()
        if held_for >= self.slow_hold_seconds:
            try:
                self._log(json.dumps({"event": "db-lock-slow" if self.name == "db" else f"{self.name}-lock-slow",
                                      "holder": holder, "heldMs": round(held_for * 1000),
                                      "waitedMs": round(waited * 1000), "queued": queued}))
            except Exception:
                pass

    def locked(self):
        with self._condition:
            return self._held

    def __enter__(self):
        self.acquire(_depth=3)
        return True

    def __exit__(self, *_exc):
        self.release()
        return False
