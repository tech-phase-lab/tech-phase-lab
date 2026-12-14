// Owner, Dec 14: the 12/14 edition published IBD's week-ahead piece as 「インフレ、住宅販売、オラクル、マイクロン、ナイキなど」 (★3, a rescue
// pick of the 06:00 run), after the 01:00 mail had shown 「FRB議長、利上げは購買力保護目的」 in that place. Fixed here: the one selection
// gate drops week-ahead / roundup / list headlines in every path; the 06:00 run keeps the 01:00 rescue story the owner saw while it can
// be published, and a story of the first plan that is replaced is named in the mail; headlines are natural sentences, never a noun stack
// or a list.
import test from 'node:test';
import assert from 'node:assert/strict';
import {parseCandidate} from '../lib/resolute/shock-picks.ts';
import {SUMMARY_QUESTION} from '../lib/resolute/risk.ts';
import {roundupHeadline,redoTitleIssues,finalPlan} from '../lib/resolute/shock-redo.ts';
import {selectionGate,gatePlan,runRedoMail,redoMailText,redoPublishedArticles,headlineOnlySummary,REDO_TITLE_RULE,REDO_TITLE_INSTRUCTIONS} from '../services/resolute-api/shock-redo.mjs';

const Q=SUMMARY_QUESTION.ja,hex=c=>c.repeat(64);
const cand=(c,title,ja,stars,{withheld}={})=>parseCandidate({id:hex(c),url:`https://news.example/${c}`,publishedAt:'2026-12-13T05:00:00.000Z',group:'market',rank:1,source:{title,tickers:[],publisher:'IBD'},
 ja:{title:ja,source:'IBD',content:`${ja}と報じられています。\n${Q}`,date:'2026年12月14日'},en:{title,source:'IBD',content:`Reported.\n${SUMMARY_QUESTION.en}`,date:'December 13, 2026'},
 market:{index:'nas100',session:null,reading:null},suggested:{stars,reason:{ja:'この日のニュースから選びました',en:'x'},by:'rule'},...(withheld?{withheld}:{})});
const WEEK='Stock Market Week Ahead: Inflation Data, Housing Sales, Oracle, Micron, Nike Earnings Due';
const line=t=>({ja:t,en:'x',by:'ai'});

test('the gate drops week-ahead, preview and roundup pieces and headlines that only list companies or topics, in every path',()=>{
 for(const [en,ja] of [[WEEK,null],['Memory Giant Micron Stock Rallies With Earnings Due; Oracle, Nike Also On Deck',null],['Stocks to watch this week',null],
  ['Markets this week','インフレ、住宅販売、オラクル、マイクロン、ナイキなど'],['Earnings this week','今週の決算予定'],['x','オラクルやマイクロンなど']])
  assert.equal(roundupHeadline(en,ja),true,`${en} / ${ja}`);
 for(const [en,ja] of [['Warsh says rate hikes are meant to protect purchasing power','FRB議長、利上げは購買力を守るためと説明'],['Nvidia, AMD fall as chip stocks slide','エヌビディアとAMD、半導体株安で下落'],['Fed raises rates by a quarter point','FRB、0.25%の利上げを決定']])
  assert.equal(roundupHeadline(en,ja),false,`${en} / ${ja}`);
 assert.equal(selectionGate({id:'x',title:WEEK,tickers:[]}),'roundup');
 assert.equal(selectionGate({id:'x',title:'Markets this week',tickers:[],ja:'インフレ、住宅販売、オラクル、マイクロン、ナイキなど'}),'roundup');
 assert.equal(selectionGate({id:'x',title:'Fed raises rates by a quarter point',tickers:[],ja:'FRB、0.25%の利上げを決定'}),null);
 // The 06:00 final plan's gate (gatePlan) drops it too; the owner's own pick is never dropped.
 const W=cand('e',WEEK,'インフレ、住宅販売、オラクル、マイクロン、ナイキなど',3),F=cand('f','Fed raises rates by a quarter point','FRB、0.25%の利上げを決定',3);
 const g=gatePlan([{id:F.id,stars:3},{id:W.id,stars:3,rescue:true}],{candidates:[F,W]});
 assert.deepEqual(g.planned.map(p=>p.id),[F.id]);assert.deepEqual(g.dropped,[{id:W.id,why:'roundup'}]);
 assert.deepEqual(gatePlan([{id:W.id,stars:3,owner:{picked:true}}],{candidates:[W]}).planned.map(p=>p.id),[W.id],'the owner\'s pick stays');
});

test('headlines: a natural sentence, never a noun stack or a list (prompt and acceptance)',()=>{
 assert.ok(redoTitleIssues('FRB議長、利上げは購買力保護目的').includes('noun-stack'));
 assert.ok(redoTitleIssues('インフレ、住宅販売、オラクル、マイクロン、ナイキなど').some(c=>c==='list'||c==='ticker-list'));
 assert.ok(redoTitleIssues('オラクルやマイクロンなど').includes('list'));
 for(const good of ['FRB議長、利上げは購買力を守るためと説明','FRB、0.25%の利上げを決定','エヌビディア、決算提出の遅れ観測で株価急落','テスラとスペースX、合併交渉が決裂'])assert.deepEqual(redoTitleIssues(good),[],good);
 assert.ok(REDO_TITLE_RULE.includes('Bad: 「FRB議長、利上げは購買力保護目的」 Good: 「FRB議長、利上げは購買力を守るためと説明」'));
 assert.ok(REDO_TITLE_RULE.includes('never 「〜など」'));
 assert.ok(REDO_TITLE_INSTRUCTIONS.includes('"noun-stack"')&&REDO_TITLE_INSTRUCTIONS.includes('"list"'));
});

test('06:00: the 01:00 rescue story the owner saw stays while it can be published; a week-ahead piece never takes its place',async()=>{
 const A=cand('a','Retail sales beat forecasts','小売売上高が予想を上回る',3),B=cand('b','Oil jumps on supply cut','原油が減産で上昇',3);
 const C=cand('c','Warsh says rate hikes are meant to protect purchasing power','FRB議長、利上げは購買力を守るためと説明',3),W=cand('e',WEEK,'インフレ、住宅販売、オラクル、マイクロン、ナイキなど',3);
 const row={state:'ready',candidates:[A,B,C],planned:[{id:A.id,stars:3,rizel:line('売上の話です。決めた上限を読み返します。'),rescue:true},{id:B.id,stars:3,rizel:line('原油の話です。比重を確かめます。'),rescue:true},{id:C.id,stars:3,rizel:line('利上げの話です。現金の余力を確かめます。'),rescue:true,unmeasured:true}],
  picks:null,added:[],built_at:'2026-12-13T16:01:49Z',picked_at:null,published_at:null};
 let stored=null;
 const pool={query:async(sql,args)=>{if(/^\s*SELECT/.test(sql))return {rows:[row]};if(/^\s*INSERT/.test(sql))stored=JSON.parse(args[2]);return {rows:[]};}};
 // The 06:00 build's rescue picks A, B and the week-ahead piece; C is still a summarised candidate without a ★ of its own.
 const build=async()=>({candidates:[A,B,parseCandidate({...C,suggested:{...C.suggested,stars:null}}),W],planned:[{id:A.id,stars:3,rizel:line('売上の話です。決めた上限を読み返します。'),rescue:true},{id:B.id,stars:3,rizel:line('原油の話です。比重を確かめます。'),rescue:true},{id:W.id,stars:3,rizel:line('予定の話です。決めたことを読み返します。'),rescue:true}],wraps:[],diagnostics:{}});
 await runRedoMail({mode:'final',pool,now:new Date('2026-12-13T21:01:00Z'),readFeed:async()=>({}),readSources:async()=>({stories:[],wraps:[]}),readRecent:async()=>[],readPrevious:async()=>[],build,mail:async()=>({state:'sent'}),log:()=>{}});
 assert.deepEqual(stored.map(p=>p.id),[A.id,B.id,C.id],'the 01:00 plan as the owner saw it');
 assert.equal(stored.find(p=>p.id===C.id).stars,3);assert.ok(!stored.some(p=>p.id===W.id));
 assert.ok(!stored.some(p=>p.swappedIn));
 // C withheld at 06:00: it cannot be kept; the week-ahead piece is still never planned (the gate).
 const build2=async()=>({candidates:[A,B,parseCandidate({...C,suggested:{...C.suggested,stars:null},withheld:'not-publishable'}),W],planned:[],wraps:[],diagnostics:{}});
 await runRedoMail({mode:'final',pool,now:new Date('2026-12-13T21:01:00Z'),readFeed:async()=>({}),readSources:async()=>({stories:[],wraps:[]}),readRecent:async()=>[],readPrevious:async()=>[],build:build2,mail:async()=>({state:'sent'}),log:()=>{}});
 assert.ok(!stored.some(p=>p.id===C.id||p.id===W.id),JSON.stringify(stored));
});

test('a story of the 01:00 plan that is replaced at 06:00 is named in the mail',()=>{
 const A=cand('a','Treasury yields climb after strong data','米国債利回りが上昇',3),C=cand('c','Warsh says rate hikes are meant to protect purchasing power','FRB議長、利上げは購買力を守るためと説明',3),D=cand('d','Retail sales beat forecasts','小売売上高が予想を上回る',3);
 const plan=finalPlan([{id:A.id,stars:3},{id:C.id,stars:3}],[{id:A.id,stars:3,rizel:line('a')},{id:D.id,stars:3,rizel:line('d')}]);
 assert.deepEqual(plan.map(p=>p.id),[A.id,D.id]);assert.deepEqual(plan[1].swappedIn,{replaced:C.id,dropped:true});
 const text=redoMailText({mode:'final',day:'2026-12-14',candidates:[A,C,D],planned:plan.map(p=>({...p,rizel:p.rizel??line('x')}))});
 assert.ok(text.includes('【入れ替え】1回目の案「FRB議長、利上げは購買力を守るためと説明」が最終版で公開の条件を満たさなくなったため、このニュースに入れ替えました'),text);
 // A bigger story after 01:00 replacing a full plan is marked as before.
 const full=finalPlan([{id:A.id,stars:2},{id:C.id,stars:3}],[{id:A.id,stars:2},{id:C.id,stars:3},{id:D.id,stars:4,rizel:line('d')}],2);
 assert.deepEqual(full.find(p=>p.id===D.id).swappedIn,{replaced:A.id});
});

test('a summary that only quotes the headline is never published and never offered in the owner\'s mail (owner, Dec 14)',()=>{
 for(const t of ['「インフレ、住宅販売、オラクル、マイクロン、ナイキなど」と報じられています。',`「インフレ、住宅販売、オラクル、マイクロン、ナイキなど」と報じられています。\n${Q}`,'Reutersが「エヌビディア、司法省から召喚状」と報じました。この日の値動きはNVDA −4.6%でした。'])
  assert.equal(headlineOnlySummary({content:t}),true,t);
 for(const t of ['イラン戦争がアメリカの家庭に1人あたり2,340ドルの負担をかけていると報じられています。','FRBのウォーシュ議長は、利上げは購買力を守るためだと説明しました。'])assert.equal(headlineOnlySummary({content:t}),false,t);
 const reading={from:'2026-12-11',nas100:{changePercent:-1.2,multiple:1.2,same:70,total:100},sox:{changePercent:-2.4,multiple:2.2,same:36,total:40},fearChange:-5};
 const m=x=>parseCandidate({...x,market:{index:'nas100',session:'2026-12-12',reading}});
 const A=m(cand('a','Retail sales beat forecasts','小売売上高が予想を上回る',3)),B=m(cand('b','Oil jumps on supply cut','原油が減産で上昇',3));
 const ja='インフレ、住宅販売、オラクル、マイクロン、ナイキなど',W=parseCandidate({...m(cand('e',WEEK,ja,3)),ja:{title:ja,source:'IBD',content:`「${ja}」と報じられています。\n${Q}`,date:'2026年12月14日'}});
 const L=id=>({ja:id==='a'?'小売売上高が上回った日です。決めた上限を一度読み返しておきます。':id==='b'?'原油が減産で上げた日です。エネルギー株の比重を確かめておきます。':'予定の話です。決めたことを読み返します。',by:'ai'});
 const r=redoPublishedArticles({row:{state:'ready',candidates:[A,B,W],planned:[{id:A.id,stars:3,rizel:L('a')},{id:B.id,stars:3,rizel:L('b')},{id:W.id,stars:3,rizel:L('e')}],picks:null,added:[]},day:'2026-12-14'});
 assert.deepEqual(r.articles.map(a=>a.id),[A.id,B.id],JSON.stringify(r.skipped));
 assert.ok(r.skipped.some(x=>x.id===W.id&&x.codes.includes('headline-only')));
 const text=redoMailText({mode:'first',day:'2026-12-14',candidates:[A,W],planned:[{id:A.id,stars:3,rizel:L('a')}]});
 assert.ok(!text.includes(ja),'not among the other candidates');
});
