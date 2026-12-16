// Owner, Dec 16 (「それを確認できるようにしとけって前に言ったじゃん」): HQ reads each day's Shock Gauge stories from the logs.
import test from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import {plannedStoryLog,candidatePoolLog,publishedStoryLog,todayStories} from '../services/resolute-api/shock-redo.mjs';

const cand=(id,rank,group,title,stars,tickers=['NVDA'])=>({id,rank,group,url:'https://example.com/a',source:{title,tickers,publisher:'CNBC'},suggested:{stars}});

test('planned stories, the candidate pool and the published edition are logged by headline, group, stars and tickers', () => {
  const candidates=[cand('b',2,'company','Nvidia halts China shipments',4),cand('a',1,'market','Dow and Nasdaq erase 2026 gains',3,[])];
  assert.deepEqual(plannedStoryLog([{id:'a',stars:3},{id:'b',stars:4,swappedIn:true}],candidates),[
    {stars:3,group:'market',tickers:[],title:'Dow and Nasdaq erase 2026 gains',publisher:'CNBC',swappedIn:false},
    {stars:4,group:'company',tickers:['NVDA'],title:'Nvidia halts China shipments',publisher:'CNBC',swappedIn:true}]);
  assert.deepEqual(candidatePoolLog(candidates).map(c=>c.rank),[1,2]);
  assert.deepEqual(publishedStoryLog([{stars:4,ja:{title:'エヌビディア'},en:{title:'Nvidia'}}]),[{stars:4,ja:'エヌビディア',en:'Nvidia'}]);
});

test("today's edition is read only", async () => {
  const seen=[];
  const pool={query:async(sql,args)=>{seen.push(sql);return {rows:[{state:'ready',articles:[{stars:3,ja:{title:'見出し'},en:{title:'Headline'}}]}]};}};
  assert.deepEqual(await todayStories(pool,'2026-12-16'),{state:'ready',stories:[{stars:3,ja:'見出し',en:'Headline'}]});
  assert.ok(seen.every(sql=>/^SELECT /.test(sql)));
  assert.deepEqual(await todayStories({query:async()=>({rows:[]})},'2026-12-16'),{state:'missing',stories:[]});
  const src=readFileSync(new URL('../services/resolute-api/shock-redo.mjs',import.meta.url),'utf8');
  assert.match(src,/event:'RIZEL_SHOCK_REDO_MAIL',mode,day,planned:planned\.length,swapped:[^,]+,stories:plannedStoryLog\(planned,built\.candidates\),pool:candidatePoolLog\(built\.candidates\)/);
  assert.match(src,/event:'RIZEL_SHOCK_REDO_PUBLISH',day,count:articles\.length,stories:publishedStoryLog\(articles\)/);
});
