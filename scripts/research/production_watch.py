"""Daily production watch (owner, Nov 20). Read-only.

Requests the public production pages' APIs on techphase.app and the research monitor's /health once, and checks their content,
not only the status: non-empty answers, fresh timestamps, no snapshot fallback or diagnostic error mode, and response times.
It prints ONE line of JSON of true/false values, counts, HTTP statuses and milliseconds (never titles, URLs, figures or any
environment value). Run on its own it exits 1 when any check fails; in the daily cron (daily_checks.py, Nov 23) the result goes to
the monitor's incident alerts instead and the run exits 0. It writes nothing. Every site request is the same anonymous GET a
visitor's browser makes; the monitor's /health needs a token since Dec 7 (monitor_token below).

    PRODUCTION_WATCH=true python3 scripts/research/production_watch.py

It runs from the earnings self-check's cron container (scripts/research/daily_checks.py), which already has
EARNINGS_SELFCHECK=true; that flag enables it too. PRODUCTION_WATCH=false turns it off. Without either it prints DISABLED and
exits 0. PRODUCTION_WATCH_SITE_URL and PRODUCTION_WATCH_MONITOR_URL override the two hosts (for a local check only).

Nov 27 (HQ): one check is not anonymous. `proCompare` reads the PRO-only Stock Comparison of six fixed large-cap pairs from the site's
internal check route (app/api/research/internal/pro-check, read-only, 404 without the token) with `Authorization: Bearer
<COMPARISON_WARM_SECRET>`, the secret the monitor already sends to the comparison's warm job. It passes when every company has all seven
factors and no invalid figure. The secret is sent only to the site host over https (or a local http host) and never printed. Without it
the check is skipped (shown as "skipped":"no-token", not a failure). Its per-company detail is a second line:
{"check":"pro-compare","companies":{"NVDA":{"missing":[],"invalid":[],"strengths":3,"weaknesses":1},...}} (factor ids, field codes and counts).

Nov 29 (HQ): the same route also returns the day's rotation over about 300 companies a member can pick (lib/research/pro-check-rotation.json,
ten comparisons a day), and every company's strengths and weaknesses must never talk about the share price ("priceTalk"). A rotation
company fails the check on share-price talk, a missing factor the screen cannot explain, or a figure that is wrong for any company
(check_rotation); its problems appear under "rotation" in the second line.
"""
import json
import os
import sys
import time
from datetime import datetime, timedelta, timezone
from urllib.error import HTTPError, URLError
from urllib.parse import urlsplit
from urllib.request import Request, urlopen
from zoneinfo import ZoneInfo

SITE = "https://techphase.app"
MONITOR = "https://research-monitor-staging-research-staging.up.railway.app"
USER_AGENT = "TechPhaseProductionWatch/1.0"
MAX_BYTES = 6_000_000
HOUR = 3600
ET = ZoneInfo("America/New_York")
NEWS_TRADING_HOURS = 72
PRO_COMPARE_PAIRS = (("BRK-B", "ORCL"), ("NVDA", "AMD"), ("JPM", "GS"), ("PG", "KO"), ("MET", "PRU"), ("AAPL", "MSFT"))
PRO_FACTORS = ("financial", "profitability", "valuation", "stability", "momentum", "growth", "cash")
# The route answers within 120 seconds: the fixed pairs, then the day's rotation until its 80-second budget (pro-check-server.ts).
PRO_COMPARE_LIMIT = 110
# Rotation comparisons that are not failures: one the time budget did not reach, a ticker that is no longer listed.
ROTATION_SKIPS = ("time-budget", "unknown-company")
# Invalid-figure codes that are wrong for any company (lib/research/pro-check.ts invalidNumbers); "absurd:" margins are not among them.
ROTATION_INVALID = ("nonFinite", "negative", "nonPositive", "score", "date")
# Dec 8 (08:22 UTC): AAPL and MSFT had every figure but price momentum, whose price series the site could not read at that moment (the
# screen's own reason, lib/research/comparison-scorecard.ts missingReason). A run whose only gap is that is asked again before the owner
# is alerted, like an SEC refusal; "Not enough price history" (a series that was read but is too short or too old) is not.
PRICES_NOT_LOADED = "Price data not loaded yet"


def enabled(env=None):
    env = os.environ if env is None else env
    flag = env.get("PRODUCTION_WATCH", "").strip().lower()
    if flag == "false":
        return False
    return flag == "true" or env.get("EARNINGS_SELFCHECK") == "true"


def parse_time(value):
    if not isinstance(value, str) or not value:
        return None
    try:
        parsed = datetime.fromisoformat(value.replace("Z", "+00:00"))
    except ValueError:
        return None
    return parsed if parsed.tzinfo else parsed.replace(tzinfo=timezone.utc)


def newest_age_seconds(values, now):
    times = [t for t in (parse_time(v) for v in values) if t is not None]
    return round((now - max(times)).total_seconds()) if times else None


def fresh(age, window):
    return age is not None and -300 <= age <= window


def request(url, timeout, token=None):
    """(status, payload or None, milliseconds, error code or None). Error codes are fixed words, never exception text."""
    started = time.monotonic()
    headers = {"User-Agent": USER_AGENT, "Accept": "application/json"}
    if token:
        headers["Authorization"] = "Bearer " + token
    try:
        with urlopen(Request(url, headers=headers), timeout=timeout) as response:
            body = response.read(MAX_BYTES + 1)
            status = response.status
    except HTTPError as exc:
        return exc.code, None, round((time.monotonic() - started) * 1000), "http-error"
    except (TimeoutError, URLError, OSError) as exc:
        reason = getattr(exc, "reason", exc)
        code = "timeout" if isinstance(reason, TimeoutError) or "timed out" in str(reason) else "unreachable"
        return None, None, round((time.monotonic() - started) * 1000), code
    ms = round((time.monotonic() - started) * 1000)
    if len(body) > MAX_BYTES:
        return status, None, ms, "oversized"
    try:
        return status, json.loads(body), ms, None
    except (UnicodeDecodeError, json.JSONDecodeError):
        return status, None, ms, "invalid-json"


# Each validator returns a dict of booleans and counts; "valid" is the content verdict.

def check_company_wire(data, now):
    """Home LIVE band (company headlines, last 24 hours)."""
    items = [item for group in (data.get("items") or {}).values() if isinstance(group, list) for item in group]
    age = newest_age_seconds([item.get("publishedAt") for item in items], now)
    titled = sum(1 for item in items if item.get("titleJa") or item.get("titleEn"))
    return {"valid": data.get("ok") is True and len(items) >= 10 and titled == len(items) and fresh(age, 12 * HOUR),
            "items": len(items), "newestAgeSeconds": age}


def market_holidays():
    """NYSE holidays (the calendar the price alerts use); empty if it cannot be loaded, so only weekends are skipped."""
    try:
        import price_alerts
        return price_alerts.HOLIDAYS
    except Exception:
        return frozenset()


def trading_day_seconds(start, end, holidays=None):
    """Seconds between two instants that fall on U.S. trading days (New York weekdays that are not NYSE holidays)."""
    holidays = market_holidays() if holidays is None else holidays
    if start >= end:
        return 0
    start, end = start.astimezone(ET), end.astimezone(ET)
    total, day = 0.0, start.date()
    while day <= end.date():
        if day.weekday() < 5 and day.isoformat() not in holidays:
            begin = datetime(day.year, day.month, day.day, tzinfo=ET)
            finish = begin + timedelta(days=1)
            total += max(0.0, (min(finish, end) - max(begin, start)).total_seconds())
        day += timedelta(days=1)
    return round(total)


def check_news(data, now, holidays=None):
    """Home news list: the public (FREE) view of /api/research/news."""
    lists = ("items", "officialUpdates", "analystUpdates", "marketUpdates", "resultBriefs")
    entries = [entry for key in lists for entry in (data.get(key) or []) if isinstance(entry, dict)]
    times = [t for t in (parse_time(entry.get("observedAt") or entry.get("publishedAt")) for entry in entries) if t is not None]
    age = round((now - max(times)).total_seconds()) if times else None
    # Nov 23 (owner): weekends and NYSE holidays have no economic releases or results, so only trading-day time counts.
    # The newest entry may be up to three trading days old (a Wednesday-evening entry still passes on Sunday night).
    trading_age = trading_day_seconds(max(times), now, holidays) if times else None
    return {"valid": data.get("ok") is True and len(entries) >= 1 and age is not None and age >= -300
                     and trading_age <= NEWS_TRADING_HOURS * HOUR,
            "entries": len(entries), "newestAgeSeconds": age, "tradingAgeSeconds": trading_age}


def check_live(data, now):
    """The operator intake page's live monitor answer: never the bundled snapshot fallback."""
    snapshot = data.get("snapshot") or {}
    monitor = data.get("monitor") or {}
    generated = newest_age_seconds([snapshot.get("generatedAt")], now)
    cycle = monitor.get("lastCycleAgeSeconds")
    # Dec 7: the anonymous answer is the public summary (lib/research/live-public.ts), which carries the count, not the sources.
    count = snapshot.get("sourceCount")
    sources = count if isinstance(count, int) and not isinstance(count, bool) else len(snapshot.get("sources") or [])
    return {"valid": (data.get("ok") is True and data.get("mode") == "automatic" and not data.get("error")
                      and not data.get("diagnosticReason") and sources >= 100 and fresh(generated, 600)
                      and isinstance(cycle, (int, float)) and cycle <= 600),
            "automatic": data.get("mode") == "automatic", "fallback": data.get("mode") == "snapshot",
            "sources": sources, "snapshotAgeSeconds": generated,
            "cycleAgeSeconds": round(cycle) if isinstance(cycle, (int, float)) else None}


def check_freshness(data, now):
    """The few bytes every page asks for: whether new information is still arriving."""
    age = newest_age_seconds([data.get("lastCycleAt")], now)
    return {"valid": data.get("ok") is True and data.get("status") == "ok" and fresh(age, 600),
            "statusOk": data.get("status") == "ok", "cycleAgeSeconds": age}


def check_earnings(data, now):
    """Calendar earnings results (the recent window)."""
    briefs = [brief for brief in (data.get("resultBriefs") or []) if isinstance(brief, dict)]
    age = newest_age_seconds([brief.get("publicAt") or brief.get("observedAt") or brief.get("publishedAt") for brief in briefs], now)
    with_facts = sum(1 for brief in briefs if brief.get("facts"))
    # Between reporting seasons a few weeks can pass without results.
    return {"valid": data.get("ok") is True and data.get("complete") is True and len(briefs) >= 1 and with_facts >= 1
                     and fresh(age, 30 * 24 * HOUR),
            "complete": data.get("complete") is True, "results": len(briefs), "withFacts": with_facts, "newestAgeSeconds": age}


def check_compare_search(data, now):
    """Stock Comparison search (scope=compare) finds a tracked company."""
    results = [row for row in (data.get("results") or []) if isinstance(row, dict)]
    found = any(row.get("ticker") == "NVDA" for row in results)
    return {"valid": data.get("ok") is True and found, "results": len(results), "found": found}


# Owner, Dec 16 (「そうしてください」): web-push-stale opens and resolves within a minute or two while the push worker waits its turn for the
# monitor's lock (every notice still went out: 32 of 32 in 24 hours, within 43 s). The morning check counts it only once the worker's last
# poll is this old, so a brief wait no longer sends 「重大な異常」.
WEB_PUSH_STALE_SECONDS = 300


def check_monitor_health(data, now):
    """The research monitor itself (the public /health of the production monitor)."""
    health = data.get("health") or {}
    age = newest_age_seconds([data.get("lastCycleAt")], now)
    issues = health.get("issues") if isinstance(health.get("issues"), list) else []
    push = data.get("webPush") if isinstance(data.get("webPush"), dict) else {}
    poll_age = push.get("lastPollAgeSeconds")
    brief_push_wait = isinstance(poll_age, (int, float)) and poll_age < WEB_PUSH_STALE_SECONDS
    if brief_push_wait and "web-push-stale" in issues:
        issues = [issue for issue in issues if issue != "web-push-stale"]
        if not issues and health.get("status") == "degraded":
            health = {**health, "status": "ready"}
    return {"valid": data.get("ready") is True and health.get("status") == "ready" and not issues and fresh(age, 600),
            "ready": data.get("ready") is True, "statusReady": health.get("status") == "ready",
            "issues": len(issues), "cycleAgeSeconds": age}


def check_rotation(pairs):
    """The day's rotation over the companies a member can pick (Nov 29, HQ): a comparison that could not be built (other than one the time
    budget did not reach, or a ticker no longer listed), any card or panel bullet that talks about the share price, a missing factor the
    screen cannot explain, or a figure that cannot be right for any company (NaN, a negative balance-sheet amount, a score outside 0-10,
    a future date). A large margin or growth figure alone is not counted: a small company's losses can exceed its revenue."""
    detail, problems, checked, skipped = {}, [], 0, []
    for pair in pairs:
        tickers = "/".join(str(t) for t in (pair.get("tickers") or []))
        if pair.get("ok") is not True:
            if pair.get("error") in ROTATION_SKIPS:
                skipped.append(tickers)
            else:
                problems.append(tickers + "=" + str(pair.get("error") or "absent"))
            continue
        # The overall verdict sentence never speaks of the share price (owner, Nov 29).
        summary = [str(lang) for lang in (pair.get("summaryPriceTalk") or []) if lang in ("ja", "en")]
        if summary:
            problems.append(tickers + ":summary-price=" + ",".join(summary))
            detail.setdefault("summary", {"summaryPrice": []})["summaryPrice"].append(tickers)
        for company in pair.get("companies") or []:
            if not isinstance(company, dict):
                continue
            checked += 1
            ticker = str(company.get("ticker"))
            price = [str(i) for i in (company.get("priceTalk") or [])][:5]
            unexplained = [str(f) for f in (company.get("unexplained") or []) if f in PRO_FACTORS]
            invalid = [str(code) for code in (company.get("invalid") or []) if str(code).split(":")[0] in ROTATION_INVALID][:10]
            if company.get("status") == "unavailable" and "status:unavailable" not in invalid:
                invalid.append("status:unavailable")
            if price:
                problems.append(ticker + ":price=" + ",".join(price))
            if unexplained:
                problems.append(ticker + ":unexplained=" + ",".join(unexplained))
            if invalid:
                problems.append(ticker + ":invalid=" + ",".join(invalid))
            stale = [str(f) for f in (company.get("stale") or []) if f in PRO_FACTORS]
            if stale:
                problems.append(ticker + ":stale=" + ",".join(stale))
            if price or unexplained or invalid or stale:
                detail[ticker] = {"price": price, "unexplained": unexplained, "invalid": invalid, **({"stale": stale} if stale else {})}
    return {"checked": checked, "skipped": skipped, "problems": problems, "detail": detail}


def check_pro_compare(data, now):
    """The PRO-only Stock Comparison of the fixed pairs (site's internal check route): every pair built, every company with all seven
    factors, no invalid figure and no share-price talk in its strengths and weaknesses; then the day's rotation (check_rotation).
    "detail" (factor ids, field codes, counts) goes to its own log line, not into the summary."""
    pairs = [pair for pair in (data.get("pairs") or []) if isinstance(pair, dict)]
    by_tickers = {tuple(pair.get("tickers") or ()): pair for pair in pairs if not pair.get("rotation")}
    detail, problems, missing_total, invalid_total, failed_pairs = {}, [], 0, 0, []
    price_total = stale_total = 0
    for tickers in PRO_COMPARE_PAIRS:
        pair = by_tickers.get(tickers)
        if not pair or pair.get("ok") is not True:
            failed_pairs.append("/".join(tickers))
            problems.append("/".join(tickers) + "=" + str((pair or {}).get("error") or "absent"))
            continue
        companies = {c.get("ticker"): c for c in (pair.get("companies") or []) if isinstance(c, dict)}
        for ticker in tickers:
            company = companies.get(ticker)
            if not company:
                failed_pairs.append("/".join(tickers))
                problems.append(ticker + "=absent")
                continue
            factors = company.get("factors") or {}
            present = [f for f in (factors.get("present") or []) if f in PRO_FACTORS]
            missing = [f for f in PRO_FACTORS if f not in present]
            invalid = [str(code) for code in (company.get("invalid") or [])][:10]
            if company.get("status") != "ready" and not any(code.startswith("status:") for code in invalid):
                invalid.append("status:" + str(company.get("status")))
            price = [str(i) for i in (company.get("priceTalk") or [])][:5]
            # A factor shown from a late figure with its own date (pro-check.ts "stale"): fine for the member, still alerted here.
            stale = [f for f in (company.get("stale") or []) if f in PRO_FACTORS]
            stale_total += len(stale)
            missing_total += len(missing)
            invalid_total += len(invalid)
            price_total += len(price)
            if missing:
                problems.append(ticker + ":missing=" + ",".join(missing))
            if invalid:
                problems.append(ticker + ":invalid=" + ",".join(invalid))
            if price:
                problems.append(ticker + ":price=" + ",".join(price))
            if stale:
                problems.append(ticker + ":stale=" + ",".join(stale))
            # The screen's reason for each missing factor (pro-check.ts summarizeCompany "why"), so the log says why, not only what.
            why = company.get("why") if isinstance(company.get("why"), dict) else {}
            reasons = {f: str(why[f])[:80] for f in missing if why.get(f)}
            detail[ticker] = {"missing": missing, "invalid": invalid, "strengths": len(company.get("strengths") or []),
                              "weaknesses": len(company.get("weaknesses") or []), **({"why": reasons} if reasons else {}),
                              **({"price": price} if price else {}), **({"stale": stale} if stale else {})}
    complete = len(detail) == sum(len(t) for t in PRO_COMPARE_PAIRS)
    rotation = check_rotation([pair for pair in pairs if pair.get("rotation")])
    problems.extend(rotation["problems"])
    return {"valid": data.get("ok") is True and complete and not failed_pairs and missing_total == 0 and invalid_total == 0
            and price_total == 0 and stale_total == 0 and not rotation["problems"],
            "pairs": len(PRO_COMPARE_PAIRS) - len(set(failed_pairs)), "companies": len(detail), "missingFactors": missing_total,
            "invalidNumbers": invalid_total, "priceTalk": price_total, "staleFactors": stale_total, "rotationCompanies": rotation["checked"],
            "rotationSkipped": len(rotation["skipped"]), "rotationProblems": len(rotation["problems"]),
            "problems": ";".join(problems)[:600], "detail": {**detail, **({"rotation": rotation["detail"]} if rotation["detail"] else {})}}


def token_allowed(site):
    """The secret goes only to the site over https, or to a local host for a local check."""
    parts = urlsplit(site)
    return parts.scheme == "https" or (parts.scheme == "http" and parts.hostname in ("localhost", "127.0.0.1"))


def checks(site=SITE, monitor=MONITOR):
    """(name, url, validator, response-time limit in seconds)."""
    return [
        ("homeBand", f"{site}/api/research/company-wire", check_company_wire, 5),
        ("news", f"{site}/api/research/news", check_news, 5),
        ("live", f"{site}/api/research/live", check_live, 8),
        ("freshness", f"{site}/api/research/freshness", check_freshness, 8),
        ("earningsResults", f"{site}/api/research/earnings-results?month=recent", check_earnings, 5),
        ("compareSearch", f"{site}/api/research/stocks?scope=compare&q=NVDA&limit=10", check_compare_search, 5),
        ("monitorHealth", f"{monitor}/health", check_monitor_health, 15),
    ]


def monitor_token(env=None):
    """Dec 7 (owner): the monitor's /health needs a token. The site's server token when this runs by hand (RESEARCH_MONITOR_TOKEN, or the
    monitor's own name for it, RESEARCH_API_TOKEN), else the daily cron's report token, which the cron container already holds and the
    monitor accepts for /health (read-only). None when none is set (then /health answers 401 and the check fails)."""
    env = os.environ if env is None else env
    for name in ("RESEARCH_MONITOR_TOKEN", "RESEARCH_API_TOKEN", "RESEARCH_CRON_REPORT_TOKEN"):
        value = str(env.get(name, "")).strip()
        if value and "\r" not in value and "\n" not in value:
            return value
    return None


RETRY_CHECKS = frozenset({"monitorHealth", "freshness"})
RETRY_SECONDS = 60


def attempt(fetch, url, limit, secret, validator, details, name, now=None):
    """One request and its verdict: {"status", "ms", "fast", ("error"), validator fields..., "ok"}."""
    status, data, ms, error = fetch(url, limit + 10, secret) if secret else fetch(url, limit + 10)
    result = {"status": status, "ms": ms, "fast": ms <= limit * 1000}
    if error:
        result["error"] = error
    if isinstance(data, dict):
        try:
            verdict = validator(data, now or datetime.now(timezone.utc))
            if "detail" in verdict:
                details[name] = verdict.pop("detail")
            result.update(verdict)
        except Exception:
            result["valid"] = False
            result["error"] = "unexpected-shape"
    else:
        result["valid"] = False
    result["ok"] = status == 200 and result["valid"] and result["fast"] and not error
    return result


def run(fetch=None, now=None, site=SITE, monitor=MONITOR, token=None, public=True, health_token=None, sleep=None):
    """public=False: the proCompare check alone (the monitor's own daily run, monitor_pro_compare). health_token goes only to the
    monitor's /health, over https (or a local http host). A check in RETRY_CHECKS that fails is asked once more RETRY_SECONDS later
    (sleep: for tests); its first answer is kept under "retried"."""
    fetch = fetch or request  # looked up at call time
    results, details = {}, {}
    monitor_secret = health_token if health_token and token_allowed(monitor) else None
    plan = [(name, url, validator, limit, monitor_secret if name == "monitorHealth" else None)
            for name, url, validator, limit in checks(site, monitor)] if public else []
    if token and token_allowed(site):
        plan.append(("proCompare", f"{site}/api/research/internal/pro-check", check_pro_compare, PRO_COMPARE_LIMIT, token))
    else:
        results["proCompare"] = {"ok": True, "skipped": "no-token" if not token else "insecure-site"}
    sleep = sleep or time.sleep
    for name, url, validator, limit, secret in plan:
        result = attempt(fetch, url, limit, secret, validator, details, name, now)
        if not result["ok"] and name in RETRY_CHECKS:
            # Dec 10: one slow or "delayed" answer of the monitor is not a failure on its own (Dec 9 22:37 UTC: /health 20.8 s and
            # freshness "delayed" for the three minutes the monitor's database lock was busy); asked once more RETRY_SECONDS later.
            first = {key: result[key] for key in ("status", "ms", "error", "valid") if key in result}
            sleep(RETRY_SECONDS)
            result = attempt(fetch, url, limit, secret, validator, details, name, now)
            result["retried"] = first
        results[name] = result
    failed = [name for name, result in results.items() if not result["ok"]]
    return {"ok": not failed, "failed": failed, "checks": results, "details": details,
            "generatedAt": datetime.now(timezone.utc).isoformat(timespec="seconds")}


def check():
    """Run and print the one line. None when disabled, otherwise the names of the failed checks ([] when all passed)."""
    if not enabled():
        print("DISABLED: set PRODUCTION_WATCH=true (or EARNINGS_SELFCHECK=true) to run the production watch")
        return None
    site = os.environ.get("PRODUCTION_WATCH_SITE_URL", "").strip().rstrip("/") or SITE
    monitor = os.environ.get("PRODUCTION_WATCH_MONITOR_URL", "").strip().rstrip("/") or MONITOR
    token = os.environ.get("COMPARISON_WARM_SECRET", "").strip()
    summary = run(site=site, monitor=monitor, token=token if len(token) >= 32 else None, health_token=monitor_token())
    details = summary.pop("details")
    print_lines(summary, details)
    return list(summary["failed"])


def print_lines(summary, details, source=None):
    head = {"check": "production-watch", **({"source": source} if source else {}), **summary}
    print(json.dumps(head, separators=(",", ":")), flush=True)
    if "proCompare" in details:
        print(json.dumps({"check": "pro-compare", **({"source": source} if source else {}), "ok": summary["checks"]["proCompare"]["ok"],
                          "companies": details["proCompare"]}, separators=(",", ":")), flush=True)


# Nov 27 (HQ): the research monitor runs proCompare itself, once shortly after it starts and then once a day, because it already holds
# COMPARISON_WARM_SECRET and calls the site with it every minute (comparison_warm.py). The site is the host of COMPARISON_WARM_URL, so
# the secret only ever goes where the warm job already sends it. A failure becomes the monitor's operational incident
# "cron:pro-compare" (cron_report.record), alerted to the owner once when it opens and once when it is resolved.
# Dec 1: the run five minutes after a start alerted three times in one day (06:56, 07:18 and 12:05 UTC, each a few minutes after a monitor
# deploy) with every company "status:unavailable", while members' comparisons were complete (HQ, 12:08 UTC). The first run now waits
# out the warm-up, and a run whose only problem is that the SEC's figures could not be read is asked again before anything is alerted.
PRO_COMPARE_START_DELAY = 30 * 60
PRO_COMPARE_TRANSIENT_RETRY = 10 * 60
PRO_COMPARE_TRANSIENT_RETRIES = 2
PRO_COMPARE_INTERVAL = 24 * HOUR
PRO_COMPARE_RETRY = 3 * HOUR
# A 404 from the site is not alerted the first time: the site may not have deployed the route yet when the monitor starts (Nov 28, 01:03Z:
# the first run, five minutes after the monitor's deploy, opened the incident). It is asked again after this long, and a second failure
# in a row, of any kind, is alerted.
PRO_COMPARE_NOT_FOUND_RETRY = 30 * 60
MONITOR_JOB = "pro-compare"


def monitor_settings(env=None):
    """(site base URL, secret) from the warm job's own settings, or None when they are not set."""
    env = os.environ if env is None else env
    url = (env.get("COMPARISON_WARM_URL") or "").strip()
    secret = (env.get("COMPARISON_WARM_SECRET") or "").strip()
    parts = urlsplit(url)
    if len(secret) < 32 or parts.scheme != "https" or not parts.hostname or parts.username or parts.password:
        return None
    return f"https://{parts.netloc}", secret


def incident_codes(result, detail):
    """Up to eight fixed codes for the owner's alert: "NVDA-missing", "AMD-invalid", "pairs", or the request's error code."""
    codes = []
    detail = dict(detail or {})
    rotation = detail.pop("rotation", None) or {}
    for ticker, company in sorted(detail.items()):
        if company.get("missing"):
            codes.append(ticker + "-missing")
        if company.get("invalid"):
            codes.append(ticker + "-invalid")
        if company.get("price"):
            codes.append(ticker + "-price")
        if company.get("stale"):
            codes.append(ticker + "-stale")
    for ticker, company in sorted(rotation.items()):
        if ticker == "summary":
            if company.get("summaryPrice"):
                codes.append("summary-price")
            continue
        for kind in ("price", "unexplained", "invalid", "stale"):
            if company.get(kind):
                codes.append(ticker + "-" + kind)
    if result.get("rotationProblems") and not rotation:
        codes.append("rotation")
    if result.get("pairs") is not None and result["pairs"] < len(PRO_COMPARE_PAIRS):
        codes.append("pairs")
    if not codes:
        # The HTTP status first when the site answered with one ("http-404": the route may not be deployed yet, service.run_pro_compare).
        status = result.get("status")
        codes.append("http-%s" % status if isinstance(status, int) and status != 200 else result.get("error") or "proCompare")
    return codes if len(codes) <= 8 else codes[:7] + ["more"]


def alert_codes(result, detail):
    """The owner's alert codes, by cause and count, never a ticker list: sec-unavailable-<n> (companies whose SEC figures could not be
    read: status unavailable), figures-<n> (a wrong figure), prices-<n> (only price momentum missing because the price series could not
    be read at that moment), factors-<n> (a factor missing although the figures were read), price-talk-<n>, unexplained-<n>, stale-<n> (a factor shown from a
    late figure with its own date: Treasure Hunt's list older than a week), pairs
    (a comparison that could not be built), or the route's own error (http-404, ...).
    The per-company detail stays in the log line (print_lines)."""
    detail = dict(detail or {})
    rotation = detail.pop("rotation", None) or {}
    unavailable = figures = factors = prices = price = unexplained = stale = 0
    for name, company in [*detail.items(), *rotation.items()]:
        if name == "summary":
            price += bool(company.get("summaryPrice"))
            continue
        invalid = company.get("invalid") or []
        if "status:unavailable" in invalid:
            unavailable += 1
            continue
        figures += bool([code for code in invalid if not code.startswith("status:")])
        missing = company.get("missing") or []
        if missing == ["momentum"] and (company.get("why") or {}).get("momentum") == PRICES_NOT_LOADED:
            prices += 1
        else:
            factors += bool(missing)
        price += bool(company.get("price"))
        unexplained += bool(company.get("unexplained"))
        stale += bool(company.get("stale"))
    codes = [("%s-%d" % (name, count)) for name, count in (("sec-unavailable", unavailable), ("figures", figures), ("prices", prices),
                                                            ("factors", factors), ("price-talk", price), ("unexplained", unexplained),
                                                            ("stale", stale))
             if count]
    if result.get("pairs") is not None and result["pairs"] < len(PRO_COMPARE_PAIRS):
        codes.append("pairs")
    if result.get("rotationProblems") and not rotation:
        codes.append("pairs")
    if not codes:
        status = result.get("status")
        codes.append("http-%s" % status if isinstance(status, int) and status != 200 else result.get("error") or "proCompare")
    return sorted(set(codes), key=codes.index)


def transient(codes):
    """Only the SEC's figures or the price series could not be read (a refusal or a time-out, not a wrong comparison): asked again
    first (service.run_pro_compare: ten minutes later, twice), and alerted only when it lasts."""
    return bool(codes) and all(code.startswith(("sec-unavailable-", "prices-")) for code in codes)


def monitor_pro_compare(env=None, fetch=None, now=None):
    """One run from the monitor: prints the same two lines (with "source":"monitor") and returns (ok, codes), or None when off."""
    settings = monitor_settings(env)
    if not settings:
        return None
    site, secret = settings
    summary = run(fetch=fetch, now=now, site=site, token=secret, public=False)
    details = summary.pop("details")
    print_lines(summary, details, source="monitor")
    result = summary["checks"]["proCompare"]
    return (True, []) if result["ok"] else (False, alert_codes(result, details.get("proCompare")))


def main():
    return 1 if check() else 0


if __name__ == "__main__":
    sys.exit(main())
