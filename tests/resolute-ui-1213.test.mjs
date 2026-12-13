// Owner, Dec 13: the RESOLUTE loader's wordmark must stay still; 今日やること must change with the day (home); the Shock Gauge detail has no 今日やること heading (pack §4);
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

test('Shock Gauge detail (owner pack Dec 13 §4): no 「今日やること」 heading and no 「なし」; the high-news and sample links stay, without a heading',()=>{
 const screen=read('app/resolute/news/screen.tsx'),css=read('app/resolute/news/reference.module.css');
 const block=screen.slice(screen.indexOf('<div className={s.today}>'),screen.indexOf('ニュースでは動きません。')+30);
 assert.ok(block.length>100);
 assert.ok(!/今日やること|What to do today|Nothing for now|'なし'/.test(block),block);
 assert.ok(!/NewsTodayBlock|todayViewWithAi|useTodayMember/.test(screen));
 assert.match(block,/\{high\|\|sample\?<div className=\{s\.v\} style=\{\{fontSize:26\}\}>\{high\?<Link href="\/resolute\/notebook">\{en\?'Reread your rules':'ルールを読み返す'\}<\/Link>:<Link href="\/resolute\/notebook">\{en\?'Check your first price level':'最初のラインを確認する'\}<\/Link>\}<\/div>:null\}/);
 assert.match(block,/<p className=\{s\.m\}>\{en\?'Follow your rules when the price reaches a level you’ve set\. A headline alone doesn’t change them\.':'あなたのルールが動くのは、価格がラインに届いたときだけです。ニュースでは動きません。'\}<\/p>/);
 // The sentence starts at the top of the box: the same padding on every side, nothing above it on a normal day.
 assert.match(css,/\.today \{[^}]*padding:20px;[^}]*\}/);
 assert.ok(!/\.today \.k|todayTasks|todayHead/.test(css));
 // The home card's 今日やること is unchanged (still the day's view from the same input).
 const input={date:'2026-12-12',news:[{stars:4,changePercent:-2}],thermometer:null,lines:{buyDropPct:5,stopLossPct:null,surgeCapPct:null},stocks:[{symbol:'NVDA',fromReferencePct:6.2}],
  estimate:null,rules:{currency:'USD',buyLines:[{dropPct:5,amount:50000}],stopLossPct:null,reserveMonths:null,perStockCapPct:null,budgetSet:false},shares:null,topStory:{id:'a1',stars:4}};
 const v=todayViewWithAi(input,null);assert.deepEqual(v,todayView(input));assert.equal(v.headline.ja,TODAY_HEADLINES.still.ja);
});

test('Shock Gauge ⓘ (owner, Dec 13): the i is drawn centered in the 18px circle, not a font glyph',()=>{
 const src=read('app/resolute/features/shock-gauge.tsx');
 assert.match(src,/width:18,height:18,boxSizing:'border-box',borderRadius:'50%',border:'1px solid currentColor'[^}]*display:'inline-grid',placeItems:'center'/);
 assert.match(src,/<svg width="16" height="16" viewBox="0 0 16 16" aria-hidden="true" style=\{\{display:'block'\}\}><circle cx="8" cy="4\.4" r="1\.1" fill="currentColor"\/><rect x="7\.25" y="6\.5" width="1\.5" height="6\.2" rx="\.4" fill="currentColor"\/><\/svg><\/button>/);
 // Dot top 3.3 and stem bottom 12.7: the glyph's middle is the circle's middle (8).
 assert.equal((4.4-1.1+6.5+6.2)/2,8);
 assert.ok(!src.includes(">i</button>"));
});

test('Shock Gauge price card: no provider name and no time in the card, and no Twelve Data line at the foot of the page (owner, Dec 13)',()=>{
 const meter=read('app/resolute/news/first-line-meter.tsx'),screen=read('app/resolute/news/screen.tsx');
 assert.ok(!/Twelve Data|時点の価格|Price as of/.test(meter));
 assert.ok(!/Twelve Data/.test(screen));
});
