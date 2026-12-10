import test from 'node:test';
import assert from 'node:assert/strict';
import {readFile} from 'node:fs/promises';
import {PGlite} from '@electric-sql/pglite';
import {saveStoryLines,readStoryLines,saveOwnerLine,readOwnerLine,applyOwnerLine,hiddenIds,ownerLineJa,translateOwnerLine,OWNER_LINE_MODEL} from '../services/resolute-api/owner-line.mjs';
import {publicRiskFeed,riskRequest,ownerShockDay,hash} from '../services/resolute-api/risk-store.mjs';
import {parseRiskFeed,riskDate,SUMMARY_QUESTION} from '../lib/resolute/risk.ts';
import {OWNER_ACCOUNT_ID,PRODUCTION_OWNER_ACCOUNT_ID} from '../lib/membership/entitlements.ts';
import {hiddenOf,lineChanged,baseOverall} from '../lib/resolute/owner-line-settings.ts';

const NOW=new Date('2026-12-11T00:00:00Z'),DAY='2026-12-11';
const sid=n=>hash('story-'+n);
const copy=t=>({ja:{title:t,source:'Example Wire',content:`報じました。\n${SUMMARY_QUESTION.ja}`,date:'2026年12月10日'},en:{title:t,source:'Example Wire',content:`Reported.\n${SUMMARY_QUESTION.en}`,date:'December 10, 2026'}});
const article=(n,stars=3)=>({id:sid(n),url:'https://news.example/'+n,publishedAt:'2026-12-10T15:00:00.000Z',market:{index:'nas100',session:null,reading:null},quoteId:null,stars,pick:{source:'owner'},
 rizel:{ja:`ニュース${n}の一言です。`,en:`Line ${n}.`,by:'owner'},...copy('ニュース'+n)});
async function database(){
 const boot=new PGlite();await boot.exec('CREATE DATABASE resolute');const dump=await boot.dumpDataDir();await boot.close();
 const db=new PGlite({database:'resolute',loadDataDir:dump});
 for(const f of ['001_entitlements.sql','009_risk.sql','030_shock_candidates.sql','040_owner_rizel_line.sql'])await db.exec(await readFile(new URL('../db/resolute/'+f,import.meta.url),'utf8'));
 await db.query("UPDATE resolute.risk_control SET enabled=true");
 await db.query("INSERT INTO resolute.risk_days(day,state,articles) VALUES($1,'ready',$2::jsonb)",[DAY,JSON.stringify([article(1),article(2)])]);
 return db;
}
const save=async(db,v,opts={})=>(await saveOwnerLine(db,{day:DAY,...v},{now:NOW,translate:async()=>'A word in English.',log:()=>{},...opts})).json();
/** The member feed as the web app parses it: the story lines shown (by story) and the edition line. */
async function member(db){
 const feed=parseRiskFeed(await publicRiskFeed(db,false,NOW));
 const lines=Object.fromEntries(feed.articles.map(a=>[a.id,a.quoteId?feed.quotes.find(q=>q.id===a.quoteId)?.ja.title??null:null]));
 return {feed,lines};
}
async function withApproval(fn){const before=process.env.RESOLUTE_RISK_PUBLISH_APPROVED;process.env.RESOLUTE_RISK_PUBLISH_APPROVED='true';
 try{return await fn();}finally{if(before===undefined)delete process.env.RESOLUTE_RISK_PUBLISH_APPROVED;else process.env.RESOLUTE_RISK_PUBLISH_APPROVED=before;}}

test('「リゼルの一言を入れる」: unticked hides the story line (text not sent), ticked again restores it',()=>withApproval(async()=>{
 const db=await database();
 try{
  let {feed,lines}=await member(db);
  assert.deepEqual(lines,{[sid(1)]:'ニュース1の一言です。',[sid(2)]:'ニュース2の一言です。'},'default: every line shown (unchanged behaviour)');
  assert.equal(feed.ownerLine,undefined);
  await save(db,{hidden:[sid(2)]});
  ({feed,lines}=await member(db));
  assert.deepEqual(lines,{[sid(1)]:'ニュース1の一言です。',[sid(2)]:null},'unticked: that story shows no line');
  assert.ok(!JSON.stringify(feed).includes('ニュース2の一言'),'its text is not in the member feed');
  // The text stays where it was (risk_days), so ticking it again brings it back.
  await save(db,{hidden:[]});
  ({lines}=await member(db));
  assert.deepEqual(lines,{[sid(1)]:'ニュース1の一言です。',[sid(2)]:'ニュース2の一言です。'},'ticked again: restored');
 }finally{await db.close();}
}));

test('the edition line hides every story line and is shown once; emptying it restores them; member feed shape',()=>withApproval(async()=>{
 const db=await database();
 try{
  let v=await save(db,{hidden:[sid(1)],ja:'今日は数字より、自分のルールを見ましょう。'});
  assert.deepEqual([v.saved,v.translated,v.line.en,v.line.enBy],[true,'ok','A word in English.','ai']);
  let {feed,lines}=await member(db);
  assert.deepEqual(lines,{[sid(1)]:null,[sid(2)]:null},'no story line at all');
  assert.deepEqual(feed.ownerLine,{ja:'今日は数字より、自分のルールを見ましょう。',en:'A word in English.'});
  assert.deepEqual(Object.keys(feed).sort(),['articles','date','ownerLine','quotes','state']);
  assert.ok(feed.articles.every(a=>a.quoteId===null&&!('rizel' in a)));
  assert.ok(!feed.quotes.some(q=>q.id.startsWith('ai-')),'the story lines\' text is not sent');
  // Saving only the ticks (the one-story page) keeps the edition line.
  await save(db,{hidden:[]});
  assert.equal((await member(db)).feed.ownerLine.ja,'今日は数字より、自分のルールを見ましょう。');
  // Emptying it brings the story lines back (and the tick of story 1 is restored too).
  v=await save(db,{hidden:[],ja:''});
  assert.equal(v.line,null);
  ({feed,lines}=await member(db));
  assert.equal(feed.ownerLine,undefined);
  assert.deepEqual(lines,{[sid(1)]:'ニュース1の一言です。',[sid(2)]:'ニュース2の一言です。'});
  // The owner page gets the settings with the day.
  await save(db,{hidden:[sid(2)],ja:'全体の一言'});
  const prev=process.env.RESOLUTE_SHOCK_REDO;process.env.RESOLUTE_SHOCK_REDO='true';
  try{const day=await ownerShockDay(db,NOW);assert.deepEqual(day.line,{line:{ja:'全体の一言',en:'A word in English.',enBy:'ai'},hidden:[sid(2)],storyLines:true});}
  finally{if(prev===undefined)delete process.env.RESOLUTE_SHOCK_REDO;else process.env.RESOLUTE_SHOCK_REDO=prev;}
 }finally{await db.close();}
}));

test('English: translated on save, the owner\'s English kept, a failure keeps the Japanese with no English',()=>withApproval(async()=>{
 const db=await database();
 try{
  let calls=0;const counting=async()=>{calls++;return 'Retranslated.';};
  let v=await save(db,{hidden:[],ja:'一言です。',en:'My own English.',enEdited:true},{translate:counting});
  assert.deepEqual([v.line.en,v.line.enBy,calls],['My own English.','owner',0]);
  v=await save(db,{hidden:[],ja:'一言です。',en:''},{translate:counting});
  assert.deepEqual([v.line.en,calls],['My own English.',0],'same Japanese: the English stays');
  v=await save(db,{hidden:[],ja:'ワーシュ議長の会見のあとも、ルールは同じです。'},{translate:counting});
  assert.deepEqual([v.line.ja,v.line.en,calls],['ウォーシュ議長の会見のあとも、ルールは同じです。','Retranslated.',1],'new Japanese: translated again, site spelling');
  v=await save(db,{hidden:[],ja:'もう一度書きます。'},{translate:async()=>''});
  assert.deepEqual([v.translated,v.line.ja,v.line.en],['failed','もう一度書きます。','']);
  const {feed,lines}=await member(db);
  assert.deepEqual(feed.ownerLine,{ja:'もう一度書きます。',en:''},'the Japanese is kept');
  assert.deepEqual(Object.values(lines),[null,null]);
  assert.equal(await translateOwnerLine('一行',{pool:{},call:async()=>{throw Error('down');}}),'');
  let seen;assert.equal(await translateOwnerLine('ウォーシュ議長',{pool:{},call:async x=>{seen=x;return {lines:['Chair Warsh']};}}),'Chair Warsh');
  assert.equal(seen.model,OWNER_LINE_MODEL);assert.equal(OWNER_LINE_MODEL,'gpt-5.4-mini');assert.match(seen.instructions,/ウォーシュ = Kevin Warsh/);
 }finally{await db.close();}
}));

test('「リゼルの一言 オン／オフ」: off hides every story line on every edition; the edition line still shows; on restores the ticks',()=>withApproval(async()=>{
 const db=await database();
 const turn=async on=>(await saveStoryLines(db,{on},{log:()=>{}})).json();
 try{
  assert.equal(await readStoryLines(db),true,'default on (as before)');
  await save(db,{hidden:[sid(2)]});
  assert.deepEqual(await turn(false),{saved:true,storyLines:false});
  let {feed,lines}=await member(db);
  assert.deepEqual(lines,{[sid(1)]:null,[sid(2)]:null},'off: no story line');
  assert.equal(feed.ownerLine,undefined);
  assert.ok(!JSON.stringify(feed).includes('一言です'),'no story line text sent');
  // Off is kept for every edition (not per day): an earlier published day is affected too.
  await db.query("INSERT INTO resolute.risk_days(day,state,articles) VALUES('2026-12-10','ready',$1::jsonb)",[JSON.stringify([article(3)])]);
  await db.query("DELETE FROM resolute.risk_days WHERE day=$1",[DAY]);
  ({lines}=await member(db));
  assert.deepEqual(lines,{[sid(3)]:null},'the previous edition too');
  await db.query("INSERT INTO resolute.risk_days(day,state,articles) VALUES($1,'ready',$2::jsonb)",[DAY,JSON.stringify([article(1),article(2)])]);
  // Off + the edition line: the edition line is shown.
  await save(db,{hidden:[sid(2)],ja:'全体の一言です。'});
  ({feed,lines}=await member(db));
  assert.deepEqual([feed.ownerLine?.ja,Object.values(lines)],['全体の一言です。',[null,null]]);
  // On again, edition line removed: the ticks apply as saved (story 2 stays hidden).
  await turn(true);await save(db,{hidden:[sid(2)],ja:''});
  ({lines}=await member(db));
  assert.deepEqual(lines,{[sid(1)]:'ニュース1の一言です。',[sid(2)]:null});
  assert.equal((await saveStoryLines(db,{on:'no'},{log:()=>{}})).status,400);
 }finally{await db.close();}
}));

test('the text is never logged; bad input refused; nothing set reads as before',async()=>{
 const db=await database(),out=[];
 try{
  await saveOwnerLine(db,{day:DAY,hidden:[sid(1)],ja:'秘密の一言'},{now:NOW,translate:async()=>'Secret line.',log:l=>out.push(l)});
  assert.ok(out.length&&!out.join('').includes('秘密')&&!out.join('').includes('Secret'));
  assert.equal((await saveOwnerLine(db,{day:DAY,hidden:['nope']},{log:()=>{}})).status,400);
  assert.equal((await saveOwnerLine(db,{day:DAY,hidden:[],ja:'a\nb\nc\nd'},{log:()=>{}})).status,400);
  assert.equal(hiddenIds(Array(11).fill(sid(1))),null);assert.equal(ownerLineJa('あ'.repeat(121)),null);
  assert.deepEqual(await readOwnerLine({query:async()=>{throw Error('no table');}},DAY),{line:null,hidden:[],storyLines:true},'before the migration: as before');
  const a=[{id:sid(1),quoteId:'q',rizel:{}}];
  assert.deepEqual(applyOwnerLine(a,{line:null,hidden:[]}),a);
 }finally{await db.close();}
});

test('owner accounts (both) can save the line settings; members cannot',()=>withApproval(async()=>{
 const db=await database(),prev=process.env.RESOLUTE_SHOCK_REDO;process.env.RESOLUTE_SHOCK_REDO='true';
 const req=v=>new Request('https://service.test/internal/v1/risk/owner',{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify(v)});
 try{
  const day=riskDate(new Date());
  await db.query("INSERT INTO resolute.risk_days(day,state,articles) VALUES($1,'ready',$2::jsonb) ON CONFLICT DO NOTHING",[day,JSON.stringify([article(1)])]);
  for(const owner of [OWNER_ACCOUNT_ID,PRODUCTION_OWNER_ACCOUNT_ID]){
   const r=await riskRequest(req({action:'line',day,hidden:[sid(1)]}),owner,async()=>({}),db);
   assert.equal(r.status,200,owner);
  }
  for(const owner of [OWNER_ACCOUNT_ID,PRODUCTION_OWNER_ACCOUNT_ID])assert.equal((await riskRequest(req({action:'rizel-switch',on:true}),owner,async()=>({}),db)).status,200,owner);
  assert.equal((await riskRequest(req({action:'rizel-switch',on:false}),'user_member',async()=>({canReceiveNotifications:true}),db)).status,403);
  assert.equal(await readStoryLines(db),true,'a member cannot turn it off');
  assert.equal((await riskRequest(req({action:'line',day,hidden:[]}),'user_member',async()=>({canReceiveNotifications:true}),db)).status,403);
  assert.equal((await riskRequest(req({action:'line',day:'2020-01-01',hidden:[]}),OWNER_ACCOUNT_ID,async()=>({}),db)).status,409,'only the owner page\'s day');
 }finally{if(prev===undefined)delete process.env.RESOLUTE_SHOCK_REDO;else process.env.RESOLUTE_SHOCK_REDO=prev;await db.close();}
}));

test('the owner page: ticks come from the saved settings, and a change is detected',async()=>{
 const day={line:{line:null,hidden:['b']}},order=['a','b'],choice={a:{stars:3,rizel:'一言',show:true},b:{stars:4,rizel:'',show:false}},overall=baseOverall(day);
 assert.deepEqual(hiddenOf(order,choice),['b']);
 assert.equal(lineChanged(day,order,choice,overall),false);
 assert.equal(lineChanged(day,order,{...choice,b:{...choice.b,show:true}},overall),true,'ticked again');
 assert.equal(lineChanged(day,order,choice,{ja:'全体',en:'',enEdited:false}),true,'edition line written');
 assert.deepEqual(baseOverall({line:{line:{ja:'全体',en:'All.',enBy:'ai'},hidden:[]}}),{ja:'全体',en:'All.',enEdited:false});
 const pick=await readFile(new URL('../app/resolute/news/owner/pick.tsx',import.meta.url),'utf8');
 assert.match(pick,/show:!hidden\.includes\(x\.id\)/,'default ticked unless saved as unticked');
});

test('member pages show the edition line once under the Shock Gauge; the owner page has the tick and the edition field',async()=>{
 const news=await readFile(new URL('../app/resolute/news/screen.tsx',import.meta.url),'utf8'),home=await readFile(new URL('../app/resolute/home/shock-section.tsx',import.meta.url),'utf8'),pick=await readFile(new URL('../app/resolute/news/owner/pick.tsx',import.meta.url),'utf8');
 assert.match(news,/!sample&&feed\?\.ownerLine\?\.\[locale\]\?<div className=\{s\.say\} data-owner-line/);
 assert.match(home,/const text=sample\?'':feed\.ownerLine\?\.\[locale\];\n if\(!text\)return null;/);
 assert.match(pick,/リゼルの一言を入れる/);assert.match(pick,/全体のリゼルの一言（任意）/);
});
