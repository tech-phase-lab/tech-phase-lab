// Owner pack resolute-home-1206: the home chart's axes, the one-line head, the caution line gone from the home, and 今日やること
// (no rules: one row; with rules: the day's headline, one line and up to three tasks that tick for the day only).
import test from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import {chartTicks,fromFirstPct,lineAgreesWithMove,monthMarks,tickLabel} from '../lib/resolute/chart-axis.ts';
import {todayView,todayViewWithAi,todayKind,taskFits,lineFits,textUnits,textWidthPx,PHONE_TEXT_PX,TASK_MAX_UNITS,VALUE_MAX_UNITS,TODAY_HEADLINES,
 amountCopy,readChecks,writeChecks,localDay,rulebookHref,storyHref,showsTonight,TONIGHT_KINDS} from '../lib/resolute/today-tasks.ts';
import {linkedChapter,rulebookChapters} from '../lib/resolute/rulebook.ts';
const read=p=>readFileSync(new URL('../'+p,import.meta.url),'utf8');

test('chart axis: % from the first close; the step is the smallest of 2/4/5/10 that needs 3–5 lines',()=>{
 assert.deepEqual(fromFirstPct([100,104,92]).map(v=>Math.round(v*10)/10),[0,4,-8]);
 assert.deepEqual(chartTicks([0,3,-7]),[4,0,-4,-8],'the owner’s example: +4% 0% −4% −8%');
 assert.deepEqual(chartTicks([0,1.5,-2.5]),[2,0,-2,-4]);
 assert.deepEqual(chartTicks([0,6,-12]),[10,0,-10,-20],'2, 4 and 5 would need six lines or more');
 assert.deepEqual(chartTicks([0,8,-9]),[10,5,0,-5,-10]);
 assert.deepEqual(chartTicks([0,-30,10]),[10,0,-10,-20,-30]);
 assert.deepEqual(chartTicks([0,0.5]),[2,0,-2],'fewer than three lines are widened to three');
 assert.deepEqual(chartTicks([0,-0.5]),[2,0,-2]);
 for(const values of [[0,3,-7],[0,12,25],[0,-1,1],[0,-18,4],[0,30,-4],[0,0.2]]){
  const t=chartTicks(values),step=t[0]-t[1];
  assert.ok(t.length>=3&&t.length<=5,`${values}: ${t}`);assert.ok([2,4,5,10].includes(step),`${values}: step ${step}`);
  assert.ok(t.includes(0),'0% is always a line');assert.ok(t[0]>=Math.max(...values)&&t.at(-1)<=Math.min(...values),'the lines frame the line');
 }
 // A move wider than five lines of 10 (rare over three months) keeps the widest step rather than inventing another.
 assert.deepEqual(chartTicks([0,40,-5]),[40,30,20,10,0,-10]);
 assert.deepEqual([4,0,-4,-8].map(tickLabel),['+4%','0%','−4%','−8%']);
 // TP大型株100 and TP半導体40 get their own lines: the card computes them from each index's own series.
 const chart=read('app/resolute/home/market-chart-card.tsx');
 assert.match(chart,/const line=reading\?snapshot\?\.trail\?\.\[index\]\?\?null:null,\{points,ticks\}=line\?chartPoints\(line\)/);
 assert.match(chart,/key=\{`g-\$\{index\}-\$\{t\.v\}`\}/);
});

test('chart months: the first trading day of each month; the left edge aligned left, the right edge aligned right',()=>{
 const days=(from,to)=>{const out=[];for(let d=new Date(from+'T12:00:00Z');d<=new Date(to+'T12:00:00Z');d.setUTCDate(d.getUTCDate()+1))if(d.getUTCDay()%6)out.push(d.toISOString().slice(0,10));return out;};
 const dates=days('2026-09-04','2026-12-04');
 const ja=monthMarks(dates,'ja');
 assert.deepEqual(ja.map(m=>m.label),['9月','10月','11月','12月']);
 assert.deepEqual(ja.map(m=>m.align),['start','center','center','end']);
 assert.equal(ja[1].at,dates.indexOf('2026-10-01')/(dates.length-1));
 assert.equal(ja[2].at,dates.indexOf('2026-11-02')/(dates.length-1),'Nov 1 is a Sunday: the first trading day');
 assert.deepEqual(monthMarks(dates,'en').map(m=>m.label),['Sep','Oct','Nov','Dec']);
 // A month seen only on the first day or two would sit on the next label: it is left out.
 const late=days('2026-09-29','2026-12-04');assert.deepEqual(monthMarks(late,'en').map(m=>m.label),['Oct','Nov','Dec']);
 assert.equal(monthMarks(late,'en')[0].align,'start');
 assert.deepEqual(monthMarks(['2026-12-01'],'ja'),[]);
 const css=read('app/resolute/home/reference.module.css');
 assert.match(css,/\.months span\[data-align="start"\] \{ transform:none; \}/);assert.match(css,/\.months span\[data-align="end"\] \{ left:auto!important; right:0; transform:none; \}/);
 assert.match(css,/\.axisTick \{[^}]*font-size:10px;[^}]*color:#8a8f9a; font-variant-numeric:tabular-nums/);
 assert.match(css,/\.grid \{[^}]*border-top:1px dotted #2a2f3a/);assert.match(css,/\.gridZero \{ border-top:1px solid #5a5440; \}/);
 assert.match(css,/\.chart \{ display:block; width:100%; height:120px;/,'the chart keeps its height');
});

test('chart head: 「前日比」 before the move, 「12/4 終値」 alone on the right, all on one line; the caution line is gone from the home',()=>{
 const chart=read('app/resolute/home/market-chart-card.tsx'),css=read('app/resolute/home/reference.module.css');
 assert.ok(chart.includes("<span className={s.moveLabel}>{en?'1D':'前日比'}</span>"));
 assert.ok(chart.includes("{en?`${close} close`:`${close} 終値`}"));assert.ok(!chart.includes('3か月')&&!chart.includes('3 months'));
 assert.match(css,/\.moveLabel \{ font-size:10\.5px; color:#a3a8b5; \}/);assert.match(css,/\.chartHead \{[^}]*flex-wrap:nowrap; white-space:nowrap/);
 assert.ok(!/THERMOMETER_NOTE|chartNote/.test(chart+read('app/resolute/home/screen.tsx')),'no caution line on the home (phone and PC)');
 // Other pages keep it.
 assert.match(read('app/resolute/thermometer/screen.tsx'),/THERMOMETER_NOTE\[locale\]/);
});

const rules={currency:'JPY',buyLines:[{dropPct:15,amount:50000},{dropPct:25,amount:100000}],stopLossPct:20,reserveMonths:6,perStockCapPct:25,budgetSet:true};
const base={date:'2026-12-04',news:[],thermometer:null,lines:{buyDropPct:15,stopLossPct:20,surgeCapPct:30},stocks:[],estimate:null,rules,shares:{NVDA:22.2,AMD:28.4,MU:9.6},topStory:null};
const rows=v=>v.tasks.map(t=>[t.text.ja,t.value?.ja??(t.href||t.list?'›':'')]);

test('one-line limits: a task is 12 characters at most, its number 7; half-width letters count half; both fit a 360px row',()=>{
 assert.equal(TASK_MAX_UNITS,12);assert.equal(VALUE_MAX_UNITS,7);
 assert.equal(textUnits('上昇した日のページを開く'),12);assert.equal(textUnits('NVDAは−15%まで待つ'),9);assert.equal(textUnits('−15%に到達'),5);
 assert.ok(taskFits({ja:'上昇した日のページを開く',en:'Open your up-day page'},null,true));
 assert.ok(!taskFits({ja:'上昇した日のページを開いて読む',en:'x'},null),'13 characters: not shown');
 assert.ok(!taskFits({ja:'決めた損切りを実行する',en:'Carry out your exit'},{ja:'−20.5%に到達した',en:'x'}),'a number over 7 characters is not shown');
 assert.ok(!taskFits({ja:'損切りを実行（必ず）',en:'x'},null),'no brackets');assert.ok(!taskFits({ja:'損切りを実行…',en:'x'},null),'never cut with …');
 for(const [ja,en,v] of [['決めた損切りを実行する','Carry out your exit',['−20%に到達','Reached −20%']],['NVDAは−15%まで待つ','Wait for NVDA −15%',['あと6.8%','6.8 pts to go']],['今月の予算の残りを見る','See your budget left',['残り8万円','¥80,000 left']],['生活費には手を付けない','Keep your cash cushion',['6か月分','6 months']]])
  assert.ok(taskFits({ja,en},{ja:v[0],en:v[1]}),ja);
 // A row's width at 360px: box 20 + gaps + the task at 13.5px + the number at 11px stays inside the card.
 assert.ok(20+10+8+textWidthPx('上昇した日のページを開く',13.5)+10<=PHONE_TEXT_PX);
 assert.ok(lineFits({ja:'★4のニュースですが、ラインには届いていません。',en:'A ★4 story, but no line has been reached.'}),'the owner’s longest line fits');
 assert.ok(!lineFits({ja:'ABCDEFGH・IJKLMNOP・QRSTUVWXがラインに届きました。',en:'x'}),'a line too wide for 360px is not shown');
 // Every line and row the card can show passes the same check.
 for(const v of scenarios()){if(v.line)assert.ok(lineFits(v.line),v.line.ja);for(const t of v.tasks)assert.ok(taskFits(t.text,t.value,!!t.href||!!t.list),t.text.ja);}
 assert.equal(amountCopy(50000,'JPY').ja,'5万円');assert.equal(amountCopy(15000,'JPY').ja,'1.5万円');assert.equal(amountCopy(8000,'JPY').ja,'8,000円');
 assert.equal(amountCopy(50000,'JPY').en,'¥50,000');assert.equal(amountCopy(50000,'USD').ja,'US$500');assert.equal(amountCopy(0,'JPY'),null);
});

function scenarios(){return [
 todayView({...base,estimate:{allowedDropPct:30,estimatedChangePct:-21,remainingPct:0}}),
 todayView({...base,stocks:[{symbol:'NVDA',fromReferencePct:-16.4},{symbol:'AMD',fromReferencePct:3}]}),
 todayView({...base,stocks:[{symbol:'NVDA',fromReferencePct:-16.4},{symbol:'AMD',fromReferencePct:-15},{symbol:'MU',fromReferencePct:-26}]}),
 todayView({...base,stocks:['MU','NVDA','AMD','TSM'].map((symbol,i)=>({symbol,fromReferencePct:-30+i}))}),
 todayView({...base,stocks:[{symbol:'AMD',fromReferencePct:31}]}),
 todayView({...base,thermometer:{index:'nas100',band:4,changePercent:1}}),
 todayView({...base,news:[{stars:4,changePercent:2}],topStory:{id:'a1',stars:4}}),
 todayView({...base,news:[{stars:4,changePercent:-2}],topStory:{id:'a1',stars:4},stocks:[{symbol:'NVDA',fromReferencePct:-8.2}]}),
 todayView(base),
];}

test('day types: the owner’s lines and rows for each of the five days; いつも通り has no list',()=>{
 const [exit,buy1,buy3,buy4,up,hot,chase,still,usual]=scenarios();
 assert.equal(exit.kind,'exit');assert.equal(exit.headline.ja,'決めたラインに届いた');assert.equal(exit.line.ja,'投資額が損切りライン −20%に届きました。');
 assert.deepEqual(rows(exit),[['決めた損切りを実行する','−20%に到達'],['損切りのページを開く','›'],['生活費には手を付けない','6か月分']]);
 assert.equal(exit.tasks[1].href,'/resolute/notebook?chapter=exit');
 assert.equal(buy1.headline.ja,'決めていた買い増しの日');assert.equal(buy1.line.ja,'NVDAが買い増しライン −15%に届きました。');
 assert.deepEqual(rows(buy1),[['NVDAを5万円買い増す','−15%に到達'],['1銘柄25%を超えない','NVDAは22%'],['買わない条件を確かめる','›']]);
 assert.equal(buy1.tasks[2].href,'/resolute/notebook?chapter=purchases-0');
 assert.equal(buy3.line.ja,'MU・NVDA・AMDがラインに届きました。');assert.equal(buy3.line.en,'MU, NVDA and AMD reached your lines.');
 assert.deepEqual(rows(buy3),[['3銘柄を買い増す','›'],['1銘柄25%を超えない','AMDは28%'],['買わない条件を確かめる','›']]);
 assert.deepEqual(buy3.tasks[0].list.map(i=>[i.symbol,i.linePct,i.amount.ja]),[['MU',25,'10万円'],['NVDA',15,'5万円'],['AMD',15,'5万円']],'each stock, the line it reached, the amount set for it');
 assert.equal(buy4.line.ja,'MU・NVDAほか2銘柄がラインに届きました。');
 assert.equal(up.headline.ja,'買いすぎに気をつける');assert.equal(up.line.ja,'AMDが上昇の目安 +30%に届きました。');
 assert.deepEqual(rows(up),[['AMDの比率を確かめる','AMDは28%'],['上昇した日のページを開く','›'],['今月の予算の残りを見る','']]);
 assert.equal(up.tasks[1].href,'/resolute/notebook?chapter=rally');
 assert.equal(hot.line.ja,'温度計が「熱い」になりました。');assert.deepEqual(rows(hot),[['上昇した日のページを開く','›'],['今月の予算の残りを見る','']]);
 assert.equal(chase.headline.ja,'浮かれて買い足さない');assert.equal(chase.line.ja,'★4のニュースで大きく上がった日です。');
 assert.deepEqual(rows(chase),[['★4のニュースを読む','›'],['上昇した日のページを開く','›']]);assert.equal(chase.tasks[0].href,'/resolute/news?story=a1');
 assert.equal(still.headline.ja,'むやみに動かない');assert.equal(still.line.ja,'★4のニュースですが、ラインには届いていません。');
 assert.deepEqual(rows(still),[['★4のニュースを読む','›'],['NVDAは−15%まで待つ','あと7.4%'],['下落した日のページを開く','›']]);
 assert.equal(still.tasks[2].href,'/resolute/notebook?chapter=decline');assert.equal(still.tasks[1].value.en,'7.4% away');
 assert.equal(usual.headline.ja,'いつも通りでいい');assert.equal(usual.line.ja,'大きなニュースはなく、ラインにも届いていません。');assert.deepEqual(usual.tasks,[]);
 assert.deepEqual(Object.values(TODAY_HEADLINES).map(h=>h.ja),['決めたラインに届いた','決めていた買い増しの日','買いすぎに気をつける','浮かれて買い足さない','むやみに動かない','いつも通りでいい']);
 for(const v of scenarios()){assert.ok(v.tasks.length<=3);for(const t of [v.line?.ja??'',v.line?.en??'',...v.tasks.flatMap(t=>[t.text.ja,t.text.en,t.value?.ja??'',t.value?.en??''])])assert.doesNotMatch(t,/[()（）]|…/);}
 // The links open real chapters of the member's rulebook.
 const plan={"schemaVersion":1,"answersVersion":1,"answers":{"q01":"first","q02":"l25","q03":"stable","q04":"m6","q05":"m6","q06":"none","q07":"input","q08":"input","q09":"y10plus","q10":"rarely","q11":"p30","q12":"no","q13":"wait","q14":"never","q15":"hold","q16":"steady","q17":"monthly","q18":"weekly","q19":"never","q20":"fund_etf","q21":null,"q22":"custom","q23":"none","q24":"steps2","q25":"d15","q26":"b20","q27":"equal","q28":["cash_low"],"q29":["over_tolerance"],"q30":"ignore","q21alt":["index"]},"currency":"JPY","monthlyLivingCost":250000,"savingsMonths":6,"reserveMonths":6,"nearTermExpense":0,"financialAssets":10000000,"investedAmount":3000000,"investable":8500000,"tolerancePct":30,"toleranceDrop":900000,"perStockCapPct":25,"firstDropPct":15,"buyMode":"steps","buyLines":[{"dropPct":15,"amount":50000},{"dropPct":25,"amount":100000}],"buyBudgetPct":20,"allocation":"equal","noBuyConditions":[],"haltConditions":[],"fx":{"thresholdYen":null,"usdJpy":null,"note":""},"ruleType":"undecided","createdAt":"2026-11-30T16:10:28.590Z","updatedAt":"2026-11-30T16:10:28.590Z","stopLossPct":20};
 const chapters=rulebookChapters(plan,'ja');
 for(const k of ['exit','purchases','rally','decline']){const i=linkedChapter(chapters,'?'+rulebookHref(k).split('?')[1]);assert.ok(i>=0,k);}
 assert.equal(chapters[linkedChapter(chapters,'?chapter=exit')].title,'損切りのルール');assert.equal(chapters[linkedChapter(chapters,'?chapter=decline')].title,'下落した日に開くページ');
 assert.equal(chapters[linkedChapter(chapters,'?chapter=rally')].title,'上昇した日にも開く');assert.match(chapters[linkedChapter(chapters,'?chapter=purchases-0')].title,/^買い増す条件/);
 assert.equal(linkedChapter(chapters,'?chapter=<x>'),-1);assert.equal(linkedChapter(chapters,''),-1);
 assert.equal(storyHref('a b'),'/resolute/news?story=a%20b');
 assert.match(read('app/resolute/news/screen.tsx'),/useState\(linkedStory\)/);
});

test('missing data: rows for rules not set are left out, unknown shares or budget leave the number out, nothing is made up',()=>{
 const bare={...base,rules:{currency:'JPY',buyLines:[{dropPct:15,amount:0}],stopLossPct:null,reserveMonths:null,perStockCapPct:null,budgetSet:false},shares:null};
 assert.deepEqual(rows(todayView({...bare,lines:{...bare.lines,stopLossPct:20},estimate:{allowedDropPct:30,estimatedChangePct:-21,remainingPct:0}})),[['決めた損切りを実行する','−20%に到達'],['損切りのページを開く','›']],'no months: no living-cost row');
 assert.deepEqual(rows(todayView({...bare,stocks:[{symbol:'NVDA',fromReferencePct:-16}]})),[['買わない条件を確かめる','›']],'no amount, no per-stock limit: those rows are not shown');
 assert.deepEqual(rows(todayView({...base,shares:null,stocks:[{symbol:'NVDA',fromReferencePct:-16}]}))[1],['1銘柄25%を超えない',''],'share unknown: the task without a number');
 assert.deepEqual(rows(todayView({...base,shares:{AMD:30},stocks:[{symbol:'NVDA',fromReferencePct:-16}]}))[1],['1銘柄25%を超えない',''],'the stock at the line is not held: no number');
 assert.deepEqual(rows(todayView({...bare,stocks:[{symbol:'AMD',fromReferencePct:31}]})),[['AMDの比率を確かめる',''],['上昇した日のページを開く','›']],'no budget: no budget row; share unknown: no number');
 assert.deepEqual(rows(todayView({...base,news:[{stars:4,changePercent:-2}],topStory:{id:'a1',stars:4},stocks:[]})),[['★4のニュースを読む','›'],['下落した日のページを開く','›']],'no price: no distance row');
 assert.deepEqual(rows(todayView({...base,lines:{...base.lines,buyDropPct:null},news:[{stars:4,changePercent:-2}],topStory:{id:'a1',stars:4},stocks:[{symbol:'NVDA',fromReferencePct:-8}]})).map(r=>r[0]),['★4のニュースを読む','下落した日のページを開く']);
 // A stock symbol too long for one row: the row is left out rather than wrapped.
 assert.deepEqual(todayView({...base,rules:{...rules,buyLines:[{dropPct:15,amount:123456789}]},stocks:[{symbol:'BRK.B',fromReferencePct:-16}]}).tasks.map(t=>t.id),['cap','hold-off']);
 assert.equal(todayKind(base),'usual');
 // The card never writes a number of its own: every digit comes from the rules or today's figures.
 const card=read('app/resolute/home/today-card.tsx');
 assert.match(card,/budgetSet:plan\.buyBudgetPct!==null&&plan\.buyBudgetPct>0/);assert.match(card,/export function holdingShares/);
});

test('AI plans (member.ai) are used only when they keep the card’s rules; otherwise the fixed words',()=>{
 const input={...base,stocks:[{symbol:'NVDA',fromReferencePct:-16.4}]};
 const ai=(headline,body)=>({date:'2026-12-04',source:'ai',direction:'down',headline,body,checks:[],estimate:null});
 const fixed=todayView(input);
 assert.deepEqual(todayViewWithAi(input,null),fixed);
 const good=todayViewWithAi(input,ai(TODAY_HEADLINES.buy,{ja:'NVDAが決めた買い増しラインに届きました。',en:'NVDA reached the buy-more line you set.'}));
 assert.equal(good.source,'ai');assert.equal(good.line.ja,'NVDAが決めた買い増しラインに届きました。');assert.deepEqual(good.tasks,fixed.tasks,'rows are always the rule-made ones');
 for(const bad of [
  ai({ja:'買い増しの日です',en:'Buy day'},{ja:'一行。',en:'One.'}),                                     // not one of the six headlines
  ai(TODAY_HEADLINES.still,{ja:'一行。',en:'One.'}),                                                    // another day's headline the card cannot show (no rated story)
  {...ai(TODAY_HEADLINES.buy,{ja:'一行目。',en:'One.'}),source:'fixed'},                                // the stored fallback, not AI words
  ai(TODAY_HEADLINES.buy,{ja:'一行目。\n二行目。',en:'One.'}),                                          // lines that do not pair up
  ai(TODAY_HEADLINES.buy,{ja:'NVDAがライン（−15%）に届きました。',en:'NVDA reached it.'}),               // brackets
  ai(TODAY_HEADLINES.buy,{ja:'NVDAが買い増しライン −15%に届き、決めていた金額で買い増す日になりました。',en:'x'}), // too wide
 ]){const v=todayViewWithAi(input,bad);assert.equal(v.source,'fixed');assert.equal(v.line.ja,fixed.line.ja);}
 // The stored body is 2–4 lines (today-plan-validate.ts): the first line that fits the card in both languages is shown (owner, Dec 13:
 // a whole multi-line body never fitted, so the AI words were never shown and the card read the same every day).
 const stored=todayViewWithAi(input,ai(TODAY_HEADLINES.buy,{ja:'NVDAは今日−4.1%で、基準から−16.4%の位置です。とても長い一行目になっています。\nNVDAが買い増しラインに届きました。\n決めた金額を確かめます。',
  en:'NVDA fell 4.1% today and now sits 16.4% below your base, a long first line.\nNVDA reached your buy-more line.\nCheck the amount you set.'}));
 assert.equal(stored.source,'ai');assert.deepEqual(stored.line,{ja:'NVDAが買い増しラインに届きました。',en:'NVDA reached your buy-more line.'});
 const first=todayViewWithAi(input,ai(TODAY_HEADLINES.buy,{ja:'NVDAが買い増しラインに届きました。\n決めた金額を確かめます。',en:'NVDA reached your buy-more line.\nCheck the amount you set.'}));
 assert.equal(first.line.ja,'NVDAが買い増しラインに届きました。');
 assert.match(read('app/resolute/home/today-card.tsx'),/<TodayPlanView view=\{todayViewWithAi\(todayTaskInput\(feed,snapshot,member\),member\.ai\)\}/);
});

test('ticks: today only, on this device; a new day starts empty',()=>{
 const day='2026-12-06';
 assert.deepEqual(readChecks(writeChecks(['buy:cap','buy:cap','buy:hold-off'],day),day),['buy:cap','buy:hold-off']);
 assert.deepEqual(readChecks(writeChecks(['buy:cap'],day),'2026-12-07'),[],'the next day: all empty');
 assert.deepEqual(readChecks(null,day),[]);assert.deepEqual(readChecks('not json',day),[]);assert.deepEqual(readChecks('{"day":"2026-12-06","ids":[1,"a"]}',day),['a']);
 assert.equal(localDay(new Date(2026,11,6,23,59)),'2026-12-06');assert.equal(localDay(new Date(2026,11,7,0,0)),'2026-12-07');
 const card=read('app/resolute/home/today-card.tsx'),css=read('app/resolute/home/reference.module.css');
 assert.match(card,/const load=\(\)=>\{const day=localDay\(\);/);assert.match(card,/setInterval\(load,60_000\)/,'a card left open past midnight empties too');
 assert.match(card,/role="checkbox" aria-checked=\{done\}/);assert.match(card,/\{done\}\/\{view\.tasks\.length\}/);
 assert.match(css,/\.task \.tick \{[^}]*width:20px; height:20px;[^}]*border-radius:6px; border:1\.5px solid #8a7038/);
 assert.match(css,/\.task\[data-done\] \.taskText \{[^}]*text-decoration:line-through/);
 assert.match(css,/\.taskText \{[^}]*font-size:13\.5px; font-weight:700; color:#f3e9d2/);assert.match(css,/\.taskValue \{[^}]*font-size:11px; color:#a8977a/);
});

test('no rules yet: one row, 「自分のルールを決めましょう」 and a small gold 「今すぐ作る」 to the quiz',()=>{
 const card=read('app/resolute/home/today-card.tsx');
 assert.ok(card.includes("<b>{en?'Set your rules':'自分のルールを決めましょう'}</b><Link className={s.todayStartBtn} href=\"/resolute/diagnosis\">{en?'Start now':'今すぐ作る'}</Link>"));
 assert.ok(!card.includes('この日のためのルールがまだありません'));
 assert.ok(card.includes("{en?'Open your rulebook →':'一冊を開く →'}")&&card.includes("{en?'A moment to breathe':'今夜のひと息'}"),'the shared buttons stay');
 assert.ok(textWidthPx('自分のルールを決めましょう',13.5)+10+textWidthPx('今すぐ作る',12.5)+28<=PHONE_TEXT_PX,'one row at 360px');
});

test('operator access is untouched: the owner accounts still open the home with every feature',async()=>{
 const {OWNER_ACCOUNT_ID,PRODUCTION_OWNER_ACCOUNT_ID,isOwnerAccount}=await import('../lib/membership/entitlements.ts');
 for(const id of [OWNER_ACCOUNT_ID,PRODUCTION_OWNER_ACCOUNT_ID])assert.equal(isOwnerAccount(id),true);
});

// Owner, Dec 6 (「グラフなんか変じゃね？」): the screenshot's TP半導体40 line fell from +7.8% to +1.5% on its last day while 前日比 read
// +0.8%. That review snapshot had been made by hand (12/3 107.75 → 12/4 101.5 = −5.8%); the real snapshot takes both from the same levels.
test('chart: the last point is the last close and agrees with 前日比; a line that disagrees is still drawn and reported',async()=>{
 const {basketTrail}=await import('../lib/resolute/thermometer-provider.ts');
 const {dailyMove}=await import('../lib/resolute/thermometer-basket.ts');
 const dates=[];for(let d=new Date('2026-08-20T12:00:00Z');dates.length<70;d.setUTCDate(d.getUTCDate()+1))if(d.getUTCDay()%6&&d.toISOString().slice(0,10)!=='2026-11-26')dates.push(d.toISOString().slice(0,10));
 let level=1834.27;const levels=dates.map((date,i)=>({date,close:level*=1+Math.sin(i*1.7)*0.012}));
 const session=dates.at(-1),line=basketTrail(levels,session),move=dailyMove(levels,session);
 assert.equal(line.at(-1).date,session);assert.equal(line.at(-2).date,move.previousDate);
 const pct=fromFirstPct(line.map(b=>b.close));
 const real=(levels.at(-1).close/levels.at(-63).close-1)*100;
 assert.ok(Math.abs(pct.at(-1)-real)<0.02,'the last point is the last close, as % from the first day');
 assert.ok(Math.abs((pct.at(-1)+100)/(pct.at(-2)+100)*100-100-move.changePercent)<0.02,'the last segment is the day’s move');
 assert.equal(lineAgreesWithMove(line,move),true);
 assert.equal(lineAgreesWithMove(line,null),true,'no move stored: nothing to contradict');
 // The hand-made review data behind the owner's screenshot.
 const shot=[{date:'2026-12-02',close:106.99},{date:'2026-12-03',close:107.75},{date:'2026-12-04',close:101.5}];
 assert.equal(lineAgreesWithMove(shot,{date:'2026-12-04',previousDate:'2026-12-03',changePercent:0.8}),false);
 assert.equal(lineAgreesWithMove(shot,{date:'2026-12-04',previousDate:'2026-12-03',changePercent:-5.8}),true);
 assert.equal(lineAgreesWithMove(shot,{date:'2026-12-04',previousDate:'2026-12-02',changePercent:-5.8}),false,'another previous day');
 assert.equal(lineAgreesWithMove(shot.slice(0,2),{date:'2026-12-04',previousDate:'2026-12-03',changePercent:0.8}),false,'another last day');
 const card=read('app/resolute/home/market-chart-card.tsx');
 assert.ok(card.includes("if(line&&!lineAgreesWithMove(line,dayMove))reportMismatch(index,line,dayMove);"));
 assert.ok(card.includes("console.error(JSON.stringify({event:'RESOLUTE_CHART_MOVE_MISMATCH',index,line:line.slice(-2),move}));"));
 // The line is straight segments between the closes (no curve that could overshoot them).
 const chart=read('app/resolute/home/market-chart-card.tsx');
 assert.ok(chart.includes("const d=points.map((p,i)=>`${i?'L':'M'}${p.x} ${p.y}`).join(' ')"));assert.ok(!/bezier|catmull|spline|[CQST]\$\{p/i.test(chart));
 // The end dot is unchanged: green, red on a down day.
 assert.ok(chart.includes("className={`${s.chartDot} ${move!==null&&move<0?s.dotDown:''}`}"));
});

test('chart head: the move is set in the card’s own font with tabular numerals (not the serif face)',()=>{
 const chart=read('app/resolute/home/market-chart-card.tsx'),css=read('app/resolute/home/reference.module.css');
 assert.ok(chart.includes("<span className={`${s.moveFigure} ${move>0?s.up:move<0?s.down:''}`}>{signed(move)}</span>"));
 assert.match(css,/\.chartMove \.moveFigure \{ font-family:var\(--font\); font-size:18px; font-variant-numeric:tabular-nums; \}/);
});

test('今夜のひと息: the button is shown on every day except いつも通りでいい (falls and surges)',()=>{
 assert.deepEqual([...TONIGHT_KINDS],['exit','buy','overbuy','chase','still']);
 const shown=Object.fromEntries(Object.keys(TODAY_HEADLINES).map(k=>[k,showsTonight(k)]));
 assert.deepEqual(shown,{exit:true,buy:true,overbuy:true,chase:true,still:true,usual:false});
 const card=read('app/resolute/home/today-card.tsx');
 assert.ok(card.includes("{showsTonight(view.kind)?<Link className={pc?s.todayGhost:`${ds.secondary} ${s.todayBtn}`} href=\"/resolute/tonight\">{en?'A moment to breathe':'今夜のひと息'}</Link>:null}"));
 assert.ok(card.includes("href=\"/resolute/notebook\">{en?'Open your rulebook →':'一冊を開く →'}</Link>"),'一冊を開く stays on every day');
});
