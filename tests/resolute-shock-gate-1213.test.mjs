import test from 'node:test';
import assert from 'node:assert/strict';
import {sameEvent} from '../lib/resolute/risk-scope.ts';
import {parseCandidate} from '../lib/resolute/shock-picks.ts';
import {SUMMARY_QUESTION} from '../lib/resolute/risk.ts';
import {redoLineIssues,lineTheme,themeRepeats,finalPlan,EDITION_REPEAT_CODES} from '../lib/resolute/shock-redo.ts';
import {buildRedoPlan,selectionGate,ownerRemovedIds,gatePlan,markOwnerRemoved,runRedoMail,redoPublishedArticles,fallbackPick,sameCompany,publishedEvent} from '../services/resolute-api/shock-redo.mjs';
import {EDITIONS,feedOf,row,summarize,judge,lineModel,JA} from './fixtures/shock-replay-1212.mjs';

// Owner, Dec 13 (the 06:00 final edition of 12/13): story 3 「スペースXとテスラ、合併協議決裂」 came back through 【予備の選択】 (the
// rescue, ★2, no numbers) although the owner had removed it from the 01:00 edition in the admin screen, and although the saga rule
// should have kept it out. (1) Every selection path uses one gate (selectionGate); (2) the owner's removals persist for the day.

const RESTART={title:'Tesla and SpaceX restart merger talks, people familiar say',tickers:['TSLA'],ja:'テスラとスペースX、合併協議を再開'};
const COLLAPSE_TITLE='SpaceX and Tesla merger talks collapse as Musk walks away';
const SAT=EDITIONS.find(e=>e.day==='2026-12-13');
const satFeed=()=>feedOf(SAT.stories);
const titleOf=(b,id)=>b.candidates.find(c=>c.id===id)?.source.title;
const plannedTitles=b=>b.planned.map(p=>titleOf(b,p.id));
const idOf=async title=>{const b=await buildRedoPlan({feed:satFeed(),extra:{stories:[],wraps:[]},now:new Date(SAT.now),moves:null,judge:allCausal,summarize,draft:lineModel().draft});return b.candidates.find(c=>c.source.title===title)?.id;};
/** A judgement that calls every story causal (the strict pass plans what the gate lets through). */
const allCausal=async({stories})=>({by:'ai',verdicts:stories.map((s,i)=>({key:`s${i+1}`,causal:true,adjust:0,movedIndex:false,rehash:false,eventDate:'',reason:{ja:'まとめ記事が挙げています',en:'x'}}))});
/** A judgement that calls nothing causal (the strict pass plans nothing: the rescue runs). */
const noneCausal=async({stories})=>({by:'ai',verdicts:stories.map((s,i)=>({key:`s${i+1}`,causal:false,adjust:0,movedIndex:false,rehash:false,eventDate:'',reason:{ja:'関係は確かめられません',en:'x'}}))});

test('the gate: the Tesla–SpaceX collapse is refused after the restart (saga), when the owner removed it, and next to another Tesla story',()=>{
 const c={id:'x',title:COLLAPSE_TITLE,tickers:['TSLA'],ja:JA[COLLAPSE_TITLE]};
 assert.equal(selectionGate(c,{previous:[RESTART]}),'published');
 assert.equal(selectionGate(c,{previous:[{title:'テスラとスペースX、合併協議を再開',ja:'テスラとスペースX、合併協議を再開',tickers:[]}]}),'published','the earlier story read by its Japanese headline too');
 assert.equal(selectionGate(c,{removed:new Set(['x'])}),'owner-removed');
 assert.equal(selectionGate(c,{entries:[{id:'t',story:{title:'Tesla recalls 2 million vehicles',tickers:['TSLA']}}]}),'same-company');
 assert.equal(selectionGate(c,{previous:[RESTART],strong:()=>true}),null,'a ★4 move brings a saga back');
 assert.equal(selectionGate(c,{}),null);
 // The saga words include negotiations and discussions.
 assert.ok(publishedEvent([{title:'Tesla, SpaceX in merger negotiations',tickers:['TSLA']}],{title:'SpaceX ends discussions with Tesla',tickers:['TSLA']}));
});

test('every path rejects the Tesla–SpaceX collapse: the strict pass, the rescue (【予備の選択】), market-first, the final pass',async()=>{
 const x=await idOf(COLLAPSE_TITLE);assert.ok(x);
 // Strict pass: every story causal; the saga of 12/10 keeps it out.
 for(const [label,opts] of [['previous',{previous:[RESTART]}],['owner removal',{removed:new Set([x])}]]){
  const logs=[];
  const strict=await buildRedoPlan({feed:satFeed(),extra:{stories:[],wraps:[]},now:new Date(SAT.now),moves:null,judge:allCausal,summarize,draft:lineModel().draft,log:l=>logs.push(JSON.parse(l)),...opts});
  assert.ok(strict.planned.length>=1,label);assert.ok(!plannedTitles(strict).includes(COLLAPSE_TITLE),`strict ${label}: ${plannedTitles(strict).join(' | ')}`);
  // Rescue: nothing causal, so the rescue picks from the window; it must not pick the saga either.
  const rlogs=[];
  const rescue=await buildRedoPlan({feed:satFeed(),extra:{stories:[],wraps:[]},now:new Date(SAT.now),moves:null,judge:noneCausal,summarize,draft:lineModel().draft,log:l=>rlogs.push(JSON.parse(l)),...opts});
  assert.ok(rlogs.some(l=>l.event==='RIZEL_REDO_RESCUE'),'the rescue ran');
  assert.ok(!plannedTitles(rescue).includes(COLLAPSE_TITLE),`rescue ${label}: ${plannedTitles(rescue).join(' | ')}`);
  assert.ok(!rescue.planned.some(p=>p.id===x));
 }
 // Without either rule the rescue would take it (the 12/13 06:00 failure): the test would catch a gate left out.
 const open=await buildRedoPlan({feed:feedOf(SAT.stories.filter(s=>!/Anthropic|Fed/.test(s.title))),extra:{stories:[],wraps:[]},now:new Date(SAT.now),moves:null,judge:noneCausal,summarize,draft:lineModel().draft});
 assert.ok(plannedTitles(open).includes(COLLAPSE_TITLE),'without the saga or the removal the rescue picks it: '+plannedTitles(open).join(' | '));
 // Market-first: a market-wide story the owner removed (or published in the previous editions) is never planned first.
 const wall=row('Wall Street weighs the outlook for 2027','2026-12-12T04:00:00.000Z');
 const mf=async opts=>buildRedoPlan({feed:feedOf([...SAT.stories,wall]),extra:{stories:[],wraps:[]},now:new Date(SAT.now),moves:null,judge:allCausal,summarize,draft:lineModel().draft,...opts});
 const base=await mf({previous:[RESTART]});const wallId=base.candidates.find(c=>c.source.title===wall.title)?.id;
 for(const opts of [{previous:[RESTART],removed:new Set([wallId])},{previous:[RESTART,{title:'Wall Street weighs the outlook for 2027 as rates rise',tickers:[]}]}]){
  const got=await mf(opts);assert.ok(!plannedTitles(got).includes(wall.title),plannedTitles(got).join(' | '));
 }
});

test('owner removals persist for the day: every story planned once and removed by the owner is never planned again, in any path (12/9–12/13)',async()=>{
 for(const e of EDITIONS){
  const args={feed:feedOf(e.stories),extra:{stories:[],wraps:[]},now:new Date(e.now),moves:e.moves?{[e.session]:e.moves}:null,summarize};
  for(const j of [judge,noneCausal,allCausal]){
   const first=await buildRedoPlan({...args,judge:j,draft:lineModel().draft});
   if(!first.planned.length)continue;
   const removed=new Set(first.planned.map(p=>p.id));
   const again=await buildRedoPlan({...args,judge:j,draft:lineModel().draft,removed});
   assert.ok(!again.planned.some(p=>removed.has(p.id)),`${e.day}: ${plannedTitles(again).join(' | ')}`);
  }
 }
});

const Q=SUMMARY_QUESTION.ja;
const hex=c=>c.repeat(64);
const cand=(c,title,ja,stars,tickers=[])=>parseCandidate({id:hex(c),url:`https://news.example/${c}`,publishedAt:'2026-12-12T05:00:00.000Z',group:tickers.length?'company':'market',rank:1,source:{title,tickers,publisher:'CNBC'},
 ja:{title:ja,source:'CNBC',content:`${ja}と報じられました。\n${Q}`,date:'2026年12月13日'},en:{title,source:'CNBC',content:`Reported.\n${SUMMARY_QUESTION.en}`,date:'December 12, 2026'},market:{index:tickers.length?'company':'nas100',session:null,reading:null},suggested:{stars,reason:{ja:'この日のニュースから選びました',en:'x'},by:'rule'}});
const A=cand('a','Fed\'s Waller says more tightening may be needed in 2027','FRB、追加引き締めを示唆',3);
const B=cand('b','Anthropic, CoreWeave swap places in Nasdaq-100 reshuffle','アンソロピックとコアウィーブ、ナスダック100入替',2,['CRWV']);
const X=cand('c',COLLAPSE_TITLE,'スペースXとテスラ、合併協議決裂',2,['TSLA']);
const N=cand('d','Micron unveils new memory plant in Idaho','マイクロン、アイダホに新工場',3,['MU']);
const line=(t)=>({ja:t,en:'x',by:'ai'});
const L={a:line('利上げの話は借りる会社ほど効きます。現金の余力を一度確かめておきます。'),b:line('入替は指数を持つ人の中身が変わる話です。指数連動の比重を確かめておきます。'),c:line('合併の行方は長く持つ人の答えを変えません。今日やることは特にありません。'),d:line('新工場は数年後の稼ぐ力の話です。決めた上限を一度読み返しておきます。')};

test('the 06:00 final run never re-adds a story the owner removed at 01:00, keeps the owner\'s stories, ★ and lines, and marks the removal for later runs',async()=>{
 // 01:00: A, B, X planned. 02:10: the owner removed X, re-starred B ★4 and rewrote A's line.
 const row01={state:'ready',candidates:[A,B,X],planned:[{id:A.id,stars:3,rizel:L.a},{id:B.id,stars:2,rizel:L.b},{id:X.id,stars:2,rizel:L.c,rescue:true,unmeasured:true}],
  picks:[{id:A.id,stars:3,rizel:{ja:'オーナーの一言です。決めた上限を守ります。'}},{id:B.id,stars:4}],added:[],built_at:'2026-12-12T16:01:25Z',picked_at:'2026-12-12T17:10:00Z',published_at:null};
 assert.deepEqual([...ownerRemovedIds(row01)],[X.id]);
 let stored=null;
 const pool={query:async(sql,args)=>{if(/^\s*SELECT/.test(sql))return {rows:[row01]};if(/^\s*INSERT/.test(sql))stored={candidates:JSON.parse(args[1]),planned:JSON.parse(args[2])};return {rows:[]};}};
 // The 06:00 build (as production did) rescues X again, with N as a new story.
 const build=async({removed})=>{
  assert.ok(removed.has(X.id),'the build is told the removal');
  return {candidates:[A,B,X,N],planned:[{id:X.id,stars:2,rizel:L.c,rescue:true,unmeasured:true},{id:N.id,stars:3,rizel:L.d}],wraps:[],diagnostics:{}};};
 const logs=[];
 await runRedoMail({mode:'final',pool,now:new Date('2026-12-12T21:03:00Z'),readFeed:async()=>feedOf([]),readSources:async()=>({stories:[],wraps:[]}),readRecent:async()=>[],readPrevious:async()=>[RESTART],build,mail:async()=>({state:'sent'}),log:l=>logs.push(JSON.parse(l))});
 const ids=stored.planned.map(p=>p.id);
 assert.ok(!ids.includes(X.id),'the removed story stays out');
 const a=stored.planned.find(p=>p.id===A.id),b=stored.planned.find(p=>p.id===B.id);
 assert.equal(a.rizel.ja,'オーナーの一言です。決めた上限を守ります。');assert.equal(b.stars,4,'the owner\'s ★');
 assert.ok(stored.candidates.find(c=>c.id===X.id)?.ownerRemoved,'the removal is marked in the stored candidates');
 assert.ok(logs.some(l=>l.event==='RIZEL_SHOCK_OWNER_REMOVED'));
 // The 08:20 publish (the plan stored after the owner's answer) never publishes it, even if a later plan carried it.
 const later={...row01,candidates:stored.candidates,planned:[...stored.planned,{id:X.id,stars:2,rizel:L.c}],built_at:'2026-12-12T21:04:00Z'};
 assert.ok(ownerRemovedIds(later).has(X.id),'read back from the mark');
 const pub=redoPublishedArticles({row:later,day:'2026-12-13'});
 assert.ok(!pub.articles.some(x=>x.id===X.id),'never published');
 // A story the owner picks again is no longer removed.
 assert.ok(!ownerRemovedIds({...later,picks:[...later.picks,{id:X.id,stars:2}]}).has(X.id));
 // Without an owner answer nothing is removed; in a plan built after the answer a story swapped in later is not a removal, a story
 // carried from the answered plan (neither picked nor swapped in) is.
 assert.equal(ownerRemovedIds({planned:[{id:X.id}],picks:null}).size,0);
 assert.equal(ownerRemovedIds({planned:[{id:N.id,swappedIn:{replaced:null}}],picks:[{id:A.id}],built_at:'2026-12-12T21:04:00Z',picked_at:'2026-12-12T17:10:00Z'}).size,0);
 assert.deepEqual([...ownerRemovedIds({planned:[{id:N.id}],picks:[{id:A.id}],built_at:'2026-12-12T21:04:00Z',picked_at:'2026-12-12T17:10:00Z'})],[N.id]);
 assert.deepEqual(markOwnerRemoved([A],new Set([X.id]),[X]).map(c=>[c.id[0],!!c.ownerRemoved]),[['a',false],['c',true]]);
});

test('the final plan: an owner pick is never dropped; the swaps go through the same gate (the saga, one story per company)',()=>{
 // An owner pick the 06:00 run no longer rates stays (owner, Dec 13: owner-chosen stories are kept).
 const kept=finalPlan([{id:'p',stars:3,owner:{picked:false,stars:false,rizel:false}}],[{id:'q',stars:3,rizel:{ja:'x'}}]);
 assert.ok(kept.some(e=>e.id==='p'));
 const tesla=cand('e','Tesla recalls 2 million vehicles over Autopilot','テスラ、200万台リコール',3,['TSLA']);
 const g=gatePlan([{id:A.id,stars:3},{id:X.id,stars:2},{id:tesla.id,stars:3}],{candidates:[A,X,tesla],previous:[RESTART]});
 assert.deepEqual(g.planned.map(p=>p.id),[A.id,tesla.id]);assert.deepEqual(g.dropped,[{id:X.id,why:'published'}]);
 const g2=gatePlan([{id:tesla.id,stars:3},{id:X.id,stars:2}],{candidates:[tesla,X]});
 assert.deepEqual(g2.dropped,[{id:X.id,why:'same-company'}]);
 // The owner's own pick passes unchecked.
 const g3=gatePlan([{id:X.id,stars:2,owner:{picked:true}}],{candidates:[X],previous:[RESTART]});
 assert.equal(g3.planned.length,1);
});

// ---- (A) The advice theme (owner, Dec 13: lines 2 and 3 of the final both said 「比重が偏っていないか確かめる」). ----
const DEC13_LINE2='指数の入替は中身の変化です。アンソロピックとコアウィーブを含む指数を持つ人は比重が偏っていないか確かめておきます。';
const DEC13_LINE3='合併の話が消えても長く持つ人の答えは同じです。テスラの比重が大きい人は自分の配分を一度見直しておきます。';
test('(A) one line per advice theme in an edition, and not the theme of the same kind of story in the previous 3 editions',()=>{
 assert.equal(lineTheme(DEC13_LINE2),'allocation');assert.equal(lineTheme(DEC13_LINE3),'allocation');
 const facts={title:'テスラとスペースX、合併協議決裂',summary:'合併協議が決裂した。',titleEn:COLLAPSE_TITLE};
 assert.ok(redoLineIssues({ja:DEC13_LINE3},{...facts,others:[DEC13_LINE2]}).includes('theme-repeat'));
 assert.ok(EDITION_REPEAT_CODES.includes('theme-repeat'),'never kept in an edition when a safe line avoids it');
 assert.ok(redoLineIssues({ja:DEC13_LINE3},{...facts,others:[],recentSameKind:[DEC13_LINE2]}).includes('theme-recent'));
 // A different theme passes.
 assert.deepEqual(themeRepeats('合併の話が消えても長く持つ人の答えは同じです。テスラの件で余力を一度確かめておきます。',[DEC13_LINE2]),[]);
 // The safe line rotates themes: with an allocation line already in the edition, the pick is another theme.
 for(const title of ['テスラとスペースX、合併協議決裂','FRB、追加引き締めを示唆','アンソロピック、ナスダック100入り']){
  const pick=fallbackPick({title,summary:`${title}と報じられた。`,titleEn:COLLAPSE_TITLE,others:[DEC13_LINE2],recent:[]});
  assert.ok(pick&&lineTheme(pick.line.ja)!=='allocation',`${title}: ${pick?.line.ja}`);
 }
 // Three safe lines of one edition: three themes.
 const written=[];
 for(const title of ['テスラとスペースX、合併協議決裂','FRB、追加引き締めを示唆','アンソロピック、ナスダック100入り']){
  const pick=fallbackPick({title,summary:`${title}と報じられた。`,titleEn:'',others:written,recent:[]});written.push(pick.line.ja);
 }
 assert.equal(new Set(written.map(lineTheme)).size,3,written.join(' / '));
});

test('(A) the 08:20 publish replaces an AI line of a repeated theme with a safe line; the owner\'s lines are never changed',()=>{
 const row1={candidates:[A,B,N],planned:[{id:B.id,stars:2,unmeasured:true,rizel:line(DEC13_LINE2)},{id:N.id,stars:3,unmeasured:true,rizel:line('新工場の件は持ち株の構成を変える話です。マイクロンの比重が偏っていないか確かめておきます。')}],picks:null,added:[]};
 const pub=redoPublishedArticles({row:row1,day:'2026-12-13'});
 const lines=pub.articles.map(a=>a.rizel?.ja).filter(Boolean);
 assert.equal(lines.length,2);assert.notEqual(lineTheme(lines[0]),lineTheme(lines[1]),lines.join(' / '));
 const own={candidates:[A,B],planned:[],picks:[{id:B.id,stars:2,rizel:{ja:DEC13_LINE2}},{id:A.id,stars:3,rizel:{ja:'FRBの話も比重が偏っていないか確かめておきます。'}}],added:[]};
 const pub2=redoPublishedArticles({row:own,day:'2026-12-13'});
 assert.ok(pub2.articles.every(a=>a.rizel?.by==='owner'));assert.ok(pub2.articles.some(a=>a.rizel.ja==='FRBの話も比重が偏っていないか確かめておきます。'));
});

test('sanity: the fixture\'s two Tesla stories are one company and one saga',()=>{
 assert.ok(sameCompany(RESTART,{title:COLLAPSE_TITLE,tickers:['TSLA']}));assert.ok(!sameEvent(RESTART,{title:'Fed raises rates',tickers:[]}));
});

test('12/13 publish (corrects 290f27a): the owner\'s pick, then story 2 swapped in at 06:00; never the Tesla–SpaceX story the owner left out at 01:00',()=>{
 // As production stored it: the 01:00 plan [A, Tesla–SpaceX] was answered with picks [A] at 02:10; the 06:00 run (a63fccf, no removal
 // marks) planned A (owner), the Fed story B swapped in, and carried the Tesla–SpaceX story X again.
 const row06={state:'ready',candidates:[A,B,X],planned:[{id:A.id,stars:3,rizel:L.a,owner:{picked:false,stars:false,rizel:false}},{id:B.id,stars:3,rizel:L.b,swappedIn:{replaced:null},unmeasured:true},{id:X.id,stars:2,rizel:L.c,rescue:true,unmeasured:true}],
  picks:[{id:A.id,stars:3}],added:[],built_at:'2026-12-12T21:04:21Z',picked_at:'2026-12-12T17:10:00Z'};
 assert.deepEqual([...ownerRemovedIds(row06)],[X.id]);
 const pub=redoPublishedArticles({row:{...row06,planned:row06.planned.map(p=>p.id===A.id?{...p,unmeasured:true}:p)},day:'2026-12-13'});
 assert.deepEqual(pub.articles.map(a=>a.id),[A.id,B.id],JSON.stringify(pub.skipped));
 // The owner's answer after the 06:00 plan is read as the whole selection: what it leaves out of that plan is removed.
 assert.deepEqual([...ownerRemovedIds({...row06,picked_at:'2026-12-12T22:00:00Z',picks:[{id:A.id,stars:3},{id:B.id,stars:3}]})],[X.id]);
 assert.deepEqual([...ownerRemovedIds({...row06,picked_at:'2026-12-12T22:00:00Z',picks:[{id:A.id,stars:3}]})].sort(),[B.id,X.id].sort());
});

// ---- Owner, Dec 13: the published 内容 of 「アンソロピックとコアウィーブ、ナスダック100入替」. ----
import {summaryStyleIssues,repairSummaryStyle} from '../lib/resolute/summary-style.ts';
const NDX_BAD='Bloombergは、Anthropic PBCと4社がナスダック100の年次リコンスティテューションで同指数に加わると報じました。Bloombergによると、指数の監督機関が「金曜日」に明らかにしました。';
test('summary style: the 12/13 Nasdaq-100 summary is caught (source twice, two reporting endings, 「金曜日」, katakana jargon) and fixed by rule',()=>{
 assert.deepEqual(summaryStyleIssues(NDX_BAD),['double-source','repeated-ending','quoted-day','jargon']);
 const fixed=repairSummaryStyle(NDX_BAD);
 assert.equal(fixed,'Bloombergによると、指数の監督機関は金曜日、Anthropic PBCと4社がナスダック100の年次銘柄入れ替えで同指数に加わると明らかにしました。');
 assert.deepEqual(summaryStyleIssues(fixed),[]);
 assert.deepEqual(summaryStyleIssues('エヌビディアが新製品を発表しました。株価は3%上昇しました。'),[]);
});
test('the published 内容 has no closing question and the fixed style (stories 1 and 2 of the 12/13 republish)',()=>{
 const Q2=SUMMARY_QUESTION.ja;
 const ndx=cand('f','Anthropic, CoreWeave swap places in Nasdaq-100 reshuffle','アンソロピックとコアウィーブ、ナスダック100入替',3,['CRWV']);
 const withText={...ndx,ja:{...ndx.ja,content:`${NDX_BAD}\n${Q2}`}};
 const row={candidates:[withText,B],planned:[{id:withText.id,stars:3,rizel:L.a,owner:{picked:false,stars:false,rizel:false},unmeasured:true},{id:B.id,stars:3,rizel:L.b,swappedIn:{replaced:null},unmeasured:true}],picks:[{id:withText.id,stars:3}],added:[],built_at:'2026-12-12T21:04:21Z',picked_at:'2026-12-12T17:10:00Z'};
 const pub=redoPublishedArticles({row,day:'2026-12-13'});
 assert.equal(pub.articles.length,2,JSON.stringify(pub.skipped));
 for(const a of pub.articles){assert.ok(!a.ja.content.includes(Q2),a.ja.content);assert.deepEqual(summaryStyleIssues(a.ja.content),[],a.ja.content);assert.ok(!a.en.content.includes(SUMMARY_QUESTION.en));}
 assert.ok(pub.articles[0].ja.content.startsWith('Bloombergによると、指数の監督機関は金曜日、'));
});

test('the page never shows the closing question, in 内容 or anywhere else (owner, Dec 13)',async()=>{
 const {summaryBody}=await import('../lib/resolute/risk.ts');
 assert.equal(summaryBody(`本文です。\n${SUMMARY_QUESTION.ja}`,'ja'),'本文です。');
 assert.equal(summaryBody(`Body.\n${SUMMARY_QUESTION.en}`,'en'),'Body.');
 const {readFileSync}=await import('node:fs');
 const src=readFileSync(new URL('../app/resolute/home/shock-section.tsx',import.meta.url),'utf8');
 assert.match(src,/summaryBody\(article\[locale\]\.content,locale,article\[locale\]\.source\)/);assert.doesNotMatch(src,/SUMMARY_QUESTION|data-summary-question/);
 assert.match(readFileSync(new URL('../app/resolute/news/screen.tsx',import.meta.url),'utf8'),/summaryBody\(copy\.content,locale,copy\.source\)/,'the news page too (Dec 13 follow-up)');
 for(const f of ['app/resolute/home/shock-section.tsx','app/resolute/news/screen.tsx'])assert.ok(!readFileSync(new URL(`../${f}`,import.meta.url),'utf8').includes(SUMMARY_QUESTION.ja),f);
});
