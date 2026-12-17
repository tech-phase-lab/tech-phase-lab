// Owner, Dec 16: HQ corrects the Shock Gauge before the 08:20 publish (「公開前に変えられないと意味なくない？」).
import test from 'node:test';
import assert from 'node:assert/strict';
import {fixMode,fixUrl,readStories,runFix} from '../scripts/resolute-shock-precorrect.mjs';
import {redoPublishedArticles} from '../services/resolute-api/shock-redo.mjs';

const NOW=new Date('2026-12-16T21:20:00Z'),DAY='2026-12-17';
const story2={stars:2,url:'https://www.trendforce.com/news/2026/12/15/nvidia/',publisher:'TrendForce',
 ja:{title:'エヌビディア、中国向けAIチップの出荷を停止',summary:'ロイターの報道によると、エヌビディアは中国向けのAIチップ4種類について、中国の顧客に出荷の停止を伝えました。'},
 en:{title:'Nvidia halts China shipments of export-compliant AI chips',summary:'Nvidia has notified Chinese customers of a shipment freeze on four AI chips, Reuters reported.'}};
const story={stars:3,url:'https://www.cnbc.com/2026/12/16/stock-market-today.html',publisher:'CNBC',
 ja:{title:'ダウとナスダック、年初来マイナスに転落',summary:'15日の米国市場でダウ平均は786ドル（1.62%）下げて4万7713ドルで終え、ナスダック総合指数も0.87%下落し、ともに年初来でマイナスになりました。'},
 en:{title:'Dow and Nasdaq turn negative for 2026',summary:'The Dow fell 786.04 points, or 1.62%, and the Nasdaq lost 0.87%, putting both in the red for the year.'}};
const _cand=id=>({id,rank:1,group:'company',publishedAt:'2026-12-16T15:00:00Z',url:'https://example.com/a',source:{title:'Nvidia halts China shipments',tickers:['NVDA'],publisher:'Reuters'},suggested:{stars:3,by:'ai',reason:{ja:'理由',en:'reason'}},ja:{title:'エヌビディア',content:'要約です。'},en:{title:'Nvidia',content:'Summary.'}});
function client(row){
 const saved=[];
 return {saved,query:async(sql,args)=>{
  if(/current_database/.test(sql))return {rows:[{name:'resolute'}]};
  if(/^SELECT candidates/.test(sql))return {rows:row?[row]:[]};
  if(/^UPDATE resolute\.shock_candidates/.test(sql)){saved.push(args);return {rows:[{revision:row.revision+1}]};}
  return {rows:[]};}};
}
test('inert by default; internal admin database only', () => {
 assert.equal(fixMode({}),null);
 assert.equal(fixMode({DRY_RUN:'1',RESOLUTE_SHOCK_PRECORRECT:'apply'}),'dry-run');
 assert.throws(()=>fixUrl({RESOLUTE_SHOCK_PRECORRECT_DB_URL:'postgresql://u:p@example.com:5432/resolute'}));
});
test('stories are checked by the service\'s copy rules', () => {
 const r=readStories(JSON.stringify([story,{candidate:'c'.repeat(64),stars:2}]),DAY,NOW);
 assert.equal(r.added.length,1);assert.equal(r.picks.length,2);assert.match(r.picks[0].id,/^o[a-f0-9]{20}$/);
 assert.throws(()=>readStories('[]',DAY,NOW),e=>e.step==='invalid-stories');
 assert.throws(()=>readStories(JSON.stringify([{...story,en:{title:'Netflix shares fall',summary:'Netflix fell.'},ja:{title:'ネットフリックス株が下落',summary:'ネットフリックスの株価が下がりました。'}}]),DAY,NOW),e=>e.step==='copy-rules');
});
test('saved as the owner\'s answer before the publish, and the publish then uses only those stories', async () => {
 const row={candidates:[],added:[],planned:[{id:'d'.repeat(64),stars:3}],revision:4,published_at:null,built_at:'2026-12-16T21:05:00Z'};
 const env={RESOLUTE_SHOCK_PRECORRECT_DAY:DAY,RESOLUTE_SHOCK_PRECORRECT_STORIES:JSON.stringify([story,story2])};
 const dry=client(row);assert.equal((await runFix(dry,'dry-run',env,NOW)).state,'DRY_RUN');assert.equal(dry.saved.length,0);
 const c=client(row);const r=await runFix(c,'apply',env,NOW);
 assert.equal(r.state,'SAVED');
 const [day,picks,added,pickedAt,rev]=c.saved[0];
 assert.equal(day,DAY);assert.equal(rev,4);
 const after={...row,picks:JSON.parse(picks),added:JSON.parse(added),picked_at:pickedAt};
 const {articles}=redoPublishedArticles({row:after,day:DAY});
 assert.deepEqual(articles.map(a=>[a.ja.title,a.stars]),[['ダウとナスダック、年初来マイナスに転落',3],['エヌビディア、中国向けAIチップの出荷を停止',2]]);
 assert.ok(!articles.some(a=>a.id==='d'.repeat(64)),'the planned story not picked is left out');
});
test('Dec 17: a planned story is kept by its place in the plan, next to HQ\'s own story', async () => {
 const full=id=>({..._cand(id),ja:{title:'記事',source:'Reuters',content:'要約です。',date:'2026年12月16日'},en:{title:'Story',source:'Reuters',content:'Summary.',date:'December 16, 2026'},market:{index:'company',session:null,reading:null}});
 const row={candidates:['a','b','e'].map(x=>full(x.repeat(64))),added:[],planned:[{id:'a'.repeat(64),stars:3},{id:'b'.repeat(64),stars:3},{id:'e'.repeat(64),stars:3}],revision:2,published_at:null};
 const env={RESOLUTE_SHOCK_PRECORRECT_DAY:DAY,RESOLUTE_SHOCK_PRECORRECT_STORIES:JSON.stringify([story,{planned:2,stars:3},{planned:3,stars:3}])};
 const c=client(row);assert.equal((await runFix(c,'apply',env,NOW)).state,'SAVED');
 const picks=JSON.parse(c.saved[0][1]);
 assert.deepEqual(picks.slice(1),[{id:'b'.repeat(64),stars:3},{id:'e'.repeat(64),stars:3}]);
 assert.match(picks[0].id,/^o[a-f0-9]{20}$/);
 await assert.rejects(runFix(client(row),'apply',{...env,RESOLUTE_SHOCK_PRECORRECT_STORIES:JSON.stringify([{planned:4,stars:3}])},NOW),e=>e.step==='invalid-stories');
 await assert.rejects(runFix(client({...row,planned:[]}),'apply',{...env,RESOLUTE_SHOCK_PRECORRECT_STORIES:JSON.stringify([{planned:1,stars:3}])},NOW),e=>e.step==='invalid-picks');
});
test('never after the publish, never for another day', async () => {
 const env={RESOLUTE_SHOCK_PRECORRECT_DAY:DAY,RESOLUTE_SHOCK_PRECORRECT_STORIES:JSON.stringify([story])};
 await assert.rejects(runFix(client({candidates:[],added:[],planned:[],revision:1,published_at:'2026-12-16T23:20:00Z'}),'apply',env,NOW),e=>e.step==='already-published');
 await assert.rejects(runFix(client(null),'apply',{...env,RESOLUTE_SHOCK_PRECORRECT_DAY:'2026-12-18'},NOW),e=>e.step==='not-today');
});
test('Dec 17: the correction comes from the file on the branch (no Railway change each morning)', async () => {
 const {main,fileRequest}=await import('../scripts/resolute-shock-precorrect.mjs');
 const file=(o)=>()=>JSON.stringify(o);
 assert.equal(fileRequest({},file({day:null,mode:'off',stories:[]})),null,'off: nothing');
 assert.equal(fileRequest({RESOLUTE_SHOCK_PRECORRECT_FILE:'none'},file({day:DAY,mode:'apply',stories:[story]})),null,'the build check never reads it');
 assert.equal(fileRequest({},()=>{throw Error('missing');}),null);
 const f=fileRequest({},file({day:DAY,mode:'apply',stories:[story]}));
 assert.equal(f.mode,'apply');assert.equal(f.env.RESOLUTE_SHOCK_PRECORRECT_DAY,DAY);
 const env={RESOLUTE_SHOCK_PRECORRECT_DB_URL:'postgresql://u:p@postgres.railway.internal:5432/resolute'};
 const row={candidates:[],added:[],planned:[],revision:1,published_at:null};
 const c=client(row);
 const r=await main(env,()=>({...c,connect:async()=>{},end:async()=>{}}),()=>{},file({day:DAY,mode:'apply',stories:[story]}),NOW);
 assert.equal(r.state,'SAVED');assert.equal(c.saved.length,1);
 const stale=await main(env,()=>{throw Error('no connection for another day');},()=>{},file({day:'2026-12-16',mode:'apply',stories:[story]}),NOW);
 assert.deepEqual([stale.state,stale.reason],['SKIPPED','not-today']);
 const done=await main(env,()=>({...client({...row,published_at:'2026-12-16T23:20:00Z'}),connect:async()=>{},end:async()=>{}}),()=>{},file({day:DAY,mode:'apply',stories:[story]}),NOW);
 assert.deepEqual([done.state,done.reason],['SKIPPED','already-published']);
 assert.equal((await main({...env,RESOLUTE_SHOCK_PRECORRECT_FILE:'none'})).state,'DISABLED');
});

test('a refused story request is not a crash; other failures still are (owner, Dec 18 crash mail)', async () => {
  const {REFUSED_STEPS}=await import('../scripts/resolute-shock-precorrect.mjs');
  for (const step of ['copy-rules','rizel-line','invalid-stories','invalid-picks']) assert.ok(REFUSED_STEPS.has(step));
  for (const step of ['connect','save','read','begin','unknown']) assert.ok(!REFUSED_STEPS.has(step));
  const src=(await import('node:fs')).readFileSync(new URL('../scripts/resolute-shock-precorrect.mjs', import.meta.url),'utf8');
  assert.match(src,/process\.exitCode=REFUSED_STEPS\.has\(e\?\.step\)&&e instanceof FixError\?0:1/);
});

// Dec 18: the owner's title and RIZEL line for the published 12/18 story 1, and the day's readings for HQ's stories.
test('Dec 18: replace mode rewrites story 1 of a published day, keeps stories 2 and 3, and gives every story the day\'s reading', async () => {
 const {replacePublished,main}=await import('../scripts/resolute-shock-precorrect.mjs');
 const {addedArticle}=await import('../services/resolute-api/shock-candidates.mjs');
 const {parseAdded}=await import('../lib/resolute/shock-picks.ts');
 const {newsOf}=await import('../lib/resolute/today-plan-facts.ts');
 const {todayDirection}=await import('../lib/resolute/today-plan.ts');
 const {readFileSync}=await import('node:fs');
 const file=JSON.parse(readFileSync(new URL('../data/resolute-shock-precorrect.json',import.meta.url),'utf8'));
 const day='2026-12-18',now=new Date('2026-12-17T23:40:00Z');
 const old=file.expect.map((t,i)=>({...addedArticle(parseAdded({id:'o'+String(i).repeat(20),url:`https://example.com/${i}`,publisher:'P',ja:{title:t,summary:'要約です。'},en:{title:'T',summary:'S.'},stars:i===2?4:3,addedAt:'2026-12-17T21:00:00Z'}),day),rizel:{ja:`線${i}です。`,en:'Line.',by:'ai'}}));
 assert.equal(todayDirection(newsOf(old)).direction,'flat','before: no reading, a +4% day reads flat');
 const reading={from:'2026-12-16',nas100:{changePercent:4.1,multiple:3,same:90,total:100},sox:{changePercent:6.2,multiple:3,same:38,total:40},fearChange:-20};
 const cand={id:'c'.repeat(64),rank:1,group:'company',publishedAt:'2026-12-17T15:00:00Z',url:'https://example.com/n',source:{title:'Nvidia',tickers:['NVDA'],publisher:'R'},suggested:{stars:4,by:'ai',reason:{ja:'理由',en:'r'}},
  ja:{title:'エヌビディア',source:'R',content:'要約です。',date:'2026年12月18日'},en:{title:'Nvidia',source:'R',content:'Summary.',date:'December 18, 2026'},
  market:{index:'company',session:'2026-12-17',reading:{...reading,company:{changePercent:12.1,multiple:4,intraday:12.5}},company:{ticker:'NVDA',basket:'sox'}}};
 let stored=old;const writes=[];
 const client=()=>({connect:async()=>{},end:async()=>{},query:async(sql,args)=>{
  if(/current_database/.test(sql))return {rows:[{name:'resolute'}]};
  if(/^SELECT articles FROM resolute\.risk_days/.test(sql))return {rows:[{articles:stored}]};
  if(/^SELECT candidates/.test(sql))return {rows:[{candidates:[cand]}]};
  if(/today_plans/.test(sql))return {rows:[{headline:'むやみに動かない',n:5}]};
  if(/^UPDATE resolute\.risk_days/.test(sql)){writes.push(args);assert.equal(args[3],JSON.stringify(stored));stored=JSON.parse(args[1]);return {rows:[{day}]};}
  return {rows:[]};}});
 const env={RESOLUTE_SHOCK_PRECORRECT_DB_URL:'postgresql://u:p@postgres.railway.internal:5432/resolute'};
 const dry=await main(env,client,()=>{},()=>JSON.stringify(file),now);
 assert.equal(dry.state,'REPLACE_DRY_RUN');assert.equal(writes.length,0);
 assert.deepEqual(dry.after.map(a=>a.title),['マイクロン決算、全て予想超えだが時間外-5%',file.expect[1],file.expect[2]]);
 assert.equal(dry.after[0].rizel,'期待値が大きすぎたのと、直前の相場で約8%上昇したことによる利確売りと予想。大事なのは今夜の米国市場。それまでは慌てない。');
 assert.equal(dry.after[0].rizelBy,'owner');
 assert.ok(dry.checks[0].ok&&dry.checks[0].rizelParse&&dry.checks[0].titleLength===22);
 assert.deepEqual(dry.after.map(a=>a.market.index),['company','nas100','company']);
 assert.equal(dry.after[2].market.own,12.1,'NVDA gets its own measured move');
 assert.equal(dry.direction.after.direction,'up');
 assert.deepEqual(dry.after.map(a=>a.stars),[3,3,4]);
 for(const i of [1,2])assert.deepEqual([dry.after[i].summary,dry.after[i].rizel],[dry.before[i].summary,dry.before[i].rizel]);
 const r=await replacePublished(client(),{...file,mode:'replace-apply'},true,now);
 assert.equal(r.state,'REPLACED');assert.equal(writes.length,1);
 assert.equal(stored[0].id,old[0].id);assert.match(stored[0].ja.content,/約5%下落しました。\nこのニュースで/);
 assert.equal((await replacePublished(client(),file,true,now)).state,'NOTHING_TO_DO','a second run changes nothing');
 stored=old.slice(0,2);
 await assert.rejects(replacePublished(client(),file,false,now),e=>e.step==='unexpected-edition');
 assert.equal((await main(env,()=>{throw Error('no connection on another day');},()=>{},()=>JSON.stringify({...file,day:'2026-12-17'}),now)).state,'DISABLED');
});
test('Dec 18: an HQ story saved before the publish carries the day\'s reading into the published article', async () => {
 const {readStories}=await import('../scripts/resolute-shock-precorrect.mjs');
 assert.throws(()=>readStories(JSON.stringify([{...story,market:{index:'dow'}}]),DAY,NOW),e=>e.step==='invalid-stories');
 const reading={from:'2026-12-15',nas100:{changePercent:-0.9,multiple:1,same:60,total:100},sox:null,fearChange:5};
 const cand={..._cand('f'.repeat(64)),ja:{title:'記事',source:'R',content:'要約です。',date:'2026年12月17日'},en:{title:'Story',source:'R',content:'Summary.',date:'December 16, 2026'},market:{index:'nas100',session:'2026-12-16',reading}};
 const row={candidates:[cand],added:[],planned:[],revision:1,published_at:null};
 const env={RESOLUTE_SHOCK_PRECORRECT_DAY:DAY,RESOLUTE_SHOCK_PRECORRECT_STORIES:JSON.stringify([{...story,market:{index:'nas100'}}])};
 const c=client(row);const r=await runFix(c,'apply',env,NOW);
 assert.equal(r.publish[0].market.nas100,-0.9);
 const after={...row,picks:JSON.parse(c.saved[0][1]),added:JSON.parse(c.saved[0][2]),picked_at:c.saved[0][3]};
 const {articles}=redoPublishedArticles({row:after,day:DAY});
 assert.equal(articles[0].market.reading.nas100.changePercent,-0.9);
 assert.equal(articles[0].market.session,'2026-12-16');
});
