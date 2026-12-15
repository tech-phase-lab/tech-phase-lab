import test from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import {PGlite} from '@electric-sql/pglite';
import {TODAY_TASK_IDS,todayDayTaskIds} from '../lib/resolute/today-tasks.ts';
import {TODAY_OUTPUT_SCHEMA} from '../lib/resolute/today-plan-validate.ts';
import {runTodayPlanJob,pickTasks,taskReasons,TODAY_INSTRUCTIONS} from '../services/resolute-api/today-plan-job.mjs';
import {createReviewSamplePlan} from '../lib/resolute/review-sample.ts';
import {OWNER_ACCOUNT_ID,PRODUCTION_OWNER_ACCOUNT_ID} from '../lib/membership/entitlements.ts';

// Owner, Dec 15 「今日やること 何も変わってないけど？」 and 「被らないことを意識するんじゃなくて、その日の適切なやることを選定するのに
// フォーカスしてほしい」: the prompt made the day's usual rows (dayTasks, listed first) the default, so a 「むやみに動かない」 day
// always got story / wait / down-page. The model now judges from the day's facts, with the candidates in no preferred order.

test('the prompt chooses what fits the day from the facts, with no default rows and no avoid-list',()=>{
 assert.doesNotMatch(TODAY_INSTRUCTIONS,/dayTasks|usual rows/);
 assert.doesNotMatch(TODAY_INSTRUCTIONS,/recentTasks|same set/);
 assert.match(TODAY_INSTRUCTIONS,/most appropriate for this member today/);
 assert.match(TODAY_INSTRUCTIONS,/taskSituation/);
 assert.match(TODAY_INSTRUCTIONS,/one-line reason/);
 const item=TODAY_OUTPUT_SCHEMA.properties.tasks.items;
 assert.deepEqual(item.required,['id','reason']);assert.equal(item.additionalProperties,false);
});

test('pickTasks reads {id, reason} (and bare ids); taskReasons masks digits and bounds the length',()=>{
 const ids=['story','wait','reserve'];
 assert.deepEqual(pickTasks([{id:'reserve',reason:'a'},{id:'nope',reason:'b'},{id:'story',reason:'c'},'wait',{id:'reserve',reason:'d'}],ids),['reserve','story','wait']);
 const r=taskReasons([{id:'reserve',reason:'NVDA fell 3.9% from 120 USD\n and 6か月'},'wait'],['reserve','wait']);
 assert.deepEqual(r,[{id:'reserve',reason:'NVDA fell #.#% from ### USD and #か月'},{id:'wait',reason:null}]);
 assert.ok(taskReasons([{id:'story',reason:'x'.repeat(500)}],['story'])[0].reason.length<=100);
});

const sql=name=>readFileSync(new URL('../db/resolute/'+name,import.meta.url),'utf8');
const SESSION='2026-12-11';
const reading=index=>({status:'ready',version:'daily-close-v1',index,asOf:SESSION,referenceFrom:'2016-12-11',observations:2500,score:50,band:2,drawdownPercent:-1,deviationPercent:5,drawdownPercentile:50,deviationPercentile:50});

test('job: candidates in the card\'s fixed order (not the day\'s rows first), the situation given, the model\'s choice stored and logged by id (owner accounts)',async t=>{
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
 for(const id of owners)await db.query("INSERT INTO resolute.plans(clerk_user_id,revision,plan,created_at,updated_at) VALUES($1,1,$2::jsonb,'2026-11-21T03:00:00Z','2026-11-21T03:00:00Z')",[id,JSON.stringify({...rest,answers,fx})]);
 const inputs=[],logs=[];
 // The model picks rows outside the still day's usual ones.
 const model=async input=>{inputs.push(input);const ids=input.taskCandidates.map(c=>c.id),other=ids.filter(id=>!todayDayTaskIds('still').includes(id));
  return {output:{headline:{ja:'x',en:'x'},body:{ja:['今日は自分のルールを確かめる日です。','決めたとおりに確かめます。'],en:['Today is a day to check your own rules.','Check them as you decided.']},checks:[],
   tasks:[{id:other[0],reason:'cash cushion 6 months matters on a ★3 day'},{id:ids[0],reason:'top story'}]},usage:null};};
 const report=await runTodayPlanJob({pool:db,now:new Date('2026-12-13T23:40:00Z'),model,bars:async()=>[],source:'live',log:l=>logs.push(l)});
 assert.equal(report.ai,2);
 const ids=inputs[0].taskCandidates.map(c=>c.id);
 assert.deepEqual(ids,TODAY_TASK_IDS.filter(id=>ids.includes(id)),'fixed id order, no day-first ordering');
 assert.ok(ids.some(id=>!todayDayTaskIds('still').includes(id)));
 assert.equal(inputs[0].dayTasks,undefined);assert.equal(inputs[0].recentTasks,undefined);
 const s=inputs[0].taskSituation;
 assert.equal(s.topStoryStars,3);assert.equal(typeof s.monthlyBudgetSet,'boolean');assert.ok(Array.isArray(s.buyLinesReached));
 assert.ok('exitLinePct' in s&&'cashCushionMonths' in s&&'perStockCapPct' in s);
 const other=ids.filter(id=>!todayDayTaskIds('still').includes(id));
 for(const id of owners){
  const row=(await db.query('SELECT plan FROM resolute.today_plans WHERE clerk_user_id=$1',[id])).rows[0];
  assert.deepEqual(row.plan.tasks,[...new Set([other[0],ids[0]])]);
 }
 const lines=logs.filter(l=>l.event==='RESOLUTE_TODAY_PLAN_TASKS');
 assert.equal(lines.length,2);
 for(const l of lines){assert.deepEqual(l.tasks,[...new Set([other[0],ids[0]])]);assert.equal(l.reasons[0].reason,'cash cushion # months matters on a ★# day');
  assert.ok(!owners.some(o=>JSON.stringify(l).includes(o)));}
});
