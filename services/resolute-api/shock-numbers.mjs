// The Shock Gauge "decided by numbers" version (owner, Dec 10, shock-numbers-1210; the 12/13 launch). No AI selects news or decides a
// cause: the day's ★ and the three cards come from the measured moves and the calendars only, with fixed tables. The one AI call is
// RIZEL's line (gpt-5.4-mini), given the card's title, numbers and related headline only. The data-first version (shock-redo.mjs
// buildRedoPlan) is kept but not used when RESOLUTE_SHOCK_MODE is 'numbers'.
import {calendarEvents,fomcStatementEvents} from '../../lib/research/calendar.ts';
import {WATCH_TICKERS} from './shock-datafirst.mjs';
import {companyNameJa,namedCompanies,otherCompanies} from '../../lib/resolute/risk-companies.ts';
import {notNewsKind} from '../../lib/resolute/shock-news-kind.ts';
import {isNotNews} from '../../lib/research/wire-stories.ts';
import {topicNoise} from '../../lib/research/topic-noise.ts';
import {isTeaserTitle} from '../../lib/resolute/shock-macro.ts';
import themeNames from '../../lib/research/theme-stock-names.json' with {type:'json'};
import {headlineDirection,sameEvent,storyScope} from '../../lib/resolute/risk-scope.ts';
import {duringSession,newsInstant} from '../../lib/resolute/risk-market.ts';
import {macroEvents,macroTitle} from '../../lib/resolute/shock-macro.ts';
import {parseCandidate} from '../../lib/resolute/shock-picks.ts';
import {redoLineIssues} from '../../lib/resolute/shock-redo.ts';
import {riskDate} from '../../lib/resolute/risk.ts';
import {withClosingQuestion,publicationDates} from './risk-job.mjs';
import {hash} from './risk-store.mjs';
import {translateTitles} from './shock-candidates.mjs';
import {PERSON_SPELLINGS,respellPeople} from '../../lib/research/ja-text.ts';

// The market version (owner, Dec 10 shock-final-1210, RESOLUTE_SHOCK_MODE=market) runs on the numbers version's plumbing (stored cards,
// the weekend reuse, the card publish gate); shock-market.mjs builds its cards.
export const numbersMode=(env=process.env)=>env?.RESOLUTE_SHOCK_MODE==='numbers'||env?.RESOLUTE_SHOCK_MODE==='market';
export const marketMode=(env=process.env)=>env?.RESOLUTE_SHOCK_MODE==='market';
/** §1 The day's ★ from the session's closes (absolute %): the NASDAQ-100 (QQQ), the S&P 500 (SPY), SOX (TP半導体40), the watched 22. */
export function dayStars({ndx=null,spx=null,sox=null,watch=[]}={}){
 const a=v=>Number.isFinite(v)?Math.abs(v):0,broad=Math.max(a(ndx),a(spx)),chip=a(sox);
 if(broad>=2)return 5;
 if(broad>=1.5||chip>=4)return 4;
 if(broad>=1||chip>=2.5)return 3;
 if(watch.some(v=>a(v)>=5))return 2;
 return 1;
}
/** §2 A card's ★: an index by the day table on its own move; a stock ±10% ★4, ±5% ★3, else ★2. */
export function cardStars(card){
 const v=Math.abs(card.change??0);
 if(card.kind==='index'){if(card.key==='sox')return v>=4?4:v>=2.5?3:2;return v>=2?5:v>=1.5?4:v>=1?3:2;}
 if(card.kind==='stock'||card.kind==='results')return v>=10?4:v>=5?3:2;
 return card.stars??2;
}
const INDEX_CARD=Object.freeze({sox:{name:'半導体株（SOX）',ticker:null},ndx:{name:'ナスダック100',ticker:null},spx:{name:'米国株（S&P500）',ticker:null}});
const SCHEDULED=/^(fomc|cpi|jobs|pce)/;
export const pct=v=>Number.isFinite(v)?`${v>0?'+':v<0?'−':''}${Math.abs(v).toFixed(1)}%`:null;
// One formatter per module (Dec 10: a formatter built per call held hundreds of MB over a backtest's headlines and was killed).
const ET_DATE=new Intl.DateTimeFormat('en-CA',{timeZone:'America/New_York',year:'numeric',month:'2-digit',day:'2-digit'}),ET_HOUR=new Intl.DateTimeFormat('en-US',{timeZone:'America/New_York',hour:'2-digit',hourCycle:'h23'});
const etDate=ms=>ET_DATE.format(new Date(ms));
const etHour=ms=>Number(ET_HOUR.format(new Date(ms)));
/** The watched company's results on this session per the earnings calendar (on the session's date, or after the previous close). */
export function reportedOn(ticker,session,prevSession,events=calendarEvents){
 return !!reportOf(ticker,session,prevSession,events);
}
/** The calendar's report that this session's move reacts to (coordinator, Dec 10): a report before the close of the session (pre-market
 * or during it), or after the previous session's close (also on a day between the two, a weekend). A report after the session's own
 * close belongs to the NEXT session's card. Null when none. */
export function reportOf(ticker,session,prevSession,events=calendarEvents){
 return events.find(e=>{if(e.kind!=='earnings'||e.ticker!==ticker)return false;const at=Date.parse(e.startsAt);if(!Number.isFinite(at))return false;const d=etDate(at),h=etHour(at);
  return d===session&&h<16||!!prevSession&&(d===prevSession&&h>=16||d>prevSession&&d<session);})??null;
}
/** The numbers of one symbol on the session: close, the day's high and low (vs the previous close) when the bars carry them. */
export function numbersOf(m,key){
 if(key==='sox'){const x=m.sox;return x?{change:x.changePercent,intraday:x.intraday?.changePercent??null}:null;}
 if(key==='ndx'){const b=m.bars?.QQQ;const v=b?.change??m.ndx?.changePercent;return Number.isFinite(v)?{change:v,high:b?.high??null,low:b?.low??null}:null;}
 if(key==='spx'){const b=m.bars?.SPY;const v=b?.change??m.spx?.changePercent;return Number.isFinite(v)?{change:v,high:b?.high??null,low:b?.low??null}:null;}
 const b=m.bars?.[key],s=m.stocks?.[key];const v=b?.change??s?.changePercent;
 return Number.isFinite(v)?{change:v,high:b?.high??null,low:b?.low??null,intraday:s?.intraday?.changePercent??null}:null;
}
/** The numbers line of a card (Japanese). */
export function numbersLine(n){
 if(!n)return null;
 const parts=[`終値 ${pct(n.change)}`];
 if(Number.isFinite(n.high))parts.push(`一番上げた時 ${pct(n.high)}`);
 if(Number.isFinite(n.low))parts.push(`一番下げた時 ${pct(n.low)}`);
 // Owner, Dec 10: a high or low the bars do not carry is left out (the close only); never a placeholder or an estimate.
 return parts.join('　');
}
/** A card's company name (coordinator, Dec 10: 「BE +18.1%」): the Shock Gauge's katakana name, else the site's Theme Ranking name
 * (theme-stock-names.json, in katakana: ブルーム・エナジー, サンディスク), else the Shock Gauge's own spelling, else the ticker. */
export function cardCompanyName(ticker){
 const own=companyNameJa(ticker);
 if(own&&/\p{Script=Katakana}/u.test(own))return own;
 const theme=themeNames?.[ticker]?.ja;
 return typeof theme==='string'&&/\p{Script=Katakana}/u.test(theme)?theme.trim():own??ticker;
}
/** Not a related headline (coordinator, Dec 10: listicles, roundups, forecasts and opinion were shown): the site's news filters
 * (shock-news-kind notNewsKind, wire-stories isNotNews, topic-noise topicNoise, the teaser titles), the forecast and opinion
 * patterns, a roundup naming 3+ companies, a "stocks to buy" list, a hypothetical. The reason, or null. English and Japanese. */
const FORECAST_OPINION=/\bwill\b|\bwould\b|\bif\b|\bcould\b|\bmight\b|\bpredict\w*|\bprice targets?\b|\bstock forecast\b|\bexpert\b|\bhere'?s (?:why|how|what)\b|\bshould you\b|\bbuy (?:now|before)\b|\bto watch\b|\bopinion\b|\banalysis\b|\bwhy [^.]{0,40}\b(?:matters|is|are)\b|\bthe case (?:for|against)\b|\bhow much\b|\bwhat (?:to|you need to) know\b|\?/i;
const LISTICLE=/\b(?:\d+|two|three|four|five|six|seven|eight|nine|ten)\s+(?:[a-z-]+\s+){0,2}(?:stocks?|companies|names|shares|picks|plays)\b|\bstocks? to (?:buy|sell|own|watch)\b|\btop (?:\d+|picks?)\b|\b(?:best|biggest) (?:stocks?|movers?|gainers|losers)\b|\bmarket (?:trends|movers|wrap|recap|update)\b|\bstocks? (?:that|which) (?:show|reflect|explain)\b/i;
const JA_JUNK=/\d+銘柄|買う|買い時|注目株|銘柄(?:を|が)?(?:映す|示す)|相場を映す|市場動向|いくら|なら(?:いくら|どう)|か[？?]?$|[？?]|年末に|狙い目|〜?など(?:の)?銘柄|など今日/;
export function headlineJunk(c,titleJa=null){
 const t=String(c?.title??''),p=String(c?.publisher??''),tk=Array.isArray(c?.tickers)?c.tickers:[];
 if(!t)return 'empty';
 // Never a video as a headline (coordinator, Dec 10).
 if(/^https?:\/\/(?:www\.|m\.)?(?:youtube\.com|youtu\.be)\//i.test(String(c?.url??'')))return 'video';
 const kind=notNewsKind(t,p);if(kind)return kind;
 try{if(isNotNews(t))return 'not-news';}catch{}
 try{const n=topicNoise(t,p,tk);if(n)return n;}catch{}
 if(isTeaserTitle(t))return 'teaser';
 if(LISTICLE.test(t))return 'listicle';
 if(FORECAST_OPINION.test(t))return 'forecast-opinion';
 const names=new Set([...namedCompanies(t),...otherCompanies(t).map(o=>o.key),...tk]);
 if(names.size>=3)return 'roundup';
 if(typeof titleJa==='string'&&titleJa){if(JA_JUNK.test(titleJa))return 'forecast-opinion';if((titleJa.match(/、/g)??[]).length>=2&&/など|…/.test(titleJa))return 'roundup';}
 return null;
}
/** The direction a headline states (coordinator, Dec 10: 「メモリーチップ好況は終了か、NAND価格が下落」 was shown for SNDK +12.3%): the
 * site's move reading plus bearish and bullish words, English and Japanese. Both kinds of word → 'mixed' (never shown against a move). */
const BEAR=/\b(?:falls?|fell|drops?|dropped|declin\w*|slump\w*|slid|slides?|slips?|sinks?|sank|tumbl\w*|plung\w*|crash\w*|plummet\w*|sell-?off|selloff|down(?:grade\w*|beat|turn)?|lower\w*|cuts?|slow\w*|weak\w*|concerns?|worr\w*|fears?|warn\w*|miss(?:es|ed)?|loss(?:es)?|(?:boom|rally|run|party|cycle) (?:is )?over\b|end of\b|bust|glut|risks?|pressure\w*|threat\w*|probe|lawsuit|bear\w*|cool\w*)\b|終了|下落|懸念|減速|急落|下げ|下回|弱気|売られ|売り|減益|減収|引き下げ|警戒|失速|悪化|不安|鈍化|赤字|打撃|後退|縮小|供給過剰|調査|提訴/i;
const BULL=/\b(?:rises?|rose|rall\w*|surg\w*|soar\w*|jump\w*|gains?|gained|climb\w*|spik\w*|beats?|beat|tops?|raises?|raised|upgrad\w*|record|boom\w*|strong\w*|higher|up\b|wins?|won|deal|orders?|demand|expan\w*|grow\w*|bull\w*|rebound\w*)\b|上昇|急騰|好調|拡大|上方修正|引き上げ|最高|強気|増益|増収|好況|上回|反発|買われ|伸び|受注|契約|需要/i;
export function headlineLean(title,titleJa=null){
 const d=headlineDirection(String(title??''));
 const text=`${title??''} ${titleJa??''}`,bear=BEAR.test(text),bull=BULL.test(text);
 if(bear&&bull)return 'mixed';
 return bear?'down':bull?'up':d;
}
/** A headline shown on a card moving `dir` ('up' / 'down'): never a mixed or opposite one. */
export const leansWith=(dir,title,titleJa=null)=>{if(!dir)return true;const l=headlineLean(title,titleJa);return l===null||l===dir;};
/** §2 The related headline: the symbol's headlines of the session, grouped by event; the event most articles cover; never one whose
 * direction is the opposite of the move. Null (with the reason) when none fits. */
export function relatedHeadline(stories,{ticker=null,kind,change,session,afterClose=null,jaTitle=c=>c?.titleJa??null}){
 const dir=change>0?'up':change<0?'down':null;
 const mine=stories.filter(c=>{
  // The session's day in New York, pre-market to after-hours (04:00–20:00 ET): the headlines investors traded on that day.
  // The symbol first (cheap), then the time: only the card's own headlines are dated (Dec 10: the memory of the 4-day run).
  if(ticker?!(c.tickers??[]).includes(ticker)&&!namedCompanies(String(c.title)).includes(ticker):(c.tickers??[]).length||storyScope(String(c.title))==='company'||kind==='sox'&&!/chip|semiconductor|半導体|SOX|Nvidia|AI stocks/i.test(String(c.title)))return false;
  const ms=Date.parse(c.publishedAt);if(!Number.isFinite(ms)||ms<Date.parse(`${session}T00:00:00Z`)-86400000||ms>Date.parse(`${session}T12:00:00Z`)+2*86400000)return false;
  const at=newsInstant(c.publishedAt),h=etHour(ms),during=duringSession(at)===session||etDate(ms)===session&&h>=4&&h<20,late=!!afterClose&&ms>=afterClose&&ms<Date.parse(`${session}T21:00:00Z`);
  return during||late;
 });
 if(!mine.length)return {headline:null,why:'no-headline-in-session'};
 // The site's news filters first (before any coverage is counted): listicles, roundups, forecasts and opinion never count.
 const news=mine.filter(c=>!headlineJunk(c,jaTitle(c)));
 if(!news.length)return {headline:null,why:'no-news-headline',junk:mine.length};
 mine.length=0;mine.push(...news);
 const groups=[];
 for(const c of mine){const g=groups.find(g=>g.some(x=>sameEvent(x,c)));if(g)g.push(c);else groups.push([c]);}
 groups.sort((a,b)=>b.length-a.length||Date.parse(a[0].publishedAt)-Date.parse(b[0].publishedAt));
 for(const g of groups){
  const ok=g.filter(c=>leansWith(dir,c.title,jaTitle(c))).sort((a,b)=>Date.parse(a.publishedAt)-Date.parse(b.publishedAt));
  if(!ok.length)continue;
  // The Japanese headline the site already stores (no new AI call); none in the event → the line is left out.
  const ja=ok.map(c=>({c,ja:jaTitle(c)})).find(x=>typeof x.ja==='string'&&x.ja.trim());
  if(ja)return {headline:{...ja.c,titleJa:ja.ja.trim()},articles:g.length};
  // No stored Japanese headline (owner, Dec 10): the English one is translated (buildNumbersPlan, one call for this card).
  return {headline:null,why:'no-japanese-title',articles:g.length,english:ok[0]};
 }
 return {headline:null,why:'direction-opposite'};
}
/** §2 The three cards, in order: the scheduled releases of the session, the watched companies' results, then the largest moves. */
export function chooseCards({moves,session,prevSession,feed,stories,edition,now,leadIndex=false}){
 const m=moves?.[session]??{},cards=[],seen=new Set();
 const push=c=>{if(cards.length>=3||seen.has(c.key))return;seen.add(c.key);cards.push(c);};
 // 1. Scheduled releases (FOMC, CPI, jobs, PCE): the calendar's date, and the site's own result when it has one.
 const results=edition?macroEvents({feed,stories,from:edition.from,to:now.getTime()}):[];
 // The FOMC statements are a list of their own (calendar.ts fomcStatementEvents: 14:00 ET on the meeting's last day).
 const scheduled=[...calendarEvents,...fomcStatementEvents.filter(f=>!calendarEvents.some(e=>e.id===f.id))];
 for(const e of scheduled.filter(e=>e.kind==='economic'&&SCHEDULED.test(e.id)&&etDate(Date.parse(e.startsAt))===session)){
  const kind=SCHEDULED.exec(e.id)[1],res=results.find(r=>r.kind===kind)?.result??null;
  push({key:`event:${kind}`,kind:'event',event:kind,title:res?macroTitle(res,null):`${e.title.ja}`,result:res?res.resultJa:null,expected:null,url:res?.url??e.sourceUrl,stars:dayStars({ndx:m.ndx?.changePercent,spx:m.spx?.changePercent,sox:m.sox?.changePercent})});
 }
 // 2. The watched companies' results on this session (the earnings calendar).
 // The leading index (owner, Dec 10: on by default; RESOLUTE_SHOCK_INDEX_CARD=off): on a ★3+ day the index that moved most comes right after the releases.
 if(leadIndex&&dayStars({ndx:m.bars?.QQQ?.change??m.ndx?.changePercent,spx:m.bars?.SPY?.change??m.spx?.changePercent,sox:m.sox?.changePercent})>=3){
  const lead=['sox','ndx','spx'].map(k=>({key:k,kind:'index',numbers:numbersOf(m,k)})).filter(x=>x.numbers&&Number.isFinite(x.numbers.change)).sort((a,b)=>Math.abs(b.numbers.change)-Math.abs(a.numbers.change))[0];
  if(lead)push({...lead,change:lead.numbers.change});
 }
 for(const t of [...WATCH_TICKERS].filter(t=>reportedOn(t,session,prevSession)).sort()){
  const n=numbersOf(m,t),rep=reportOf(t,session,prevSession);push({key:t,kind:'results',ticker:t,change:n?.change??null,numbers:n,report:rep?{at:rep.startsAt,afterClose:etHour(Date.parse(rep.startsAt))>=16}:null});
 }
 // 3. The largest moves: SOX, the NASDAQ-100, the S&P 500 and the watched 22.
 const movers=[...['sox','ndx','spx'].map(k=>({key:k,kind:'index',numbers:numbersOf(m,k)})),...[...WATCH_TICKERS].map(t=>({key:t,kind:'stock',ticker:t,numbers:numbersOf(m,t)}))]
  .filter(x=>x.numbers&&Number.isFinite(x.numbers.change)).map(x=>({...x,change:x.numbers.change})).sort((a,b)=>Math.abs(b.change)-Math.abs(a.change));
 for(const x of movers)push(x);
 return cards;
}
export const NO_CAUSE=/原因|で上昇|で下落|で急騰|で急落|を受けて|のせいで|が理由|によって(?:上|下)/;
/** The card as a stored candidate (the same shape as every other story, so the page and the publish are unchanged). */
export function cardCandidate(card,{day,session,stories,jaTitle=c=>c?.titleJa??null,rel:given=null,lead=null}){
 const jn=card.ticker?cardCompanyName(card.ticker):null;
 const name=card.kind==='index'?INDEX_CARD[card.key].name:card.kind==='event'?null:jn===card.ticker?card.ticker:`${jn}（${card.ticker}）`;
 const change=pct(card.change);
 const title=card.kind==='event'?card.title:card.kind==='results'?`${name} 決算${change?` ${change}`:''}`:`${name} ${change}`;
 const rel=given??(card.kind==='event'?{headline:null,why:'release-card'}:relatedHeadline(stories,{ticker:card.ticker??null,kind:card.key,change:card.change??0,session,afterClose:card.kind==='results'&&card.report?Date.parse(card.report.at):null,jaTitle}));
 // `lead` (the market version, Dec 10 §3): the day's TP大型株100 / TP半導体40 line before the stock's own.
 const lines=lead?[`${lead}でした。`]:[];
 const nl=numbersLine(card.numbers);if(nl)lines.push(`${nl}でした。`);
 if(card.kind==='event'){if(card.result)lines.push(`発表は「${card.result}」でした。`);if(card.expected)lines.push(`予想は${card.expected}でした。`);}
 if(card.kind==='results'){
  lines.push(card.report?.afterClose?'決算カレンダーでは前の取引日の引け後に発表がありました。':'決算カレンダーではこの取引日の取引前に発表がありました。');
  if(Number.isFinite(card.afterHours))lines.push(`発表後の時間外は${pct(card.afterHours)}でした。`);
  if(card.eps)lines.push(`EPS 実績 ${card.eps.actual}（予想 ${card.eps.estimate}）でした。`);
 }
 if(rel.headline)lines.push(`関連ニュース：${String(rel.headline.titleJa).slice(0,120)}（${rel.headline.publisher??'報道'}）`);
 const content=lines.join('\n');
 const url=rel.headline?.url??card.url??'https://techphase.app/resolute/news';
 const d=publicationDates(new Date(Date.parse(`${day}T06:30:00+09:00`)).toISOString()),[y,mo,dd]=d.tokyo.split('-').map(Number);
 const ja=withClosingQuestion({title,source:rel.headline?.publisher??'Tech Phase',content:content||'この日の数字です。',date:`${y}年${mo}月${dd}日`},'ja');
 const en=withClosingQuestion({title:card.kind==='event'?String(card.event).toUpperCase():`${card.ticker??card.key.toUpperCase()} ${change??''}`.trim(),source:rel.headline?.publisher??'Tech Phase',content:rel.headline?`Related: ${String(rel.headline.title).slice(0,180)}.`:'The session\'s numbers.',date:d.newYork},'en');
 const id=hash(`resolute-card:${day}:${card.key}`);
 const cand=parseCandidate({id,url,publishedAt:rel.headline?.publishedAt??new Date(Date.parse(`${session}T21:00:00Z`)).toISOString(),group:card.ticker?'company':'market',rank:1,
  source:{title:String(rel.headline?.title??title).slice(0,200),tickers:card.ticker?[card.ticker]:[],publisher:rel.headline?.publisher??null},ja,en,market:{index:'nas100',session:null,reading:null},
  suggested:{stars:card.stars??cardStars(card),reason:{ja:card.kind==='event'?'予定表にある発表です':card.kind==='results'?'決算カレンダーでこの日に決算発表がありました':'この日の値動きの大きさで選びました',en:card.kind==='event'?'A scheduled release.':card.kind==='results'?'Results on the earnings calendar.':'Chosen by the size of the move.'},by:'rule'}});
 return {cand,rel,stars:card.stars??cardStars(card),title,numbers:nl,headline:rel.headline?String(rel.headline.titleJa):null,headlineEn:rel.headline?String(rel.headline.title):null,eps:card.eps??null,omitted:rel.headline?null:rel.why};
}
/** The rules a card's line is spared (coordinator, Dec 10): its input is only the card, so naming the card's company and numbers is allowed. */
export const CARD_RELAXED=Object.freeze(['echo','title-echo']);
export const RIZEL_NUMBERS_NOTE=' THIS INPUT IS A CARD OF NUMBERS (owner, Dec 10): the title, the session\'s close (and the day\'s high and low when given) and at most one related headline; there is no article. Use ONLY those facts. Never say the news caused the move (no 原因, 〜で上昇, 〜を受けて), never add a date, an amount, a name or a reason that is not in the card. Naming the card\'s own company and its numbers is allowed here; never copy the related headline. The input is short but the comment is not: still 1 or 2 sentences, 60 to 100 Japanese characters in all (count them before answering; aim for about 80), with the same voice and the same rules: what the size of the move means for a long-term holder.';
/** The RIZEL line of a card: gpt-5.4-mini given the card only; one redraft, else no line. Never a cause claim. */
export async function cardLine({cand,draft,others=[],recent=[],budgetPool,now,fetcher,call,log}){
 const article={id:cand.id,ja:cand.ja,en:cand.en,market:{index:'nas100',session:null,reading:null}};
 const l=await draft({article,stars:cand.suggested.stars,wraps:[],budgetPool,now,fetcher,call,avoid:others,recent,log,extraMeasured:[],extra:{left:0},redrafts:{left:1,used:0},ownerExamples:[],note:RIZEL_NUMBERS_NOTE,relax:CARD_RELAXED}).catch(()=>null);
 if(!l?.ja||NO_CAUSE.test(l.ja))return null;
 const facts={title:cand.ja.title,summary:cand.ja.content,titleEn:cand.en.title,measured:[],others,recent};
 const hard=['empty','not-japanese','advice','number','number-target','source-name','private-person','price-level','english-word','unnatural','contrast-foreign','hedge','first-person','brackets','opening-repeat','near-repeat'];
 const bad=redoLineIssues(l,facts).filter(c=>hard.includes(c));
 if(bad.length)log(JSON.stringify({event:'RIZEL_SHOCK_CARD_LINE_REFUSED',articleId:cand.id,codes:bad}));
 return bad.length?null:l;
}
/** The related headline's translation (owner, Dec 10): gpt-5.4-mini, the site's spellings of people and the card's company. */
export const CARD_TRANSLATE_MODEL='gpt-5.4-mini';
export function cardGlossary(ticker=null){
 const people=[...new Set(Object.values(PERSON_SPELLINGS))].join('、'),co=ticker?cardCompanyName(ticker):null;
 return ` Spellings (always): ${people}; GE Vernova = GEベルノバ${co&&co!==ticker?`; ${ticker} = ${co}`:''}.`;
}
/** The numbers version's plan (the same output as buildRedoPlan: candidates, planned, diagnostics). */
export async function buildNumbersPlan({feed,stories,wraps=[],now,moves,edition,prevSession,lines=true,draft,recent=[],budgetPool,fetcher=fetch,call,log=()=>{},leadIndex=false,jaTitle=c=>c?.titleJa??null,eps=null,translate=translateTitles,translateCall=call}){
 const day=riskDate(now),session=edition?.session??null,m=session?moves?.[session]??{}:{};
 const watch=[...WATCH_TICKERS].map(t=>numbersOf(m,t)?.change).filter(Number.isFinite);
 const stars=dayStars({ndx:m.bars?.QQQ?.change??m.ndx?.changePercent,spx:m.bars?.SPY?.change??m.spx?.changePercent,sox:m.sox?.changePercent,watch});
 const cards=session?chooseCards({moves,session,prevSession,feed,stories,edition,now,leadIndex}):[];
 for(const c of cards)if(c.kind==='results'&&eps&&c.report){const v=await eps(c.ticker,c.report.at).catch(()=>null);if(v)c.eps=v;}
 const candidates=[],planned=[],report=[],written=[];
 for(const card of cards){
  let rel=card.kind==='event'?{headline:null,why:'release-card'}:relatedHeadline(stories,{ticker:card.ticker??null,kind:card.key,change:card.change??0,session,afterClose:card.kind==='results'&&card.report?Date.parse(card.report.at):null,jaTitle});
  // Owner, Dec 10: no stored Japanese headline → the English one is translated by gpt-5.4-mini with the site's headline path
  // (translateTitles: its instructions and checks) and name spellings; one call for this card, never for any other headline.
  if(!rel.headline&&rel.english&&translate&&lines){
   const ja=(await translate({titles:[String(rel.english.title)],budgetPool,now,fetcher,call:translateCall,model:CARD_TRANSLATE_MODEL,glossary:cardGlossary(card.ticker)}).catch(()=>[null]))?.[0]??null;
   const tj=ja?respellPeople(ja):null,dir=card.change>0?'up':card.change<0?'down':null;
   // The translation is checked like a stored one (coordinator, Dec 10): never junk, never against the move.
   rel=!tj?{...rel,why:'translation-failed'}:headlineJunk(rel.english,tj)?{headline:null,why:'no-news-headline'}:!leansWith(dir,rel.english.title,tj)?{headline:null,why:'direction-opposite'}:{headline:{...rel.english,titleJa:tj,translated:true},articles:rel.articles};
   log(JSON.stringify({event:'RIZEL_SHOCK_CARD_TRANSLATE',day,key:card.key,ok:!!ja}));
  }
  const c=cardCandidate(card,{day,session,stories,jaTitle,rel});
  let rizel=null;
  if(lines&&draft){const l=await cardLine({cand:c.cand,day,draft,others:written,recent,budgetPool,now,fetcher,call,log});if(l?.ja){rizel={ja:l.ja,en:l.en||l.ja,by:'ai'};written.push(l.ja);}}
  candidates.push(c.cand);planned.push({id:c.cand.id,stars:c.stars,rizel,card:true});
  report.push({title:c.title,stars:c.stars,numbers:c.numbers,headline:c.headline,headlineEn:c.headlineEn,translated:!!c.rel.headline?.translated,eps:c.eps,omitted:c.omitted,line:rizel?.ja??null});
  log(JSON.stringify({event:'RIZEL_SHOCK_CARD',day,key:card.key,kind:card.kind,stars:c.stars,headline:!!c.headline,omitted:c.omitted,line:!!rizel}));
 }
 return {day,candidates,planned,wraps:wraps.map(w=>({title:w.title,url:w.url,publisher:w.publisher})),diagnostics:{numbers:{dayStars:stars,session,cards:report},funnel:{planned:planned.length},judged:0,causal:0,cause:'rule'}};
}
/** The daily bars (close, high, low vs the previous close) of QQQ, SPY and the watched 22 for the cards' numbers: one Twelve Data
 * time_series batch per run (24 symbols); a symbol that fails keeps the stored close only. Nothing is stored. */
/** Rows per symbol (Dec 10: 8 rows did not reach 11/28 from 12/10, so SNDK and ALAB had no high or low): about two months. */
export const CARD_BAR_ROWS=45;
export const CARD_BAR_SYMBOLS=Object.freeze(['QQQ','SPY',...[...WATCH_TICKERS].sort()]);
export function withCardBars(readMoves,{apiKey,fetcher=fetch,log=console.log}={}){
 if(!readMoves)return readMoves;
 let cache=null;
 const load=async()=>{
  if(cache)return cache;
  cache=(async()=>{
   if(!apiKey)return {};
   try{
    const u=new URL('https://api.twelvedata.com/time_series');u.search=new URLSearchParams({symbol:CARD_BAR_SYMBOLS.join(','),interval:'1day',outputsize:String(CARD_BAR_ROWS),timezone:'America/New_York',apikey:apiKey}).toString();
    const r=await fetcher(u,{signal:AbortSignal.timeout(20000)});if(!r.ok)return {};
    const data=await r.json(),out={};
    for(const s of CARD_BAR_SYMBOLS){const v=(data?.[s]??(CARD_BAR_SYMBOLS.length===1?data:null))?.values;if(Array.isArray(v))out[s]=v.map(x=>({date:String(x.datetime).slice(0,10),high:Number(x.high),low:Number(x.low),close:Number(x.close)})).filter(x=>x.close>0);}
    return out;
   }catch{return {};}
  })();
  return cache;
 };
 const read=async sessions=>{
  const moves=await readMoves(sessions)??{},bars=await load();
  for(const s of sessions){
   const b={};
   for(const [sym,rows] of Object.entries(bars)){const i=rows.findIndex(x=>x.date===s),prev=i>=0?rows[i+1]:null;if(!prev)continue;const r=rows[i],p=v=>Math.round((v/prev.close-1)*1000)/10;b[sym]={change:p(r.close),high:p(r.high),low:p(r.low)};}
   if(Object.keys(b).length)moves[s]={...(moves[s]??{}),bars:b};
  }
  log(JSON.stringify({event:'RIZEL_SHOCK_CARD_BARS',symbols:Object.keys(bars).length}));
  return moves;
 };
 read.stats=readMoves.stats;read.end=readMoves.end;return read;
}

/** A results card's EPS, actual and consensus, from Twelve Data /earnings (the site's only consensus source on the contracted plan:
 * EPS only, revenue consensus is not on it; 20 credits a call). The row of the calendar's report date; null when there is none. */
export function twelveEps({apiKey,fetcher=fetch}={}){
 if(!apiKey)return null;
 return async(ticker,reportAt)=>{
  const u=new URL('https://api.twelvedata.com/earnings');u.search=new URLSearchParams({symbol:ticker,outputsize:'4',apikey:apiKey}).toString();
  const r=await fetcher(u,{signal:AbortSignal.timeout(12000)});if(!r.ok)return null;
  const data=await r.json(),day=etDate(Date.parse(reportAt));
  const row=(Array.isArray(data?.earnings)?data.earnings:[]).find(x=>String(x?.date).slice(0,10)===day);
  const f=v=>Number.isFinite(Number(v))&&v!==null&&v!==''?Number(v).toFixed(2):null;
  return row&&f(row.eps_actual)&&f(row.eps_estimate)?{actual:f(row.eps_actual),estimate:f(row.eps_estimate)}:null;
 };
}
/** On by default (owner, Dec 10): RESOLUTE_SHOCK_INDEX_CARD=off turns the leading index card off. */
export const leadIndexCard=(env=process.env)=>env?.RESOLUTE_SHOCK_INDEX_CARD!=='off';
