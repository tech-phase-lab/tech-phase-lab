"""The earnings-selfcheck cron container's entry point (Nov 20): the earnings self-check, then the production watch.

Each prints its own one line of JSON (or DISABLED). A crash in one check does not skip the other. Read-only, like both checks.

Nov 23 (owner): a check that ran to the end and found a problem no longer makes the cron run CRASHED (a "deployment crashed"
mail every morning and a failing Railway check on every release PR). Its result goes to the monitor's incident alerts instead
(cron_report.py): the owner is alerted once when it opens and once when it is resolved, and the run exits 0.

Dec 10 (owner: 「不合格の通知きすぎ」): the Dec 9 22:34 UTC run sent three alerts for one run: a push for the self-check, a push for
the production watch, and Railway's "Deploy Crashed" mail, because the production watch's report timed out while the monitor was
busy and the run exited 1. Now one run sends ONE report (job daily-checks) naming every failed check, the failing companies and,
in the owner's push, what members see (cron_report.DAILY_TEXT). A check that raised is part of that report ("earnings-error").
A report that could not be delivered is sent once more REPORT_RETRY_SECONDS later. The run exits 1 only when something failed
and the report could not be delivered at all, so a problem is never silent and never alerted twice.
"""
import json
import sys
import time

import cron_report
import earnings_selfcheck
import production_watch

REPORT_RETRY_SECONDS = 20
MAX_TICKERS = 4
PREFIX = {"earnings-selfcheck": "earnings", "production-watch": "watch"}


def report_codes(name, failed, summary=None):
    """The daily-checks codes of one check's failure: '<earnings|watch>-<check>', plus 't-<TICKER>' for the companies the
    earnings self-check names (regressions, then gaps; at most MAX_TICKERS)."""
    prefix = PREFIX.get(name, name)
    codes = ["%s-%s" % (prefix, code) for code in failed]
    if prefix == "earnings" and isinstance(summary, dict):
        tickers = [*(summary.get("regressions") or []), *(summary.get("gaps") or [])]
        codes += ["t-" + t for t in dict.fromkeys(str(t) for t in tickers) if cron_report.CODE.fullmatch("t-" + t)][:MAX_TICKERS]
    return [code for code in codes if cron_report.CODE.fullmatch(code)]


def main(checks=None, report=cron_report.send, sleep=time.sleep):
    checks = checks or (("earnings-selfcheck", earnings_selfcheck.check), ("production-watch", production_watch.check))
    codes, ran = [], False
    for name, check in checks:
        try:
            failed = check()
        except Exception as exc:
            print(json.dumps({"check": name, "ok": False, "error": type(exc).__name__}, separators=(",", ":")), flush=True)
            codes += report_codes(name, ["error"])
            ran = True
            continue
        if failed is None:  # disabled
            continue
        ran = True
        if failed:
            codes += report_codes(name, failed, earnings_selfcheck.LAST if name == "earnings-selfcheck" else None)
    if not ran:
        return 0
    codes = list(dict.fromkeys(codes))[:cron_report.MAX_CODES]
    ok = not codes
    delivered = report(cron_report.DAILY_JOB, ok, codes)
    line = {"check": cron_report.DAILY_JOB, "ok": ok, "codes": codes, "report": delivered}
    if delivered == "failed":  # the monitor answered late or not at all (Dec 9: it was busy); asked once more
        sleep(REPORT_RETRY_SECONDS)
        delivered = report(cron_report.DAILY_JOB, ok, codes)
        line.update(report=delivered, retried=True)
    print(json.dumps(line, separators=(",", ":")), flush=True)
    return 1 if codes and delivered != "delivered" else 0


if __name__ == "__main__":
    sys.exit(main())
