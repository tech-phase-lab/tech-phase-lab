import test from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync,existsSync} from 'node:fs';
import {dayStars,cardStars,chooseCards,relatedHeadline,reportedOn,reportOf,numbersMode,numbersLine,leadIndexCard} from '../services/resolute-api/shock-numbers.mjs';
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
 // Broadcom reported on 12/9 AFTER the close: its card is the next session's (the reaction), not 12/9's (coordinator, Dec 10).
 assert.equal(cards[1].key,'ALAB','then the largest move (|−6.1%| > SOX 3.2%)');
 assert.equal(reportedOn('AVGO','2026-12-09','2026-12-08'),false);
 assert.equal(reportedOn('AVGO','2026-12-10','2026-12-09'),true);assert.ok(reportOf('AVGO','2026-12-10','2026-12-09'));
 assert.equal(reportedOn('MU','2026-12-09','2026-12-08'),false);
 const next=chooseCards({moves:{'2026-12-10':{ndx:{changePercent:0.3},sox:{changePercent:1},stocks:{AVGO:{changePercent:-4.1}}}},session:'2026-12-10',prevSession:'2026-12-09',feed:{eventResults:[]},stories:[],edition:{from:Date.parse('2026-12-09T23:00:00Z'),session:'2026-12-10'},now:new Date('2026-12-10T21:30:00Z')});
 const avgo=next.find(c=>c.key==='AVGO');assert.ok(avgo,JSON.stringify(next.map(c=>c.key)));assert.equal(avgo.kind,'results');assert.equal(avgo.report.afterClose,true);assert.equal(next[0].key,'event:cpi','the CPI of 12/10 (the calendar) comes first');
 // The lead index card (switchable, held for the owner): on a ★3+ day the index that moved most, right after the releases.
 const lead=chooseCards({moves:{'2026-12-03':{ndx:{changePercent:0.9},sox:{changePercent:5.0},stocks:{SNDK:{changePercent:12.3},NBIS:{changePercent:12.3}}}},session:'2026-12-03',prevSession:'2026-12-02',feed:{eventResults:[]},stories:[],edition:{from:Date.parse('2026-12-02T23:00:00Z'),session:'2026-12-03'},now:new Date('2026-12-03T21:30:00Z'),leadIndex:true});
 assert.equal(lead[0].key,'sox');assert.equal(leadIndexCard({}),true,'on by default');assert.equal(leadIndexCard({RESOLUTE_SHOCK_INDEX_CARD:'off'}),false);
});
test('§2 the related headline: the event most articles cover, never one against the move; none → the line is left out',()=>{
 const at='2026-12-03T16:00:00.000Z',s=(title,tickers=['NBIS'],titleJa='ネビウス、メタとAIクラウド契約')=>({title,titleJa,publishedAt:at,url:`https://news.example/${encodeURIComponent(title)}`,publisher:'X',tickers});
 const stories=[s('Nebius signs $3B AI cloud deal with Meta'),s('Nebius stock soars on $3B Meta AI cloud deal'),s('Nebius shares jump after Meta signs AI cloud deal'),s('Nebius stock falls as investors take profits')];
 const r=relatedHeadline(stories,{ticker:'NBIS',kind:'stock',change:12.3,session:'2026-12-03'});
 assert.match(r.headline.title,/Meta/);assert.equal(r.headline.titleJa,'ネビウス、メタとAIクラウド契約');assert.ok(r.articles>=2);
 // No Japanese title stored: the line is left out (no new AI call).
 assert.equal(relatedHeadline([s('Nebius signs $3B AI cloud deal with Meta',['NBIS'],null)],{ticker:'NBIS',kind:'stock',change:12.3,session:'2026-12-03'}).why,'no-japanese-title');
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
