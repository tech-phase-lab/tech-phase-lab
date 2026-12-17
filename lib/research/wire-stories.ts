import type { Language } from "./data";
import type { CompanyWireItem } from "./company-wire.ts";
import { tidyJapanese } from "./ja-text.ts";
import { calendarEvents, dateOnlyEarnings } from "./calendar.ts";
import { CONTRIBUTOR_OPINION_EN } from "./contributor-opinion.ts";
import { MARKETING_SHOWCASE_EN, MARKETING_SHOWCASE_JA } from "./marketing-showcase.ts";
import { FEATURE_STORY_EN, FEATURE_STORY_JA } from "./feature-story.ts";
import { SIDE_STORY } from "./side-stories.ts";
import { offSubject } from "./company-subjects.ts";
import { nonUsName } from "./non-us-names.ts";
import companySubjects from "./company-subjects.json" with { type: "json" };

/** Company headlines as stories (owner, Oct 17): the same story arrives for several companies and from
 * several publishers, and the lists showed it five times. One story is one row, listing every company it
 * names; headlines that are not news about the company (community posts, "stocks to buy" lists, fund
 * trades) are left out. */
export type WireStory = { id: string; tickers: string[]; title: string; url: string; publisher: string; origin: CompanyWireItem["origin"]; at: string; /** One line for the news band, in the shown language, when made (Japanese since Nov 5, English since Dec 6). */ short?: string; /** The Stock News API's sentiment, when known (topics page). */ sentiment?: CompanyWireItem["sentiment"] };

/** PRO audit, Nov 29 (ハイテク速報 listed "Black Friday Nintendo deals are still live" and "SanDisk … Drops by $111 for Cyber Monday" as SNDK
 * news, and "Surface Laptop 8 … drops to lowest price yet on Amazon" as MSFT news): a shopping deal is not news about the company whose
 * product is on sale. Only a seasonal sale named beside "deal / sale / discount", a price drop at a retailer or for a sales day, or "lowest
 * price yet / all-time low on Amazon" is caught; a business deal ("Palantir signs $300M deal with Poland") and Black Friday spending figures
 * are kept. Read against the English title (Japanese titles are judged by their English original). The same pattern is RETAIL_DEAL_EN in
 * scripts/research/company_wire.py, which drops such headlines before translation; keep the two in step (a test compares them). */
export const RETAIL_DEAL = new RegExp([
  String.raw`\b(?:Black Friday|Cyber Monday|Prime Day|Boxing Day)\b.{0,80}\b(?:deals?|on sale|sale|discount(?:s|ed)?|\$\d[\d.,]* off)\b`,
  String.raw`|\b(?:deals?|on sale|discount(?:s|ed)?)\b.{0,80}\b(?:Black Friday|Cyber Monday|Prime Day|Boxing Day)\b`,
  String.raw`|\b(?:drops?|falls?|down) (?:to|by) (?:its |an? )?(?:lowest price|all-time low|\$\d[\d.,]*)\b.{0,40}`,
  String.raw`\b(?:on Amazon|at (?:Amazon|Best Buy|Walmart|Target)|for (?:Black Friday|Cyber Monday|Prime Day))\b`,
  String.raw`|\blowest price (?:yet|ever)\b|\ball-time low on (?:Amazon|Best Buy|Walmart|Target)\b|\bis on sale (?:at|for) \$`,
].join(""), "i");

/** PRO audit, Nov 29 (follow-up): MarketBeat's filing templates filled ハイテク速報 with fund position changes ("19,257 Broadcom Inc. $AVGO
 * Shares Bought by WCG Wealth Advisors LLC", "Unisphere Establishment Sells 13,600 Shares of Broadcom Inc. $AVGO", "Broadcom Inc. $AVGO
 * Stock Holdings Reduced by Inspire Advisors LLC") and a moving-average template ("Share Price Crosses Above 200-Day Moving Average"):
 * not news about the company. Only those templates are caught: an insider's sale ("Palantir CEO Alexander Karp Sold $75.12 Million in
 * Shares") and reports on funds as a group ("Hedge Funds Boost Micron Stakes Amid Chip Selloff") are kept. The same pattern is
 * FUND_HOLDINGS_EN in scripts/research/company_wire.py, which drops such headlines before translation; keep the two in step (a test
 * compares them). */
export const FUND_HOLDINGS = new RegExp([
  String.raw`\b(?:Shares|Stake|Position|Holdings)\s+(?:Bought|Purchased|Acquired|Newly Acquired|Sold|Lifted|Increased|Raised|Boosted|Reduced|Lowered|Trimmed|Cut|Decreased)\s+by\b`,
  String.raw`|\b(?:LLC|L\.?P\.?|Management|Advisors|Advisers|Partners|Capital|Investments?|Wealth|Trust|Establishment)\s+(?:Acquires|Buys|Purchases|Sells|Trims|Boosts|Raises|Lifts|Increases|Reduces|Lowers|Cuts)`,
  String.raw`\s+(?:(?:New\s+)?\d[\d,]*\s+Shares|(?:Its\s+|New\s+)?(?:Stake|Position|Holdings))\b`,
  String.raw`|\bShare Price Crosses (?:Above|Below)\b.{0,40}\bMoving Average\b`,
].join(""), "i");

/** Audit Dec 8 (A3): an insider's share filing ("Form 4 Sandisk Corp For: Dec 03 Filed by: Goeckeler David", shown as 「フォーム4提出：
 * 12月3日、…による」; a chief legal officer's gift of 9,448 shares to a charitable fund; a CTO's shares withheld for taxes) is not ハイテク速報:
 * the filings are on クジラの足あと. A report that only names an insider's sale is kept (Nov 29). The same pattern is INSIDER_FILING_EN in
 * scripts/research/company_wire.py, which drops such headlines before translation; keep the two in step (a test compares them). */
export const INSIDER_FILING = new RegExp([
  String.raw`(?:^|\s)Form\s+(?:3|4|5|144)(?:/A)?(?![\w-])`,
  String.raw`|\b(?:donat(?:es?|ed|ing)|gift(?:s|ed|ing)?|contribut(?:es?|ed|ing))\b.{0,40}\bshares?\b.{0,60}\b(?:charit\w*|foundation|donor[- ]advised|fund)\b`,
  String.raw`|\bshares?\b.{0,60}\bwithh(?:e|o)ld\w*\b.{0,40}\btax(?:es)?\b|\bwithh(?:e|o)ld\w*\b.{0,40}\bshares?\b.{0,40}\btax(?:es)?\b`,
  String.raw`|\btax withholding\b.{0,40}\bshares?\b|\bshares?\b.{0,40}\btax withholding\b`,
].join(""), "i");
/** The Japanese wording of the same filings, for a stored Japanese headline (「サンディスク、フォーム4提出」「法務責任者が9448株を慈善基金に寄付」). */
const INSIDER_FILING_JA = /フォーム\s?(?:3|4|5|144)(?![0-9])|株.{0,16}(?:慈善|財団|基金).{0,8}寄付|(?:納税|税金).{0,16}株.{0,8}(?:差し引|源泉|保留)|株.{0,16}(?:納税|税金).{0,12}(?:差し引|源泉|保留)/;

/** A law firm advertising a shareholder investigation or class action is not news, whatever the firm (owner, Nov 15: 注目トピック showed
 * 「GILT投資家にSBS法律事務所と…詐欺調査参加の機会」). Caught by the firm's name or by the solicitation wording, in English or Japanese;
 * news about a lawsuit itself ("SEC sues …", "Intel shareholders sue after 29% drop") is kept. The same patterns are
 * LAW_FIRM_SOLICITATION in scripts/research/company_wire.py, which drops such headlines before translation; keep the two in step. */
export const LAW_FIRM_SOLICITATION = new RegExp([
  String.raw`\b(?:Rosen Law|Pomerantz|Faruqi|Bragar,? Eagel|Levi (?:&|and) Korsinsky|Bronstein,? Gewirtz|Glancy,? Prongay|Kessler,? Topaz|Robbins Geller`,
  String.raw`|Robbins LLP|Schall Law|Gross Law|Portnoy Law|Kirby McInerney|Howard G\. Smith|Frank R\. Cruz|Bernstein Liebhard|Bernstein Litowitz|Hagens Berman`,
  String.raw`|Block (?:&|and) Leviton|Johnson Fistel|Holzer (?:&|and) Holzer|Edelson Lechtzin|Halper Sadeh|Ademi (?:Firm|LLP|& O)|Monteverde (?:&|and) Associates`,
  String.raw`|Brodsky (?:&|and) Smith|Rigrodsky|Wohl (?:&|and) Fruchter|Kahn,? Swick|Lieff Cabraser|Labaton|Saxena White|Scott\+Scott|Berger Montague`,
  String.raw`|Bleichmar,? Fonti|Lowey Dannenberg|Wolf Haldenstein|Kaskela|Khang (?:&|and) Khang|Grabar Law|Squitieri|DJS Law|SBS (?:Law|Legal))\b`,
  String.raw`|\bwith (?:the )?SBS\b|\b(?:law firm|law offices?)\b.{0,120}\b(?:investors?|shareholders?|stockholders?|investigation|class action)\b`,
  String.raw`|\b(?:investors?|shareholders?|stockholders?|investigation|class action)\b.{0,120}\b(?:law firm|law offices?)\b`,
  String.raw`|\b(?:investors?|shareholders?|stockholders?)\b.{0,100}\b(?:encouraged|urged|reminded|opportunity|have until)\b.{0,40}\bto (?:contact|join|participate|inquire|discuss|learn more|secure|seek)\b`,
  String.raw`|\b(?:encourages?|urges?|reminds?)\b.{0,60}\b(?:investors|shareholders|stockholders)\b.{0,40}\bto (?:contact|join|participate|inquire|discuss|secure counsel|seek)\b`,
  String.raw`|\b(?:encourages?|urges?|reminds?) (?:shareholders|investors|stockholders)\b|\bsecure counsel\b`,
  String.raw`|\bopportunity to (?:join|lead|participate in)\b.{0,80}\b(?:investigation|lawsuit|class action|litigation)\b`,
  String.raw`|\b(?:join|participate in)\b.{0,80}\b(?:fraud investigation|securities (?:class action|lawsuit|litigation|fraud)|class action)\b`,
  String.raw`|\binvestigat(?:ion|ions|es|ing)\b.{0,60}\bon behalf of\b.{0,40}\b(?:investors|shareholders|stockholders)\b`,
  String.raw`|\b(?:class action|lawsuit|lead plaintiff|securities (?:suit|litigation))\b.{0,100}\bdeadline\b|\bdeadline\b.{0,100}\b(?:class action|lawsuit|lead plaintiff)\b`,
  String.raw`|\b(?:deadline|investor|shareholder|stockholder) alert\b|\blead plaintiff\b|\bclass period\b`,
  String.raw`|\b(?:investors?|shareholders?|stockholders?) (?:who|that) (?:lost|suffered|incurred)\b|\b(?:have you|did you) (?:lose|lost|suffer)\b`,
  String.raw`|\b(?:investors?|shareholders?) with (?:substantial |significant )?losses\b`,
  String.raw`|法律事務所|弁護士事務所|ロー・?ファーム|ブロンスタイン|ローゼン法律|ポメランツ|株主に対し.{0,20}(?:調査|問い合わせ)`,
  String.raw`|(?:調査|集団訴訟|訴訟)(?:へ|に)?の?参加|(?:投資家|株主)(?:に|へ)(?:対し(?:て)?)?.{0,20}(?:呼びかけ|呼び掛け|参加を促|連絡を促|問い合わせを)`,
  String.raw`|集団訴訟.{0,30}(?:期限|締め?切|参加|呼びかけ|原告募集|主導)|(?:期限|締め?切り?).{0,20}集団訴訟|株主向け警告|リード原告|主任原告`,
  String.raw`|損失を(?:被った|出した|抱えた|受けた)(?:投資家|株主)`,
].join(""), "i");
export const lawFirmSolicitation = (text: string) => LAW_FIRM_SOLICITATION.test(text);

/** Market live blogs and wraps, stock-picking lists, explainers and opinion are not news about the company (owner, Nov 20:
 * 「いらないニュース全排除で」 — 速報 showed 「株式市場本日：…（ライブ中継）」, 「TSMCを超えて：注目すべき台湾の小型テクノロジー株3銘柄」,
 * 「サンディスク株が8分割—投資家にとっての意義とは」, 「インテル18A対TSMC N2：チップの主張の読み方」 and
 * 「AnthropicのIPO：その支出約束が…に意味すること」). Only wording that a report of a concrete event (results, guidance, a deal, a
 * launch, a ruling, a rating or target change, a hire, a filing) does not use is listed. LOW_VALUE, LOW_VALUE_SOFT and CONCRETE_EVENT are
 * LOW_VALUE_EN, LOW_VALUE_SOFT_EN and CONCRETE_EVENT_EN in scripts/research/company_wire.py, which drops such headlines before
 * translation; keep them in step (a test compares them). */
export const LOW_VALUE = new RegExp([
  String.raw`\bstock market (?:today|news today|live)\b|\bstocks? (?:today|live)\s*:`,
  String.raw`|^\s*(?:Dow Jones|Nasdaq|S&P 500|Stock|Stocks) futures\s*:|^\s*(?:market (?:open|close)|closing bell|opening bell|morning bid|markets? wrap)\s*:`,
  String.raw`|^\s*beyond [^:]{1,40}:|\b(?:\d{1,2}|two|three|four|five|six|seven|eight|nine|ten)\s+(?:[\w&.'’-]+\s+){0,4}(?:stocks|picks)\s+(?:to|for|that|worth|you|i)\b`,
  String.raw`|\bstocks? to (?:watch|buy|own|hold|consider|avoid|sell)\b|\bstock I.d (?:buy|own|hold)\b`,
  String.raw`|\bis (?:it|now) (?:a|the) (?:good |right |smart )?(?:buy|time to)\b|\bstock a buy\b|\bshould you (?:buy|sell|hold|invest|own|worry|be worried|panic|consider)\b`,
  String.raw`|\b(?:buy|sell|hold),? (?:or|and) (?:sell|hold|buy)\b|^\s*(?:prediction|opinion|analysis|commentary|explainer|my take)\s*:|\bbreakingviews\b`,
  String.raw`|^\s*dear\b|\bbetter buy\s*:|\b(?:no-brainer|screaming buy|millionaire|passive income)\b`,
  String.raw`|[.?!]\s+here.s (?:what(?! (?:really |actually )?(?:went wrong|happened|caused|we know|changed)\b)|how)\b`,
  String.raw`|\s[-–—]\s+(?:here.s (?:why|what happened)|should you (?:buy|sell)|time to (?:buy|sell))\b|\bshares gap (?:up|down)\b`,
  String.raw`|\((?:NASDAQ|NYSE|NYSEAMERICAN|AMEX|NYSEARCA):[A-Z.]+\).{0,80}\s[-–—]\s+what.s next\b`,
  String.raw`|\bGF (?:Score|Value|Rating)\b`,
  String.raw`|^\s*(?:what\b.{0,40}\bmeans?\s+(?:for|to)|what to know|how to (?:read|play|think about|invest|buy|trade|value))\b`,
  // Owner, Nov 24 (ハイテク速報「こういうニュースはいらない」): chart-of-the-day market recaps, options-chain and quote pages, social posts
  // ("@NVIDIAAI"), podcasts and webinars, stock price predictions and "I'd buy" pieces, and how-to tips.
  String.raw`|\bcharts? of the (?:day|week)\b|\btoday.s charts?\b|\bstocks that explain today.s market\b`,
  String.raw`|\boptions? chains?\b|\boptions spot-on\b|\b[A-Z]{1,6}\d{6}[CP]\d{8}\b|\b(?:interactive stock|seasonal returns) chart\b`,
  String.raw`|\bstock price,? news,? quote\b|\bquote (?:&|and) history\b|\bstock forum (?:&|and) discussion\b|\bquotes,? (?:&|and) charts\b`,
  String.raw`|(?:^|[\s(\[])@[A-Za-z_][A-Za-z0-9_]{2,}|\bpodcast\b|\bwebinar\b|\bfireside chat\b|\bepisode \d+\b`,
  String.raw`|\bstock (?:price )?(?:prediction|forecast)\b|\bI.d (?:still |also |happily |gladly )?(?:buy|sell|hold|own)\b|\bdeserves? (?:your )?attention\b|\bbargain buys?\b|^\s*(?:opinion|social buzz)\s*[:|]`,
  String.raw`|^\s*don.t (?:worry|panic|forget)\b|\btips (?:and|&) tricks\b|\bhere.s how to\b|\bstep[- ]by[- ]step\b`,
  // Owner, Nov 26 (速報 showed 「あなたのブースが待っています」：Denny'sがエヌビディアCEOジェンセン・フアンを歓迎): a restaurant or consumer brand's
  // stunt that merely names another company's CEO is not company news.
  String.raw`|\b(?:Denny.s|McDonald.s|Wendy.s|Burger King|Taco Bell|KFC|Starbucks|Chipotle|Domino.s|Pizza Hut|Subway|Popeyes|Krispy Kreme|Dunkin|IHOP|Waffle House`,
  String.raw`|Applebee.s|Chick-fil-A|In-N-Out|Shake Shack|Panda Express|diner|restaurant chain|fast[- ]food chain|(?:burger|pizza|coffee|donut|doughnut) chain)\b`,
  String.raw`.{0,60}\b(?:welcome[sd]?|congratulate[sd]?|celebrate[sd]?|honou?r(?:s|ed)?|salute[sd]?|toast(?:s|ed)?|troll(?:s|ed)?|roast(?:s|ed)?|thank(?:s|ed)?`,
  String.raw`|invite[sd]?|pays? tribute|shouts? out|gives?|offers?)\b(?! (?:its |a |the )?new (?:CEO|chief))`,
  String.raw`.{0,100}\b(?:CEO|founder|co-founder|chief executive|billionaire)\b`,
  // Owner, Nov 26 (「こういう関係のない記事はまだまだたくさんある」, audit of the served feed): investor-conference appearances, earnings-date
  // notices, option grants, leveraged-ETF promotions, partner-of-the-year and other awards (not a contract award), TV show segment
  // tags ("… | Closing Bell") and mining-company financings carry no news about a watched company.
  String.raw`|\b(?:to|will) (?:present|participate|speak|host a fireside)\b.{0,20}\b(?:at|in)\b.{0,80}\bconferences?\b|\bannounces? participation (?:at|in)\b|\bparticipat(?:e|es|ion) (?:at|in) (?:the )?upcoming\b|\bupcoming (?:investor |industry )?conferences?\b`,
  String.raw`|\b(?:to|will) (?:report|announce|release)\b.{0,80}\b(?:results|earnings)\b.{0,40}\bon\s+(?:(?:Mon|Tues|Wednes|Thurs|Fri|Satur|Sun)day,?\s+)?(?:Jan|Feb|Mar|Apr|May|Jun|Jul|Aug|Sep|Oct|Nov|Dec)[a-z]*\.?\s+\d{1,2}\b|\bannounces? (?:the )?(?:timing|date) of\b.{0,60}\b(?:results|earnings)\b`,
  String.raw`|\bgrant of (?:incentive )?(?:stock )?options\b|\bgrants? (?:incentive )?stock options\b|\bleverage shares\b|\b[-−]?[1-3]X (?:long|short)\b`,
  String.raw`|\bpartner of the year\b|\b(?:wins?|won|receives?|received|earns?|earned|named (?:a |the )?(?:winner|recipient) of) (?:the |a |an )?(?:\d{4} )?(?:[\w&'’-]+ ){0,5}(?<!contract )awards?\b`,
  String.raw`|[|]\s*(?:closing bell|opening bell|bloomberg (?:tech|markets|surveillance|businessweek)|the close|balance of power|squawk box|power lunch)\s*$`,
  String.raw`|\b(?:Gold|Silver|Mining|Minerals|Metals|Lithium|Uranium|Copper|Exploration)\s+(?:Corp|Corporation|Inc|Ltd|Limited)\b|\bflow-through\b|\bFT (?:offering|units?)\b`,
].join(""), "i");
/** Nov 20 review: explainers, "- live", "here's the" and bull/bear-case wording drop a headline only when it reports no concrete event
 * (CONCRETE_EVENT: a company that launches, names, invests, buys, wins, raises, cuts, reports, files, sues, surges ..., or a price target or
 * rating change), so "AMD launches MI400: what it means for Nvidia" and "Intel names new CEO - live" are kept. LOW_VALUE drops anywhere. */
export const LOW_VALUE_SOFT = new RegExp([
  String.raw`[(\[]\s*live(?: updates?| coverage| blog)?\s*[)\]]|\blive (?:updates|coverage|blog)\b|[-–—:|]\s*(?:business |markets? |stock market )?live\s*$`,
  String.raw`|\bwhat\b.{0,40}\bmeans?\s+(?:for|to)\b`,
  String.raw`|\bhere.s (?:what(?! (?:really |actually )?(?:went wrong|happened|caused|we know|changed)\b)|how|the(?! (?:full |complete )?(?:statement|letter|memo|text|transcript|filing)\b))\b`,
  String.raw`|\bwhat (?:you|investors|shareholders|traders|buyers) (?:need|should|must|ought|have) to know\b|\bwhat to know\b|\beverything (?:you|investors) need to know\b`,
  String.raw`|\bhow to (?:read|play|think about|invest(?: in)?|buy|trade|value|approach|navigate|position)\b`,
  String.raw`|\b(?:bull|bear) case\b|\s[-–—]\s+what.s next\b`,
  // Owner, Nov 24: "what changed / what's behind" teasers ("ASML Stock What Changed After Nvidia CEO Return"), interviews and Windows
  // interface trivia ("… vertical taskbars …"), unless a concrete event is reported.
  String.raw`|\bwhat(?:.s| has)? changed\b|\bwhat.s (?:behind|going on|driving)\b|\bwhat (?:sent|lifted|drove|pushed)\b`,
  String.raw`|\binterview with\b|\binterview\s*[:|]|\|\s*interview\b|\bsits down with\b|\bin conversation with\b|\bchats with\b`,
  String.raw`|\b(?:vertical )?taskbars?\b|\bstart menu\b|\bfile explorer\b|\bcontext menu\b|\bsnipping tool\b|\bwallpapers?\b|\bdark mode\b`,
  // Owner, Nov 26 (速報 showed 「中国関連企業幹部とエヌビディアのもう一つの関係」): "another connection" / "X's other relationship" teasers
  // name no fact, and nor does celebrity trivia (leather jackets, autographs, selfies), unless a concrete event is reported.
  String.raw`|\b(?:another|(?:the|his|her|its|their) other|one more|(?:a |the )?(?:hidden|secret|little-known|unexpected|surprising|curious|strange|odd))\s+`,
  String.raw`(?:[\w'’-]+\s+){0,2}(?:connections?|links?|ties|relationships?|side)\b|.s other (?:[\w'’-]+ )?(?:connections?|links?|ties|relationships?)\b`,
  String.raw`|\b(?:leather jackets?|autographs?|selfies?)\b`,
  // Owner, Nov 26 (audit): local human-interest stories ("A Man in Denver Has Been Throwing Eggs at Waymo Vehicles"), a former
  // employee's opinion, game sequels and remasters, "key reasons behind" teasers, "where the market may be …" commentary and TV
  // soundbites ("Mulvaney: Trump 'Reading the Room Wrong' on Huang"), unless a concrete event is reported.
  String.raw`|^\s*(?:a|an|one) (?:man|woman|teen(?:ager)?|boy|girl|person|driver|couple|family|student|grandmother|grandfather|mom|dad) (?:in|from) [A-Z]`,
  String.raw`|^\s*(?:a )?former [\w&.'’-]+ (?:engineer|employee|executive|exec|staffer|worker|insider|manager|designer|researcher|intern)s? (?:says|warns|thinks|believes|explains|predicts|claims)\b`,
  String.raw`|\bsequel\b|\bremaster(?:s|ed)?\b|\bkey reasons?\b|\breasons? behind\b|^\s*where (?:the )?(?:market|markets|investors|stocks)\b`,
  String.raw`|^\s*(?!(?:exclusive|breaking|update|updated|report|sources?|watch|live)\b)[A-Z][A-Za-z'’.-]+(?:[- ][A-Z][A-Za-z'’.-]+)?\s*:\s.{0,80}[‘“'\x22][^‘’“”\x22]{3,60}[’”'\x22]`,
].join(""), "i");
export const CONCRETE_EVENT = new RegExp([
  String.raw`\b(?!(?:How|Time|What|Why|When|Where|Who|Here|Stock|Stocks|Shares|Has|Have|Had|Is|Are|Was|Were|Be|It|I|You|We|They|He|She)\b)[A-Z][\w&.'’-]*\s+(?:to\s+|will\s+)?(?:[Ll]aunch(?:es|ed)?|[Nn]ames|[Nn]amed|[Ii]nvest(?:s|ed)?|[Bb]uys|[Bb]uy|[Bb]ought|[Aa]cquires?|[Aa]cquired`,
  String.raw`|[Ww]ins|[Ww]in|[Ww]on|[Rr]aises|[Rr]aised|[Cc]uts|[Cc]ut|[Ll]owers|[Ll]owered|[Uu]pgrades|[Uu]pgraded|[Dd]owngrades|[Dd]owngraded`,
  String.raw`|[Rr]eports|[Rr]eported|[Bb]eats|[Mm]isses|[Mm]issed|[Aa]nnounces|[Aa]nnounced|[Ff]iles|[Ff]iled|[Aa]pproves|[Aa]pproved|[Bb]ans|[Bb]anned`,
  String.raw`|[Ss]ues|[Ss]ued|[Aa]grees|[Aa]greed|[Ss]urges|[Ss]urged|[Pp]lunges|[Pp]lunged)\b`,
  String.raw`|\b(?:[Pp]rice [Tt]arget|[Tt]arget [Pp]rice|PT)\b|\b(?:[Uu]pgrade[sd]?|[Dd]owngrade[sd]?)\b`,
].join(""));
/** The same kinds of headline in Japanese, for a translated title whose English wording differs (owner, Nov 20). */
const LOW_VALUE_JA = /株式市場(?:本日|今日)|(?:本日|今日)の株式市場|[(（]\s*ライブ(?:中継|更新|ブログ)?\s*[)）]|ライブ(?:中継|更新|ブログ)\s*$|注目すべき.{0,30}(?:銘柄|株)|買うべき.{0,20}(?:銘柄|株)|(?:銘柄|株)\d+選|(?:意味|意義)(?:とは|するもの)|(?:意味|意義)すること\s*$|の読み方|知っておくべき(?:こと|点)|投資家が知るべき|(?:にとっての意味|に与える影響とは|が意味すること|は何を意味|にとって何を意味)\s*$|オプション[・･]?チェーン|(?:本日|今日)のチャート|ポッドキャスト|ウェビナー|何が変わった|タスクバー|(?:^|[\s。、])@[A-Za-z_][A-Za-z0-9_]{2,}|もう一つの(?:関係|つながり|繋がり|接点|顔|側面)|(?:意外|隠れた|知られざる|秘密)(?:な|の)?(?:関係|つながり|繋がり|接点)|(?:デニーズ|Denny.s|マクドナルド|ウェンディーズ|バーガーキング|タコベル|ケンタッキー|KFC|スターバックス|チポトレ|ドミノ[・･]?ピザ|ピザハット|ダイナー|レストランチェーン|ファストフード)(?:が|は).{0,40}(?:CEO|創業者).{0,30}(?:歓迎|祝福|祝|称え|たたえ|感謝|招待)|革ジャン|レザージャケット|自撮り/; // @handles: teasers whose answer is in an article we do not carry (owner, Oct 26); もう一つの関係 teasers, brand stunts naming a CEO and celebrity trivia (owner, Nov 26)
/** GuruFocus templates ("GF Score", "GF Value"), as they were translated (owner, Nov 21). */
const GF_TEMPLATE_JA = /GF\s?(?:評価|スコア|バリュー|レーティング)/;
const lowValueEn = (text: string) => LOW_VALUE.test(text) || ((LOW_VALUE_SOFT.test(text) || MARKETING_SHOWCASE_EN.test(text) || FEATURE_STORY_EN.test(text)) && !CONCRETE_EVENT.test(text));
/** ``english`` is the English headline of a translated ``text``: a Japanese explainer phrase is not dropped when the English one reports an event. */
export const lowValue = (text: string, english = text) => lowValueEn(text) || GF_TEMPLATE_JA.test(text) || ((LOW_VALUE_JA.test(text) || MARKETING_SHOWCASE_JA.test(text) || FEATURE_STORY_JA.test(text)) && !CONCRETE_EVENT.test(english));

const NOT_NEWS = [
  /\$[^$\n]{1,80}\([A-Z.]{1,8}\.US\)\$/,                       // community posts: $NVIDIA (NVDA.US)$
  /\bNet ETF (?:Buying|Selling)\b|\bETFs? Are (?:Buying|Selling)\b|^Lobbying Update\b/i,
  /\b(?:ETF|Trust|Fund)\b.{0,60}\b(?:Buys|Sells|Bought|Sold)\b.{0,60}\bon\b/i,
  /\bZacks (?:Analyst Blog|Investment Ideas)\b|\bTake five\b|\blifetime access\b|\bfor one \$\d+ payment\b|\bBC-Most Active\b/i,
  /\bForecast\s+[—–-]\s+Price Target\b|\bPrediction for 20\d\d\b/i,
  /\b\d+ (?:Top |Best )?(?:AI |Tech |Dividend |Growth )?Stocks? (?:to Buy|You Can)\b|\bBest .{0,24}Stocks? to Buy\b|\bBetter (?:AI |Tech )?Stock:|\bToo Late to Buy\b|\bBuy Now and Hold\b|\bShould You Buy\b|\bDon.t miss\b/i,
  /\bETFs?\b.{0,50}\b(?:buy|buys|smartest|best)\b|\b(?:buy|buys)\b.{0,30}\bETFs?\b|\b(?:if|when) (?:you|the stock market).{0,40}(?:\$1,?000\b|\bcrash|\bplunge)|\bhistory shows\b/i, // "buy these ETFs" advice: no detail to open
  /\bDisney\b.{0,40}\bCharacter\.AI\b/i,
  /株式市場の暴落.{0,20}ETF|ETFを買い|ETFが最も賢い|ディズニー.{0,10}Character\.AI/,
  /\bhere.s why\b|\bthis is why\b|\bthe (?:real |main |simple |surprising )?reasons? (?:why|that|behind)\b|\b(?:and )?why\b.{0,80}\b(?:reasons?)\b/i, // teasers whose answer is not in the headline
  /\?\s*$/, // a headline that asks a question has no fact in it
  /[？?]\s*$/,
  /^why\b/i, // "Why …" headlines give the reason only in the article
  /^なぜ|のか$|でしょうか$|だろうか$/,
  /理由$|その理由|理由とは|なぜ.{0,40}[？?]$/,
  /\bbuying opportunit(?:y|ies)\b|\bbuy the dip\b|\btime to buy\b|買いの機会|買い時|買い場|押し目買い/i, // opinion pieces that argue for buying carry no news fact
  /逃した[?？]|見逃さない(?:よう|で)|お気に入りの恐竜/,
  /\bweek in review\b|\bweekly (?:news )?(?:roundup|digest|recap|wrap)\b|\bthis week(?:['’]s)? (?:top|key|main|biggest|major)\b|\bwhat happened this week\b|今週の(?:主な)?(?:動向|ニュース|まとめ)|週間(?:まとめ|ニュース|動向)/i, // weekly digests read as a teaser for a longer piece
  /(?:\b(?:EUR|GBP|CHF)\s?\d[\d.,]*|\d[\d.,]*\s?(?:EUR|GBP|CHF)\b|(?:ユーロ|ポンド)\s?\d[\d.,]*).{0,12}(?:で取引|\btrad)|\btrad\w*\b.{0,24}\b(?:EUR|GBP|CHF)\s?\d/i, // a foreign-currency quote, not news
  LAW_FIRM_SOLICITATION, // law-firm solicitations (owner, Oct 26; any firm or wording, Nov 15)
  /\b(?:tracking|following|eyeing)\b.{0,50}\bearnings\b|決算を追う|ウォール街が(?:ラリー|反発|続伸|下落|急落)|\bWall Street (?:rallies|rally mode|slides|falls|climbs|stabili[sz]es)\b/i, // other companies' earnings round-ups and market-wide wraps
  /\bearnings preview\b|\b(?:Q[1-4]|quarter(?:ly)?) (?:earnings )?preview\b|\bwhat to (?:expect|watch)\b|\bwhat (?:investors )?should (?:you )?expect\b|\bkey things to watch\b|\b(?:set|slated|scheduled) to (?:report|release|announce)\b.{0,60}\btomorrow\b|\b(?:reports?|releases?) (?:Q[1-4]|\w+ quarter) (?:results|earnings) tomorrow\b|決算[：:].{0,30}(?:注目点|注目すべき点|何を期待|期待すべき|予想される)|決算.{0,40}(?:注目点|注目すべき点|期待すべきか|予想される内容)\s*$|が明日.{0,24}(?:決算|結果)を?発表|決算(?:報告)?プレビュー|^注目の決算[：:]/i, // earnings previews and "what to expect" teasers (owner, Oct 27)
  /^\s*How\s+\S|(?:方法|やり方)(?:とは)?[。！?？]?\s*$/i, // "How X did Y" explainers ("…した方法"), not news (owner, Oct 28)
  /\bCVE-\d{4}-\d{4,}\b|\bCVSS\s?\d/i, // vulnerability database entries, not company news (owner, Oct 27)
  /(?:^|\s)(?:Form|Filing)\s+(?:6-K|8-K|10-Q|10-K|20-F|40-F)(?:\/A)?\b|(?:の|^)フォーム\s?(?:6-K|8-K|10-Q|10-K|20-F|40-F)(?:\/A)?(?![A-Za-z0-9])/i, // a bare SEC form notice ("… Form 6-K: October 28", "…のフォーム10-Q（9月30日分）"), not news (owner, Oct 28)
  /\bweekend trading\b|\bin (?:after|pre)-?(?:hours|market) trading\b.{0,20}\b(?:euros?|yen|pounds?)\b|\btrades? (?:at|for) [\d.,]+ (?:euros?|yen|pounds?)\b|週末取引|[\d.,]+\s?(?:ユーロ|ポンド)で取引/i, // price quotes in a foreign currency while the U.S. market is shut (owner, Oct 26)
  /決算説明会(?:で|での)(?:述べたこと|発言内容|の発言(?:内容|要旨)?|語ったこと|話したこと)|決算説明会の(?:書き起こし|トランスクリプト)|\bearnings call transcript\b|\bwhat\b.{0,60}\b(?:said|says|told)\b.{0,40}\b(?:earnings call|conference call)\b|\b(?:Q[1-4]|(?:first|second|third|fourth) quarter) (?:20\d\d )?earnings call (?:highlights|takeaways)\b/i, // call transcripts, mostly of other companies tagged to a watched one (owner, Oct 31)
  /(?:大きく|最も|大幅に)動いた(?:株式|株|銘柄)|\b(?:biggest|big|top) (?:stock )?(?:movers|moves)\b|\bstocks? (?:making|that made)\b.{0,30}\b(?:moves?|midday|premarket)\b|\b(?:midday|pre-?market|after-?hours) movers\b/i, // "stocks that moved most" roundups that merely list the company (owner, Oct 31)
  /\b[A-Z]{2,8}[:：]\d{2,6}\b/, // a stock-data page title carrying an exchange code ("… – BSESOF:1170")
  /(?:総資産|総負債|株主資本|\bTotal (?:Assets|Liabilities)|\bShareholders.? Equity)\s*[–—-]\s*\S/i, // financial-data pages, not news (owner, Oct 31)
  /シマンテック(?:の)?(?:脅威|保護)|\bSymantec (?:Protection|Threat|Security) (?:Bulletin|Intelligence|Report|Research)|\bProtection Bulletin\b/i, // vendor threat bulletins (owner, Oct 31)
  /唯一の疑問|疑問に答えられ|\b(?:only|one) (?:big |key |real )?question\b.{0,40}\b(?:investors?|unanswered|remains)\b|\b(?:doesn.t|does not|fail(?:s|ed)? to) answer\b.{0,40}\bquestion\b/i, // a teaser whose answer is not in the headline (owner, Oct 31)
  /(?:が|は|も|両社が|それぞれが).{0,40}(?:語った|述べた|話した|明かした)(?:内容|こと)[。.]?\s*(?:[(（][A-Z.]{1,6}\s*[:：]\s*[A-Za-z]{2,10}[)）])?\s*$|\bwhat\b.{0,60}\b(?:both|each|they|he|she)\b.{0,30}\b(?:said|says|told)\b|^\s*what\b.{0,60}\b(?:said|says|told)\b/i, // "what X said" summaries: no fact in the headline (owner, Oct 31)
  /【\s*20\d\d(?:年)?\s*】\s*$|\[\s*20\d\d\s*\]\s*$/, // a search-engine year tag glued on the end ("…チップ【2026年】")
  /Windows\s?1[01]\b.{0,60}(?:クラッシュダンプ|ブルースクリーン|ショートカット|隠し機能|長押し)|(?:電源ボタン|長押し).{0,40}Windows|\b(?:crash dumps?|blue screen|BSOD|keyboard shortcuts?)\b/i, // PC how-to trivia, not company news (owner, Oct 31)
  /(?:雇用統計|雇用情勢|非農業部門|消費者物価|\bCPI\b|\bFOMC\b).{0,14}(?:発表予定|公表予定|発表へ|控え|待ち)|来週.{0,10}(?:雇用統計|消費者物価|\bCPI\b|\bFOMC\b)|\b(?:jobs report|nonfarm payrolls?|CPI report|FOMC (?:meeting|decision))\b.{0,30}\b(?:next week|due|scheduled|ahead)\b|\b(?:next|this) week\b.{0,30}\b(?:jobs report|nonfarm payrolls?|CPI|FOMC)\b/i, // market-wide data calendar teasers, not company news (owner, Nov 2)
  /動画を(?:公開|投稿|アップロード|配信)|\b(?:publish(?:es|ed)?|post(?:s|ed)?|upload(?:s|ed)?|releases?)\s+(?:a |new |an )?(?:promo(?:tional)? )?videos?\b/i, // a company video, not news (owner, Nov 2)
  /真の(?:答え|理由|原因|狙い|価値)|\bthe (?:true|real) (?:answer|story)\b/i, // a teaser whose answer is not in the headline (owner, Nov 2)
  /\b(?:IDBI Capital|Motilal Oswal|ICICI Securities|Kotak Securities|Axis Securities|Nirmal Bang|Anand Rathi|HDFC Securities|Sharekhan|Emkay Global|Prabhudas Lilladher|Navin Fluorine|GE Vernova T&D India)\b|IDBIキャピタル|モティラル・オスワル|ICICIセキュリティーズ|コタック証券|ナビンフルオライド|(?:修正|改定)目標株価をチェック|\bcheck (?:out )?(?:the )?(?:revised|updated) target price\b/i, // Indian-market broker target pages, not news about the US company (owner, Nov 2)
  /(?:^|\s)#[A-Za-z0-9_]{3,}\s*$/, // a social-media hashtag glued on the end: promotional text, not a headline (owner, Nov 2)
  RETAIL_DEAL, // shopping deals on a company's products (PRO audit, Nov 29)
  FUND_HOLDINGS, // fund position-change and moving-average templates (PRO audit, Nov 29)
  INSIDER_FILING, INSIDER_FILING_JA, // insiders' share filings: on クジラの足あと, not ハイテク速報 (audit Dec 8, A3)
  ...SIDE_STORY, // weekly round-ups and name lists, robotaxi service-area changes, third parties' reactions (owner, Dec 13)
  // Owner, Dec 17 (「AVGOのニュースいらない」「これもいらない」): a crypto data site's page about a token that tracks the stock
  // ("Wrapped Broadcom Tokenized Stock (xStock): Funding, Investors, Team and Key Events") and "secret weapon" teasers
  // ("エヌビディアの秘密兵器ASML、突然トラブルに直面") are not company news.
  /\bTokeni[sz]ed Stocks?\b|\bxStocks?\b|\bFunding, Investors,? (?:and )?Team\b|トークン化(?:株式|株)|資金調達、投資家、チーム|\bsecret weapon\b|秘密兵器/i,
  // Owner, Dec 17 (「またGoogleのニュース…いらない。」): personal-wealth stories about an investor's old bet ("家族に伝わる25万ドルの習慣：
  // ジェフ・ベゾスの両親は1995年にアマゾンに賭け、彼は1998年にグーグルに賭け … メランダ・フレンチ・ゲイツより裕福に") name a company
  // without being news about it. Matched by the wealth comparison, a "family/money habit" or a bet placed before 2020, never by the company.
  /\b(?:richer|wealthier) than\b|\b(?:family|money|wealth|millionaire|billionaire) habits?\b|\$[\d,.]+\s?[KkMm]?\s(?:family\s)?habit\b|\bbet\b.{0,30}\bon [A-Z][\w.&'’-]*(?: [A-Z][\w.&'’-]*)? in (?:19\d\d|20[01]\d)\b|より(?:も)?裕福|(?:家族|一家|家庭)に伝わる.{0,20}習慣|(?:19\d\d|20[01]\d)年に.{0,30}に賭け/i,
  // Owner, Dec 17: a profile of who decides which projects survive ("Sergey Brin Is Deciding Which AI Projects Live or Die at Google: FT",
  // 「サージェイ・ブリン、GoogleでどのAIプロジェクトを存続させるか決定中」) reports a deliberation, not a decision. Only this story pattern.
  /\b(?:decid|choos|pick)\w* which\b.{0,60}\b(?:live or die|survives?)\b|どの.{0,30}を(?:存続|生き残ら)させるか(?:を)?(?:決定|決め|選)/i,
];
/** Owner, Nov 24 (ハイテク速報「こういうニュースはいらない」): Google News rows from social media and personal newsletters, opinion and
 * prediction mills and consumer how-to blogs (owner, Dec 9: also commentary sites such as Fair Observer and Deepwater, and the consumer-hardware
 * leak sites Notebookcheck, Wccftech and VideoCardz), and a link from any feed to GuruFocus, a social-media post or an options-chain page, are not
 * company news. The same lists are GNEWS_DROP_PUBLISHERS and NOISE_URL_PATTERN in scripts/research/company_wire.py, which drops such rows
 * before translation; keep them in step (a test compares them). Publishers are compared like publisher_key there (no case, spaces,
 * punctuation or leading "The"). */
export const NOISE_PUBLISHERS = [
  "The Motley Fool", "Simply Wall St", "Trefis", "TradingKey", "Admirals", "Zacks Investment Research", "InvestorPlace",
  "Insider Monkey", "GuruFocus", "GuruFocus.com",
  "LinkedIn", "X", "X.com", "Twitter", "Facebook", "Instagram", "Threads", "YouTube", "TikTok", "Reddit",
  "Substack", "Medium",
  "24/7 Wall St.", "Kalkine", "Kalkine Media", "kalkine.ca", "kalkine.com", "Blockchain News", "TradingNEWS",
  "Windows Central", "Windows Latest", "Neowin", "How-To Geek", "MakeUseOf", "XDA Developers", "XDA", "Android Authority",
  "Android Police", "Search Engine Roundtable", "Lifehacker", "gHacks", "Laptop Mag", "Tom's Guide", "Pureinfotech",
  "Fair Observer", "Deepwater Asset Management", "Notebookcheck", "Wccftech", "VideoCardz",
];
export const NOISE_URL = new RegExp([
  String.raw`^https?://(?:[\w-]+\.)*(?:gurufocus\.com|linkedin\.com|x\.com|twitter\.com|facebook\.com|instagram\.com|threads\.net`,
  String.raw`|tiktok\.com|reddit\.com)(?:[:/?#]|$)`,
  String.raw`|^https?://[^/?#]+/(?:[^?#]*/)?(?:options|option-chain|options-chain|option-chains)(?:[/?#]|$)`,
].join(""), "i");
const publisherKey = (name: string) => name.toLowerCase().replace(/\((?:video|articles)\)/g, "").replace(/^\W*the\s+/, "").replace(/[^a-z0-9]+/g, "");
const NOISE_PUBLISHER_KEYS = new Set(NOISE_PUBLISHERS.map(publisherKey));
/** A row whose outlet or link marks it as not news (above). Only Google News rows are judged by outlet; any row by its link. */
export const noiseSource = (item: Pick<CompanyWireItem, "publisher" | "url" | "source">) =>
  NOISE_URL.test(item.url) || (item.source === "gnews" && NOISE_PUBLISHER_KEYS.has(publisherKey(item.publisher)));

/** A press-release label glued onto the headline ("2026年10月25日｜… ｜NYSE:BE｜プレスリリース") is not part of it (owner, Oct 26). */
export function cleanTitle(title: string) {
  return title.replace(/\s*[(（]\s*[A-Z.]{1,6}\s*[:：]\s*(?:NYSE|NASDAQ|Nasdaq|AMEX|NYSEARCA|OTC)\s*[)）]\s*$/, "").replace(/\s*[(（]\s*(?:NYSE|NASDAQ|Nasdaq(?:GS|GM|CM)?|AMEX|NYSEARCA|NYSEAMERICAN|NYSEAM|NYSEMKT|OTC(?:QX|QB)?)\s*[:：]\s*[A-Z.]{1,6}\s*[)）]/g, "").replace(/^\s*(?:20\d\d年\d{1,2}月\d{1,2}日|[A-Z][a-z]{2,8}\.? \d{1,2}, 20\d\d)\s*[|｜]\s*/, "")
    .replace(/\s*[|｜]\s*(?:NYSE|NASDAQ|Nasdaq(?:GS|GM|CM)?|AMEX)\s*[:：]\s*[A-Z.]{1,6}\s*(?:[|｜]\s*(?:プレスリリース|Press Release))?\s*$/, "")
    .replace(/\s*[|｜]\s*(?:プレスリリース|Press Release)\s*$/, "").replace(/\s*[：:]\s*(?:レポート|報道|report)\s*$/i, "")
    // The wire service's name tacked on the end ("…で上昇（Investing.comより）") is not part of the headline (owner, Oct 28).
    .replace(/\s*[(（]\s*(?:Investing\.com|Reuters|Bloomberg|MarketWatch|Benzinga|Yahoo Finance|Seeking Alpha|The Motley Fool|TipRanks|Barron['’]?s|ロイター|ブルームバーグ|インベスティング[・･]?ドットコム|ヤフー[・･]?ファイナンス|マーケットウォッチ|ベンジンガ|シーキング[・･]?アルファ|モトリーフール|ティップランクス)\s*(?:より|による|報道|via)?\s*[)）]\s*$/i, "")
    // "…の作業を停止：ブルームバーグ" - the outlet after a colon or dash is not part of the headline either (owner, Nov 5).
    .replace(/\s*[：:\-–—|｜]\s*(?:ブルームバーグ|Bloomberg(?:\.com)?|ロイター|Reuters|ウォール[・･]?ストリート[・･]?ジャーナル|WSJ|CNBC|ブルームバーグ・ニュース)\s*(?:報道|より|による)?\s*$/i, "")
    .replace(/\s*[-–—|｜]\s*(?:Investing\.com|Yahoo Finance|MarketWatch|Benzinga|Seeking Alpha|TipRanks)(?:\s*(?:Japan|日本))?\s*$/i, "")
    // A translated outlet name left on the end ("…82万9,255ドル 投資.com報") is not part of the headline either (owner, Nov 5).
    // Investing.com's name comes out as "投資.com"; other outlets are cut only with the "報" that marks the attribution.
    .replace(/\s*[-–—|｜]?\s*(?:投資\.com|投資ドットコム|Investing\.com|インベスティング[・･.]?(?:ドット)?com)\s*(?:報|が報じた|の報道|報道|より)?\s*$/i, "")
    .replace(/\s*[-–—|｜]?\s*(?:ロイター|ブルームバーグ|マーケットウォッチ|ベンジンガ|ヤフー[・･]?ファイナンス|シーキング[・･]?アルファ|モトリーフール|ティップランクス|バロンズ)\s*報\s*$/, "").trim();
}
/** News filed by the market rather than by a company (the Stock News API's general market feed) is stored under MKT (owner, Nov 10). */
const OTC_NAMES: Record<string, { ja: string; en: string }> = {
  KXHCF: { ja: "キオクシア", en: "Kioxia" }, KXIAY: { ja: "キオクシア", en: "Kioxia" },
  OTGLF: { ja: "CDプロジェクト", en: "CD Projekt" }, OTGLY: { ja: "CDプロジェクト", en: "CD Projekt" }, PROSY: { ja: "プロサス", en: "Prosus" },
};
/** US over-the-counter lines of foreign companies (five letters ending F for the ordinary shares; an ADR ending Y when listed in
 * OTC_NAMES, since some Nasdaq ADRs such as FORTY end in Y too): readers do not know them, so a known company is labelled by its name
 * instead (owner, Nov 26: 「KXHCF・KXIAY」 → キオクシア). */
export const otcTicker = (ticker: string) => /^[A-Z]{4}F$/.test(ticker) || (/^[A-Z]{4}Y$/.test(ticker) && ticker in OTC_NAMES);
export const otcName = (ticker: string, ja: boolean) => OTC_NAMES[ticker] ? (ja ? OTC_NAMES[ticker].ja : OTC_NAMES[ticker].en) : null;
// audit-fixes-1208 B6: a company with no U.S. ticker (SKHY) is labelled by its name (non-us-names.ts).
export const tickerLabel = (ticker: string, ja: boolean) => ticker === "MKT" ? (ja ? "市場" : "Market") : nonUsName(ticker, ja) ?? otcName(ticker, ja) ?? ticker;
/** A contributor's own rating call (": Buy", "(Rating Upgrade)", "So I'm Buying"), unless a brokerage is named (owner, Nov 26). */
export const contributorOpinion = (text: string) => CONTRIBUTOR_OPINION_EN.test(text) && !BROKER.test(text);
export const isNotNews = (text: string, english = text) => NOT_NEWS.some(pattern => pattern.test(text)) || lowValue(text, english) || contributorOpinion(english);

/** "X reports third-quarter results" read days after the release is an old story (owner, Oct 26: ASML, 12 days late).
 * Only a headline that announces results is judged, and only against a release date we know for that company. */
const RESULTS_HEADLINE = /\b(?:reports?|announces?|posts?|releases?|delivers?|publishes?)\b.{0,50}\b(?:Q[1-4]|first|second|third|fourth|quarter\w*|fiscal)\b.{0,40}\b(?:results?|earnings)\b|決算(?:を)?発表|決算発表/i;
const STALE_AFTER_MS = 3 * 24 * 3_600_000;
const releaseTimes = new Map<string, number[]>();
for (const event of calendarEvents) if (event.kind === "earnings" && event.ticker) releaseTimes.set(event.ticker, [...(releaseTimes.get(event.ticker) ?? []), Date.parse(event.startsAt)]);
for (const event of dateOnlyEarnings) if (event.ticker) releaseTimes.set(event.ticker, [...(releaseTimes.get(event.ticker) ?? []), Date.parse(`${event.date}T00:00:00Z`)]);
export function staleResults(ticker: string, title: string, publishedAt: string) {
  if (!RESULTS_HEADLINE.test(title)) return false;
  const at = Date.parse(publishedAt);
  const before = (releaseTimes.get(ticker) ?? []).filter(time => time <= at);
  // A release at most three days old, or one we have no date for, is kept.
  return before.length > 0 && at - Math.max(...before) > STALE_AFTER_MS;
}

/** Owner, Dec 17 (「マイクロンまだ決算じゃないけど？」): a Japanese headline that says the market moved on a company's results
 * (「マイクロン決算を受けダウ平均先物上昇」) before those results came out is a wrong translation of "ahead of Micron earnings". Hidden
 * while the company's scheduled release is still ahead (within four days) and none was in the four days before. */
const POST_RESULTS_JA = /決算(?:発表)?(?:を受け|受け[、て]|後[にのは、]|を好感|が好感|好調を受け)/;
const NEAR_MS = 4 * 24 * 3_600_000;
const timedReleases = new Map<string, number[]>();
/** When the results themselves are out (Dec 17, MU): an after-close event (flagged, or a call at or after 16:00 New York time) has its
 * results at the 16:00 close of that New York day, not at the call. Micron's 4:30 p.m. call is half an hour after its release, and
 * 「マイクロン決算を受け株価上昇」 written in that half hour is about results that are out. Any other event keeps its own time. */
const NEW_YORK = new Intl.DateTimeFormat("en-US", { timeZone: "America/New_York", year: "numeric", month: "2-digit", day: "2-digit", hour: "2-digit", minute: "2-digit", hourCycle: "h23" });
export function resultsTime(startsAt: string, afterClose = false) {
  const at = Date.parse(startsAt);
  if (!Number.isFinite(at)) return at;
  const p = Object.fromEntries(NEW_YORK.formatToParts(new Date(at)).map(x => [x.type, x.value]));
  const local = Date.UTC(Number(p.year), Number(p.month) - 1, Number(p.day), Number(p.hour), Number(p.minute));
  const offset = local - Math.floor(at / 60_000) * 60_000;  // New York's offset from UTC at that instant (negative)
  if (!afterClose && Number(p.hour) < 16) return at;
  const close = Date.UTC(Number(p.year), Number(p.month) - 1, Number(p.day), 16, 0) - offset;
  return Math.min(at, close);
}
for (const event of calendarEvents) if (event.kind === "earnings" && event.ticker) timedReleases.set(event.ticker, [...(timedReleases.get(event.ticker) ?? []), resultsTime(event.startsAt, Boolean((event as { afterClose?: boolean }).afterClose))]);
export function prematureResults(ticker: string, title: string, publishedAt: string) {
  if (!POST_RESULTS_JA.test(title)) return false;
  const at = Date.parse(publishedAt), times = timedReleases.get(ticker) ?? [];
  return times.some(time => time > at && time - at <= NEAR_MS) && !times.some(time => time <= at && at - time <= NEAR_MS);
}

const STOPWORDS = new Set("the and for with from that this its are was has have will into over after than more new how why what stock stocks shares share inc corp says say said amid about could would just now out up down".split(" "));
const words = (title: string) => new Set((title.toLowerCase().match(/[a-z0-9$.]+/g) ?? []).filter(word => word.length > 2 && !STOPWORDS.has(word)));
const normalized = (title: string) => title.normalize("NFKC").toLowerCase().replace(/[\s\p{P}\p{S}]+/gu, "");
const SAME_STORY = 0.5, WINDOW_MS = 24 * 3_600_000;
/** How many words of ``a`` are not in ``b``. */
function differing(a: Set<string>, b: Set<string>) {
  let count = 0;
  for (const word of a) if (!b.has(word)) count++;
  return count;
}

function similar(a: Set<string>, b: Set<string>) {
  if (a.size < 3 || b.size < 3) return false;
  let shared = 0;
  for (const word of a) if (b.has(word)) shared++;
  return shared / (a.size + b.size - shared) >= SAME_STORY;
}

// The home screen asks for the same stories on every render (a clock tick, a poll, a page turn): the answer for the same
// feed object, language and company set is kept, so the screen does the filtering and grouping once (owner, Oct 28: slow home).
const memo = new WeakMap<object, Map<string, WireStory[]>>();
const watchedIds = new WeakMap<object, number>();
let watchedCounter = 0;
export function wireStories(wire: Record<string, CompanyWireItem[]>, lang: Language, watched?: ReadonlySet<string>): WireStory[] {
  let byFeed = memo.get(wire);
  if (!byFeed) { byFeed = new Map(); memo.set(wire, byFeed); }
  let watchedId = 0;
  if (watched) { watchedId = watchedIds.get(watched) ?? ++watchedCounter; watchedIds.set(watched, watchedId); }
  const key = `${lang}:${watchedId}:${watched?.size ?? -1}`;
  let stories = byFeed.get(key);
  if (!stories) { stories = buildWireStories(wire, lang, watched); byFeed.set(key, stories); }
  return stories;
}

/** One company headline that may be shown: its ticker, the row and its title in the page's language (cleaned), oldest first.
 * Headlines that are not news, or stale results, are left out. Shared by the story grouping below and the topics page. */
export type StoryCandidate = { ticker: string; item: CompanyWireItem; title: string };
export function storyCandidates(wire: Record<string, CompanyWireItem[]>, lang: Language, watched?: ReadonlySet<string>): StoryCandidate[] {
  const ja = lang === "ja";
  return Object.entries(wire).flatMap(([ticker, list]) => watched && !watched.has(ticker) ? [] : list.flatMap(item => {
    const title = ja ? (item.titleJa && tidyJapanese(cleanTitle(item.titleJa))) : cleanTitle(item.titleEn);
    return title && !noiseSource(item) && !offSubject(ticker, item.titleEn, item.source) && !isNotNews(item.titleEn) && !isNotNews(title, item.titleEn) && !staleResults(ticker, item.titleEn, item.publishedAt) && !staleResults(ticker, title, item.publishedAt) && !prematureResults(ticker, title, item.publishedAt) ? [{ ticker, item, title }] : [];
  })).sort((a, b) => Date.parse(a.item.publishedAt) - Date.parse(b.item.publishedAt));
}
/** One broker's action named in a headline (owner, Nov 20: 「MRVLは同じの2つある」 — "Stifel maintains Marvell Technology at Buy, lowers price
 * target to $280 from $370" and "Stifel cuts Marvell stock price target on deal concerns to $280" are one action): the broker and its new
 * price target, or its new rating, else null. The same rule is analyst_action in scripts/research/company_wire.py, which translates only
 * the first copy. */
const BROKER = new RegExp(String.raw`\b(Stifel|Morgan Stanley|Goldman(?: Sachs)?|J\.?P\.? ?Morgan|BofA(?: Securities)?|Bank of America|Citi(?:group)?|Wells Fargo|Barclays|UBS`
  + String.raw`|Deutsche Bank|Jefferies|Bernstein|Evercore(?: ISI)?|Mizuho|Needham|Piper Sandler|Raymond James|KeyBanc|Truist|Oppenheimer`
  + String.raw`|Cantor(?: Fitzgerald)?|Wedbush|TD Cowen|Cowen|Baird|BMO(?: Capital)?|RBC(?: Capital)?|Rosenblatt|Benchmark|Loop Capital|Melius`
  + String.raw`|HSBC|Macquarie|Nomura|Susquehanna|Wolfe(?: Research)?|Northland|Craig-Hallum|Roth(?: Capital| MKM)?|Canaccord(?: Genuity)?`
  + String.raw`|D\.?A\.? Davidson|B\.? Riley|Guggenheim|Seaport|Arete|New Street|Redburn|CLSA|Daiwa|BNP Paribas|Exane|Argus|CFRA|KGI`
  + String.raw`|Citizens JMP|JMP|Lake Street|Ladenburg|H\.?C\.? Wainwright|Telsey|Summit Insights|Tigress|Morningstar)\b`);
const BROKER_ALIASES: Record<string, string> = { bankofamerica: "bofa", bofasecurities: "bofa", goldmansachs: "goldman", citigroup: "citi", evercoreisi: "evercore",
  cantorfitzgerald: "cantor", bmocapital: "bmo", rbccapital: "rbc", tdcowen: "cowen", wolferesearch: "wolfe", rothcapital: "roth", rothmkm: "roth",
  canaccordgenuity: "canaccord", citizensjmp: "jmp" };
const TARGET_WORDS = /\b(?:price target|target price|price objective|PT)\b/i;
const NEW_TARGET = /\bto \$\s?(\d[\d,]*(?:\.\d+)?)/;
const ANY_TARGET = /(?<!from )\$\s?(\d[\d,]*(?:\.\d+)?)(?![.,]?\d)(?!\s?(?:billion|million|trillion|bn|m|b|t)\b)/i;
const RATING_CHANGE = /\b(?:upgrade[sd]?|downgrade[sd]?|initiate[sd]?|start(?:s|ed)?|resume[sd]?|reinstate[sd]?)\b.{0,80}?\b(?:to|at|with)\s+(?:an? )?(strong buy|buy|outperform|overweight|accumulate|add|neutral|hold|equal[- ]weight|market perform|sector perform|peer perform|in[- ]line|underperform|underweight|reduce|sell)\b/i;
export function analystActions(title: string): string[] {
  const broker = BROKER.exec(title ?? "");
  if (!broker) return [];
  const plain = broker[1].toLowerCase().replace(/[^a-z0-9]/g, "");
  const firm = BROKER_ALIASES[plain] ?? plain;
  const keys: string[] = [];
  if (TARGET_WORDS.test(title)) {
    const value = NEW_TARGET.exec(title) ?? ANY_TARGET.exec(title);
    if (value) keys.push(`${firm}|pt|${Number(value[1].replace(/,/g, ""))}`);
  }
  const rating = RATING_CHANGE.exec(title);
  if (rating) keys.push(`${firm}|rating|${rating[1].toLowerCase().replace(/[- ]/g, "")}`);
  return keys;
}

/** The grouping rule of the stories: the same headline, or English headlines sharing half their words, within 24 hours. */
export const storyKey = normalized;
export const storyWords = words;
/** One company, one ticker (owner, Nov 26: キオクシア showed as 「KXHCF · KXIAY」): of a foreign company's OTC lines, the ADR ("…Y") is
 * shown and its ordinary-share line ("…F") left out, when both name the same company (same first four letters, or OTC_SAME). */
const OTC_SAME: Record<string, string> = { KXHCF: "KXIAY" };
export function primaryTickers(tickers: readonly string[]) {
  const sameAs = (ticker: string) => OTC_SAME[ticker] ?? (/^[A-Z]{4}F$/.test(ticker) ? `${ticker.slice(0, 4)}Y` : null);
  return tickers.filter(ticker => { const adr = sameAs(ticker); return !adr || !tickers.includes(adr); });
}
export const similarStory = similar;
export const STORY_WINDOW_MS = WINDOW_MS;

/** Owner, Dec 4 (ANT shown twice: 「アンソロピック、IPO後の変動乗り越えナスダック100入り確保」 and 「Anthropicが12月21日にNasdaq-100に加入」):
 * outlets word one event so differently, in either language and script, that neither rule above joins them. A few key facts are read
 * in both languages, with their aliases (Nasdaq-100 / ナスダック100), into one key; two headlines of the same company within 24 hours
 * with the same fact are one event, shown once as its earliest report. The company is the ticker, so its names (Anthropic /
 * アンソロピック) need no list. Only an index joining is read: a headline that names the index for a market move is not an event. */
const INDEX_ALIASES: [string, RegExp][] = [
  ["nasdaq100", /(?:nasdaq|ナスダック)100/], ["sp500", /(?:s&p|エスアンドピー)500/], ["dow", /dowjonesindustrial|ダウ(?:工業株|平均|30)/],
];
const INDEX_JOIN = /\b(?:join(?:s|ed|ing)?|added|addition|inclusion|included|enters?|entering|spot)\b|入り|加入|採用|組み?入れ|追加/;
export function eventFacts(...titles: (string | null | undefined)[]): Set<string> {
  const facts = new Set<string>();
  for (const title of titles) {
    const text = (title ?? "").normalize("NFKC").toLowerCase();
    if (!INDEX_JOIN.test(text)) continue;
    const plain = text.replace(/[\s\-‐－・.,]+/g, "");
    for (const [key, pattern] of INDEX_ALIASES) if (pattern.test(plain)) facts.add(`index-join:${key}`);
  }
  return facts;
}

function buildWireStories(wire: Record<string, CompanyWireItem[]>, lang: Language, watched?: ReadonlySet<string>): WireStory[] {
  const ja = lang === "ja";
  const items = storyCandidates(wire, lang, watched);
  type Cluster = { key: string; words: Set<string>; first: number; tickers: string[]; best: (typeof items)[number]; actions: Set<string>; facts: Set<string>; events: Set<string> };
  const clusters: Cluster[] = [];
  for (const entry of items) {
    const at = Date.parse(entry.item.publishedAt), key = normalized(entry.title), tokens = words(entry.item.titleEn);
    // The same broker action for the same company from another outlet joins the first report (owner, Nov 20).
    const actions = analystActions(entry.item.titleEn).map(found => `${entry.ticker}|${found}`);
    // Two broker actions that read alike ("Stifel cuts Marvell price target to $280" / "Needham cuts …") are two stories.
    const plain = new Set(actions.map(action => action.slice(action.indexOf("|") + 1)));
    const otherAction = (c: Cluster) => plain.size > 0 && c.actions.size > 0 && ![...c.actions].some(action => plain.has(action.slice(action.indexOf("|") + 1)));
    // Owner, Nov 26 (seven companies' "Reports Third Quarter 2026 Results" shown as one GDS row): headlines that read alike join across
    // companies only when they differ by at most one word in all (a reworded copy filed under another company; two companies' results
    // headlines differ by both names), otherwise only within the same company. The same headline (one article filed under several
    // companies) still joins. MKT names no company.
    const sameCompany = (c: Cluster) => entry.ticker === "MKT" || c.tickers.includes(entry.ticker) || c.tickers.every(ticker => ticker === "MKT")
      || differing(c.words, tokens) + differing(tokens, c.words) <= 1;
    const facts = eventFacts(entry.item.titleEn, entry.item.titleJa, entry.title);
    // Owner, Dec 5 (「同じニュースが2回出るのは絶対にダメ」): any other event the monitor's model judged the same, once, when the headlines were
    // translated (eventKey, scripts/research/company_wire.py judge_same_events). The facts above stay the fast path.
    const event = entry.item.eventKey;
    const sameEvent = (c: Cluster) => (!!event && c.events.has(event))
      || (entry.ticker !== "MKT" && c.tickers.includes(entry.ticker) && [...facts].some(fact => c.facts.has(fact)));
    const cluster = clusters.find(c => at - c.first <= WINDOW_MS && (actions.some(action => c.actions.has(action)) || sameEvent(c)
      || ((c.key === key || (similar(c.words, tokens) && sameCompany(c))) && !otherAction(c))));
    if (!cluster) { clusters.push({ key, words: tokens, first: at, tickers: [entry.ticker], best: entry, actions: new Set(actions), facts, events: new Set(event ? [event] : []) }); continue; }
    for (const action of actions) cluster.actions.add(action);
    if (event) cluster.events.add(event);
    for (const fact of facts) cluster.facts.add(fact);
    if (!cluster.tickers.includes(entry.ticker)) cluster.tickers.push(entry.ticker);
    // The company's own wire text wins over a third party's rewording of it.
    if (entry.item.origin === "wire" && cluster.best.item.origin !== "wire") cluster.best = entry;
  }
  return topicGroups(clusters.map(({ tickers, best, first, actions }) => ({ tickers, best, first, topic: actions.size || BROKER.test(best.item.titleEn) ? new Set<string>() : topicWords(best.item.titleEn, tickers) }))).map(({ tickers, best, first }) => ({
    id: best.item.id, tickers: primaryTickers([...tickers].sort()), title: best.title, url: best.item.url, publisher: best.item.publisher,
    origin: best.item.origin, at: new Date(first).toISOString(), short: (ja ? best.item.shortJa : best.item.shortEn) ?? undefined,
    ...(best.item.sentiment ? { sentiment: best.item.sentiment } : {}),
  })).sort((a, b) => Date.parse(b.at) - Date.parse(a.at));
}

/** PRO audit, Nov 29 (follow-up: TSMC's A14 roadmap four times, ASML and the MATCH Act four, Trump at TSMC Arizona three, Palantir and
 * Poland three): outlets reword one story so differently that the half-the-words rule above does not join them. Stories of the same
 * company within 24 hours are one topic when their English headlines share at least TOPIC_SHARED rare words: words (not the company's own
 * names, not common or market words, not numbers or dates) that appear in at most TOPIC_RARE of the stories listed now. The topic is
 * shown once, as its newest report (title, link and time), naming every company of its stories; older reports are left out. Two of
 * the company's stories that share only one rare word (the two TWSE weekly reports share only "TWSE") stay separate, so a follow-up is not lost by accident.
 * A broker's action (a firm named) is never joined by topic: the broker-action rule above decides it. */
const TOPIC_SHARED = 2, TOPIC_RARE = 6;
const TOPIC_STOP = new Set(("the and for with from that this into over after amid its new stock stocks shares share says said will could may than more most year "
  + "week weekly month what how why who are has have was were not but out off per via inc corp ltd plc llc group holdings company companies market markets "
  + "technology technologies maintains maintained reiterates reiterated keeps upgrade upgrades downgrade downgrades "
  + "investors analyst analysts price target rating buy sell hold rises rise falls fall jumps jump surges surge drops drop gains gain report reports "
  + "january february march april may june july august september october november december nov dec oct").split(" "));
function topicWords(titleEn: string, tickers: readonly string[]) {
  const own = new Set(tickers.flatMap(ticker => [ticker.toLowerCase(), ...((companySubjects as Record<string, string[]>)[ticker] ?? []).flatMap(name => name.toLowerCase().split(/\s+/))]));
  return new Set((titleEn.toLowerCase().match(/[a-z0-9]+(?:['’][a-z]+)?/g) ?? []).map(word => word.replace(/['’]s$/, ""))
    .filter(word => word.length >= 3 && !TOPIC_STOP.has(word) && !own.has(word) && !/^\d+(?:st|nd|rd|th)?$/.test(word)));
}
type TopicEntry<T> = { tickers: string[]; best: T; first: number; topic: Set<string> };
export function topicGroups<T>(entries: TopicEntry<T>[]): TopicEntry<T>[] {
  const df = new Map<string, number>();
  for (const entry of entries) for (const word of entry.topic) df.set(word, (df.get(word) ?? 0) + 1);
  const rare = (word: string) => (df.get(word) ?? 0) <= TOPIC_RARE;
  type Group = { start: number; members: TopicEntry<T>[] };
  const groups: Group[] = [];
  for (const entry of [...entries].sort((a, b) => a.first - b.first)) {
    const group = groups.find(g => entry.first - g.start <= WINDOW_MS && g.members.some(m => m.tickers.some(ticker => ticker !== "MKT" && entry.tickers.includes(ticker)))
      && [...entry.topic].filter(word => rare(word) && g.members.some(m => m.topic.has(word))).length >= TOPIC_SHARED);
    if (group) group.members.push(entry); else groups.push({ start: entry.first, members: [entry] });
  }
  return groups.map(({ members }) => {
    const newest = members[members.length - 1];
    return { ...newest, tickers: [...new Set(members.flatMap(m => m.tickers))] };
  });
}
