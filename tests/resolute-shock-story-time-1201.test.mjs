import test from 'node:test';
import assert from 'node:assert/strict';
import {readFile} from 'node:fs/promises';
import {storyTime,articleTime} from '../lib/resolute/story-time.ts';
import {parseCandidate} from '../lib/resolute/shock-picks.ts';
import {SUMMARY_QUESTION} from '../lib/resolute/risk.ts';
import {candidatesMailText,addedArticle} from '../services/resolute-api/shock-candidates.mjs';

// Owner, Dec 1: 「衝撃度チェッカーのニュース、いつ発表されたニュースなのか書いてほしい。発表の時間は大事」.
test('Dec 1: the publication time in the site zone, JST in Japanese and ET in English (EST/EDT by the calendar)',()=>{
 assert.equal(storyTime('2026-11-30T20:42:00.000Z','ja'),'12/1(火) 05:42 JST');
 assert.equal(storyTime('2026-11-30T20:42:00.000Z','en'),'Nov 30, 3:42 PM ET');
 assert.equal(storyTime('2026-12-01T05:02:00Z','en'),'Dec 1, 12:02 AM ET');
 assert.equal(storyTime('2026-07-01T13:30:00Z','en'),'Jul 1, 9:30 AM ET','EDT in summer');
 assert.equal(storyTime('2026-07-01T13:30:00Z','ja'),'7/1(水) 22:30 JST');
});

test('Dec 1: no time is shown when there is none of the news\'s own: missing, a date only, invalid, or a story the owner added',()=>{
 for(const v of [undefined,null,'','2026-12-01','not a date','2026-13-45T99:99:00Z',1764621720000])assert.equal(storyTime(v,'ja'),null,String(v));
 const added=addedArticle({id:'owner-1',addedAt:'2026-11-30T22:10:00.000Z',stars:3,url:null,publisher:null,ja:{title:'オーナーが足したニュース',summary:'要約です。'},en:{title:'Owner story',summary:'Summary.'}},'2026-12-01');
 assert.equal(articleTime(added,'ja'),null,'the time it was added is never shown as the publication time');
 assert.equal(articleTime({publishedAt:'2026-11-30T20:42:00.000Z',pick:{source:'owner'},judge:{source:'ai',reason:{ja:'r',en:'r'}}},'en'),'Nov 30, 3:42 PM ET','a candidate the owner picked keeps its time');
 assert.equal(articleTime({publishedAt:'2026-11-30T20:42:00.000Z',pick:{source:'auto'}},'ja'),'12/1(火) 05:42 JST');
});

const copy=title=>({ja:{title,source:'Example Wire',content:`要約です。\n${SUMMARY_QUESTION.ja}`,date:'2026年11月30日'},en:{title,source:'Example Wire',content:`Summary.\n${SUMMARY_QUESTION.en}`,date:'November 30, 2026'}});
const cand=(n,publishedAt,stars=3)=>parseCandidate({id:String(n).repeat(64).slice(0,64),url:`https://news.example/${n}`,publishedAt,group:'market',rank:n,source:{title:`Story ${n}`,tickers:[],publisher:'Example Wire'},
 ...copy(`ニュース${n}`),market:{index:'nas100',session:null,reading:null},suggested:{stars,reason:{ja:'理由',en:'Reason.'},by:'ai'}});

test('Dec 1: the owner\'s candidate mail shows when each story was published, so the fresh ones can be picked',()=>{
 const a=cand(1,'2026-11-30T20:42:00.000Z'),b=cand(2,'2026-11-30'),c=cand(3,'2026-11-30T09:05:00.000Z',null);
 const text=candidatesMailText({day:'2026-12-01',candidates:[a,b,c],planned:[{id:a.id,stars:3},{id:b.id,stars:3}]});
 assert.match(text,/1\. ニュース1\n発表: 12\/1\(火\) 05:42 JST\n要約: /);
 assert.match(text,/2\. ニュース2\n要約: /,'a date-only story gets no time line');
 assert.match(text,/・ニュース3\n {2}発表: 11\/30\(月\) 18:05 JST\n/,'unjudged stories too');
});

test('Dec 1: the member news page, the PC home panel and the owner page show the time small with the source',async()=>{
 const news=await readFile(new URL('../app/resolute/news/screen.tsx',import.meta.url),'utf8');
 assert.match(news,/articleTime\(article,locale\)/);assert.match(news,/\{shownSource\(copy\.source\)\}\{published\?<small className=\{s\.when\} data-story-time><time dateTime=\{article\.publishedAt\}>/);
 const home=await readFile(new URL('../app/resolute/home/shock-section.tsx',import.meta.url),'utf8');
 assert.match(home,/articleTime\(article,locale\)/);assert.match(home,/data-story-time/);
 const owner=await readFile(new URL('../app/resolute/news/owner/pick.tsx',import.meta.url),'utf8');
 assert.match(owner,/storyTime\(c\.publishedAt,'ja'\)/);
 const css=await readFile(new URL('../app/resolute/news/reference.module.css',import.meta.url),'utf8');
 assert.match(css,/\.when\{[^}]*font-size:12px/);
});
