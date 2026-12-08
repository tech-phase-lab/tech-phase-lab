import test from 'node:test';
import assert from 'node:assert/strict';
import {readFile} from 'node:fs/promises';
import {PGlite} from '@electric-sql/pglite';
import {publicRiskFeed,riskRequest,hash} from '../services/resolute-api/risk-store.mjs';
import {publishPicks,retryPublishDay,publishOrRetry} from '../services/resolute-api/shock-candidates.mjs';
import {readShockGauge} from '../services/resolute-api/today-plan-job.mjs';
import {parseRiskArticle,parseRiskFeed,previousEditionText,SUMMARY_QUESTION} from '../lib/resolute/risk.ts';
import {parseCandidate} from '../lib/resolute/shock-picks.ts';
import {RISK_POLICY} from '../lib/resolute/risk-policy.ts';
import {OWNER_ACCOUNT_ID,PRODUCTION_OWNER_ACCOUNT_ID} from '../lib/membership/entitlements.ts';

// Nov 30 (JST): the candidate run was killed, nothing was published at 08:20, and the member page said 「ニュースを更新できていません」.
// Owner: RESOLUTE is paid; the Shock Gauge never shows members an empty page or that error.
const ERROR_JA='ニュースを更新できていません',ERROR_EN='We couldn’t update the news.';
async function resoluteDb(){
 const boot=new PGlite();await boot.exec('CREATE DATABASE resolute');const dump=await boot.dumpDataDir();await boot.close();
 const db=new PGlite({database:'resolute',loadDataDir:dump});
 for(const f of ['001_entitlements.sql','009_risk.sql','030_shock_candidates.sql','031_shock_ai_cache.sql'])await db.exec(await readFile(new URL('../db/resolute/'+f,import.meta.url),'utf8'));
 await db.exec('UPDATE resolute.risk_control SET enabled=true WHERE id');
 return {db,pool:{async query(sql,args){const r=await db.query(sql,args);return {...r,rowCount:r.rows.length||r.affectedRows};}}};
}
const copy=t=>({ja:{title:t,source:'Example Wire',content:`Example Wireが報じました。\n${SUMMARY_QUESTION.ja}`,date:'2026年11月27日'},en:{title:t,source:'Example Wire',content:`Reported.\n${SUMMARY_QUESTION.en}`,date:'November 27, 2026'}});
const story=(t,stars=3)=>parseRiskArticle({id:hash(t),url:`https://news.example/${hash(t).slice(0,12)}`,publishedAt:'2026-11-27T15:00:00.000Z',market:{index:'nas100',session:null,reading:null},stars,quoteId:null,pick:{source:'auto'},...copy(t)});
const putDay=(pool,day,state,articles)=>pool.query('INSERT INTO resolute.risk_days(day,state,articles,updated_at) VALUES($1::date,$2,$3::jsonb,now()) ON CONFLICT(day) DO UPDATE SET state=EXCLUDED.state,articles=EXCLUDED.articles',[day,state,JSON.stringify(articles)]);
const NOON_1130=new Date('2026-11-30T03:00:00Z');
async function withApproved(fn){const before=process.env.RESOLUTE_RISK_PUBLISH_APPROVED;process.env.RESOLUTE_RISK_PUBLISH_APPROVED='true';
 try{await fn();}finally{if(before===undefined)delete process.env.RESOLUTE_RISK_PUBLISH_APPROVED;else process.env.RESOLUTE_RISK_PUBLISH_APPROVED=before;}}

test('display fallback: today missing, failed, still running or empty → the latest published edition under its own date, never the error',()=>withApproved(async()=>{
 const {db,pool}=await resoluteDb();
 try{
  await putDay(pool,'2026-11-27','ready',[story('Older story',2)]);
  await putDay(pool,'2026-11-28','ready',[story('Chip stocks fall on export curbs',4)]);
  // Nov 29 failed, Nov 30 has no row at all (the publish run never wrote one).
  await putDay(pool,'2026-11-29','failed',[]);
  for(const [label,setup] of [['missing',async()=>{}],['failed',()=>putDay(pool,'2026-11-30','failed',[])],['processing',()=>putDay(pool,'2026-11-30','processing',[])]]){
   await setup();
   const feed=await publicRiskFeed(pool,false,NOON_1130);
   assert.equal(feed.state,'ready',label);assert.equal(feed.date,'2026-11-28',label);
   assert.deepEqual(feed.previous,{today:'2026-11-30',reason:'missing'},label);
   assert.deepEqual(feed.articles.map(a=>a.ja.title),['Chip stocks fall on export curbs'],label);
   // The member app accepts it and labels it with its own date.
   const parsed=parseRiskFeed(JSON.parse(JSON.stringify(feed)));
   assert.deepEqual(previousEditionText(parsed,'ja'),{label:'11/28の衝撃度',line:'今日の衝撃度は準備中です。直近（11/28）の内容を表示しています。'});
   assert.equal(previousEditionText(parsed,'en').label,'Shock Gauge for 11/28');
   assert.ok(!JSON.stringify(feed).includes(ERROR_JA));
  }
  // Inside the morning run window too: the previous edition, not "preparing".
  await db.query("DELETE FROM resolute.risk_days WHERE day='2026-11-30'");
  assert.equal((await publicRiskFeed(pool,false,new Date('2026-11-29T23:30:00Z'))).date,'2026-11-28');
  // A published day with no story to show: today's quiet line plus the latest edition with stories.
  await putDay(pool,'2026-11-30','ready',[]);
  const quiet=await publicRiskFeed(pool,false,NOON_1130);
  assert.equal(quiet.date,'2026-11-28');assert.equal(quiet.previous.reason,'quiet');
  assert.match(previousEditionText(quiet,'ja').line,/^今日は大きなニュースはありません。\d+\/\d+のニュースを表示しています$/);
  // Today's own edition is shown as itself, with no label.
  await putDay(pool,'2026-11-30','processing',[]);await db.query("UPDATE resolute.risk_days SET state='ready',articles=$1::jsonb WHERE day='2026-11-30'",[JSON.stringify([story('Today story',3)])]);
  const own=await publicRiskFeed(pool,false,NOON_1130);
  assert.equal(own.date,'2026-11-30');assert.equal(own.previous,undefined);assert.equal(previousEditionText(own,'ja'),null);
  // The owner's control page keeps the real state of the day.
  await db.query("UPDATE resolute.risk_days SET state='failed',articles='[]' WHERE day='2026-11-30'");
  const control=await publicRiskFeed(pool,true,NOON_1130);
  assert.equal(control.state,'failed');assert.equal(control.date,'2026-11-30');assert.equal(control.previous,undefined);
  // A day the editor stopped (every story hidden) stays stopped; the editor's choice is not overridden.
  await db.query("UPDATE resolute.risk_days SET state='ready',articles=$1::jsonb WHERE day='2026-11-30'",[JSON.stringify([story('Hidden story',3)])]);
  await db.query('INSERT INTO resolute.risk_hidden(article_id) VALUES($1)',[hash('Hidden story')]);
  assert.equal((await publicRiskFeed(pool,false,NOON_1130)).state,'stopped');
 }finally{await db.close();}
}));

test('display fallback: with no edition ever published, a neutral waiting state (never "failed")',()=>withApproved(async()=>{
 const {db,pool}=await resoluteDb();
 try{
  const none=await publicRiskFeed(pool,false,NOON_1130);
  assert.deepEqual(none,{state:'preparing',date:null,articles:[],quotes:[]});
  await putDay(pool,'2026-11-30','failed',[]);
  assert.equal((await publicRiskFeed(pool,false,NOON_1130)).state,'preparing');
  // The member copy carries no error text at all.
  assert.ok(!JSON.stringify(RISK_POLICY.status).includes(ERROR_JA));assert.ok(!JSON.stringify(RISK_POLICY.status).includes(ERROR_EN));
 }finally{await db.close();}
}));

test('display fallback: the member route serves it to members and to the owner accounts alike',()=>withApproved(async()=>{
 const {db,pool}=await resoluteDb();
 try{
  // The route reads the real clock: the published edition is two days before today.
  const today=latestDayOf(new Date()),earlier=new Date(Date.parse(today+'T00:00:00Z')-2*86400000).toISOString().slice(0,10);
  await putDay(pool,earlier,'ready',[story('Chip stocks fall on export curbs',4)]);
  const req=()=>new Request('https://service.test/internal/v1/risk',{method:'GET'});
  for(const user of ['user_member',OWNER_ACCOUNT_ID,PRODUCTION_OWNER_ACCOUNT_ID]){
   const r=await riskRequest(req(),user,async()=>({canReceiveNotifications:true}),pool);
   assert.equal(r.status,200,user);const v=await r.json();
   assert.equal(v.date,earlier,user);assert.equal(v.previous.today,today,user);assert.ok(!JSON.stringify(v).includes(ERROR_JA),user);
  }
 }finally{await db.close();}
}));
const latestDayOf=now=>{const d=new Date(now.getTime()+9*3600000);if(d.getUTCHours()<RISK_POLICY.runHourJst)d.setUTCDate(d.getUTCDate()-1);return d.toISOString().slice(0,10);};

test('feed contract: a previous edition is only valid with stories, an earlier date and a known reason',()=>{
 const base={state:'ready',date:'2026-11-28',articles:[story('A',3)],quotes:[]};
 assert.deepEqual(parseRiskFeed({...base,previous:{today:'2026-11-30',reason:'missing'}}).previous,{today:'2026-11-30',reason:'missing'});
 assert.throws(()=>parseRiskFeed({...base,previous:{today:'2026-11-28',reason:'missing'}}),/INVALID_FEED/);
 assert.throws(()=>parseRiskFeed({...base,previous:{today:'2026-11-30',reason:'other'}}),/INVALID_FEED/);
 assert.throws(()=>parseRiskFeed({...base,articles:[],previous:{today:'2026-11-30',reason:'missing'}}),/INVALID_FEED/);
 assert.equal(parseRiskFeed(base).previous,undefined);
});

test('today plan: its Shock Gauge input is the latest published edition when today is missing, marked previous with its date',async()=>{
 const {db,pool}=await resoluteDb();
 try{
  assert.deepEqual(await readShockGauge(pool,NOON_1130),{state:'unavailable',articles:[]});
  await putDay(pool,'2026-11-28','ready',[story('Chip stocks fall on export curbs',4)]);
  const prev=await readShockGauge(pool,NOON_1130);
  assert.equal(prev.state,'previous');assert.equal(prev.edition,'2026-11-28');assert.equal(prev.articles[0].stars,4);
  await putDay(pool,'2026-11-30','ready',[story('Today story',2)]);
  const today=await readShockGauge(pool,NOON_1130);
  assert.equal(today.state,'ready');assert.equal(today.edition,undefined);assert.equal(today.articles[0].ja.title,'Today story');
 }finally{await db.close();}
});

// ---- Publish fallback (RESOLUTE_SHOCK_OWNER_PICK=true). ----
const sid=n=>hash('story-'+n);
const cand=(n,group,rank,stars)=>parseCandidate({id:sid(n),url:`https://news.example/${n}`,publishedAt:'2026-11-29T15:00:00.000Z',group,rank,source:{title:`Story ${n}`,tickers:[],publisher:'Example Wire'},
 ...copy(`Story ${n}`),market:{index:group==='market'?'nas100':'company',session:null,reading:null},suggested:{stars,reason:{ja:'市場全体に関わる発表です',en:'A market-wide announcement.'},by:'ai'}});
const built=()=>({candidates:[cand(1,'market',1,4),cand(2,'market',2,3),cand(3,'company',1,2)]});
const PUBLISH_1130=new Date('2026-11-29T23:20:00Z');

test('publish fallback: the candidate run was killed and the owner did not pick → the automatic selection publishes, the path is logged, no double publish',async()=>{
 const {db,pool}=await resoluteDb();
 try{
  // What the killed 06:00 run left: a 'processing' claim with no candidates.
  await db.query("INSERT INTO resolute.shock_candidates(day,state,built_at) VALUES('2026-11-30','processing','2026-11-29T21:00:00Z')");
  const logs=[];let builds=0;
  const result=await publishPicks({pool,readFeed:async()=>({ok:true,items:[]}),now:PUBLISH_1130,build:async({limits})=>{builds++;assert.deepEqual(limits,{market:3,company:3});return built();},line:async()=>null,log:l=>logs.push(JSON.parse(l))});
  assert.equal(result.state,'ready');assert.equal(result.source,'auto');assert.equal(result.path,'auto-no-candidates');assert.equal(result.count,3);
  assert.deepEqual(logs.filter(l=>l.event==='RIZEL_SHOCK_PUBLISH_PATH'),[{event:'RIZEL_SHOCK_PUBLISH_PATH',day:'2026-11-30',path:'auto-no-candidates',count:3}]);
  const day=(await pool.query("SELECT state,articles FROM resolute.risk_days WHERE day='2026-11-30'")).rows[0];
  assert.equal(day.state,'ready');assert.deepEqual(day.articles.map(a=>a.pick.source),['auto','auto','auto']);
  // A second publish run (or a retry left in place) publishes nothing more.
  assert.equal((await publishPicks({pool,readFeed:async()=>{throw Error('not read');},now:new Date(PUBLISH_1130.getTime()+5*60000),build:async()=>{throw Error('not built');},line:async()=>null,log:()=>{}})).state,'already-published');
  const env={RESOLUTE_SHOCK_PUBLISH_RETRY_DAY:'2026-11-30'};
  assert.deepEqual(await retryPublishDay({env,realNow:new Date('2026-11-30T08:30:00Z'),pool,readFeed:async()=>{throw Error('not read');},build:async()=>{throw Error('not built');},line:async()=>null,log:()=>{}}),{state:'retry-not-needed',day:'2026-11-30'});
  assert.equal(builds,1);
 }finally{await db.close();}
});

test('publish fallback: candidates mailed but the owner did not answer → the planned three; the owner\'s answer still wins',async()=>{
 const {db,pool}=await resoluteDb();
 try{
  const list=[cand(1,'market',1,4),cand(2,'market',2,3),cand(3,'company',1,2)];
  await db.query("INSERT INTO resolute.shock_candidates(day,state,built_at,candidates,planned) VALUES('2026-11-30','ready','2026-11-29T21:00:00Z',$1::jsonb,$2::jsonb)",[JSON.stringify(list),JSON.stringify([{id:sid(1),stars:4},{id:sid(2),stars:3}])]);
  const logs=[];
  const r=await publishPicks({pool,readFeed:async()=>{throw Error('not read');},now:PUBLISH_1130,build:async()=>{throw Error('not built');},line:async()=>null,log:l=>logs.push(JSON.parse(l))});
  assert.equal(r.path,'planned-no-answer');assert.equal(r.count,2);
  // The owner's own picks (made before 08:00) are published as answered: the owner path is unchanged.
  const {db:db2,pool:pool2}=await resoluteDb();
  try{
   await db2.query("INSERT INTO resolute.shock_candidates(day,state,built_at,candidates,planned,picks,picked_at) VALUES('2026-11-30','ready','2026-11-29T21:00:00Z',$1::jsonb,$2::jsonb,$3::jsonb,'2026-11-29T22:30:00Z')",[JSON.stringify(list),JSON.stringify([{id:sid(1),stars:4}]),JSON.stringify([{id:sid(3),stars:5}])]);
   const owner=await publishPicks({pool:pool2,readFeed:async()=>{throw Error('not read');},now:PUBLISH_1130,build:async()=>{throw Error('not built');},line:async()=>null,log:()=>{}});
   assert.equal(owner.source,'owner');assert.equal(owner.path,'owner-pick');
   const a=(await pool2.query("SELECT articles FROM resolute.risk_days WHERE day='2026-11-30'")).rows[0].articles.map(parseRiskArticle);
   assert.deepEqual(a.map(x=>[x.ja.title,x.stars,x.pick.source]),[['Story 3',5,'owner']]);
  }finally{await db2.close();}
 }finally{await db.close();}
});

test('one-off retry: only for today, after the publish run, only while today is missing, failed or empty; once',async()=>{
 const {db,pool}=await resoluteDb();
 try{
  const opts={readFeed:async()=>({ok:true,items:[]}),build:async()=>built(),line:async()=>null,log:()=>{}};
  const at=new Date('2026-11-30T08:30:00Z');
  assert.deepEqual(await retryPublishDay({...opts,env:{},realNow:at,pool}),{state:'retry-off'});
  assert.deepEqual(await retryPublishDay({...opts,env:{RESOLUTE_SHOCK_PUBLISH_RETRY_DAY:'2026-11-29'},realNow:at,pool}),{state:'retry-not-today',day:'2026-11-29'});
  // Not before the publish run (08:20 JST); a missing day only after the stale-claim margin (the publish run may still be running).
  assert.equal((await retryPublishDay({...opts,env:{RESOLUTE_SHOCK_PUBLISH_RETRY_DAY:'2026-11-30'},realNow:new Date('2026-11-29T23:15:00Z'),pool})).state,'retry-not-today');
  assert.equal((await retryPublishDay({...opts,env:{RESOLUTE_SHOCK_PUBLISH_RETRY_DAY:'2026-11-30'},realNow:new Date('2026-11-29T23:25:00Z'),pool})).state,'retry-wait');
  assert.equal((await pool.query("SELECT count(*)::int AS n FROM resolute.risk_days WHERE day='2026-11-30'")).rows[0].n,0);
  // The publish run failed: the day is 'failed'; the candidate run left a 'processing' claim.
  await putDay(pool,'2026-11-30','failed',[]);
  await db.query("INSERT INTO resolute.shock_candidates(day,state,built_at,published_at) VALUES('2026-11-30','processing','2026-11-29T21:00:00Z','2026-11-29T23:20:00Z')");
  let reads=0;
  const env={RESOLUTE_SHOCK_PUBLISH_RETRY_DAY:'2026-11-30'};
  const r=await retryPublishDay({...opts,readFeed:async({since})=>{reads++;assert.equal(since,Date.parse('2026-11-29T08:20:00+09:00'));return {ok:true,items:[]};},env,realNow:at,pool});
  assert.equal(r.state,'retried-ready');assert.equal(r.path,'auto-no-candidates');assert.equal(r.count,3);assert.equal(reads,1);
  const day=(await pool.query("SELECT state,jsonb_array_length(articles) AS n FROM resolute.risk_days WHERE day='2026-11-30'")).rows[0];
  assert.deepEqual(day,{state:'ready',n:3});
  // Left in place, it never runs again on a day with stories.
  assert.deepEqual(await retryPublishDay({...opts,env,realNow:new Date(at.getTime()+3600000),pool}),{state:'retry-not-needed',day:'2026-11-30'});
  // Members now get today's own edition.
  await withApproved(async()=>{const f=await publicRiskFeed(pool,false,at);assert.equal(f.date,'2026-11-30');assert.equal(f.previous,undefined);});
 }finally{await db.close();}
});

test('one-off retry: a day with no row at all and no candidates row is produced; a failed retry leaves the day retryable',async()=>{
 const {db,pool}=await resoluteDb();
 try{
  const env={RESOLUTE_SHOCK_PUBLISH_RETRY_DAY:'2026-11-30'},at=new Date('2026-11-30T08:30:00Z');
  await assert.rejects(()=>retryPublishDay({env,realNow:at,pool,readFeed:async()=>({ok:true,items:[]}),build:async()=>built(),line:async()=>{throw Error('BUDGET_LIMIT');},log:()=>{}}),/SHOCK_PUBLISH_FAILED/);
  assert.equal((await pool.query("SELECT state FROM resolute.risk_days WHERE day='2026-11-30'")).rows[0].state,'failed');
  const r=await retryPublishDay({env,realNow:new Date(at.getTime()+60000),pool,readFeed:async()=>({ok:true,items:[]}),build:async()=>built(),line:async()=>null,log:()=>{}});
  assert.equal(r.state,'retried-ready');
 }finally{await db.close();}
});

// Dec 7 (owner): a retry of an empty or failed edition runs at once, also during the publish hour; the 12-minute wait is kept only for
// a day still 'processing' (or missing), so a run in flight is never raced; the 08:20 publish run itself is unchanged.
const RETRY_ENV={RESOLUTE_SHOCK_PUBLISH_RETRY_DAY:'2026-11-30'};
const at=min=>new Date(PUBLISH_1130.getTime()+min*60000);
test('immediate retry: published empty at 08:20 JST → a run at 08:21 JST (publish hour) retries at once and publishes; once',async()=>{
 const {db,pool}=await resoluteDb();
 try{
  const opts={readFeed:async()=>({ok:true,items:[]}),line:async()=>null,log:()=>{}};
  const empty=await publishPicks({...opts,pool,now:PUBLISH_1130,build:async()=>({candidates:[]})});
  assert.equal(empty.count,0);
  assert.deepEqual((await pool.query("SELECT state,jsonb_array_length(articles) AS n FROM resolute.risk_days WHERE day='2026-11-30'")).rows[0],{state:'ready',n:0});
  // Without the flag a run in the hour does nothing more (as before).
  const off=await publishOrRetry({...opts,hour:true,env:{},pool,now:at(1),build:async()=>{throw Error('not built');}});
  assert.deepEqual(off,{event:'RIZEL_SHOCK_PUBLISH',result:{state:'already-published',day:'2026-11-30'}});
  let reads=0;
  const r=await publishOrRetry({...opts,hour:true,env:RETRY_ENV,pool,now:at(1),build:async()=>built(),readFeed:async({since})=>{reads++;assert.equal(since,Date.parse('2026-11-29T08:20:00+09:00'));return {ok:true,items:[]};}});
  assert.equal(r.event,'RIZEL_SHOCK_PUBLISH_RETRY');assert.equal(r.result.state,'retried-ready');assert.equal(r.result.count,3);assert.equal(reads,1);
  assert.deepEqual(r.published,{state:'already-published',day:'2026-11-30'});
  assert.deepEqual((await pool.query("SELECT state,jsonb_array_length(articles) AS n FROM resolute.risk_days WHERE day='2026-11-30'")).rows[0],{state:'ready',n:3});
  // A second run publishes nothing more.
  const again=await publishOrRetry({...opts,hour:true,env:RETRY_ENV,pool,now:at(2),build:async()=>{throw Error('not built');}});
  assert.deepEqual(again.result,{state:'retry-not-needed',day:'2026-11-30'});
  assert.equal((await retryPublishDay({...opts,env:RETRY_ENV,pool,realNow:at(30),build:async()=>{throw Error('not built');}})).state,'retry-not-needed');
  // A failed day is retried at once too.
  await putDay(pool,'2026-11-30','failed',[]);
  assert.equal((await retryPublishDay({...opts,env:RETRY_ENV,pool,realNow:at(3),build:async()=>built()})).state,'retried-ready');
 }finally{await db.close();}
});
test('immediate retry: a day still processing and younger than 12 minutes is refused; taken over once stale',async()=>{
 const {db,pool}=await resoluteDb();
 try{
  const opts={readFeed:async()=>({ok:true,items:[]}),line:async()=>null,log:()=>{},build:async()=>built()};
  await db.query("INSERT INTO resolute.risk_days(day,state,articles,updated_at) VALUES('2026-11-30','processing','[]',$1)",[at(15).toISOString()]);
  assert.deepEqual(await retryPublishDay({...opts,env:RETRY_ENV,pool,realNow:at(20)}),{state:'retry-wait',day:'2026-11-30'});
  assert.deepEqual(await retryPublishDay({...opts,env:RETRY_ENV,pool,realNow:at(5)}),{state:'retry-wait',day:'2026-11-30'});
  assert.equal((await pool.query("SELECT state FROM resolute.risk_days WHERE day='2026-11-30'")).rows[0].state,'processing');
  assert.equal((await retryPublishDay({...opts,env:RETRY_ENV,pool,realNow:at(28)})).state,'retried-ready');
 }finally{await db.close();}
});
test('immediate retry: the 08:20 JST publish run is unchanged, even with the flag set; outside the hour without it nothing runs',async()=>{
 const {db,pool}=await resoluteDb();
 try{
  const list=[cand(1,'market',1,4),cand(2,'market',2,3),cand(3,'company',1,2)];
  await db.query("INSERT INTO resolute.shock_candidates(day,state,built_at,candidates,planned) VALUES('2026-11-30','ready','2026-11-29T21:00:00Z',$1::jsonb,$2::jsonb)",[JSON.stringify(list),JSON.stringify([{id:sid(1),stars:4},{id:sid(2),stars:3}])]);
  const opts={readFeed:async()=>{throw Error('not read');},build:async()=>{throw Error('not built');},line:async()=>null,log:()=>{}};
  const r=await publishOrRetry({...opts,hour:true,env:RETRY_ENV,pool,now:PUBLISH_1130});
  assert.equal(r.event,'RIZEL_SHOCK_PUBLISH');assert.equal(r.published,undefined);
  assert.equal(r.result.state,'ready');assert.equal(r.result.path,'planned-no-answer');assert.equal(r.result.count,2);
  assert.equal((await publishOrRetry({...opts,hour:true,env:RETRY_ENV,pool,now:at(1)})).result.state,'retry-not-needed');
  assert.deepEqual((await pool.query("SELECT state,jsonb_array_length(articles) AS n FROM resolute.risk_days WHERE day='2026-11-30'")).rows[0],{state:'ready',n:2});
  assert.deepEqual(await publishOrRetry({...opts,hour:false,env:{},pool,now:at(60)}),{event:'RIZEL_SHOCK_PUBLISH',result:{state:'outside-window'}});
 }finally{await db.close();}
});
