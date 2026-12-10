import test from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync,existsSync} from 'node:fs';
import {marketDayStars,marketStockStars,marketCardStars,usableWrap,wrapEvents,bigEightAfterHours,marketNumbers,buildMarketPlan,MARKET_LINE_MODEL,MARKET_LINE_REASONING} from '../services/resolute-api/shock-market.mjs';
import {marketMode,numbersMode} from '../services/resolute-api/shock-numbers.mjs';
import {replayDay} from '../scripts/resolute/shock-fixture-replay.mjs';

// The market version (owner, Dec 10 shock-final-1210; RESOLUTE_SHOCK_MODE=market).
test('§2 the day\'s ★ from TP大型株100 and TP半導体40 only, the higher of the two',()=>{
 assert.equal(marketDayStars({tp100:2.5}),5);assert.equal(marketDayStars({tp40:-6}),5);
 assert.equal(marketDayStars({tp100:1.5,tp40:1}),4);assert.equal(marketDayStars({tp40:4.0}),4);
 assert.equal(marketDayStars({tp100:1.0}),3);assert.equal(marketDayStars({tp40:2.5}),3);
 assert.equal(marketDayStars({tp100:0.5}),2);assert.equal(marketDayStars({tp40:1.0}),2);assert.equal(marketDayStars({tp100:0.4,tp40:0.9}),1);
 assert.equal(marketDayStars({tp100:1.9,tp40:5.1}),4,'12/1: ★4 from TP半導体40 +5.1%');
});
test('§2 the cards\' ★: first market card the day, later ones one less (≥★1), stocks by the table, never above the day',()=>{
 assert.deepEqual([15,10,5,3,2.9].map(marketStockStars),[5,4,3,2,1]);
 assert.deepEqual(marketCardStars([{kind:'market'},{kind:'market'},{kind:'stock',change:12.3}],4),[4,3,4]);
 assert.deepEqual(marketCardStars([{kind:'market'},{kind:'market'},{kind:'stock',change:16}],3),[3,2,3],'a ±16% stock is capped by the day');
 assert.deepEqual(marketCardStars([{kind:'market'},{kind:'market'}],1),[1,1]);
 assert.equal(marketMode({RESOLUTE_SHOCK_MODE:'market'}),true);assert.equal(numbersMode({RESOLUTE_SHOCK_MODE:'market'}),true,'the numbers plumbing (stored cards, weekend reuse)');
 assert.equal(MARKET_LINE_MODEL,'gpt-5.4');assert.equal(MARKET_LINE_REASONING,'low');
});
const at=(h)=>`2026-12-01T${h}:00:00.000Z`,now=new Date('2026-12-02T06:30:00+09:00');
test('§1 wraps: no law firm, press wire, opinion outlet, listicle or question; the session\'s own day only',()=>{
 const ok=w=>usableWrap({publishedAt:at('21'),publisher:'Reuters',...w},{session:'2026-12-01',now});
 assert.equal(ok({title:'U.S. Stocks Rise on Continued AI Strength'}),true);
 assert.equal(ok({title:'Why Nvidia Stock Jumped Today',publisher:'The Motley Fool'}),false);
 assert.equal(ok({title:'What Does NVIDIA Corporation\'s 4.34% Stock Drop Mean for Investors? The Law Offices of Howard G.',publisher:'PRNewsWire'}),false);
 assert.equal(ok({title:'5 Stocks to Buy Before Year-End'}),false);
 assert.equal(ok({title:'Tesla & SpaceX Merger Collapses: Both Stocks Fall - What\'s Next?'}),false);
 assert.equal(usableWrap({title:'Stocks fall',publisher:'Reuters',publishedAt:'2026-11-30T21:00:00Z'},{session:'2026-12-01',now}),false,'the previous session');
});
test('§1 the wraps\' events: the quote must be in a cited wrap; awaited events, events against the move and bad titles are dropped; most wraps first',async()=>{
 const wraps=[{title:'Stocks Rise on Trump Nvidia Stake Report; Huang Heads to Capitol Hill',publisher:'Bloomberg',publishedAt:at('12'),url:'https://w/1',text:'US equity futures rise after a report that President Trump floated the possibility of the government taking a stake in Nvidia.'},
  {title:'U.S. Stocks Rise on Continued AI Strength',publisher:'WSJ',publishedAt:at('21'),url:'https://w/2',text:'U.S. stocks rose as traders continued a rotation back into artificial-intelligence bets, even as a resurgence in oil prices kept a lid on gains.'},
  {title:'Wall St ends higher as Trump weighs Nvidia stake',publisher:'Reuters',publishedAt:at('21'),url:'https://w/3',text:'Nvidia shares jumped after reports President Trump floated a government stake.'}];
 const moves={'2026-12-01':{nas100:{changePercent:1.9},sox:{changePercent:5.1}}};
 const call=async()=>({events:[
  {wraps:[0,2],quote:'Stocks Rise on Trump Nvidia Stake Report',scope:'chip',tickers:['NVDA'],effect:'up',causal:true,happened:true,titleJa:'米政府のエヌビディア株取得の検討が報道',titleEn:'Trump floats a government stake in Nvidia'},
  {wraps:[1],quote:'U.S. stocks rose as traders continued a rotation back into artificial-intelligence bets',scope:'tech',tickers:[],effect:'up',causal:true,happened:true,titleJa:'AI関連株への買い戻しが続く',titleEn:'Rotation back into AI'},
  {wraps:[0],quote:'Huang Heads to Capitol Hill',scope:'chip',tickers:['NVDA'],effect:'unclear',causal:false,happened:false,titleJa:'エヌビディアCEOが議会証言へ',titleEn:'Huang heads to Congress'},
  {wraps:[1],quote:'a resurgence in oil prices kept a lid on gains',scope:'market',tickers:[],effect:'down',causal:true,happened:true,titleJa:'原油高が重荷',titleEn:'Oil weighs'},
  {wraps:[2],quote:'This sentence is not in any wrap at all',scope:'market',tickers:[],effect:'up',causal:false,happened:true,titleJa:'架空の出来事',titleEn:'x'},
  {wraps:[1],quote:'U.S. Stocks Rise on Continued AI Strength',scope:'market',tickers:[],effect:'up',causal:false,happened:true,titleJa:'AI関連株で急騰',titleEn:'AI'}]});
 const r=await wrapEvents({wraps,moves,session:'2026-12-01',now,call});
 assert.deepEqual(r.events.map(e=>[e.title,e.count]),[['米政府のエヌビディア株取得の検討が報道',2],['AI関連株への買い戻しが続く',1]]);
 assert.equal(r.events[0].url,'https://w/1');
 assert.deepEqual(r.dropped.map(d=>d.why),['other-day','direction-opposite','quote-not-in-wrap','title']);
});
test('§1-5 a big-8 company ±5% after hours is card 1; the fill order: releases, results, then the largest watched-22 move',async()=>{
 const s={title:'Nvidia shares fall 8% after hours as CEO Jensen Huang resigns',publishedAt:'2026-12-01T21:10:00Z',url:'https://n/1',publisher:'Reuters',tickers:['NVDA'],titleJa:'エヌビディアのフアンCEOが辞任'};
 assert.equal(bigEightAfterHours({stories:[s],session:'2026-12-01',now})?.ticker,'NVDA');
 assert.equal(bigEightAfterHours({stories:[{...s,title:'Nvidia shares rise 2% after hours'}],session:'2026-12-01',now}),null);
 const moves={'2026-12-01':{nas100:{changePercent:-0.6},sox:{changePercent:-1.2},stocks:{NBIS:{changePercent:8.7},MU:{changePercent:1}}}};
 const b=await buildMarketPlan({feed:{eventResults:[]},stories:[s],wraps:[],now,moves,edition:{session:'2026-12-01',from:Date.parse('2026-11-30T21:00:00Z')},prevSession:'2026-11-30',lines:false,miniCall:async()=>({events:[]})});
 const cards=b.diagnostics.numbers.cards;
 assert.equal(cards[0].title,'エヌビディアのフアンCEOが辞任');assert.equal(cards[0].fill,'big8-after-hours');assert.ok(cards[0].stars<=b.diagnostics.numbers.dayStars);
 assert.ok(cards.some(c=>c.fill==='mover'&&/NBIS/.test(c.title)));
 assert.match(marketNumbers(moves['2026-12-01'],['NBIS']).join(' '),/TP大型株100 終値 −0\.6%　TP半導体40 終値 −1\.2%.*（NBIS） 終値 \+8\.7%$/,'no high or low when the bars do not carry them');
});
test('§4 RIZEL\'s line is gpt-5.4 (reasoning low) and is given the card\'s title, numbers and the wrap\'s sentence only',async()=>{
 const wraps=[{title:'Wall St ends higher as Trump weighs Nvidia stake',publisher:'Reuters',publishedAt:at('21'),url:'https://w/3',text:'Nvidia shares jumped after reports President Trump floated a government stake.'}];
 const moves={'2026-12-01':{nas100:{changePercent:1.9},sox:{changePercent:5.1},stocks:{NVDA:{changePercent:3.2}}}};
 const seen=[];
 const strongCall=async a=>{seen.push(a);return {ja:'エヌビディアに国が株主として入る話は、長く持つ人には会社の独立性という別の問いを残します。数字より先にその重さを測りたいと私は考えます。',en:'A comment.'};};
 const b=await buildMarketPlan({feed:{eventResults:[]},stories:[],wraps,now,moves,edition:{session:'2026-12-01',from:Date.parse('2026-11-30T21:00:00Z')},prevSession:'2026-11-30',lines:true,draft:(await import('../services/resolute-api/shock-redo.mjs')).draftRizel,
  miniCall:async()=>({events:[{wraps:[0],quote:'Nvidia shares jumped after reports President Trump floated a government stake.',scope:'chip',tickers:['NVDA'],effect:'up',causal:true,happened:true,titleJa:'米政府のエヌビディア株取得の検討が報道',titleEn:'Trump floats a stake in Nvidia'}]}),strongCall});
 const c=b.diagnostics.numbers.cards[0];
 assert.equal(c.title,'米政府のエヌビディア株取得の検討が報道');assert.equal(c.stars,4);assert.equal(c.evidence,'https://w/3');assert.match(c.quote,/government stake/);
 assert.ok(seen.length>=1&&seen.every(a=>a.model==='gpt-5.4'&&a.reasoning==='low'));
 const input=JSON.parse(seen[0].input);
 assert.match(input.summary,/TP大型株100 終値 \+1\.9%/);assert.match(input.summary,/市況記事の文：「Nvidia shares jumped/);
 assert.equal(input.wraps.length,0,'no other wrap text');
 assert.ok(c.line,'the line is kept');
});
const dump=new URL('./fixtures/shock-dump-1202-1204-1209.jsonl',import.meta.url);
test('offline (real wraps of 12/2, 12/4, 12/9; the wraps\' events and the line stubbed): 3 cards, ★ never above the day',{skip:!existsSync(dump)},async()=>{
 const lines=readFileSync(dump,'utf8').split('\n').filter(Boolean).map(l=>JSON.parse(l));
 for(const day of ['2026-12-02','2026-12-04','2026-12-09']){
  const r=await replayDay(lines,day,{market:true});
  assert.equal(r.cards.length,3,day);
  for(const c of r.cards)assert.ok(c.stars>=1&&c.stars<=r.dayStars,`${day} ${c.title}`);
 }
});

// The paid run of 4f6d60a (Dec 10): the 12/1 driver was dropped as 'other-day', 12/8 cited a video against NVDA's close.
test('coordinator, Dec 10: a proposal reported that day is that day\'s news; only an event scheduled for later is dropped; never against the stock; never a video',async()=>{
 const {isVideo}=await import('../services/resolute-api/shock-market.mjs');
 const wraps=[{title:'Stocks Rise on Trump Nvidia Stake Report; Huang Heads to Capitol Hill',publisher:'Bloomberg',publishedAt:at('12'),url:'https://www.youtube.com/watch?v=abc',text:'US equity futures rise after a report that President Trump floated the possibility of the government taking a stake in Nvidia.'},
  {title:'Wall St ends higher as Trump weighs Nvidia stake',publisher:'Reuters',publishedAt:at('21'),url:'https://w/3',text:'Nvidia shares jumped after reports President Trump floated a government stake.'}];
 const moves={'2026-12-01':{nas100:{changePercent:1.9},sox:{changePercent:5.1},stocks:{NVDA:{changePercent:2.8}}}};
 const ev=(o)=>({wraps:[0,1],quote:'Nvidia shares jumped after reports President Trump floated a government stake.',scope:'chip',tickers:['NVDA'],effect:'up',causal:true,happened:false,titleJa:'トランプ氏、エヌビディア政府出資案を示唆',titleEn:'Trump floats a government stake in Nvidia',...o});
 const r=await wrapEvents({wraps,moves,session:'2026-12-01',now,call:async()=>({events:[ev({}),ev({quote:'Huang Heads to Capitol Hill',wraps:[0],effect:'unclear',titleJa:'エヌビディアのフアンCEO、議会証言へ',titleEn:'Huang to testify before Congress'})]})});
 assert.deepEqual(r.events.map(e=>e.title),['トランプ氏、エヌビディア政府出資案を示唆'],JSON.stringify(r.dropped));
 assert.equal(r.events[0].url,'https://w/3','the evidence is the news wrap, never the video');
 assert.deepEqual(r.dropped.map(d=>d.why),['other-day']);
 // 12/8: 「エヌビディア反発で上昇」 while NVDA closed −0.8%.
 const down=await wrapEvents({wraps,moves:{'2026-12-01':{nas100:{changePercent:0.8},sox:{changePercent:-0.6},stocks:{NVDA:{changePercent:-0.8}}}},session:'2026-12-01',now,call:async()=>({events:[ev({scope:'market',happened:true,titleJa:'エヌビディアの反発で株高',titleEn:'Nvidia rebounds'})]})});
 assert.deepEqual(down.dropped.map(d=>d.why),['direction-opposite']);
 // Only a video names it: a news headline of the day on the same event is the evidence, else the event is left out.
 const only=[wraps[0]];
 const story={title:'Trump floats government stake in Nvidia, sources say',url:'https://n/2',publisher:'Reuters',publishedAt:at('15'),tickers:['NVDA']};
 const a=await wrapEvents({wraps:only,moves,session:'2026-12-01',now,stories:[story],call:async()=>({events:[ev({wraps:[0],quote:'US equity futures rise after a report that President Trump floated the possibility of the government taking a stake in Nvidia.'})]})});
 assert.equal(a.events[0]?.url,'https://n/2');
 const b=await wrapEvents({wraps:only,moves,session:'2026-12-01',now,stories:[],call:async()=>({events:[ev({wraps:[0],quote:'US equity futures rise after a report that President Trump floated the possibility of the government taking a stake in Nvidia.'})]})});
 assert.deepEqual(b.dropped.map(d=>d.why),['video-only']);
 assert.equal(isVideo({url:'https://www.youtube.com/watch?v=x'}),true);assert.equal(isVideo({url:'https://www.reuters.com/markets/x'}),false);
});
