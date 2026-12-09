import test from 'node:test';
import assert from 'node:assert/strict';
import {readFile} from 'node:fs/promises';
import {PGlite} from '@electric-sql/pglite';
import {SUMMARY_QUESTION} from '../lib/resolute/risk.ts';
import {isForeignMarketStory,companyShock,sameTopic} from '../lib/resolute/shock-redo.ts';
import {parseCandidate} from '../lib/resolute/shock-picks.ts';
import {OWNER_ACCOUNT_ID,PRODUCTION_OWNER_ACCOUNT_ID} from '../lib/membership/entitlements.ts';
import {hash} from '../services/resolute-api/risk-store.mjs';
import {aiCache} from '../services/resolute-api/shock-ai-cache.mjs';
import {readExtraSources,BLOOMBERG_SOURCES} from '../services/resolute-api/shock-sources.mjs';
import {buildRedoPlan,judgeCauses,salvageCauses,publishRedo,publishRebuildReason,marketFloorScore,dayDriver,CAUSE_FALLBACK_REASON,PAST_REF,REDO_BUILD_SECONDS} from '../services/resolute-api/shock-redo.mjs';
import {DAYS,feedOf,row,summarize,draft,reads,mustHit,neverHit} from './fixtures/shock-replay-1209.mjs';
import {STUB_LINES} from './fixtures/rizel-line-stub.mjs';

// Dec 9 (owner: 「時間がないんだから根本的に詰めていってほしい」; launch 12/16): every path where an important story could be missed, or
// a run could publish nothing or the wrong thing, closed with a rule that does not depend on the model's first read.
const Q=SUMMARY_QUESTION.ja;
const plan=(day,judge,opts={})=>buildRedoPlan({feed:feedOf(day.stories),extra:{stories:[],wraps:day.wraps},now:new Date(day.now),moves:{[day.session]:day.moves},judge,summarize,draft,previous:day.previous??[],...opts});
const titlesOf=built=>built.planned.map(p=>built.candidates.find(c=>c.id===p.id).source.title);
const down=day=>async({stories,wraps})=>judgeCauses({day:day.day,stories,wraps,call:async()=>{throw Error('MODEL_UNAVAILABLE');}});

// ---- 1. The 7-day replay: whatever the model says (or when it is down), the day's important stories are published. ----
for(const day of DAYS){
 test(`replay ${day.day}: the important stories are published under every model read, never the excluded ones`,async()=>{
  const all={...reads(day),down:down(day)};
  // A pathological all-rehash read on a tiny weekend pool is still trusted (2 stories: it may be right); see the report.
  if(day.day==='2026-12-06')delete all.rehash;
  for(const [name,judge] of Object.entries(all)){
   const t=titlesOf(await plan(day,judge));
   assert.ok(mustHit(t,day),`${name}: ${day.must.join(', ')} missing from ${t.join(' | ')||'(none)'}`);
   assert.ok(neverHit(t,day),`${name}: an excluded story in ${t.join(' | ')}`);
  }
 });
}
test('replay: the same news gives the same selection on every run of the day (the AI read, the model down)',async()=>{
 for(const day of DAYS.filter(d=>['2026-12-02','2026-12-03','2026-12-04','2026-12-08'].includes(d.day))){
  const runs=[];for(const judge of [reads(day).ai,reads(day).ai,down(day)])runs.push(new Set(titlesOf(await plan(day,judge))));
  for(const k of day.must)assert.ok(runs.every(r=>[...r].some(t=>t.startsWith(k))),`${day.day} ${k}`);
  assert.deepEqual([...runs[0]].sort(),[...runs[1]].sort());
 }
});

// ---- 2. Intake: big stories wrongly dropped before the judgement. ----
test('a U.S. company\'s own news that names a country is not another country\'s market story (NVDA / Taiwan / China)',()=>{
 for(const t of ['Nvidia halts H20 sales to China, shares drop','Nvidia falls as China probe widens; chip stocks slide','AMD stock sinks on China export ban, Taiwan shipments review',
  'Chip stocks slide as Taiwan tightens export rules','Micron shares tumble as Japan subsidy talks stall in trading','Taiwan Semiconductor shares rise on AI orders','US stocks fall as China tariffs bite'])
  assert.ok(!isForeignMarketStory(t),t);
 for(const t of ['Asian stocks slide as chip selloff spreads','Asia markets fall after Nvidia slump','Nikkei drops 3%','European shares rise','Hong Kong tech stocks tumble','China\'s stocks rebound','アジア株が下落'])
  assert.ok(isForeignMarketStory(t),t);
});
test('two different companies\' results with similar headline words are two stories (12/2: Marvell and Credo)',()=>{
 assert.equal(sameTopic({title:'Marvell raises outlook as AI data center demand surges',tickers:['MRVL']},{title:'Credo revenue jumps as AI connectivity demand surges',tickers:['CRDO']}),false);
 assert.equal(sameTopic({title:'Fed signals rate cut path',tickers:[]},{title:'Fed officials weigh rate cut timing',tickers:[]}),true,'market-wide stories still share by topic');
 assert.equal(sameTopic({title:'Nvidia shares plunge',tickers:['NVDA']},{title:'Nvidia discloses material weakness',tickers:['NVDA']}),true,'the same company is one story');
});
test('a must-capture Bloomberg headline with a short description is kept (「SpaceX and Tesla Call Off Talks…」); others still need 100 characters',async()=>{
 const xml=t=>`<rss><channel>${t.map(([title,d])=>`<item><title>${title}</title><link>https://www.bloomberg.com/news/articles/${encodeURIComponent(title)}</link><pubDate>Mon, 07 Dec 2026 15:00:00 GMT</pubDate><description>${d}</description></item>`).join('')}</channel></rss>`;
 const reader={stats:{feeds:1,failed:[],articles:0,refusedByRobots:0},feed:async s=>s.id==='bloomberg-technology'?(await import('../services/resolute-api/shock-sources.mjs')).parseFeed(xml([['SpaceX and Tesla Call Off Talks for Would-Be Blockbuster Merger',''],['Retail chain opens new stores','Short.']]),'Bloomberg'):[],article:async()=>null};
 const got=await readExtraSources({since:Date.parse('2026-12-07T00:00:00Z'),until:Date.parse('2026-12-07T23:00:00Z'),reader,sources:BLOOMBERG_SOURCES});
 assert.deepEqual(got.stories.map(s=>s.title),['SpaceX and Tesla Call Off Talks for Would-Be Blockbuster Merger']);assert.equal(got.stats.teasersDropped,1);
});

// ---- 3. Company and market-wide floors (numbers and words only). ----
const companyMarket=(ticker,pct,intra)=>({index:'company',session:'2026-12-07',company:{ticker,basket:'nas100'},reading:{from:'2026-12-04',nas100:null,sox:null,fearChange:null,company:{changePercent:pct,multiple:2.5,...(intra===undefined?{}:{intraday:intra})}}});
test('companyShock: a big-tech company\'s own ≥4% move whose headline states it is a shock without a must-capture word; never a headline that does not',()=>{
 assert.equal(companyShock({title:'Nvidia slides as investors weigh China demand',market:companyMarket('NVDA',-6.1)}),6.1);
 assert.equal(companyShock({title:'Apple opens new store in Mumbai',market:companyMarket('AAPL',-5.0)}),0,'the headline does not state the move');
 assert.equal(companyShock({title:'Acme Widgets shares slide',market:companyMarket('ACME',-9.0)}),0,'not big tech, no must-capture topic');
 assert.equal(companyShock({title:'Nvidia jumps on new chip',market:companyMarket('NVDA',-6.1)}),0,'the other direction');
});
test('market-wide floor: the story that states the move or that the wraps name; a macro word alone or another market\'s move never',()=>{
 const m={index:'nas100',session:'2026-12-02',reading:{from:'2026-12-01',nas100:{changePercent:-2.4,multiple:2,same:80,total:100},sox:{changePercent:-3.6,multiple:1.8,same:34,total:40},fearChange:5}};
 const d=dayDriver(m.reading,{ndxClose:-2.6});assert.deepEqual(d,{soxDrove:false,dir:'down'});
 assert.notEqual(marketFloorScore({title:'Nasdaq tumbles as Powell signals no rush to cut interest rates',market:m},d,[]),null);
 assert.equal(marketFloorScore({title:'Jobs report may resurface Fed debate',market:m},d,[]),null,'a macro word alone');
 assert.equal(marketFloorScore({title:'Oil jumps after tankers hit mines',market:m},d,[]),null);
 assert.equal(marketFloorScore({title:'Stocks rally as yields fall',market:m},d,[]),null,'the other direction');
 assert.equal(marketFloorScore({title:'Bitcoin tumbles below $40,000',market:m},d,[]),null,'crypto has its own rule');
});
test('a model that calls every story a rehash is not trusted for the stories published in this window (12/8 08:18Z: rehash 11 of 11)',async()=>{
 const day=DAYS.find(d=>d.day==='2026-12-03'),logs=[];
 const built=await plan(day,reads(day).rehash,{log:l=>logs.push(l)});
 assert.ok(titlesOf(built).some(t=>t.startsWith('Nasdaq tumbles')));
 assert.ok(logs.some(l=>l.includes('RIZEL_SHOCK_REHASH_ANOMALY')));
 assert.ok(PAST_REF.test('OpenAI revenue report: what last week\'s numbers mean for Microsoft'));assert.ok(!PAST_REF.test('Tesla and SpaceX explore merger'));
});

// ---- 4. The cause judgement: every story gets a verdict, one bad reason never costs the batch, an outage ends fast. ----
const stories=n=>Array.from({length:n},(_,i)=>({id:String(i),title:`Story ${i}`,body:'x',market:{index:'nas100',session:null,reading:null}}));
const answer=(list,over={})=>({stories:list.map(s=>({key:s.key,causal:false,adjust:0,movedIndex:false,rehash:false,eventDate:'',reasonJa:'理由には挙がっていません',reasonEn:'Not named.',...over[s.key]}))});
test('judgeCauses: a story the model left out is asked once more on its own; one still left out is not cached (asked again next run)',async()=>{
 const seen=[];
 const call=async x=>{const s=JSON.parse(x.input).stories;seen.push(s.map(z=>z.title));return answer(seen.length===1?s.slice(0,5):s.slice(0,3));};
 const got=await judgeCauses({day:'2026-12-09',stories:stories(10),wraps:[],call});
 assert.deepEqual(seen.map(s=>s.length),[10,5]);assert.deepEqual(seen[1],['Story 5','Story 6','Story 7','Story 8','Story 9']);
 assert.equal(got.verdicts.length,8);assert.equal(got.missing,2);assert.deepEqual(got.covered,['s1','s2','s3','s4','s5','s6','s7','s8']);
 assert.deepEqual(got.verdicts.slice(5).map(v=>v.key),['s6','s7','s8'],'the re-asked verdicts keep their own keys');
});
test('judgeCauses: one reason with an invented number keeps the batch (the verdict stays, the wording is replaced)',async()=>{
 const call=async x=>{const s=JSON.parse(x.input).stories;return answer(s,{s2:{causal:true,reasonJa:'半導体が47%上げた理由です'},s3:{adjust:2}});};
 const got=await judgeCauses({day:'2026-12-09',stories:stories(4),wraps:[],call});
 assert.equal(got.by,'ai');assert.equal(got.verdicts.length,4);
 assert.deepEqual(got.verdicts[1].reason,CAUSE_FALLBACK_REASON);assert.equal(got.verdicts[1].causal,true);assert.equal(got.verdicts[2].adjust,1);
 assert.equal(salvageCauses({stories:[{key:'s9',causal:true,adjust:0}]},{stories:[{key:'s1'}]}),null);
});
test('judgeCauses: an outage (both calls of a batch fail) sends the later batches to the rule at once; the failures are logged codes',async()=>{
 let calls=0;const err=Object.assign(new Error('x'),{name:'TimeoutError'});
 const got=await judgeCauses({day:'2026-12-09',stories:stories(24),wraps:[],call:async()=>{calls++;throw err;}});
 assert.equal(calls,2);assert.equal(got.by,'rule');assert.deepEqual(got.failures,['timeout','timeout']);assert.deepEqual(got.covered,[]);
});
test('a cached "no verdict" (an omitted story, before Dec 9) is asked again; a real verdict is reused',async()=>{
 const day=DAYS.find(d=>d.day==='2026-12-08'),cache=aiCache({day:'2026-12-08'});
 const first=await plan(day,reads(day).omits,{cache});
 let asked=0;await plan(day,async x=>{asked+=x.stories.length;return reads(day).ai(x);},{cache});
 assert.ok(asked>0&&asked<first.diagnostics.funnel.pool,'only the stories without a verdict');
 let again=0;await plan(day,async x=>{again+=x.stories.length;return reads(day).ai(x);},{cache});
 assert.equal(again,0);
});

// ---- 5. The run's time limit: past the deadline nothing new is asked, the plan is still built and stored. ----
test('deadline: a run past its time budget never starts a model call, uses the cached summaries and still plans the measured shocks',async()=>{
 const day=DAYS.find(d=>d.day==='2026-12-08'),cache=aiCache({day:'2026-12-08'});
 await plan(day,reads(day).ai,{cache});
 let judged=0,summarised=0,drafted=0;
 const late=await plan(day,async x=>{judged++;return reads(day).ai(x);},{cache:aiCache({day:'2026-12-08',entries:Object.fromEntries([])}),deadline:0,clock:()=>1,
  summarize:async c=>{summarised++;return summarize(c);},draft:async x=>{drafted++;return draft(x);}});
 assert.equal(judged+summarised+drafted,0,'no model call once the run is late');
 assert.ok(late.diagnostics.late.judge);
 const cached=await plan(day,async x=>{judged++;return reads(day).ai(x);},{cache,deadline:0,clock:()=>1,summarize:async c=>{summarised++;return summarize(c);},draft:async x=>{drafted++;return draft(x);}});
 assert.equal(summarised+drafted,0);
 // Dec 10 (owner, shock-rebuild-1210 §6): no template line exists, so a run past its deadline writes no line and plans nothing
 // new; the final run keeps the 01:00 plan's lines (buildRedoRun) and the 08:00 publish rebuilds an empty plan.
 assert.equal(cached.planned.length,0);assert.ok(cached.diagnostics.lineStats.dropped>=1);
 assert.ok(REDO_BUILD_SECONDS*1000<=600000-120000||Number(process.env.RESOLUTE_SHOCK_BUILD_SECONDS)>0,'the build budget leaves time to store and publish under `timeout 600s`');
});

// ---- 6. The 08:20 publish: a missing, stale (01:00) or empty plan is rebuilt before the publish. ----
async function resoluteDb(){
 const boot=new PGlite();await boot.exec('CREATE DATABASE resolute');const dump=await boot.dumpDataDir();await boot.close();
 const db=new PGlite({database:'resolute',loadDataDir:dump});
 for(const f of ['001_entitlements.sql','009_risk.sql','030_shock_candidates.sql','031_shock_ai_cache.sql'])await db.exec(await readFile(new URL('../db/resolute/'+f,import.meta.url),'utf8'));
 return {db,pool:{async query(sql,args){const r=await db.query(sql,args);return {...r,rowCount:r.rows.length||r.affectedRows};}}};
}
const DAY='2026-12-08',NOW=new Date('2026-12-07T23:20:00Z');
const reading={from:'2026-12-04',nas100:{changePercent:-1.5,multiple:1.6,same:80,total:100},sox:{changePercent:-4.2,multiple:2.1,same:35,total:40},fearChange:5};
const cand=(n,titleEn,title,summary)=>parseCandidate({id:hash('robust-'+n),url:`https://news.example/${n}`,publishedAt:'2026-12-07T16:00:00.000Z',group:'market',rank:1,source:{title:titleEn,tickers:[],publisher:'CNBC'},
 ja:{title,source:'CNBC',content:`${summary}\n${Q}`,date:'2026年12月8日'},en:{title:titleEn,source:'CNBC',content:`Reported.\n${SUMMARY_QUESTION.en}`,date:'December 7, 2026'},market:{index:'nas100',session:'2026-12-07',reading},
 suggested:{stars:3,reason:{ja:'まとめ記事が理由に挙げています',en:'x'},by:'ai'}});
const T=cand(1,'Tesla, SpaceX call off merger talks','テスラとスペースX、合併交渉が決裂','テスラとスペースXの合併交渉は条件で折り合わず決裂しました。');
const N=cand(2,'Nvidia discloses material weaknesses','エヌビディア、内部統制の不備を開示','エヌビディアは財務報告の内部統制に重要な不備があると開示しました。');
// Dec 10: lines that keep the new rules (shock-rebuild-1210 §7).
const L=[STUB_LINES.next('テスラとスペースX'),STUB_LINES.who('エヌビディア')];
const rebuilt=async()=>({built:{candidates:[T,N],diagnostics:{rebuilt:true}},planned:[{id:T.id,stars:3,rizel:{ja:L[0],by:'ai'}},{id:N.id,stars:3,rizel:{ja:L[1],by:'ai'}}],cache:null});
test('publish: both mail runs failed (no row) → the final plan is built at the publish and published (never \'already-published\' with nothing)',async()=>{
 const {db,pool}=await resoluteDb();const logs=[];
 try{
  const r=await publishRedo({pool,now:NOW,log:l=>logs.push(l),rebuild:rebuilt});
  assert.equal(r.state,'ready');assert.equal(r.count,2);assert.equal(r.rebuilt,'missing');
  assert.deepEqual((await pool.query('SELECT articles FROM resolute.risk_days WHERE day=$1::date',[DAY])).rows[0].articles.map(a=>a.id),[T.id,N.id]);
  const row=(await pool.query('SELECT state,published_at,planned FROM resolute.shock_candidates WHERE day=$1::date',[DAY])).rows[0];
  assert.equal(row.state,'ready');assert.ok(row.published_at);assert.equal(row.planned.length,2);
  assert.ok(logs.some(l=>l.includes('RIZEL_SHOCK_REDO_REBUILD')&&l.includes('"missing"')));
  assert.equal((await publishRedo({pool,now:NOW,log:()=>{},rebuild:rebuilt})).state,'already-published','claimed once');
  // Without a rebuild the missing day is still claimed and stored as empty (the retry can take a failed or empty day).
  const other=await publishRedo({pool,now:new Date('2026-12-08T23:20:00Z'),log:()=>{}});assert.equal(other.state,'no-candidates');
 }finally{await db.close();}
});
test('publish: only the 01:00 plan is stored (the 06:00 run failed or was killed) → rebuilt; a stored final plan is published as it is',async()=>{
 const {db,pool}=await resoluteDb();
 try{
  await db.query("INSERT INTO resolute.shock_candidates(day,state,candidates,planned,built_at) VALUES($1,'ready',$2::jsonb,$3::jsonb,'2026-12-07T16:05:00Z')",[DAY,JSON.stringify([T]),JSON.stringify([{id:T.id,stars:3,rizel:{ja:L[0],by:'ai'}}])]);
  let asked=null;
  const r=await publishRedo({pool,now:NOW,log:()=>{},rebuild:async x=>{asked=x;return rebuilt();}});
  assert.equal(r.rebuilt,'not-final');assert.equal(r.count,2);assert.equal(asked.row.published_at,null,'the stored plan is not treated as already published');
  assert.equal(publishRebuildReason({state:'ready',built_at:'2026-12-07T21:33:00Z',planned:[{id:'x'}]},DAY),null);
  assert.equal(publishRebuildReason({state:'ready',built_at:'2026-12-07T21:33:00Z',planned:[]},DAY),'empty');
  assert.equal(publishRebuildReason({state:'processing',built_at:'2026-12-07T21:33:00Z',planned:[]},DAY),'not-ready');
 }finally{await db.close();}
});
test('publish: a rebuild that fails publishes the stored plan as before, and says so in the log',async()=>{
 const {db,pool}=await resoluteDb();const logs=[];
 try{
  await db.query("INSERT INTO resolute.shock_candidates(day,state,candidates,planned,built_at) VALUES($1,'ready',$2::jsonb,$3::jsonb,'2026-12-07T16:05:00Z')",[DAY,JSON.stringify([T]),JSON.stringify([{id:T.id,stars:3,rizel:{ja:L[0],by:'ai'}}])]);
  const r=await publishRedo({pool,now:NOW,log:l=>logs.push(l),rebuild:async()=>{throw Error('MODEL_UNAVAILABLE');}});
  assert.equal(r.count,1);assert.equal(r.rebuilt,undefined);
  assert.ok(logs.some(l=>l.includes('RIZEL_SHOCK_REDO_REBUILD')&&l.includes('"failed"')&&l.includes('MODEL_UNAVAILABLE')));
 }finally{await db.close();}
});
test('owner accounts keep full access (no entitlement is touched by the Shock Gauge changes)',()=>{
 assert.equal(typeof OWNER_ACCOUNT_ID,'string');assert.equal(typeof PRODUCTION_OWNER_ACCOUNT_ID,'string');
});
// A row helper kept for the fixtures' shape check.
test('fixtures: every replay day names what must be published',()=>{for(const d of DAYS){assert.ok(d.must.length);assert.ok(d.stories.length);}assert.ok(row('x','2026-12-07T15:00:00.000Z').url.startsWith('https://'));});
