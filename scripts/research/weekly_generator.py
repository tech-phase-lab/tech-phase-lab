"""週刊 Tech Phase PRO: the weekly auto-draft (owner, Nov 4).

Every Saturday morning (Japan time) one issue is drafted from what this service has already collected and checked during the
week: indicator results, company results, official release notes, the week's headlines, and the coming week's schedule.

The rules that keep it honest:
- The model writes sentences only. It never supplies a number: number cards and bar charts are built here from the checked
  figures, and the up/down badge is computed by the page from those figures.
- Every figure that appears in a sentence must appear in the evidence that sentence cites (the same check the PRO deep
  analysis uses). A part that fails is left out and the draft says so in the review memo.
- Whatever cannot be gathered is skipped and written down in the review memo; the rest is still made.
- The result is always a draft. It is published at once only if the owner has turned automatic publication on.
- Cost (owner, Nov 15): the model is called ONCE per weekly draft. The Saturday run tries once a week and never again that week, a request is
  sent once (no transport retry), and a sentence that fails a check is dropped or replaced here, never sent back to the model. Making another
  draft is the owner's own button. The fixed POLICY and schema lead every request (same text each week) so the provider's prompt cache applies,
  and a company that already has a PRO deep analysis this week is described to the model by that analysis, not by the long official note.

The body of a draft is reader-facing text only, in a fixed reading order: main takeaways -> earnings -> indicators -> the wider
market -> next week's schedule. Everything meant for the owner (failed checks, substituted sentences, missing material, topics
the model left out) goes into `notes` as tagged lines (see `note`) and is shown apart from the body, as a review memo."""

import json
import os
import re
import threading
import time
from datetime import datetime, timedelta, timezone
from decimal import Decimal, InvalidOperation
from pathlib import Path
from zoneinfo import ZoneInfo

import brief_generator
import llm_cost
import factual_validation
import weekly_issues
import weekly_market
import weekly_translate

JST = ZoneInfo("Asia/Tokyo")
NEW_YORK = ZoneInfo("America/New_York")
SCHEDULE_PATH = Path(__file__).with_name("release_schedule.json")
WINDOW_DAYS = 7
OUTLOOK_DAYS = 9
MAX_ATTEMPTS = 1  # owner, Nov 15 (cost): one automatic try per week; a failed Saturday is made again only by the owner's button
RETRY_SECONDS = 1800
LOCK = threading.Lock()

POLICY = """あなたは「リゼル」として、週刊 Tech Phase PRO の1号分を書きます。読者は米国株(特にハイテク・半導体)に投資する日本の個人投資家です。
渡された evidence(今週に集めて検証済みの資料)だけを材料にします。資料にないことは書きません。

【数字のルール】
- 数字は、資料に書かれた値だけを、資料の表記どおりに使います。記憶や推測で数字を書きません。計算もしません。
- 文章に数字を入れるときは、その文章が引いた evidenceIds の資料に、同じ数字と単位があるものだけにします。迷ったら数字を書かず、「大きく」「予想を下回り」のように言葉で書きます。
- 件数や順番の数字(「3つの山場」など)も書きません。
- 比べる数字は、numbers(数字カード)か chart(棒グラフ)に任せます。refs に、資料の evidenceId と factKey を指定してください。値と増減はこちらで入れます。
- 単位と通貨を、資料のとおりに必ず付けます。前年比か前期比かも、資料に書いてあれば明記します。

【今週の相場(いちばん大事)】
- type が market の資料は、実際の終値からプログラムが計算した今週の騰落率です(指数・金・銀・ビットコイン・追っている銘柄)。「〜以来の大きさ」「〜以降で最大」も、ここに書いてあるときだけ使えます。資料にない歴史比較(「コロナ以来」「過去最大」など)は書きません。
- headline は、その週のいちばん大事な結論を言葉で書きます(例: 「半導体に資金、主役はMU」)。図にある騰落率(指数・ETF・金・銀・BTC・銘柄の週間の%)は headline に書きません。図がすぐ下にあるからです。スマホで1行に収まるよう、全角13文字以内にします(英数字は0.5〜0.7文字と数えます)。marketNotable が true の週は、相場の動きを言葉で入れます(「半導体株に資金」「ナスダックが急落」など)。
- headlineAlternatives に、同じ決まりの別の見出しを、よい順に2つ書きます(headline が使えないときに、こちらで順に使います)。
- lead(今週のひとこと)は、headline と同じことを繰り返しません。1文目で、その週の相場が何で動いたのか、ハイテク・半導体株にとって何を意味するのかを言葉で書きます(例: 「エヌビディアを先頭に、半導体株へ資金が戻った週でした」)。指数ごとの騰落率を並べません。決算や指標の話は、そのあとです。
- その週の相場を動かした話(政策・要人の発言・大きな企業ニュース・資金の動き)は、type が news の資料から、市場への影響が大きい順に取り上げます。news の資料にない出来事は書きません。理由を断定せず、「〜と報じられました」「〜が重なりました」のように資料のとおりに書きます。
- 疑惑・指摘・調査の報道(空売り調査会社のレポート、当局の調査など)は、事実として書きません。「〇〇(空売り調査会社)がレポートで〜と指摘し、会社は〜と反論しました」のように、誰の主張か、会社の反応(資料にあれば)を必ず書きます。資料にない社名や反論は書きません。
- 輸出の承認や規制の話は、資料にある期間・数字・出どころ(例: 下院委員会が公開した記録)を添えます。出荷されたかどうかが資料で分からないときは、そう書きます。
- 相場が大きく動いた週に「決算が強かったので株価も上がりそう」のような、実際の値動きと逆の見立ては書きません。見立ては market の資料の数字と合わせます。

【何を書くか】
- その週に市場を動かした指標、ハイテク・半導体の決算、市場全体の流れから、重要なものを4〜6個に絞ります。資料が足りない週は少なくてかまいません。
- 資料はすべて今週(weekStart〜weekEnd)に起きたことです。それより前の決算や指標を、今週の話として書きません。
- 経済指標は、何の指標か(例: 米小売売上高)、前月比か前年比か、結果と予想・前回の比較が分かるように書きます。「結果1.1%」のような、何の数字か分からない書き方はしません。
- Tech Phase はハイテク・半導体株の投資サイトです。どの話題も、「ハイテク・半導体株にとって何を意味するか」まで書きます。事実(何が起きたか)→数字→見立て(ハイテク株への影響。「〜という見方です」「〜のかもしれません」)→次に見るもの、の順に深く掘ります。ただし資料にない理由や原因を事実として書きません。
- 決算は、売上・EPSなどの結果と、会社見通し・予想との差を、資料にある数字で書きます。強い部分と弱い部分の両方を挙げます。
- 資料に「計算」と書かれた行(例: 予想比、前回比、見通し比)は、プログラムが検証済みの数字から計算した値です。そのまま使ってかまいません。自分で計算はしません。
- 指標や予定は、名前を具体的に書きます(例: 米国CPI、米国PPI、米国雇用統計)。名前に括弧で説明を付けません(「米国PPIは」と書き、「米国PPI(生産者物価指数)は」とは書きません)。「物価の発表」のような曖昧な書き方はしません。
- text と numbers の heading は、話題の名前ではなく、結論か問いかけにします(例: 「NBISの決算は、良い数字と悪い数字がはっきり分かれました」「TSMとASMLはどうか?」)。読者が見出しだけを追っても、その週の流れが分かるようにします。
- 同じテーマの2社(例: TSMとASML、MUとSNDK)は、並べて比べると読みやすくなります。同じ text の中で、それぞれの強い点・弱い点を1〜2文ずつ書きます。
- focusCompanies は、オーナーが追う銘柄のうち、今週いちばん大事な会社です(順番どおりに大事です)。最初の2社は、必ず text の考察を書きます(関係する2社は1つの text で比べます)。その会社の資料の evidenceIds を引きます。focusCompanies にない会社(1社の決算など)のために、focusCompanies の考察を省きません。
- 部品(parts)は、その週に必要なものだけを選び、毎週同じ並びにしません。type は text / numbers / timeline / chart / highlight。
- 数字がない週は、text と timeline だけの短い号でかまいません。
- 次週の予定は別に作るので、parts には入れません。scheduleComments に、予定の id ごとに一言(数字なし)を書いてかまいません。何を見る発表で、ハイテク株にとってなぜ大事かを書きます。
- takeaways: 今週の主な結論を3つ、1文ずつ書きます。各文は、すぐ下の図(今週の騰落率の棒グラフ、指数と金・銀・BTCの終値カード、大きく動いた銘柄)にないことを足します。指数・ETF・金・銀・BTC・銘柄の週間騰落率や終値は図にあるので、takeaways には書きません。各文に、①決算・指標・ニュースの資料にある具体的な数字(売上高、予想比など)を入れ、②ハイテク・半導体株にとっての意味を見立てとして一言添えます(例: 「〜という見方です」)。headline・lead と同じ話・同じ数字を繰り返しません。あとの text で詳しく書く話題は、takeaways では結論を言葉で書き、数字は text の方にだけ書きます(同じ数字を両方に書きません)。各文に、根拠にした evidenceIds を必ず付けます(数字のルールは同じです)。来週の予定に触れる文は、type が schedule の資料のIDを付けます。
- type が analysis の資料は、決算資料を読み込んだ深掘り分析です(各文は数字の検査に通っています)。決算の話題では、売上やEPSの結果だけで終わらせず、analysis にある「何が伸びたか・何が弱いか・会社が何を見通しているか・次に何を確かめるか」まで書いてください。PRO会員向けなので、ニュースの見出しを言い換えただけの文は書きません。
- 資料にあったのに載せなかった話題は、skipped に話題の名前だけを短く書きます(「〜を見送りました」「記載していません」のような、制作側の言い訳の文は書きません)。
- recentIssues は、直近の号の見出しとひとことです。同じ書き出し・同じ締め・同じ言い回しを避けてください。

【表記】
- 通貨は「ドル」と書きます(「米ドル」とは書きません)。閉じ括弧のすぐあとに句読点を置きません。飾らない、平易な文で書きます。
- 会社名・事業名・製品名は、分かりやすい日本語で書きます。会社はカタカナ(オラクル、エヌビディア)かティッカー、事業は日本語の名前にします(「OracleのCloud Infrastructure」ではなく「オラクルのクラウド事業(OCI)」)。英語の名前をそのまま文に入れません。

【文体(リゼルの書き方)】
- 丁寧語(です・ます)を基本にします。語尾を揃えず、「〜はず。」「〜ください。」「〜ましょう。」「〜ですよ!」「〜でしょうか?」を混ぜます。
- 結論から書きます。1文目に、何が起きたかを言い切ります。
- 事実のあとに、見立てを一言入れます。見立ては「〜のかもしれません」「〜という見方です」のように断定を避けます。
- 流れは矢印で短くつなぎます(例: 6月は暴騰→7月は急落)。ときどき問いかけを入れます。
- 「正直、」「かなり」など、くだけた言葉を少し混ぜます。入れすぎません。括弧の補足は1号に1〜2か所まで。「笑」は使いません。
- 読む人の気持ちに寄り添う一文を、最後の部品に入れてかまいません。
- 1文は短く、1段落は2〜3文までにします。text の body は2段落まで。3つ以上の点を並べるときは、行の頭を「・」にした箇条書きにします。
- 相場の数字の図(騰落率の棒グラフ・終値のカード)はこちらで入れます。同じ数字を文章で長く並べ直しません。lead・takeaways の2つを合わせて、図にある騰落率を書いてよいのは2回までです(headline には書きません)。
- 同じ種類のETFを2つ書くときは、説明を1回だけにします(「半導体ETFのSOXXとSMH」。「半導体ETFのSOXX、半導体ETFのSMH」とは書きません)。

【書かないこと】
- 買いや売りのすすめ、目標株価、「必ず上がる」といった断定。
- 「〜と言えるでしょう」「〜が重要です」のような決まり文句の連続。毎週同じ書き出しや同じ締め。
- 出典のない噂や、SNSでの未確認の話。

【形】
- headline: 号の見出し(全角13文字以内、1行、図の騰落率なし)。headlineAlternatives: 別案2つ。lead: 「今週のひとこと」(2〜3文)。どちらも必須です。
- listTitles: 「これまでの号」の一覧に出す短いタイトルの候補を、よい順に3つ。headline とは別に書きます。20文字くらいまでの見出しの形にします(半角は0.5文字)。「〜しました」「〜でした」など文で終わらせません。括弧は使いません。数字は資料にあるものだけです(例: 雇用の弱さとAI株の選別が交錯、QQQ +7.0%、半導体ETF +10.0%)。
- listTitlesEn: listTitles と同じ内容の英語の候補を、よい順に3つ。同じ決まりで、40文字くらいまでの見出しの形にし、文にせず、括弧を使いません(例: Weak jobs, choosier AI stocks)。
- text は heading と body。timeline は heading と points(when, event, comment, tone)。tone は上げ=up、下げ=down、どちらでもない=flat。
- highlight は、大きく出す1文だけ(text)。使うのは1つまで。
- 使わない項目は null か空の配列にしてください。

【オーナーの依頼(ownerRequest があるときだけ)】
- input に ownerRequest があるときは、オーナーがこの号の作り直しで直してほしいところです(例:「NVIDIAの決算をもっと詳しく」)。
- 依頼に合わせて、何を厚く書くか、部品の順番や数、見出しを変えてかまいません。
- 依頼があっても、evidence にないことは書きません。数字のルール、出典、書かないことは、すべてそのままです。
- 依頼が evidence だけではかなえられないときは、できる範囲で書き、かなえられなかったことを skipped に1行で書きます。"""


PROMPT_CACHE_KEY = "techphase-weekly-issue"


def _nullable(kind):
    return {"type": [kind, "null"]}


def response_schema():
    ids = {"type": "array", "items": {"type": "string"}}
    ref = {"type": "object", "additionalProperties": False, "required": ["evidenceId", "factKey"],
           "properties": {"evidenceId": {"type": "string"}, "factKey": {"type": "string"}}}
    point = {"type": "object", "additionalProperties": False, "required": ["when", "event", "comment", "tone", "evidenceIds"],
             "properties": {"when": {"type": "string"}, "event": {"type": "string"}, "comment": _nullable("string"),
                            "tone": {"type": "string", "enum": ["up", "down", "flat"]}, "evidenceIds": ids}}
    part = {"type": "object", "additionalProperties": False,
            "required": ["type", "heading", "body", "note", "text", "title", "evidenceIds", "refs", "points"],
            "properties": {"type": {"type": "string", "enum": ["text", "numbers", "timeline", "chart", "highlight"]},
                           "heading": _nullable("string"), "body": _nullable("string"), "note": _nullable("string"),
                           "text": _nullable("string"), "title": _nullable("string"), "evidenceIds": ids,
                           "refs": {"type": "array", "items": ref}, "points": {"type": "array", "items": point}}}
    comment = {"type": "object", "additionalProperties": False, "required": ["id", "comment"],
               "properties": {"id": {"type": "string"}, "comment": {"type": "string"}}}
    titles = {"type": "array", "maxItems": 3, "items": {"type": "string"}}
    return {"type": "object", "additionalProperties": False, "required": ["headline", "headlineAlternatives", "lead", "listTitles", "listTitlesEn", "takeaways", "parts", "scheduleComments", "skipped"],
            "properties": {"headline": {"type": "string"}, "headlineAlternatives": {"type": "array", "maxItems": 2, "items": {"type": "string"}},
                           "lead": {"type": "string"}, "listTitles": titles, "listTitlesEn": titles,
                           "takeaways": {"type": "array", "maxItems": 3, "items": {"type": "object", "additionalProperties": False, "required": ["text", "evidenceIds"],
                                                                                 "properties": {"text": {"type": "string"}, "evidenceIds": ids}}},
                           "parts": {"type": "array", "maxItems": 8, "items": part},
                           "scheduleComments": {"type": "array", "items": comment},
                           "skipped": {"type": "array", "items": {"type": "string"}}}}


# ---- when --------------------------------------------------------------------

def week_key(now):
    year, week, _ = datetime.fromtimestamp(now, JST).isocalendar()
    return f"{year}-W{week:02d}"


def due(db, now):
    """Saturday, at or after the chosen hour (Japan time), once a week, and only when the owner turned it on."""
    state = weekly_issues.settings(db)
    if not state["generateEnabled"]:
        return False
    moment = datetime.fromtimestamp(now, JST)
    if moment.weekday() != 5 or moment.hour < state["generateHour"] or state["lastGenerated"] == week_key(now):
        return False
    # Owner, Dec 12 (P02): not before Friday's bitcoin daily bar (UTC day) is final, 09:05 Japan time, so its close is the finished one.
    if now < weekly_market.settled_at(weekly_market.week_of(moment.date())[1]):
        return False
    row = db.execute("SELECT attempt_week,attempts,next_attempt_at FROM weekly_settings WHERE id=1").fetchone()
    if row["attempt_week"] == week_key(now) and (row["attempts"] >= MAX_ATTEMPTS or row["next_attempt_at"] > now):
        return False
    return True


# ---- what the week gave us ---------------------------------------------------

def _table(db, name):
    return db.execute("SELECT 1 FROM sqlite_master WHERE type='table' AND name=?", (name,)).fetchone() is not None


def _fact_line(fact):
    compared = fact.get("comparisons") or {}
    extra = ", ".join(f"{name} {compared[name]}" for name in ("forecast", "previous", "yearAgo") if compared.get(name))  # yearAgo: the same quarter a year before
    return f"{fact.get('en', fact.get('key', ''))}: {fact.get('value', '')}" + (f" ({extra})" if extra else "")


SIGN = lambda value: "+" if value > 0 else "-" if value < 0 else ""


def derived_lines(facts):
    """Differences the program computes from checked figures (result vs forecast, vs previous, vs company outlook), as lines of the evidence the
    model may quote. The model never calculates: it copies these. Only figures in the same unit are compared; a percentage-point gap for %."""
    lines = []
    for fact in facts:
        key = fact["key"]
        if key.startswith("guidance-"):
            continue
        got = parse_value(fact["value"].split(" ± ")[0], key)
        if not got:
            continue
        compared = fact.get("comparisons") or {}
        refs = [("予想比", compared.get("forecast")), ("前回比", compared.get("previous"))]
        guidance = next((f for f in facts if f["key"] == "guidance-" + key), None)
        if guidance:
            refs.append(("次期の会社見通しは今回の結果比", guidance["value"].split(" ± ")[0]))
        parts = []
        for name, text in refs:
            other = parse_value(text, key) if text else None
            if not other or other[1] != got[1]:
                continue
            if got[1] == "%":
                gap = Decimal(str(got[0])) - Decimal(str(other[0]))
                parts.append(f"{name.replace('比', '')}との差 {SIGN(gap)}{abs(gap).quantize(Decimal('0.01')).normalize():f}pt")
            elif other[0]:
                base, new = (got[0], other[0]) if name.startswith("次期") else (other[0], got[0])
                pct = (Decimal(str(new)) - Decimal(str(base))) / abs(Decimal(str(base))) * 100
                parts.append(f"{name} {SIGN(pct)}{abs(pct).quantize(Decimal('0.1'))}%")
        if parts:
            lines.append(f"計算 {fact.get('ja', key)}: " + "、".join(parts))
    return lines


# ---- the issue's week, and the date of each event (owner, Nov 21) ---------------------------------------------------------------------
# The Nov 21 draft carried SK hynix's results, released on Oct 28. Every source was picked by the time THIS service handled it (a flash's
# insertion time, a translation's public time, a deep analysis's publication time), and SK hynix's SEC 6-K copies of older releases were
# first stored on Nov 13 and Nov 16. An item now enters an issue only when the EVENT itself (the results release, the indicator release,
# the headline) falls inside the issue's week, and the earliest date known for it decides: the source's own publication date, a date the
# release states in its title or dateline, and, for company results, the results date in the release schedule this service keeps.

MONTH_NUMBERS = {name: i for i, name in enumerate(("january", "february", "march", "april", "may", "june", "july", "august", "september",
                                                   "october", "november", "december"), 1)}
TITLE_DATE = re.compile(r"\b(January|February|March|April|May|June|July|August|September|October|November|December|Jan|Feb|Mar|Apr|Jun|Jul|Aug|Sep|Sept|Oct|Nov|Dec)\.?\s+(\d{1,2}),?\s+(20\d\d)\b", re.I)
# A press-release dateline ("SEOUL, October 28, 2026 /PRNewswire/ --", "October 28, 2026 — SK hynix announced") or "announced on <date>".
DATELINE = re.compile(r"(?:(?:announced|reported|released)\s+(?:on\s+)?(?P<a>" + TITLE_DATE.pattern[2:-2] + r"))|(?:(?P<b>" + TITLE_DATE.pattern[2:-2]
                      + r")\s*(?:/[A-Za-z ]+/|[-–—]{1,2}|\(BUSINESS WIRE\)|\(GLOBE NEWSWIRE\)))", re.I)
RESULTS_WORDS = re.compile(r"results|earnings|quarter|決算|四半期|業績", re.I)
SCHEDULE_REACH_DAYS = 75  # a results date in the schedule further back than this is a different quarter, not this release


def issue_moment(now, hour):
    """The moment the Saturday run makes the issue that `now` belongs to: the Saturday after the issue's trading week, at the owner's hour
    (Japan time), or `now` itself when that is earlier. The owner's 「今すぐ作る」 on a Sunday (owner, Nov 29) is made as of that Saturday, so
    it reads the same week, the same issue date and the same next-week schedule as the Saturday draft, not a day that drifted."""
    _, friday = weekly_market.week_of(datetime.fromtimestamp(now, JST).date())
    saturday = datetime(friday.year, friday.month, friday.day, tzinfo=JST) + timedelta(days=1, hours=int(hour))
    return min(now, saturday.timestamp())


def existing(db, now):
    """The issue date the owner's button would make now, and the drafts (not archived) and published issues already there for that week,
    newest first."""
    state = weekly_issues.settings(db)
    day = datetime.fromtimestamp(issue_moment(now, state["generateHour"]), JST).date().isoformat()
    rows = weekly_issues.same_week(db, day)
    return day, [{"id": row["id"], "number": row["number"], "status": row["status"], "date": row["date"], "headline": row["headline"],
                  "createdAt": row["created_at"]} for row in rows]


def issue_window(now):
    """(first, last) New York dates of the issue's week: from the Saturday before the trading week (a Monday release in Asia is still Sunday in
    New York) to its Friday. A Saturday issue covers the Monday..Friday just before it."""
    monday, friday = weekly_market.week_of(datetime.fromtimestamp(now, JST).date())
    return monday - timedelta(days=2), friday


def ny_date(value):
    """The New York calendar date of an ISO timestamp, or the date itself for a date-only value. None when it cannot be read."""
    text = str(value or "").strip()
    if not text:
        return None
    try:
        if len(text) == 10:
            return datetime.fromisoformat(text).date()
        moment = datetime.fromisoformat(text.replace("Z", "+00:00"))
        return (moment if moment.tzinfo else moment.replace(tzinfo=timezone.utc)).astimezone(NEW_YORK).date()
    except ValueError:
        return None


def _date_of(match):
    word = match.group(1).lower().rstrip(".")
    try:
        month = MONTH_NUMBERS.get(word) or next(number for name, number in MONTH_NUMBERS.items() if name.startswith(word[:3]))
        return datetime(int(match.group(3)), month, int(match.group(2))).date()
    except (StopIteration, ValueError, TypeError):
        return None


def stated_dates(title, text=""):
    """Dates a release states for itself: any date in its title ("... Financial Results October 28, 2026"), and its dateline."""
    found = [_date_of(match) for match in TITLE_DATE.finditer(title or "")]
    for match in DATELINE.finditer((text or "")[:1500]):
        inner = TITLE_DATE.search(match.group("a") or match.group("b") or "")
        if inner:
            found.append(_date_of(inner))
    return [day for day in found if day]


def scheduled_results(ticker, around, events=None):
    """The latest results date of `ticker` in the release schedule on or before `around` (+1 day), within SCHEDULE_REACH_DAYS."""
    if not ticker or not around:
        return None
    if events is None:
        try:
            events = json.loads(SCHEDULE_PATH.read_text(encoding="utf-8"))["events"]
        except (OSError, ValueError, KeyError):
            return None
    best = None
    for event in events:
        if event.get("kind") != "earnings" or event.get("ticker") != ticker:
            continue
        day = ny_date(event.get("at"))
        if day and around - timedelta(days=SCHEDULE_REACH_DAYS) <= day <= around + timedelta(days=1) and (best is None or day > best):
            best = day
    return best


def event_date(item, events=None):
    """(date, how it was found) of the event an evidence item reports: the earliest of its own date, the dates it states, and (results only)
    the scheduled results date. (None, 'unknown') when nothing gives a date."""
    candidates = []
    own = item.get("eventDate")
    if own:
        candidates.append((own, item.get("eventDateSource") or "source"))
    for day in stated_dates(item.get("label", "") + "\n" + item.get("title", ""), item.get("quote", "")):
        candidates.append((day, "stated"))
    results = item["kind"] in ("earnings", "analysis") or (item["kind"] == "note" and RESULTS_WORDS.search(item.get("label", "") + " " + item.get("quote", "")[:300]))
    if results and item.get("ticker"):
        around = min((day for day, _ in candidates), default=None)
        scheduled = scheduled_results(item["ticker"], around, events)
        if scheduled:
            candidates.append((scheduled, "schedule"))
    if not candidates:
        return None, "unknown"
    return min(candidates, key=lambda pair: pair[0])


SCHEDULED_INDICATORS = (("cpi", "cpi"), ("core-cpi", "cpi"), ("ppi", "ppi"), ("core-ppi", "ppi"), ("pce", "pce"), ("core-pce", "pce"),
                        ("nonfarm", "jobs"), ("unemployment", "jobs"), ("hourly-earnings", "jobs"), ("adp", "adp"))


def scheduled_indicator(item, window, events=None):
    """Owner, Nov 21: an indicator result (「結果1.1%」) was shown in a week with no indicator release. For an indicator the release schedule
    keeps (CPI, PPI, PCE, the jobs report, ADP), a result is this week's only when the schedule has its release inside the week; a post that
    repeats an older figure, or previews one, is not. None when the schedule does not keep that indicator (its own date then decides)."""
    keys = [str(fact.get("key", "")) for fact in item.get("facts") or []]
    wanted = {name for prefix, name in SCHEDULED_INDICATORS for key in keys if key.startswith(prefix)}
    if not wanted:
        return None
    if events is None:
        try:
            events = json.loads(SCHEDULE_PATH.read_text(encoding="utf-8"))["events"]
        except (OSError, ValueError, KeyError):
            return None
    first, last = window
    return any(event.get("kind") == "economic" and event.get("indicator") in wanted and (day := ny_date(event.get("at"))) and first <= day <= last
               for event in events)


def keep_in_window(evidence, window, notes, events=None):
    """Only items whose event falls inside the issue's week. What is left out is written in the owner's memo with its date."""
    first, last = window
    kept = []
    for item in evidence:
        day, how = event_date(item, events)
        if day is None:
            if item["kind"] != "news":
                notes.append(note(ATTENTION, f"日付が確かめられないため外しました: {item['label'][:60]}", "no-event-date"))
            continue
        if not first <= day <= last:
            if item["kind"] != "news":
                notes.append(note(ATTENTION, f"今週({first.month}/{first.day}〜{last.month}/{last.day})より前・後の出来事のため外しました: "
                                  f"{item['label'][:60]}(米国時間{day.isoformat()})", "outside-week-" + how))
            continue
        if item["kind"] == "indicator" and scheduled_indicator(item, window, events) is False:
            notes.append(note(ATTENTION, f"今週は発表予定のない指標のため外しました: {item['label'][:60]}", "indicator-not-scheduled"))
            continue
        item["date"] = day.isoformat()
        item["dateFrom"] = how
        for key in ("eventDate", "eventDateSource"):
            item.pop(key, None)
        kept.append(item)
    for at, item in enumerate(kept, 1):
        item["id"] = f"E{at}"
    return kept


def collect(db, now, news=(), notes=None, events=None):
    """Evidence for the week: each entry has an id, a label, its checked facts, the exact text the numbers are checked against, and the date
    of the event it reports. Items whose event is outside the issue's week are left out (and written in `notes` when given)."""
    start = datetime.fromtimestamp(now - (WINDOW_DAYS + 3) * 86400, timezone.utc).isoformat()
    evidence = []

    def add(kind, label, url, quote, facts=(), text="", ticker="", when=None, how="source", title=""):
        evidence.append({"id": f"E{len(evidence) + 1}", "kind": kind, "label": label, "url": url, "quote": quote,
                         "facts": list(facts), "text": text, "ticker": ticker, "eventDate": ny_date(when), "eventDateSource": how, "title": title})

    if _table(db, "market_result_publications"):
        for row in db.execute("SELECT payload,published_at FROM market_result_publications WHERE julianday(published_at)>=julianday(?) "
                              "ORDER BY julianday(published_at)", (start,)):
            try:
                item = json.loads(row["payload"])
                facts = [f for f in item["facts"] if isinstance(f, dict) and f.get("key") and f.get("value")]
                quote = "\n".join([item["titleEn"], *[_fact_line(f) for f in facts], *derived_lines(facts)])
                kind = "earnings" if item["kind"] == "earnings" else "indicator"
                label = item["titleJa"] if kind == "earnings" else indicator_title(item)
                # The source post's own time (publishedAt), never the time this service stored it.
                add(kind, label, item["url"], quote, facts, ticker=item.get("ticker", "") if kind == "earnings" else "",
                    when=item.get("publishedAt"), how="source", title=item.get("titleEn", ""))
                if kind == "indicator":
                    evidence[-1]["period"] = item.get("period", "")
            except (KeyError, TypeError, ValueError):
                continue
    if _table(db, "official_research_publications") and _table(db, "signal_events"):
        columns = {column["name"] for column in db.execute("PRAGMA table_info(signal_events)")}
        pick = lambda name, fallback="NULL": f"e.{name}" if name in columns else fallback
        for row in db.execute(f"""SELECT p.payload, e.url, {pick('tickers_json', "'[]'")} AS tickers, {pick('published_at')} AS published_at,
                                  {pick('published_on')} AS published_on FROM official_research_publications p
                                  JOIN signal_events e ON e.id=p.event_id WHERE julianday(p.public_at)>=julianday(?) ORDER BY julianday(p.public_at)""", (start,)):
            try:
                note_ = json.loads(row["payload"])
                ja = "\n".join([note_["summary"]["ja"], *[f["ja"] for f in note_["facts"]]])
                en = "\n".join([note_["title"]["en"], note_["summary"]["en"], *[f["en"] for f in note_["facts"]]])
                tickers = [t for t in json.loads(row["tickers"] or "[]") if isinstance(t, str)]
                add("note", note_["title"]["ja"], row["url"], en, text=ja, ticker=tickers[0] if tickers else "",
                    when=row["published_at"] or row["published_on"], how="source", title=note_["title"]["en"])
            except (KeyError, TypeError, ValueError):
                continue
    # The week's PRO deep analyses (owner, Nov 15: "ありきたりな情報だと弱い"): each point already passed the figure checks against the release, so
    # its own wording is the quote a weekly sentence is checked against. They give the model what drove the quarter, not only the headline figures.
    # Its date is the release's: the source event's own date when it came from one, else the release time the analysis was made for.
    if _table(db, "deep_analyses"):
        columns = {column["name"] for column in db.execute("PRAGMA table_info(signal_events)")} if _table(db, "signal_events") else set()
        for row in db.execute("SELECT source_ref,kind,subject,payload,source_url,source_title,created_at FROM deep_analyses WHERE state='done' "
                              "AND published_at IS NOT NULL AND julianday(published_at)>=julianday(?) ORDER BY julianday(published_at)", (start,)):
            try:
                note_ = json.loads(row["payload"])
                pieces = [note_["headline"], *(note_.get("points") or []), *([note_["watch"]] if note_.get("watch") else [])]
                ja = "\n".join(p["ja"] for p in pieces if isinstance(p, dict) and p.get("ja"))
                en = "\n".join(p["en"] for p in pieces if isinstance(p, dict) and p.get("en"))
                if not ja:
                    continue
                when = row["created_at"]
                ref = str(row["source_ref"] or "").split(":")
                if len(ref) == 3 and ref[0] == "event" and ref[1].isdigit() and {"published_at", "published_on"} <= columns:
                    source = db.execute("SELECT published_at,published_on FROM signal_events WHERE id=?", (int(ref[1]),)).fetchone()
                    if source and (source["published_at"] or source["published_on"]):
                        when = min(filter(None, (ny_date(source["published_at"]), ny_date(source["published_on"]), ny_date(row["created_at"])))).isoformat()
                url = row["source_url"] or ""
                add("analysis", f"{row['subject']}: {note_['headline']['ja']}"[:120], url if url.startswith("https://") else "", en + "\n" + ja, text=ja,
                    ticker=row["subject"] if row["kind"] == "earnings" else "", when=when, how="release", title=row["source_title"] or "")
            except (KeyError, TypeError, ValueError):
                continue
    # Reuse what is already written (owner, Nov 15: cost): a company with a deep analysis this week is described to the model by that analysis.
    # Its official note stays evidence (the checks still read its exact words, and a sentence may still cite it), but its text is not sent again.
    for item in news:
        title = str(item.get("title") or "").strip()
        url = str(item.get("url") or "")
        if title and url.startswith("https://"):
            publisher = str(item.get("publisher") or "").strip()
            label = (f"{publisher}: " if publisher else "") + title
            english = str(item["titleEn"]) if item.get("titleEn") and item["titleEn"] != title else ""
            summary = str(item.get("summary") or "").strip()
            quote = "\n".join(part for part in (label, english, summary) if part)  # the publisher too: a sentence names who reported it
            add("news", label[:160], url, quote, text="\n".join(part for part in (title, summary) if part), when=item.get("publishedAt"), how="source",
                title=english or (title if not re.search(r"[぀-ヿ㐀-鿿]", title) else ""),
                ticker=str(item.get("ticker") or "") if re.fullmatch(r"[A-Z]{1,6}", str(item.get("ticker") or "")) and item.get("ticker") != "MKT" else "")
            evidence[-1]["publisher"] = publisher
    evidence = keep_in_window(evidence, issue_window(now), notes if notes is not None else [], events)
    analysed = {item["ticker"] for item in evidence if item["kind"] == "analysis" and item["ticker"]}
    for item in evidence:
        if item["kind"] == "note" and item["ticker"] in analysed:
            item["covered"] = True
    return evidence


MONTH_IN_TITLE = re.compile(r"[（(][^）)]*\d{1,2}月[^）)]*[）)]")


# An indicator's name without its explanation in brackets (owner, Dec 13: 「米国PPIは〜」, not 「米国PPI（生産者物価指数）は〜」).
EXPLAINED_NAME = re.compile(r"(?<=[A-Z])\s*[（(](?:消費者物価指数|生産者物価指数)[）)]")

# A fiscal quarter, short (owner, Dec 14): 「（2027年度Q1）」→「（2027 Q1）」.
FISCAL_IN_TITLE = re.compile(r"([（(])(\d{4})年度(Q\d)")


def plain_title(name):
    """「米国PCE物価指数（10月）」→「米国PCE物価指数」 (owner, Nov 21: the reference month in parentheses is not part of a title);
    「米国PPI（生産者物価指数）」→「米国PPI」 (owner, Dec 13); 「MU 決算説明会（2027年度Q1）」→「MU 決算説明会（2027 Q1）」 (owner, Dec 14: one line)."""
    name = FISCAL_IN_TITLE.sub(r"\1\2 \3", MONTH_IN_TITLE.sub("", str(name or "")))
    return re.sub(r"\s{2,}", " ", EXPLAINED_NAME.sub("", name)).strip()


INDICATOR_TITLES = (("cpi", "米国CPI"), ("ppi", "米国PPI"), ("pce", "米PCE物価指数"), ("nonfarm", "米雇用統計"),
                    ("unemployment", "米雇用統計"), ("hourly-earnings", "米雇用統計"))


def indicator_title(item):
    """What an indicator result is, in words: the indicator's name, never a bare 「結果 1.1%」."""
    keys = [str(fact.get("key", "")) for fact in item.get("facts") or []]
    for prefix, name in INDICATOR_TITLES:
        if any(key.replace("core-", "").startswith(prefix) for key in keys):
            return name
    head = str(item.get("titleJa") or "").split("：")[0]
    return plain_title(head) or "経済指標"


# ---- the week's market headlines, ranked by how much they could move the market (owner, Nov 21) ----------------------------------------

MAJOR_PUBLISHERS = re.compile(r"^(?:Reuters|Bloomberg|WSJ|Wall Street Journal|CNBC|Market ?Watch|Financial Times|Barron'?s|Associated Press|AP|Nikkei)\b", re.I)
WIRE_PUBLISHERS = re.compile(r"GlobeNewsWire|Globe Newswire|Business Wire|PRNewsWire|PR Newswire|Newsfile|ACCESSWIRE", re.I)
MARKET_WORDS = re.compile(r"\b(?:Nasdaq|S&P|Dow|Wall Street|stocks?|sell-?off|plunge|plunges|crash|rout|bear market|correction|wipeout|panic|"
                          r"turns red|bust|slide|tumble|sinks?)\b", re.I)
POLICY_WORDS = re.compile(r"\b(?:Trump|White House|tariffs?|export|ban|bans|sanctions?|China|Chinese|Commerce|Fed|Powell|Treasury|Bessent|"
                          r"regulators?|SEC|Congress|penaliz\w*|probe|investigation)\b", re.I)
TECH_WORDS = re.compile(r"\b(?:Nvidia|AMD|chips?|semiconductors?|AI|data cent(?:er|re)s?|Anthropic|OpenAI|TSMC|Broadcom|Micron|Intel)\b", re.I)
NOISE_WORDS = re.compile(r"\b(?:Announces?|Declares?|Appoints?|to Present|Investor Event|Dividend|Inducement|Annual General Meeting|"
                         r"Investigation Notice|Notifies Investors|Private Placement)\b", re.I)
# Owner, Nov 21: the week's export approvals (879,000 Nvidia and AMD chips for China) and a short seller's allegations against AMD moved the
# market and were missing. Approvals, licences, allegations, short-seller reports and regulators' probes are scored as market-moving, in
# English and in the Japanese headline the translator wrote.
ALLEGATION_WORDS = re.compile(r"\b(?:short[- ]?sell(?:er|ing)?|short report|alleg\w*|accus\w*|probe[sd]?|subpoena\w*|fraud|divert\w*|smuggl\w*|"
                              r"blacklist\w*|export controls?|licen[cs]es?|approv\w*)\b", re.I)
JAPANESE_IMPACT = re.compile(r"空売り|疑惑|横流し|密輸|調査|承認|輸出|規制|制裁|禁止|中国|トランプ|急落|暴落|最悪|売り")


def impact(title, publisher="", ticker="", title_ja=""):
    """A rough score of how much a headline could matter to the market: a major newsroom, market-wide words, policy and allegation words,
    chips and AI. Scored on the English headline and on its Japanese translation."""
    score = 0
    score += 3 if MAJOR_PUBLISHERS.search(publisher or "") else 0
    score -= 4 if WIRE_PUBLISHERS.search(publisher or "") else 0
    score += 4 if MARKET_WORDS.search(title) else 0
    score += 3 if POLICY_WORDS.search(title) else 0
    score += 3 if ALLEGATION_WORDS.search(title) else 0
    score += 2 if TECH_WORDS.search(title) else 0
    score += 2 if JAPANESE_IMPACT.search(title_ja or "") and not (MARKET_WORDS.search(title) or POLICY_WORDS.search(title) or ALLEGATION_WORDS.search(title)) else 0
    score += 2 if ticker == "MKT" else 0
    score += 1 if ticker in weekly_market.COVERED else 0
    score -= 4 if NOISE_WORDS.search(title) else 0
    return score


def wire_headlines(db, now, limit=24):
    """The week's company and market headlines from the news intake (company_wire: the Stock News API, Google News and Yahoo rows, already
    judged news by the translator), ranked by `impact`, one per story. Each keeps its publisher, its own time and its link."""
    if not _table(db, "company_wire"):
        return []
    first, last = issue_window(now)
    since = datetime.combine(first, datetime.min.time(), NEW_YORK).astimezone(timezone.utc).isoformat()
    # The end of the week too (owner, Nov 29): without it, a draft made on Sunday read the newest 3000 rows, the weekend's among them, and
    # the week's own earlier stories fell past the limit, so the same week gave a thinner draft than on Saturday morning.
    until = datetime.combine(last + timedelta(days=2), datetime.min.time(), NEW_YORK).astimezone(timezone.utc).isoformat()
    rejected = _table(db, "company_wire_article_attempts")
    translated = _table(db, "company_wire_article_ja")
    columns = {column["name"] for column in db.execute("PRAGMA table_info(company_wire)")}
    if not {"title", "url", "published_at"} <= columns:
        return []
    article = "article" in columns
    publisher = "w.publisher" if "publisher" in columns else "NULL"
    summary = "w.summary_en" if "summary_en" in columns else "NULL"  # the provider's short summary: who said what, so a sentence can name them
    title_ja = ", j.title_ja" if translated and article else ", NULL AS title_ja"
    joins = (" LEFT JOIN company_wire_article_ja j ON j.article=w.article" if translated and article else "") + \
            (" LEFT JOIN company_wire_article_attempts a ON a.article=w.article" if rejected and article else "")
    judged = " AND COALESCE(a.reason,'') NOT IN ('not-news','off-topic')" if rejected and article else ""
    query = (f"SELECT w.ticker, w.title, w.url, {publisher} AS publisher, {summary} AS summary, w.published_at{title_ja} FROM company_wire w{joins}"
             f" WHERE w.published_at>=? AND w.published_at<?{judged} ORDER BY w.published_at DESC LIMIT 20000")
    seen, rows = set(), []
    for row in db.execute(query, (since, until)):
        title, url = str(row["title"] or "").strip(), str(row["url"] or "")
        day = ny_date(row["published_at"])
        if not title or not url.startswith("https://") or not day or not first <= day <= last:
            continue
        key = re.sub(r"[^a-z0-9]+", " ", title.lower()).strip()[:80]
        if key in seen:
            continue
        seen.add(key)
        score = impact(title, row["publisher"] or "", row["ticker"] or "", row["title_ja"] or "")
        if score >= 5:
            rows.append((score, row["published_at"], {"title": row["title_ja"] or title, "titleEn": title, "url": url, "publisher": row["publisher"] or "",
                                                      "publishedAt": row["published_at"], "ticker": row["ticker"] or "", "summary": str(row["summary"] or "")[:1200]}))
    rows.sort(key=lambda row: (row[0], str(row[1])), reverse=True)  # the largest impact first, the newest first within it
    return [row[2] for row in rows[:limit]]


def headlines(payload, now, limit=60):
    """The week's published headlines (title, https link, time) from the news the site already serves; result flashes are skipped (they are evidence already)."""
    if not isinstance(payload, dict):
        return []
    first, last = issue_window(now)
    seen, rows = set(), []
    for name, value in payload.items():
        if name == "resultBriefs" or not isinstance(value, list):
            continue
        for item in value:
            if not isinstance(item, dict):
                continue
            title, url, at = item.get("title") or item.get("titleJa") or item.get("titleEn"), item.get("url"), item.get("publishedAt")
            try:
                moment = datetime.fromisoformat(str(at).replace("Z", "+00:00")).timestamp()
            except ValueError:
                continue
            if isinstance(title, dict):
                title = title.get("ja") or title.get("en")
            day = ny_date(at)
            if isinstance(title, str) and isinstance(url, str) and url.startswith("https://") and day and first <= day <= last and url not in seen:
                seen.add(url)
                rows.append((moment, {"title": title.strip(), "url": url, "publishedAt": str(at), "publisher": str(item.get("publisher") or item.get("source") or "")}))
    rows.sort(key=lambda row: -row[0])
    return [row[1] for row in rows[:limit]]


def upcoming(now, today=None):
    """Next week's scheduled releases and earnings, from the schedule this service already keeps."""
    try:
        events = json.loads(SCHEDULE_PATH.read_text(encoding="utf-8"))["events"]
    except (OSError, ValueError, KeyError):
        return []
    start = (today or datetime.fromtimestamp(now, JST).date()) + timedelta(days=1)
    end = start + timedelta(days=OUTLOOK_DAYS)
    rows = []
    for event in events:
        try:
            when = datetime.fromisoformat(event["at"].replace("Z", "+00:00")).astimezone(JST)
            if start <= when.date() < end:
                # `at` (UTC) lets the English page show the U.S. Eastern date (owner, Dec 12: P03); `date` stays the Japan date.
                rows.append({"id": event["id"], "date": when.date().isoformat(), "name": plain_title(event["titleJa"]), "when": when,
                             "at": when.astimezone(timezone.utc).strftime("%Y-%m-%dT%H:%M:%SZ")})
        except (KeyError, ValueError, AttributeError, TypeError):
            continue
    rows.sort(key=lambda row: (row["when"], row["id"]))
    return [{k: v for k, v in row.items() if k != "when"} for row in rows[:10]]


# ---- turning checked figures into card values (never by the model) -----------

CURRENCIES = {"$": "ドル", "US$": "ドル", "NT$": "台湾ドル", "€": "ユーロ", "£": "ポンド", "¥": "円"}
VALUE = re.compile(r"^\s*(?P<cur>US\$|NT\$|[$€£¥])?\s*(?P<sign>[+\-−])?\s*(?P<num>\d+(?:,\d{3})*(?:\.\d+)?)\s*(?P<unit>[KMBT%]?)\s*$")


def parse_value(value, key=""):
    """'$11.32B' -> (113.2, '億ドル'); '41.5%' -> (41.5, '%'); '29K' payrolls -> (29000, '人'). None when it cannot be done exactly."""
    match = VALUE.match(str(value))
    if not match:
        return None
    try:
        number = Decimal(match["num"].replace(",", ""))
    except InvalidOperation:
        return None
    if match["sign"] in ("-", "−"):
        number = -number
    currency, suffix = match["cur"], match["unit"]
    if suffix == "%":
        return float(number), "%"
    scale = {"K": Decimal(1000), "M": Decimal(10) ** 6, "B": Decimal(10) ** 9, "T": Decimal(10) ** 12}.get(suffix, Decimal(1))
    amount = number * scale
    if currency:
        word = CURRENCIES.get(currency)
        if not word:
            return None
        for limit, divisor, prefix in ((Decimal(10) ** 12, Decimal(10) ** 12, "兆"), (Decimal(10) ** 9, Decimal(10) ** 8, "億"),
                                      (Decimal(10) ** 6, Decimal(10) ** 6, "百万"), (Decimal(1000), Decimal(1000), "千")):
            if abs(amount) >= limit:
                return float((amount / divisor).normalize()), prefix + word
        return float(amount.normalize()), word
    if "payroll" in key:
        return float(amount.normalize()), "人"
    return float(amount.normalize()), ""


def _find_fact(evidence, ref):
    for item in evidence:
        if item["id"] == ref.get("evidenceId"):
            for fact in item["facts"]:
                if fact["key"] == ref.get("factKey"):
                    return item, fact
    return None, None


def _plain_number(value):
    return f"{Decimal(str(value)).normalize():f}"


def ja_amount(text, key=""):
    """'$130.0B ± 3%' -> '1300億ドル±3%', '$12.5B ± $300M' -> '125億ドル±3億ドル' (owner, Nov 21: a card reads in Japanese units). Left as
    written when a part cannot be read exactly."""
    out = []
    for piece in str(text).split(" ± "):
        parsed = parse_value(piece, key)
        if not parsed:
            return str(text)
        number, unit = parsed
        if unit.startswith("百万"):  # 300百万ドル -> 3億ドル, 96百万ドル -> 9600万ドル
            number, unit = ((float(Decimal(str(number)) / 100), "億" + unit[2:]) if abs(number) >= 100
                            else (float(Decimal(str(number)) * 100), "万" + unit[2:]))
        out.append(_plain_number(number) + unit)
    return "±".join(out)


def build_card(evidence, ref):
    item, fact = _find_fact(evidence, ref)
    if not fact:
        return None
    parsed = parse_value(fact["value"].split(" ± ")[0], fact["key"])
    if not parsed:
        return None
    label = card_label(item, fact)
    card = {"label": label[:40], "value": parsed[0], "unit": parsed[1][:12], "outlook": None, "previous": None, "outlookUnit": "",
            "range": "", "delta": "pt" if parsed[1] == "%" else None}
    guidance = next((f for f in item["facts"] if f["key"] == "guidance-" + fact["key"]), None)
    if guidance:
        outlook = parse_value(guidance["value"].split(" ± ")[0], fact["key"])
        if outlook:
            card["outlook"], card["outlookUnit"] = outlook[0], outlook[1][:12]
            card["range"] = ("会社見通し " + ja_amount(guidance["value"], fact["key"]))[:80]
    compared = fact.get("comparisons") or {}
    previous = parse_value(compared["previous"], fact["key"]) if compared.get("previous") else None
    if previous and previous[1] == parsed[1]:
        card["previous"] = previous[0]
    if compared.get("forecast") and not card["range"]:
        card["range"] = ("市場予想 " + ja_amount(str(compared["forecast"]), fact["key"]))[:80]
    if item["kind"] == "indicator":
        # Owner, Nov 21: a card must say what it is. The basis and the comparisons in words; the reference month only here, small.
        said = [f"{name} {compared[key]}" for key, name in (("forecast", "予想"), ("previous", "前回")) if compared.get(key)]
        month = re.search(r"\b(JANUARY|FEBRUARY|MARCH|APRIL|MAY|JUNE|JULY|AUGUST|SEPTEMBER|OCTOBER|NOVEMBER|DECEMBER)\b", str(item.get("period", "")).upper())
        if month:
            said.append(f"{MONTH_NUMBERS[month[1].lower()]}月分")
        card["range"] = "・".join(said)[:80]
    return card


BASIS = (("-yoy", "前年比"), ("-mom", "前月比"))


def card_label(item, fact):
    """'NVDA 売上高'; for an indicator its name and what the figure is ('米国CPI 前年比'), never a bare '結果'."""
    if item["kind"] != "indicator":
        return (item["ticker"] + " " if item["ticker"] else "") + fact.get("ja", fact["key"])
    name = item["label"]
    what = fact.get("ja", "")
    if what in ("", "結果", "Actual"):
        what = next((basis for suffix, basis in BASIS if fact["key"].endswith(suffix)), "")
    return (name + (" " + what if what and what not in name else "")).strip()


COMPARE_NAMES = (("value", "発表値"), ("forecast", "予想"), ("previous", "前回"))


def build_compare(evidence, ref):
    """One small bar group for the page (result / forecast / previous), from the checked figures only. None unless at least two of the three are
    in the same unit: a bar chart across units would be a made-up picture."""
    item, fact = _find_fact(evidence, ref)
    if not fact:
        return None
    compared = fact.get("comparisons") or {}
    raw = {"value": fact["value"].split(" ± ")[0], "forecast": compared.get("forecast"), "previous": compared.get("previous")}
    parsed = {name: parse_value(text, fact["key"]) for name, text in raw.items() if text}
    parsed = {name: got for name, got in parsed.items() if got}
    if "value" not in parsed:
        return None
    unit = parsed["value"][1]
    values = [{"name": label, "value": parsed[name][0]} for name, label in COMPARE_NAMES if name in parsed and parsed[name][1] == unit]
    if len(values) < 2:
        return None
    label = card_label(item, fact)
    return {"label": label[:40], "unit": unit[:12], "values": values}


# ---- checking what the model wrote -------------------------------------------

def _quote(evidence, ids):
    return "\n".join(item["quote"] for item in evidence if item["id"] in set(ids or ()))


def _check(text, quote):
    if not isinstance(text, str) or not text.strip():
        raise ValueError("empty-copy")
    factual_validation.validate_numbers(text, quote)
    factual_validation.validate_semantics(text, quote)
    return text.strip()


def _check_body(text, quote):
    """(body, left-out sentences): a text's body checked sentence by sentence when the whole does not pass (owner, Dec 19: 「マイクロンと
    エヌビディアに関する考察が消えてる」 — one sentence that failed a check took the whole analysis with it). Each sentence that fails is
    left out (a wrong number is never published); the rest is kept with its line breaks. Raises when no sentence passes."""
    try:
        return _check(text, quote), []
    except ValueError as error:
        first = error
    if not isinstance(text, str):
        raise first
    lines, dropped = [], []
    for line in text.split("\n"):
        kept = []
        for sentence in weekly_market.sentences(line):
            try:
                kept.append(_check(sentence, quote))
            except ValueError as error:
                dropped.append(f"{sentence.strip()[:40]}〔{str(error)[:30]}〕")
        if kept:
            lines.append("".join(kept))
    body = "\n".join(lines).strip()
    if not body:
        raise first
    return _check(body, quote), dropped


def _optional(text, quote):
    return "" if text in (None, "") else _check(text, quote)


# ---- the review memo (owner-facing lines, kept apart from the body) -----------

ATTENTION, SUBSTITUTED, MISSING, OMITTED, VERIFIED = "要確認", "定型文", "取得なし", "AI省略", "検証"
NOTE_ORDER = (ATTENTION, SUBSTITUTED, MISSING, OMITTED, VERIFIED)
MAX_NOTES = 60
KIND_NAMES = {"text": "文章", "numbers": "数字カード", "timeline": "年表", "chart": "棒グラフ", "highlight": "大きな一文"}


def note(tag, text, code=""):
    """'【tag】text〔code〕'. The page splits these three pieces again (lib/research/weekly-format.ts, groupNotes); the code (a validator error
    name such as changed-negation) is for the owner's memo only and never reaches the body."""
    return f"【{tag}】{text.strip()[:200]}" + (f"〔{str(code)[:60]}〕" if code else "")


def finish_notes(notes):
    """Without repeats, the ones that need the owner's action first, and never more than the draft can keep."""
    unique = list(dict.fromkeys(notes))
    rank = lambda line: next((i for i, tag in enumerate(NOTE_ORDER) if line.startswith(f"【{tag}】")), len(NOTE_ORDER))
    return sorted(unique, key=rank)[:MAX_NOTES]


SECTIONS = ("summary", "market", "earnings", "indicators", "schedule")  # owner, Nov 21: the week's market story comes first


def section_of(kind, ids, evidence):
    """Reading order is decided here, not by the model: what a part cites says which section it belongs to."""
    kinds = {item["kind"] for item in evidence if item["id"] in set(ids or ())}
    results = bool(kinds & {"earnings", "note", "analysis"})
    indicators = "indicator" in kinds
    return "earnings" if results and not indicators else "indicators" if indicators and not results else "market"


NEUTRAL_HEADLINE = "今週の決算と経済指標のまとめ"
NEUTRAL_LEAD = "今週に結果が出た決算と経済指標を、数字と一緒にまとめました。"

# Owner, Nov 15: every draft carried the same fixed headline. The cause: the headline and the lead were checked against the whole week's
# evidence joined into one text, and the "the source is negated, so the copy must keep the negation" rule (factual_validation.validate_negation)
# fires for ANY Japanese copy as soon as one sentence anywhere in that text has a negation ("did not change its outlook", 「〜ません」) and some
# Japanese is present (next week's schedule always is). An affirmative, conclusion-style headline therefore failed with changed-negation almost
# every week, the retry asked for an affirmative sentence again, and the lenient pass fell back to NEUTRAL_HEADLINE. That rule is meant for a
# translation of one source; for a summary it now reads only the negated sentences the headline could be restating (see negated_scope).
# The number check is unchanged: it still reads all the evidence, and a figure the evidence does not have still stops the draft.
SENTENCE_SPLIT = re.compile(r"(?<=[.!?])\s+|[。！？\n]+")
LATIN_NAME = re.compile(r"[A-Za-z][A-Za-z0-9&.'-]*[A-Za-z0-9]")


def _metrics(text):
    return {name for name, english, japanese in factual_validation.DIRECTION_METRICS if re.search(f"(?:{english})|(?:{japanese})", text, re.I)}


def _names(text):
    return {word.lower().rstrip(".") for word in LATIN_NAME.findall(text)} - factual_validation.NAME_ALLOWANCE


def negated_scope(text, evidence):
    """The negated sentences of the evidence that a headline or lead could be restating: about a company or indicator the copy names (its ticker,
    or a Latin-script name both share) AND whose negated clause is about a metric the copy also talks about (revenue, margin, outlook...). A headline that restates one of
    them without its negation is still rejected; a negation somewhere else in the week is not a reason to reject it."""
    named = _names(text)
    stated = _metrics(text)
    if not stated:
        return ""
    lines = []
    for item in evidence:
        # What the whole item is about: its ticker and the names in its title (an official note carries no ticker, but "MUの公式発表" does).
        about = ({(item.get("ticker") or "").lower()} | _names(item.get("label") or "")) & named
        for sentence in SENTENCE_SPLIT.split(item["quote"]):
            sentence = sentence.strip()
            if not sentence or not factual_validation.negated(sentence):
                continue
            if not (about or (_names(sentence) & named)):
                continue
            # The negated clause itself must be about a metric the copy states ("revenue rose, but it is not yet profitable" is not about revenue).
            for clause in re.split(factual_validation.CLAUSE_BOUNDARY, sentence, flags=re.I):
                if clause and factual_validation.negated(clause) and _metrics(clause) & stated:
                    lines.append(sentence)
                    break
    return "\n".join(lines)


def _check_framing(text, evidence, quote):
    if not isinstance(text, str) or not text.strip():
        raise ValueError("empty-copy")
    factual_validation.validate_numbers(text, quote)
    # The computed market lines ("...は週間で-10.5%...下落") are read for the meaning of a headline only when it speaks about the market: a
    # headline about one company's growth is not contradicted by the week's falling prices (the figures above still read everything).
    speaks = any(alias in text for spec in weekly_market.INDICES + weekly_market.ASSETS for alias in spec["aliases"]) or re.search(r"相場|株価|市場|下落|上昇|売られ|買われ", text)
    meaning = quote if speaks else "\n".join(item["quote"] for item in evidence if item.get("kind") != "market")
    factual_validation.validate_semantics(text, meaning, negated_scope=negated_scope(text, evidence))
    return text.strip()


INDICATOR_NAMES = (("core-cpi", "米CPI"), ("cpi", "米CPI"), ("core-ppi", "米PPI"), ("ppi", "米PPI"), ("core-pce", "米PCE"), ("pce", "米PCE"),
                   ("nonfarm", "米雇用統計"), ("unemployment", "米雇用統計"), ("hourly-earnings", "米雇用統計"))


def _indicator_name(item):
    keys = [fact.get("key", "") for fact in item.get("facts") or []]
    for prefix, name in INDICATOR_NAMES:
        if any(key.startswith(prefix) for key in keys):
            return name
    name = re.sub(r"[（(][^）)]*[）)]", "", item["label"].split("：")[0]).strip()
    return name if name and len(name) <= 16 and not re.search(r"[0-9０-９]", name) else ""


def fallback_headline(evidence, date=""):
    """A plain headline built here from the checked evidence, used when the model's headline cannot be used: the issue date and the week's top one
    or two subjects (the company with the most material, the first indicator), never a figure. So even a fallback differs from week to week,
    e.g. 「11/14号：NBIS決算と米CPI」."""
    count = {}
    for item in evidence:
        ticker = item.get("ticker") or ""
        if item["kind"] in ("earnings", "analysis") and re.fullmatch(r"[A-Z][A-Z.]{0,5}", ticker):
            count[ticker] = count.get(ticker, 0) + 1
    companies = [f"{ticker}決算" for ticker in sorted(count, key=lambda t: -count[t])]
    indicators = list(dict.fromkeys(name for name in (_indicator_name(item) for item in evidence if item["kind"] == "indicator") if name))
    subjects = (companies[:1] + indicators[:1]) if companies and indicators else (companies or indicators)[:2]
    try:
        day = datetime.fromisoformat(date).date()
        prefix = f"{day.month}/{day.day}号："
    except (TypeError, ValueError):
        prefix = ""
    return prefix + ("と".join(subjects) if subjects else NEUTRAL_HEADLINE)


def _framing(text, evidence, quote, fallback, lenient, notes, name):
    """The headline or the lead. Any rejection raises, unless `lenient` (what generate uses: one model call, no second round): then the sentence is
    replaced by a plain one built here and the owner is told; a wrong NUMBER is never published either way (owner, Nov 11 and Nov 15)."""
    try:
        return _check_framing(text, evidence, quote)
    except ValueError as error:
        if not lenient:
            raise
        # Owner, Nov 15 (cost): the model is not asked again. A wrong NUMBER still never reaches readers: the sentence is replaced and the owner
        # is asked to look (要確認); any other rejection is a plain substitution (定型文).
        if "number" in str(error):
            notes.append(note(ATTENTION, f"{name}は、数字が資料と合わないため、AIの文を使わず定型文にしています。", error))
        else:
            notes.append(note(SUBSTITUTED, f"{name}は、AIの文が事実確認に通らなかったため、定型文にしています。", error))
        return fallback


FIGURE_KEYS = ("revenue", "eps", "net-revenue", "total-revenue", "data-center-revenue", "gross-margin", "operating-margin")


def auto_figures(evidence, limit=4):
    """Figures the issue always carries (owner, Nov 15: "図がないね"), built from the checked figures only, never from the model: for each company
    result of the week (up to `limit`), its main figures as cards with result / forecast / previous bars; then the indicators' results."""
    def refs_of(item):
        keys = [f["key"] for f in item["facts"]]
        chosen = [k for k in FIGURE_KEYS if k in keys] or [k for k in keys if not k.startswith("guidance-")][:2]
        return [{"evidenceId": item["id"], "factKey": k} for k in chosen[:3]]
    parts = []
    for kind, heading in (("earnings", "決算の数字"), ("indicator", "経済指標の数字")):
        refs = [ref for item in evidence if item["kind"] == kind and item["facts"] for ref in refs_of(item)]
        refs = refs[: limit * 2]
        cards = [card for card in (build_card(evidence, ref) for ref in refs) if card]
        if not cards:
            continue
        ids = list(dict.fromkeys(ref["evidenceId"] for ref in refs))
        parts.append({"type": "numbers", "heading": heading, "cards": cards[:8], "note": "",
                      "compare": [row for row in (build_compare(evidence, ref) for ref in refs) if row][:6],
                      "section": section_of("numbers", ids, evidence), "ids": ids})
    return parts


def market_parts(market, evidence):
    """The week's market in figures, always built here from the computed closes (never by the model): the indices and other markets, then
    the covered stocks that moved most."""
    ids = [item["id"] for item in evidence if item["kind"] == "market"]
    if not market or not ids:
        return []
    # Owner, Nov 21: more to look at, less to read. The week's moves as bars, the closes as cards (two decimals), the biggest movers as bars;
    # no source line on any card (the issue lists Twelve Data once, in its sources).
    parts = [{"type": "moves", "heading": "今週の騰落率", "unit": "%", "bars": weekly_market.move_bars(market), "note": "", "section": "market", "ids": ids},
             {"type": "numbers", "heading": "今週の指数と金・銀・BTC", "cards": weekly_market.cards(market), "note": "", "section": "market", "ids": ids}]
    movers = weekly_market.mover_bars(market)
    if movers:
        parts.append({"type": "moves", "heading": "今週大きく動いた銘柄", "unit": "%", "bars": movers, "note": "", "section": "market", "ids": ids})
    return parts


# A product or business name left in English inside Japanese copy (owner, Dec 19: 「OracleのCloud Infrastructureが分かりづらい」): two or more
# capitalised English words in a row. Tickers (all capitals) are not caught.
ENGLISH_NAME = re.compile(r"[A-Z][a-z]+(?:[ -][A-Z][a-z]+)+")
# The usual Japanese names of the covered companies and of a business the copy named in English, written in place of the English in the copy
# above the figures (after every check: the checks read the sources' own spelling). Longest first. Tickers stay as they are.
PLAIN_NAMES = (("OracleのCloud Infrastructure", "オラクルのクラウド事業（OCI）"), ("Oracle Cloud Infrastructure", "オラクルのクラウド事業（OCI）"),
               ("Google Cloud", "グーグルのクラウド事業"), ("Oracle", "オラクル"), ("NVIDIA", "エヌビディア"), ("Nvidia", "エヌビディア"),
               ("Micron", "マイクロン"), ("Broadcom", "ブロードコム"), ("Microsoft", "マイクロソフト"), ("Amazon", "アマゾン"), ("Alphabet", "アルファベット"),
               ("Google", "グーグル"), ("Marvell", "マーベル"), ("Palantir", "パランティア"), ("CoreWeave", "コアウィーブ"), ("Nebius", "ネビウス"),
               ("SanDisk", "サンディスク"), ("Sandisk", "サンディスク"), ("Arista", "アリスタ"), ("Vertiv", "バーティブ"), ("Dell", "デル"))
PLAIN_NAME = re.compile("|".join(r"(?<![A-Za-z])" + re.escape(name) + r"(?![A-Za-z])" for name, _ in PLAIN_NAMES))


def plain_names(text):
    """「OracleのCloud Infrastructure」 -> 「オラクルのクラウド事業（OCI）」, 「NVIDIA」 -> 「エヌビディア」 (owner, Dec 19)."""
    names = dict(PLAIN_NAMES)
    return PLAIN_NAME.sub(lambda match: names[match.group(0)], text) if isinstance(text, str) else text


def market_lead(lead, headline, market, lenient, notes):
    """今週のひとこと under the headline (owner, Dec 19: 「そのすぐ下に同じこと書いてるのも微妙」). In a notable week the move is still said in
    the box: in the lead itself (with its figure and computed comparison, as before), or in the headline while the lead says in words what the
    week meant. Sentences that would take the headline and the lead past MAX_CHART_FIGURES of the charts' changes are left out."""
    budget = max(0, weekly_market.MAX_CHART_FIGURES - weekly_market.figure_count(headline, market))

    def said(text):
        # The headline no longer carries the chart's figure (owner, Dec 19), so the lead says the move with its figure or in words.
        return not weekly_market.notable(market) or weekly_market.mentions(text, market) or weekly_market.in_words(text, market)
    kept, dropped = weekly_market.within_budget(lead, market, budget)
    if kept and said(kept):
        if dropped:
            if not lenient:
                raise ValueError("repeats-chart-figures")
            notes.append(note(ATTENTION, "導入文から、見出しやすぐ下の図と同じ騰落率を並べた文を外しました: " + " ".join(dropped)[:80], "repeats-chart-figures"))
        return kept
    if not said(lead):
        if not lenient:
            raise ValueError("omits-market-move")
        notes.append(note(SUBSTITUTED, "導入文は、今週の大きな相場の動き(指数の騰落率)に触れていなかったため、計算した数字から作った文にしています。", "omits-market-move"))
    elif not lenient:
        raise ValueError("repeats-chart-figures")
    else:
        notes.append(note(SUBSTITUTED, "導入文は、見出しやすぐ下の図と同じ騰落率を並べるだけだったため、計算した数字から作った文にしています。", "repeats-chart-figures"))
    fallback, _ = weekly_market.within_budget(weekly_market.lead_sentence(market), market, budget)
    return fallback or NEUTRAL_LEAD

# ---- the headline: one line on a phone (owner, Dec 19: 「タイトルが2行」) ------------------------------------------------------------
# issues.module.css .hitokoto h2 is serif at clamp(22px, 6vw, 30px): 23.4px at a 390px phone, in a box that leaves 314px for the line
# (13.4 full-width characters). Measured in Chrome in that serif (Noto Serif CJK): a capital 0.61, a digit 0.50, % 0.83, a lower-case
# letter 0.42, / 0.28 of a full-width character. HEADLINE_MAX keeps a margin for the phone's own serif (Hiragino Mincho). The font is never
# made smaller to fit.
HEADLINE_MAX = 13.0


def headline_width(text):
    """The headline's width in full-width characters at the phone size (see HEADLINE_MAX)."""
    width = 0.0
    for ch in text or "":
        if ch == " ":
            width += 0.3
        elif ch.isdigit():
            width += 0.5
        elif ch.isupper() or ch in "%&@#":
            width += 0.85 if ch in "%&@#MW" else 0.62
        elif ord(ch) < 128:
            width += 0.45 if ch.isalpha() else 0.35
        else:
            width += 1.0
    return width


def headline_problem(text, market):
    """'' when the headline can be used: one line at 390px, no weekly change the charts right below show (owner, Dec 19: 「半導体ETFのSOXXが
    11.2%上昇」 was two lines and only repeated a bar), and in a notable week the market said in words."""
    if headline_width(text) > HEADLINE_MAX:
        return "headline-too-long"
    if weekly_market.figure_count(text, market):
        return "headline-repeats-chart-figure"
    if weekly_market.notable(market) and not weekly_market.in_words(text, market):
        return "omits-market-move"
    return ""


def market_headline(market):
    """The week's notable move in words, for a fallback headline: 「半導体株が大きく上昇」 (the figure is in the bars right below)."""
    items = sorted(weekly_market._first(market), key=lambda item: -abs(item["pct"]))  # the largest notable move
    if not items:
        return ""
    return f"{items[0]['name']}が大きく{'下落' if items[0]['pct'] < 0 else '上昇'}"


def pick_headline(model_output, evidence, everything, date, market, lenient, notes):
    """The first of the model's headline and its two alternatives (asked in the same call: no second request) that passes the facts checks and
    headline_problem. With none: raise (strict), or a plain headline built here that fits one line (lenient), and the owner is told."""
    reasons = []
    candidates = [model_output.get("headline"), *((model_output.get("headlineAlternatives") or [])[:2])]
    for at, raw in enumerate(candidates):
        if not isinstance(raw, str) or not raw.strip():
            continue
        try:
            text = _check_framing(raw.strip(), evidence, everything)
        except ValueError as error:
            reasons.append(str(error)[:60])
            continue
        text = plain_names(weekly_market.once(text))
        problem = headline_problem(text, market)
        if problem:
            reasons.append(f"{problem}: {text[:30]}")
            continue
        if at:
            notes.append(note(ATTENTION, f"見出しは、AIの第1案が使えなかったため({reasons[0][:50]})、別案「{text}」を使っています。", "headline-alternative"))
        return text
    if not lenient:
        raise ValueError(reasons[0] if reasons else "empty-copy")
    plain = fallback_headline(evidence, date)
    choices = [market_headline(market) if weekly_market.notable(market) else "", plain, plain.split("：", 1)[-1], plain.split("：", 1)[-1].split("と")[0]]
    fallback = next((text for text in choices if text and not headline_problem(text, market)), choices[-1] or NEUTRAL_HEADLINE)
    first = (reasons or ["empty-copy"])[0]
    if "number" in first:
        notes.append(note(ATTENTION, "見出しは、数字が資料と合わないため、AIの文を使わず定型文にしています。", first))
    elif first.split(":")[0] in ("headline-too-long", "headline-repeats-chart-figure", "omits-market-move"):
        why = {"headline-too-long": "スマホで1行に収まらない", "headline-repeats-chart-figure": "すぐ下の図と同じ騰落率を繰り返している",
               "omits-market-move": "今週の大きな相場の動きに触れていない"}[first.split(":")[0]]
        notes.append(note(SUBSTITUTED, f"見出しは、AIの案がどれも{why}ため、定型文にしています。", first))
    else:
        notes.append(note(SUBSTITUTED, "見出しは、AIの文が事実確認に通らなかったため、定型文にしています。", first))
    return fallback


# ---- the week's most important watched companies (owner, Dec 19: 「マイクロンとエヌビディアに関する考察が消えてる。オラクルなんかより
# こっちのほうが大事」) ----------------------------------------------------------------------------------------------------------
# The Japanese names a text may use for a watched company (its ticker always counts). Names that are part of ordinary words (デル in モデル,
# アーム) are left out; those companies are found by ticker only.
WATCH_NAMES = {"MU": ("マイクロン", "Micron"), "SKHY": ("SKハイニックス", "SK hynix"), "SNDK": ("サンディスク", "Sandisk", "SanDisk"),
               "NBIS": ("ネビウス", "Nebius"), "NVDA": ("エヌビディア", "NVIDIA", "Nvidia"), "AMD": ("AMD",), "AVGO": ("ブロードコム", "Broadcom"),
               "ARM": ("ARM",), "TSM": ("TSMC",), "ASML": ("ASML",), "MRVL": ("マーベル", "Marvell"), "ANET": ("アリスタ", "Arista"),
               "CRDO": ("クレド", "Credo"), "CRWV": ("コアウィーブ", "CoreWeave"), "VRT": ("バーティブ", "Vertiv"), "GEV": ("GEベルノバ",),
               "DELL": ("DELL",), "PLTR": ("パランティア", "Palantir"), "MSFT": ("マイクロソフト", "Microsoft"), "AMZN": ("アマゾン", "Amazon"),
               "GOOGL": ("アルファベット", "グーグル", "Alphabet", "Google"), "ORCL": ("オラクル", "Oracle")}
# Tech Phase is a high-tech and semiconductor site: the semiconductor names of the owner's list come before the others.
SEMICONDUCTORS = ("MU", "SKHY", "SNDK", "NVDA", "AMD", "AVGO", "ARM", "TSM", "ASML", "MRVL", "CRDO")
RESULT_KINDS = ("earnings", "analysis", "note")
FOCUS = 3


def focus_companies(evidence, market, limit=FOCUS):
    """The watched companies the issue must analyse, most important first: only those with this week's material (results, analysis, news),
    semiconductors first, then by material (results 3, each news story 1 up to 5) and the size of the week's move (1 per 10%), then the
    owner's order. The model is told to write about the first two; compose tells the owner when it did not."""
    order = list(weekly_market.COVERED)
    moves = {item["symbol"]: abs(float(item["pct"])) for item in (market or {}).get("stocks") or []}
    scores = {}
    for ticker in order:
        items = [item for item in evidence if item.get("ticker") == ticker and item["kind"] in (*RESULT_KINDS, "news")]
        if items:
            news = sum(1 for item in items if item["kind"] == "news")
            scores[ticker] = 3 * any(item["kind"] in RESULT_KINDS for item in items) + min(news, 5) + moves.get(ticker, 0) / 10
    return sorted(scores, key=lambda t: (t not in SEMICONDUCTORS, -scores[t], order.index(t)))[:limit]


def named_companies(text):
    """The watched companies a text names (ticker or name), in the order they first appear."""
    found = {}
    for ticker, names in WATCH_NAMES.items():
        for name in (ticker, *names):
            match = re.search(r"(?<![A-Za-z])" + re.escape(name) + r"(?![A-Za-z])", text or "")
            if match:
                found[ticker] = min(found.get(ticker, len(text)), match.start())
    return sorted(found, key=found.get)


# A stated figure (146%、100億ドル、$115.8B、3.5倍) in a takeaway or a text: the same one in both is said once (owner, Dec 19: the top card
# and section 07 both said 「OCI 146%増の100億ドル」).
FIGURE_TOKEN = re.compile(r"[$＄]\d+(?:,\d{3})*(?:\.\d+)?\s*[BMKT]?|(?<![\d.,])\d+(?:,\d{3})*(?:\.\d+)?\s*(?:%|％|億ドル|兆ドル|万ドル|億円|兆円|倍)")


def figure_tokens(text):
    return {re.sub(r"\s+", "", token).replace("％", "%").replace("＄", "$") for token in FIGURE_TOKEN.findall(text or "")}


def without_figures(body, figures):
    """(body, removed sentences): the text's sentences that state one of `figures` taken out, line breaks kept; the body is returned
    unchanged when nothing would be left (a section is never emptied, and its photos stay)."""
    kept, removed = [], []
    for line in (body or "").split("\n"):
        out = []
        for sentence in weekly_market.sentences(line):
            (removed if figure_tokens(sentence) & figures else out).append(sentence)
        kept.append("".join(out).strip() if out else None)
    lines = [line for line in kept if line is not None]
    if not removed or not any(line.strip() for line in lines):
        return body, []
    return "\n".join(lines).strip(), [sentence.strip() for sentence in removed]


def compose(model_output, evidence, schedule, lenient=False, date="", market=None):
    """(headline, lead, parts, notes, used evidence ids). A part that fails any check is left out and noted."""
    everything = "\n".join(item["quote"] for item in evidence)
    notes = []
    headline = pick_headline(model_output, evidence, everything, date, market, lenient, notes)
    lead = _framing(model_output.get("lead"), evidence, everything, NEUTRAL_LEAD, lenient, notes, "導入文")
    lead = plain_names(weekly_market.once(lead))
    if market:
        lead = market_lead(lead, headline, market, lenient, notes)
    budget = weekly_market.MAX_CHART_FIGURES - weekly_market.figure_count(headline, market) - weekly_market.figure_count(lead, market)
    parts, used = [], set()
    highlights = 0
    known = {item["id"] for item in evidence}
    takeaways = []
    for raw in (model_output.get("takeaways") or [])[:3]:
        text = raw.get("text") if isinstance(raw, dict) else None
        ids = [i for i in (raw.get("evidenceIds") if isinstance(raw, dict) else None) or [] if i in known]
        try:
            if not ids:
                raise ValueError("no-evidence")
            text = plain_names(weekly_market.once(_check(text, _quote(evidence, ids))))
        except ValueError as error:
            notes.append(note(ATTENTION, "「今週の主な結論」の1文は、事実確認に通らなかったため載せていません。", error))
            continue
        # Owner, Dec 19: a takeaway adds what the figures below do not show; the copy repeats at most MAX_CHART_FIGURES of their changes.
        # A takeaway that rests on results or news keeps its point with the chart's figure written as a word (「SOXXが上昇し」); only one
        # that merely restates the market is left out.
        count = weekly_market.figure_count(text, market)
        if count > max(budget, 0) and any(item["kind"] != "market" for item in evidence if item["id"] in ids):
            text = weekly_market.strip_figures(text, market)
            count = weekly_market.figure_count(text, market)
        if count > max(budget, 0):
            notes.append(note(ATTENTION, f"「今週の主な結論」の1文は、すぐ下の図と同じ騰落率の繰り返しのため載せていません: {text[:60]}", "repeats-chart-figures"))
            continue
        budget -= count
        takeaways.append((text, ids, section_of("text", ids, evidence)))
    for name, text in (("見出し", headline), ("導入文", lead), *(("「今週の主な結論」", text) for text, _, _ in takeaways)):
        for phrase in dict.fromkeys(ENGLISH_NAME.findall(text or "")):
            notes.append(note(ATTENTION, f"{name}に英語の名前がそのまま入っています(日本語の名前に直してください): {phrase}", "english-name"))
    for raw in model_output.get("parts") or []:
        kind = raw.get("type")
        name = raw.get("heading") or raw.get("text") or KIND_NAMES.get(kind, "部品")
        ids = [i for i in (raw.get("evidenceIds") or []) if i in {item["id"] for item in evidence}]
        quote = _quote(evidence, ids)
        try:
            if kind == "text":
                body, dropped = _check_body(raw.get("body"), quote)
                try:
                    heading = _check(raw.get("heading"), quote)
                except ValueError as error:
                    # A heading that fails a check no longer takes the analysis under it away (owner, Dec 19): the companies' names stand in.
                    named = named_companies(body)
                    if not named:
                        raise
                    heading = "と".join(WATCH_NAMES.get(t, (t,))[0] for t in named[:2]) + "の今週"
                    notes.append(note(ATTENTION, f"「{str(name)[:40]}」の見出しは事実確認に通らなかったため、「{heading}」にしています(本文は載せています)。", error))
                part = {"type": "text", "heading": heading, "body": body}
                if dropped:
                    notes.append(note(ATTENTION, f"「{str(name)[:40]}」から、事実確認に通らなかった文だけを外しました(ほかの考察は載せています): " + " / ".join(dropped)[:120],
                                      "sentence-dropped"))
                # The companies a text is about (from the results it cites): the page shows their photos side by side (owner, Nov 15).
                # A news story about one company (company_wire files it under that company) shows its photo too (owner, Nov 21: more images).
                # The company's own results come first; a story filed under another company only adds a second photo.
                cited = [item for kinds in (("earnings", "analysis", "note"), ("news",)) for item in evidence if item["id"] in ids and item["kind"] in kinds]
                tickers = list(dict.fromkeys(item["ticker"] for item in cited if re.fullmatch(r"[A-Z]{1,6}", item.get("ticker") or "") and item.get("ticker") != "MKT"))
                # Owner, Dec 19 (「写真が1つに減った」): a text that compares two watched companies shows both, even when it cites the
                # material of only one of them.
                tickers += [t for t in named_companies(part["heading"] + "\n" + part["body"]) if t not in tickers]
                if tickers:
                    part["tickers"] = tickers[:2]
            elif kind == "highlight":
                if highlights:
                    continue
                part = {"type": "highlight", "text": _check(raw.get("text"), quote or everything)}
                highlights += 1
            elif kind == "timeline":
                points = []
                for point in raw.get("points") or []:
                    point_ids = [i for i in (point.get("evidenceIds") or ids) if i]
                    point_quote = _quote(evidence, point_ids) or quote
                    try:
                        points.append({"when": _check(point.get("when"), point_quote), "event": _check(point.get("event"), point_quote),
                                       "comment": _optional(point.get("comment"), point_quote), "tone": point.get("tone") if point.get("tone") in ("up", "down", "flat") else "flat"})
                        ids += [i for i in point_ids if i not in ids]
                    except ValueError as error:
                        notes.append(note(ATTENTION, f"「{name}」の1項目は、事実確認に通らなかったため載せていません。", error))
                if not points:
                    raise ValueError("no-points")
                part = {"type": "timeline", "heading": _check(raw.get("heading"), quote), "points": points}
            elif kind == "numbers":
                cards = [card for card in (build_card(evidence, ref) for ref in raw.get("refs") or []) if card]
                if not cards:
                    raise ValueError("no-figures")
                ids += [ref["evidenceId"] for ref in raw.get("refs") or [] if ref.get("evidenceId") not in ids]
                part = {"type": "numbers", "heading": _check(raw.get("heading"), _quote(evidence, ids)), "cards": cards[:8],
                        "note": _optional(raw.get("note"), _quote(evidence, ids)),
                        "compare": [row for row in (build_compare(evidence, ref) for ref in raw.get("refs") or []) if row][:6]}
            elif kind == "chart":
                built = [(ref, build_card(evidence, ref)) for ref in raw.get("refs") or []]
                built = [(ref, card) for ref, card in built if card and card["value"] >= 0]
                units = {card["unit"] for _, card in built}
                if len(built) < 2 or len(units) != 1:
                    raise ValueError("chart-units")
                ids += [ref["evidenceId"] for ref, _ in built if ref.get("evidenceId") not in ids]
                part = {"type": "chart", "heading": _check(raw.get("heading"), _quote(evidence, ids)), "title": (raw.get("title") or "")[:60],
                        "unit": units.pop(), "bars": [{"label": card["label"][:30], "value": card["value"]} for _, card in built][:10],
                        "note": _optional(raw.get("note"), _quote(evidence, ids))}
            else:
                continue
        except (ValueError, TypeError, KeyError) as error:
            reason = "数字が資料と合わないため" if "number" in str(error) else "事実確認に通らなかった、または材料が足りなかったため"
            notes.append(note(ATTENTION, f"「{str(name)[:40]}」は、{reason}載せていません。", error))
            continue
        used.update(ids)
        part["section"] = section_of(kind, ids, evidence)
        parts.append(part)
    # Figures are never left to the model's choice: when it chose none for a section, the checked figures are added as cards and bars.
    shown = {part["section"] for part in parts if part["type"] in ("numbers", "chart")}
    for part in auto_figures(evidence):
        ids = part.pop("ids")
        if part["section"] not in shown:
            used.update(ids)
            parts.append(part)
    # The same stated figure once in the issue (owner, Dec 19): a takeaway that a later text repeats points to that text's conclusion in words
    # (its heading, when the heading is a statement); otherwise the text's repeated sentences go, never the whole text or its photos.
    for at, (text, ids, kind) in enumerate(takeaways):
        shared = figure_tokens(text)
        for part in parts:
            if part["type"] != "text" or not shared & figure_tokens(part["body"]):
                continue
            heading = part["heading"].strip()
            if not re.search(r"[?？か]$", heading) and not weekly_market.figure_count(heading, market):
                takeaways[at] = (heading.rstrip("。") + "。", ids, kind)
                notes.append(note(ATTENTION, f"「今週の主な結論」の1文は、あとの「{heading[:30]}」と同じ数字のため、その結論の言葉にしています。", "repeats-section-figures"))
                break
            body, removed = without_figures(part["body"], shared)
            if removed:
                part["body"] = body
                notes.append(note(ATTENTION, f"「{heading[:30]}」から、「今週の主な結論」と同じ数字の文を外しました: " + " ".join(removed)[:80], "repeats-section-figures"))
            else:
                notes.append(note(ATTENTION, f"「今週の主な結論」と「{heading[:30]}」に同じ数字があります(直してください)。", "repeats-section-figures"))
            break
    # The week's most important watched companies are analysed (owner, Dec 19): their texts come first in their section and are kept when
    # parts must give way; the owner is told when the model wrote none for one of the first two.
    focus = focus_companies(evidence, market)
    about = lambda part: part["type"] == "text" and bool(set(part.get("tickers") or ()) & set(focus[:2]))
    for part in parts:
        if about(part):
            part["focus"] = True
    covered = {t for part in parts if part["type"] == "text" for t in part.get("tickers") or ()}
    missing = [t for t in focus[:2] if t not in covered]
    if missing:
        notes.append(note(ATTENTION, f"今週の中心銘柄({'・'.join(WATCH_NAMES.get(t, (t,))[0] for t in missing)})の考察が本文にありません。作り直すか、手直しで足してください。", "focus-missing"))
    for part in reversed(market_parts(market, evidence)):
        used.update(part.pop("ids"))
        part["fixed"] = True
        parts.insert(0, part)
    comments ={c.get("id"): c.get("comment") for c in model_output.get("scheduleComments") or [] if isinstance(c, dict)}
    items = []
    for event in schedule:
        comment = ""
        if comments.get(event["id"]):
            try:
                comment = _check(comments[event["id"]], event["name"])
            except ValueError:
                comment = ""
        items.append({"date": event["date"], "name": event["name"], "comment": comment[:200], **({"at": event["at"]} if event.get("at") else {})})
    # Reading order: takeaways -> earnings -> indicators -> the wider market (a stable sort keeps the model's order inside each section);
    # a highlight sentence closes the body and sits under the section before it; next week's schedule is last.
    order = {name: at for at, name in enumerate(SECTIONS)}
    parts.sort(key=lambda part: (part["type"] == "highlight", order[part["section"]], not part.get("focus")))
    for part in parts:
        if part["type"] == "highlight":
            part["section"] = next((other["section"] for other in reversed(parts) if other["type"] != "highlight"), "market")
    if takeaways:
        used.update(i for _, ids, _ in takeaways for i in ids)
        summary = {"type": "text", "heading": "今週の主な結論", "body": "\n".join("・" + text for text, _, _ in takeaways), "section": "summary",
                   "items": [{"text": text, "kind": kind} for text, _, kind in takeaways]}
        # Owner, Dec 19 (「もし他に何か1つぐらいくわえる要素があるなら最高」): how many of the covered stocks rose and fell, computed from the
        # same closes. The bars below show only the biggest movers.
        breadth = weekly_market.breadth(market)
        if breadth:
            summary["breadth"] = breadth
        parts.insert(0, summary)
    if items:
        parts.append({"type": "schedule", "heading": "次の週の予定", "items": items, "section": "schedule"})
    # An issue holds at most weekly_issues.MAX_PARTS parts: the model's last parts give way first, never the market figures, the takeaways
    # or the schedule.
    while len(parts) > weekly_issues.MAX_PARTS:
        drop = next((i for i in range(len(parts) - 1, -1, -1) if not parts[i].get("fixed") and not parts[i].get("focus") and parts[i]["section"] not in ("summary", "schedule")),
                    None)
        if drop is None:
            drop = next(i for i in range(len(parts) - 1, -1, -1) if not parts[i].get("fixed") and parts[i]["section"] not in ("summary", "schedule"))
        notes.append(note(OMITTED, f"部品の数の上限のため外しました: {str(parts[drop].get('heading') or parts[drop].get('text') or '')[:60]}"))
        parts.pop(drop)
    for part in parts:
        part.pop("fixed", None)
        part.pop("focus", None)
    for line in (model_output.get("skipped") or [])[:5]:
        if isinstance(line, str) and line.strip():
            notes.append(note(OMITTED, "AIが載せなかった話題: " + line.strip()[:100]))
    return headline, lead, parts, notes, used


# ---- run ----------------------------------------------------------------------

def configuration(env=None):
    env = os.environ if env is None else env
    key = env.get("OPENAI_API_KEY", "").strip()
    model = (env.get("WEEKLY_MODEL") or env.get("RESEARCH_DEEP_MODEL") or "").strip()
    try:
        return brief_generator.configuration({"OPENAI_API_KEY": key, "RESEARCH_SUMMARY_MODEL": model})
    except brief_generator.GenerationUnavailable:
        return None


def generate(db, now, news=(), transport=None, env=None, market=None, manual=False, request="", translate_transport=None):
    """Make one draft. Returns the saved draft (weekly_issues.save_draft's item). Raises when nothing usable can be made.
    `manual` (the owner's button): the issue is made as of its Saturday (issue_moment), and it is never published at once, even with automatic
    publication on: the owner reads it next to the draft that is already there (owner, Nov 29)."""
    spent = now
    if manual:
        now = issue_moment(now, weekly_issues.settings(db)["generateHour"])
    config = configuration(env)
    if not config:
        raise RuntimeError("weekly-not-configured")
    key, model = config
    # One request, never repeated by the transport either (a timed-out request may still be billed).
    transport_is_real = transport is None
    transport = transport or (lambda payload, api_key: brief_generator.request_response(payload, api_key, timeout=240, attempts=1))
    request = owner_request(request) if manual else ""
    week = prepare(db, now, news, env, market, request=request)
    payload = {"model": model, **week["request"]}
    response = transport(payload, key)
    llm_cost.record(db, "weekly", "weekly:%s" % datetime.fromtimestamp(now, JST).date().isoformat(), model, response, now=spent)
    if response.get("status") != "completed":
        raise RuntimeError("weekly-incomplete")
    output = json.loads(brief_generator.output_text(response))
    # The only model call of this draft. What fails a check is dropped (a part) or replaced (the headline, the lead) and noted for the owner.
    item = weekly_issues.save_draft(db, {**finish(week, output), "auto": True, "publishNow": not manual, "request": request})["item"]
    # The English edition of the new draft (owner, Nov 30), its own single request right after (weekly_translate.py). With a test
    # transport for the draft and none for the translation, nothing is sent; a failure never undoes the draft.
    if transport_is_real or translate_transport is not None:
        try:
            weekly_translate.translate(db, item["id"], translate_transport, env)
        except Exception as error:
            print(f"weekly-translate-failed reason={type(error).__name__}", flush=True)
    return item


def market_facts(issue_date, env=None, now=None):
    """The week's computed market facts (weekly_market.compute). Raises RuntimeError('weekly-no-market-data') when the prices cannot be read:
    an issue that cannot see the week's market is not made (owner, Nov 21), and no model call is spent on it."""
    try:
        return weekly_market.compute(issue_date, env=env, now=now)
    except weekly_market.MarketUnavailable as error:
        raise RuntimeError(f"weekly-no-market-data:{error}") from None


REQUEST_LIMIT = 200


def owner_request(value):
    """The owner's one-line request for a remade issue (owner, Nov 29: 「直してほしいところ」), trimmed; '' when empty. Anything that is not a short
    plain line is refused (invalid-weekly-request)."""
    if value is None:
        return ""
    if not isinstance(value, str) or re.search(r"[\x00-\x1f\x7f]", value):
        raise ValueError("invalid-weekly-request")
    value = re.sub(r"\s+", " ", value).strip()
    if len(value) > REQUEST_LIMIT:
        raise ValueError("invalid-weekly-request")
    return value


def prepare(db, now, news=(), env=None, market=None, request=""):
    """Everything before the model call: the week's evidence (dated, inside the issue's week), the computed market facts, next week's schedule,
    the owner's notes so far, and the request body (without the model name)."""
    issue_date = datetime.fromtimestamp(now, JST).date()
    first, last = issue_window(now)
    notes = []
    market = market if market is not None else market_facts(issue_date, env, now=now)
    for label in market.get("pending") or ():
        notes.append(note(ATTENTION, f"{label}は金曜の日足(UTC)がまだ確定していないため載せていません。09:05以降に作り直すと載ります。", "asset-day-open"))
    # The week's headlines from the news intake, ranked by market impact, next to the ones the site serves.
    wire = wire_headlines(db, now)
    evidence = collect(db, now, list(news) + wire, notes)
    gathered = len(evidence)
    quote = "\n".join(weekly_market.lines(market))
    evidence.append({"id": f"E{len(evidence) + 1}", "kind": "market", "label": f"今週の市場の動き({market['source']})", "url": "", "quote": quote,
                     "facts": [], "text": quote, "ticker": "", "date": market["week"]["friday"]})
    schedule = upcoming(now)
    # Next week's schedule is evidence too, so a sentence may name the coming releases (米CPI, 米PPI, ...) and still be checked against the names.
    for event in schedule:
        quote = f"{event['name']} ({event['date']})"
        evidence.append({"id": f"E{len(evidence) + 1}", "kind": "schedule", "label": event["name"], "url": "", "quote": quote, "facts": [], "text": quote, "ticker": ""})
    if not any(item["kind"] == "indicator" for item in evidence):
        notes.append(note(MISSING, "今週に発表された経済指標はありません。載せるのは今週が発表日の指標だけです。"))
    if not any(item["kind"] == "earnings" or item["kind"] == "note" for item in evidence):
        notes.append(note(MISSING, "今週の決算が、集まっていません。"))
    if not any(item["kind"] == "news" for item in evidence):
        notes.append(note(MISSING, "今週のニュースの見出しが、集まっていません。"))
    if not gathered:
        raise RuntimeError("weekly-no-evidence")
    notes += [note(VERIFIED, line) for line in weekly_market.verification(market)]
    material = [{"id": item["id"], "type": item["kind"], "label": item["label"], "date": item.get("date", ""),
                 "facts": [{"factKey": f["key"], "label": card_label(item, f) if item["kind"] == "indicator" else f.get("ja", f["key"]), "value": f["value"],
                            "comparisons": f.get("comparisons") or {}} for f in item["facts"]],
                 "calculated": derived_lines(item["facts"]), "text": "" if item.get("covered") else item["text"][:1500],
                 **({"seeAnalysisOf": item["ticker"]} if item.get("covered") else {})} for item in evidence]
    # The last few issues, so the opening and the closing are not the same every week.
    # Only earlier issues: an issue of this same date (made again by the owner's button) is not a past week, and the model would be told
    # to avoid the opening of the very issue it is remaking.
    recent = [{"headline": row["headline"], "lead": row["lead"]} for row in db.execute(
        "SELECT headline,lead FROM weekly_issues WHERE status='published' AND date<? ORDER BY number DESC LIMIT 3", (issue_date.isoformat(),))]
    # The fixed parts first and identical every week (instructions, then the output schema), the week's material last, so the provider's
    # prompt cache can reuse the shared prefix (owner, Nov 15: cost). The cache key groups the weekly requests together.
    request = {"instructions": POLICY,
               "text": {"format": {"type": "json_schema", "name": "weekly_issue", "strict": True, "schema": response_schema()}},
               "prompt_cache_key": PROMPT_CACHE_KEY, "store": False, "max_output_tokens": 8000,
               "input": json.dumps({"weekEnding": issue_date.isoformat(), "weekStart": first.isoformat(), "weekEnd": last.isoformat(),
                                    "marketNotable": bool(weekly_market.notable(market)),
                                    "focusCompanies": [{"ticker": t, "name": WATCH_NAMES.get(t, (t,))[0]} for t in focus_companies(evidence, market)],
                                    "schedule": [{"id": e["id"], "date": e["date"], "name": e["name"]} for e in schedule],
                                    "recentIssues": recent, **({"ownerRequest": request} if request else {}), "evidence": material},
                                   ensure_ascii=False)}
    return {"date": issue_date.isoformat(), "evidence": evidence, "schedule": schedule, "notes": notes, "market": market, "request": request}


def pick_list_title(candidates, evidence, lang="ja"):
    """The first of the model's list-title candidates (owner, Dec 6) that passes every rule (weekly_issues.list_title: about 20 characters, a
    heading and not a sentence, no brackets, one line at 360px) and whose figures are in the evidence; '' when none does. A candidate that
    fails is never shortened: the next one is taken, and with none the list shows the headline (if it fits one line) or the number and date."""
    everything = "\n".join(item["quote"] for item in evidence)
    for candidate in (candidates if isinstance(candidates, list) else [])[:3]:
        title = weekly_issues.list_title(candidate, lang)
        if not title:
            continue
        try:
            factual_validation.validate_numbers(title, everything)
        except ValueError:
            continue
        return title
    return ""


def finish(week, output):
    """The draft (date, headline, lead, parts, sources, notes) from the model's answer, after every check."""
    evidence = week["evidence"]
    headline, lead, parts, more, used = compose(output, evidence, week["schedule"], lenient=True, date=week["date"], market=week["market"])
    if not [part for part in parts if part["type"] != "schedule"]:
        raise RuntimeError("weekly-no-usable-part")
    sources, seen = [], set()
    for item in evidence:
        if item["id"] in used and item["url"] not in seen and item["url"].startswith("https://"):
            seen.add(item["url"])
            sources.append({"title": (item["label"] + (f"({item['date']})" if item.get("date") else ""))[:180], "url": item["url"],
                            **({"titleEn": item["title"][:180]} if item.get("title") else {})})
    sources = sources[:29]
    if week.get("market") and any(part["type"] in ("moves", "numbers") and part["section"] == "market" for part in parts):
        sources.append(weekly_market.source(week["market"]))  # the prices, listed once at the bottom with the articles
    return {"date": week["date"], "headline": headline[:120], "lead": lead[:400], "parts": parts, "sources": sources,
            "notes": finish_notes(week["notes"] + more), "listTitle": pick_list_title(output.get("listTitles"), evidence),
            "listTitleEn": pick_list_title(output.get("listTitlesEn"), evidence, "en")}


def run_if_due(db_path, now=None, news=(), transport=None, env=None):
    """The poll loop calls this. Returns 'idle', 'done' or 'failed'. Never raises. One try per week (MAX_ATTEMPTS): a failure is not retried, and
    no spending cap ever delays or skips the Saturday run (owner, Nov 15)."""
    now = time.time() if now is None else now
    if not LOCK.acquire(blocking=False):
        return "idle"
    try:
        with weekly_issues.connect(db_path) as db:
            if not due(db, now):
                return "idle"
            week = week_key(now)
            row = db.execute("SELECT attempt_week,attempts FROM weekly_settings WHERE id=1").fetchone()
            attempts = (row["attempts"] if row["attempt_week"] == week else 0) + 1
            with db:
                db.execute("UPDATE weekly_settings SET attempt_week=?,attempts=?,next_attempt_at=? WHERE id=1", (week, attempts, now + RETRY_SECONDS))
            try:
                generate(db, now, news, transport, env)
            except Exception as error:
                print(f"weekly-generate-failed attempt={attempts} reason={type(error).__name__}:{str(error)[:60]}", flush=True)
                return "failed"
            with db:
                db.execute("UPDATE weekly_settings SET last_generated_week=? WHERE id=1", (week,))
            return "done"
    finally:
        LOCK.release()


# The owner's "make one now" (a trial, or a missed Saturday). It never marks the week as done. It always adds a new draft: an existing draft
# or issue is never changed, so the earlier version stays (owner, Nov 29). When one already exists for that issue date, it runs only when the
# owner confirmed after seeing it (`confirmed`).
LAST = {"at": 0.0, "ok": None, "error": ""}


def generate_now(db_path, now, news=(), transport=None, env=None, confirmed=False, request=""):
    if not LOCK.acquire(blocking=False):
        return False
    try:
        LAST.update(at=now, ok=None, error="")
        with weekly_issues.connect(db_path) as db:
            if not confirmed and existing(db, now)[1]:
                raise RuntimeError("weekly-exists")
            generate(db, now, news, transport, env, manual=True, request=request)
        LAST.update(ok=True)
        return True
    except Exception as error:
        LAST.update(ok=False, error=f"{type(error).__name__}:{str(error)[:60]}")
        print(f"weekly-generate-failed manual reason={LAST['error']}", flush=True)
        return False
    finally:
        LOCK.release()


def status():
    return {"running": LOCK.locked(), "configured": configuration() is not None, "lastAt": LAST["at"] or None, "lastOk": LAST["ok"], "lastError": LAST["error"]}
