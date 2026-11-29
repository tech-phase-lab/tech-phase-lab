"""Editorial eligibility for public company updates; acquisition stays private."""
import html
import re

PROMOTION = re.compile(
    r'\b(?:webinars?|workshops?|courses?|bootcamps?|masterclasses?|tutorials?|'
    r'hiring|careers?|job openings?|giveaways?|'
    # Community events and invitations are not investment news.
    r'parties|party|meetups?|hackathons?|happy hours?|rsvp|livestreams?|podcasts?|'
    r'ama|booths?|save the date|community (?:event|night|day)|keynotes?|fireside chats?|'
    # Event countdowns and speaker announcements ("Nebius Live is 2 days away").
    r'days? (?:away|to go)|(?:will (?:be )?speak(?:ing)?|speaking at))\b|'
    r"\b(?:join us|register (?:now|today|here)|sign up (?:now|today|here)|"
    r"don[’']t miss|do not miss|see you (?:at|in|there)|visit us|come (?:meet|see|say))\b|"
    r'あと\d+日|基調講演|登壇予定|講座|セミナー|ウェビナー|参加登録|採用募集|受講|パーティー|ミートアップ|ハッカソン|お見逃しなく', re.I)
# A sales pitch mentioning a partner is not a corporate partnership announcement.
MATERIAL = re.compile(
    r'\b(?:quarterly (?:results|earnings)|financial results|earnings results|'
    r'acquisition|acquires?|merger|revenue guidance|capital expenditure|'
    r'capacity expansion|data cent(?:er|re) expansion)\b|決算|買収|売上高|設備投資', re.I)
CTA = re.compile(
    r'\b(?:sign up|register (?:now|today|here)|learn more|find out more|'
    r'read more|click here|apply (?:now|here)|join us)\b|'
    r'申[込し]込み?は?こちら|申し込みはこちら|詳細はこちら|登録はこちら|詳しくはこちら', re.I)
URL = re.compile(r'https?://\S+', re.I)


def eligible(title):
    if not title.strip():
        return False
    promotion = PROMOTION.search(title)
    material = MATERIAL.search(title)
    return not promotion or bool(material and material.start() < promotion.start())


def headline(title):
    """Remove promotional tails and raw URLs without changing reported facts."""
    # PRO audit, Nov 29: X posts arrive HTML-escaped ("Partnerships &amp; Cloud" was shown as is on ハイテク速報).
    title = html.unescape(title)
    title = CTA.split(title, maxsplit=1)[0]
    title = URL.sub('', title)
    return ' '.join(title.split()).strip(' .。:：;；-–—')


DISPLAY_LIMIT = 180


def display_headline(title, limit=DISPLAY_LIMIT):
    """The public headline, at most ``limit`` characters (the site's validator allows 180).

    PRO audit, Nov 29: a long X post was cut at exactly 180 characters, mid-word ("…getting retailers read" for "ready").
    A longer headline now ends at the last whole word that fits, followed by "…", so a cut is never read as the text."""
    text = headline(title)
    if len(text) <= limit:
        return text
    cut = text[:limit - 1]
    space = cut.rstrip().rfind(' ')
    # Text without spaces (Japanese) is cut at the limit; a word is never cut when a space allows it.
    if space >= limit // 2:
        cut = cut[:space]
    return cut.rstrip(' ,.;:、，。・-–—') + '…'
