import test from 'node:test';
import assert from 'node:assert/strict';
import {readFile} from 'node:fs/promises';
import {PGlite} from '@electric-sql/pglite';
import {hash} from '../services/resolute-api/risk-store.mjs';
import {publishRedoOrRetry,retryRedoDay,REDO_RETRY_STALE_MINUTES} from '../services/resolute-api/shock-redo.mjs';
import {parseCandidate} from '../lib/resolute/shock-picks.ts';
import {SUMMARY_QUESTION} from '../lib/resolute/risk.ts';

// Dec 8 (owner): production runs the redo pipeline (RESOLUTE_SHOCK_REDO=true). The 12/8 edition was published at 08:20 JST with no
// story (the 06:00 final plan was built by older code). With RESOLUTE_SHOCK_PUBLISH_RETRY_DAY set to today, a run after 08:20 JST
// rebuilds the final plan with the current code and publishes it at once; a day still 'processing' waits; the 08:20 run is unchanged.
async function resoluteDb(){
 const boot=new PGlite();await boot.exec('CREATE DATABASE resolute');const dump=await boot.dumpDataDir();await boot.close();
 const db=new PGlite({database:'resolute',loadDataDir:dump});
 for(const f of ['001_entitlements.sql','009_risk.sql','030_shock_candidates.sql','031_shock_ai_cache.sql'])await db.exec(await readFile(new URL('../db/resolute/'+f,import.meta.url),'utf8'));
 return {db,pool:{async query(sql,args){const r=await db.query(sql,args);return {...r,rowCount:r.rows.length||r.affectedRows};}}};
}
const Q=SUMMARY_QUESTION.ja;
const sid=n=>hash('redo-retry-'+n);
const reading={from:'2026-12-04',nas100:{changePercent:1.1,multiple:1.2,same:70,total:100},sox:{changePercent:4.4,multiple:2.2,same:36,total:40},fearChange:-5};
const market={index:'nas100',session:'2026-12-05',reading};
// Distinct stories (the final plan's gate, owner Dec 13, treats near-identical headlines as one event).
const STORY_TITLE=n=>['Chip stocks rally on AI demand','Fed officials signal a pause in rate cuts','Oil prices jump after supply cut','Retail sales beat forecasts','Treasury yields climb to new high','Dollar weakens against yen'][(n-1)%6]+(n>6?` (${n})`:'');
const cand=(n,stars)=>parseCandidate({id:sid(n),url:`https://news.example/${n}`,publishedAt:'2026-12-07T20:00:00.000Z',group:'market',rank:n,source:{title:STORY_TITLE(n),tickers:[],publisher:'CNBC'},
 ja:{title:`ニュース${n}`,source:'CNBC',content:`半導体株が買われました。\n${Q}`,date:'2026年12月8日'},en:{title:`Story ${n}`,source:'CNBC',content:`Reported.\n${SUMMARY_QUESTION.en}`,date:'December 7, 2026'},market,suggested:{stars,reason:{ja:'まとめ記事が理由に挙げています',en:'x'},by:'ai'}});
const LINES=['SOXは4.4%高で引けました。決めた配分はそのままで十分だ。','SOXが4.4%上げた日です。上がった日に飛びつかないのが私のやり方。'];
const DAY='2026-12-08',RUN=new Date('2026-12-07T23:20:00Z'),at=min=>new Date(RUN.getTime()+min*60000);
const ENV={RESOLUTE_SHOCK_PUBLISH_RETRY_DAY:DAY};
function builder(){
 const calls=[];
 const build=async({now,edition})=>{calls.push({now:now.toISOString(),to:edition?.to});return {candidates:[cand(1,3),cand(2,3)],planned:[{id:sid(1),stars:3,rizel:{ja:LINES[0],by:'ai'}},{id:sid(2),stars:3,rizel:{ja:LINES[1],by:'ai'}}],wraps:[],diagnostics:{}};};
 return {calls,build};
}
const quiet={readFeed:async()=>({ok:true,enabled:false,items:[],officialUpdates:[],reportUpdates:[]}),readSources:async()=>({stories:[],wraps:[]}),readRecent:async()=>[],readPrevious:async()=>[],log:()=>{}};
const dayRow=async pool=>(await pool.query("SELECT state,jsonb_array_length(articles) AS n FROM resolute.risk_days WHERE day=$1::date",[DAY])).rows[0];

test('redo retry: 12/8 published empty at 08:20 JST → a run at 08:21 JST rebuilds the final plan and publishes at once; once',async()=>{
 const {db,pool}=await resoluteDb();
 try{
  // What the 08:20 run left: the old 06:00 plan was empty (planned=0), the day is published with no story.
  await db.query("INSERT INTO resolute.shock_candidates(day,state,candidates,planned,built_at,published_at,published_source) VALUES($1,'ready','[]','[]','2026-12-07T21:00:00Z','2026-12-07T23:20:00Z','auto')",[DAY]);
  await db.query("INSERT INTO resolute.risk_days(day,state,articles,updated_at) VALUES($1,'ready','[]','2026-12-07T23:20:05Z')",[DAY]);
  const {calls,build}=builder();
  // Without the flag nothing more happens (as before).
  assert.deepEqual(await publishRedoOrRetry({...quiet,build,hour:true,env:{},pool,now:at(1)}),{event:'RIZEL_SHOCK_PUBLISH',result:{state:'already-published',day:DAY}});
  assert.equal(calls.length,0);
  const r=await publishRedoOrRetry({...quiet,build,hour:true,env:ENV,pool,now:at(1)});
  assert.equal(r.event,'RIZEL_SHOCK_PUBLISH_RETRY');assert.deepEqual(r.published,{state:'already-published',day:DAY});
  assert.equal(r.result.state,'retried-ready');assert.equal(r.result.count,2);assert.equal(r.result.planned,2);
  // Built as the final run builds it, for the edition ending at the publish run (08:20 JST).
  assert.deepEqual(calls,[{now:RUN.toISOString(),to:RUN.getTime()}]);
  assert.deepEqual(await dayRow(pool),{state:'ready',n:2});
  const stored=(await pool.query('SELECT jsonb_array_length(planned) AS p,jsonb_array_length(candidates) AS c,published_at IS NOT NULL AS pub FROM resolute.shock_candidates WHERE day=$1::date',[DAY])).rows[0];
  assert.deepEqual(stored,{p:2,c:2,pub:true});
  // A second run (or the flag left in place) publishes nothing more.
  assert.equal((await publishRedoOrRetry({...quiet,build,hour:true,env:ENV,pool,now:at(2)})).result.state,'retry-not-needed');
  assert.equal((await retryRedoDay({...quiet,build,env:ENV,pool,realNow:at(300)})).state,'retry-not-needed');
  assert.equal(calls.length,1);
  // Another day's flag, or before the publish run: nothing.
  assert.equal((await retryRedoDay({...quiet,build,env:{RESOLUTE_SHOCK_PUBLISH_RETRY_DAY:'2026-12-07'},pool,realNow:at(5)})).state,'retry-not-today');
  assert.equal((await retryRedoDay({...quiet,build,env:ENV,pool,realNow:at(-5)})).state,'retry-not-today');
 }finally{await db.close();}
});

test('redo retry: a failed day is retried at once, also outside the publish hour; a failed retry leaves the day retryable',async()=>{
 const {db,pool}=await resoluteDb();
 try{
  await db.query("INSERT INTO resolute.risk_days(day,state,articles,updated_at) VALUES($1,'failed','[]','2026-12-07T23:20:05Z')",[DAY]);
  await assert.rejects(()=>retryRedoDay({...quiet,build:async()=>{throw Error('BUDGET_LIMIT');},env:ENV,pool,realNow:at(2)}),/SHOCK_PUBLISH_FAILED/);
  assert.equal((await dayRow(pool)).state,'failed');
  const {build}=builder();
  const r=await publishRedoOrRetry({...quiet,build,hour:false,env:ENV,pool,now:at(45)});
  assert.equal(r.event,'RIZEL_SHOCK_PUBLISH_RETRY');assert.equal(r.result.state,'retried-ready');
  assert.deepEqual(await dayRow(pool),{state:'ready',n:2});
 }finally{await db.close();}
});

test('redo retry: a day still processing and younger than the margin is refused (no double publish); a missing day waits too',async()=>{
 const {db,pool}=await resoluteDb();
 try{
  const {calls,build}=builder();
  assert.equal(REDO_RETRY_STALE_MINUTES,12);
  // Missing day within the margin: the 08:20 run may still hold it.
  assert.deepEqual(await retryRedoDay({...quiet,build,env:ENV,pool,realNow:at(3)}),{state:'retry-wait',day:DAY});
  assert.equal(await dayRow(pool),undefined);
  await db.query("INSERT INTO resolute.risk_days(day,state,articles,updated_at) VALUES($1,'processing','[]',$2)",[DAY,at(10).toISOString()]);
  assert.deepEqual(await retryRedoDay({...quiet,build,env:ENV,pool,realNow:at(15)}),{state:'retry-wait',day:DAY});
  assert.deepEqual(await retryRedoDay({...quiet,build,env:ENV,pool,realNow:at(21)}),{state:'retry-wait',day:DAY});
  assert.equal(calls.length,0);assert.equal((await dayRow(pool)).state,'processing');
  // Stale: taken over once.
  assert.equal((await retryRedoDay({...quiet,build,env:ENV,pool,realNow:at(23)})).state,'retried-ready');
  assert.equal(calls.length,1);
 }finally{await db.close();}
});

test('redo retry: the 08:20 JST publish run is unchanged, even with the flag set; outside the hour without it nothing runs',async()=>{
 const {db,pool}=await resoluteDb();
 try{
  await db.query("INSERT INTO resolute.shock_candidates(day,state,candidates,planned,built_at) VALUES($1,'ready',$2::jsonb,$3::jsonb,'2026-12-07T21:00:00Z')",
   [DAY,JSON.stringify([cand(1,3),cand(2,3)]),JSON.stringify([{id:sid(1),stars:3,rizel:{ja:LINES[0],by:'ai'}}])]);
  const {calls,build}=builder();
  const r=await publishRedoOrRetry({...quiet,build,hour:true,env:ENV,pool,now:RUN});
  assert.equal(r.event,'RIZEL_SHOCK_PUBLISH');assert.equal(r.published,undefined);
  assert.equal(r.result.state,'ready');assert.equal(r.result.count,1);
  assert.equal(calls.length,0,'the 08:20 run publishes the stored plan, nothing is rebuilt');
  assert.deepEqual(await dayRow(pool),{state:'ready',n:1});
  assert.equal((await publishRedoOrRetry({...quiet,build,hour:true,env:ENV,pool,now:at(1)})).result.state,'retry-not-needed');
  assert.deepEqual(await publishRedoOrRetry({...quiet,build,hour:false,env:{},pool,now:at(60)}),{event:'RIZEL_SHOCK_PUBLISH',result:{state:'outside-window'}});
 }finally{await db.close();}
});
