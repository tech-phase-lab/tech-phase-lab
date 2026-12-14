/** Must-capture topics of the Shock Gauge candidates (owner, Nov 27). A headline about any of these always reaches the day's
 * candidates when it is in the edition window: no headline screen drops it (downside words, relevance, a bare price move, a short
 * text, the per-group intake cut), and it is ranked above the other stories of its group (market-wide first). The edition's own
 * "that day only" checks still apply (window, multi-day recaps, a headline % that is not the session's move, one story per event).
 * Order = priority. Plain regular expressions only. */
import { calendarEvents } from '../research/calendar.ts';
import { namedCompanies } from './risk-companies.ts';
import { cryptoShockHeadline } from './shock-crypto.ts';
export type PriorityTopic = { key: string; ja: string; pattern: RegExp; test?: (t: string) => boolean };
/** The watched companies (owner, Dec 2: 「いいニュースひとつもない」 while Marvell and Credo had reported the night before): every
 * company with an earnings event on the research calendar (lib/research/calendar.ts). */
export const WATCHED_EARNINGS_TICKERS: ReadonlySet<string> = new Set(calendarEvents.filter(e => e.kind === 'earnings' && typeof e.ticker === 'string').map(e => e.ticker as string));
const RESULTS = /\b(?:earnings|results|revenue|sales|guidance|forecasts?|outlook|quarter(?:ly)?|Q[1-4]|beats?|miss(?:es|ed)?|profit|EPS)\b|決算|売上高|業績|見通し|ガイダンス|増収|減収|増益|減益/i;
/** A watched company's results, in either direction: the headline names a watched company and reports results or guidance. */
export function watchedEarnings(title: string): string | null {
  const t = typeof title === 'string' ? title.normalize('NFKC') : '';
  if (!RESULTS.test(t)) return null;
  return namedCompanies(t).find(x => WATCHED_EARNINGS_TICKERS.has(x)) ?? null;
}
/** The companies whose own hard news moves U.S. tech stocks (owner, Dec 7: 「テスラとスペースX、合併協議打ち切り」「NVDA 台湾出荷再点検」
 * 「アンソロピックのAI減速」 were not picked; 「こういうの拾えないならRESOLUTE無理だよ」): the mega-caps by ticker, and the AI labs and
 * Musk companies by name (not listed: no stock price here, but their news moves the listed ones). */
// Owner, Dec 15 (「ネットフリックスの記事結構出てくるけど別にハイテクでもないしな」): Netflix is not a high-tech company here; its news is
// not must-capture big-tech news and its own move is not a big-tech shock.
export const BIG_TECH_TICKERS: ReadonlySet<string> = new Set(['AAPL', 'MSFT', 'NVDA', 'GOOGL', 'AMZN', 'META', 'TSLA', 'AVGO', 'TSM', 'AMD', 'PLTR', 'ORCL', 'MU', 'INTC', 'ASML', 'ARM']);
export const AI_LABS = /\b(?:OpenAI|Anthropic|xAI|SpaceX|DeepMind|Mistral AI|Oracle|Sam Altman|Altman|Dario Amodei|Amodei|Elon Musk|Musk|ChatGPT|Claude|Gemini)\b|オープンAI|アンソロピック|スペースX|イーロン・マスク|マスク氏/i;
/** A hard corporate event: a deal or its collapse, a probe, a filing problem, a shipment or production problem, a halt, a delay or a
 * slowdown, a ban. Not a price move or an opinion (those have their own rules). */
const HARD_EVENT = /\b(?:merger|merge[sd]?|acquisitions?|acquir\w*|takeover|buyout|deals?|talks|calls? off|called off|scrap\w*|terminat\w*|collaps\w*|abandon\w*|walk(?:s|ed)? away|probes?|investigat\w*|antitrust|lawsuits?|sues?|sued|subpoena\w*|recall\w*|delay\w*|postpon\w*|halt\w*|suspend\w*|paus\w*|slow(?:s|ed|ing|down)?|slowdown|ban(?:s|ned)?|blocks?|blocked|export (?:curbs?|controls?|ban)|shipments?|re-?inspect\w*|inspect\w*|review(?:s|ing)? (?:of )?(?:its |all )?(?:shipments?|orders?|accounts?)|material weakness\w*|restat\w*|late filing|NT 10-[QK]|10-[QK] (?:delay\w*|filing)|accounting|layoffs?|job cuts|outage|breach|hack\w*|resign\w*|ousted|fired|steps? down)\b|合併|買収|協議|打ち切り|撤回|延期|停止|出荷|点検|調査|提訴|訴訟|減速|中断|規制/i;
/** Big-tech hard news: a big-tech company (BIG_TECH_TICKERS by name or ticker) or an AI lab named in the headline, with a hard event. */
export function bigTechEvent(title: string): boolean {
  const t = typeof title === 'string' ? title.normalize('NFKC') : '';
  if (!HARD_EVENT.test(t)) return false;
  return AI_LABS.test(t) || namedCompanies(t).some(x => BIG_TECH_TICKERS.has(x));
}
const LAW_FIRM_AD_COPY = /\b(?:LLP|P\.C\.|P\.A\.|law (?:group|firm|offices?)|lead plaintiff|investors? with (?:substantial )?losses|encourages (?:investors|shareholders|stockholders)|(?:shareholder|stockholder|investor|deadline) alert|lawsuit deadline|on behalf of (?:long-term )?(?:stockholders|shareholders|investors)|discuss your rights|contact the firm)\b|\b(?:securities (?:fraud|law violations?)|class action)\b.*\b(?:contact|deadline|reminds?|announces?)\b/i;
export const PRIORITY_TOPICS: readonly PriorityTopic[] = [
  { key: 'crash', ja: '急落・暴落', pattern: /\b(?:plung\w*|crash\w*|sell-?offs?|selloffs?|routs?|tumbl\w*|nosediv\w*|freefall)\b|急落|暴落|急反落|大暴落/i },
  // Index additions and removals (owner, Dec 1: CoreWeave and Nebius leaving the Nasdaq-100 is the kind of story to catch).
  { key: 'index', ja: '指数の入れ替え', pattern: /\b(?:Nasdaq[- ]?100|NDX|S&P ?500|S&P ?(?:MidCap|SmallCap) ?\d+|Dow Jones Industrial Average|Dow Jones|Russell ?(?:1000|2000|3000)|MSCI)\b.*\b(?:add(?:s|ed|ing|ition\w*)?|remov\w*|join\w*|inclusion|includ\w*|exclu\w*|delet\w*|kick\w*|replac\w*|rebalanc\w*|reconstitut\w*|reshuffl\w*|rank(?:s|ed|ing|ings)?)\b|\b(?:add(?:s|ed|ing)?|remov\w*|join\w*|kick\w*|replac\w*|ousted|exit\w*|(?:drop|fall|falls|fell|cut)(?:s|ped)? (?:from|out of))\b.*\b(?:Nasdaq[- ]?100|NDX|S&P ?500|Dow Jones Industrial Average|Russell ?(?:1000|2000))\b|\b(?:index|indices) (?:rebalanc\w*|reconstitut\w*|reshuffl\w*)\b|\b(?:annual|quarterly) (?:rebalanc\w*|reconstitut\w*)\b|(?:ナスダック100|S&P500|ダウ平均|NYダウ|指数)(?:への|から|の)?(?:採用|除外|入れ替え|構成銘柄|組み入れ|リバランス)/i },
  // Watched companies' results, good or bad (owner, Dec 2): ranked right after a crash and an index event.
  { key: 'earnings', ja: '注目企業の決算', pattern: /(?!)/, test: t => watchedEarnings(t) !== null },
  { key: 'recession', ja: '恐慌・リセッション', pattern: /\b(?:depression|recessions?|recessionary|panic\w*)\b|世界恐慌|恐慌|リセッション|景気後退/i },
  { key: 'downgrade', ja: '格下げ', pattern: /\b(?:downgrad\w*|cut to (?:sell|underperform|underweight|neutral|hold|junk)|creditwatch negative|outlook (?:to )?negative|negative outlook)\b|格下げ|格付け.*引き下げ|見通し.*ネガティブ/i },
  { key: 'resign', ja: '辞任・退任', pattern: /\b(?:resign\w*|step(?:s|ping)? down|stepped down|ousted|ouster|exits?|departure|depart\w*|fired|retir\w+)\b(?=.*\b(?:CEO|CFO|COO|chair\w*|chief|president|founder)\b)|\b(?:CEO|CFO|COO|chair\w*|chief executive|chief financial officer|president|founder)\b.*\b(?:resign\w*|step(?:s|ping)? down|stepped down|ousted|ouster|exits?|departure|to leave|leaves|fired|retir\w+)\b|辞任|退任|解任/i },
  // Big-tech hard news (owner, Dec 7): a deal ending, a shipment review, an AI lab's slowdown.
  { key: 'bigtech', ja: '大手テック・AI企業の重要ニュース', pattern: /(?!)/, test: t => bigTechEvent(t) },
  { key: 'tariff', ja: '関税', pattern: /\b(?:tariffs?|duties|trade war)\b|関税|貿易戦争/i },
  { key: 'retaliation', ja: '報復', pattern: /\b(?:retaliat\w*|countermeasures?)\b|報復|対抗措置/i },
  { key: 'hormuz', ja: 'ホルムズ海峡', pattern: /\b(?:Strait of Hormuz|Hormuz)\b|\bIran\w*\b.*\b(?:shipping|tankers?|strait)\b|ホルムズ/i },
  { key: 'rates', ja: '金利', pattern: /\b(?:interest rates?|rate (?:hikes?|cuts?|increase|decision)|Fed|Federal Reserve|FOMC|Powell|Treasury yields?|bond yields?|BOJ|Bank of Japan)\b|金利|利上げ|利下げ|FRB|日銀|米国債利回り/i },
  { key: 'oil', ja: '原油', pattern: /\b(?:oil|crude|OPEC\+?|Brent|WTI)\b|原油|石油輸出国機構/i },
  // A large crypto move (owner, Dec 6: bitcoin's fall to the low $40Ks was not even a candidate), shock-crypto.ts.
  { key: 'crypto', ja: '暗号資産の急変', pattern: /(?!)/, test: t => cryptoShockHeadline(t) },
];
/** The must-capture topics a headline is about, in priority order (empty when none). */
export function priorityTopics(title: string): PriorityTopic[] {
  const t = typeof title === 'string' ? title.normalize('NFKC') : '';
  // A law firm's class-action advertisement is never a must-capture topic (Dec 9; shock-news-kind.ts LAW_FIRM_AD, kept here as a
  // plain copy: that module imports this one).
  if (LAW_FIRM_AD_COPY.test(t)) return [];
  return PRIORITY_TOPICS.filter(p => p.test ? p.test(t) : p.pattern.test(t));
}
/** The headline's best priority rank (0 = the first topic), or null when it is about none of them. */
export function priorityRank(title: string): number | null {
  const found = priorityTopics(title);
  return found.length ? PRIORITY_TOPICS.indexOf(found[0]) : null;
}
