import test from 'node:test';
import assert from 'node:assert/strict';
import {editionAt} from '../lib/resolute/risk-edition.ts';
import {SUMMARY_QUESTION,parseRiskArticle} from '../lib/resolute/risk.ts';
import {buildRedoPlan,redoWindowFrom,CARRY_HOURS,publishedStories,runRedoMail,validateCauses,causeInput,CAUSE_SCHEMA,CAUSE_INSTRUCTIONS,REDO_PREVIOUS_DAYS} from '../services/resolute-api/shock-redo.mjs';
import {stubDraft} from './fixtures/rizel-line-stub.mjs';

// The owner's Dec 6 complaint: the Saturday 12/6 edition carried the OpenAI revenue-slowdown story of the Friday (12/4) session,
// which the 12/5 edition had already published as 「OpenAIの売上減速報道でAI投資懸念」.
const Q=SUMMARY_QUESTION.ja;
const OPENAI='Nvidia, AMD, Intel shares fall as OpenAI revenue slowdown report stokes AI spending worries';
const SAT=new Date('2026-12-05T21:00:00Z'),FRI=new Date('2026-12-04T21:30:00Z');
const moves={'2026-12-04':{nas100:{previousDate:'2026-12-03',changePercent:-2.4,typicalPercent:0.9,up:10,down:90,total:100},sox:{previousDate:'2026-12-03',changePercent:-4.1,typicalPercent:2,up:3,down:37,total:40},fear:{level:24,previousLevel:19}}};
const row=(title,publishedAt)=>({title,bodyEn:`${title}. The report said chip stocks fell during the session as investors worried about AI spending.`,url:`https://news.example/${encodeURIComponent(title).slice(0,50)}`,publishedAt,publisher:'CNBC',tickers:[],lane:'market',sentiment:'neutral'});
const feedOf=items=>({ok:true,enabled:false,items:[],officialUpdates:[],reportUpdates:items,reportCoverage:{configured:true,marketLane:true}});
const summarize=async c=>parseRiskArticle({id:c.id,url:c.url,publishedAt:c.publishedAt,market:c.market,stars:null,quoteId:null,ja:{title:'OpenAIの売上減速報道でAI投資懸念',source:'CNBC',content:`OpenAIの売上の伸びが鈍ったと報じられ、半導体株が売られました。\n${Q}`,date:'2026年12月5日'},en:{title:c.title,source:'CNBC',content:`Reported.\n${SUMMARY_QUESTION.en}`,date:'December 4, 2026'}});
// Dec 10: the line rules of shock-rebuild-1210 §7 (the old stub lines are stock phrases now refused).
const draft=stubDraft;
const verdict=(over={})=>async({stories})=>({by:'ai',verdicts:stories.map((_,i)=>({key:`s${i+1}`,causal:true,adjust:0,movedIndex:false,rehash:false,eventDate:'',reason:{ja:'まとめ記事が下げの理由に挙げています',en:'x'},...over}))});

test('Dec 6: the Saturday edition covers no session of its own — the window starts at the 12/5 cutoff, the Friday story never comes back',async()=>{
 const sat=editionAt(SAT),fri=editionAt(FRI);
 assert.equal(sat.session,'2026-12-04');assert.equal(new Date(sat.from).toISOString(),'2026-12-04T23:20:00.000Z');
 assert.equal(redoWindowFrom(sat),sat.from,'the 12/5 edition already covered the 12/4 session: no carry-over');
 assert.equal(redoWindowFrom(fri),fri.from-CARRY_HOURS*3600000,'a weekday edition still carries after-close news of the day before');
 // The same article (published during the Friday session, 18:00Z) in the Saturday run: outside the window.
 const built=await buildRedoPlan({feed:feedOf([row(OPENAI,'2026-12-04T18:00:00.000Z')]),now:SAT,moves,judge:verdict(),summarize,draft});
 assert.equal(built.planned.length,0);assert.equal(built.candidates.length,0);assert.equal(built.diagnostics.carry,false);
 // The run reads the feeds from the window's start.
 let since=null;
 await runRedoMail({mode:'final',now:SAT,pool:{query:async()=>({rows:[]})},readFeed:async x=>{since=x.since;return feedOf([]);},readSources:async()=>({stories:[],wraps:[]}),readRecent:async()=>[],readPrevious:async()=>[],
  build:async()=>({candidates:[],planned:[],wraps:[],diagnostics:{}}),mail:async()=>({state:'sent'}),log:()=>{}});
 assert.equal(since,sat.from);
});

test('Dec 6: a new article that re-reports an earlier event is a rehash (AI judgement) or dated before the window, and is never picked',async()=>{
 const recap='Why OpenAI\'s revenue miss last week still weighs on chip stocks';
 const f=feedOf([row(recap,'2026-12-04T17:00:00.000Z')]);
 let input=null;
 const judge=async x=>{input=x;return verdict({rehash:true})(x);};
 const built=await buildRedoPlan({feed:f,now:FRI,moves,judge,summarize,draft,previous:[{title:'Chip stocks drop on AI spending worries',tickers:[]}]});
 assert.equal(built.planned.length,0);assert.equal(built.diagnostics.skipped.rehash,1);
 assert.equal(input.window.session,'2026-12-04');assert.ok(input.window.from);assert.deepEqual(input.published.map(p=>p.title),['Chip stocks drop on AI spending worries']);
 const dated=await buildRedoPlan({feed:f,now:FRI,moves,judge:verdict({eventDate:'2026-11-27'}),summarize,draft});
 assert.equal(dated.planned.length,0);assert.equal(dated.diagnostics.skipped.oldEvent,1,'the event the article refers to is last week');
 const fresh=await buildRedoPlan({feed:f,now:FRI,moves,judge:verdict({eventDate:'2026-12-04'}),summarize,draft});
 assert.equal(fresh.planned.length,1,'an event inside the window is picked');
 // The judgement is asked for both, and they are kept from its answer.
 assert.ok(CAUSE_SCHEMA.properties.stories.items.required.includes('rehash'));assert.ok(CAUSE_SCHEMA.properties.stories.items.required.includes('eventDate'));
 assert.match(CAUSE_INSTRUCTIONS,/rehash: true when the story re-reports/);
 const ci=causeInput({day:'2026-12-05',stories:[{title:recap,body:'x',market:{index:'nas100',session:null,reading:null}}],wraps:[],window:{from:'a',to:'b',session:'2026-12-04'},published:[{title:OPENAI}]});
 assert.deepEqual(ci.published,[OPENAI]);
 const ok=validateCauses({stories:[{key:'s1',causal:true,adjust:0,movedIndex:false,rehash:true,eventDate:'2026-11-27',reasonJa:'先週の報道の振り返りです',reasonEn:'A recap of last week.'}]},ci);
 assert.equal(ok[0].rehash,true);assert.equal(ok[0].eventDate,'2026-11-27');
});

test('Dec 6: the safety net — the same event as a story of the last 3 published editions is never picked again',async()=>{
 assert.equal(REDO_PREVIOUS_DAYS,3);
 const again='OpenAI revenue slowdown report weighs on Nvidia, AMD shares';
 const built=await buildRedoPlan({feed:feedOf([row(again,'2026-12-04T19:00:00.000Z')]),now:FRI,moves,judge:verdict(),summarize,draft,previous:[{title:OPENAI,tickers:[]}]});
 assert.equal(built.planned.length,0);assert.equal(built.diagnostics.skipped.published,1);
 // The stories are read from the published editions, with the source headline of each published article.
 const calls=[];
 const pool={query:async(sql,args)=>{calls.push({sql,args});
  if(sql.includes('risk_days'))return {rows:[{day:'2026-12-05',articles:[{id:'a1',en:{title:'OpenAI revenue slowdown report fuels AI spending worries'}},{id:'a2',en:{title:'Oil rises'}}]}]};
  return {rows:[{candidates:[{id:'a1',source:{title:OPENAI,tickers:['NVDA','AMD','INTC']}}]}]};}};
 assert.deepEqual(await publishedStories(pool,'2026-12-06'),[{title:OPENAI,tickers:['NVDA','AMD','INTC']},{title:'Oil rises',tickers:[]}]);
 assert.ok(calls.every(c=>c.args[0]==='2026-12-06'&&c.args[1]===3));
 assert.deepEqual(await publishedStories({query:async()=>{throw Error('down');}},'2026-12-06'),[]);
});
