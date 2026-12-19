"""週刊 Tech Phase PRO: the week's market move, computed here from real closing prices (owner, Nov 21).

The owner rejected a draft whose 今週のひとこと said nothing about a week in which the Nasdaq 100 fell more than in any week since
March 2020: the generator never read a price. This module reads daily closes from Twelve Data (the provider the site already uses for
its price screens), and computes, for the indices the site shows (the ETFs that track them: on this plan the index symbols NDX / SPX
answer with other securities, see lib/research/market-data.ts), for gold, silver and bitcoin, and for the covered stocks:
- the weekly change (last close of the issue's week against the last close of the week before),
- the historical context of that move ("the largest weekly decline since the week of 2020-03-16"), found by scanning every earlier
  week of the series. A comparison is only ever stated when the data proves it; the model never supplies one.

Every figure carries its source and dates, so the owner can check it (the draft's review memo lists them)."""

import json
import os
import re
import urllib.parse
import urllib.error
import urllib.request
from time import sleep
from datetime import date as Date, datetime, time as Time, timedelta, timezone
from decimal import Decimal, ROUND_HALF_UP

BASE_ENV = "TWELVE_DATA_BASE_URL"
KEY_ENV = "TWELVE_DATA_API_KEY"
SOURCE = "Twelve Data の日足終値"
HISTORY_START = "2008-01-01"

# Labels in plain words, without a name in brackets (owner, Dec 13: 「NASDAQ100に連動するQQQは2.2%下落」, 「半導体ETFのSMH」).
# The index cards of the site read these ETFs (lib/research/market-data.ts, market-reaction.ts): Nasdaq 100, S&P 500 and semiconductors.
INDICES = (
    {"symbol": "QQQ", "name": "ナスダック100", "label": "NASDAQ100に連動するQQQ", "aliases": ("ナスダック", "NASDAQ", "Nasdaq", "QQQ"), "notable": Decimal("3")},
    {"symbol": "SPY", "name": "S&P500", "label": "S&P500に連動するSPY", "aliases": ("S&P", "SPY"), "notable": Decimal("3")},
    {"symbol": "SMH", "name": "半導体株", "label": "半導体ETFのSMH", "aliases": ("半導体", "SMH", "SOX"), "notable": Decimal("5")},
    {"symbol": "SOXX", "name": "半導体株", "label": "半導体ETFのSOXX", "aliases": ("半導体", "SOXX", "SOX"), "notable": Decimal("5")},
)
# Other markets on the site's market board (owner, Nov 21: gold, silver and bitcoin were sold too, and the draft never said so). They
# trade outside stock-market hours; the week is still read from Friday's close to Friday's close.
ASSETS = (
    {"symbol": "XAU/USD", "name": "金", "label": "金（XAU/USD）", "aliases": ("金",), "notable": Decimal("3")},
    {"symbol": "XAG/USD", "name": "銀", "label": "銀（XAG/USD）", "aliases": ("銀",), "notable": Decimal("5")},
    # allDay: trades around the clock; the provider's daily bar is the UTC day (Binance), so Friday's close exists only after Friday 24:00 UTC.
    {"symbol": "BTC/USD", "name": "ビットコイン", "label": "BTC", "aliases": ("ビットコイン", "BTC"), "notable": Decimal("8"), "allDay": True},
)
# Owner, Dec 12 (P02): issue 1 printed BTC's 11/27 "close" as 59,737.25, the price at 23:00 UTC when the Saturday 08:00 JST run read the still-open
# daily bar; issue 2 read the finished bar (59,923.10) as its base. A daily close is used only once its day is over (plus this margin), so the
# close an issue prints and the base the next issue compares with are the same finished bar.
SETTLE_SECONDS = 300
# The covered stocks: the owner's 22 companies (deep_analysis.ROSTER), in the owner's order. SK hynix trades in the U.S. as the ADR SKHY
# (Nasdaq, on the provider since 2026-07-10), so it is counted like the others (owner, Dec 19: 「SKHYで上場してるのになぜかない判定」).
COVERED = ("MU", "SKHY", "SNDK", "NBIS", "NVDA", "AMD", "AVGO", "ARM", "TSM", "ASML", "MRVL", "ANET", "CRDO", "CRWV", "VRT", "GEV", "DELL", "PLTR",
           "MSFT", "AMZN", "GOOGL", "ORCL")
# A move is part of the week's story when it passes the series' threshold, or is the largest of its direction for at least a year.
RECORD_WEEKS = 52
MOVERS = 3
BATCH_ROWS = 100000  # the provider refuses a batch whose symbols x rows exceeds this
RATE_RETRIES = 2
RATE_WAIT_SECONDS = 61


class MarketUnavailable(RuntimeError):
    pass


def _get(path, params, env=None, timeout=30):
    env = os.environ if env is None else env
    base = (env.get(BASE_ENV) or "https://api.twelvedata.com").rstrip("/")
    query = dict(params)
    key = (env.get(KEY_ENV) or "").strip()
    if key:
        query["apikey"] = key
    request = urllib.request.Request(f"{base}/{path}?{urllib.parse.urlencode(query)}", headers={"User-Agent": "tech-phase-weekly/1"})
    # The key is shared with the site's price screens, whose per-minute credits can run out: wait for the next minute, at most twice.
    for attempt in range(RATE_RETRIES + 1):
        try:
            with urllib.request.urlopen(request, timeout=timeout) as response:
                body = json.loads(response.read().decode("utf-8"))
            if isinstance(body, dict) and body.get("code") == 429 and attempt < RATE_RETRIES:
                sleep(RATE_WAIT_SECONDS)
                continue
            return body
        except urllib.error.HTTPError as error:
            if error.code == 429 and attempt < RATE_RETRIES:
                sleep(RATE_WAIT_SECONDS)
                continue
            raise MarketUnavailable(f"twelve-data-{path}-http-{error.code}") from None
        except Exception as error:  # the message may carry the URL (and the key): never print it
            raise MarketUnavailable(f"twelve-data-{path}-{type(error).__name__}") from None
    raise MarketUnavailable(f"twelve-data-{path}-rate-limited")


def _series(body):
    if not isinstance(body, dict) or body.get("status") != "ok" or not isinstance(body.get("values"), list):
        return None
    rows = []
    for value in body["values"]:
        try:
            day = Date.fromisoformat(str(value["datetime"])[:10])
            close = Decimal(str(value["close"]))
        except (KeyError, TypeError, ValueError, ArithmeticError):
            continue
        if close > 0 and day.weekday() < 5:  # weekday closes only: gold and bitcoin also print on weekends
            rows.append((day, close))
    rows.sort()
    return rows or None


def fetch_closes(symbols, start, end, transport=None, env=None):
    """{symbol: [(date, close), ...] ascending} from start up to (not including) end. Batched; a symbol that does not answer is absent."""
    transport = transport or (lambda path, params: _get(path, params, env))
    size = max(1, min(5000, (Date.fromisoformat(end) - Date.fromisoformat(start)).days + 1))
    per = max(1, BATCH_ROWS // size)
    found = {}
    for at in range(0, len(symbols), per):
        group = list(symbols[at:at + per])
        body = transport("time_series", {"symbol": ",".join(group), "interval": "1day", "start_date": start, "end_date": end, "order": "asc",
                                         "outputsize": str(size)})
        if len(group) == 1:
            body = {group[0]: body}
        if not isinstance(body, dict):
            raise MarketUnavailable("twelve-data-shape")
        for symbol in group:
            rows = _series(body.get(symbol))
            if rows:
                found[symbol] = rows
    return found


def weekly(rows):
    """[(monday, last session date, last close)] per calendar week, ascending."""
    weeks = {}
    for day, close in rows:
        monday = day - timedelta(days=day.weekday())
        if monday not in weeks or day > weeks[monday][0]:
            weeks[monday] = (day, close)
    return [(monday, last, close) for monday, (last, close) in sorted(weeks.items())]


def pct(new, old):
    return ((new / old - 1) * 100).quantize(Decimal("0.1"), rounding=ROUND_HALF_UP)


def week_of(issue_date):
    """The trading week an issue is about: Monday..Friday of the last full week that ended before the issue date (a Saturday issue reads
    the Monday..Friday just before it)."""
    friday = issue_date - timedelta(days=(issue_date.weekday() - 4) % 7 or 7)
    return friday - timedelta(days=4), friday


def settled_at(friday):
    """When the Friday bar of a market that trades around the clock is final: Saturday 00:00 UTC plus SETTLE_SECONDS (09:05 Japan time)."""
    return datetime.combine(friday + timedelta(days=1), Time(0), timezone.utc).timestamp() + SETTLE_SECONDS


def move(rows, monday, friday):
    """The week's move of one series, the closes it was computed from, and its historical context. None when the week has no close."""
    weeks = [week for week in weekly(rows) if week[1] <= friday]
    at = next((i for i, (start, _, _) in enumerate(weeks) if start == monday), None)
    if at is None or at == 0:
        return None
    changes = [None] + [pct(weeks[i][2], weeks[i - 1][2]) for i in range(1, len(weeks))]
    change = changes[at]
    result = {"monday": monday.isoformat(), "lastDate": weeks[at][1].isoformat(), "close": weeks[at][2], "previousDate": weeks[at - 1][1].isoformat(),
              "previousClose": weeks[at - 1][2], "pct": change, "since": None, "firstWeek": weeks[1][0].isoformat() if len(weeks) > 1 else None}
    if change == 0:
        return result
    # The most recent earlier week that moved as much or more in the same direction: this week is the largest since then.
    for i in range(at - 1, 0, -1):
        if (change < 0 and changes[i] <= change) or (change > 0 and changes[i] >= change):
            result["since"] = {"monday": weeks[i][0].isoformat(), "lastDate": weeks[i][1].isoformat(), "pct": changes[i], "weeks": at - i}
            break
    else:
        result["since"] = {"monday": None, "pct": None, "weeks": at - 1, "beyondData": True}
    return result


def money(value):
    return f"{value.quantize(Decimal('0.01'), rounding=ROUND_HALF_UP):,f}"


def _md(iso):
    day = Date.fromisoformat(iso)
    return f"{day.month}/{day.day}"


def _ym(iso):
    day = Date.fromisoformat(iso)
    return f"{day.year}年{day.month}月"


def word(change):
    return "下落" if change < 0 else "上昇"


def record(item):
    """'2020年3月以来' when the move is the largest of its direction for at least RECORD_WEEKS weeks; else ''."""
    since = item.get("since") or {}
    if not since or (since.get("weeks") or 0) < RECORD_WEEKS:
        return ""
    if since.get("beyondData"):
        return f"{_ym(item['firstWeek'])}以降で最大" if item.get("firstWeek") else ""
    return f"{_ym(since['monday'])}以来"


def _measure(series, group, history, monday, friday):
    out = []
    for spec in series:
        got = move(history.get(spec["symbol"], []), monday, friday) if spec["symbol"] in history else None
        if got:
            got.update(symbol=spec["symbol"], name=spec["name"], label=spec["label"], group=group)
            got["record"] = record(got) if abs(got["pct"]) * 2 >= spec["notable"] else ""  # a small move is never a "record"
            got["notable"] = abs(got["pct"]) >= spec["notable"] or bool(got["record"])
            out.append(got)
    return out


def compute(issue_date, transport=None, env=None, now=None):
    """The week's market facts for an issue dated `issue_date` (a date). Raises MarketUnavailable when no index can be read. With `now` (a
    timestamp) before Friday's around-the-clock bar is final (settled_at), that market is left out and listed in `pending`: an open bar is
    never printed as a close."""
    monday, friday = week_of(issue_date)
    open_day = now is not None and now < settled_at(friday)
    pending = [spec["label"] for spec in ASSETS if open_day and spec.get("allDay")]
    end = (friday + timedelta(days=1)).isoformat()  # the provider's end_date is exclusive
    history = fetch_closes([spec["symbol"] for spec in INDICES + ASSETS], HISTORY_START, end, transport, env)
    indices = _measure(INDICES, "index", history, monday, friday)
    if not indices:
        raise MarketUnavailable("no-index")
    assets = _measure([spec for spec in ASSETS if spec["label"] not in pending], "asset", history, monday, friday)
    recent = fetch_closes(list(COVERED), (monday - timedelta(days=14)).isoformat(), end, transport, env)
    stocks = []
    for ticker in COVERED:
        got = move(recent.get(ticker, []), monday, friday) if ticker in recent else None
        if got:
            got.update(symbol=ticker)
            stocks.append(got)
    stocks.sort(key=lambda item: (item["pct"], item["symbol"]))
    losers = [item for item in stocks if item["pct"] < 0][:MOVERS]
    gainers = [item for item in reversed(stocks) if item["pct"] > 0][:MOVERS]
    return {"source": SOURCE, "week": {"monday": monday.isoformat(), "friday": friday.isoformat()}, "indices": indices, "assets": assets,
            "stocks": [{"symbol": item["symbol"], "pct": item["pct"]} for item in stocks], "losers": losers, "gainers": gainers, "covered": len(stocks), "fallen": sum(1 for item in stocks if item["pct"] < 0),
            "risen": sum(1 for item in stocks if item["pct"] > 0),
            "missing": sorted(set(COVERED) - {item["symbol"] for item in stocks}), "pending": pending}


def notable(market, groups=("index",)):
    return [item for item in (market or {}).get("indices", []) + (market or {}).get("assets", []) if item.get("notable") and item["group"] in groups]


def signed(value):
    return ("+" if value > 0 else "") + f"{value:f}"


def _line(item):
    line = (f"{item['label']}は週間で{abs(item['pct']):f}%{word(item['pct']) if item['pct'] else '横ばい'}。騰落率{signed(item['pct'])}%。{_md(item['previousDate'])}終値{money(item['previousClose'])}ドル→"
            f"{_md(item['lastDate'])}終値{money(item['close'])}ドル。")
    if item["record"]:
        since = item["since"]
        if since.get("beyondData"):
            line += f"週間の{word(item['pct'])}率として{item['record']}。"
        else:
            line += f"週間の{word(item['pct'])}率として{item['record']}の大きさ。比べた週は{since['monday']}の週で{signed(since['pct'])}%。"
    return line


def lines(market):
    """The facts as evidence lines the model may quote (and the checks read): every figure here was computed above from closing prices."""
    out = [f"今週({_md(market['week']['monday'])}〜{_md(market['week']['friday'])})の市場の動き。出典: {market['source']}。"]
    out += [_line(item) for item in market["indices"]]
    out += [_line(item) for item in market["assets"]]
    for title, group in (("今週大きく下げた銘柄", market["losers"]), ("今週大きく上げた銘柄", market["gainers"])):
        if group:
            out.append(title + ": " + "、".join(f"{item['symbol']}は{abs(item['pct']):f}%{word(item['pct'])}" for item in group) + "。騰落率は" + "、".join(f"{item['symbol']} {signed(item['pct'])}%" for item in group) + "。")
    if market.get("covered"):
        out.append(f"Tech Phase が追う{market['covered']}銘柄のうち{market['fallen']}銘柄が週間で下落。")
    return out


def verification(market):
    """One line per computed figure for the owner's memo: what was compared, from which closes, from which source."""
    out = []
    for item in market["indices"] + market["assets"]:
        text = f"{item['symbol']} 週間{signed(item['pct'])}% = {item['lastDate']}終値 {money(item['close'])} ÷ {item['previousDate']}終値 {money(item['previousClose'])} − 1"
        since = item.get("since") or {}
        if item["record"] and since.get("monday"):
            text += f"。これ以上の{word(item['pct'])}だった直近の週は{since['monday']}の週 {signed(since['pct'])}%、{since['weeks']}週前"
        elif item["record"]:
            text += f"。{item['firstWeek']}以降の全週で最大"
        out.append(f"{text}。出典: {market['source']}")
    movers = market["losers"] + market["gainers"]
    if movers:
        out.append(f"銘柄の週間騰落率({market['week']['friday']}終値 ÷ 前週末終値 − 1、対象{market['covered']}銘柄): "
                   + "、".join(f"{item['symbol']} {signed(item['pct'])}%" for item in movers) + f"。出典: {market['source']}")
    return out


def mentions(text, market):
    """Does the copy carry the week's notable index move: the name of a notable index together with its weekly change, and the year of
    its historical comparison when it has one? The figure itself is checked against the evidence elsewhere (factual_validation)."""
    if not isinstance(text, str):
        return False
    for item in notable(market):
        spec = next(s for s in INDICES if s["symbol"] == item["symbol"])
        figure = f"{abs(item['pct']):f}"
        if any(alias in text for alias in spec["aliases"]) and figure in text and (not item["record"] or item["record"].split("年")[0] + "年" in text):
            return True
    return False


def _first(market):
    items = notable(market)
    # One per name (SMH and SOXX are both 半導体株): the larger move.
    chosen = {}
    for item in items:
        if item["name"] not in chosen or abs(item["pct"]) > abs(chosen[item["name"]]["pct"]):
            chosen[item["name"]] = item
    return sorted(chosen.values(), key=lambda item: [s["symbol"] for s in INDICES].index(item["symbol"]))


def lead_sentence(market):
    """A plain lead built here from the computed facts, used when the model's lead leaves out a notable move."""
    items = _first(market)
    if not items:
        return ""
    first = items[0]
    text = f"今週は{first['name']}が週間で{abs(first['pct']):f}%{word(first['pct'])}しました。"
    if first["record"]:
        text = (f"今週は{first['name']}が週間で{abs(first['pct']):f}%{word(first['pct'])}し、"
                f"{first['record']}の大きな{'下げ' if first['pct'] < 0 else '上げ'}になりました。")
    others = "、".join(f"{other['name']}は{abs(other['pct']):f}%{word(other['pct'])}" for other in items[1:])
    if others:
        text += others + "です。"
    sold = [asset for asset in market.get("assets", []) if asset["pct"] < 0]
    if first["pct"] < 0 and sold:
        text += "、".join(f"{asset['name']}" for asset in sold) + "も売られました。"
    return text


def _card(item, label):
    return {"label": label[:40], "value": float(round(item["close"], 2)), "previous": float(round(item["previousClose"], 2)), "outlook": None, "unit": "ドル",
            "outlookUnit": "", "range": (f"{item['record']}の{word(item['pct'])}率" if item.get("record") else f"{_md(item['previousDate'])}→{_md(item['lastDate'])}の終値")[:80],
            "delta": "pct", "digits": 2}  # prices always with two decimals (79.30, not 79.3)


def cards(market):
    """Number cards (value = this week's close, previous = last week's close; the page computes the % badge)."""
    return [_card(item, item["label"]) for item in market["indices"] + market["assets"]][:8]


def mover_cards(market):
    return [_card(item, item["symbol"]) for item in market["losers"] + market["gainers"]][:8]


SHORT = {"QQQ": "ナスダック100", "SPY": "S&P500", "SMH": "半導体SMH", "SOXX": "半導体SOXX", "XAU/USD": "金", "XAG/USD": "銀", "BTC/USD": "BTC"}


def move_bars(market):
    """The week's change of every index and other market as signed bars (the page draws them left and right of zero)."""
    return [{"label": SHORT.get(item["symbol"], item["symbol"]), "value": float(item["pct"]), "group": item["group"]}
            for item in market["indices"] + market["assets"]]


def mover_bars(market):
    """The covered stocks that moved most this week, as signed bars."""
    return [{"label": item["symbol"], "value": float(item["pct"]), "group": "stock"} for item in market["losers"] + market["gainers"]][:8]


def source(market):
    """The one line for the issue's sources list (owner, Nov 21: no source line on each card)."""
    return {"title": f"{SOURCE}(指数・金・銀・BTC・個別株、{market['week']['friday']}と前週末の終値)", "url": "https://twelvedata.com/"}


# ---- the copy above the figures (owner, Dec 19) ------------------------------------------------------------------------------------
# 「ただ表にしてるだけで同じこと書きすぎ」: 今週のひとこと and 今週の主な結論 repeated the index moves that the bars (今週の騰落率) and the cards
# (今週の指数と金・銀・BTC) right below already show. The copy may repeat at most MAX_CHART_FIGURES of those figures in all; the rest of it
# says what the week meant. 「半導体ETFのSOXX、半導体ETFのSMH」 was 「ちょっとくどい」: a label's descriptive part is written once per sentence.
MAX_CHART_FIGURES = 2
MARKET_WORDS = ("相場", "株価", "市場", "指数", "買われ", "売られ", "資金")
UNPROVEN_RECORD = re.compile(r"\d{4}年[^。]{0,6}以来|以降で最大|過去最大")


def chart_figures(market):
    """The weekly changes the issue's market figures show (bars and cards: indices, other markets, the biggest movers), as written in copy."""
    items = (market or {}).get("indices", []) + (market or {}).get("assets", []) + (market or {}).get("losers", []) + (market or {}).get("gainers", [])
    return sorted({f"{abs(item['pct']):f}" for item in items if item.get("pct")}, key=len, reverse=True)


def figure_count(text, market):
    """How many times the copy states one of the charts' weekly changes (a figure followed by %, not part of a longer number)."""
    if not isinstance(text, str) or not text:
        return 0
    figures = chart_figures(market)
    if not figures:
        return 0
    pattern = re.compile(r"(?<![\d.])(?:" + "|".join(re.escape(f) for f in figures) + r")(?![\d])\s*[%％]")
    return len(pattern.findall(text))


# 「SOXXが11.2%上昇し」 -> 「SOXXが上昇し」: a chart's weekly change written as a figure is taken out of a takeaway that says more than the
# move (owner, Dec 19: 「マイクロンとエヌビディアに関する考察が消えてる」 — a whole takeaway was dropped for one repeated figure).
MOVE_WORDS = {"上昇": "上昇", "下落": "下落", "高": "上昇", "安": "下落", "上げ": "上げ", "下げ": "下げ"}


def strip_figures(text, market):
    """The copy with each chart figure + its move word (「週間で11.2%上昇」「5.8%の上昇」「10.5%安」) written as the word alone."""
    figures = chart_figures(market)
    if not isinstance(text, str) or not figures:
        return text
    pattern = re.compile(r"(?:週間で|週間)?[+＋\-−]?(?<![\d.])(?:" + "|".join(re.escape(f) for f in figures) + r")(?![\d])\s*[%％]の?(上昇|下落|上げ|下げ|高|安)")
    return pattern.sub(lambda match: MOVE_WORDS[match.group(1)], text)


def sentences(text):
    return re.findall(r"[^。！？!?]*[。！？!?]+|[^。！？!?]+$", text or "")


def within_budget(text, market, budget):
    """(kept text, dropped sentences): the copy's sentences in order, leaving out each one that would take the copy past `budget` chart figures."""
    kept, dropped = [], []
    for sentence in sentences(text):
        count = figure_count(sentence, market)
        if count > budget:
            dropped.append(sentence.strip())
            continue
        budget -= count
        kept.append(sentence)
    return (text, []) if not dropped else ("".join(kept).strip(), dropped)


def in_words(text, market):
    """Does the copy speak about the week's market (a notable index by name, or market words) without claiming a comparison of its own?"""
    if not isinstance(text, str) or UNPROVEN_RECORD.search(text):
        return False
    names = [alias for item in notable(market) for spec in INDICES if spec["symbol"] == item["symbol"] for alias in spec["aliases"]]
    return any(word in text for word in (*names, *MARKET_WORDS))


LABEL_PREFIXES = tuple(dict.fromkeys(spec["label"][: -len(spec["symbol"])] for spec in INDICES if spec["label"].endswith(spec["symbol"])))


def once(text):
    """「半導体ETFのSOXXは…、半導体ETFのSMHも…」 -> 「半導体ETFのSOXXは…、SMHも…」: within a sentence, a label's descriptive part (半導体ETFの,
    NASDAQ100に連動する) is kept the first time and dropped before every later symbol (owner, Dec 19: 「ちょっとくどい」)."""
    if not isinstance(text, str):
        return text
    symbols = "|".join(re.escape(spec["symbol"]) for spec in sorted(INDICES, key=lambda spec: -len(spec["symbol"])))
    out = []
    for sentence in sentences(text):
        for prefix in LABEL_PREFIXES:
            pattern = re.compile(re.escape(prefix) + r"(?=(?:" + symbols + r"))")
            seen = [0]

            def keep_first(match):
                seen[0] += 1
                return match.group(0) if seen[0] == 1 else ""
            sentence = pattern.sub(keep_first, sentence)
        out.append(sentence)
    return "".join(out)


# The owner's watch list is 22 companies (deep_analysis.ROSTER), all with a U.S. close (SK hynix as SKHY). A company is left out of the
# count only when the provider has no close for it this week (market["missing"]).
WATCHED = len(COVERED)


def breadth(market):
    """How the watched stocks went this week (owner, Dec 19: one more element; the bars show only the biggest movers): {total: those counted,
    up, down, watched: the owner's list (22), left: the watched ones not counted, i.e. a stock without this week's close}."""
    total = (market or {}).get("covered") or 0
    if not total or "risen" not in market:
        return None
    return {"total": total, "up": market["risen"], "down": market["fallen"], "watched": WATCHED,
            "left": sorted(market.get("missing") or [])}
