// Owner, Dec 13: the RESOLUTE loader's wordmark must stay still; 今日やること must change with the day (home and Shock Gauge);
// the Shock Gauge price card carries no provider name or time.
import test from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import {todayView,todayViewWithAi,TODAY_HEADLINES} from '../lib/resolute/today-tasks.ts';
const read=p=>readFileSync(new URL('../'+p,import.meta.url),'utf8');

test('loader: the RESOLUTE wordmark is drawn as outlines in the text’s own box, so the web font arriving cannot move it',()=>{
 const mark=read('app/resolute/loading-wordmark.tsx'),css=read('app/resolute/diagnosis.module.css');
 assert.match(mark,/role="img" aria-label="RESOLUTE"><svg viewBox="0 0 9200\.8 1800" aria-hidden="true"><path d="M[^"]{4000,}" \/><\/svg>/);
 assert.match(css,/\.loadingBrand \.loadingWord svg\{display:block;width:184\.02px;height:36px;fill:currentColor;stroke:none;animation:none\}/);
 for(const f of ['app/resolute/tool-shell.tsx','app/resolute/home/screen.tsx']){
  const src=read(f);assert.match(src,/<LoadingWordmark \/><span>\{en\?"Checking…":"確認中…"\}<\/span><\/section>/,f);assert.ok(!src.includes('<b>RESOLUTE</b>'),f);
 }
});

test('Shock Gauge 今日やること: the home card’s day, not a fixed 「なし」; fixed words only without rules or while it cannot load',()=>{
 const screen=read('app/resolute/news/screen.tsx'),block=read('app/resolute/news/today-block.tsx');
 assert.match(screen,/const todayMember=useTodayMember\(!sample&&!locked&&!!article,true\);/);
 assert.match(screen,/todayViewWithAi\(todayTaskInput\(feed,snapshot,todayMember\),todayMember\.ai\)/);
 assert.match(screen,/\{todayView\?<NewsTodayBlock view=\{todayView\} locale=\{locale\}\/>:!sample&&todayMember===undefined\?null:<div className=\{s\.today\}>/);
 assert.match(read('app/resolute/news/page.tsx'),/<ResoluteIdentity extra="news" thermometerSnapshot=\{snapshot\}\/>/);
 assert.match(read('app/resolute/identity.tsx'),/<NewsScreen key=\{sessionId \?\? "signed-out"\} identityReady=\{isLoaded\} snapshot=\{thermometerSnapshot\}\/>/);
 for(const k of ['view.headline[locale]','view.line[locale]','t.text[locale]','t.value[locale]'])assert.ok(block.includes(k),k);
 // The same view as the home card for the same input, e.g. a quiet ★4 day: 「NVDAは−5%まで待つ あと…%」.
 const input={date:'2026-12-12',news:[{stars:4,changePercent:-2}],thermometer:null,lines:{buyDropPct:5,stopLossPct:null,surgeCapPct:null},stocks:[{symbol:'NVDA',fromReferencePct:6.2}],
  estimate:null,rules:{currency:'USD',buyLines:[{dropPct:5,amount:50000}],stopLossPct:null,reserveMonths:null,perStockCapPct:null,budgetSet:false},shares:null,topStory:{id:'a1',stars:4}};
 const v=todayViewWithAi(input,null);assert.deepEqual(v,todayView(input));assert.equal(v.headline.ja,TODAY_HEADLINES.still.ja);
 assert.ok(v.tasks.some(t=>t.text.ja==='NVDAは−5%まで待つ'&&/^あと[\d.]+%$/.test(t.value.ja)),JSON.stringify(v.tasks));
});

test('Shock Gauge price card: no provider name and no time in the card; the data credit once at the foot of the page',()=>{
 const meter=read('app/resolute/news/first-line-meter.tsx'),screen=read('app/resolute/news/screen.tsx');
 assert.ok(!/Twelve Data|時点の価格|Price as of/.test(meter));
 assert.match(screen,/\{firstLine&&!sample&&!locked\?<p className=\{s\.rfoot\}>\{en\?'Price data provided by Twelve Data':'価格データ提供: Twelve Data'\}<\/p>:null\}/);
});
