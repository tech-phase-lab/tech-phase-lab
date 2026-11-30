import test from 'node:test';
import assert from 'node:assert/strict';
import {readFile} from 'node:fs/promises';
import {spawnSync} from 'node:child_process';
import {fileURLToPath} from 'node:url';
import {PGlite} from '@electric-sql/pglite';
import {runCandidates,claimCandidates,claimPublish,publishPicks,rankStories,STALE_CLAIM_MINUTES,TAKEOVER_MARK} from '../services/resolute-api/shock-candidates.mjs';
import {claimDailyRun,STALE_DAILY_CLAIM_MINUTES} from '../services/resolute-api/rizel-daily-review.mjs';
import {todayPlanExitCode} from '../services/resolute-api/today-plan-job.mjs';
import {MOVES_FALLBACK} from '../services/resolute-api/risk-moves.mjs';
import {memoryLimitBytes,jobStartLine,watchJob,CGROUP_LIMIT_FILES} from '../lib/resolute/job-log.ts';
import {collectThermometer,parseStockHistories,SHOCK_HISTORY_BARS,TAIL_BARS,HISTORY_BARS} from '../lib/resolute/thermometer-provider.ts';
import {parseRiskArticle,SUMMARY_QUESTION} from '../lib/resolute/risk.ts';
import {hash} from '../services/resolute-api/risk-store.mjs';

// Nov 29–30 (JST): the 06:00 candidate run was killed at its 250 MB memory limit, left the day's claim 'processing', and the 06:30
// retry stopped at 'already-claimed': no candidates mail on two days. The thermometer job was killed the same way on Nov 27.
const RUN=new Date('2026-11-29T21:30:00Z'),DAY='2026-11-30',min=n=>new Date(RUN.getTime()-n*60000).toISOString();
async function resoluteDb(){
 const boot=new PGlite();await boot.exec('CREATE DATABASE resolute');const dump=await boot.dumpDataDir();await boot.close();
 const db=new PGlite({database:'resolute',loadDataDir:dump});
 for(const f of ['001_entitlements.sql','009_risk.sql','030_shock_candidates.sql','031_shock_ai_cache.sql'])await db.exec(await readFile(new URL('../db/resolute/'+f,import.meta.url),'utf8'));
 return db;
}
const filler='The report described the session in detail, with comments from strategists and traders about the drivers of the move and the sectors involved.';
const row=(title,publishedAt)=>({title,bodyEn:`${title}. ${filler}`,url:`https://news.example/${hash(title).slice(0,16)}`,publishedAt,publisher:'Example Wire',tickers:[],lane:'market',sentiment:'negative'});
const feed={ok:true,enabled:false,items:[],officialUpdates:[],reportUpdates:['Stocks slip as tariffs weigh on chipmakers','Treasury yields jump after inflation data','Oil prices surge on supply fears'].map((t,i)=>row(t,`2026-11-29T1${i}:00:00.000Z`)),reportCoverage:{configured:true,marketLane:true}};
const draftOf=c=>parseRiskArticle({id:c.id,url:c.url,publishedAt:c.publishedAt,market:{index:'nas100',session:null,reading:null},stars:null,quoteId:null,
 ja:{title:c.title.slice(0,80),source:'Example Wire',content:`Example Wireが報じました。\n${SUMMARY_QUESTION.ja}`,date:'2026年11月29日'},en:{title:c.title.slice(0,80),source:'Example Wire',content:`Reported.\n${SUMMARY_QUESTION.en}`,date:'November 29, 2026'}});
const runOptions=paid=>({rank:args=>rankStories({...args,call:async({input})=>{paid.push('rank');return {market:JSON.parse(input).stories.map((s,i)=>({key:s.key,stars:Math.max(1,5-i),reasonJa:'市場全体に関わるニュース',reasonEn:'Market-wide news.'})),company:[]};}}),
 translate:async({titles})=>titles.map(()=>null),line:async()=>null,summarize:async c=>{paid.push('summary');return draftOf(c);},mail:async()=>({state:'sent'})});
const events=lines=>lines.map(l=>JSON.parse(l));

test('candidates: a claim left processing by a killed run is taken over once by the retry, logged, and the day is built',async()=>{
 const db=await resoluteDb();
 try{
  assert.ok(STALE_CLAIM_MINUTES*60>610,'longer than the container limit (timeout 600 s + KILL after 10 s)');
  await db.query("INSERT INTO resolute.shock_candidates(day,state,built_at) VALUES($1,'processing',$2)",[DAY,min(30)]);
  const paid=[],log=[];
  const r=await runCandidates({pool:db,readFeed:async()=>feed,now:RUN,log:l=>log.push(l),...runOptions(paid)});
  assert.equal(r.state,'ready');assert.equal(r.takeover,true);assert.ok(paid.length>0);
  const take=events(log).find(e=>e.event==='RIZEL_SHOCK_CANDIDATES_TAKEOVER');
  assert.deepEqual(take,{event:'RIZEL_SHOCK_CANDIDATES_TAKEOVER',day:DAY,state:'taken-over',claimStartedAt:min(30),staleMinutes:30});
  const stored=(await db.query('SELECT state,mail_state FROM resolute.shock_candidates WHERE day=$1',[DAY])).rows[0];
  assert.deepEqual(stored,{state:'ready',mail_state:'sent'},'the mail state replaces the takeover mark');
 }finally{await db.close();}
});

test('candidates: a fresh processing claim (a run still working) is respected; no AI work, no takeover',async()=>{
 const db=await resoluteDb();
 try{
  await db.query("INSERT INTO resolute.shock_candidates(day,state,built_at) VALUES($1,'processing',$2)",[DAY,min(5)]);
  const paid=[],log=[];
  assert.deepEqual(await runCandidates({pool:db,readFeed:async()=>{throw Error('not read');},now:RUN,log:l=>log.push(l),...runOptions(paid)}),{state:'already-claimed',day:DAY});
  assert.deepEqual(paid,[]);assert.deepEqual(log,[]);
  assert.equal((await db.query('SELECT built_at FROM resolute.shock_candidates WHERE day=$1',[DAY])).rows[0].built_at.toISOString(),min(5));
  // A ready day is never taken over, however old.
  await db.query("UPDATE resolute.shock_candidates SET state='ready',built_at=$2 WHERE day=$1",[DAY,min(300)]);
  assert.deepEqual(await claimCandidates(db,DAY,RUN,()=>{}),{claimed:false});
  // A failed day is retried as before.
  await db.query("UPDATE resolute.shock_candidates SET state='failed' WHERE day=$1",[DAY]);
  assert.deepEqual(await claimCandidates(db,DAY,RUN,()=>{}),{claimed:true});
 }finally{await db.close();}
});

test('candidates: two retries racing for the same stale claim: exactly one proceeds; a second takeover is refused and logged',async()=>{
 const db=await resoluteDb();
 try{
  await db.query("INSERT INTO resolute.shock_candidates(day,state,built_at) VALUES($1,'processing',$2)",[DAY,min(30)]);
  const log=[],both=await Promise.all([claimCandidates(db,DAY,RUN,l=>log.push(l)),claimCandidates(db,DAY,new Date(RUN.getTime()+1000),l=>log.push(l))]);
  assert.equal(both.filter(c=>c.claimed).length,1,'compare-and-set: never both');
  assert.equal(events(log).filter(e=>e.state==='taken-over').length,1);
  // The taken-over run is killed too: its claim goes stale again. No third paid run.
  await db.query('UPDATE resolute.shock_candidates SET built_at=$2 WHERE day=$1',[DAY,min(20)]);
  assert.equal((await db.query('SELECT mail_state FROM resolute.shock_candidates WHERE day=$1',[DAY])).rows[0].mail_state,TAKEOVER_MARK);
  const paid=[],again=[];
  assert.deepEqual(await runCandidates({pool:db,readFeed:async()=>feed,now:RUN,log:l=>again.push(l),...runOptions(paid)}),{state:'already-claimed',day:DAY,reason:'takeover-used'});
  assert.deepEqual(paid,[]);
  assert.deepEqual(events(again),[{event:'RIZEL_SHOCK_CANDIDATES_TAKEOVER',day:DAY,state:'refused-second-takeover',claimStartedAt:min(20)}]);
 }finally{await db.close();}
});

test('publish: a killed publish run is taken over once (day stored as processing first); a fresh or failed one is not',async()=>{
 const db=await resoluteDb();
 try{
  const at=new Date('2026-11-29T23:40:00Z'),ago=n=>new Date(at.getTime()-n*60000).toISOString();
  // Fresh: a publish run still working.
  await db.query("INSERT INTO resolute.shock_candidates(day,state,built_at,published_at) VALUES($1,'ready',$2,$3)",[DAY,ago(200),ago(5)]);
  assert.deepEqual(await claimPublish(db,DAY,at,()=>{}),{row:null});
  // Killed 20 minutes ago: nothing stored, no source. Two runs race; one proceeds.
  await db.query('UPDATE resolute.shock_candidates SET published_at=$2 WHERE day=$1',[DAY,ago(20)]);
  const log=[],both=await Promise.all([claimPublish(db,DAY,at,l=>log.push(l)),claimPublish(db,DAY,new Date(at.getTime()+1000),l=>log.push(l))]);
  assert.equal(both.filter(c=>c.row).length,1);assert.equal(both.find(c=>c.row).takeover,true);
  assert.equal((await db.query('SELECT state FROM resolute.risk_days WHERE day=$1',[DAY])).rows[0].state,'processing');
  assert.deepEqual(events(log).filter(e=>e.state==='taken-over').map(e=>[e.event,e.staleMinutes]),[['RIZEL_SHOCK_PUBLISH_TAKEOVER',20]]);
  // The takeover is killed too: refused, logged, and the CLI exits 1 (reason).
  await db.query('UPDATE resolute.shock_candidates SET published_at=$2 WHERE day=$1',[DAY,ago(15)]);
  const again=[];
  assert.deepEqual(await publishPicks({pool:db,readFeed:async()=>{throw Error('not read');},now:at,log:l=>again.push(l)}),{state:'already-published',day:DAY,reason:'takeover-used'});
  assert.equal(events(again)[0].state,'refused-second-takeover');
  // A run that failed normally stored a failed day: never taken over (as before).
  await db.query("UPDATE resolute.risk_days SET state='failed' WHERE day=$1",[DAY]);
  assert.deepEqual(await claimPublish(db,DAY,at,()=>{}),{row:null});
 }finally{await db.close();}
});

test('daily review claim: a killed run is taken over once by compare-and-set on state and started_at; fresh claims are respected',async()=>{
 const db=new PGlite();await db.exec('CREATE ROLE resolute_rizel_writer');await db.exec(await readFile(new URL('../db/resolute/013_rizel_daily_review.sql',import.meta.url),'utf8'));
 try{
  assert.ok(STALE_DAILY_CLAIM_MINUTES*60>610);
  const at=new Date('2026-11-29T23:40:00Z'),ago=n=>new Date(at.getTime()-n*60000).toISOString();
  assert.deepEqual(await claimDailyRun(db,DAY,at,()=>{}),{claimed:true},'a new day');
  assert.deepEqual(await claimDailyRun(db,DAY,at,()=>{}),{claimed:false},'its own fresh claim');
  await db.query("UPDATE public.resolute_rizel_daily_runs SET started_at=$2,candidate_count=2,selection_refs='[{\"articleId\":\"x\"}]' WHERE day=$1",[DAY,ago(25)]);
  const log=[],both=await Promise.all([claimDailyRun(db,DAY,at,l=>log.push(l)),claimDailyRun(db,DAY,new Date(at.getTime()+1000),l=>log.push(l))]);
  assert.equal(both.filter(c=>c.claimed).length,1);
  assert.deepEqual(events(log).filter(e=>e.state==='taken-over').map(e=>e.staleMinutes),[25]);
  const r=(await db.query('SELECT state,candidate_count,selection_refs,finished_at FROM public.resolute_rizel_daily_runs WHERE day=$1',[DAY])).rows[0];
  assert.equal(r.state,'processing');assert.equal(r.candidate_count,0);assert.deepEqual(r.selection_refs,[]);assert.ok(r.finished_at,'the takeover mark');
  await db.query('UPDATE public.resolute_rizel_daily_runs SET started_at=$2 WHERE day=$1',[DAY,ago(15)]);
  const again=[];
  assert.deepEqual(await claimDailyRun(db,DAY,at,l=>again.push(l)),{claimed:false,reason:'takeover-used'});
  assert.equal(events(again)[0].state,'refused-second-takeover');
  // A failed day stays failed (paid generation is not repeated).
  await db.query("UPDATE public.resolute_rizel_daily_runs SET state='failed',started_at=$2 WHERE day=$1",[DAY,ago(300)]);
  assert.deepEqual(await claimDailyRun(db,DAY,at,()=>{}),{claimed:false});
 }finally{await db.close();}
});

test('job log: the start line names the job, the mode and the container memory limit, before anything else; the end line the peak',()=>{
 const files={[CGROUP_LIMIT_FILES[0]]:'max\n',[CGROUP_LIMIT_FILES[1]]:'262144000\n'};
 const read=p=>{if(!(p in files))throw Error('ENOENT');return files[p];};
 assert.equal(memoryLimitBytes(read,()=>0),262144000,'cgroup v2 "max" falls through to v1');
 assert.equal(memoryLimitBytes(p=>p===CGROUP_LIMIT_FILES[0]?'1000000000':'',()=>0),1000000000);
 assert.equal(memoryLimitBytes(()=>{throw Error('ENOENT');},()=>250000000),250000000,'Node\'s own view when no cgroup file');
 assert.equal(memoryLimitBytes(()=>'9223372036854771712',()=>0),null,'unlimited');
 const line=jobStartLine('rizel-daily-review','candidates',{limit:250000000,now:RUN,rss:50*1048576,heapLimit:2048*1048576});
 assert.deepEqual(line,{event:'RESOLUTE_JOB_START',job:'rizel-daily-review',mode:'candidates',startedAt:RUN.toISOString(),memoryLimitMB:238,heapLimitMB:2048,rssMB:50});
 const out=[],w=watchJob('thermometer-refresh','refresh',{log:l=>out.push(JSON.parse(l)),limit:null,timers:false,now:()=>RUN});
 assert.deepEqual(out,[{...w.start}]);assert.equal(out[0].memoryLimitMB,null);
 w.end({status:'stored'});
 assert.equal(out[1].event,'RESOLUTE_JOB_END');assert.equal(out[1].status,'stored');assert.ok(out[1].peakRssMB>0);
});

const root=fileURLToPath(new URL('..',import.meta.url));
const firstLine=(args,env)=>{const r=spawnSync(process.execPath,['--experimental-strip-types',...args],{cwd:root,env:{PATH:process.env.PATH,...env},encoding:'utf8',timeout:60000});
 return {status:r.status,lines:r.stdout.trim().split('\n').map(l=>JSON.parse(l))};};
test('job log: each cron entry point prints RESOLUTE_JOB_START first, even when it then stops (disabled)',()=>{
 for(const [args,env,job,mode] of [[['services/resolute-api/rizel-daily-review-cli.mjs','candidates'],{},'rizel-daily-review','candidates'],
  [['services/resolute-api/rizel-daily-review-cli.mjs'],{},'rizel-daily-review','publish'],
  [['scripts/resolute/refresh-thermometer.mts'],{},'thermometer-refresh','refresh'],
  [['services/resolute-api/today-plan-job.mjs'],{RESOLUTE_TODAY_PLAN_JOB_ENABLED:'false'},'today-plan','daily']]){
  const {status,lines}=firstLine(args,env);
  assert.equal(status,0,args.join(' '));
  assert.equal(lines[0].event,'RESOLUTE_JOB_START');assert.equal(lines[0].job,job);assert.equal(lines[0].mode,mode);
  assert.ok('memoryLimitMB' in lines[0]&&Number.isInteger(lines[0].heapLimitMB));
  assert.equal(lines.at(-1).event,'RESOLUTE_JOB_END');assert.equal(lines.length,3);
 }
});

test('job log: an uncaught rejection is named (never its message); a thermometer failure logs one line with stage and code',()=>{
 const crash=spawnSync(process.execPath,['--experimental-strip-types','--input-type=module','-e',"const {watchJob}=await import('./lib/resolute/job-log.ts');watchJob('x','y');Promise.reject(new TypeError('https://secret.example/?apikey=k'));"],{cwd:root,env:{PATH:process.env.PATH},encoding:'utf8',timeout:60000});
 const out=crash.stdout.trim().split('\n').map(l=>JSON.parse(l));
 assert.notEqual(crash.status,0);
 assert.deepEqual(out.map(l=>l.event),['RESOLUTE_JOB_START','RESOLUTE_JOB_CRASH']);
 assert.equal(out[1].error,'TypeError');assert.equal(out[1].origin,'unhandledRejection');assert.ok(!crash.stdout.includes('secret'));
 const r=spawnSync(process.execPath,['--experimental-strip-types','scripts/resolute/refresh-thermometer.mts'],{cwd:root,encoding:'utf8',timeout:60000,
  env:{PATH:process.env.PATH,RESOLUTE_THERMOMETER_COLLECT_ENABLED:'1',RESOLUTE_THERMOMETER_WRITE_DATABASE_URL:'postgres://w:p@127.0.0.1:1/db',TWELVE_DATA_API_KEY:'k'}});
 assert.equal(r.status,1);
 const failed=r.stderr.split('\n').filter(l=>l.startsWith('{')).map(l=>JSON.parse(l));
 assert.deepEqual(failed,[{event:'RESOLUTE_THERMOMETER_REFRESH',status:'failed',stage:'connect',code:'ECONNREFUSED'}]);
 assert.deepEqual(r.stdout.trim().split('\n').map(l=>JSON.parse(l).event),['RESOLUTE_JOB_START','RESOLUTE_JOB_END']);
});

test('today plan: no thermometer snapshot is a skip (exit 0, state kept); errors and other states still exit 1',()=>{
 assert.equal(todayPlanExitCode({state:'thermometer-not-ready',session:'2026-11-27'}),0);
 assert.equal(todayPlanExitCode({state:'done',errors:0}),0);
 assert.equal(todayPlanExitCode({state:'done',errors:2}),1);
 assert.equal(todayPlanExitCode({state:'calendar-unavailable'}),1);
});

// ---- Memory (Nov 30). ----
const SESSION='2026-11-27';
const calendar=n=>{const out=[],d=new Date(SESSION+'T00:00:00Z');while(out.length<n){const w=d.getUTCDay();if(w&&w<6)out.push(d.toISOString().slice(0,10));d.setUTCDate(d.getUTCDate()-1);}return out;};
const CAL=calendar(600);
function provider(urls){
 return async url=>{urls.push(url);const symbols=url.searchParams.get('symbol').split(','),n=Number(url.searchParams.get('outputsize')),body={};
  for(const [k,s] of symbols.entries()){let p=50+k*3;const values=[];
   for(let i=0;i<Math.min(n,CAL.length);i++){if(i%89===k%89&&i>5)continue;p*=1+Math.sin(i*0.41+k*1.7)*0.013;values.push({datetime:CAL[i],open:p.toFixed(4),high:(p*(1.004+(i%5)/500)).toFixed(4),low:(p*(0.996-(i%3)/400)).toFixed(4),close:p.toFixed(4),volume:'1000'});}
   body[s]={values};}
  const text=JSON.stringify(body);return {ok:true,status:200,json:async()=>JSON.parse(text)};};
}
const rosters={nasdaq100:Array.from({length:24},(_,i)=>`L${String.fromCharCode(65+i)}`),semiconductors:Array.from({length:12},(_,i)=>`S${String.fromCharCode(65+i)}`)};
const close=(a,b,path='')=>{
 if(typeof a==='number'&&typeof b==='number'){assert.ok(Math.abs(a-b)<=1e-9*Math.max(1,Math.abs(a)),`${path}: ${a} vs ${b}`);return;}
 if(a&&typeof a==='object'){assert.deepEqual(Object.keys(a).sort(),Object.keys(b??{}).sort(),path);for(const k of Object.keys(a))close(a[k],b[k],`${path}.${k}`);return;}
 assert.equal(a,b,path);
};
test('memory: the Shock Gauge fallback reads 160 bars, not 20 years, and gets the same moves (same credits: per symbol)',async()=>{
 assert.equal(MOVES_FALLBACK.historyBars,SHOCK_HISTORY_BARS);assert.equal(HISTORY_BARS,5000);
 const longUrls=[],shortUrls=[];
 const full=await collectThermometer({enabled:true,apiKey:'k',rosters},SESSION,provider(longUrls));
 const short=await collectThermometer({enabled:true,apiKey:'k',rosters,historyBars:SHOCK_HISTORY_BARS},SESSION,provider(shortUrls));
 assert.deepEqual(shortUrls.map(u=>u.searchParams.get('outputsize')),shortUrls.map(()=>'160'));
 assert.deepEqual(longUrls.map(u=>u.searchParams.get('outputsize')),longUrls.map(()=>'5000'));
 assert.equal(shortUrls.length,longUrls.length,'the same requests and symbols');
 assert.equal(Object.keys(full.shock).length,10);assert.ok(Object.values(full.shock).every(d=>d.nas100&&d.sox&&d.fear));
 assert.equal(Object.keys(full.shockStocks).length,3);assert.ok(Object.keys(full.shockIntraday).length>=9);
 for(const k of ['moves','shock','shockStocks','shockIntraday'])close(full[k],short[k],k);
});

test('memory: each stock keeps its intraday range on the newest bars only, whichever order the provider sends',()=>{
 const values=CAL.slice(0,TAIL_BARS+50).map(d=>({datetime:d,high:'11',low:'9',close:'10'}));
 for(const list of [values,[...values].reverse()]){
  const {series}=parseStockHistories({A:{values:list}},['A','B']),bars=[...series.A].sort((a,b)=>a.date.localeCompare(b.date));
  assert.equal(bars.length,TAIL_BARS+50);
  assert.ok(bars.slice(-TAIL_BARS).every(b=>b.high===11&&b.low===9));assert.ok(bars.slice(0,50).every(b=>b.high===undefined&&b.low===undefined));
 }
 const one=parseStockHistories({values:[{datetime:'2026-11-27',high:'11',low:'9',close:'10'}]},['A']);
 assert.deepEqual(one.series.A,[{date:'2026-11-27',close:10,high:11,low:9}]);
});
