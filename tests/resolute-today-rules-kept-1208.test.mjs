import test from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import {todayView,todayTopStory} from '../lib/resolute/today-tasks.ts';
import {newsOf} from '../lib/resolute/today-plan-facts.ts';

// Owner correction (Dec 8, after #1246): on a day without today's edition or without notable news, 今日やること hides only
// 「★○のニュースを読む」. The member's rule rows (「NVDAは−10%まで待つ」) and the other rows stay as they were before #1246.
const story=(id,stars,change)=>({id,stars,market:{index:'nas100',session:'2026-12-05',reading:{from:'2026-12-04',nas100:{changePercent:change},sox:null,fearChange:null}}});
const member={lines:{buyDropPct:10,stopLossPct:25,surgeCapPct:null},stocks:[{symbol:'NVDA',fromReferencePct:-4}],estimate:null,thermometer:null,
 rules:{currency:'JPY',buyLines:[{dropPct:10,amount:50000}],stopLossPct:25,reserveMonths:6,perStockCapPct:20,budgetSet:true},shares:null};
// The card's own mapping (app/resolute/home/today-card.tsx todayTaskInput): the shown edition's stories, and todayTopStory.
const viewOf=feed=>todayView({...member,date:feed.date,news:newsOf(feed.articles),topStory:todayTopStory(feed)});
const ids=v=>v.tasks.map(t=>t.id);
const texts=v=>v.tasks.map(t=>t.text.ja+' / '+t.text.en).join('\n');

test('no news today (an earlier edition shown, quiet): the rule rows stay and the ★ row is absent',()=>{
 const feed={date:'2026-12-05',articles:[story('a',3,-1.8)],previous:{today:'2026-12-08',reason:'quiet'}};
 const v=viewOf(feed);
 assert.equal(v.kind,'still','the same day as before #1246 (not いつも通りでいい)');
 assert.deepEqual(ids(v),['wait','down-page']);
 assert.match(texts(v),/NVDAは−10%まで待つ/);
 assert.match(v.tasks.find(t=>t.id==='wait').value.ja,/^あと\d/,'the distance to the line (its form follows #1251)');
 assert.doesNotMatch(texts(v),/のニュースを読む|Read the ★/);
});

test('today\'s edition still being prepared (reason missing): the same, only the ★ row goes',()=>{
 const v=viewOf({date:'2026-12-05',articles:[story('a',4,-2.5)],previous:{today:'2026-12-08',reason:'missing'}});
 assert.deepEqual(ids(v),['wait','down-page']);
});

test('today\'s own edition: the ★ row is there with the rule rows (unchanged)',()=>{
 const v=viewOf({date:'2026-12-08',articles:[story('a',3,-1.8)]});
 assert.deepEqual(ids(v),['story','wait','down-page']);
 assert.equal(v.tasks[0].href,'/resolute/news?story=a');
});

test('a buy-more day with no news today keeps its rows (the ★ row never appears there)',()=>{
 const v=todayView({...member,stocks:[{symbol:'NVDA',fromReferencePct:-11}],date:'2026-12-05',news:newsOf([story('a',3,-1.8)]),
  topStory:todayTopStory({articles:[story('a',3,-1.8)],previous:{today:'2026-12-08',reason:'quiet'}})});
 assert.equal(v.kind,'buy');
 assert.deepEqual(ids(v),['buy','cap','hold-off']);
});

test('todayTopStory: highest stars of today\'s edition, none with an earlier edition',()=>{
 assert.deepEqual(todayTopStory({articles:[story('a',2,1),story('b',4,1),story('c',4,1)]}),{id:'b',stars:4});
 assert.equal(todayTopStory({articles:[story('a',null,1)]}),null);
 assert.equal(todayTopStory({articles:[story('a',5,1)],previous:{today:'2026-12-08',reason:'quiet'}}),null);
});

test('the home card no longer empties the news on a quiet day',()=>{
 const card=readFileSync(new URL('../app/resolute/home/today-card.tsx',import.meta.url),'utf8');
 assert.match(card,/const news=feed\.articles\.map\(/);
 assert.match(card,/topStory:todayTopStory\(feed\)/);
});
