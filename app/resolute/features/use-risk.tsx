"use client";
import {useEffect,useMemo,useState} from 'react';
import {englishFeed} from '@/lib/resolute/untranslated';
import {reviewScenarioFeed} from '@/lib/resolute/review-scenarios';
import {useReview} from '../review-context';
import {latestRiskDate,parseRiskFeed} from '@/lib/resolute/risk';
import {requestRisk} from '@/lib/resolute/risk-client';
import type {RiskFeed} from '@/lib/resolute/risk';
import {RISK_POLICY} from '@/lib/resolute/risk-policy';
import {lastGood,recall,remember} from '@/lib/resolute/view-memory';
/** The feed this tab already loaded, only while it is still the current Shock Gauge day (a feed kept overnight is not shown). */
function currentFeed(){const f=recall<RiskFeed>('risk');return f&&(f.date===null||f.date===latestRiskDate()||f.previous?.today===latestRiskDate())?f:null;}
/** Shock Gauge feed (衝撃度チェッカー). The feed already loaded in this tab is shown at once and refreshed behind it (no "Loading…" between pages). */
function useRiskAll(){const review=useReview(),reviewing=review!==null,scenario=review?.scenario??'sample';const [feed,setFeed]=useState<RiskFeed|null>(()=>reviewing?null:currentFeed()),[status,setStatus]=useState(()=>!reviewing&&currentFeed()?'ready':'loading');useEffect(()=>{if(reviewing&&scenario!=='live')return;const c=new AbortController();let busy=false,quick=0,retry:ReturnType<typeof setTimeout>|undefined;async function load(){if(busy)return;busy=true;try{const f=reviewing?await fetch("/api/resolute/risk/owner",{cache:"no-store",signal:c.signal}).then(async r=>{if(!r.ok)throw Error("failed");return parseRiskFeed((await r.json()).feed,{shownOnly:false});}):await requestRisk(c.signal);if(!c.signal.aborted){if(!reviewing)remember('risk',f);setFeed(f);setStatus('ready');}}catch(e){if(!c.signal.aborted){const denied=e instanceof Error&&e.message==='denied';
 // A refresh that fails keeps the edition already on screen (owner, Nov 30: members never see an error in its place).
 if(denied){setFeed(null);setStatus('denied');}else{const kept=reviewing?null:lastGood<RiskFeed>('risk');if(kept){setFeed(kept);setStatus('ready');}else{setFeed(null);setStatus('failed');
 // Owner, Dec 19 (「なんで準備中なん？」): one failed read (a 503 while the database dropped a connection) left 「準備しています」 for a whole
 // minute. With nothing on screen, a failed read is tried again after 3, 6 and 12 seconds, then every minute as before.
 if(quick<3)retry=setTimeout(()=>void load(),3000*2**quick++);}}}}finally{busy=false;}}void load();const id=setInterval(()=>void load(),60000);return()=>{c.abort();clearInterval(id);clearTimeout(retry);};},[reviewing,scenario]);const fixture=reviewing?reviewScenarioFeed(scenario):null;return fixture?{feed:fixture,status:'ready'}:{feed,status};}
/** The line shown when there is no story to list. Never an error (owner, Nov 30): a failed load or a day not published yet is a
 * neutral waiting line; the feed itself already falls back to the latest published edition (risk-store.mjs publicRiskFeed). */
export function riskStatus(en:boolean,status:string,state?:string){const t=RISK_POLICY.status,l=en?'en':'ja';return status==='denied'?(en?'You need active access to RESOLUTE alerts.':'有効な通知利用権が必要です'):status==='loading'?(en?'Loading the news…':'ニュースを読み込んでいます…'):state==='preparing'?t.preparing[l]:state==='stopped'?t.stopped[l]:state==='ready'?t.quiet[l]:t.waiting[l];}

/** The feed for the page's language: on the English page, stories with no English are left out (owner, Dec 12). */
export function useRisk(locale?:'ja'|'en'){const r=useRiskAll();const feed=useMemo(()=>r.feed&&locale==='en'?englishFeed(r.feed):r.feed,[r.feed,locale]);return {...r,feed};}
