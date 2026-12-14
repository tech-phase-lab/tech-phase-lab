import test from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import {PGlite} from '@electric-sql/pglite';
import {runTodayPlanJob,shockEditionStart} from '../services/resolute-api/today-plan-job.mjs';
import {createReviewSamplePlan} from '../lib/resolute/review-sample.ts';
import {OWNER_ACCOUNT_ID,PRODUCTION_OWNER_ACCOUNT_ID} from '../lib/membership/entitlements.ts';

// Owner, Dec 14: the 「今日やること」 card showed the same plan Sat/Sun/Mon (one U.S. close, Friday's). A plan built before the
// current Shock Gauge edition began is built again; a plan from the same edition is kept.
const sql=name=>readFileSync(new URL('../db/resolute/'+name,import.meta.url),'utf8');
const SESSION='2026-12-11'; // Friday's U.S. close, the session for Sat 12/12, Sun 12/13 and Mon 12/14 JST mornings
const MONDAY=new Date('2026-12-13T23:40:00Z'); // 08:40 JST Mon 12/14, after the 08:20 edition
const reading=index=>({status:'ready',version:'daily-close-v1',index,asOf:SESSION,referenceFrom:'2016-12-11',observations:2500,score:50,band:2,drawdownPercent:-1,deviationPercent:5,drawdownPercentile:50,deviationPercentile:50});
const snapshot={asOf:SESSION,nas100:reading('nas100'),sox:reading('sox'),vix:{status:'unavailable',reason:'provider-error'},
 moves:{nas100:{date:SESSION,previousDate:'2026-12-10',changePercent:-0.4},sox:{date:SESSION,previousDate:'2026-12-10',changePercent:-0.9}},shock:{}};
const article=(day,id,stars=2)=>({id:id.repeat(64),url:'https://example.com/'+day,publishedAt:day+'T00:00:00Z',stars,quoteId:null,
 market:stars===null?{index:'nas100',session:null,reading:null}:{index:'sox',session:SESSION,reading:{from:'2026-12-10',nas100:{changePercent:-0.4,multiple:0.5,same:60,total:100},sox:{changePercent:-0.9,multiple:0.6,same:30,total:40},fearChange:1}},
 ja:{title:'半導体株が小動き',source:'Example',content:'半導体株は小動きでした。',date:day},en:{title:'Chip stocks steady',source:'Example',content:'Chip stocks were steady.',date:day}});
const members=[OWNER_ACCOUNT_ID,PRODUCTION_OWNER_ACCOUNT_ID];
async function database(t){
 const boot=new PGlite();await boot.exec('CREATE DATABASE resolute');const data=await boot.dumpDataDir();await boot.close();
 const db=new PGlite({database:'resolute',loadDataDir:data});t.after(()=>db.close());
 for(const f of ['001_entitlements.sql','002_plans.sql','003_plan_answers_fx.sql','004_notification_settings.sql','009_risk.sql','014_payments_live.sql'])await db.exec(sql(f));
 await db.exec('SET search_path = resolute');await db.exec(readFileSync(new URL('../scripts/resolute/thermometer-schema.sql',import.meta.url),'utf8'));await db.exec('SET search_path = DEFAULT');
 await db.exec(sql('027_today_plans.sql'));
 await db.query('INSERT INTO resolute.resolute_thermometer_snapshots(session_date,snapshot) VALUES($1,$2::jsonb)',[SESSION,JSON.stringify(snapshot)]);
 await db.query("INSERT INTO resolute.risk_days(day,state,articles) VALUES('2026-12-11','ready',$1::jsonb)",[JSON.stringify([article('2026-12-11','f')])]);
 const {answers,fx,...rest}=createReviewSamplePlan();
 for(const id of members)await db.query("INSERT INTO resolute.plans(clerk_user_id,revision,plan,created_at,updated_at) VALUES($1,1,$2::jsonb,'2026-11-21T03:00:00Z','2026-11-21T03:00:00Z')",[id,JSON.stringify({...rest,answers,fx})]);
 return db;
}
const storedPlan=(source='fixed')=>({date:SESSION,source,direction:'down',headline:{ja:'前の見出し',en:'Old headline'},body:{ja:['前の版の行です。','二行目です。'],en:['Line from the older edition.','Second line.']},checks:[],estimate:null});
const store=(db,id,createdAt)=>db.query('INSERT INTO resolute.today_plans(clerk_user_id,market_date,source,plan,created_at) VALUES($1,$2,$3,$4::jsonb,$5)',[id,SESSION,'fixed',JSON.stringify(storedPlan()),createdAt]);
const rowOf=async(db,id)=>(await db.query('SELECT source,plan,created_at FROM resolute.today_plans WHERE clerk_user_id=$1 AND market_date=$2',[id,SESSION])).rows[0];
const run=(db,now,calls)=>runTodayPlanJob({pool:db,now,model:async input=>{calls.push(input);return {output:{headline:{ja:'x',en:'x'},
 body:{ja:['今日は自分のルールを確かめる日です。','決めたとおりに確かめます。'],en:['Today is a day to check your own rules.','Check them as you decided.']},checks:[]},usage:null};},
 bars:async()=>[],source:'live',log:()=>{}});

test('edition start: the edition day at 08:00 JST; none without an edition or without stories',()=>{
 const one=[{}];
 assert.equal(shockEditionStart({state:'ready',articles:one},MONDAY),'2026-12-13T23:00:00.000Z');
 assert.equal(shockEditionStart({state:'previous',edition:'2026-12-11',articles:one},MONDAY),'2026-12-10T23:00:00.000Z');
 assert.equal(shockEditionStart({state:'unavailable',articles:[]},MONDAY),null);
 assert.equal(shockEditionStart({state:'ready',articles:[]},MONDAY),null);
});

test('Monday edition whose stories are not rated yet (stars null): members do not see them, so neither does the plan (previous edition kept)',async t=>{
 const db=await database(t);
 await db.query("INSERT INTO resolute.risk_days(day,state,articles,updated_at) VALUES('2026-12-14','ready',$1::jsonb,'2026-12-13T23:22:00Z')",[JSON.stringify([article('2026-12-14','e',null),article('2026-12-14','d',null)])]);
 for(const id of members)await store(db,id,'2026-12-11T23:40:00Z');
 const calls=[],report=await run(db,MONDAY,calls);
 // The home card's feed (risk-store.mjs dayFeed) keeps rated stories only and shows Friday's edition: the plan reads the same.
 assert.equal(report.shock,'previous');assert.equal(report.rebuilt,0);assert.equal(report.existing,2);assert.equal(calls.length,0);
});

test('today\'s edition changed after the plan (an owner edit, a hidden story): the plan is built again from the edition members see',async t=>{
 const db=await database(t);
 await db.query("INSERT INTO resolute.risk_days(day,state,articles,updated_at) VALUES('2026-12-14','ready',$1::jsonb,'2026-12-13T23:22:00Z')",[JSON.stringify([article('2026-12-14','e'),article('2026-12-14','d',3)])]);
 for(const id of members)await store(db,id,'2026-12-14T00:03:00Z'); // built from the 08:20 edition, both stories
 const first=[],kept=await run(db,new Date('2026-12-14T00:30:00Z'),first);
 assert.equal(kept.existing,2);assert.equal(first.length,0);
 // A story hidden at 01:00Z: the next run builds the plan again without it.
 await db.query("INSERT INTO resolute.risk_hidden(article_id,hidden_at) VALUES($1,'2026-12-14T01:00:00Z')",['d'.repeat(64)]);
 const calls=[],report=await run(db,new Date('2026-12-14T01:30:00Z'),calls);
 assert.equal(report.rebuilt,2);assert.equal(calls.length,2);assert.equal(calls[0].shockGauge.items.length,1);
 // An owner edit of the edition (updated_at) counts the same way; a run after it keeps the new plan.
 await db.query("UPDATE resolute.risk_days SET updated_at='2026-12-14T02:00:00Z' WHERE day='2026-12-14'");
 const edit=[],r2=await run(db,new Date('2026-12-14T02:10:00Z'),edit);assert.equal(r2.rebuilt,2);
 const after=[],r3=await run(db,new Date('2026-12-14T02:20:00Z'),after);assert.equal(r3.existing,2);assert.equal(after.length,0);
});

test('Monday 08:20 edition: a plan built Saturday from the older edition is rebuilt the same way and replaces it',async t=>{
 const db=await database(t);
 await db.query("INSERT INTO resolute.risk_days(day,state,articles) VALUES('2026-12-14','ready',$1::jsonb)",[JSON.stringify([article('2026-12-14','e')])]);
 for(const id of members)await store(db,id,'2026-12-11T23:40:00Z'); // Sat 08:40 JST, Friday's edition
 const calls=[],report=await run(db,MONDAY,calls);
 assert.equal(report.state,'done');assert.equal(report.session,SESSION);assert.equal(report.shock,'ready');
 assert.equal(report.rebuilt,2);assert.equal(report.ai,2);assert.equal(report.existing,0);assert.equal(report.errors,0);
 assert.equal(calls.length,2);assert.equal(calls[0].shockGauge.items.length,1);
 for(const id of members){const row=await rowOf(db,id);assert.equal(row.source,'ai');assert.equal(row.plan.date,SESSION);assert.notEqual(row.plan.headline.ja,'前の見出し');}
 // The rebuilt plan is from the current edition: a second run keeps it.
 const again=[],second=await run(db,MONDAY,again);
 assert.equal(again.length,0);assert.equal(second.existing,2);assert.equal(second.rebuilt,0);
 assert.equal((await db.query('SELECT count(*)::int AS n FROM resolute.today_plans')).rows[0].n,2);
});

test('same edition: a plan built after the current edition began is kept (no model call)',async t=>{
 const db=await database(t);
 // No edition for Mon 12/14 yet: the plan reads Friday's (previous); Saturday's plan was built from it.
 for(const id of members)await store(db,id,'2026-12-11T23:40:00Z');
 const calls=[],report=await run(db,MONDAY,calls);
 assert.equal(report.shock,'previous');assert.equal(report.existing,2);assert.equal(report.rebuilt,0);assert.equal(calls.length,0);
 for(const id of members)assert.equal((await rowOf(db,id)).plan.headline.ja,'前の見出し');
 // Monday's edition is out and the plan was already built from it (after 08:00 JST Monday): kept.
 await db.query("INSERT INTO resolute.risk_days(day,state,articles,updated_at) VALUES('2026-12-14','ready',$1::jsonb,'2026-12-13T23:22:00Z')",[JSON.stringify([article('2026-12-14','e')])]);
 await db.query("UPDATE resolute.today_plans SET created_at='2026-12-13T23:40:00Z'");
 const later=[],kept=await run(db,new Date('2026-12-14T01:00:00Z'),later);
 assert.equal(kept.shock,'ready');assert.equal(kept.existing,2);assert.equal(kept.rebuilt,0);assert.equal(later.length,0);
});
