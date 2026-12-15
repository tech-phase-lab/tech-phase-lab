import test from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import {PGlite} from '@electric-sql/pglite';
import {TODAY_HEADLINES,todayDayTaskIds} from '../lib/resolute/today-tasks.ts';
import {runTodayPlanJob,varyTasks,shownTasks,TODAY_INSTRUCTIONS} from '../services/resolute-api/today-plan-job.mjs';
import {createReviewSamplePlan} from '../lib/resolute/review-sample.ts';
import {OWNER_ACCOUNT_ID,PRODUCTION_OWNER_ACCOUNT_ID} from '../lib/membership/entitlements.ts';

// Owner, Dec 15 「今日やること 何も変わってないけど？」: on a 「むやみに動かない」 day the model chose the day's usual rows
// (story, wait, down-page), the same three the card showed the day before without an AI choice.
const still=[...todayDayTaskIds('still')];

test('varyTasks: the same rows as the last day get one new row (the last one, or an added one); anything else is kept',()=>{
 const ids=['story','wait','down-page','exit-page','reserve','hold-off','up-page'];
 assert.deepEqual(varyTasks(['story','wait','down-page'],{candidateIds:ids,day:still,recent:still}),['story','wait','exit-page']);
 // Same set in another order: still the same card.
 assert.deepEqual(varyTasks(['down-page','story','wait'],{candidateIds:ids,day:still,recent:still}),['down-page','story','exit-page']);
 // Nothing chosen: the card would show the day's rows, the same as yesterday.
 assert.deepEqual(varyTasks([],{candidateIds:ids,day:still,recent:still}),['story','wait','exit-page']);
 // One row chosen and the day's rows fill the rest: the same set → changed.
 assert.deepEqual(varyTasks(['wait'],{candidateIds:ids,day:still,recent:still}),['wait','story','exit-page']);
 // Two rows only (no price for the wait row): a third, new row is added.
 assert.deepEqual(varyTasks(['story','down-page'],{candidateIds:['story','down-page','exit-page'],day:['story','down-page'],recent:still}),['story','down-page','exit-page']);
 // A different set, no last day, or no other candidate: as chosen.
 assert.deepEqual(varyTasks(['story','reserve','wait'],{candidateIds:ids,day:still,recent:still}),['story','reserve','wait']);
 assert.deepEqual(varyTasks(['story','wait','down-page'],{candidateIds:ids,day:still,recent:[]}),['story','wait','down-page']);
 assert.deepEqual(varyTasks(['story','wait','down-page'],{candidateIds:still,day:still,recent:still}),['story','wait','down-page']);
});

test('shownTasks: a stored plan\'s chosen rows, else its day\'s own rows by headline',()=>{
 assert.deepEqual(shownTasks({headline:TODAY_HEADLINES.still,tasks:['wait','reserve']}),['wait','reserve']);
 assert.deepEqual(shownTasks({headline:TODAY_HEADLINES.still}),still);
 assert.deepEqual(shownTasks({headline:{ja:'?',en:'?'}}),[]);
 assert.deepEqual(shownTasks(null),[]);
});

test('the prompt no longer makes the day\'s usual rows the default and forbids repeating the last day\'s rows',()=>{
 assert.match(TODAY_INSTRUCTIONS,/recentTasks/);
 assert.match(TODAY_INSTRUCTIONS,/never choose the same set again/);
 assert.doesNotMatch(TODAY_INSTRUCTIONS,/dayTasks are its usual rows/);
});

const sql=name=>readFileSync(new URL('../db/resolute/'+name,import.meta.url),'utf8');
const SESSION='2026-12-11';
const reading=index=>({status:'ready',version:'daily-close-v1',index,asOf:SESSION,referenceFrom:'2016-12-11',observations:2500,score:50,band:2,drawdownPercent:-1,deviationPercent:5,drawdownPercentile:50,deviationPercentile:50});

test('job: yesterday\'s card rows reach the model, a repeat of them is changed, and the chosen ids are logged (owner accounts)',async t=>{
 const boot=new PGlite();await boot.exec('CREATE DATABASE resolute');const data=await boot.dumpDataDir();await boot.close();
 const db=new PGlite({database:'resolute',loadDataDir:data});t.after(()=>db.close());
 for(const f of ['001_entitlements.sql','002_plans.sql','003_plan_answers_fx.sql','004_notification_settings.sql','009_risk.sql','014_payments_live.sql'])await db.exec(sql(f));
 await db.exec('SET search_path = resolute');await db.exec(readFileSync(new URL('../scripts/resolute/thermometer-schema.sql',import.meta.url),'utf8'));await db.exec('SET search_path = DEFAULT');
 await db.exec(sql('027_today_plans.sql'));
 await db.query('INSERT INTO resolute.resolute_thermometer_snapshots(session_date,snapshot) VALUES($1,$2::jsonb)',[SESSION,JSON.stringify({asOf:SESSION,nas100:reading('nas100'),sox:reading('sox'),vix:{status:'unavailable',reason:'provider-error'},moves:{},shock:{}})]);
 const {answers,fx,...rest}=createReviewSamplePlan();
 const story={id:'e'.repeat(64),url:'https://example.com/1214',publishedAt:'2026-12-14T00:00:00Z',stars:3,quoteId:null,
  market:{index:'sox',session:SESSION,reading:{from:'2026-12-10',nas100:{changePercent:-0.4,multiple:0.5,same:60,total:100},sox:{changePercent:-0.9,multiple:0.6,same:30,total:40},fearChange:1}},
  pick:{source:'auto'},ja:{title:'半導体株が小動き',source:'Example',content:'半導体株は小動きでした。',date:'2026-12-14'},en:{title:'Chip stocks steady',source:'Example',content:'Chip stocks were steady.',date:'2026-12-14'}};
 await db.query("INSERT INTO resolute.risk_days(day,state,articles,updated_at) VALUES('2026-12-14','ready',$1::jsonb,'2026-12-13T23:22:00Z')",[JSON.stringify([story])]);
 const owners=[OWNER_ACCOUNT_ID,PRODUCTION_OWNER_ACCOUNT_ID];
 for(const id of owners){
  await db.query("INSERT INTO resolute.plans(clerk_user_id,revision,plan,created_at,updated_at) VALUES($1,1,$2::jsonb,'2026-11-21T03:00:00Z','2026-11-21T03:00:00Z')",[id,JSON.stringify({...rest,answers,fx})]);
  // The last day's plan: a 「むやみに動かない」 day stored before the job chose rows (the card showed the day's own rows).
  await db.query("INSERT INTO resolute.today_plans(clerk_user_id,market_date,source,plan,created_at) VALUES($1,'2026-12-10','ai',$2::jsonb,'2026-12-10T23:43:00Z')",
   [id,JSON.stringify({date:'2026-12-10',source:'ai',direction:'flat',headline:TODAY_HEADLINES.still,body:{ja:'昨日の一行です。',en:'Yesterday.'},checks:[],estimate:null})]);
 }
 const inputs=[],logs=[];
 // The model copies the day's usual rows, as it did on Dec 15.
 const model=async input=>{inputs.push(input);
  return {output:{headline:{ja:'x',en:'x'},body:{ja:['今日は自分のルールを確かめる日です。','決めたとおりに確かめます。'],en:['Today is a day to check your own rules.','Check them as you decided.']},checks:[],
   tasks:[...input.dayTasks]},usage:null};};
 const report=await runTodayPlanJob({pool:db,now:new Date('2026-12-13T23:40:00Z'),model,bars:async()=>[],source:'live',log:l=>logs.push(l)});
 assert.equal(report.ai,2);assert.equal(report.kinds.still,2);
 const day=inputs[0].dayTasks,candidates=inputs[0].taskCandidates.map(c=>c.id);
 assert.deepEqual(inputs[0].recentTasks,still);
 assert.ok(candidates.some(id=>!still.includes(id)),'the still day has other candidates');
 for(const id of owners){
  const row=(await db.query("SELECT plan FROM resolute.today_plans WHERE clerk_user_id=$1 AND market_date='2026-12-11'",[id])).rows[0];
  assert.equal(row.plan.tasks.length,Math.min(3,candidates.length));
  assert.ok(row.plan.tasks.some(x=>!still.includes(x)),'at least one row differs from yesterday');
  // The day's first rows stay first; the new row comes in after them.
  assert.equal(row.plan.tasks[0],day[0]);
 }
 const lines=logs.filter(l=>l.event==='RESOLUTE_TODAY_PLAN_TASKS');
 assert.equal(lines.length,2);
 for(const l of lines){assert.equal(l.kind,'still');assert.deepEqual(l.recent,still);assert.equal(typeof l.member,'string');assert.ok(!owners.some(o=>JSON.stringify(l).includes(o)));}
});
