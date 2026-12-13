import test from 'node:test';
import assert from 'node:assert/strict';
import {readFile} from 'node:fs/promises';
import {PGlite} from '@electric-sql/pglite';
import {hash} from '../services/resolute-api/risk-store.mjs';
import {SUMMARY_QUESTION,parseRiskArticle} from '../lib/resolute/risk.ts';
import {parseCandidate} from '../lib/resolute/shock-picks.ts';
import {redoLineIssues,lineOpening,lineEndings,lineTerms,titleCompanies,redoTitleIssues,redoTitleFallback,STANCE} from '../lib/resolute/shock-redo.ts';
import {draftRizel,draftTitle,fallbackPick,redoPublishedArticles,retryRedoDay,replaceReadyBefore,REDO_RIZEL_INSTRUCTIONS,REDO_TITLE_RULE} from '../services/resolute-api/shock-redo.mjs';

// Owner (Dec 8, the re-published 12/8 edition): both RIZEL lines were the same safe template
// (「メガマージャーの件は持ち株への響き方を見る材料です。…」「エヌビディアの件は持ち株への響き方を見る材料です。…」), and the headline
// 「メガマージャー交渉が決裂」 did not say who. Lines of one edition never share an opening or an ending; the safe line names the
// story's companies and its measured move; a story about two companies names both in its headline; a published day can be rebuilt
// once by the owner.
const Q=SUMMARY_QUESTION.ja;
const PROD=['メガマージャーの件は持ち株への響き方を見る材料です。メガマージャーに関わる持ち株の比重を一度確かめてください。',
 'エヌビディアの件は持ち株への響き方を見る材料です。エヌビディアに関わる持ち株の比重を一度確かめてください。'];
const TESLA={title:'テスラとスペースX、合併交渉が決裂',summary:'テスラとスペースXの合併交渉は条件で折り合わず決裂しました。',titleEn:'Tesla, SpaceX call off merger talks',measured:['テスラ　終値 −6.2%']};
const NVDA={title:'エヌビディア、台湾出荷を再点検',summary:'エヌビディアは台湾からの出荷を点検し直すと発表しました。',titleEn:'Nvidia re-inspects shipments in Taiwan',measured:['TP半導体40　終値 −3.4%']};

test('the two 12/8 lines are caught: same opening and same ending within one edition',()=>{
 assert.equal(lineOpening(PROD[0]),lineOpening(PROD[1]));
 const codes=redoLineIssues({ja:PROD[1]},{title:'エヌビディア、台湾出荷を再点検',summary:NVDA.summary,others:[PROD[0]]});
 assert.ok(codes.includes('opening-repeat')&&codes.includes('ending-repeat'),codes.join(','));
});

test('today\'s two stories get two different safe lines: different openings and endings, the companies and the measured move',()=>{
 const a=fallbackPick({...TESLA,others:[],recent:[]});
 const b=fallbackPick({...NVDA,others:[a.line.ja],recent:[]});
 assert.ok(a&&b);assert.notEqual(a.line.ja,b.line.ja);
 assert.notEqual(lineOpening(a.line.ja),lineOpening(b.line.ja));
 assert.ok(!lineEndings(a.line.ja).some(e=>lineEndings(b.line.ja).includes(e)),`${a.line.ja} / ${b.line.ja}`);
 assert.match(a.line.ja,/テスラとスペースX/);assert.match(a.line.ja,/−6\.2%/);
 assert.match(b.line.ja,/エヌビディア/);assert.match(b.line.ja,/−3\.4%/);
 for(const [l,f] of [[a.line,TESLA],[b.line,NVDA]])assert.deepEqual(redoLineIssues(l,{...f,others:[],recent:[]}),[],l.ja);
 // Neither is the 12/8 template.
 for(const l of [a.line.ja,b.line.ja])assert.doesNotMatch(l,/持ち株への響き方を見る材料です/);
});

test('08:20: two stored lines from one template are never published together; the second takes a line of its own',()=>{
 const cand=(id,f,ticker)=>({id,url:`https://news.example/${id.slice(0,6)}`,publishedAt:'2026-12-07T17:00:00.000Z',group:'company',rank:1,source:{title:f.titleEn,tickers:[ticker],publisher:'CNBC'},
  ja:{title:f.title,source:'CNBC',content:`${f.summary}\n${Q}`,date:'2026年12月8日'},en:{title:f.titleEn,source:'CNBC',content:`Reported.\n${SUMMARY_QUESTION.en}`,date:'December 7, 2026'},
  market:{index:'nas100',session:'2026-12-07',reading:{from:'2026-12-04',nas100:{changePercent:-2.1,multiple:2.3,same:88,total:100},sox:{changePercent:-3.4,multiple:1.7,same:34,total:40},fearChange:6}},
  suggested:{stars:3,reason:{ja:'まとめ記事が理由に挙げています',en:'x'},by:'ai'}});
 const a=cand('e'.repeat(64),TESLA,'TSLA'),b=cand('f'.repeat(64),NVDA,'NVDA');
 const same=f=>`${f}の件は持ち株への響き方を見る材料です。${f}に関わる持ち株の比重を一度確かめてください。`;
 const pub=redoPublishedArticles({row:{candidates:[a,b],planned:[{id:a.id,stars:3,rizel:{ja:same('テスラ'),by:'ai'}},{id:b.id,stars:3,rizel:{ja:same('エヌビディア'),by:'ai'}}]},day:'2026-12-08'});
 assert.equal(pub.articles.length,2,JSON.stringify(pub.skipped));
 const [x,y]=pub.articles.map(r=>r.rizel.ja);
 assert.notEqual(lineOpening(x),lineOpening(y));assert.ok(!lineEndings(x).some(e=>lineEndings(y).includes(e)),`${x} / ${y}`);
 assert.match(y,/エヌビディア/);
});

test('the first AI line: a line naming テスラ under the old headline is no longer refused as generic',()=>{
 const line='テスラとスペースXの協議打ち切りは一社の事情で相場全体の話ではありません。テスラの比重が大きい人は偏りを一度確かめてください。';
 const facts={title:'メガマージャー交渉が決裂',summary:'合併交渉は条件で折り合わず決裂しました。',titleEn:TESLA.titleEn,measured:[],others:[],recent:[]};
 assert.ok(lineTerms(facts).includes('テスラ')&&lineTerms(facts).includes('スペースX'));
 assert.ok(!redoLineIssues({ja:line},facts).includes('generic'));
});

test('the first AI call is told what the code checks: mustName, banned endings, openings and stance words, the holder actions',async()=>{
 const asked=[];
 const article=parseRiskArticle({id:'a'.repeat(64),url:'https://news.example/nv',publishedAt:'2026-12-07T16:00:00.000Z',market:{index:'nas100',session:'2026-12-07',reading:null},stars:null,quoteId:null,
  ja:{title:NVDA.title,source:'CNBC',content:`${NVDA.summary}\n${Q}`,date:'2026年12月8日'},en:{title:NVDA.titleEn,source:'CNBC',content:`Reported.\n${SUMMARY_QUESTION.en}`,date:'December 7, 2026'}});
 // Owner, Dec 9: the line opens from the reader's side, never with the headline's subject.
 // Owner, Dec 13: not the advice theme of the day's other line (PROD[0] checks 比重: allocation).
 const good='一度の点検で稼ぐ力が崩れる話ではありません。エヌビディアを多く持つ人も慌てて手放さずにいられます。';
 const line=await draftRizel({article,stars:3,avoid:[PROD[0]],recent:['決めた配分はそのままにします。'],call:async({input,instructions})=>{asked.push({x:JSON.parse(input),instructions});return {ja:good,en:'x'};}});
 assert.equal(asked.length,1,'the first line passes');assert.equal(line.ja,good);
 const x=asked[0].x;
 assert.ok(x.mustName.includes('エヌビディア'));assert.ok(x.bannedEndings.includes('ださい'));assert.ok(x.bannedOpenings.includes(lineOpening(PROD[0])));assert.ok(x.doNotOpenWith.includes('エヌビディア'));assert.ok(x.bannedStances.includes('配分'));assert.ok(x.bannedThemes.some(t=>t.startsWith('allocation')),'the themes already used are given');
 assert.match(REDO_RIZEL_INSTRUCTIONS,/CHECKLIST/);
 // Every holder action the checklist offers is one the code accepts.
 const forms=REDO_RIZEL_INSTRUCTIONS.match(/in one of these forms[^:]*: ([^;]+);/)[1].split(' / ');
 assert.ok(forms.length>=15);for(const f of forms)assert.ok(STANCE.test(f),f);
});

// ---- The headline of a story about two companies (owner: 「テスラとスペースX、合併交渉が決裂」, never 「メガマージャー」). ----
test('two companies: the headline names both, and no vague coined word',async()=>{
 const both=titleCompanies({title:'Tesla, SpaceX call off merger talks',tickers:['TSLA'],group:'company'});
 assert.deepEqual(both.map(c=>c.name),['テスラ','スペースX']);
 assert.deepEqual(redoTitleIssues('メガマージャー交渉が決裂',both),['no-company','coined']);
 assert.deepEqual(redoTitleIssues('テスラ、合併交渉が決裂',both),['no-company']);
 assert.deepEqual(redoTitleIssues('テスラとスペースX、合併交渉が決裂',both),[]);
 assert.equal(redoTitleFallback('メガマージャー交渉が決裂',both),'テスラとスペースX、合併交渉が決裂');
 assert.ok(redoTitleIssues('メガマージャー交渉が決裂').includes('coined'),'a coined word is refused on any story');
 // The redraft is asked with both names; a redraft that still misses one falls back to the names.
 let asked=null;
 const got=await draftTitle({title:'メガマージャー交渉が決裂',titleEn:'Tesla, SpaceX call off merger talks',company:both,call:async({input})=>{asked=JSON.parse(input);return {title:'テスラとスペースX、合併交渉が決裂'};}});
 assert.equal(asked.company,'テスラとスペースX');assert.deepEqual(got,{title:'テスラとスペースX、合併交渉が決裂',by:'redraft'});
 const fb=await draftTitle({title:'メガマージャー交渉が決裂',titleEn:'Tesla, SpaceX call off merger talks',company:both,call:async()=>({title:'メガマージャー交渉が決裂'})});
 assert.deepEqual(fb,{title:'テスラとスペースX、合併交渉が決裂',by:'fallback'});
 assert.match(REDO_TITLE_RULE,/テスラとスペースX、合併交渉が決裂/);
 // One company and market-wide stories are unchanged; three or more names are never required.
 assert.deepEqual(titleCompanies({title:'Nvidia delays quarterly filing',tickers:['NVDA'],group:'company'}).map(c=>c.name),['エヌビディア']);
 assert.deepEqual(titleCompanies({title:'Chip stocks rally as AI demand lifts semiconductors',group:'market'}),[]);
 assert.deepEqual(titleCompanies({title:'OpenAI slowdown hits Nvidia, AMD, Intel',group:'market'}),[]);
});

// ---- The owner's one-off rebuild of a published day. ----
async function resoluteDb(){
 const boot=new PGlite();await boot.exec('CREATE DATABASE resolute');const dump=await boot.dumpDataDir();await boot.close();
 const db=new PGlite({database:'resolute',loadDataDir:dump});
 for(const f of ['001_entitlements.sql','009_risk.sql','030_shock_candidates.sql','031_shock_ai_cache.sql'])await db.exec(await readFile(new URL('../db/resolute/'+f,import.meta.url),'utf8'));
 return {db,pool:{async query(sql,args){const r=await db.query(sql,args);return {...r,rowCount:r.rows.length||r.affectedRows};}}};
}
const sid=n=>hash('replace-1208-'+n);
const reading={from:'2026-12-04',nas100:{changePercent:-2.1,multiple:1.2,same:70,total:100},sox:{changePercent:-3.4,multiple:2.2,same:36,total:40},fearChange:5};
const candOf=(n,f)=>parseCandidate({id:sid(n),url:`https://news.example/${n}`,publishedAt:'2026-12-07T20:00:00.000Z',group:'market',rank:n,source:{title:f.titleEn,tickers:[],publisher:'CNBC'},
 ja:{title:f.title,source:'CNBC',content:`${f.summary}\n${Q}`,date:'2026年12月8日'},en:{title:f.titleEn,source:'CNBC',content:`Reported.\n${SUMMARY_QUESTION.en}`,date:'December 7, 2026'},market:{index:'nas100',session:'2026-12-05',reading},suggested:{stars:3,reason:{ja:'まとめ記事が理由に挙げています',en:'x'},by:'ai'}});
const DAY='2026-12-08',RUN=new Date('2026-12-07T23:20:00Z'),at=min=>new Date(RUN.getTime()+min*60000);
const quiet={readFeed:async()=>({ok:true,enabled:false,items:[],officialUpdates:[],reportUpdates:[]}),readSources:async()=>({stories:[],wraps:[]}),readRecent:async()=>[],readPrevious:async()=>[],log:()=>{}};
const NEW=['一社の事情で相場全体の話ではないのがテスラとスペースXの協議打ち切りです。テスラの比重が大きい人は偏りを一度確かめてください。','工程を見直す話で稼ぐ力とは別です。エヌビディアの出荷点検で半導体を多く持つ人も慌てて手放さずにいられます。'];
const builder=(planned=[0,1])=>{const calls=[];return {calls,build:async()=>{calls.push(1);return {candidates:[candOf(1,TESLA),candOf(2,NVDA)],planned:planned.map(i=>({id:sid(i+1),stars:3,rizel:{ja:NEW[i],by:'ai'}})),wraps:[],diagnostics:{}};}};};
const published=async pool=>(await pool.query('SELECT state,articles,updated_at FROM resolute.risk_days WHERE day=$1::date',[DAY])).rows[0];
async function seeded(){
 const {db,pool}=await resoluteDb();
 await db.query("INSERT INTO resolute.shock_candidates(day,state,candidates,planned,built_at,published_at,published_source) VALUES($1,'ready','[]','[]','2026-12-07T21:00:00Z','2026-12-07T23:20:00Z','auto')",[DAY]);
 const old=[{id:'old',rizel:{ja:PROD[0]}}];
 await db.query("INSERT INTO resolute.risk_days(day,state,articles,updated_at) VALUES($1,'ready',$2::jsonb,'2026-12-08T01:00:00Z')",[DAY,JSON.stringify(old)]);
 return {db,pool};
}

test('replace: a published day is rebuilt only with both flags, once per value, and never before the value\'s instant',async()=>{
 const {db,pool}=await seeded();
 try{
  const {calls,build}=builder();
  // The retry flag alone never replaces a day with stories (as before).
  assert.equal((await retryRedoDay({...quiet,build,env:{RESOLUTE_SHOCK_PUBLISH_RETRY_DAY:DAY},pool,realNow:at(180)})).state,'retry-not-needed');
  // A value in the future, of another day, or malformed: nothing.
  for(const v of ['2026-12-08T09:00:00Z','2026-12-06T02:00:00Z','yesterday'])assert.equal(replaceReadyBefore({RESOLUTE_SHOCK_REPLACE_READY_BEFORE:v},DAY,at(180)),null,v);
  assert.equal(calls.length,0);
  const ENV={RESOLUTE_SHOCK_PUBLISH_RETRY_DAY:DAY,RESOLUTE_SHOCK_REPLACE_READY_BEFORE:'2026-12-08T02:00:00Z'};
  const r=await retryRedoDay({...quiet,build,env:ENV,pool,realNow:at(180)});
  assert.equal(r.state,'replaced-ready');assert.equal(r.count,2);assert.equal(calls.length,1);
  const row=await published(pool);
  assert.equal(row.state,'ready');assert.deepEqual(row.articles.map(a=>a.rizel.ja),NEW);
  // Once: the replacement was written after the instant, so a second run (or the flags left in place) does nothing.
  assert.equal((await retryRedoDay({...quiet,build,env:ENV,pool,realNow:at(200)})).state,'retry-not-needed');
  assert.equal(calls.length,1);
 }finally{await db.close();}
});

test('replace: a rebuild that fails or finds no story keeps the published edition as it was',async()=>{
 for(const build of [async()=>{throw Error('BOOM');},builder([]).build]){
  const {db,pool}=await seeded();
  try{
   const r=await retryRedoDay({...quiet,build,env:{RESOLUTE_SHOCK_PUBLISH_RETRY_DAY:DAY,RESOLUTE_SHOCK_REPLACE_READY_BEFORE:'2026-12-08T02:00:00Z'},pool,realNow:at(180)});
   assert.equal(r.state,'replace-kept');
   const row=await published(pool);assert.equal(row.state,'ready');assert.deepEqual(row.articles.map(a=>a.rizel.ja),[PROD[0]]);
  }finally{await db.close();}
 }
});

// Owner (Dec 8 follow-up): a safe line never reads as a recommendation to hold, buy or sell; like the owner's model lines it says
// what the day means, then what the holder checks (allocation, cash, their own limits) or that there is nothing to do today.
test('the safe lines give no hold / buy / sell call, pass every AI-line check, and follow the owner\'s shape',async()=>{
 const {FALLBACK_LINES,FALLBACK_MOVE_LINES}=await import('../services/resolute-api/shock-redo.mjs');
 const made=[...FALLBACK_MOVE_LINES.map(f=>f('エヌビディア','−3.4%')[0]),...FALLBACK_LINES.map(f=>f('エヌビディア')[0])];
 for(const ja of made){
  assert.doesNotMatch(ja,/保有を続け|持ち続け|そのまま持|売らず|売らない|手放さ|買い増|買う|売る|買いましょう|売りましょう|積立を(?:続け|そのまま)/,ja);
  assert.match(ja,/確かめ|点検|読み返|見直|やることは特に/,ja);
  assert.deepEqual(redoLineIssues({ja},{...NVDA,others:[],recent:[]}),[],ja);
 }
});
