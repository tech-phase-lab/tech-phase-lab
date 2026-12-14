"""Daily cron checks report their result to the monitor's incident alerts instead of crashing (owner, Nov 23).

A Railway cron run that exits non-zero shows as CRASHED, mails "deployment crashed" every morning and marks every release PR
with a failing Railway check. A check that ran to the end and found a problem is not a crashed job: it reports the problem to
the monitor, which records an operational incident and alerts the owner through the existing incident delivery (owner's phone
push or webhook), once per opening and once when it is resolved. The job then exits 0.

Client (the cron container):  RESEARCH_CRON_REPORT_URL (the monitor's base URL, https) and RESEARCH_CRON_REPORT_TOKEN.
Server (the monitor):          RESEARCH_CRON_REPORT_TOKEN (the same value, at least 32 characters). Unset: the route answers 404.

Dec 10 (owner): only the checks on incident_delivery.OWNER_PUSH (a member-facing failure such as earnings gaps, the home band or a wrong
PRO comparison figure) reach the owner's phone; the others (self-check regressions, slow or "delayed" snapshots, monitor health) are
recorded in the incident store and the log only.

Only a fixed job name, ok and fixed check names travel; never titles, URLs, figures or environment values. When the report
cannot be delivered (not configured, monitor unreachable) the caller keeps the old behaviour and exits 1, so a problem is never
silent.
"""
import hmac
import json
import os
import re
from urllib.parse import urlsplit
from urllib.request import Request, urlopen

import billing_alert

TOKEN_ENV = "RESEARCH_CRON_REPORT_TOKEN"
# Dec 14 (owner): the billing services live in another Railway environment than the daily cron, so they report with their own
# token. It is accepted only for the billing jobs (billing_alert.JOBS) and opens nothing else (not /health).
BILLING_TOKEN_ENV = "RESEARCH_BILLING_REPORT_TOKEN"
URL_ENV = "RESEARCH_CRON_REPORT_URL"
# daily-checks (Dec 10): the daily cron's one report covering both of its checks (daily_checks.py). The two older job names stay
# accepted so a cron container that is still on the previous release can report.
DAILY_JOB = "daily-checks"
JOBS = frozenset({"earnings-selfcheck", "production-watch", "pro-compare", DAILY_JOB,  # pro-compare: recorded by the monitor itself
                  *billing_alert.JOBS})  # Dec 14: the billing services' system-level failures (billing_alert.py)
LEGACY_DAILY_JOBS = ("earnings-selfcheck", "production-watch")
CODE = re.compile(r"[A-Za-z0-9_-]{1,32}")
MAX_CODES = 16
INCIDENT_PREFIX = "cron:"
CATEGORY = "cron-check"


def _token(env, name=TOKEN_ENV):
    token = str(env.get(name, ""))
    return token if 32 <= len(token) <= 512 and "\r" not in token and "\n" not in token else ""


def server_enabled(env=None):
    env = os.environ if env is None else env
    return bool(_token(env) or _token(env, BILLING_TOKEN_ENV))


def token_ok(header, env=None):
    token = _token(os.environ if env is None else env)
    return bool(token) and hmac.compare_digest(str(header or ""), "Bearer " + token)


def billing_token_ok(header, env=None):
    token = _token(os.environ if env is None else env, BILLING_TOKEN_ENV)
    return bool(token) and hmac.compare_digest(str(header or ""), "Bearer " + token)


def parse(payload):
    """(job, ok, codes) from a report body, or ValueError. Codes are check names such as 'live' or 'gaps'."""
    if not isinstance(payload, dict) or set(payload) - {"job", "ok", "codes"}:
        raise ValueError("invalid-report")
    job, ok, codes = payload.get("job"), payload.get("ok"), payload.get("codes", [])
    if job not in JOBS or not isinstance(ok, bool) or not isinstance(codes, list) or len(codes) > MAX_CODES:
        raise ValueError("invalid-report")
    if any(not isinstance(code, str) or not CODE.fullmatch(code) for code in codes):
        raise ValueError("invalid-report")
    if not ok and not codes:
        raise ValueError("invalid-report")
    return job, ok, sorted(set(codes))


def error_code(job, codes):
    head, kept = "cron-check-failed:%s:" % job, []
    for code in sorted(codes, key=lambda c: (c.startswith("t-"), c)):  # checks before tickers; whole codes only: a code cut in the middle would be named wrongly in the alert
        if len(head + ".".join([*kept, code])) <= 120:
            kept.append(code)
    return (head + ".".join(kept))[:120]


def record(db, payload, monitor, seen_at=None):
    """Open (or keep open) the job's incident when it failed, resolve it when it passed. Returns the transition.

    daily-checks (owner, Dec 10: 「不合格の通知きすぎ」): an unchanged failure stays one open incident and is not alerted again. A failure
    that adds a check the open alert did not name is a new alert (the open one is closed without a 復旧 push). The incidents of the
    previous per-check reports are closed without a push, so they never send a 復旧 of their own."""
    job, ok, codes = parse(payload)
    if job in billing_alert.JOBS:
        return billing_alert.record(db, job, ok, codes, monitor, seen_at=seen_at)
    key = INCIDENT_PREFIX + job
    seen = seen_at or monitor.now()
    if job == DAILY_JOB:
        for legacy in LEGACY_DAILY_JOBS:
            close_silently(db, INCIDENT_PREFIX + legacy, seen)
    if ok:
        return "resolved" if monitor.resolve_operational_incident(db, key, resolved_at=seen_at) else "ok"
    if job == DAILY_JOB:
        row = db.execute("SELECT status,last_error_code FROM operational_incidents WHERE incident_key=?", (key,)).fetchone()
        if row is not None and row["status"] == "open" and set(codes) - set(failed_codes(row["last_error_code"])):
            close_silently(db, key, seen)
    return monitor.record_operational_incident(db, key, CATEGORY, job, "critical", error_code(job, codes), seen_at=seen_at)


def failed_codes(code):
    """The check codes of a stored error code 'cron-check-failed:<job>:<a>.<b>'."""
    code = str(code or "")
    return [part for part in code.split(":", 2)[2].split(".") if part] if code.count(":") >= 2 else []


def close_silently(db, key, at):
    """Resolve an open incident with its resolution already consumed (no 復旧 push). False when it was not open."""
    with db:
        row = db.execute("SELECT revision,severity FROM operational_incidents WHERE incident_key=? AND status='open'", (key,)).fetchone()
        if row is None:
            return False
        db.execute("UPDATE operational_incidents SET status='resolved',resolved_at=?,last_seen_at=? WHERE incident_key=?", (at, at, key))
        db.execute("INSERT INTO incident_events(incident_key,revision,at,event,severity) VALUES(?,?,?,'resolved',?)",
                   (key, row["revision"], at, row["severity"]))
        db.execute("INSERT OR IGNORE INTO incident_notification_outbox(incident_key,revision,transition,created_at,status,delivered_at) "
                   "VALUES(?,?, 'resolved',?, 'delivered',?)", (key, row["revision"], at, at))
    return True


JOB_NAMES = {"earnings-selfcheck": "決算セルフチェック", "production-watch": "本番点検", "pro-compare": "PRO銘柄比較の点検",
             DAILY_JOB: "毎日の点検"}

# daily-checks codes (daily_checks.report_codes): what failed and what members see, in plain Japanese (owner, Dec 10).
DAILY_TEXT = {
    "earnings-regressions": "決算速報: %sの最新の決算資料を読み取れません。会員の決算カードで営業利益・粗利益率・見通しなどが「資料に記載なし」になります",
    "earnings-gaps": "決算速報: %sがSECに決算を出しましたが、サイトに結果がありません。会員にはその決算が表示されていません",
    "earnings-site-unreadable": "決算速報の点検: 公開サイトの決算一覧を読めず、点検できていません",
    "earnings-failed": "決算セルフチェックが不合格です",
    "earnings-error": "決算セルフチェックが途中で止まり、点検できていません",
    "watch-homeBand": "ホームの速報帯が読めないか古いままです。会員のホームに影響しています",
    "watch-news": "ハイテク速報が読めないか古いままです。会員の速報に影響しています",
    "watch-live": "監視の状態を読めません。会員の画面の更新状況に影響するおそれがあります",
    "watch-freshness": "サイトの更新状況が「遅れ」でした。会員の画面に「更新が遅れています」が出ていた可能性があります",
    "watch-earningsResults": "決算カレンダーの結果が読めません。会員のカレンダーに影響しています",
    "watch-compareSearch": "銘柄比較の検索でNVDAが見つかりません。PRO会員の銘柄比較に影響しています",
    "watch-monitorHealth": "監視サーバーの応答が遅いか異常があります。会員への直接の影響はありませんが、更新の遅れにつながるおそれがあります",
    "watch-proCompare": "PRO銘柄比較の点検が不合格です。PRO会員の比較に影響しているおそれがあります",
    "watch-error": "本番点検が途中で止まり、点検できていません",
}


def daily_body(codes):
    """The daily-checks alert's text: one sentence per failed check, the tickers (codes "t-AVGO") filled into the earnings lines."""
    tickers = "・".join(code[2:] for code in codes if code.startswith("t-")) or "一部の会社"
    lines = []
    for code in codes:
        if code.startswith("t-"):
            continue
        text = DAILY_TEXT.get(code) or "不合格の項目があります（%s）" % code.replace("%", "")
        lines.append(text % tickers if code in ("earnings-regressions", "earnings-gaps") else text)
    return "。\n".join(lines or ["不合格の項目があります"]) + "。"


def push_message(claim):
    """The owner's phone text for a cron-check incident (None for other categories)."""
    if claim.get("category") != CATEGORY:
        return None
    job = claim.get("subject")
    name = JOB_NAMES.get(job, job or "毎日の点検")
    tag = "incident-" + str(claim.get("key"))
    if claim.get("transition") == "resolved":
        return {"title": "【復旧】%sは合格に戻りました" % name, "body": "毎日の点検の異常が解消しました。", "tag": tag, "url": "/research"}
    code = str(claim.get("errorCode") or "")
    if job == DAILY_JOB:
        if claim.get("transition") == "resolved":
            return {"title": "【復旧】毎日の点検はすべて合格に戻りました", "body": "毎日の点検の不合格が解消しました。", "tag": tag, "url": "/research"}
        codes = failed_codes(code)
        count = len([c for c in codes if not c.startswith("t-")]) or 1
        return {"title": "【要対応】毎日の点検で%d件が不合格です" % count, "body": daily_body(codes), "tag": tag, "url": "/research"}
    if job == "pro-compare":
        return {"title": "【要対応】%sが不合格です" % name, "body": pro_compare_body(code), "tag": tag, "url": "/research"}
    failed = code.split(":", 2)[2].replace(".", "、") if code.count(":") >= 2 else "不明"
    return {"title": "【要対応】%sが不合格です" % name, "body": "不合格の項目: %s。Railwayのログで詳細を確認してください。" % failed,
            "tag": tag, "url": "/research"}


PRO_COMPARE_TEXT = {
    "sec-unavailable": "SECの決算データを%s社分読み込めませんでした（10分おきに3回とも失敗）。会員の比較でも数値が欠けている可能性があります",
    "figures": "%s社の数値に正しくない値があります",
    "prices": "%s社の株価データを読み込めず、株価モメンタムが欠けています（10分おきに3回とも失敗。決算データは読めています）",
    "factors": "%s社で比べる項目が欠けています（決算データは読めています）",
    "price-talk": "%s社の強み・弱みに株価の話が入っています",
    "unexplained": "%s社で欠けている項目の理由が出ていません",
    "stale": "%s社の割安性が古い終値のままです（画面にはその日付を表示中。トレジャーハントの毎日の計算を確認してください）",
}


def pro_compare_body(code):
    """Dec 1 (owner): the PRO comparison check says its cause in plain Japanese, never "AAPL-invalid, AMD-missing, ..."."""
    parts = []
    for item in (code.split(":", 2)[2].split(".") if code.count(":") >= 2 else []):
        name, _, count = item.rpartition("-")
        if name in PRO_COMPARE_TEXT and count.isdigit():
            parts.append(PRO_COMPARE_TEXT[name] % count)
        elif item == "pairs":
            parts.append("比較そのものを作れない組があります")
        elif item.startswith("http-"):
            parts.append("点検の窓口が HTTP %s を返しました（サイトの配信を確認してください）" % item[5:])
        elif item:
            parts.append("点検に失敗しました（%s）" % item)
    return "。".join(parts or ["点検に失敗しました"]) + "。"


def _report_url(env):
    base = str(env.get(URL_ENV, "")).strip().rstrip("/")
    parsed = urlsplit(base)
    if parsed.scheme != "https" or not parsed.hostname or parsed.username or parsed.password or parsed.query or parsed.fragment:
        return ""
    return base + "/internal/cron-report"


def send(job, ok, codes=(), env=None, opener=urlopen, timeout=30):
    """Deliver one report. Returns 'delivered', or 'not-configured' / 'failed' (fixed words; never response text)."""
    env = os.environ if env is None else env
    url, token = _report_url(env), _token(env)
    if not url or not token:
        return "not-configured"
    try:
        body = json.dumps({"job": job, "ok": ok, "codes": sorted(set(codes))}, separators=(",", ":")).encode()
        parse(json.loads(body))
        request = Request(url, data=body, method="POST", headers={
            "Authorization": "Bearer " + token, "Content-Type": "application/json",
            "User-Agent": "TechPhaseCronReport/1.0"})
        response = opener(request, timeout=timeout)
        status = int(getattr(response, "status", None) or response.getcode())
        response.close()
        return "delivered" if 200 <= status < 300 else "failed"
    except Exception:
        return "failed"
