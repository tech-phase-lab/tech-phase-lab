import test from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync,existsSync} from 'node:fs';
import {dayStars,cardStars,chooseCards,relatedHeadline,reportedOn,numbersMode,numbersLine} from '../services/resolute-api/shock-numbers.mjs';
import {numbersTableJa} from '../services/resolute-api/shock-redo.mjs';
import {replayDay} from '../scripts/resolute/shock-fixture-replay.mjs';

// The numbers version (owner, Dec 10 shock-numbers-1210, the 12/13 launch): no AI selects news; the ★ and the cards come from the
// measured moves and the calendars; RIZEL's line (gpt-5.4-mini) is the only AI.
test('§1 the day\'s ★ from the closes of QQQ, SPY and SOX (and the watched 22)',()=>{
 assert.equal(dayStars({ndx:-2.1,spx:-1}),5);assert.equal(dayStars({spx:2}),5);
 assert.equal(dayStars({ndx:1.6}),4);assert.equal(dayStars({sox:-4.2,ndx:-1.6}),4);assert.equal(dayStars({sox:4.0}),4);
 assert.equal(dayStars({ndx:1.1}),3);assert.equal(dayStars({sox:2.6}),3);
 assert.equal(dayStars({ndx:0.6,sox:1,watch:[5.2]}),2);assert.equal(dayStars({ndx:0.2,watch:[4.9]}),1);
});
test('§2 a card\'s ★: an index by the table on its own move, a stock ±10% ★4, ±5% ★3, else ★2',()=>{
 assert.equal(cardStars({kind:'index',key:'sox',change:5.1}),4);assert.equal(cardStars({kind:'index',key:'ndx',change:-2.6}),5);
 assert.equal(cardStars({kind:'stock',change:12.3}),4);assert.equal(cardStars({kind:'stock',change:-6.8}),3);assert.equal(cardStars({kind:'stock',change:3}),2);
});
test('§2 the cards: scheduled releases, then the watched companies\' results, then the largest moves; one per symbol',()=>{
 const moves={'2026-12-09':{ndx:{changePercent:0.6},spx:{changePercent:0.4},sox:{changePercent:3.2},stocks:{MU:{changePercent:1.2},NVDA:{changePercent:2.1},AVGO:{changePercent:-0.5},ALAB:{changePercent:-6.1}}}};
 const cards=chooseCards({moves,session:'2026-12-09',prevSession:'2026-12-08',feed:{eventResults:[]},stories:[],edition:{from:Date.parse('2026-12-08T23:00:00Z'),session:'2026-12-09'},now:new Date('2026-12-09T21:30:00Z')});
 assert.equal(cards.length,3);
 assert.equal(cards[0].key,'event:fomc','the FOMC on its calendar date comes first');
 assert.equal(cards[1].key,'AVGO','Broadcom reported on 12/9 (the earnings calendar)');
 assert.equal(cards[2].key,'ALAB','then the largest move (|−6.1%| > SOX 3.2%)');
 assert.equal(reportedOn('MU','2026-12-09','2026-12-08'),false);
});
test('§2 the related headline: the event most articles cover, never one against the move; none → the line is left out',()=>{
 const at='2026-12-03T16:00:00.000Z',s=(title,tickers=['NBIS'])=>({title,publishedAt:at,url:`https://news.example/${encodeURIComponent(title)}`,publisher:'X',tickers});
 const stories=[s('Nebius signs $3B AI cloud deal with Meta'),s('Nebius stock soars on $3B Meta AI cloud deal'),s('Nebius shares jump after Meta signs AI cloud deal'),s('Nebius stock falls as investors take profits')];
 const r=relatedHeadline(stories,{ticker:'NBIS',kind:'stock',change:12.3,session:'2026-12-03'});
 assert.match(r.headline.title,/Meta/);assert.ok(r.articles>=2);
 const against=relatedHeadline([s('Nebius stock falls as investors take profits')],{ticker:'NBIS',kind:'stock',change:12.3,session:'2026-12-03'});
 assert.equal(against.headline,null);assert.equal(against.why,'direction-opposite');
 assert.equal(relatedHeadline([],{ticker:'NBIS',kind:'stock',change:1,session:'2026-12-03'}).why,'no-headline-in-session');
 assert.equal(numbersLine({change:7.6,high:8.1,low:1.2}),'終値 +7.6%　一番上げた時 +8.1%　一番下げた時 +1.2%');
});
test('the numbers version is chosen by RESOLUTE_SHOCK_MODE=numbers only',()=>{
 assert.equal(numbersMode({RESOLUTE_SHOCK_MODE:'numbers'}),true);assert.equal(numbersMode({}),false);
});
const dump=new URL('./fixtures/shock-dump-1202-1204-1209.jsonl',import.meta.url);
test('offline (real dumps of 12/2, 12/4, 12/9; line model stubbed): three cards a day, titles are a name and a number, never a cause',{skip:!existsSync(dump)},async()=>{
 const lines=readFileSync(dump,'utf8').split('\n').filter(Boolean).map(l=>JSON.parse(l));
 const rows=[];
 for(const day of ['2026-12-02','2026-12-04','2026-12-09']){
  const r=await replayDay(lines,day,{numbers:true});
  assert.equal(r.cards.length,3,day);
  for(const c of r.cards){assert.match(c.title,/[+\-−]\d+(?:\.\d+)?%|利上げ|利下げ|据え置き/,c.title);assert.ok(!/原因|で上昇|で下落|を受けて/.test(c.title));}
  rows.push({day,session:r.session,cards:r});
 }
 const t=numbersTableJa(rows.map(r=>({day:r.day,session:r.session,cards:r.cards})));
 assert.match(t,/その日の★/);
});
