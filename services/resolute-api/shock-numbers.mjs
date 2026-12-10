// The Shock Gauge "decided by numbers" version (owner, Dec 10, shock-numbers-1210; the 12/13 launch). No AI selects news or decides a
// cause: the day's ★ and the three cards come from the measured moves and the calendars only, with fixed tables. The one AI call is
// RIZEL's line (gpt-5.4-mini), given the card's title, numbers and related headline only. The data-first version (shock-redo.mjs
// buildRedoPlan) is kept but not used when RESOLUTE_SHOCK_MODE is 'numbers'.
import {calendarEvents,fomcStatementEvents} from '../../lib/research/calendar.ts';
import {WATCH_TICKERS} from './shock-datafirst.mjs';
import {companyNameJa,namedCompanies} from '../../lib/resolute/risk-companies.ts';
import {headlineDirection,sameEvent,storyScope} from '../../lib/resolute/risk-scope.ts';
import {duringSession,newsInstant} from '../../lib/resolute/risk-market.ts';
import {macroEvents,macroTitle} from '../../lib/resolute/shock-macro.ts';
import {parseCandidate} from '../../lib/resolute/shock-picks.ts';
import {redoLineIssues} from '../../lib/resolute/shock-redo.ts';
import {riskDate} from '../../lib/resolute/risk.ts';
import {withClosingQuestion,publicationDates} from './risk-job.mjs';
import {hash} from './risk-store.mjs';

export const numbersMode=(env=process.env)=>env?.RESOLUTE_SHOCK_MODE==='numbers';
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
const pct=v=>Number.isFinite(v)?`${v>0?'+':v<0?'−':''}${Math.abs(v).toFixed(1)}%`:null;
const etDate=ms=>new Intl.DateTimeFormat('en-CA',{timeZone:'America/New_York',year:'numeric',month:'2-digit',day:'2-digit'}).format(new Date(ms));
const etHour=ms=>Number(new Intl.DateTimeFormat('en-US',{timeZone:'America/New_York',hour:'2-digit',hourCycle:'h23'}).format(new Date(ms)));
/** The watched company's results on this session per the earnings calendar (on the session's date, or after the previous close). */
export function reportedOn(ticker,session,prevSession,events=calendarEvents){
 return events.some(e=>{if(e.kind!=='earnings'||e.ticker!==ticker)return false;const at=Date.parse(e.startsAt);if(!Number.isFinite(at))return false;const d=etDate(at);return d===session||!!prevSession&&d===prevSession&&etHour(at)>=16;});
}
/** The numbers of one symbol on the session: close, the day's high and low (vs the previous close) when the bars carry them. */
function numbersOf(m,key){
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
 if(!Number.isFinite(n.high)&&!Number.isFinite(n.low)&&Number.isFinite(n.intraday))parts.push(`${n.intraday<0?'一番下げた時':'一番上げた時'} ${pct(n.intraday)}`);
 return parts.join('　');
}
/** §2 The related headline: the symbol's headlines of the session, grouped by event; the event most articles cover; never one whose
 * direction is the opposite of the move. Null (with the reason) when none fits. */
export function relatedHeadline(stories,{ticker=null,kind,change,session,afterClose=false}){
 const dir=change>0?'up':change<0?'down':null;
 const mine=stories.filter(c=>{
  // The session's day in New York, pre-market to after-hours (04:00–20:00 ET): the headlines investors traded on that day.
  const at=newsInstant(c.publishedAt),ms=at.getTime(),h=etHour(ms),during=duringSession(at)===session||etDate(ms)===session&&h>=4&&h<20,late=afterClose&&etDate(ms)===session&&h>=16;
  if(!during&&!late)return false;
  if(ticker)return [...namedCompanies(String(c.title)),...(c.tickers??[])].includes(ticker);
  return !(c.tickers??[]).length&&storyScope(String(c.title))!=='company'&&(kind!=='sox'||/chip|semiconductor|半導体|SOX|Nvidia|AI stocks/i.test(String(c.title)));
 });
 if(!mine.length)return {headline:null,why:'no-headline-in-session'};
 const groups=[];
 for(const c of mine){const g=groups.find(g=>g.some(x=>sameEvent(x,c)));if(g)g.push(c);else groups.push([c]);}
 groups.sort((a,b)=>b.length-a.length||Date.parse(a[0].publishedAt)-Date.parse(b[0].publishedAt));
 for(const g of groups){
  const ok=g.filter(c=>{const d=headlineDirection(String(c.title));return !d||!dir||d===dir;}).sort((a,b)=>Date.parse(a.publishedAt)-Date.parse(b.publishedAt));
  if(ok.length)return {headline:ok[0],articles:g.length};
 }
 return {headline:null,why:'direction-opposite'};
}
/** §2 The three cards, in order: the scheduled releases of the session, the watched companies' results, then the largest moves. */
export function chooseCards({moves,session,prevSession,feed,stories,edition,now}){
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
 for(const t of [...WATCH_TICKERS].filter(t=>reportedOn(t,session,prevSession)).sort()){
  const n=numbersOf(m,t);push({key:t,kind:'results',ticker:t,change:n?.change??null,numbers:n});
 }
 // 3. The largest moves: SOX, the NASDAQ-100, the S&P 500 and the watched 22.
 const movers=[...['sox','ndx','spx'].map(k=>({key:k,kind:'index',numbers:numbersOf(m,k)})),...[...WATCH_TICKERS].map(t=>({key:t,kind:'stock',ticker:t,numbers:numbersOf(m,t)}))]
  .filter(x=>x.numbers&&Number.isFinite(x.numbers.change)).map(x=>({...x,change:x.numbers.change})).sort((a,b)=>Math.abs(b.change)-Math.abs(a.change));
 for(const x of movers)push(x);
 return cards;
}
const NO_CAUSE=/原因|で上昇|で下落|で急騰|で急落|を受けて|のせいで|が理由|によって(?:上|下)/;
/** The card as a stored candidate (the same shape as every other story, so the page and the publish are unchanged). */
export function cardCandidate(card,{day,session,stories}){
 const jn=card.ticker?companyNameJa(card.ticker)??card.ticker:null;
 const name=card.kind==='index'?INDEX_CARD[card.key].name:card.kind==='event'?null:jn===card.ticker?card.ticker:`${jn}（${card.ticker}）`;
 const change=pct(card.change);
 const title=card.kind==='event'?card.title:card.kind==='results'?`${name} 決算${change?` ${change}`:''}`:`${name} ${change}`;
 const rel=card.kind==='event'?{headline:null,why:'release-card'}:relatedHeadline(stories,{ticker:card.ticker??null,kind:card.key,change:card.change??0,session,afterClose:card.kind==='results'});
 const lines=[];
 const nl=numbersLine(card.numbers);if(nl)lines.push(`${nl}でした。`);
 if(card.kind==='event'){if(card.result)lines.push(`発表は「${card.result}」でした。`);if(card.expected)lines.push(`予想は${card.expected}でした。`);}
 if(card.kind==='results')lines.push('決算カレンダーでこの取引日に発表がありました。');
 if(rel.headline)lines.push(`関連ニュース：${String(rel.headline.title).slice(0,160)}（${rel.headline.publisher??'報道'}）`);
 const content=lines.join('\n');
 const url=rel.headline?.url??card.url??'https://techphase.app/resolute/news';
 const d=publicationDates(new Date(Date.parse(`${day}T06:30:00+09:00`)).toISOString()),[y,mo,dd]=d.tokyo.split('-').map(Number);
 const ja=withClosingQuestion({title,source:rel.headline?.publisher??'Tech Phase',content:content||'この日の数字です。',date:`${y}年${mo}月${dd}日`},'ja');
 const en=withClosingQuestion({title:card.kind==='event'?String(card.event).toUpperCase():`${card.ticker??card.key.toUpperCase()} ${change??''}`.trim(),source:rel.headline?.publisher??'Tech Phase',content:rel.headline?`Related: ${String(rel.headline.title).slice(0,180)}.`:'The session\'s numbers.',date:d.newYork},'en');
 const id=hash(`resolute-card:${day}:${card.key}`);
 const cand=parseCandidate({id,url,publishedAt:rel.headline?.publishedAt??new Date(Date.parse(`${session}T21:00:00Z`)).toISOString(),group:card.ticker?'company':'market',rank:1,
  source:{title:String(rel.headline?.title??title).slice(0,200),tickers:card.ticker?[card.ticker]:[],publisher:rel.headline?.publisher??null},ja,en,market:{index:'nas100',session:null,reading:null},
  suggested:{stars:card.stars??cardStars(card),reason:{ja:card.kind==='event'?'予定表にある発表です':card.kind==='results'?'決算カレンダーでこの日に決算発表がありました':'この日の値動きの大きさで選びました',en:card.kind==='event'?'A scheduled release.':card.kind==='results'?'Results on the earnings calendar.':'Chosen by the size of the move.'},by:'rule'}});
 return {cand,rel,stars:card.stars??cardStars(card),title,numbers:nl,headline:rel.headline?String(rel.headline.title):null,omitted:rel.headline?null:rel.why};
}
export const RIZEL_NUMBERS_NOTE=' This comment is about a card of numbers: use ONLY the card\'s title, numbers and related headline. Never say the news caused the move (no 原因, 〜で上昇, 〜を受けて), never add a date, an amount, a name or a reason that is not in the card.';
/** The RIZEL line of a card: gpt-5.4-mini given the card only; one redraft, else no line. Never a cause claim. */
export async function cardLine({cand,draft,others=[],recent=[],budgetPool,now,fetcher,call,log}){
 const article={id:cand.id,ja:cand.ja,en:cand.en,market:{index:'nas100',session:null,reading:null}};
 const l=await draft({article,stars:cand.suggested.stars,wraps:[],budgetPool,now,fetcher,call,avoid:others,recent,log,extraMeasured:[],extra:{left:0},redrafts:{left:1,used:0},ownerExamples:[]}).catch(()=>null);
 if(!l?.ja||NO_CAUSE.test(l.ja))return null;
 const facts={title:cand.ja.title,summary:cand.ja.content,titleEn:cand.en.title,measured:[],others,recent};
 const hard=['empty','not-japanese','advice','number','number-target','source-name','private-person','price-level','english-word','unnatural','contrast-foreign','hedge','first-person','brackets','opening-repeat','near-repeat'];
 return redoLineIssues(l,facts).some(c=>hard.includes(c))?null:l;
}
/** The numbers version's plan (the same output as buildRedoPlan: candidates, planned, diagnostics). */
export async function buildNumbersPlan({feed,stories,wraps=[],now,moves,edition,prevSession,lines=true,draft,recent=[],budgetPool,fetcher=fetch,call,log=()=>{}}){
 const day=riskDate(now),session=edition?.session??null,m=session?moves?.[session]??{}:{};
 const watch=[...WATCH_TICKERS].map(t=>numbersOf(m,t)?.change).filter(Number.isFinite);
 const stars=dayStars({ndx:m.bars?.QQQ?.change??m.ndx?.changePercent,spx:m.bars?.SPY?.change??m.spx?.changePercent,sox:m.sox?.changePercent,watch});
 const cards=session?chooseCards({moves,session,prevSession,feed,stories,edition,now}):[];
 const candidates=[],planned=[],report=[],written=[];
 for(const card of cards){
  const c=cardCandidate(card,{day,session,stories});
  let rizel=null;
  if(lines&&draft){const l=await cardLine({cand:c.cand,day,draft,others:written,recent,budgetPool,now,fetcher,call,log});if(l?.ja){rizel={ja:l.ja,en:l.en||l.ja,by:'ai'};written.push(l.ja);}}
  candidates.push(c.cand);planned.push({id:c.cand.id,stars:c.stars,rizel,card:true});
  report.push({title:c.title,stars:c.stars,numbers:c.numbers,headline:c.headline,omitted:c.omitted,line:rizel?.ja??null});
  log(JSON.stringify({event:'RIZEL_SHOCK_CARD',day,key:card.key,kind:card.kind,stars:c.stars,headline:!!c.headline,omitted:c.omitted,line:!!rizel}));
 }
 return {day,candidates,planned,wraps:wraps.map(w=>({title:w.title,url:w.url,publisher:w.publisher})),diagnostics:{numbers:{dayStars:stars,session,cards:report},funnel:{planned:planned.length},judged:0,causal:0,cause:'rule'}};
}
/** The daily bars (close, high, low vs the previous close) of QQQ, SPY and the watched 22 for the cards' numbers: one Twelve Data
 * time_series batch per run (24 symbols); a symbol that fails keeps the stored close only. Nothing is stored. */
export const CARD_BAR_SYMBOLS=Object.freeze(['QQQ','SPY',...[...WATCH_TICKERS].sort()]);
export function withCardBars(readMoves,{apiKey,fetcher=fetch,log=console.log}={}){
 if(!readMoves)return readMoves;
 let cache=null;
 const load=async()=>{
  if(cache)return cache;
  cache=(async()=>{
   if(!apiKey)return {};
   try{
    const u=new URL('https://api.twelvedata.com/time_series');u.search=new URLSearchParams({symbol:CARD_BAR_SYMBOLS.join(','),interval:'1day',outputsize:'8',timezone:'America/New_York',apikey:apiKey}).toString();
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
