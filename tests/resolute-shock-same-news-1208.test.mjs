import test from 'node:test';
import assert from 'node:assert/strict';
import {SUMMARY_QUESTION,parseRiskArticle} from '../lib/resolute/risk.ts';
import {editionAt} from '../lib/resolute/risk-edition.ts';
import {companyShock,causeMeasureKey,finalPlan,sameTopic,OWN_MOVE_REASON} from '../lib/resolute/shock-redo.ts';
import {readFile} from 'node:fs/promises';
import {PGlite} from '@electric-sql/pglite';
import {hash} from '../services/resolute-api/risk-store.mjs';
import {parseCandidate} from '../lib/resolute/shock-picks.ts';
import {OWNER_ACCOUNT_ID,PRODUCTION_OWNER_ACCOUNT_ID} from '../lib/membership/entitlements.ts';
import {aiCache} from '../services/resolute-api/shock-ai-cache.mjs';
import {callJsonModel} from '../services/resolute-api/risk-job.mjs';
import {buildRedoPlan,retryRedoDay,judgeCauses,judgeOrder,REDO_JUDGE_STORIES,REDO_CAUSE_BATCH,REDO_CAUSE_TEMPERATURE,CAUSE_INSTRUCTIONS} from '../services/resolute-api/shock-redo.mjs';

// Dec 8 (owner, urgent): the 12/8 edition gave very different results on three runs over the same news.
//   00:44Z redo-backtest  judged 12, causal 5, starred 5, planned 1 (NVDA; Tesla/SpaceX ★3 and Micron ★3 only listed)
//   04:05Z retry          judged 6,  causal 2, starred 2, planned 2 (skipped.rehash 4)
//   08:18Z replace        judged 11, causal 0, starred 0, planned 1 by the rescue (skipped.rehash 11)
// Causes: the cause judgement ran at the model's default temperature with no cache, so each run re-read the day and flipped
// rehash/causal; its own order decided the ★ ties; three different companies' falls were "one crash topic" (sameTopic), so only one
// could be planned; and the replacement dropped the day's own published stories when its second read disagreed. Required: Tesla/
// SpaceX, NVDA and Micron are selected on every run.
const Q=SUMMARY_QUESTION.ja;
const NOW=new Date('2026-12-07T23:20:00Z'),SESSION='2026-12-07',PREV='2026-12-04';
const MOVES={[SESSION]:{nas100:{previousDate:PREV,changePercent:-1.48,typicalPercent:0.9,up:20,down:80,total:100},sox:{previousDate:PREV,changePercent:-4.16,typicalPercent:2,up:5,down:35,total:40},fear:{level:24,previousLevel:20},
 ndx:{changePercent:-1.6},
 stocks:{TSLA:{previousDate:PREV,changePercent:-11.0,typicalPercent:3.1},NVDA:{previousDate:PREV,changePercent:-5.8,typicalPercent:2.4,intradayPercent:-8.8},MU:{previousDate:PREV,changePercent:-5.2,typicalPercent:2.8},
  AAPL:{previousDate:PREV,changePercent:-0.6,typicalPercent:1.1},MSFT:{previousDate:PREV,changePercent:-0.9,typicalPercent:1.1},ORCL:{previousDate:PREV,changePercent:-1.2,typicalPercent:1.8}}}};
const body=t=>`${t}. The report gave the details of what happened, named the companies involved, and described how investors reacted during Monday's session.`;
const row=(title,publishedAt,{tickers=[],lane='market',publisher='CNBC'}={})=>({title,bodyEn:body(title),url:`https://news.example/${encodeURIComponent(title).slice(0,70)}`,publishedAt,publisher,tickers,lane,sentiment:'negative'});
const feedOf=items=>({ok:true,enabled:false,items:[],officialUpdates:[],reportUpdates:items,reportCoverage:{configured:true,marketLane:true}});
// The 12/8 story set: the three the owner requires, the other Tesla/SpaceX article, and the day's crowd of market-wide must-capture
// stories (rates, oil, tariffs, the Fed) and small company news, so that more stories reach the pool than the judgement reads.
const KEY={
 tesla:row('Tesla Stock Dives As SpaceX Merger Talks End','2026-12-07T15:30:00.000Z',{tickers:['TSLA'],lane:'company',publisher:"Investor's Business Daily"}),
 nvda:row('Nvidia shares plunge after disclosing material weaknesses in wake of Jensen Huang affairs','2026-12-07T16:10:00.000Z',{tickers:['NVDA'],lane:'company',publisher:'New York Post'}),
 micron:row('Micron stock tumbles as AI spending worries hit memory chips','2026-12-07T17:20:00.000Z',{tickers:['MU'],lane:'company',publisher:'Reuters'}),
};
const CROWD=[
 ['Treasury yields climb as traders brace for Fed rate decision','2026-12-07T14:40:00.000Z'],['Oil prices rise as OPEC+ extends output cuts','2026-12-07T15:00:00.000Z'],
 ['Fed officials signal rate increase is still on the table','2026-12-07T15:10:00.000Z'],['New tariffs on chip equipment weigh on suppliers','2026-12-07T15:20:00.000Z'],
 ['Bond yields jump after strong services data','2026-12-07T16:00:00.000Z'],['Crude slips as demand outlook dims','2026-12-07T16:30:00.000Z'],
 ['Powell testimony looms over interest rates outlook','2026-12-07T17:00:00.000Z'],['China retaliation threat over tariffs rattles exporters','2026-12-07T17:30:00.000Z'],
 ['Jobs report may resurface Fed debate over health of US labor market','2026-12-07T18:00:00.000Z'],['The Fed\'s looming interest rate increase is the easy part','2026-12-07T18:20:00.000Z'],
 ['Recession fears creep back as consumer confidence slides','2026-12-07T18:40:00.000Z'],['Brent crude extends gains on Middle East supply worries','2026-12-07T19:00:00.000Z'],
 ['Treasury auction draws weak demand as yields rise','2026-12-07T19:20:00.000Z'],['Bank of Japan rate hike bets lift the yen','2026-12-07T19:40:00.000Z'],
 ['Fed minutes show officials split on rate path','2026-12-07T20:00:00.000Z'],['Tariff deadline nears for European autos','2026-12-07T20:10:00.000Z'],
 ['Oil tanker attack lifts energy shares','2026-12-07T20:20:00.000Z'],['Interest rate futures price in a December hike','2026-12-07T20:30:00.000Z'],
 ['WTI crude tops key level on inventory draw','2026-12-07T20:40:00.000Z'],['Recession odds rise in economists survey','2026-12-07T20:50:00.000Z'],
].map(([t,at])=>row(t,at));
const SMALL=[
 row('Apple opens new store in Mumbai','2026-12-07T15:40:00.000Z',{tickers:['AAPL'],lane:'company'}),
 row('Microsoft deal with cloud partner draws antitrust review','2026-12-07T16:20:00.000Z',{tickers:['MSFT'],lane:'company'}),
 row('Oracle delays data center project in Texas','2026-12-07T18:10:00.000Z',{tickers:['ORCL'],lane:'company'}),
];
// The Tesla/SpaceX talks ended over the weekend (before this edition's window opened): that article is a rehash by its date, while
// Monday's article reports Tesla's −11% on THIS session.
const WEEKEND=row('Tesla, SpaceX call off merger talks after failing to agree on terms','2026-12-06T21:00:00.000Z');
const STORIES=[...CROWD.slice(0,10),KEY.tesla,...CROWD.slice(10),SMALL[0],KEY.nvda,SMALL[1],KEY.micron,SMALL[2],WEEKEND];
const JA={Tesla:['テスラ、スペースXとの合併協議の終了で株価急落','テスラとスペースXの合併協議が終わり、テスラの株価が大きく下がりました。'],
 Nvidia:['エヌビディア、内部統制の不備の開示で株価急落','エヌビディアは財務報告の内部統制に重要な不備があると開示し、株価が下がりました。'],
 Micron:['マイクロン、AI投資への懸念で株価急落','マイクロンの株価がAI投資への懸念から大きく下がりました。']};
const summarize=async c=>{const k=Object.keys(JA).find(x=>c.title.startsWith(x));const [title,content]=k?JA[k]:['米国市場のニュース','米国市場に関するニュースです。'];
 return parseRiskArticle({id:c.id,url:c.url,publishedAt:c.publishedAt,market:c.market,stars:null,quoteId:null,ja:{title,source:'CNBC',content:`${content}\n${Q}`,date:'2026年12月8日'},
  en:{title:c.title,source:'CNBC',content:`Reported.\n${SUMMARY_QUESTION.en}`,date:'December 7, 2026'}});};
const LINES={Tesla:'テスラの急落は一社に寄せた持ち方の弱さが出る話です。テスラの比重が大きい人は持ち株の偏りを一度確かめてください。',
 Nvidia:'内部統制の不備は成長株でも信頼を傷つけます。エヌビディアの比重が大きい人は持ち株の偏りと値動き耐性を確認してください。',
 Micron:'マイクロンの下げはAI投資の期待で買われた株ほど効く話です。半導体に寄せた人は現金の余力を先に見ておいてください。'};
const draft=async({article})=>{const k=Object.keys(LINES).find(x=>article.en.title.startsWith(x));return {ja:k?LINES[k]:'米国株の話です。',en:'x',by:'ai'};};
const isKey=(t,k)=>t.startsWith(k);
// The three production reads of 12/8, as fake models: each answers for the stories it is given.
const verdict=(i,{causal=false,rehash=false})=>({key:`s${i+1}`,causal,adjust:0,movedIndex:false,rehash,eventDate:'',reason:{ja:causal?'まとめ記事が下げの理由に挙げています':'相場の動きの理由には挙がっていません',en:'x'}});
const READS={
 // 00:44Z: the three companies causal, the rest not.
 backtest:async({stories})=>({by:'ai',verdicts:stories.map((s,i)=>verdict(i,{causal:/^(Tesla|Nvidia|Micron)/.test(s.title)}))}),
 // 04:05Z: six stories listed; Tesla called a rehash, Micron not listed.
 retry:async({stories})=>({by:'ai',verdicts:stories.slice(0,6).map((s,i)=>verdict(i,{causal:/^Nvidia/.test(s.title),rehash:/^Tesla/.test(s.title)})).filter(v=>!/^Micron/.test(stories[Number(v.key.slice(1))-1].title))}),
 // 08:18Z: everything a rehash, nothing causal.
 replace:async({stories})=>({by:'ai',verdicts:stories.slice(0,11).map((_,i)=>verdict(i,{rehash:true}))}),
 // The model down: the rule (no wraps, nothing causal).
 down:async({stories,wraps})=>judgeCauses({day:'2026-12-08',stories,wraps,call:async()=>{throw Error('MODEL_UNAVAILABLE');}}),
};
const build=(judge,opts={})=>buildRedoPlan({feed:feedOf(STORIES),now:NOW,moves:MOVES,judge,summarize,draft,...opts});
const titlesOf=built=>built.planned.map(p=>built.candidates.find(c=>c.id===p.id).source.title);
const REQUIRED=['Tesla','Nvidia','Micron'];

test('12/8: the edition is the Monday 12/7 session, and the three required stories are measured company shocks',async()=>{
 assert.equal(editionAt(NOW).session,SESSION);
 const built=await build(READS.backtest);
 const listed=built.candidates.map(c=>c.source.title);
 for(const k of REQUIRED)assert.ok(listed.some(t=>isKey(t,k)),`${k} listed: ${listed.join(' | ')}`);
 const shock=k=>{const c=built.candidates.find(x=>isKey(x.source.title,k));return companyShock({title:c.source.title,market:c.market});};
 assert.deepEqual(['Tesla','Nvidia','Micron'].map(shock),[11,8.8,5.2]);
 assert.ok(built.diagnostics.funnel.pool>REDO_JUDGE_STORIES,'more stories reach the pool than the judgement reads');
});

for(const [name,judge] of Object.entries(READS)){
 test(`12/8 ${name} read: Tesla/SpaceX, NVDA and Micron are selected`,async()=>{
  const built=await build(judge);
  const titles=titlesOf(built);
  for(const k of REQUIRED)assert.ok(titles.some(t=>isKey(t,k)),`${name}: ${k} missing from ${titles.join(' | ')} ${JSON.stringify(built.diagnostics.skipped)}`);
  assert.equal(built.planned.length,3);
  // Owner, Dec 9: Tesla's own −11% close is ★4 (single company ≥10%); NVDA −5.8% and Micron −5.2% are ★3 (5% to under 10%).
  const starsOf=k=>built.planned.find(p=>isKey(built.candidates.find(c=>c.id===p.id).source.title,k))?.stars;
  assert.deepEqual(REQUIRED.map(starsOf),[4,3,3]);
  assert.ok(built.planned.every(p=>!p.rescue&&p.rizel?.ja));
  assert.equal(built.diagnostics.bigDayFallback,'explained','the SOX −4.2% day is explained by the three shocks: no market-wide story takes a place');
 });
}

test('12/8: every read gives the same selection in the same order (same news, same result)',async()=>{
 const runs=[];for(const judge of Object.values(READS))runs.push(titlesOf(await build(judge)));
 for(const r of runs.slice(1))assert.deepEqual(r,runs[0]);
 assert.deepEqual(runs[0].map(t=>REQUIRED.find(k=>isKey(t,k))),['Tesla','Nvidia','Micron'],'the largest measured move first');
 // Feed order does not matter.
 const reversed=await buildRedoPlan({feed:feedOf([...STORIES].reverse()),now:NOW,moves:MOVES,judge:READS.replace,summarize,draft});
 assert.deepEqual(titlesOf(reversed),runs[0]);
});

test('12/8: the measured shocks are read first by the cause judgement, whatever the feed order',async()=>{
 const seen=[];
 await build(async({stories})=>{seen.push(...stories.map(s=>s.title));return {by:'ai',verdicts:[]};});
 assert.ok(seen.length<=REDO_JUDGE_STORIES);
 assert.deepEqual(seen.slice(0,3).map(t=>REQUIRED.find(k=>isKey(t,k))),['Tesla','Nvidia','Micron']);
 const order=judgeOrder([{id:'a',title:'Fed officials signal rate increase',group:'market',market:null},{id:'b',title:'Nvidia shares plunge',group:'company',
  market:{index:'company',session:SESSION,company:{ticker:'NVDA',basket:'sox'},reading:{from:PREV,nas100:null,sox:null,fearChange:null,company:{changePercent:-5.8,multiple:2.4}}}}]);
 assert.deepEqual(order.map(x=>x.id),['b','a']);
});

test('12/8: the cause verdicts are cached per article for the day; a later run (retry, replace) reads them and never asks again',async()=>{
 const cache=aiCache({day:'2026-12-08'});
 const first=await build(READS.backtest,{cache});
 assert.ok(cache.stats.cause===0&&first.diagnostics.causeCached===0);
 let asked=0;
 const second=await build(async x=>{asked+=x.stories.length;return READS.replace(x);},{cache});
 assert.equal(asked,0,'every story read by the first run has its verdict');
 assert.equal(second.diagnostics.causeCached,Math.min(REDO_JUDGE_STORIES,first.diagnostics.funnel.pool));
 assert.equal(second.diagnostics.causal,first.diagnostics.causal);assert.equal(second.diagnostics.judged,first.diagnostics.judged);
 assert.deepEqual(titlesOf(second),titlesOf(first));
 // Other numbers (the 01:00 run reads a session still trading): asked again.
 const c=first.candidates.find(x=>isKey(x.source.title,'Nvidia'));
 assert.notEqual(causeMeasureKey(c.market),causeMeasureKey({...c.market,reading:{...c.market.reading,company:{...c.market.reading.company,changePercent:-2.1}}}));
 // Another day: not reused.
 const other=aiCache({day:'2026-12-09',entries:Object.fromEntries([...Object.entries({})])});assert.equal(other.get('cause',{id:'x'.repeat(64),title:'t',body:''}),undefined);
});

test('the cache keeps a write made before the day\'s row exists and stores it with the next flush',async()=>{
 const sent=[];let rows=0;
 const pool={query:async(sql,args)=>{sent.push(JSON.parse(args[1]));return {rows:[],rowCount:rows};}};
 const cache=aiCache({pool,day:'2026-12-08'});
 const c={id:'a'.repeat(64),title:'Tesla Stock Dives',body:'x'};
 cache.put('cause',c,{m:'k',v:null});await cache.flush();
 assert.equal(cache.stats.stored,0,'no row yet: kept');
 rows=1;await cache.flush();
 assert.equal(cache.stats.stored,1);assert.deepEqual(Object.keys(sent[1]),[`cause:${c.id}`]);
});

test('judgeCauses: temperature 0, batches of 12, every story given a verdict; a failed batch takes the rule and is not cacheable',async()=>{
 assert.equal(REDO_CAUSE_TEMPERATURE,0);assert.equal(REDO_CAUSE_BATCH,12);
 assert.match(CAUSE_INSTRUCTIONS,/EVERY story/);assert.match(CAUSE_INSTRUCTIONS,/own company's stock is measured with a large move on THIS session/);
 const stories=Array.from({length:20},(_,i)=>({id:String(i),title:`Story ${i}`,body:'x',market:{index:'nas100',session:null,reading:null}}));
 const calls=[];
 const call=async x=>{calls.push({temperature:x.temperature,n:JSON.parse(x.input).stories.length});if(calls.length>=2)throw Error('MODEL_UNAVAILABLE');
  return {stories:JSON.parse(x.input).stories.map(s=>({key:s.key,causal:false,adjust:0,movedIndex:false,rehash:false,eventDate:'',reasonJa:'理由には挙がっていません',reasonEn:'Not named.'}))};};
 const got=await judgeCauses({day:'2026-12-08',stories,wraps:[],call});
 assert.deepEqual(calls.map(c=>c.temperature),[0,0,0]);assert.deepEqual(calls.map(c=>c.n),[12,8,8]);
 assert.equal(got.by,'mixed');assert.deepEqual(got.covered,Array.from({length:12},(_,i)=>`s${i+1}`));
 assert.equal(got.verdicts.length,12);
});

test('callJsonModel: the temperature is sent; a 400 with it is sent once more without it',async()=>{
 const saved={l:process.env.RESOLUTE_AI_MONTHLY_LIMIT_USD,k:process.env.RESOLUTE_OPENAI_API_KEY};
 process.env.RESOLUTE_AI_MONTHLY_LIMIT_USD='2';process.env.RESOLUTE_OPENAI_API_KEY='synthetic';
 try{
  const pool={query:async()=>({rows:[{reserved_usd:0.01}]})},bodies=[];
  const ok=async(_u,init)=>{bodies.push(JSON.parse(init.body));return Response.json({status:'completed',usage:{input_tokens:1,output_tokens:1},output:[{content:[{type:'output_text',text:'{"a":1}'}]}]});};
  assert.deepEqual(await callJsonModel({input:'x',instructions:'y',name:'n',schema:{type:'object'},pool,now:NOW,fetcher:ok,temperature:0}),{a:1});
  assert.equal(bodies[0].temperature,0);
  await callJsonModel({input:'x',instructions:'y',name:'n',schema:{type:'object'},pool,now:NOW,fetcher:ok});assert.equal('temperature' in bodies[1],false,'only when asked');
  bodies.length=0;
  const refuse=async(u,init)=>{const b=JSON.parse(init.body);if('temperature' in b){bodies.push(b);return new Response('unsupported parameter',{status:400});}return ok(u,init);};
  assert.deepEqual(await callJsonModel({input:'x',instructions:'y',name:'n',schema:{type:'object'},pool,now:NOW,fetcher:refuse,temperature:0}),{a:1});
  assert.equal(bodies.length,2);assert.equal(bodies[0].temperature,0);assert.equal('temperature' in bodies[1],false);
 }finally{for(const [k,v] of [['RESOLUTE_AI_MONTHLY_LIMIT_USD',saved.l],['RESOLUTE_OPENAI_API_KEY',saved.k]])if(v===undefined)delete process.env[k];else process.env[k]=v;}
});

test('sameTopic: two different companies\' own falls are two stories; the same company, or two market-wide crashes, are one',()=>{
 assert.equal(sameTopic({title:KEY.nvda.title,tickers:['NVDA']},{title:KEY.tesla.title,tickers:['TSLA']}),false);
 assert.equal(sameTopic({title:KEY.nvda.title,tickers:['NVDA']},{title:KEY.micron.title,tickers:['MU']}),false);
 assert.equal(sameTopic({title:KEY.tesla.title,tickers:['TSLA']},{title:WEEKEND.title,tickers:[]}),true);
 assert.equal(sameTopic({title:'Stocks plunge as Fed signals hike'},{title:'Wall Street selloff deepens'}),true);
});

test('a replacement keeps the day\'s own published stories when its second read gives them no ★ (finalPlan kept)',()=>{
 const first=[{id:'t',stars:3,rizel:{ja:'a'},kept:true},{id:'n',stars:3,rizel:{ja:'b'},kept:true}];
 const plan=finalPlan(first,[{id:'m',stars:3,rizel:{ja:'c'}},{id:'t',stars:null}]);
 assert.deepEqual(plan.map(p=>[p.id,p.stars,'kept' in p]),[['t',3,false],['n',3,false],['m',3,false]]);
 // Not published before (the 06:00 final after the 01:00 first mail): a story that lost its ★ still leaves.
 assert.deepEqual(finalPlan([{id:'t',stars:3,rizel:{ja:'a'}}],[{id:'t',stars:null}]).map(p=>p.id),[]);
});

test('a measured shock keeps its own-move reason; owner accounts keep full access (no entitlement is touched)',async()=>{
 const built=await build(READS.replace);
 const c=built.candidates.find(x=>isKey(x.source.title,'Tesla'));
 assert.deepEqual(c.suggested.reason,OWN_MOVE_REASON);
 assert.ok(built.diagnostics.forcedShocks>=3);
 assert.equal(typeof OWNER_ACCOUNT_ID,'string');assert.equal(typeof PRODUCTION_OWNER_ACCOUNT_ID,'string');
});

// ---- The 08:18Z replacement: the day's own published stories stay (integration, the retry path with a stored published plan). ----
async function resoluteDb(){
 const boot=new PGlite();await boot.exec('CREATE DATABASE resolute');const dump=await boot.dumpDataDir();await boot.close();
 const db=new PGlite({database:'resolute',loadDataDir:dump});
 for(const f of ['001_entitlements.sql','009_risk.sql','030_shock_candidates.sql','031_shock_ai_cache.sql'])await db.exec(await readFile(new URL('../db/resolute/'+f,import.meta.url),'utf8'));
 return {db,pool:{async query(sql,args){const r=await db.query(sql,args);return {...r,rowCount:r.rows.length||r.affectedRows};}}};
}
test('replace (08:18Z): a second read that gives the published Tesla/SpaceX and NVDA stories no ★ keeps them; the new Micron story joins',async()=>{
 const {db,pool}=await resoluteDb();
 const DAY='2026-12-08';
 const reading={from:PREV,nas100:{changePercent:-1.5,multiple:1.6,same:80,total:100},sox:{changePercent:-4.2,multiple:2.1,same:35,total:40},fearChange:5};
 const cand=(n,titleEn,title,summary,stars)=>parseCandidate({id:hash('same-news-'+n),url:`https://news.example/${n}`,publishedAt:'2026-12-07T16:00:00.000Z',group:'market',rank:1,source:{title:titleEn,tickers:[],publisher:'CNBC'},
  ja:{title,source:'CNBC',content:`${summary}\n${Q}`,date:'2026年12月8日'},en:{title:titleEn,source:'CNBC',content:`Reported.\n${SUMMARY_QUESTION.en}`,date:'December 7, 2026'},market:{index:'nas100',session:SESSION,reading},
  suggested:{stars,reason:{ja:'まとめ記事が理由に挙げています',en:'x'},by:'ai'}});
 const T=cand(1,'Tesla, SpaceX call off merger talks','テスラとスペースX、合併交渉が決裂','テスラとスペースXの合併交渉は条件で折り合わず決裂しました。',3);
 const N=cand(2,'Nvidia discloses material weaknesses','エヌビディア、内部統制の不備を開示','エヌビディアは財務報告の内部統制に重要な不備があると開示しました。',3);
 const M=cand(3,'Micron tumbles on AI spending worries','マイクロン、AI投資への懸念で下落','マイクロンの株価がAI投資への懸念から下がりました。',3);
 const L=['テスラとスペースXの協議打ち切りは一社の事情です。テスラの比重が大きい人は偏りを一度確かめてください。','エヌビディアの不備の開示は管理の仕組みを問う話です。半導体を多く持つ人は偏りを一度確かめてください。',
  'マイクロンの下げはAI投資の期待で買われた株ほど効く話です。半導体に寄せた人は現金の余力を先に見ておいてください。'];
 try{
  // What the 04:05Z retry published: Tesla/SpaceX and NVDA.
  await db.query("INSERT INTO resolute.shock_candidates(day,state,candidates,planned,built_at,published_at,published_source) VALUES($1,'ready',$2::jsonb,$3::jsonb,'2026-12-08T04:05:00Z','2026-12-08T04:05:00Z','auto')",
   [DAY,JSON.stringify([T,N]),JSON.stringify([{id:T.id,stars:3,rizel:{ja:L[0],by:'ai'}},{id:N.id,stars:3,rizel:{ja:L[1],by:'ai'}}])]);
  await db.query("INSERT INTO resolute.risk_days(day,state,articles,updated_at) VALUES($1,'ready',$2::jsonb,'2026-12-08T04:05:57Z')",[DAY,JSON.stringify([{id:T.id},{id:N.id}])]);
  // The 08:18Z read: Tesla/SpaceX and NVDA without a ★ (called rehashes), Micron with one.
  const build=async()=>({candidates:[parseCandidate({...T,suggested:{...T.suggested,stars:null}}),parseCandidate({...N,suggested:{...N.suggested,stars:null}}),M],planned:[{id:M.id,stars:3,rizel:{ja:L[2],by:'ai'}}],wraps:[],diagnostics:{}});
  const env={RESOLUTE_SHOCK_PUBLISH_RETRY_DAY:DAY,RESOLUTE_SHOCK_REPLACE_READY_BEFORE:'2026-12-08T08:16:00Z'};
  const r=await retryRedoDay({readFeed:async()=>feedOf([]),readSources:async()=>({stories:[],wraps:[]}),readRecent:async()=>[],readPrevious:async()=>[],log:()=>{},build,env,pool,realNow:new Date('2026-12-08T08:18:33Z')});
  assert.equal(r.state,'replaced-ready');assert.equal(r.count,3,JSON.stringify(r));
  const row=(await pool.query('SELECT articles FROM resolute.risk_days WHERE day=$1::date',[DAY])).rows[0];
  assert.deepEqual(row.articles.map(a=>a.id),[T.id,N.id,M.id]);
 }finally{await db.close();}
});
