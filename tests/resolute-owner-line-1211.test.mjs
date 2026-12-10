import test from 'node:test';
import assert from 'node:assert/strict';
import {readFile} from 'node:fs/promises';
import {createHmac} from 'node:crypto';
import {PGlite} from '@electric-sql/pglite';
import {mintOwnerLineToken,readOwnerLineToken,ownerLineRequest,createOwnerLine,withOwnerLineLink,ownerLineJa,translateOwnerLine,OWNER_LINE_MODEL,OWNER_LINE_PATH} from '../services/resolute-api/owner-line.mjs';
import {publicRiskFeed,hash} from '../services/resolute-api/risk-store.mjs';
import {republishOwnerEdit,redoMailText} from '../services/resolute-api/shock-redo.mjs';
import {parseRiskFeed,SUMMARY_QUESTION} from '../lib/resolute/risk.ts';
import {withRizelLine} from '../lib/resolute/rizel-line.ts';
import {OWNER_ACCOUNT_ID,PRODUCTION_OWNER_ACCOUNT_ID} from '../lib/membership/entitlements.ts';

const SECRET='s'.repeat(48),BOOK='b'.repeat(48),env={RESOLUTE_OWNER_LINE_SECRET:SECRET,RESOLUTE_OWNER_LINE_LINK_TOKEN:BOOK};
const NOW=new Date('2026-12-11T00:00:00Z'),DAY='2026-12-11';
const sid=n=>hash('story-'+n);
const copy=t=>({ja:{title:t,source:'Example Wire',content:`報じました。\n${SUMMARY_QUESTION.ja}`,date:'2026年12月10日'},en:{title:t,source:'Example Wire',content:`Reported.\n${SUMMARY_QUESTION.en}`,date:'December 10, 2026'}});
const article=(n,stars=3)=>({id:sid(n),url:'https://news.example/'+n,publishedAt:'2026-12-10T15:00:00.000Z',market:{index:'nas100',session:null,reading:null},quoteId:null,stars,pick:{source:'owner'},...copy('ニュース'+n)});
const forge=(payload,secret=SECRET)=>{const p=Buffer.from(JSON.stringify(payload)).toString('base64url');return p+'.'+createHmac('sha256',secret).update('resolute-owner-rizel-line.v1.'+p).digest('base64url');};
async function database(){
 const boot=new PGlite();await boot.exec('CREATE DATABASE resolute');const dump=await boot.dumpDataDir();await boot.close();
 const db=new PGlite({database:'resolute',loadDataDir:dump});
 for(const f of ['001_entitlements.sql','009_risk.sql','030_shock_candidates.sql','040_owner_rizel_line.sql'])await db.exec(await readFile(new URL('../db/resolute/'+f,import.meta.url),'utf8'));
 await db.query("UPDATE resolute.risk_control SET enabled=true");
 return db;
}
const ask=(db,v,opts={})=>ownerLineRequest(v,{pool:db,env,now:NOW,translate:async()=>'A word in English.',log:()=>{},...opts});

test('the mail token: valid for its day and the owner only; tampered, wrong-secret and non-owner tokens are refused; no expiry',()=>{
 const t=mintOwnerLineToken(DAY,{env,now:NOW});
 assert.deepEqual(readOwnerLineToken(t,env,NOW),{day:DAY,issuedAt:NOW.getTime()});
 assert.equal(readOwnerLineToken(t,env,new Date('2027-06-01T00:00:00Z'))?.day,DAY,'an old edition can still be written months later');
 const [p,sig]=t.split('.');
 const other=Buffer.from(JSON.stringify({...JSON.parse(Buffer.from(p,'base64url')),d:'2026-12-12'})).toString('base64url');
 assert.equal(readOwnerLineToken(other+'.'+sig,env,NOW),null,'another day with the same signature');
 assert.equal(readOwnerLineToken(p+'.'+sig.slice(0,-1)+(sig.endsWith('A')?'B':'A'),env,NOW),null,'tampered signature');
 assert.equal(readOwnerLineToken(forge({d:DAY,s:'user_member',i:NOW.getTime()/1000,n:'x'}),env,NOW),null,'a member account');
 assert.equal(readOwnerLineToken(forge({d:DAY,s:OWNER_ACCOUNT_ID,i:NOW.getTime()/1000,n:'x'},'w'.repeat(48)),env,NOW),null,'wrong secret');
 assert.equal(readOwnerLineToken(forge({d:DAY,s:PRODUCTION_OWNER_ACCOUNT_ID,i:NOW.getTime()/1000+3600,n:'x'}),env,NOW),null,'issued in the future');
 assert.equal(mintOwnerLineToken(DAY,{env:{},now:NOW}),null,'no secret, no link');
 assert.equal(readOwnerLineToken(t,{},NOW),null);
});

test('the owner mail carries the link (and the bookmark when set); without the secret the mail is unchanged',()=>{
 const text=withOwnerLineLink('本文',DAY,{env,now:NOW});
 assert.match(text,/リゼルの一言を書く（2026-12-11・ログイン不要）: https:\/\/techphase\.app\/resolute\/rizel-line#t=/);
 assert.match(text,new RegExp(`#k=${BOOK}$`));
 assert.equal(withOwnerLineLink('本文',DAY,{env:{},now:NOW}),'本文');
 assert.equal(typeof redoMailText,'function');
});

test('save, edit, delete; a mail link that deleted is not used again; the line shows only when present; publish keeps it',async()=>{
 const db=await database(),before=process.env.RESOLUTE_RISK_PUBLISH_APPROVED;process.env.RESOLUTE_RISK_PUBLISH_APPROVED='true';
 try{
  await db.query("INSERT INTO resolute.risk_days(day,state,articles) VALUES($1,'ready',$2::jsonb)",[DAY,JSON.stringify([article(1),article(2)])]);
  const link={t:mintOwnerLineToken(DAY,{env,now:new Date(NOW.getTime()-3600000)})};
  let feed=await publicRiskFeed(db,false,NOW);
  assert.equal(feed.ownerLine,undefined,'no line written: nothing');
  assert.equal(parseRiskFeed(feed).ownerLine,undefined);

  let r=await ask(db,{link,action:'save',ja:'今日は数字より、自分のルールを見ましょう。'});
  assert.equal(r.status,200);let v=await r.json();
  assert.deepEqual([v.saved,v.translated,v.line.ja,v.line.en,v.line.enBy],[true,'ok','今日は数字より、自分のルールを見ましょう。','A word in English.','ai']);
  feed=await publicRiskFeed(db,false,NOW);
  assert.deepEqual(feed.ownerLine,{ja:'今日は数字より、自分のルールを見ましょう。',en:'A word in English.'},'shown at once');
  assert.deepEqual(parseRiskFeed(feed).ownerLine,feed.ownerLine);
  assert.deepEqual(withRizelLine(feed,'user_member',{}).ownerLine,feed.ownerLine,'the owner\'s own line is not held by the AI-line gate');

  // The owner edits the English: kept, and not translated again while the Japanese stays.
  let calls=0;const counting=async()=>{calls++;return 'Retranslated.';};
  v=await (await ask(db,{link,action:'save',ja:'今日は数字より、自分のルールを見ましょう。',en:'My own English.',enEdited:true},{translate:counting})).json();
  assert.deepEqual([v.line.en,v.line.enBy,calls],['My own English.','owner',0]);
  v=await (await ask(db,{link,action:'save',ja:'今日は数字より、自分のルールを見ましょう。',en:'My own English.'},{translate:counting})).json();
  assert.deepEqual([v.line.en,calls],['My own English.',0],'same Japanese: the owner\'s English stays');
  v=await (await ask(db,{link,action:'save',ja:'ワーシュ議長の会見のあとも、ルールは同じです。'},{translate:counting})).json();
  assert.deepEqual([v.line.ja,v.line.en,calls],['ウォーシュ議長の会見のあとも、ルールは同じです。','Retranslated.',1],'new Japanese: translated again, site spelling');
  // A failed translation saves the Japanese with no English (flagged); the English page then shows nothing.
  v=await (await ask(db,{link,action:'save',ja:'もう一度書きます。'},{translate:async()=>''})).json();
  assert.deepEqual([v.translated,v.line.en],['failed','']);
  feed=parseRiskFeed(await publicRiskFeed(db,false,NOW));
  assert.deepEqual(feed.ownerLine,{ja:'もう一度書きます。',en:''});

  // Publish / republish of the day: the owner line stays (stored apart, joined at read).
  await db.query("UPDATE resolute.risk_days SET articles=$2::jsonb WHERE day=$1",[DAY,JSON.stringify([article(3,4)])]);
  await db.query("INSERT INTO resolute.shock_candidates(day,state,candidates,planned,published_at) VALUES($1,'ready','[]','[]',$2)",[DAY,NOW.toISOString()]);
  await republishOwnerEdit({pool:db,day:DAY,now:NOW});
  feed=await publicRiskFeed(db,false,NOW);
  assert.deepEqual([feed.articles[0].id,feed.ownerLine.ja],[sid(3),'もう一度書きます。'],'the publish replaced the stories, the owner line stays');

  // Delete: gone from the feed; that mail link is refused afterwards.
  v=await (await ask(db,{link,action:'delete'})).json();
  assert.deepEqual([v.deleted,v.line],[true,null]);
  assert.equal((await publicRiskFeed(db,false,NOW)).ownerLine,undefined);
  assert.equal((await ask(db,{link,action:'save',ja:'また書く'})).status,410);
  assert.equal((await ask(db,{link,action:'read'})).status,410);
  // A newer mail link (the next mail) and the bookmark still work.
  const next={t:mintOwnerLineToken(DAY,{env,now:new Date(NOW.getTime()+1000)})};
  assert.equal((await ask(db,{link:next,action:'save',ja:'新しい一言'},{now:new Date(NOW.getTime()+2000)})).status,200);

  // The bookmark: the latest edition by default, any listed day on request; a wrong token is refused.
  await db.query("INSERT INTO resolute.risk_days(day,state,articles) VALUES('2026-12-09','ready',$1::jsonb)",[JSON.stringify([article(5)])]);
  v=await (await ask(db,{link:{k:BOOK},action:'read'})).json();
  assert.equal(v.day,DAY);assert.ok(v.days.includes('2026-12-09'));
  v=await (await ask(db,{link:{k:BOOK},action:'save',day:'2026-12-09',ja:'前の日の一言'})).json();
  assert.equal(v.day,'2026-12-09');
  assert.equal((await ask(db,{link:{k:BOOK},action:'read',day:'2025-01-01'})).status,400);
  assert.equal((await ask(db,{link:{k:'x'.repeat(48)},action:'read'})).status,403);
  assert.equal((await ask(db,{link:{t:'nope'},action:'read'})).status,403);
  assert.equal((await ask(db,{link:{k:BOOK},action:'read'},{env:{...env,RESOLUTE_OWNER_LINE_LINK_TOKEN:'r'.repeat(48)}})).status,403,'rotating the variable revokes the bookmark');
  // A previous-edition fallback carries that day's own line.
  assert.equal(ownerLineJa('a\nb\nc\nd'),null);assert.equal(ownerLineJa('あ'.repeat(121)),null);
 }finally{if(before===undefined)delete process.env.RESOLUTE_RISK_PUBLISH_APPROVED;else process.env.RESOLUTE_RISK_PUBLISH_APPROVED=before;await db.close();}
});

test('the route: service token required, rate limited, off without its variables, never logs the text',async()=>{
 const config={serviceToken:'t'.repeat(48)},logs=[];
 const route=createOwnerLine(env,{config,pool:()=>({}),handle:async(v,{env:e})=>{logs.push(JSON.stringify({event:'x'}));return Response.json({ok:true,got:v.action,secret:!!e});}});
 const req=(headers={},body='{"action":"read"}')=>new Request('https://api.example'+OWNER_LINE_PATH,{method:'POST',headers:{'content-type':'application/json',...headers},body});
 assert.equal(await route(new Request('https://api.example/other')),null);
 assert.equal((await route(req())).status,401);
 assert.equal((await route(req({'x-resolute-service-token':'t'.repeat(48)}))).status,200);
 assert.equal((await createOwnerLine({},{config,pool:()=>({})})(req({'x-resolute-service-token':'t'.repeat(48)}))).status,404);
 let limited=0;for(let i=0;i<15;i++)if((await route(req({'x-resolute-service-token':'t'.repeat(48)}))).status===429)limited++;
 assert.ok(limited>0,'a burst is limited');
 // The request handler logs codes only.
 const db=await database();const out=[];
 try{await ownerLineRequest({link:{t:mintOwnerLineToken(DAY,{env,now:NOW})},action:'save',ja:'秘密の一言'},{pool:db,env,now:NOW,translate:async()=>'Secret line.',log:l=>out.push(l)});
  assert.ok(out.length&&!out.join('').includes('秘密')&&!out.join('').includes('Secret'));}finally{await db.close();}
});

test('the translation uses gpt-5.4-mini, the owner-note rules and the site\'s name spellings; a failure gives no English',async()=>{
 let seen;const en=await translateOwnerLine('ウォーシュ議長\n二行目',{pool:{},call:async x=>{seen=x;return {lines:['Chair Warsh','Line two']};}});
 assert.equal(en,'Chair Warsh\nLine two');assert.equal(seen.model,OWNER_LINE_MODEL);assert.equal(OWNER_LINE_MODEL,'gpt-5.4-mini');
 assert.match(seen.instructions,/Translate the supplied Japanese note/);assert.match(seen.instructions,/ウォーシュ = Kevin Warsh \/ Warsh/);
 assert.equal(await translateOwnerLine('一行',{pool:{},call:async()=>{throw Error('down');}}),'');
 assert.equal(await translateOwnerLine('一行',{pool:{},call:async()=>({lines:['a','b']})}),'','line count must match');
});

test('member pages show the edition line under the Shock Gauge only when there is one; no per-story owner editor on /resolute/news',async()=>{
 const news=await readFile(new URL('../app/resolute/news/screen.tsx',import.meta.url),'utf8'),home=await readFile(new URL('../app/resolute/home/shock-section.tsx',import.meta.url),'utf8');
 assert.match(news,/!sample&&feed\?\.ownerLine\?\.\[locale\]\?<div className=\{s\.say\} data-owner-line/);
 assert.match(home,/const text=sample\?'':feed\.ownerLine\?\.\[locale\];\n if\(!text\)return null;/);
 assert.doesNotMatch(news,/一言を書く/);
});
