"use client";
import {useEffect,useState} from 'react';
import {readRaw,parseStored} from '@/lib/portfolio/store';
import {ReviewLink as Link,useNotificationClient,usePlanClient,useReview} from '../review-context';
import {recall,remember} from '@/lib/resolute/view-memory';
import {prefetchedFetch} from '@/lib/resolute/home-prefetch';
import {HOME_STALE_AFTER_MS} from './use-fresh-home';
import {parseTodayPlanResponse,type TodayInput,type TodayPlan} from '@/lib/resolute/today-plan';
import {todayViewWithAi,todayTopStory,showsTonight,localDay,readChecks,writeChecks,TODAY_CHECKS_KEY,type TodayRules,type TodayTaskInput,type TodayView,type TodayTask} from '@/lib/resolute/today-tasks';
import {firstDropPct,FIRST_LINE_PRICE_MAX_AGE_MS} from '@/lib/resolute/first-line';
import {usableFavoriteQuote,type FavoriteQuote} from '@/lib/research/favorite-lists';
import {gaugeReading,type ThermometerSnapshot} from '@/lib/resolute/thermometer-view';
import type {RiskFeed} from '@/lib/resolute/risk';
import s from './reference.module.css';
import Phrases from '../../research/phrases';
import ds from '../diagnosis.module.css';

type Lines=TodayInput['lines'];
/** ai: the member's stored AI plan for the latest close (GET /api/resolute/today-plan), null when the route is off, has nothing
 * or fails; the card then shows the fixed words (lib/resolute/today-tasks.ts). rules: the saved rules the task rows read; shares: the
 * current share (%) of each holding in this device's asset tool, null when it cannot be worked out (never estimated). */
export type TodayMember={lines:Lines;stocks:TodayInput['stocks'];ai?:TodayPlan|null;rules?:TodayRules|null;shares?:Record<string,number>|null};
const round1=(n:number)=>Math.round(n*10)/10;
/** How long the first paint waits for the alert stocks' prices. Past this the card is drawn with the saved lines only and the
 * stock rows join when the prices arrive (the shared quote copy is normally much faster). */
export const TODAY_PRICE_WAIT_MS=2500;
const NO_LINES:TodayMember={lines:{buyDropPct:null,stopLossPct:null,surgeCapPct:null},stocks:[]};

/** 今日やること from the AI (backend #874). Asked together with the plan and the settings, so it adds no wait of its own.
 * Off (503), nothing stored ({plan:null}), an error or an invalid answer: null, and the fixed plan is shown. */
async function requestTodayPlan(signal:AbortSignal):Promise<TodayPlan|null>{
 try{const r=await prefetchedFetch('/api/resolute/today-plan',{cache:'no-store',credentials:'same-origin',redirect:'error',signal});
  if(r.status!==200)return null;const text=await r.text();if(text.length>16384)return null;return parseTodayPlanResponse(JSON.parse(text));}
 catch{return null;}
}

/** The member's own lines (saved plan + closing-price alert settings) and their alert stocks' moves from the reference prices they
 * set, read from the same member data the other RESOLUTE screens use and the site's shared quote copy. undefined while loading,
 * null when there is no saved plan (the card keeps 「ルールを決める」). A failed read leaves the lines out (never made up).
 * What this tab already loaded is used at once (view-memory), so moving back to the home draws the card straight away. */
export function useTodayMember(enabled:boolean,withPrices:boolean):TodayMember|null|undefined{
 const requestSettings=useNotificationClient(),requestPlan=usePlanClient(),review=useReview(),reviewing=review!==null;
 // Only what this tab loaded in the last few minutes is reused; older lines and prices are asked again behind the loader.
 const [member,setMember]=useState<TodayMember|null|undefined>(()=>{if(reviewing)return undefined;const kept=recall<{at:number;member:TodayMember|null}>('today');return kept&&Date.now()-kept.at<HOME_STALE_AFTER_MS?kept.member:undefined;});
 useEffect(()=>{
  if(!enabled)return;
  const c=new AbortController();
  const done=(m:TodayMember|null)=>{if(c.signal.aborted)return;if(!reviewing)remember('today',{at:Date.now(),member:m});setMember(m);};
  void (async()=>{
   // The plan, the alert settings and the AI plan are asked together; settings unreachable: the plan's own lines still count.
   const [planResult,settingsResult,aiResult]=await Promise.allSettled([requestPlan(undefined,c.signal),requestSettings(undefined,c.signal),reviewing?Promise.resolve(null):requestTodayPlan(c.signal)]);
   if(c.signal.aborted)return;
   if(planResult.status==='rejected'){done(NO_LINES);return;}
   const plan=planResult.value.plan;
   if(!plan){done(null);return;}
   const ai=aiResult.status==='fulfilled'?aiResult.value:null;
   const settings=settingsResult.status==='fulfilled'?settingsResult.value.settings:null;
   const lines:Lines={buyDropPct:firstDropPct(plan.buyLines),stopLossPct:plan.stopLossPct??null,surgeCapPct:settings?.surgeCapPct??null};
   const rules:TodayRules={currency:plan.currency,buyLines:plan.buyLines,stopLossPct:plan.stopLossPct??null,reserveMonths:plan.reserveMonths>0?plan.reserveMonths:null,
    perStockCapPct:plan.perStockCapPct>0?plan.perStockCapPct:null,budgetSet:plan.buyBudgetPct!==null&&plan.buyBudgetPct>0};
   const items=settings?settings.watchItems.filter(i=>i.referencePrice>0):[];
   // The rows are always the rule-made ones (owner pack resolute-home-1206 §4), so the prices are read with an AI plan too.
   const holdings=withPrices?parseStored(readRaw()):[];
   const tickers=[...new Set([...items.map(i=>i.symbol),...holdings.map(h=>h.ticker)])].slice(0,100);
   if(!withPrices||!tickers.length){done({lines,stocks:[],ai,rules,shares:null});return;}
   const late=setTimeout(()=>{if(!c.signal.aborted)setMember(m=>m===undefined?{lines,stocks:[],ai,rules,shares:null}:m);},TODAY_PRICE_WAIT_MS);
   try{
    const r=await fetch(`/api/research/market/quotes?tickers=${encodeURIComponent(tickers.join(','))}`,{signal:c.signal});
    if(!r.ok)throw Error('quotes');
    const body=await r.json() as {quotes?:Record<string,FavoriteQuote>};
    const price=(symbol:string)=>{const q=body.quotes?.[symbol];if(!usableFavoriteQuote(q,symbol))return null;const at=Date.parse(q.asOf);
     return Number.isFinite(at)&&Date.now()-at<=FIRST_LINE_PRICE_MAX_AGE_MS?q.price:null;};
    done({lines,ai,rules,shares:holdingShares(holdings,price),stocks:items.flatMap(i=>{const p=price(i.symbol);return p===null?[]:[{symbol:i.symbol,fromReferencePct:round1((p/i.referencePrice-1)*100)}];})});
   }catch{done({lines,stocks:[],ai,rules,shares:null});}finally{clearTimeout(late);}
  })();
  return()=>c.abort();
 },[enabled,withPrices,requestPlan,requestSettings,reviewing]);
 return enabled?member:undefined;
}

/** Each holding's share (%) of the holdings at today's prices. Only when every holding has a usable price; otherwise null. */
export function holdingShares(holdings:readonly {ticker:string;shares:number}[],price:(symbol:string)=>number|null):Record<string,number>|null{
 const by=new Map<string,number>();
 for(const h of holdings){const p=price(h.ticker);if(p===null||!(h.shares>0))return null;by.set(h.ticker,(by.get(h.ticker)??0)+h.shares*p);}
 const total=[...by.values()].reduce((a,b)=>a+b,0);
 return total>0?Object.fromEntries([...by].map(([t,v])=>[t,v/total*100])):null;
}

/** The fixed plan's input from the day's Shock Gauge feed, the market gauge and the member's lines. */
export function todayInput(feed:RiskFeed,snapshot:ThermometerSnapshot|undefined,member:TodayMember):TodayInput{
 // Single-company news is measured on its industry basket (TP半導体40 or TP大型株100), so that basket gives its direction.
 // The shown edition's stories count also on a day without today's own edition, so the member's rule rows stay (owner, Dec 8:
 // only 「★○のニュースを読む」 goes on such a day, see todayTopStory).
 const news=feed.articles.map(a=>{const r=a.market.reading,key=a.market.index==='company'?a.market.company?.basket??'nas100':a.market.index,own=key==='sox'?r?.sox:r?.nas100,other=key==='sox'?r?.nas100:r?.sox;
  return {stars:a.stars,changePercent:(own??other)?.changePercent??null};});
 const top=feed.articles.filter(a=>a.stars!==null).sort((a,b)=>(b.stars??0)-(a.stars??0))[0];
 const index=top?.market.index==='sox'?'sox':'nas100',reading=gaugeReading(snapshot,index);
 const thermometer=reading?{index,band:reading.band,changePercent:snapshot?.moves?.[index]?.changePercent??null}as const:null;
 return {date:feed.date??'',news,thermometer,lines:member.lines,stocks:member.stocks};
}

/** The task rows' input: the day's feed and gauge, the member's lines and rules, the day's highest-rated story. The stored AI plan's
 * investment estimate (server-computed figures, not AI words) is what can tell that the exit line was reached. */
export function todayTaskInput(feed:RiskFeed,snapshot:ThermometerSnapshot|undefined,member:TodayMember):TodayTaskInput{
 // Without today's edition (an earlier one is shown) there is no 「★○のニュースを読む」; every other row stays (owner, Dec 8 §A6).
 return {...todayInput(feed,snapshot,member),estimate:member.ai?.estimate??null,rules:member.rules??null,shares:member.shares??null,topStory:todayTopStory(feed)};
}

/** 今日やること (owner, Nov 25; pack resolute-home-1206 §3–4): the gold-bordered card at the top of TODAY.
 * No saved rules: one line, 「自分のルールを決めましょう」 and a small gold 「今すぐ作る」. With rules: the day's headline, one line, and up to
 * three tasks to tick, then 「一冊を開く」 and, on every day except いつも通りでいい, 「今夜のひと息」 (showsTonight). member: from useTodayMember in the home, which holds its first paint until it is
 * known (no card popping in later). */
export default function TodayCard({locale,feed,snapshot,member,pc=false}:{locale:'ja'|'en';feed:RiskFeed;snapshot?:ThermometerSnapshot;member:TodayMember|null|undefined;pc?:boolean}){
 const en=locale==='en';
 if(member===undefined)return null;
 if(member===null)return <div className={`${s.todayCard} ${s.todayStartCard}`}><div className={s.todayEyebrow}>{en?'What to do today':'今日やること'}</div><div className={s.todayStart}><b>{en?'Set your rules':'自分のルールを決めましょう'}</b><Link className={s.todayStartBtn} href="/resolute/diagnosis">{en?'Start now':'今すぐ作る'}</Link></div></div>;
 return <TodayPlanView view={todayViewWithAi(todayTaskInput(feed,snapshot,member),member.ai)} locale={locale} pc={pc}/>;
}

/** Today's ticks, on this device only: read after the first paint, written on each tick, emptied when the date changes. */
function useTodayChecks(){
 const [state,setState]=useState<{day:string;ids:string[]}>({day:'',ids:[]});
 useEffect(()=>{
  const load=()=>{const day=localDay();setState(v=>{if(v.day===day)return v;let raw:string|null=null;try{raw=localStorage.getItem(TODAY_CHECKS_KEY);}catch{/* no storage */}return {day,ids:readChecks(raw,day)};});};
  load();const timer=setInterval(load,60_000);return()=>clearInterval(timer);
 },[]);
 const toggle=(id:string)=>{const day=localDay();setState(v=>{const ids=v.day===day?v.ids:[];const next=ids.includes(id)?ids.filter(x=>x!==id):[...ids,id];
  try{localStorage.setItem(TODAY_CHECKS_KEY,writeChecks(next,day));}catch{/* kept for this view only */}return {day,ids:next};});};
 return {ids:state.ids,toggle};
}

/** One task: the gold-edged box ticks it (only the box); a row that opens a page, a story or the list opens it from anywhere else. */
function TaskRow({task,done,onTick,locale}:{task:TodayTask;done:boolean;onTick:()=>void;locale:'ja'|'en'}){
 const en=locale==='en',[open,setOpen]=useState(false);
 const words=<><span className={s.taskText}>{task.text[locale]}</span>{task.value?<span className={s.taskValue}>{task.value[locale]}</span>:task.href||task.list?<span className={s.taskMore} aria-hidden="true">›</span>:null}</>;
 return <li className={s.task} data-done={done||undefined}>
  <div className={s.taskRow}>
   <button type="button" className={s.tick} role="checkbox" aria-checked={done} aria-label={task.text[locale]} onClick={onTick}>{done?'✓':''}</button>
   {task.href?<Link className={s.taskBody} href={task.href}>{words}</Link>
    :task.list?<button type="button" className={s.taskBody} aria-expanded={open} onClick={()=>setOpen(o=>!o)}>{words}</button>
    :<div className={s.taskBody}>{words}</div>}
  </div>
  {task.list&&open?<ul className={s.buyList} aria-label={en?'Stocks at a line':'ラインに届いた銘柄'}>{task.list.map(i=><li key={i.symbol}><b>{i.symbol}</b><span>−{i.linePct}%</span><span>{i.amount?.[locale]??''}</span></li>)}</ul>:null}
 </li>;
}

/** pc: the words and buttons on the left, the tasks on the right (02_ホーム_PC). On a phone the buttons are the shared ones. */
export function TodayPlanView({view,locale,pc=false}:{view:TodayView;locale:'ja'|'en';pc?:boolean}){
 const en=locale==='en',{ids,toggle}=useTodayChecks();
 const key=(t:TodayTask)=>`${view.kind}:${t.id}`,done=view.tasks.filter(t=>ids.includes(key(t))).length;
 return <div className={`${s.todayCard} ${pc?s.todayPc:''}`} lang={locale} data-kind={view.kind} data-source={view.source}>
  <div className={s.todayText}><div className={s.todayTop}><div className={s.todayEyebrow}>{en?'What to do today':'今日やること'}</div>{view.tasks.length?<span className={s.todayCount}>{done}/{view.tasks.length}</span>:null}</div>
  <h2 className={s.todayHead}>{view.headline[locale]}</h2>
  {view.line?<p className={s.todayLine}><Phrases text={view.line[locale]}/></p>:null}</div>
  {view.tasks.length?<ul className={s.tasks}>{view.tasks.map(t=><TaskRow key={key(t)} task={t} locale={locale} done={ids.includes(key(t))} onTick={()=>toggle(key(t))}/>)}</ul>:null}
  <div className={s.todayActions}><Link className={pc?s.todayPrimary:`${ds.primary} ${s.todayBtn}`} href="/resolute/notebook">{en?'Open your rulebook →':'一冊を開く →'}</Link>{showsTonight(view.kind)?<Link className={pc?s.todayGhost:`${ds.secondary} ${s.todayBtn}`} href="/resolute/tonight">{en?'A moment to breathe':'今夜のひと息'}</Link>:null}</div>
 </div>;
}
