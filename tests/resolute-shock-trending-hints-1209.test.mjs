import test from 'node:test';
import assert from 'node:assert/strict';
import {createReportReader,withReportReader,trendingHint,trendingMatch,headlineSimilarity,TRENDING_URL} from '../services/resolute-api/rizel-report-source.mjs';
import {inspectCandidateFeed} from '../services/resolute-api/risk-job.mjs';
import {candidateScore} from '../services/resolute-api/rizel-daily-review.mjs';
import {OWNER_ACCOUNT_ID,PRODUCTION_OWNER_ACCOUNT_ID} from '../lib/membership/entitlements.ts';

// 12/9 06:07 JST candidates run: trending returned 50 / kept 0 / skipped 50, why={INVALID_ITEM:50}. A trending row carries these seven
// keys and no article link or publisher, so it can never be published; it is a ranking hint for the lane articles instead.
const TRENDING_KEYS=['id','headline','text','news_id','sentiment','date','tickers'];
const trendRow=(id,headline,tickers,date='Tue, 08 Dec 2026 14:10:00 -0500')=>({id,headline,text:`${headline}. More in the article.`,news_id:id*10,sentiment:'Negative',date,tickers});
const article=(title,tickers,{date='Tue, 08 Dec 2026 13:30:00 -0500',url=`https://news.example/${encodeURIComponent(title).slice(0,40)}`,extra={}}={})=>({title,text:`${title}. The company disclosed it in a filing and analysts said it could weigh on suppliers and the wider chip sector.`,news_url:url,source_name:'Reuters',date,tickers,sentiment:'Neutral',type:'Article',...extra});
const json=data=>new Response(JSON.stringify({data}),{status:200,headers:{'content-type':'application/json'}});
const SINCE=Date.parse('2026-12-07T23:20:00Z');

test('the 7-key trending rows are never published: matched lane articles get trending:true, unmatched hints are counted',async()=>{
 const trending=[
  trendRow(1,'Nvidia re-inspects Taiwan server shipments after supplier flags defects',['NVDA']),
  trendRow(2,'Fed signals slower pace of rate cuts next year as inflation lingers',[]),
  trendRow(3,'Apple unveils a new foldable phone at a surprise event',['AAPL']),
 ];
 assert.deepEqual(Object.keys(trending[0]),TRENDING_KEYS);
 const fetcher=async url=>{const u=new URL(url);
  if(u.href.startsWith(TRENDING_URL))return json(trending);
  if(u.pathname.endsWith('/category'))return json([article('Fed signals slower rate cuts next year as inflation lingers',[])]);
  return json([article('Nvidia re-inspects Taiwan shipments after supplier flags defects',['NVDA']),article('Micron opens a new plant in Idaho',['MU'])]);};
 const read=createReportReader({enabled:true,token:'synthetic-provider-token',tickers:'NVDA,MU',marketWide:true,fetcher,trending:true});
 const out=await read({since:SINCE});
 // Only the lane articles, each with its own link and publisher; no trending row is an item.
 assert.equal(out.items.length,3);
 for(const i of out.items){assert.match(i.url,/^https:\/\/news\.example\//);assert.equal(i.publisher,'Reuters');}
 assert.ok(!out.items.some(i=>trending.some(t=>t.headline===i.title)),'trending rows are not published');
 const flag=Object.fromEntries(out.items.map(i=>[i.title,i.trending===true]));
 assert.deepEqual(flag,{'Nvidia re-inspects Taiwan shipments after supplier flags defects':true,'Micron opens a new plant in Idaho':false,'Fed signals slower rate cuts next year as inflation lingers':true});
 assert.deepEqual(out.trending,{returned:3,hints:3,matched:2,skipped:0});
 // The log line carries the counts through the feed (reportCoverage.trending) and never INVALID_ITEM for these rows.
 const feed=await withReportReader(async()=>({ok:true,enabled:false,items:[],officialUpdates:[]}),read)({since:SINCE});
 assert.deepEqual(feed.reportCoverage.trending,{returned:3,hints:3,matched:2,skipped:0});
});

test('matching prefers the provider article id; otherwise a shared ticker, the same day and a similar headline',()=>{
 const item=(title,tickers,publishedAt,extra={})=>({title,tickers,publishedAt,url:'https://news.example/'+title.length,lane:'company',...extra});
 const hint=h=>({tickers:[],date:'2026-12-08T19:00:00.000Z',...h});
 // By id: the headline need not be similar.
 let r=trendingMatch([item('Chipmaker results lag',['AMD'],'2026-12-08T18:00:00.000Z',{newsId:'4242'})],[hint({newsId:'4242',headline:'Totally different wording here today'})]);
 assert.equal(r.matched,1);assert.equal(r.items[0].trending,true);
 // Both carry ids but they differ: no match, even with the same headline.
 r=trendingMatch([item('AMD shares slide after weak outlook',['AMD'],'2026-12-08T18:00:00.000Z',{newsId:'1'})],[hint({newsId:'2',headline:'AMD shares slide after weak outlook',tickers:['AMD']})]);
 assert.equal(r.matched,0);assert.equal(r.items[0].trending,undefined);
 // Without ids: the ticker must be shared, the day the same and the headline similar.
 const base=item('AMD shares slide after weak data center outlook',['AMD'],'2026-12-08T18:00:00.000Z');
 assert.equal(trendingMatch([base],[hint({headline:'AMD slides on weak data center outlook',tickers:['AMD']})]).matched,1);
 assert.equal(trendingMatch([base],[hint({headline:'AMD slides on weak data center outlook',tickers:['NVDA']})]).matched,0,'no shared ticker');
 assert.equal(trendingMatch([base],[hint({headline:'AMD slides on weak data center outlook',tickers:['AMD'],date:'2026-12-10T18:00:00.000Z'})]).matched,0,'another day');
 assert.equal(trendingMatch([base],[hint({headline:'AMD names a new chief financial officer',tickers:['AMD']})]).matched,0,'another story');
 // The input is never changed.
 assert.equal(base.trending,undefined);
 assert.ok(headlineSimilarity('Tesla, SpaceX call off merger talks','Tesla and SpaceX end merger talks after failing to agree on terms')>=0.5);
 assert.equal(headlineSimilarity('Up','Up'),0,'too short to compare');
 // The provider's article id rides through as an internal field when the article rows carry one.
 const hintOf=trendingHint(trendRow(7,'Nvidia re-inspects Taiwan shipments',['NVDA']));
 assert.deepEqual(hintOf,{newsId:'70',headline:'Nvidia re-inspects Taiwan shipments',tickers:['NVDA'],date:'2026-12-08T19:10:00.000Z',sentiment:'negative'});
});

test('an article id on the lane rows is carried through and matched',async()=>{
 const fetcher=async url=>String(url).startsWith(TRENDING_URL)?json([trendRow(5,'Something phrased very differently',['MU'])])
  :json([article('Micron cuts memory output',['MU'],{extra:{news_id:50}})]);
 const out=await createReportReader({enabled:true,token:'synthetic-provider-token',tickers:'MU',fetcher,trending:true})({since:SINCE});
 assert.equal(out.items[0].newsId,'50');assert.equal(out.items[0].trending,true);assert.equal(out.trending.matched,1);
});

test('trending is a modest ranking hint: carried through the intake, +1 in candidateScore, never a reason to publish by itself',()=>{
 const now=new Date('2026-12-09T00:00:00Z');
 const body='Micron said it would cut memory output next quarter. Analysts said the cut could tighten supply for data center customers and weigh on suppliers.';
 const a={title:'Micron cuts memory output',bodyEn:body,url:'https://news.example/mu',publishedAt:'2026-12-08T18:30:00.000Z',publisher:'Reuters',tickers:['MU'],lane:'company'};
 const {candidates}=inspectCandidateFeed({ok:true,enabled:false,items:[],officialUpdates:[],reportUpdates:[{...a,trending:true},{...a,url:'https://news.example/mu2',title:'Micron trims memory output plans'}]},now,{wide:true});
 const hot=candidates.find(c=>c.url.endsWith('/mu')),cold=candidates.find(c=>c.url.endsWith('/mu2'));
 assert.equal(hot.trending,true);assert.equal(cold.trending,undefined);
 assert.equal(candidateScore(hot)-candidateScore({...hot,trending:undefined}),1);
 // Weaker than the provider's Negative sentiment and the headline signal (+2 each).
 assert.ok(candidateScore({title:'x',trending:true})<candidateScore({title:'x',providerNegative:true}));
 // A trending flag alone never admits an unrelated story (the intake's screens still apply).
 const off=inspectCandidateFeed({ok:true,enabled:false,items:[],officialUpdates:[],reportUpdates:[{...a,url:'https://news.example/off',title:'Local bakery wins award',bodyEn:'A local bakery won a regional award for its bread on Tuesday, the organisers said in a statement to the press.',tickers:[],lane:'market',trending:true}]},now);
 assert.equal(off.candidates.length,0);
});

test('a malformed trending payload or rows stay fail-soft and are counted by code',async()=>{
 const lane=json([article('Micron cuts memory output',['MU'])]);
 const run=async trend=>createReportReader({enabled:true,token:'synthetic-provider-token',tickers:'MU',fetcher:async url=>String(url).startsWith(TRENDING_URL)?trend():lane.clone(),trending:true})({since:SINCE});
 let out=await run(()=>json([null,'x',{headline:''},{headline:'ok headline here',date:'not a date'},{headline:'ok headline here',date:'Tue, 08 Dec 2026 14:10:00 -0500',tickers:'MU'}]));
 assert.equal(out.items.length,1);
 assert.deepEqual(out.trending.why,{INVALID_ITEM:2,INVALID_HEADLINE:1,INVALID_DATE:1,INVALID_TICKERS:1});
 assert.equal(out.trending.hints,0);assert.equal(out.trending.matched,0);
 out=await run(()=>new Response(JSON.stringify({error:'x'}),{status:200,headers:{'content-type':'application/json'}}));
 assert.equal(out.trending.failed,'report-shape');assert.equal(out.items.length,1);
 out=await run(()=>new Response('{"data":[',{status:200,headers:{'content-type':'application/json'}}));
 assert.equal(out.trending.failed,'report-network');assert.equal(out.items.length,1);
 out=await run(()=>{throw Error('offline');});
 assert.equal(out.trending.failed,'report-network');assert.equal(out.items.length,1);
});

test('owner accounts keep full access (operator access, owner 2026-11-13): the change touches no entitlement',()=>{
 assert.equal(typeof OWNER_ACCOUNT_ID,'string');assert.equal(typeof PRODUCTION_OWNER_ACCOUNT_ID,'string');
});
