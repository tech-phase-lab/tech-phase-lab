// The Shock Gauge "data first" (owner, Dec 10, shock-datafirst-1210): the numbers decide WHAT moved (step 1, no AI); then the cause
// of each move is looked for in the news (step 2, the AI only confirms "is this article the cause of this move"); the edition always
// has three items (step 3). This module holds step 1 and the plain rules of steps 2–3; shock-redo.mjs buildRedoPlan runs them.
import providers from '../../lib/research/providers.json' with {type:'json'};
import {calendarEvents} from '../../lib/research/calendar.ts';
import {MEGACAPS} from '../../lib/resolute/shock-redo.ts';
import {BIG_TECH_TICKERS} from '../../lib/resolute/shock-priority.ts';

/** Tech Phase's 22 watched companies (監視22銘柄: lib/research/providers.json, the research roster) and the 50 companies the
 * research calendar follows (the top of the market by value). */
export const WATCH_TICKERS=new Set(providers.filter(p=>p.scope!=='earnings').map(p=>p.ticker));
export const TOP_TICKERS=new Set([...providers.map(p=>p.ticker),...MEGACAPS,...BIG_TECH_TICKERS]);
/** The largest companies by value: a ±5% move is already a mover (others ±8%). */
export const TOP_CAP=new Set([...MEGACAPS,...BIG_TECH_TICKERS]);
/** Step 1 thresholds (owner): an index ±2%, a single stock ±8% (the largest companies ±5%); always 3 items; Sunday ★3 at most. */
export const DATA_FIRST=Object.freeze({index:2,stock:8,stockTop:5,items:3,weekendMaxStars:3,scheduleDays:7});
/** The indexes of step 1. `title` is the word a headline uses (our own index names never appear in a headline). */
export const INDEX_NAMES=Object.freeze({
 sox:{label:'SOX',title:'SOX',note:'TP半導体40'},
 ndx:{label:'ナスダック100',title:'ナスダック100',note:'QQQ'},
 spx:{label:'S&P500',title:'S&P500',note:'SPY'},
 nas100:{label:'米ハイテク大型株',title:'米ハイテク株',note:'TP大型株100'},
});
const pct=v=>`${v>0?'+':v<0?'−':''}${Math.abs(v).toFixed(1)}%`;
/** The moves of the session as plain lines (the report's "step 1 numbers"). */
export function stepOneNumbers(m){
 const out=[];
 for(const k of ['sox','ndx','spx','nas100']){const v=m?.[k]?.changePercent;if(Number.isFinite(v))out.push(`${INDEX_NAMES[k].label}（${INDEX_NAMES[k].note}） ${pct(v)}`);}
 return out;
}
/** Step 1: what moved, by numbers only, biggest first: the indexes ±2% (the NASDAQ-100 counted once: TP大型株100 only when the
 * NASDAQ-100's own close is missing), the major events of the edition (`events`: [{key, label, at}] – a central-bank decision, an
 * indicator, a big company's results with its after-hours move), then the single stocks ±8% (±5% for the largest), the watched and
 * top-50 companies only. */
export function stepOne({moves=null,session=null,events=[]}={}){
 const m=session?moves?.[session]??{}:{},out=[];
 const idx=[];
 for(const k of ['sox','ndx','spx']){const v=m[k]?.changePercent;if(Number.isFinite(v)&&Math.abs(v)>=DATA_FIRST.index)idx.push({kind:'index',key:k,change:v,label:INDEX_NAMES[k].label,title:INDEX_NAMES[k].title});}
 const tp=m.nas100?.changePercent;
 if(!Number.isFinite(m.ndx?.changePercent)&&Number.isFinite(tp)&&Math.abs(tp)>=DATA_FIRST.index)idx.push({kind:'index',key:'nas100',change:tp,label:INDEX_NAMES.nas100.label,title:INDEX_NAMES.nas100.title});
 out.push(...idx.sort((a,b)=>Math.abs(b.change)-Math.abs(a.change)));
 for(const e of events)out.push({kind:'event',...e});
 const stocks=[];
 for(const [t,s] of Object.entries(m.stocks??{})){
  const v=s?.changePercent;if(!Number.isFinite(v)||!TOP_TICKERS.has(t))continue;
  if(Math.abs(v)>=(TOP_CAP.has(t)?DATA_FIRST.stockTop:DATA_FIRST.stock))stocks.push({kind:'stock',key:t,ticker:t,change:v,label:t});
 }
 out.push(...stocks.sort((a,b)=>Math.abs(b.change)-Math.abs(a.change)));
 return out;
}
/** The text of a mover for the report ("SOX +5.1%", "NVDA −7.9%", "FOMC"). */
export const moverText=x=>x.kind==='event'?x.label:`${x.label} ${pct(x.change)}`;
/** The prefix of an index item's headline (owner: 「SOX +5.1%　エヌビディア決算で半導体が全面高」). */
export const indexPrefix=x=>`${x.title} ${pct(x.change)}`;
/** The watched companies' stocks by the size of their move (the fill of step 3). */
export function watchMoves(moves,session){
 const m=session?moves?.[session]??{}:{};
 return Object.entries(m.stocks??{}).filter(([t,s])=>WATCH_TICKERS.has(t)&&Number.isFinite(s?.changePercent)).map(([t,s])=>({ticker:t,change:s.changePercent})).sort((a,b)=>Math.abs(b.change)-Math.abs(a.change));
}
/** The companies and topics a market wrap names as reasons (step 2 for an index). */
export function wrapReasons(wraps,{named,topics}){
 const companies=new Set(),keys=new Set();
 for(const w of wraps??[]){const t=`${w.title??''} ${w.text??''}`;for(const c of named(t))companies.add(c);for(const k of topics(t))keys.add(k);}
 return {companies,topics:keys};
}
/** Sunday (and any edition whose session an earlier edition already covered): the schedule that moves next week's market — the
 * central-bank decisions, the indicators and the watched companies' results in the next DATA_FIRST.scheduleDays days. */
export function upcomingSchedule(now,{days=DATA_FIRST.scheduleDays,events=calendarEvents}={}){
 const from=now.getTime(),to=from+days*86400000;
 return events.filter(e=>{const at=Date.parse(e.startsAt);return Number.isFinite(at)&&at>from&&at<=to&&(e.kind==='economic'||typeof e.ticker==='string'&&TOP_TICKERS.has(e.ticker));})
  .sort((a,b)=>Date.parse(a.startsAt)-Date.parse(b.startsAt));
}
/** The ★ of a scheduled event in a Sunday edition (owner: the type table only, ★3 at most): an FOMC decision ★3, the other
 * indicators and results ★2. */
export const scheduleStars=e=>/fomc/i.test(e.id)?3:2;
