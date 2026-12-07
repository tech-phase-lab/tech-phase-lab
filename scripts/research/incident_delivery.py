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
    "earnings-dive": "決算の深掘り", "earnings-reconcile": "決算の数値の照合", "site-feed": "サイトのデータ",
}
EARNINGS_PATROL_TEXT = {
    "section-stale": "サイトの決算の欄が新しい発表に変わっていません",
    "revenue-mismatch": "サイトの売上がSECの発表と合いません",
    "eps-mismatch": "サイトのEPSがSECの発表と合いません",
    "guidance-mismatch": "サイトのガイダンスがSECの発表と合いません",
    "dive-mismatch": "決算の深掘りの数値が発表と合いません",
    "dive-stale": "決算の深掘りが新しい発表に変わっていません",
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
# opened and resolved an incident within seconds, and both pushes went out. An opening is held this long: it is pushed only if the
# incident is still open at the end, and a resolution is pushed only when its opening was (service.process_incident_notification).
STARTUP_HOLD_SECONDS = 180          # openings from shortly before a start (the old process going down) to five minutes after it
STARTUP_WINDOW_BEFORE_SECONDS = 120
STARTUP_WINDOW_AFTER_SECONDS = 300
FLAP_HOLD_SECONDS = 120             # monitor health and publication queues: conditions that often clear within a minute
FLAP_HOLD_CATEGORIES = frozenset({"monitor", "publication", "official-discovery"})


def _time(value):
    parsed = datetime.fromisoformat(str(value).replace("Z", "+00:00"))
    if parsed.tzinfo is None:
        raise ValueError("naive-time")
    return parsed.astimezone(timezone.utc)


# Dec 2 (owner: 「いらない通知ばっかりきてうっとうしい」): the owner's phone gets only problems members can see and that need action now.
# Everything else is consumed without a push and only counted (/health incidents.unpushed24Hours, one log line a day). A resolution is pushed only
# when its opening was (service.process_incident_notification).
DIGEST_CODES = frozenset({
    "backup-failed", "backup-overdue",          # the monitor's own copy of its data: members see nothing
    "worker-thread-failing",                    # a thread that keeps restarting but runs; a stopped one (worker-thread-dead) is pushed
})
PUSH_CATEGORIES = frozenset({
    "monitor", "official-discovery", "publication", "deep-analysis", "earnings-figures", "company-wire", "stock-news",
    "cron-check", "earnings-patrol", "translation", "web-push", "leveraged-etf", "site-feed",
})
# Alerts that are a look-now notice with nothing to restore: their resolution (the next date) is never pushed.
SILENT_RESOLUTION_CATEGORIES = frozenset({"leveraged-etf"})
TRANSLATION_PUSH_LANES = frozenset({"headline", "x", "research"})


def urgent(claim):
    """Whether this opening goes to the owner's phone now (True) or only into the morning report (False)."""
    code = str(claim.get("errorCode") or claim.get("lastErrorCode") or "")
    if claim.get("category") not in PUSH_CATEGORIES or code in DIGEST_CODES:
        return False
    if claim.get("category") == "translation":
        return (code.split(":") + ["", ""])[1] in TRANSLATION_PUSH_LANES
    return True


# Official commentary opens its incident 5 minutes late (news_delivery_status.OVERDUE_MS); it is pushed only when it is 15 minutes late.
LATE_ITEM_HOLD_SECONDS = {"publication:official-research": 600}


def hold_seconds(claim, started_at):
    """How long an opening waits to prove it is not a restart or a flap (0: pushed at once). Every other kind of incident already waits
    minutes before it opens (earnings figures 3 minutes, translations 15 to 90 minutes, deep analysis 2 hours, daily checks)."""
    if claim.get("transition") != "opened" or claim.get("severity") != "critical":
        return 0
    hold = FLAP_HOLD_SECONDS if claim.get("category") in FLAP_HOLD_CATEGORIES else 0
    hold = max(hold, LATE_ITEM_HOLD_SECONDS.get(claim.get("key"), 0))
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


def log_line(claim, outcome):
    """One line per incident transition the delivery handled: key, transition and code only (fixed, validated words)."""
    return json.dumps({"event": "incident-push", "key": claim.get("key"), "transition": claim.get("transition"),
                       "severity": claim.get("severity"), "errorCode": claim.get("errorCode") or claim.get("lastErrorCode"),
                       "outcome": outcome}, ensure_ascii=False, separators=(",", ":"))


def send_owner_push(claim, devices, sender, now=None):
    """Send one incident transition to the owner's devices. Only CRITICAL transitions that happened in the last 30 minutes are sent;
    anything else (warnings, old rows) is consumed without a push, so enabling this can never replay the history. Returns the number
    of devices reached; raises DeliveryFailed when a critical transition reached none."""
    if claim.get("severity") != "critical":
        return 0
    if claim.get("transition") == "resolved" and claim.get("category") in SILENT_RESOLUTION_CATEGORIES:
        return 0
    if claim.get("transition") == "opened" and not urgent(claim):
        return 0  # only counted (digest_counts); its resolution stays silent as well
    occurred = datetime.fromisoformat(str(claim["occurredAt"]).replace("Z", "+00:00"))
    current = now or datetime.now(timezone.utc)
    if occurred.tzinfo is None or (current - occurred).total_seconds() > PUSH_MAX_AGE_SECONDS:
        return 0
    message = push_message(claim)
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
