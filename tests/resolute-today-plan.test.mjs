// Owner, Nov 25 (resolute-pc-morning-thermo-1125 §1): the home 今日やること card. Never a down-day rule on an up day; the fixed
// sentences follow the shared contract (TODAY-CONTRACT) until the AI plan exists.
import test from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import {fixedTodayPlan,todayDirection} from '../lib/resolute/today-plan.ts';
import {summaryIssues} from '../lib/resolute/risk-copy-check.ts';

const base={date:'2026-11-24',news:[],thermometer:null,lines:{buyDropPct:10,stopLossPct:30,surgeCapPct:50},stocks:[]};
const up5={stars:5,changePercent:14.7},down3={stars:3,changePercent:-4.5};

test('direction comes from the top-rated story\'s own index',()=>{
 assert.deepEqual(todayDirection([]),{stars:null,direction:'flat'});
 assert.deepEqual(todayDirection([{stars:3,changePercent:-2},up5]),{stars:5,direction:'up'});
 assert.deepEqual(todayDirection([{stars:null,changePercent:null},down3]),{stars:3,direction:'down'});
});

test('the fixed sentences, in the contract\'s order',()=>{
 assert.equal(fixedTodayPlan(base).headline.ja,'いつも通りでいい');
 assert.equal(fixedTodayPlan({...base,news:[{stars:2,changePercent:-1}]}).headline.ja,'いつも通りでいい');
 assert.equal(fixedTodayPlan({...base,news:[down3]}).headline.ja,'むやみに動かない');
 assert.equal(fixedTodayPlan({...base,news:[up5]}).headline.ja,'浮かれて買い足さない');
 assert.equal(fixedTodayPlan({...base,news:[up5],thermometer:{index:'sox',band:4,changePercent:14.7}}).headline.ja,'買いすぎに気をつける');
 assert.equal(fixedTodayPlan({...base,stocks:[{symbol:'MU',fromReferencePct:52}]}).headline.ja,'買いすぎに気をつける');
 assert.equal(fixedTodayPlan({...base,news:[up5],stocks:[{symbol:'NVDA',fromReferencePct:-12.3}]}).headline.ja,'決めていた買い増しの日');
 const exit=fixedTodayPlan({...base,news:[down3],stocks:[{symbol:'NVDA',fromReferencePct:-12.3}],estimate:{allowedDropPct:30,estimatedChangePct:-31,remainingPct:0}});
 assert.equal(exit.headline.ja,'決めたラインに届いた');assert.equal(exit.source,'fixed');
});

test('an up day never gets a down-day sentence, and the copy stays plain',()=>{
 for(const stars of [3,4,5]){
  const p=fixedTodayPlan({...base,news:[{stars,changePercent:6}]});
  assert.equal(p.direction,'up');assert.notEqual(p.headline.ja,'むやみに動かない');
  assert.doesNotMatch(p.body.ja,/手を止める|許容できる下落|損切り/);
 }
 for(const input of [base,{...base,news:[down3]},{...base,news:[up5]},{...base,lines:{buyDropPct:null,stopLossPct:null,surgeCapPct:null},news:[up5]}]){
  const p=fixedTodayPlan(input);
  assert.ok([...p.headline.ja].length<=12,p.headline.ja);
  const lines=p.body.ja.split('\n').length;assert.ok(lines>=2&&lines<=4,p.body.ja);
  assert.ok(!p.body.ja.includes('…')&&!p.body.en.includes('…'));
  assert.deepEqual(summaryIssues(p.headline,p.body),[]);
 }
});

test('checks: at most three, ✓ until a line is reached, numbers only from the input',()=>{
 const p=fixedTodayPlan({...base,news:[up5],thermometer:{index:'sox',band:4,changePercent:14.7},stocks:[{symbol:'MU',fromReferencePct:52},{symbol:'NVDA',fromReferencePct:-3}]});
 assert.equal(p.checks.length,3);
 assert.deepEqual(p.checks.map(c=>[c.label.ja,c.rule.ja,c.today.ja,c.state]),[
  ['相場の温度計　TP半導体40','熱い','+14.7%','reached'],
  ['上昇の目安 +50%　MU','基準からの位置','+52%','reached'],
  ['買い増しライン −10%　NVDA','基準からの位置\n線まであと7%','−3%','ok'],
 ]);
 // Row shape (owner, Nov 26 §3): the right side is the number alone; the bold lines say what it is and how far the line is.
 const e=fixedTodayPlan({...base,news:[down3],stocks:[{symbol:'NVDA',fromReferencePct:24.4}],estimate:{allowedDropPct:30,estimatedChangePct:-0.1,remainingPct:29.9}});
 assert.deepEqual(e.checks.map(c=>[c.label.ja,c.rule.ja,c.today.ja,c.label.en,c.rule.en,c.today.en]),[
  ['買い増しライン −10%　NVDA','基準からの位置\n線まであと34.4%','+24.4%','Buy-more line −10% · NVDA','Price vs. your reference\n34.4 pts to go','+24.4%'],
  ['許容できる下落 −30%','いまの投資額の増減\n線まであと29.9%','−0.1%','Loss limit −30%','Change in your investments\n29.9 pts to go','−0.1%'],
  ['上昇の目安 +50%　NVDA','基準からの位置\n線まであと25.6%','+24.4%','Up target +50% · NVDA','Price vs. your reference\n25.6 pts to go','+24.4%'],
 ]);
 assert.ok(e.checks.every(c=>!/推定|estimate/.test(c.label.ja+c.label.en+c.rule.ja+c.rule.en)));
 assert.deepEqual(fixedTodayPlan(base).checks,[],'no stocks and no gauge: no rows');
});

test('home: the 今日やること card replaces 「あなたのルール」; members without a plan get 「今すぐ作る」 (pack resolute-home-1206 §3)',()=>{
 const home=readFileSync(new URL('../app/resolute/home/screen.tsx',import.meta.url),'utf8');
 const card=readFileSync(new URL('../app/resolute/home/today-card.tsx',import.meta.url),'utf8');
 assert.ok(home.includes("<ShockGaugeTitle locale={locale} compact/>"));assert.ok(home.includes("{en?'Details →':'詳細 →'}"));
 assert.ok(!home.includes('あなたのルール')&&!home.includes('ルールを読み返す')&&!home.includes('shockRule'));
 assert.ok(home.includes('<TodayCard '));
 assert.ok(card.includes("<Link className={s.todayStartBtn} href=\"/resolute/diagnosis\">{en?'Start now':'今すぐ作る'}</Link>"));
 assert.ok(card.includes("{en?'Open your rulebook →':'一冊を開く →'}")&&card.includes("{en?'A moment to breathe':'今夜のひと息'}"));
 assert.ok(card.includes('todayViewWithAi('));
 const css=readFileSync(new URL('../app/resolute/home/reference.module.css',import.meta.url),'utf8');
 assert.doesNotMatch(css,/auto-phrase/); // pc-home-wrap-1204
 assert.doesNotMatch(css.slice(css.indexOf('.todayCard')),/#ffb454/,'no orange text in the card');
});

test('home first paint: drawn once, in its final order, when the feed and the member\'s lines are known (owner, Nov 25)',()=>{
 const home=readFileSync(new URL('../app/resolute/home/screen.tsx',import.meta.url),'utf8');
 const card=readFileSync(new URL('../app/resolute/home/today-card.tsx',import.meta.url),'utf8');
 // あなたへの影響 joins that first paint (owner, Dec 9: no line added after it).
 assert.match(home,/const impactReady=locked\|\|displaySample\|\|!available\|\|feed\.articles\.length===0\|\|impactMember!==undefined;/);
 assert.match(home,/const firstPaint=status!=='loading'&&\(locked\|\|!available\|\|\(member!==undefined&&impactReady\)\);/);
 assert.match(home,/if\(!firstPaint\)return <section className=\{ds\.loadingBrand\}/);
 assert.match(card,/Promise\.allSettled\(\[requestPlan\(undefined,c\.signal\),requestSettings\(undefined,c\.signal\),reviewing\?Promise\.resolve\(null\):requestTodayPlan\(c\.signal\)\]\)/,"the AI plan is asked together with the plan and settings: no second wait");
 assert.match(card,/recall<\{at:number;member:TodayMember\|null\}>\('today'\)/);assert.match(card,/TODAY_PRICE_WAIT_MS=2500/);
 assert.match(readFileSync(new URL('../lib/resolute/view-memory.ts',import.meta.url),'utf8'),/\| "today"(?: \| "thermometer")?;/);
 // The push service worker never answers page requests, so it cannot serve an old screen.
 assert.doesNotMatch(readFileSync(new URL('../public/research-sw.js',import.meta.url),'utf8'),/addEventListener\(["']fetch["']/);
});

test('coming back to a home kept open (overnight, back/forward cache): loader, then today\'s home, never yesterday\'s first',()=>{
 const fresh=readFileSync(new URL('../app/resolute/home/use-fresh-home.ts',import.meta.url),'utf8');
 const home=readFileSync(new URL('../app/resolute/home/screen.tsx',import.meta.url),'utf8');
 const risk=readFileSync(new URL('../app/resolute/features/use-risk.tsx',import.meta.url),'utf8');
 const card=readFileSync(new URL('../app/resolute/home/today-card.tsx',import.meta.url),'utf8');
 assert.match(fresh,/HOME_STALE_AFTER_MS=10\*60_000/);
 assert.match(fresh,/const redraw=\(\)=>\{setAside\('risk'\);forget\('today'\);router\.refresh\(\);setEpoch\(e=>e\+1\);\};/);
 assert.match(fresh,/if\(away\|\|today!==day\)/);assert.match(fresh,/if\(e\.persisted\)/);
 assert.match(home,/<Home key=\{epoch\} /);
 assert.match(risk,/f\.date===null\|\|f\.date===latestRiskDate\(\)/,'a feed kept from an earlier Shock Gauge day is not shown');
 assert.match(card,/Date\.now\(\)-kept\.at<HOME_STALE_AFTER_MS\?kept\.member:undefined/);
});

test('coming back to the home: a refresh that fails keeps the gauge and the Shock Gauge already shown (never 準備中)',()=>{
 const home=readFileSync(new URL('../app/resolute/home/screen.tsx',import.meta.url),'utf8');
 const risk=readFileSync(new URL('../app/resolute/features/use-risk.tsx',import.meta.url),'utf8');
 // router.refresh() may render without a snapshot (sign-in cookie still refreshing): the last snapshot stays.
 assert.match(home,/const \[kept,setKept\]=useState\(\(\)=>snapshot\?\?lastGood<ThermometerSnapshot>\('thermometer'\)\);if\(snapshot&&snapshot!==kept\)setKept\(snapshot\);/);
 assert.match(home,/useThermometerSnapshot\(snapshot\?\?kept\)/);
 // The feed set aside for the redraw is still the fallback when the reload fails.
 assert.match(risk,/const kept=reviewing\?null:lastGood<RiskFeed>\('risk'\);/);
});

test('back from 衝撃度チェッカー: the home keeps the gauge this tab saw, and asks again when it has none (never stuck at 準備中)',()=>{
 const home=readFileSync(new URL('../app/resolute/home/screen.tsx',import.meta.url),'utf8');
 const reload=readFileSync(new URL('../app/resolute/home/use-thermometer-reload.ts',import.meta.url),'utf8');
 // A new home (navigation from another RESOLUTE page) starts from the snapshot remembered for this sign-in.
 assert.match(home,/useEffect\(\(\)=>\{if\(snapshot\)remember\('thermometer',snapshot\);\},\[snapshot\]\);/);
 assert.match(home,/useThermometerReload\(snapshot,kept,identityReady\);/);
 // No snapshot (or an expired one): router.refresh() after sign-in has loaded, a limited number of times, never when signed out.
 assert.match(reload,/if\(!identityReady\|\|signedOut\|\|tries>=THERMOMETER_RELOAD_DELAYS_MS\.length\|\|!thermometerNeedsReload\(server,kept,Date\.now\(\)\)\)return;/);
 assert.match(reload,/setTries\(t=>t\+1\);router\.refresh\(\);/);
 assert.match(reload,/THERMOMETER_RELOAD_DELAYS_MS=\[400,2000,6000\]/);
});
