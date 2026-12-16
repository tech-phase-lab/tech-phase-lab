"""System-level billing failures reach the owner's phone as one critical incident a day (owner, Dec 14: 重大な警告はスマホへ, but never one
per customer).

The billing services (tech-phase-billing live, resolute-api live payments and its renewal cron) report through the cron report route
(cron_report.py: POST /internal/cron-report, the same token) with a billing job name and one fixed code. Only failures of our own system
are reported (their monitor-alert.mjs): our webhook or kickback handler failing, PayPal signatures failing repeatedly, the payment
service failing to start, a scheduled job failing as a whole. A declined card, an abandoned checkout or a wrong card number is never
reported. Codes only: no customer, e-mail, name, amount or card digit ever travels or is stored.

Each (service, code) is one incident per JST day: the first report of the day opens it (a critical opening is pushed at once,
incident_delivery.push_matches), later reports that day only count occurrences. The previous days' incidents are closed without a
【復旧】 push (incident_delivery.SILENT_RESOLUTION_CATEGORIES): a failure is an event, not a state that comes back.
"""
from datetime import datetime, timedelta, timezone
import re

CATEGORY = "billing"
JOBS = {"billing-live": "Tech Phase PRO", "resolute-payments": "RESOLUTE"}
# What each code means for the owner (the phone's body). The title is the existing generic one: 【異常】決済（…）に問題があります.
CODES = {
    "webhook-error": "PayPalからの通知（webhook）の処理が失敗しました。支払いが記録されていないおそれがあります",
    "webhook-signature": "PayPalからの通知（webhook）の署名の確認が短時間に何度も失敗しています。設定（webhook ID・キー）を確認してください",
    "kickback-error": "ROBOT PAYMENTからの決済結果の通知（キックバック）の処理が失敗しました。支払いが記録されていないおそれがあります",
    "handler-error": "決済の処理が想定外のエラーで失敗しました（データベースなどの障害のおそれ）",
    "payment-setup-failed": "決済の処理が起動できません（設定かデータベースの問題のおそれ）",
    "renewal-job-failed": "自動更新の定期処理が全体として失敗しました",
    "recovery-job-failed": "決済の照合の定期処理が全体として失敗しました",
}
JST = timezone(timedelta(hours=9))
# Dec 15 (owner, before the 19:00 launch): a bank transfer paid MORE than asked (ROBOT PAYMENT 入金 mf=3, 過入金あり（要確認）). ROBOT
# PAYMENT does not refund it; the owner does. One push per overpaid ORDER, never folded into the one-a-day rule: the code carries a hash
# of the order id (monitor-alert.mjs bankOverpaidCode, 12 hex characters; never the id, the buyer or the amount) and the incident has no
# date in its key and is never closed by the day's roll-over, so a repeated notice for the same order is only counted, never pushed again.
OVERPAID = re.compile(r"bank-overpaid-[0-9a-f]{12}")
OVERPAID_TEXT = "銀行振込で請求額より多く振り込まれた入金があります。管理画面で確認し、差額の返金をしてください。"
# Dec 16 (owner): a successful card payment held for review (monitor-alert.mjs cardReviewCode; e.g. a second payment by someone who
# already has RESOLUTE). Same per-order rule as an overpaid deposit.
CARD_REVIEW = re.compile(r"card-review-[0-9a-f]{12}")
CARD_REVIEW_TEXT = "カード決済で、自動では反映できず確認が必要な支払いがありました（すでに購入済みの人の重複の支払いなど）。ROBOT PAYMENTの管理画面で確認し、必要なら取り消してください。"


def _per_order(code):
    return bool(OVERPAID.fullmatch(code) or CARD_REVIEW.fullmatch(code))


def _day(seen_at):
    return datetime.fromisoformat(str(seen_at).replace("Z", "+00:00")).astimezone(JST).date().isoformat()


def record(db, job, ok, codes, monitor, seen_at=None):
    """Open today's incident for each reported code ('opened'), or count it ('ongoing'). A passing report changes nothing ('ok')."""
    if job not in JOBS or any(code not in CODES and not _per_order(code) for code in codes):
        raise ValueError("invalid-report")
    seen = seen_at or monitor.now()
    day = _day(seen)
    for row in db.execute("SELECT incident_key FROM operational_incidents WHERE category=? AND subject=? AND status='open'",
                          (CATEGORY, job)).fetchall():
        if not row["incident_key"].endswith(":" + day) and not _per_order(row["incident_key"].rsplit(":", 1)[-1]):
            monitor.resolve_operational_incident(db, row["incident_key"], seen)
    if ok:
        return "ok"
    transitions = [monitor.record_operational_incident(db, "%s:%s:%s" % (CATEGORY, job, code) if _per_order(code)
                                                       else "%s:%s:%s:%s" % (CATEGORY, job, code, day), CATEGORY, job, "critical",
                                                       "billing-failed:%s:%s" % (job, code), seen_at=seen_at)
                   for code in codes]
    return "opened" if "opened" in transitions else "ongoing"


def push_message(claim):
    """The owner's phone text for a billing incident (None for other categories). Openings only: resolutions are silent."""
    if claim.get("category") != CATEGORY:
        return None
    code = str(claim.get("errorCode") or claim.get("lastErrorCode") or "")
    _, job, failed = (code.split(":", 2) + ["", ""])[:3]
    where = "決済（%s）" % JOBS.get(job or str(claim.get("subject") or ""), "?")
    if _per_order(failed):
        return {"title": "【要対応】%sに問題があります" % where, "body": OVERPAID_TEXT if OVERPAID.fullmatch(failed) else CARD_REVIEW_TEXT,
                "tag": "incident-" + str(claim.get("key")), "url": "/research"}
    body = CODES.get(failed, "決済の処理が失敗しています")
    return {"title": "【異常】%sに問題があります" % where,
            "body": "%s。コード %s。Railwayのログで詳細を確認してください。" % (body, failed or "不明"),
            "tag": "incident-" + str(claim.get("key")), "url": "/research"}
