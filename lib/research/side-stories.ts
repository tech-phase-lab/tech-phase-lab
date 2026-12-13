/** Weekly round-ups, minor robotaxi service-area changes and third parties' reactions are not news about the company (owner, Dec 13:
 * ハイテク速報 listed 「今週の米株：ブロードコム、チューイー、AVAVが上昇」 (HDFC Sky's "US Stocks This Week: Broadcom, Chewy, AVAV Rally"),
 * 「今週注目のテクノロジーニュース：エヌビディア、ブロードコム、アドビに注目」, 「ウェイモ、タンパのサービス地域を拡大」 and
 * 「ブルックリンのパイオニア・ワークス、パランティアのパーティー開催に深く謝罪」 (TechCrunch's "Brooklyn's Pioneer Works says it's ‘deeply
 * sorry' for hosting Palantir party")). Matched on the English title:
 * - WEEKLY_ROUNDUP_EN: weekly round-ups and previews ("US Stocks This Week:", "stocks that rose this week", "tech news to watch this week",
 *   "… and More to Watch This Week", "Mag 7 Voices This Week", "this week in tech", "week ahead:", weekly gainers and losers);
 * - ROUNDUP_LIST_EN (case-sensitive): a label, a colon and three or more names that merely rise, fall or are "in focus",
 *   with nothing after but "this week" or "today" ("…: Broadcom, Chewy, AVAV Rally", "…: Nvidia, Broadcom, Adobe in Focus"); a list
 *   followed by a reason ("Chip stocks: Nvidia, AMD and Intel fall on export curbs") or with no such word ("TWSE Foreign Holding
 *   Weekly (Nov 27th): TSMC, MediaTek, …") is kept;
 * - ROBOTAXI_AREA_EN: a robotaxi service growing its service area or coverage inside a city it already serves ("Waymo expands Tampa service
 *   area", "… grows coverage to 90 square miles"); a launch in a new city ("Waymo launches in Miami", "Waymo expands to three new cities")
 *   is kept;
 * - THIRD_PARTY_REACTION_EN: a venue, artist or other third party apologising for, or facing a backlash over, hosting or accepting the
 *   company ("… ‘deeply sorry' for hosting Palantir party", "artists boycott venue after it hosted …"); the company's own apology ("Microsoft
 *   apologizes for Azure outage") is kept.
 * SIDE_STORY_JA holds the same kinds as they were translated, for rows already stored. The English patterns are WEEKLY_ROUNDUP_EN,
 * ROUNDUP_LIST_EN, ROBOTAXI_AREA_EN and THIRD_PARTY_REACTION_EN in scripts/research/company_wire.py, which drops such headlines before
 * translation; keep them in step (a test compares them). */
export const WEEKLY_ROUNDUP_EN = new RegExp([
  String.raw`^\s*(?:(?:US|U\.S\.|American|Wall Street|global|tech|chip|AI)\s+)?(?:stocks?|shares|equities|markets?)\s+(?:this|last|of the|for the)\s+week\s*[:|–—-]`,
  String.raw`|\b(?:stocks|names|tickers)\s+(?:that|which)\s+(?:rose|rallied|gained|jumped|climbed|soared|surged|fell|dropped|slid|sank|tumbled|plunged|moved)\b.{0,30}\bweek\b`,
  String.raw`|\b(?:week.s|weekly)\s+(?:top\s+|biggest\s+|best\s+|worst\s+)?(?:gainers|losers|winners|movers|performers)\b`,
  String.raw`|\b(?:top|biggest|best|worst)\s+(?:\d+\s+)?(?:gainers|losers|performers)\s+(?:of\s+)?(?:this|last|the)\s+week\b`,
  String.raw`|\b(?:tech(?:nology)?|AI|chip|semiconductor|market|stock|business|earnings)\s+news\s+(?:to\s+watch|to\s+know|of\s+the\s+week|this\s+week|for\s+the\s+week)\b`,
  String.raw`|\b(?:key|top|big|major|biggest)\s+(?:tech(?:nology)?\s+|AI\s+|market\s+)?(?:news|stories|headlines)\s+(?:this|of\s+the|for\s+the)\s+week\b`,
  String.raw`|\band\s+more\s+to\s+watch\b|\bto\s+watch\s+(?:this|next)\s+week\b|\bvoices\s+this\s+week\b`,
  String.raw`|\b(?:this|next|the)\s+week\s+(?:ahead\s+)?in\s+(?:tech|AI|stocks|markets|chips|semis)\b|^\s*(?:the\s+)?week\s+ahead\b|\bweek\s+ahead\s*[:|–—-]`,
].join(""), "i");
const NAME = String.raw`[A-Z][\w.&'’-]*(?:\s[A-Z][\w.&'’-]*)?`;
export const ROUNDUP_LIST_EN = new RegExp([
  String.raw`^[^:：]{3,70}[:：]\s*(?:[Ss]potlight on\s+|[Ff]ocus on\s+)?${NAME},\s+${NAME}(?:,\s+|,?\s+(?:and|&)\s+)${NAME}`,
  String.raw`(?:,\s+(?:(?:and|&)\s+)?${NAME}|,?\s+(?:and|&)\s+${NAME})*`,
  String.raw`(?:\s+(?:[Rr]all(?:y|ies)|[Rr]ises?|[Gg]ains?|[Jj]umps?|[Cc]limbs?|[Ss]urges?|[Ss]oars?|[Ff]alls?|[Dd]rops?|[Ss]lides?|[Ss]inks?|[Tt]umbles?|[Ll]eads?`,
  String.raw`|[Ii]n [Ff]ocus|[Ii]n the [Ss]potlight|[Uu]nder the [Ss]potlight|[Ii]n [Vv]iew|[Tt]o [Ww]atch)\b(?:\s+(?:[Tt]his|[Ll]ast)\s+[Ww]eek|\s+[Tt]oday|\s+(?:[Oo]n\s+)?(?:Mon|Tues|Wednes|Thurs|Fri)day)?\s*[.!]?\s*$)`,
].join(""));
export const ROBOTAXI_AREA_EN = new RegExp([
  String.raw`\b(?:Waymo|Zoox|Cruise|robo-?taxis?|driverless|self-driving|autonomous (?:ride|vehicle|car)s?)\b.{0,80}`,
  String.raw`\b(?:expand\w*|extend\w*|grow\w*|widen\w*|enlarg\w*|broaden\w*|doubl\w*)\b.{0,60}`,
  String.raw`\b(?:service (?:area|zone|territory|map|footprint|boundar\w+)|coverage(?: area| zone| map)?|operating (?:area|zone)|geofence|square[- ]miles?)\b`,
  String.raw`|\b(?:expand\w*|extend\w*|grow\w*|widen\w*|enlarg\w*|broaden\w*|doubl\w*)\b.{0,40}\b(?:robo-?taxis?|driverless|self-driving|Waymo|Zoox)\b.{0,30}`,
  String.raw`\b(?:service (?:area|zone|territory|map|footprint)|coverage(?: area| zone| map)?|operating (?:area|zone)|geofence)\b`,
  String.raw`|\b(?:Waymo|Zoox|Cruise)\b.{0,40}\b(?:expand\w*|extend\w*|grow\w*)\s+(?:its\s+)?[A-Z][\w.'’-]*(?:\s[A-Z][\w.'’-]*)?\s+(?:robotaxi\s+)?(?:service|coverage)\s*$`,
].join(""), "i");
export const THIRD_PARTY_REACTION_EN = new RegExp([
  String.raw`\b(?:apologi[sz](?:e|es|ed|ing)|apology|sorry|regrets?)\b.{0,40}\b(?:for|over|after)\s+(?:hosting|holding|throwing|renting|accepting|sponsoring|inviting|booking)\b`,
  String.raw`|\b(?:backlash|boycott\w*|outcry|protests?|open letter|fallout)\b.{0,60}\b(?:after|over|for)\s+(?:(?:it|they)\s+)?(?:hosting|hosted|holding|held|throwing|threw|renting|rented|accepting|accepted|booking|booked|sponsoring|sponsored)\b`,
].join(""), "i");
/** The same kinds as they were translated (rows stored before the English patterns dropped them). */
export const SIDE_STORY_JA = new RegExp([
  String.raw`^\s*今週の(?:米株|米国株|株式|株|市場|マーケット)\s*[：:]|今週(?:の)?注目(?:の)?(?:テクノロジー|テック|ハイテク|AI|株式|市場)?(?:ニュース|銘柄|株)|今週(?:上昇|下落|値上がり|値下がり|急騰|急落)した(?:銘柄|株)`,
  String.raw`|週間(?:上昇|下落|値上がり|値下がり)(?:率)?(?:ランキング|上位|銘柄)|今週の(?:マグ7|マグニフィセント7|M7)の声`,
  String.raw`|(?:ウェイモ|ズークス|ロボ(?:ット)?タクシー|自動運転(?:タクシー|車)?|無人タクシー).{0,40}(?:サービス|運行|営業|対象)(?:地域|エリア|区域|範囲)(?:を)?(?:拡大|拡張|広げ|倍増)`,
  String.raw`|(?:開催|主催|受け入れ|貸し出し|会場提供)(?:した(?:こと)?)?(?:に|を|について)(?:深く|心から)?(?:謝罪|陳謝|お詫び|おわび)`,
].join(""));
export const SIDE_STORY = [WEEKLY_ROUNDUP_EN, ROUNDUP_LIST_EN, ROBOTAXI_AREA_EN, THIRD_PARTY_REACTION_EN, SIDE_STORY_JA];
export const sideStory = (text: string) => SIDE_STORY.some(pattern => pattern.test(text));
