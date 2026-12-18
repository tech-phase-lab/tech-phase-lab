"""Fail-closed webhook adapter for operational incident transitions.

Nothing is sent unless an operator explicitly enables delivery and supplies a
cutover timestamp, HTTPS destination, and separate bearer token.
"""

from datetime import datetime, timedelta, timezone
import hmac
import ipaddress
import json
import os
import re
from urllib.parse import urlsplit, urlunsplit
from urllib.request import Request, urlopen

import billing_alert
import cron_report


class DeliveryUnavailable(RuntimeError):
    """Delivery is disabled or not safely configured."""


class DeliveryFailed(RuntimeError):
    """A configured delivery attempt failed without exposing response details."""


def _enabled(value):
    return str(value or "").strip().lower() in {"1", "true", "yes"}


def _cutover(value):
    try:
        parsed = datetime.fromisoformat(str(value).replace("Z", "+00:00"))
        if parsed.tzinfo is None:
            raise ValueError
        return parsed.astimezone(timezone.utc).isoformat(timespec="milliseconds")
    except (TypeError, ValueError) as exc:
        raise DeliveryUnavailable("notification-cutover-invalid") from exc


def _webhook_url(value):
    value = str(value or "").strip()
    if "\r" in value or "\n" in value:
        raise DeliveryUnavailable("notification-url-invalid")
    parsed = urlsplit(value)
    try:
        invalid_port = parsed.port not in (None, 443)
    except ValueError as exc:
        raise DeliveryUnavailable("notification-url-invalid") from exc
    if (parsed.scheme != "https" or not parsed.hostname or parsed.username or parsed.password
            or invalid_port or parsed.fragment):
        raise DeliveryUnavailable("notification-url-invalid")
    hostname = parsed.hostname.rstrip(".").lower()
    if hostname in {"localhost", "localhost.localdomain"} or hostname.endswith(".local"):
        raise DeliveryUnavailable("notification-url-invalid")
    try:
        address = ipaddress.ip_address(hostname.strip("[]"))
        if not address.is_global:
            raise DeliveryUnavailable("notification-url-invalid")
    except ValueError:
        if not re.fullmatch(r"[a-z0-9.-]+", hostname) or "." not in hostname:
            raise DeliveryUnavailable("notification-url-invalid")
    return urlunsplit(("https", parsed.netloc, parsed.path or "/", parsed.query, ""))


def configuration(environ=None):
    environ = os.environ if environ is None else environ
    requested = _enabled(environ.get("RESEARCH_INCIDENT_DELIVERY_ENABLED"))
    if not requested:
        return {"requested": False, "configured": False, "enabled": False}
    if str(environ.get("RESEARCH_INCIDENT_DELIVERY_MODE", "")).strip().lower() == "web-push":
        # The owner's own phones through the site's Web Push (the route earnings and PPI alerts already use): no URL or bearer token.
        if str(environ.get("WEB_PUSH_ENABLED", "")).lower() != "true":
            raise DeliveryUnavailable("notification-web-push-disabled")
        return {"requested": True, "configured": True, "enabled": True, "mode": "web-push",
                "startAt": _cutover(environ.get("RESEARCH_INCIDENT_DELIVERY_START_AT"))}
    token = str(environ.get("RESEARCH_INCIDENT_WEBHOOK_TOKEN", ""))
    if not 32 <= len(token) <= 512 or "\r" in token or "\n" in token:
        raise DeliveryUnavailable("notification-token-invalid")
    return {
        "requested": True,
        "configured": True,
        "enabled": True,
        "startAt": _cutover(environ.get("RESEARCH_INCIDENT_DELIVERY_START_AT")),
        "url": _webhook_url(environ.get("RESEARCH_INCIDENT_WEBHOOK_URL")),
        "token": token,
    }


def public_payload(claim):
    """Return only bounded incident metadata; raw exceptions never enter the payload."""
    return {
        "schemaVersion": 1,
        "event": "tech-phase.operational-incident",
        "incident": {
            "key": claim["key"],
            "revision": claim["revision"],
            "transition": claim["transition"],
            "occurredAt": claim["occurredAt"],
            "category": claim["category"],
            "subject": claim["subject"],
            "severity": claim["severity"],
            "errorCode": claim.get("errorCode"),
        },
    }


def send_webhook(config, claim, opener=urlopen, timeout=10):
    if not config.get("enabled"):
        raise DeliveryUnavailable("notification-disabled")
    body = json.dumps(public_payload(claim), ensure_ascii=False, separators=(",", ":")).encode()
    request = Request(config["url"], data=body, method="POST", headers={
        "Authorization": "Bearer " + config["token"],
        "Content-Type": "application/json; charset=utf-8",
        "Idempotency-Key": f"tech-phase:{claim['key']}:{claim['revision']}:{claim['transition']}",
        "User-Agent": "TechPhaseResearch-IncidentDelivery/1.0",
    })
    try:
        response = opener(request, timeout=timeout)
        status = getattr(response, "status", None)
        status = int(status if status is not None else response.getcode())
        response.close()
        if not 200 <= status < 300:
            raise DeliveryFailed("notification-http-error")
    except DeliveryFailed:
        raise
    except Exception as exc:
        raise DeliveryFailed("notification-delivery-failed") from exc
    return True


def authorized_token(config, supplied):
    """Small helper for future adapters without logging either secret."""
    expected = config.get("token", "")
    return bool(expected) and hmac.compare_digest(str(supplied), expected)


PUSH_MAX_AGE_SECONDS = 30 * 60
# Dec 1 (owner: 「こういう系たまーにくるけど大丈夫？」 about 「監視で異常を検知しました」 / 「復旧しました」): every incident push says what failed and
# which feature it affects, in short Japanese. Each code a sync_incident can open is listed here; the open text is (title, body) and the
# resolved title says what came back. A code that is not listed still gets its plain meaning (code_meaning), never a bare "something".
# Dec 7 (owner: the recovery notice was hard to understand; a phone's lock screen cuts the text): every title starts with its conclusion.
# A problem starts with 【異常】 (something is broken) or 【要対応】 (the owner has to change or check something), a recovery with 【復旧】 and
# what came back, information with 【お知らせ】; the key part fits in about 20 characters and the details follow in the body.
TAG_PROBLEM = "【異常】"
TAG_ACTION = "【要対応】"
TAG_RECOVERED = "【復旧】"
TAG_INFO = "【お知らせ】"
TITLE_TAGS = (TAG_PROBLEM, TAG_ACTION, TAG_RECOVERED, TAG_INFO)
PUSH_TEXT = {
    "discovery-all-sources-failing": ("【異常】公式発表の巡回が全社で失敗", "決算・指標の検知が止まっている可能性があります。"),
    "monitor-stale": ("【異常】監視サーバーの巡回が止まっています", "公式発表の巡回が60秒以上進んでいません。決算速報・ニュースの検知が遅れます。"),
    "backup-failed": ("【異常】監視データのバックアップに失敗", "データの控えが取れていません。会員向けの表示には影響しません。"),
    "backup-overdue": ("【異常】監視データのバックアップが遅延", "最後のバックアップから期限を過ぎています。会員向けの表示には影響しません。"),
    "incident-watch-failed": ("【異常】障害の見張りが止まっています", "監視サーバーの異常検知そのものが失敗しています（データベースが使えない可能性）。ほかの異常の通知が届きません。"),
    "worker-thread-dead": ("【異常】監視サーバーの処理が1つ停止",
                           "処理（スレッド）が例外で止まり、再開できていません。その処理の機能（翻訳・通知・巡回など）が更新されません。名前は /health の workerThreads にあります。"),
    "worker-thread-failing": ("【異常】監視サーバーの処理が失敗を反復",
                              "処理（スレッド）が3回続けて失敗し、再開を繰り返しています。その処理の機能の更新が遅れます。名前は /health の workerThreads にあります。"),
    "worker-thread-not-started": ("【異常】監視サーバーの処理が未起動",
                                  "作られた処理（スレッド）が起動されていません。その処理の機能が動いていません。名前は /health の workerThreads.notStarted にあります。"),
    "headline-translation-configuration": ("【要対応】公式発表の翻訳が設定の問題で停止",
                                           "見出しの日本語が作れず、新しい公式発表が日本語の画面に載りません。翻訳の設定（キー・承認）を確認してください。"),
    "headline-translation-budget": ("【異常】公式発表の翻訳が1日の上限で停止", "見出しの翻訳が1日の上限に達し、新しい公式発表が日本語の画面に載りません。上限は24時間の中で回復します。"),
    "headline-translation-overdue": ("【異常】公式発表の翻訳が15分以上遅延",
                                     "見出しの確認済みの日本語がなく、その発表は日本語の画面に出ていません。5〜30分おきに理由つきで翻訳をやり直しています。"),
    "official-research-overdue": ("【異常】公式発表の解説が15分以上遅延", "自動で作る日本語解説が出ず、日本語の画面はその発表の見出しだけです。"),
    "web-push-stalled": ("【異常】会員へのスマホ通知が止まっています", "5分以上送られていません。決算速報・目標株価・経済指標などの通知が会員に届いていません。"),
    # Dec 7: the site's own feeds (feed_watchdog.py), opened after two bad reads five minutes apart.
    "feed-stale:quotes": ("【異常】株価が20分止まっています", "取引中なのにサイトの株価・騰落率が古いままです。Twelve Data の取得（上限・キー・障害）を確認してください。"),
    "feed-unavailable:quotes": ("【異常】サイトの株価が取得できません", "株価の窓口がエラーを返しています。会員の画面で株価が出ていません。"),
    "feed-stale:fx": ("【異常】ドル円が30分止まっています", "マーケットの為替と、ポートフォリオの円換算が古いままです。"),
    "feed-unavailable:fx": ("【異常】マーケット一覧が取得できません", "為替・指数の一覧の窓口がエラーを返しています。"),
    "feed-unreachable:site-monitor": ("【要対応】サイトが監視サーバーに届きません", "会員の画面に「最新情報を取得できていません」が出ます。サイトの監視サーバーの設定（URL・トークン）か監視サーバーの公開を確認してください。"),
    "feed-unavailable:site-monitor": ("【異常】サイトの更新状況の窓口が無応答", "サイト（Vercel）側のエラーの可能性があります。"),
    "feed-unavailable:pt-stream": ("【要対応】目標株価の速報が止まっています", "サイトが入場券を出せず、ページ上の目標株価の即時更新（ストリーム）が止まっています。サイトの監視サーバーの設定を確認してください。"),
}
RESOLVED_TEXT = {
    "discovery-all-sources-failing": ("【復旧】公式発表の巡回は正常に戻りました", "決算・指標の検知が再開しました。"),
    "monitor-stale": ("【復旧】監視サーバーの巡回は正常に戻りました", "決算速報・ニュースの検知が元に戻りました。"),
    "backup-failed": ("【復旧】バックアップは正常に戻りました", "データの控えが元どおり取れています。"),
    "backup-overdue": ("【復旧】バックアップは正常に戻りました", "データの控えが元どおり取れています。"),
    "incident-watch-failed": ("【復旧】障害の見張りは正常に戻りました", "異常の検知と通知が元に戻りました。"),
    "worker-thread-dead": ("【復旧】監視サーバーの処理は再開しました", "止まっていた処理が動き、その機能の更新が元に戻りました。"),
    "worker-thread-failing": ("【復旧】監視サーバーの処理は安定しました", "失敗の繰り返しが止まりました。"),
    "worker-thread-not-started": ("【復旧】監視サーバーの処理はすべて起動しました", "起動していなかった処理が動いています。"),
    "headline-translation-configuration": ("【復旧】公式発表の翻訳は正常に戻りました", "見出しの翻訳が再開し、新しい公式発表がまた日本語の画面に載ります。"),
    "headline-translation-budget": ("【復旧】公式発表の翻訳は正常に戻りました", "見出しの翻訳が再開し、新しい公式発表がまた日本語の画面に載ります。"),
    "headline-translation-overdue": ("【復旧】公式発表の翻訳の遅れは解消しました", "遅れていた発表の見出しが日本語の画面に載りました。"),
    "official-research-overdue": ("【復旧】公式発表の解説の遅れは解消しました", "遅れていた日本語解説が出ました。"),
    "web-push-stalled": ("【復旧】会員へのスマホ通知は正常に戻りました", "通知の送信が元に戻りました。"),
    "feed-stale:quotes": ("【復旧】株価の更新は正常に戻りました", "サイトの株価が新しくなっています。"),
    "feed-unavailable:quotes": ("【復旧】サイトの株価は正常に戻りました", "株価の窓口が正常に応答しています。"),
    "feed-stale:fx": ("【復旧】ドル円の更新は正常に戻りました", "為替が新しくなっています。"),
    "feed-unavailable:fx": ("【復旧】マーケット一覧は正常に戻りました", "為替・指数の一覧が正常に応答しています。"),
    "feed-unreachable:site-monitor": ("【復旧】監視サーバーへの接続は正常に戻りました", "サイトが監視サーバーに届いています。会員の画面の取得エラー表示が消えます。"),
    "feed-unavailable:site-monitor": ("【復旧】更新状況の窓口は正常に戻りました", "サイトの更新状況の窓口が正常に応答しています。"),
    "feed-unavailable:pt-stream": ("【復旧】目標株価の速報は正常に戻りました", "ページ上の目標株価の即時更新（ストリーム）が再開しました。"),
}
# The plain meaning of a code nobody listed above, by its shape (codes are fixed words such as "http-503" or "source-fetch-failed").
CODE_MEANING = (
    (r"^http-(?:429)$", "相手のサーバーに回数制限で断られています"),
    (r"^http-(?:401|403)$", "相手のサーバーに拒否されています"),
    (r"^http-5\d\d$", "相手のサーバーが一時的にエラーを返しています"),
    (r"^http-\d{3}$", "相手のサーバーがエラーを返しています"),
    (r"timeout", "応答が時間切れになっています"),
    (r"(?:stale|overdue)", "更新が予定より遅れています"),
    (r"(?:unreadable|invalid|unsupported)", "読み取れない応答が返っています"),
    (r"(?:fetch-failed|unavailable)", "取得に失敗しています"),
    (r"failed|failing", "処理が失敗しています"),
)
# What each category watches, for the title of a code nobody listed.
CATEGORY_TEXT = {
    "monitor": "監視サーバー", "backup": "監視データのバックアップ", "official-discovery": "公式発表の巡回",
    "official-source": "公式発表の取得", "article-body": "記事本文の取得", "publication": "日本語の掲載",
    "web-push": "スマホ通知の送信", "llm-cost": "AIの利用額", "earnings-patrol": "決算の欄の点検",
    "earnings-dive": "決算の深掘り", "research-note": "リサーチノートの記事", "earnings-reconcile": "決算の数値の照合", "site-feed": "サイトのデータ",
    billing_alert.CATEGORY: "決済",
}
EARNINGS_PATROL_TEXT = {
    "section-stale": "サイトの決算の欄が新しい発表に変わっていません",
    "revenue-mismatch": "サイトの売上がSECの発表と合いません",
    "eps-mismatch": "サイトのEPSがSECの発表と合いません",
    "guidance-mismatch": "サイトのガイダンスがSECの発表と合いません",
    "dive-mismatch": "決算の深掘りの数値が発表と合いません",
    "dive-stale": "決算の深掘りが新しい発表に変わっていません",
    "dive-thin": "決算の深掘りが前回より薄くなっています",
    "dive-thin-2h": "決算の深掘りが発表から2時間たっても薄いままです",
    "site-unreadable": "サイトの決算ページが読めません",
    "site-route-unavailable": "サイトの決算データの窓口が応答しません",
    "source-missing": "SECで最新の決算発表が見つかりません",
    "source-unreadable": "SECの決算発表が読めません",
    "source-fetch-failed": "SECから決算発表を取得できません",
}


def code_meaning(code):
    for pattern, meaning in CODE_MEANING:
        if re.search(pattern, code or ""):
            return meaning
    return "原因の詳しい種類は不明です"


def _subject(claim):
    subject = str(claim.get("subject") or "")
    return subject if re.fullmatch(r"[A-Z][A-Z0-9.-]{0,9}", subject) else ""


def earnings_patrol_message(claim, code):
    """earnings_patrol.record: one incident per company, its codes joined with '.' ('SITE' is the site's own route)."""
    if claim.get("category") != "earnings-patrol":
        return None
    ticker = _subject(claim)
    who = "" if ticker in ("", "SITE") else ticker + "の"
    tag = "incident-" + claim["key"]
    if claim["transition"] == "resolved":
        return {"title": "【復旧】%s決算の表示は正常に戻りました" % who, "body": "決算の欄の点検が合格し、サイトの表示とSECの発表が合っています。",
                "tag": tag, "url": "/research"}
    found = [EARNINGS_PATROL_TEXT.get(part) or "%s（%s）" % (part, code_meaning(part)) for part in code.split(".") if part]
    return {"title": "【要対応】%s決算の表示に問題があります" % who, "body": "、".join(found or ["点検が不合格です"]) + "。決算ページを確認してください。",
            "tag": tag, "url": "/research"}


TRANSLATION_LANE = {
    "headline": ("公式発表の見出し翻訳", "訳せない見出しは日本語の画面に出ません（翻訳は5〜30分おきにやり直しています）。"),
    "x": ("Xの投稿の翻訳", "訳せない投稿は日本語の画面に出ていません。"),
    "research": ("公式発表の日本語解説", "解説が出ず、日本語の画面はその発表の見出しだけです。"),
    "pulse": ("ホームの帯の短い見出し", "短い見出しの代わりに、全文の見出しを帯に出しています。"),
    "preview": ("テスト掲載の要約", "要約が出ていません。"),
}


def translation_message(claim, code):
    """translation_health.sync_incident: translation-failure-rate:<lane>:<percent>."""
    if claim.get("category") != "translation":
        return None
    _, lane, percent = (code.split(":", 2) + ["", ""])[:3]
    lane = lane or str(claim.get("subject") or "")
    name, effect = TRANSLATION_LANE.get(lane, ("翻訳（%s）" % (lane or "?"), "その翻訳が出ていません。"))
    tag = "incident-" + claim["key"]
    if claim["transition"] == "resolved":
        return {"title": "【復旧】%sは正常に戻りました" % name, "body": "直近24時間の失敗率が基準の20%以下に下がりました。",
                "tag": tag, "url": "/research"}
    return {"title": "【異常】%sが%s%%失敗しています" % (name, percent or "?"),
            "body": "直近24時間の呼び出しのうち%s%%が失敗し、20%%を超えた状態が1時間続いています。%s" % (percent or "?", effect),
            "tag": tag, "url": "/research"}


def push_message(claim):
    code = str(claim.get("errorCode") or "")
    # A resolution carries no code of its own (its event row has none): the code it resolves is the incident's last one.
    opened_code = str(claim.get("lastErrorCode") or code)
    if code.startswith("deep-analysis-overdue:") or (claim["transition"] == "resolved" and claim.get("category") == "deep-analysis"):
        # deep-analysis-overdue:<TICKER>:<check that rejected it>: the company and the reason, in the owner's language
        _, ticker, check = (opened_code.split(":", 2) + ["", ""])[:3]
        ticker = ticker or _subject(claim) or "?"
        if claim["transition"] == "resolved":
            return {"title": "【復旧】%sの決算の深掘りが完成しました" % ticker, "body": "遅れていた深掘りがサイトに出ました。",
                    "tag": "incident-" + claim["key"], "url": "/research"}
        return {"title": "【異常】%sの決算の深掘りが未完成" % ticker,
                "body": "2時間たっても完成していません。落ちた検査: %s。決算は発表済みで、深掘りだけが出ていません。監視の状態を確認してください。" % (check or "不明"),
                "tag": "incident-" + claim["key"], "url": "/research"}
    figures = figures_message(claim, code)
    if figures:
        return figures
    leveraged = leveraged_message(claim, opened_code)
    if leveraged:
        return leveraged
    news = news_message(claim, code)
    if news:
        return news
    cron = cron_report.push_message(claim)
    if cron:
        return cron
    billing = billing_alert.push_message(claim)
    if billing:
        return billing
    translation = translation_message(claim, opened_code)
    if translation:
        return translation
    patrol = earnings_patrol_message(claim, opened_code)
    if patrol:
        return patrol
    tag = "incident-" + claim["key"]
    category = CATEGORY_TEXT.get(str(claim.get("category") or ""), "監視")
    subject = _subject(claim)
    where = category + ("（%s）" % subject if subject else "")
    if claim["transition"] == "resolved":
        title, body = RESOLVED_TEXT.get(opened_code) or (TAG_RECOVERED + "%sは正常に戻りました" % where,
                                                          "%sの異常（%s）が解消しました。" % (where, opened_code or "コード不明"))
        return {"title": title, "body": body, "tag": tag, "url": "/research"}
    if code in PUSH_TEXT:
        title, body = PUSH_TEXT[code]
    else:
        title = TAG_PROBLEM + "%sに問題があります" % where
        body = "%s。コード %s。" % (code_meaning(code), code or "不明")
    return {"title": title, "body": body, "tag": tag, "url": "/research"}


LEVERAGED_KIND = {
    "adjusted": "併合（株式の統合）とみて前日終値を直し、%s%%と表示しています",
    "unknown": "整数の併合比率が合わず、騰落率を「—」で表示しています",
    "over-100": "併合の補正をしても%s%%で、100%%を超えたまま表示されています",
}


def leveraged_message(claim, code):
    """Owner, Dec 3: a レバETF fund whose provider day change is beyond ±100% (leveraged_alerts.py), one push per fund a day.
    code: leveraged-change:<kind>:<provider change>:<adjusted or none>:<stock>."""
    if claim.get("category") != "leveraged-etf":
        return None
    fund = _subject(claim) or "?"
    parts = (code.split(":") + ["", "", "", "", ""])[:5]
    _, kind, raw, adjusted, stock = parts
    sign = lambda value: value if value.startswith("-") else "+" + value
    shown = LEVERAGED_KIND.get(kind, "表示を確認してください")
    shown = shown % sign(adjusted) if "%s" in shown else shown
    return {"title": "【要対応】レバETF %sの前日比が%s%%" % (fund, sign(raw or "?")),
            "body": "データ提供元の前日比が±100%%を超えています（対象株%s）。%s。マーケットのレバETFを確認してください。" % (stock or "?", shown),
            "tag": "incident-" + claim["key"], "url": "/research"}


FIGURES_CAUSE = {
    "sec-exhibit-not-stored": "SECの決算資料（EX-99.1）がまだ取り込まれていません",
    "not-attempted": "専用パーサーが資料を読んでいません",
    "no-parser": "この会社の専用パーサーがありません",
}


def figures_message(claim, code):
    """Owner, Nov 29: a results release without figures 3 minutes after detection (generic_results.sync_incident), by company."""
    if claim.get("category") != "earnings-figures":
        return None
    ticker = str(claim.get("subject") or "?")
    tag = "incident-" + claim["key"]
    if claim["transition"] == "resolved":
        return {"title": "【復旧】%sの決算の数値がサイトに出ました" % ticker, "body": "「決算を発表しました」から数値つきの表示に変わりました。",
                "tag": tag, "url": "/research"}
    reason = code.split(":", 2)[2] if code.count(":") >= 2 else ""
    cause = FIGURES_CAUSE.get(reason) or "検査で止まった理由: %s" % (reason or "不明")
    return {"title": "【異常】%sの決算の数値が出ていません" % ticker,
            "body": "検知から3分たっても、専用パーサーも汎用リーダーも数値を出せず、サイトは「決算を発表しました」のままです。%s。" % cause,
            "tag": tag, "url": "/research"}


TRANSLATION_CAUSE = {
    "disabled": "翻訳が無効になっています（設定）",
    "idle": "翻訳が新着を拾っていません",
    "no-worker": "翻訳の処理が動いていません",
    "all-rejected": "訳文がすべて検査で落ちています",
}


def news_message(claim, code):
    """Home news (owner, Nov 15): the Japanese home shows only translated Stock News API stories, so each stop names its cause."""
    category = claim.get("category")
    if category not in ("company-wire", "stock-news"):
        return None
    tag = "incident-" + claim["key"]
    if claim["transition"] == "resolved":
        if category == "stock-news":
            return {"title": "【復旧】ニュースの取り込みは正常に戻りました", "body": "Stock News API の取り込みが再開し、ホームのニュースがまた更新されます。",
                    "tag": tag, "url": "/research"}
        return {"title": "【復旧】ニュースの翻訳は正常に戻りました", "body": "新着がまた日本語のホームに出ます。", "tag": tag, "url": "/research"}
    detail = code.split(":", 1)[1] if ":" in code else ""
    if code.startswith("company-wire-translation-budget"):
        return {"title": "【要対応】ニュースの翻訳が回数の上限で停滞",
                "body": "翻訳の呼び出し（1日%s回まで・均等配分）が足りず、新着が90分以上日本語のホームに出ていない状態が1時間続いています。COMPANY_WIRE_TRANSLATION_DAILY_LIMIT を確認してください。" % (detail or "?"),
                "tag": tag, "url": "/research"}
    if code.startswith("company-wire-translation-failing"):
        cause = TRANSLATION_CAUSE.get(detail) or "エラー %s" % (detail or "不明")
        return {"title": "【異常】ニュースの翻訳が15分失敗しています",
                "body": "原因: %s。新着が日本語のホームに出ません。" % cause, "tag": tag, "url": "/research"}
    if code.startswith("company-wire-translation-stalled"):
        cause = TRANSLATION_CAUSE.get(detail) or "最後の結果 %s" % (detail or "不明")
        return {"title": "【異常】ニュースの翻訳が止まっています",
                "body": "20分以上前に届いたニュースが30分間訳されないまま新着だけが増えています。原因: %s。" % cause, "tag": tag, "url": "/research"}
    if code.startswith("stock-news-intake-stale"):
        return {"title": "【異常】ニュースの取り込みが30分止まっています",
                "body": "Stock News API からテック記事の取得に30分成功していません。ホームのニュースが更新されません。", "tag": tag, "url": "/research"}
    return None


# Dec 1: pairs the owner could not act on. A restart (every merge to codex/research-preview redeploys the monitor) or a one-minute flap
# opened and resolved an incident within seconds, and both pushes went out. An opening is held: it is pushed only if the incident is still
# open (the same revision) at the end, and a resolution is pushed only when its opening was (service.process_incident_notification).
STARTUP_HOLD_SECONDS = 180          # openings from shortly before a start (the old process going down) to five minutes after it
STARTUP_WINDOW_BEFORE_SECONDS = 120
STARTUP_WINDOW_AFTER_SECONDS = 300


def _time(value):
    parsed = datetime.fromisoformat(str(value).replace("Z", "+00:00"))
    if parsed.tzinfo is None:
        raise ValueError("naive-time")
    return parsed.astimezone(timezone.utc)


# Dec 10 (owner): the owner's phone gets ONLY what is truly dangerous, likely to bring member complaints, or must not stop: the site or its
# data feeds stopped for members (the members' 「更新が遅れています」 actually shown for minutes), prices / news / 速報 not updating, member
# notifications stopped, a PRO feature broken, and wrong numbers actually shown to members. Everything else (warnings, flapping stale
# checks, deep-dive and patrol mismatches that are not shown wrongly, self-check regressions before an earnings date, slow health,
# backups, cost) is NOT pushed: it stays in the logs and in the incident store, which Claude reviews every hour. Detection is unchanged;
# this list only decides what reaches the phone.
#
# OWNER_PUSH is that one list: (category, code pattern, severities, short Japanese label, minimum open seconds). The pattern must match one
# "part" of the incident's code in full (push_parts: an earnings-patrol code is a '.'-joined list; a cron report names each failed check).
# The minimum open time is for conditions that flap: the opening is held that long and is pushed only if the same incident is still open.
# One push per incident per JST day (service.process_incident_notification, owner_push_days); its 【復旧】 is pushed only when that
# opening was.
MEMBER_DELAY_SECONDS = 10 * 60      # the members' 「更新が遅れています」 must have stood this long
QUEUE_STOP_SECONDS = 10 * 60        # a stopped queue (discovery, translation configuration / budget) must have stood this long
CRITICAL = ("critical",)
ANY_SEVERITY = ("critical", "warning")
OWNER_PUSH = (
    # The site's data stopped for members (lib/research/freshness.ts DELAY_ISSUES: the notice 「更新が遅れています」)
    ("monitor", r"monitor-stale", CRITICAL, "監視の巡回停止（会員に「更新が遅れています」）", MEMBER_DELAY_SECONDS),
    ("official-discovery", r"discovery-poll-stale", ANY_SEVERITY, "公式発表の巡回の遅れ（会員に「更新が遅れています」）", MEMBER_DELAY_SECONDS),
    ("article-body", r"body-fetch-stale", ANY_SEVERITY, "記事本文の取得の遅れ（会員に「更新が遅れています」）", MEMBER_DELAY_SECONDS),
    ("official-discovery", r"discovery-all-sources-failing", CRITICAL, "公式発表の巡回が全社で失敗（速報が止まる）", QUEUE_STOP_SECONDS),
    ("monitor", r"incident-watch-failed", CRITICAL, "障害の見張りが停止（ほかの異常が通知されない）", QUEUE_STOP_SECONDS),
    # Prices, FX and the site's link to the monitor (feed_watchdog: already two bad reads about five minutes apart)
    ("site-feed", r"feed-(?:stale|unavailable):quotes", CRITICAL, "株価が更新されない", 0),
    ("site-feed", r"feed-(?:stale|unavailable):fx", CRITICAL, "ドル円・指数が更新されない", 0),
    ("site-feed", r"feed-(?:unreachable|unavailable):site-monitor", CRITICAL, "サイトが最新情報を取得できない", 0),
    ("site-feed", r"feed-unavailable:pt-stream", CRITICAL, "目標株価の速報が止まる", 0),
    # Members' notifications (Web Push: already five minutes without a send)
    ("web-push", r"web-push-stalled", CRITICAL, "会員へのスマホ通知が止まる", 0),
    # News and 速報 not updating
    ("stock-news", r"stock-news-intake-stale(?::.*)?", CRITICAL, "ホームのニュースが更新されない", 0),
    ("company-wire", r"company-wire-translation-(?:budget|failing|stalled)(?::.*)?", CRITICAL, "ホームのニュースが日本語で出ない", 0),
    ("publication", r"headline-translation-(?:configuration|budget)", CRITICAL, "公式発表の速報が日本語の画面に出ない", QUEUE_STOP_SECONDS),
    ("translation", r"translation-failure-rate:(?:headline|x):(?:[5-9]\d|1\d\d)", CRITICAL, "速報の翻訳の過半が失敗", 0),
    ("earnings-figures", r"(?:earnings-)?figures-missing:.*", CRITICAL, "決算速報に数値が出ない", 0),
    ("earnings-patrol", r"section-stale", CRITICAL, "決算の欄が新しい発表に変わらない", 0),
    # Dec 18 (pc-card-dive-patrol item 4): a deep dive thinner than its previous quarter, still so two hours after the patrol first saw it
    ("earnings-patrol", r"dive-thin-2h", ANY_SEVERITY, "決算の深掘りが発表から2時間たっても薄い", 0),
    # Dec 18 (owner: the deep dive within 30 minutes of a release): the automatic draft is ready for the owner to read (auto_dive.py)
    ("auto-dive", r"dive-draft-ready", ANY_SEVERITY, "決算の深掘りの原稿ができました（オーナーのみ表示中）", 0),
    # Dec 18 (owner: 「更新されないのが1番問題」): no Research Note article accepted for 24 hours while announcements wait (a warning)
    ("research-note", r"research-note-stale", ANY_SEVERITY, "リサーチノートの記事が24時間更新されない", 0),
    ("cron-check", r"daily:earnings-gaps", CRITICAL, "決算を出した会社の速報がサイトにない", 0),
    ("cron-check", r"daily:watch-(?:homeBand|news)", CRITICAL, "ホームの速報帯・ハイテク速報が読めない", 0),
    ("cron-check", r"daily:watch-earningsResults", CRITICAL, "決算カレンダーの結果が読めない", 0),
    ("release-watch", r"missing", CRITICAL, "予定の発表結果がサイトに出ない", 0),
    # Wrong numbers actually shown to members
    ("earnings-patrol", r"(?:revenue|eps|guidance)-mismatch", CRITICAL, "公開中の決算の数値が誤り", 0),
    ("leveraged-etf", r"leveraged-change:over-100:.*", CRITICAL, "レバETFの誤った騰落率を表示中", 0),
    ("cron-check", r"pro-compare:(?:figures|sec-unavailable)-\d+", CRITICAL, "PRO銘柄比較の数値が誤り・欠落", 0),
    # A PRO feature broken for members
    ("cron-check", r"pro-compare:(?:pairs|http-\d{3})", CRITICAL, "PRO銘柄比較が作れない", 0),
    ("cron-check", r"daily:watch-compareSearch", CRITICAL, "PRO銘柄比較の検索が使えない", 0),
)
_OWNER_PUSH = tuple((category, re.compile(pattern), severities, label, seconds)
                    for category, pattern, severities, label, seconds in OWNER_PUSH)
# The daily cron's two older job names (cron_report.LEGACY_DAILY_JOBS) name their checks without the daily-checks prefix.
_LEGACY_DAILY_PREFIX = {"earnings-selfcheck": "earnings", "production-watch": "watch"}
# Alerts that are a look-now notice with nothing to restore: their resolution (the next date) is never pushed.
SILENT_RESOLUTION_CATEGORIES = frozenset({"leveraged-etf", billing_alert.CATEGORY, "auto-dive"})


def push_parts(category, subject, code):
    """The parts of an incident code that OWNER_PUSH patterns are matched against."""
    code = str(code or "")
    if category == "cron-check":
        failed = cron_report.failed_codes(code)
        if subject == cron_report.DAILY_JOB:
            return ["daily:" + part for part in failed]
        if subject in _LEGACY_DAILY_PREFIX:
            return ["daily:%s-%s" % (_LEGACY_DAILY_PREFIX[subject], part) for part in failed]
        return ["%s:%s" % (subject, part) for part in failed]
    if category == "earnings-patrol":
        return [part for part in code.split(".") if part]
    return [code] if code else []


def owner_push_matches(claim):
    """[(part, label, minimum open seconds)] of the OWNER_PUSH entries this incident's code matches; [] when it is not pushed."""
    category = str(claim.get("category") or "")
    severity = claim.get("severity") or "critical"
    found = []
    for part in push_parts(category, str(claim.get("subject") or ""), claim.get("errorCode") or claim.get("lastErrorCode")):
        for rule_category, pattern, severities, label, seconds in _OWNER_PUSH:
            if rule_category == category and severity in severities and pattern.fullmatch(part):
                found.append((part, label, seconds))
                break
    return found


# Dec 14 (owner: 「重大な警告は必ず届けてください」): every critical opening reaches the owner's phone at once, listed or not; warnings stay
# silent unless OWNER_PUSH names them. OWNER_PUSH still sets the hold of the flapping conditions it lists, the daily-checks text and the
# earnings-patrol reopening; one push per incident per JST day and the start-up hold still apply.
CRITICAL_LABEL = "重大な異常"
# A leveraged-ETF change is opened as critical but is a look-now notice about one fund: only the list's wrong figure (over-100) is pushed.
LIST_ONLY_CATEGORIES = frozenset({"leveraged-etf"})


def push_matches(claim):
    """owner_push_matches, or one unheld entry for a critical incident the list does not name; [] when it is not for the phone."""
    found = owner_push_matches(claim)
    if (not found and (claim.get("severity") or "critical") == "critical"
            and str(claim.get("category") or "") not in LIST_ONLY_CATEGORIES):
        found = [(str(claim.get("errorCode") or claim.get("lastErrorCode") or ""), CRITICAL_LABEL, 0)]
    return found


def owner_push_label(claim):
    """The short Japanese label of the first OWNER_PUSH entry this incident matches (CRITICAL_LABEL for an unlisted critical), or None
    (not for the owner's phone)."""
    found = push_matches(claim)
    return found[0][1] if found else None


def urgent(claim):
    """Whether this opening may go to the owner's phone (it is critical, or a warning that OWNER_PUSH names)."""
    return bool(push_matches(claim))


def hold_seconds(claim, started_at):
    """How long an opening waits to prove it is not a restart or a flap (0: pushed at once): the OWNER_PUSH minimum open time, and the
    start-up hold for openings around a restart. Openings that are not pushed and resolutions are never held."""
    if claim.get("transition") != "opened":
        return 0
    found = push_matches(claim)
    if not found:
        return 0
    hold = min(seconds for _, _, seconds in found)
    try:
        since_start = (_time(claim["occurredAt"]) - _time(started_at)).total_seconds()
    except (KeyError, TypeError, ValueError):
        return hold
    if -STARTUP_WINDOW_BEFORE_SECONDS <= since_start <= STARTUP_WINDOW_AFTER_SECONDS:
        hold = max(hold, STARTUP_HOLD_SECONDS)
    return hold


def hold_decision(claim, started_at, now):
    """('send', None), ('hold', until ISO time) or ('drop', None) for one claimed transition."""
    hold = hold_seconds(claim, started_at)
    if not hold:
        return "send", None
    if claim.get("incidentStatus") != "open" or claim.get("incidentRevision") != claim.get("revision"):
        return "drop", None  # resolved (or reopened as a new revision) inside the hold: nothing for the owner to do
    until = _time(claim["occurredAt"]) + timedelta(seconds=hold)
    if now < until:
        return "hold", until.isoformat(timespec="milliseconds")
    return "send", None


JST = timezone(timedelta(hours=9))


def push_day(now):
    return now.astimezone(JST).date().isoformat()


def owner_push_schema(db):
    db.execute("CREATE TABLE IF NOT EXISTS owner_push_days(incident_key TEXT NOT NULL, day TEXT NOT NULL, PRIMARY KEY(incident_key, day))")


def pushed_today(db, key, now):
    """Whether an opening of this incident already reached the owner's phone on this JST day (one push per incident per day)."""
    owner_push_schema(db)
    return db.execute("SELECT 1 FROM owner_push_days WHERE incident_key=? AND day=?", (key, push_day(now))).fetchone() is not None


def note_pushed(db, key, now):
    owner_push_schema(db)
    with db:
        db.execute("INSERT OR IGNORE INTO owner_push_days VALUES(?,?)", (key, push_day(now)))


def reopen_for_owner_push(db, key, category, subject, code, at):
    """An open incident whose code was not for the owner's phone, now recorded with a code that is (an earnings-patrol company whose
    page now shows a wrong figure): its open revision is closed without a 復旧 push, so the next record opens a new revision that can be
    pushed. True when it was closed."""
    row = db.execute("SELECT status,last_error_code FROM operational_incidents WHERE incident_key=?", (key,)).fetchone()
    if row is None or row["status"] != "open":
        return False
    before = {"category": category, "subject": subject, "severity": "critical", "errorCode": row["last_error_code"]}
    if owner_push_matches(before) or not owner_push_matches({**before, "errorCode": code}):
        return False
    return cron_report.close_silently(db, key, at)


def log_line(claim, outcome):
    """One line per incident transition the delivery handled: key, transition and code only (fixed, validated words), and the
    OWNER_PUSH label when the incident is one for the owner's phone."""
    return json.dumps({"event": "incident-push", "key": claim.get("key"), "transition": claim.get("transition"),
                       "severity": claim.get("severity"), "errorCode": claim.get("errorCode") or claim.get("lastErrorCode"),
                       "ownerPush": owner_push_label(claim), "outcome": outcome}, ensure_ascii=False, separators=(",", ":"))


def owner_view(claim):
    """A daily-checks opening names on the phone only the checks that are for the owner (the others stay in the log)."""
    if (claim.get("category") != "cron-check" or claim.get("transition") != "opened"
            or claim.get("subject") != cron_report.DAILY_JOB):
        return claim
    pushed = {part[len("daily:"):] for part, _, _ in owner_push_matches(claim)}
    kept = [code for code in cron_report.failed_codes(claim.get("errorCode"))
            if code in pushed or (code.startswith("t-") and "earnings-gaps" in pushed)]
    return {**claim, "errorCode": cron_report.error_code(cron_report.DAILY_JOB, kept)} if kept else claim


def send_owner_push(claim, devices, sender, now=None):
    """Send one incident transition to the owner's devices. Only an opening that matches OWNER_PUSH, or a resolution (the service sends
    one only when its opening was pushed), that happened in the last 30 minutes is sent; anything else is consumed without a push, so
    enabling this can never replay the history. Returns the number of devices reached; raises DeliveryFailed when it reached none."""
    if claim.get("transition") not in ("opened", "resolved"):
        return 0
    if claim.get("transition") == "resolved" and claim.get("category") in SILENT_RESOLUTION_CATEGORIES:
        return 0
    if claim.get("transition") == "opened" and not urgent(claim):
        return 0  # kept in the logs and the incident store (digest_counts); its resolution stays silent as well
    occurred = datetime.fromisoformat(str(claim["occurredAt"]).replace("Z", "+00:00"))
    current = now or datetime.now(timezone.utc)
    if occurred.tzinfo is None or (current - occurred).total_seconds() > PUSH_MAX_AGE_SECONDS:
        return 0
    message = push_message(owner_view(claim))
    reached = 0
    for subscription in devices:
        try:
            code = sender(json.loads(subscription), message)
        except Exception:
            code = 0  # never log endpoints, keys or provider responses
        reached += 200 <= code < 300
    if not reached:
        raise DeliveryFailed("notification-delivery-failed")
    return reached


DIGEST_HOUR_JST = 7
DIGEST_MINUTE_JST = 40
def digest_counts(rows):
    """{kind: count} of what opened without a push (rows: [(category, subject, error_code, opened_at)]), for /health and one log line
    a day. Dec 2: never sent to the owner's phone (「だからなにこれ…いらんだろ」)."""
    counts = {}
    for category, subject, code, _ in rows:
        name = str(code or "").split(":")[0] or "-"
        key = "%s:%s" % (category or "-", name)
        counts[key] = counts.get(key, 0) + 1
    return dict(sorted(counts.items(), key=lambda item: (-item[1], item[0])))
