/** What is not news for the Shock Gauge (owner, Dec 1): the gauge is about news and announcements that happened in, or for, that day's
 * U.S. market. A futures move ("NASDAQ futures up 300"), market chatter and movers lists, opinion pieces ("Nvidia stock: selloff
 * overdone", "Is Broadcom still a buy?") and a price-only recap are not news, so the candidate intake (services/resolute-api/
 * shock-candidates.mjs editionIntake) drops them before the AI sees them. Concrete events (announcements, guidance, results, deals,
 * regulation, index additions and removals) are preferred. Plain regular expressions only; deterministic. */
import { isBarePriceMove } from './risk-scope.ts';
import { bigTechEvent } from './shock-priority.ts';

export type NotNewsKind = 'futures' | 'opinion' | 'chatter' | 'price-only' | 'law-firm';
export const NOT_NEWS_KINDS: readonly NotNewsKind[] = ['futures', 'opinion', 'chatter', 'price-only', 'law-firm'];
/** A law firm's class-action solicitation (Dec 9, production backtest: 「Nvidia sued for securities law violations - contact the DJS Law
 * Group」, 「NVDA SHAREHOLDER ALERT: investors with losses may seek to lead the class action」 and 「INTC DEADLINE ALERT: Faruqi & Faruqi,
 * LLP reminds investors」 were published as the day's news: the lawsuit words made them must-capture big-tech events). An advertisement,
 * never news. A report of a lawsuit itself (「Nvidia faces class action over disclosures」) is not matched. */
export const LAW_FIRM_AD = /\b(?:LLP|P\.C\.|P\.A\.|law (?:group|firm|offices?)|lead plaintiff|investors? with (?:substantial )?losses|encourages (?:investors|shareholders|stockholders)|(?:shareholder|stockholder|investor|deadline) alert|lawsuit deadline|on behalf of (?:long-term )?(?:stockholders|shareholders|investors)|discuss your rights|contact the firm)\b|\b(?:securities (?:fraud|law violations?)|class action)\b.*\b(?:contact|deadline|reminds?|announces?)\b/i;

/** A headline about index futures or premarket index moves. */
const FUTURES = /\b(?:(?:stock|equity|index|nasdaq(?:[- ]100)?|dow|s&p(?: 500)?|ndx|spx|es|nq)[- ]futures?|futures? (?:rise|rises|rose|fall|falls|fell|slip|slips|climb|climbs|jump|jumps|edge|edges|point|points|are|were|up|down|higher|lower|flat|mixed|gain|gains|drop|drops|rally|rallies|tick|ticks|steady|extend)|futures (?:market|contracts?) (?:up|down))\b|先物/i;
/** Outlets whose stock pieces are opinion or ranking articles, never the first report of an event. */
const OPINION_OUTLETS = /^(?:The Motley Fool|Motley Fool|InvestorPlace|24\/7 Wall St\.?|Zacks(?: Investment Research)?|Stocks to Watch|Investor's Business Daily|Kiplinger|TipRanks|GuruFocus|Simply Wall St\.?)$/i;
/** Seeking Alpha analysis pieces are titled "Subject: thesis" (its news items are plain sentences). */
const ANALYSIS_TITLE = /^[^:]{2,70}:\s+\S/;
const OPINION = /\?(?:\s*$|\s+\S)|\b(?:overdone|overblown|overreact\w*|buy the dip|buying opportunity|should you|is it time|time to (?:buy|sell)|stocks? to (?:buy|sell|watch|own)|here'?s why|here is why|what (?:to|you need to) know|top picks?|my picks?|bull case|bear case|why i(?:'m| am)? (?:buy|sell|bought|sold)|i(?:'m| am) (?:buying|selling)|could (?:soar|crash|double|triple)|millionaire|undervalued|overvalued|price prediction|price target prediction|no-brainer|screaming buy|(?:rating )?(?:upgrade|downgrade)\)$|\(rating (?:upgrade|downgrade)\))\b|買い時|売り時|割安|割高/i;
const CHATTER = /\b(?:chatter|buzz(?:ing)?|trending|stocktwits|reddit|wallstreetbets|retail traders? (?:pile|flock)|(?:biggest|top|midday|premarket|pre-market|after-hours) (?:movers?|gainers|losers)|stocks? making (?:the )?(?:biggest )?moves|what'?s moving|movers and shakers|stock market today)\b/i;

/** Why a story is not news (the kind), or null when it is. `publisher` is the provider's source name. */
export function notNewsKind(title: string, publisher?: string | null): NotNewsKind | null {
  const t = typeof title === 'string' ? title.normalize('NFKC').trim() : '';
  if (!t) return null;
  const p = typeof publisher === 'string' ? publisher.trim() : '';
  if (LAW_FIRM_AD.test(t)) return 'law-firm';
  if (FUTURES.test(t)) return 'futures';
  if (OPINION.test(t)) return 'opinion';
  // Dec 7: an outlet that mostly writes opinion (Investor's Business Daily, Zacks, Seeking Alpha) also reports hard news; a headline
  // that states a big-tech or AI-lab hard event (shock-priority bigTechEvent: 「Tesla, SpaceX end merger talks」) is news.
  // Dec 10 (owner: 「マイクロン、決算急減を織り込む市場」, a Seeking Alpha thesis, was published as ★4 news): a thesis about what the
  // market prices in or what may happen is not a hard event, even with a hard word in it ("collapse").
  if ((OPINION_OUTLETS.test(p) || /^Seeking Alpha$/i.test(p) && ANALYSIS_TITLE.test(t)) && !(bigTechEvent(t) && !SPECULATIVE.test(t))) return 'opinion';
  if (CHATTER.test(t)) return 'chatter';
  if (isBarePriceMove(t)) return 'price-only';
  return null;
}

/** A concrete event (owner, Dec 1: announcements, guidance, deals, regulation and index changes come first). */
const EVENT = /\b(?:announc\w*|remov\w*|delay\w*|halt\w*|suspend\w*|unveil\w*|launch\w*|introduc\w*|guidance|outlook|forecast|results|earnings|revenue|profit|quarterly|acquir\w*|acquisition|merger|merge[sd]?|buyout|takeover|deal|agreement|contract|partnership|stake|IPO|files? for|buyback|dividend|approv\w*|approval|ban(?:s|ned)?|block(?:s|ed)?|probe|investigation|lawsuit|sues?|sued|fine[sd]?|settle\w*|regulat\w*|rule|export controls?|sanctions?|tariffs?|layoffs?|job cuts|recall\w*|bankrupt\w*|default\w*|appoint\w*|names? (?:new )?CEO|resign\w*|step(?:s|ping)? down|index|added to|removed from|join(?:s|ing)? the|rebalanc\w*|reconstitut\w*|data|report(?:ed)? (?:that|a)|CPI|PCE|payrolls|jobs report|GDP|rate decision)\b|発表|決算|買収|合併|提携|契約|承認|規制|制裁|関税|指数|採用|除外|入れ替え/i;
export const isConcreteEvent = (title: string) => typeof title === 'string' && EVENT.test(title.normalize('NFKC'));
/** A headline about what may happen or what the market prices in, not about something that happened (Dec 10). Also a teaser
 * question (「FRB、Nvidia、Micron？」). */
export const SPECULATIVE = /\b(?:pric(?:ed|es|ing) in|could|may|might|set to|poised to|expected to|likely to|bets? on|wagers?|looks? set|looms?|braces? for|ahead of|preview|what to (?:watch|expect))\b|\?|？|織り込|様相|波乱|思惑/i;
/** A single-company story with a concrete event (owner, Dec 10: such a story without one is ★3 at most): an event word (results,
 * guidance, a deal, regulation…) or a big-tech hard event, in a headline that does not speculate. */
export function concreteCompanyEvent(title: string): boolean {
  const t = typeof title === 'string' ? title.normalize('NFKC') : '';
  return !!t && !SPECULATIVE.test(t) && (isConcreteEvent(t) || bigTechEvent(t));
}
