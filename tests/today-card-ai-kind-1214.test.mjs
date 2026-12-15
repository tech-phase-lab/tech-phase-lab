import test from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import {PGlite} from '@electric-sql/pglite';
import {todayView,todayViewWithAi,taskFits,TODAY_HEADLINES} from '../lib/resolute/today-tasks.ts';
import {runTodayPlanJob,withReached} from '../services/resolute-api/today-plan-job.mjs';
import {createReviewSamplePlan} from '../lib/resolute/review-sample.ts';
import {OWNER_ACCOUNT_ID,PRODUCTION_OWNER_ACCOUNT_ID} from '../lib/membership/entitlements.ts';

// Owner, Dec 14: the card picked its day from live prices and the AI plan (built from the session's closes) another, so the AI line
// was never shown. The AI plan's day is now the card's day; without a usable AI plan the card decides as before.
const rules={currency:'JPY',buyLines:[{dropPct:5,amount:50000},{dropPct:10,amount:100000}],stopLossPct:20,reserveMonths:6,perStockCapPct:25,budgetSet:true};
// The card's own data: a ★3 story, NVDA −3% at the live price (not at the −5% line): 「むやみに動かない」.
const input={date:'2026-12-11',news:[{stars:3,changePercent:null}],thermometer:null,lines:{buyDropPct:5,stopLossPct:20,surgeCapPct:30},
 stocks:[{symbol:'NVDA',fromReferencePct:-3}],estimate:null,rules,shares:null,topStory:{id:'a1',stars:3}};
const buyCheck={label:{ja:'買い増しライン −5%　NVDA',en:'Buy-more line −5% · NVDA'},rule:{ja:'基準からの位置',en:'Price vs. your reference'},today:{ja:'−5.2%',en:'−5.2%'},state:'reached'};
const ai=(headline,checks=[],line={ja:'NVDAが買い増しラインに届きました。',en:'NVDA reached your buy-more line.'})=>
 ({date:'2026-12-11',source:'ai',direction:'flat',headline,body:{ja:line.ja+'\n決めた金額を確かめます。',en:line.en+'\nCheck the amount you set.'},checks,estimate:null});

test('the AI plan\'s day is the card\'s day: headline, line and rows of that day; a buy-more day uses the stocks its checks reached',()=>{
 const fixed=todayView(input);assert.equal(fixed.kind,'still');
 const v=todayViewWithAi(input,ai(TODAY_HEADLINES.buy,[buyCheck]));
 assert.equal(v.kind,'buy');assert.deepEqual(v.headline,TODAY_HEADLINES.buy);assert.equal(v.source,'ai');
 assert.equal(v.line.ja,'NVDAが買い増しラインに届きました。');
 assert.deepEqual(v.tasks.map(t=>t.id),['buy','cap','hold-off']);
 assert.equal(v.tasks[0].text.ja,'NVDAを5万円買い増す');assert.equal(v.tasks[0].value.ja,'−5%に到達');
 // A day the card's data cannot show (a buy-more day with no stock past a line): the card's own day and words, as before.
 const none=todayViewWithAi(input,ai(TODAY_HEADLINES.buy,[]));assert.deepEqual(none,fixed);
 // Same day as the card: only the line changes, as before.
 const same=todayViewWithAi(input,ai(TODAY_HEADLINES.still,[],{ja:'★3のニュースでも、決めたラインはまだ先です。',en:'A ★3 story, and your lines are still ahead.'}));
 assert.equal(same.kind,'still');assert.equal(same.source,'ai');assert.deepEqual(same.tasks,fixed.tasks);
 // An ordinary day from the AI plan: its headline and line, and no rows.
 const usual=todayViewWithAi(input,ai(TODAY_HEADLINES.usual,[],{ja:'今日はルールどおりの、いつもの一日です。',en:'An ordinary day, by your rules.'}));
 assert.equal(usual.kind,'usual');assert.deepEqual(usual.tasks,[]);assert.equal(usual.source,'ai');
});

test('no AI plan, a stored fallback, an unknown headline or no fitting line: the card decides from its own data',()=>{
 const fixed=todayView(input);
 for(const bad of [null,undefined,{...ai(TODAY_HEADLINES.buy,[buyCheck]),source:'fixed'},ai({ja:'買い増しの日です',en:'Buy day'},[buyCheck]),
  {...ai(TODAY_HEADLINES.buy,[buyCheck]),body:{ja:'NVDAがライン（−5%）に届きました。\n金額（5万円）を確かめます。',en:'NVDA reached it.\nCheck it.'}}])assert.deepEqual(todayViewWithAi(input,bad),fixed);
 // An exit day with no exit line, a rated-story day with no rated story: not shown.
 assert.deepEqual(todayViewWithAi({...input,lines:{...input.lines,stopLossPct:null}},ai(TODAY_HEADLINES.exit)),todayView({...input,lines:{...input.lines,stopLossPct:null}}));
 const quiet={...input,news:[],topStory:null};
 assert.deepEqual(todayViewWithAi(quiet,ai(TODAY_HEADLINES.still)),todayView(quiet));
});

// The job logs the day's headline as a code only, for the owner accounts too.
const sql=name=>readFileSync(new URL('../db/resolute/'+name,import.meta.url),'utf8');
const SESSION='2026-12-11';
const reading=index=>({status:'ready',version:'daily-close-v1',index,asOf:SESSION,referenceFrom:'2016-12-11',observations:2500,score:50,band:2,drawdownPercent:-1,deviationPercent:5,drawdownPercentile:50,deviationPercentile:50});
test('job: the day\'s headline is logged as its code (owner accounts included), never its words',async t=>{
 const boot=new PGlite();await boot.exec('CREATE DATABASE resolute');const data=await boot.dumpDataDir();await boot.close();
 const db=new PGlite({database:'resolute',loadDataDir:data});t.after(()=>db.close());
 for(const f of ['001_entitlements.sql','002_plans.sql','003_plan_answers_fx.sql','004_notification_settings.sql','009_risk.sql','014_payments_live.sql'])await db.exec(sql(f));
 await db.exec('SET search_path = resolute');await db.exec(readFileSync(new URL('../scripts/resolute/thermometer-schema.sql',import.meta.url),'utf8'));await db.exec('SET search_path = DEFAULT');
 await db.exec(sql('027_today_plans.sql'));
 await db.query('INSERT INTO resolute.resolute_thermometer_snapshots(session_date,snapshot) VALUES($1,$2::jsonb)',[SESSION,JSON.stringify({asOf:SESSION,nas100:reading('nas100'),sox:reading('sox'),vix:{status:'unavailable',reason:'provider-error'},moves:{},shock:{}})]);
 const {answers,fx,...rest}=createReviewSamplePlan();
 for(const id of [OWNER_ACCOUNT_ID,PRODUCTION_OWNER_ACCOUNT_ID])await db.query("INSERT INTO resolute.plans(clerk_user_id,revision,plan,created_at,updated_at) VALUES($1,1,$2::jsonb,'2026-11-21T03:00:00Z','2026-11-21T03:00:00Z')",[id,JSON.stringify({...rest,answers,fx})]);
 const lines=[];
 const report=await runTodayPlanJob({pool:db,now:new Date('2026-12-13T23:40:00Z'),model:null,bars:async()=>[],source:'live',log:l=>lines.push(l)});
 assert.equal(report.state,'done');assert.equal(report.notEntitled,0);assert.equal(report.fixed,2);
 assert.deepEqual(report.kinds,{usual:2});
 assert.doesNotMatch(JSON.stringify({report,lines}),/いつも通りでいい|Business as usual|user_/);
});

test('the stored checks always carry the reached lines (the model may leave one out), so the card can build a buy-more day',()=>{
 const fact={id:'buy:NVDA',...buyCheck},ok={id:'tolerance',label:{ja:'許容できる下落 −30%',en:'Loss limit −30%'},rule:{ja:'いまの投資額の増減',en:'Change in your investments'},today:{ja:'+1.3%',en:'+1.3%'},state:'ok'};
 const strip=c=>({label:c.label,rule:c.rule,today:c.today,state:c.state});
 const checks=withReached([strip(ok)],[fact,ok]);
 assert.deepEqual(checks,[buyCheck,strip(ok)]);
 assert.deepEqual(withReached([buyCheck],[fact]),[buyCheck],'not twice');
 const v=todayViewWithAi(input,ai(TODAY_HEADLINES.buy,checks));assert.equal(v.kind,'buy');assert.equal(v.source,'ai');
});

test('the rows read the card\'s own data first: a still day keeps its wait row, with an AI plan of the same day or another',()=>{
 const card={...input,stocks:[{symbol:'NVDA',fromReferencePct:6.2}]};
 const fixed=todayView(card);assert.equal(fixed.kind,'still');
 const rows=v=>v.tasks.map(t=>t.text.ja);
 assert.deepEqual(rows(fixed),['★3のニュースを読む','NVDAは−5%まで待つ','下落した日のページを開く']);
 const same=todayViewWithAi(card,ai(TODAY_HEADLINES.still,[],{ja:'★3のニュースでも、決めたラインはまだ先です。',en:'A ★3 story, and your lines are still ahead.'}));
 assert.equal(same.source,'ai');assert.deepEqual(same.tasks,fixed.tasks);assert.equal(same.tasks[1].value.ja,fixed.tasks[1].value.ja);
 // A plan's check for a stock the card already has a price for does not replace the card's price.
 const other=todayViewWithAi({...card,news:[{stars:3,changePercent:-1}]},ai(TODAY_HEADLINES.still,[{...buyCheck,state:'ok'}],{ja:'★3のニュースでも、決めたラインはまだ先です。',en:'A ★3 story, and your lines are still ahead.'}));
 assert.deepEqual(rows(other),['★3のニュースを読む','NVDAは−5%まで待つ','下落した日のページを開く']);
 // A buy-more day the card's prices do not show: the plan's reached stock, the card's price kept for the other rows.
 const buy=todayViewWithAi(card,ai(TODAY_HEADLINES.buy,[buyCheck]));
 assert.equal(buy.kind,'buy');assert.equal(buy.tasks[0].text.ja,'NVDAを5万円買い増す');
});

// Owner, Dec 14: the three rows are chosen each day by the job among the card's own action rows (by id); the card builds them.
const stillCard={...input,stocks:[{symbol:'NVDA',fromReferencePct:6.2}],estimate:{allowedDropPct:30,estimatedChangePct:1.3,remainingPct:31.3}};
const stillLine={ja:'★3のニュースでも、決めたラインはまだ先です。',en:'A ★3 story, and your lines are still ahead.'};
const rowsOf=v=>v.tasks.map(t=>[t.id,t.text.ja,t.value?.ja??(t.href||t.list?'›':'')]);
test('chosen rows: built from the card\'s data in the job\'s order; another day\'s choice gives other rows',()=>{
 const monday=todayViewWithAi(stillCard,{...ai(TODAY_HEADLINES.still,[],stillLine),tasks:['wait','reserve','hold-off']});
 assert.deepEqual(rowsOf(monday),[['wait','NVDAは−5%まで待つ','あと10.5%'],['reserve','生活費には手を付けない','6か月分'],['hold-off','買わない条件を確かめる','›']]);
 const tuesday=todayViewWithAi(stillCard,{...ai(TODAY_HEADLINES.still,[],stillLine),tasks:['story','cap','down-page']});
 assert.deepEqual(rowsOf(tuesday).map(r=>r[0]),['story','cap','down-page']);
 assert.equal(tuesday.tasks[0].href,'/resolute/news?story=a1');
 for(const t of [...monday.tasks,...tuesday.tasks])assert.equal(taskFits(t.text,t.value,!!t.href||!!t.list),true);
});
test('chosen rows: an unknown id or a row without material is skipped and the day\'s own rows fill the rest; no plan: the fixed rows',()=>{
 const fixed=todayView(stillCard);
 assert.deepEqual(rowsOf(fixed).map(r=>r[0]),['story','wait','down-page']);
 const v=todayViewWithAi(stillCard,{...ai(TODAY_HEADLINES.still,[],stillLine),tasks:['buy-now','ratio','reserve']});
 assert.deepEqual(rowsOf(v).map(r=>r[0]),['reserve','story','wait']);
 const none=todayViewWithAi(stillCard,{...ai(TODAY_HEADLINES.still,[],stillLine),tasks:['ratio','budget-x']});
 assert.deepEqual(none.tasks,fixed.tasks);
 assert.deepEqual(todayViewWithAi(stillCard,null),fixed);
 // A stored fallback (not AI words) never chooses rows.
 assert.deepEqual(todayViewWithAi(stillCard,{...ai(TODAY_HEADLINES.still,[],stillLine),source:'fixed',tasks:['reserve']}),fixed);
});
test('job: the model chooses the rows by id among the card\'s candidates (owner accounts); unknown ids are dropped',async t=>{
 const boot=new PGlite();await boot.exec('CREATE DATABASE resolute');const data=await boot.dumpDataDir();await boot.close();
 const db=new PGlite({database:'resolute',loadDataDir:data});t.after(()=>db.close());
 for(const f of ['001_entitlements.sql','002_plans.sql','003_plan_answers_fx.sql','004_notification_settings.sql','009_risk.sql','014_payments_live.sql'])await db.exec(sql(f));
 await db.exec('SET search_path = resolute');await db.exec(readFileSync(new URL('../scripts/resolute/thermometer-schema.sql',import.meta.url),'utf8'));await db.exec('SET search_path = DEFAULT');
 await db.exec(sql('027_today_plans.sql'));
 await db.query('INSERT INTO resolute.resolute_thermometer_snapshots(session_date,snapshot) VALUES($1,$2::jsonb)',[SESSION,JSON.stringify({asOf:SESSION,nas100:reading('nas100'),sox:reading('sox'),vix:{status:'unavailable',reason:'provider-error'},moves:{},shock:{}})]);
 const {answers,fx,...rest}=createReviewSamplePlan();
 // Monday's edition with a ★3 story: a 「むやみに動かない」 day, whose rows are candidates.
 const story={id:'e'.repeat(64),url:'https://example.com/1214',publishedAt:'2026-12-14T00:00:00Z',stars:3,quoteId:null,
  market:{index:'sox',session:SESSION,reading:{from:'2026-12-10',nas100:{changePercent:-0.4,multiple:0.5,same:60,total:100},sox:{changePercent:-0.9,multiple:0.6,same:30,total:40},fearChange:1}},
  pick:{source:'auto'},ja:{title:'半導体株が小動き',source:'Example',content:'半導体株は小動きでした。',date:'2026-12-14'},en:{title:'Chip stocks steady',source:'Example',content:'Chip stocks were steady.',date:'2026-12-14'}};
 await db.query("INSERT INTO resolute.risk_days(day,state,articles,updated_at) VALUES('2026-12-14','ready',$1::jsonb,'2026-12-13T23:22:00Z')",[JSON.stringify([story])]);
 const owners=[OWNER_ACCOUNT_ID,PRODUCTION_OWNER_ACCOUNT_ID];
 for(const id of owners)await db.query("INSERT INTO resolute.plans(clerk_user_id,revision,plan,created_at,updated_at) VALUES($1,1,$2::jsonb,'2026-11-21T03:00:00Z','2026-11-21T03:00:00Z')",[id,JSON.stringify({...rest,answers,fx})]);
 const inputs=[];
 const model=async input=>{inputs.push(input);const ids=input.taskCandidates.map(c=>c.id);
  return {output:{headline:{ja:'x',en:'x'},body:{ja:['今日は自分のルールを確かめる日です。','決めたとおりに確かめます。'],en:['Today is a day to check your own rules.','Check them as you decided.']},checks:[],
   tasks:['not-a-row',ids.at(-1),ids[0],ids.at(-1)]},usage:null};};
 const report=await runTodayPlanJob({pool:db,now:new Date('2026-12-13T23:40:00Z'),model,bars:async()=>[],source:'live',log:()=>{}});
 assert.equal(report.ai,2);assert.equal(report.notEntitled,0);assert.equal(inputs.length,2);
 const candidates=inputs[0].taskCandidates.map(c=>c.id);
 assert.ok(candidates.length>=1);assert.equal(inputs[0].dayTasks,undefined);assert.equal(typeof inputs[0].taskSituation,"object");
 for(const id of owners){
  const row=(await db.query('SELECT plan FROM resolute.today_plans WHERE clerk_user_id=$1',[id])).rows[0];
  const expected=[...new Set([candidates.at(-1),candidates[0]])];
  assert.deepEqual(row.plan.tasks,expected);
 }
});
