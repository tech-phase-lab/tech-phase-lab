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
 // No Japanese title stored: said so, with the English headline for the card's one translation (owner, Dec 10).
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

// The failed paid run of 6d9b22c (Dec 10): killed at 897 MB, empty headlines, no high/low for SNDK/ALAB, lines dropped for `shape`.
test('owner, Dec 10: no stored Japanese headline → ONE gpt-5.4-mini translation per card with the site\'s spellings; nothing else',async()=>{
 const {buildNumbersPlan,cardGlossary,CARD_TRANSLATE_MODEL}=await import('../services/resolute-api/shock-numbers.mjs');
 const at='2026-12-03T16:00:00.000Z',s=(title,tickers)=>({title,publishedAt:at,url:`https://news.example/${encodeURIComponent(title)}`,publisher:'X',tickers});
 const stories=[s('Nebius signs $3B AI cloud deal with Meta',['NBIS']),s('Nebius stock soars on $3B Meta AI cloud deal',['NBIS']),s('SanDisk shares jump as memory prices climb',['SNDK']),s('Unrelated story about Ford',['F'])];
 const moves={'2026-12-03':{ndx:{changePercent:0.2},spx:{changePercent:0.1},sox:{changePercent:0.3},stocks:{NBIS:{changePercent:12.3},SNDK:{changePercent:9.1},MU:{changePercent:1}}}};
 const calls=[];
 const translate=async a=>{calls.push(a);return a.titles.map(t=>/Nebius/.test(t)?'ネビウス、メタと30億ドルのAIクラウド契約':null);};
 const b=await buildNumbersPlan({feed:{eventResults:[]},stories,now:new Date('2026-12-04T06:30:00+09:00'),moves,edition:{session:'2026-12-03',from:Date.parse('2026-12-02T21:00:00Z')},prevSession:'2026-12-02',lines:true,draft:async()=>null,translate,call:async()=>{throw Error('NO_AI');}});
 const cards=b.diagnostics.numbers.cards;
 assert.ok(calls.length<=3&&calls.every(c=>c.titles.length===1&&c.model==='gpt-5.4-mini'),JSON.stringify(calls.map(c=>[c.titles,c.model])));
 assert.equal(CARD_TRANSLATE_MODEL,'gpt-5.4-mini');
 const nb=cards.find(c=>/NBIS/.test(c.title));assert.equal(nb.headline,'ネビウス、メタと30億ドルのAIクラウド契約');assert.equal(nb.translated,true);
 const sn=cards.find(c=>/SNDK/.test(c.title));assert.equal(sn.headline,null);assert.equal(sn.omitted,'translation-failed','a failed translation leaves the line out');
 assert.match(cardGlossary('GEV'),/ウォーシュ/);assert.match(cardGlossary(),/GEベルノバ/);
});
test('owner, Dec 10: a high or low the bars do not carry is left out (the close only); the bars reach back two months',async()=>{
 const {withCardBars,CARD_BAR_ROWS}=await import('../services/resolute-api/shock-numbers.mjs');
 assert.equal(numbersLine({change:5.0,intraday:5.9}),'終値 +5.0%','no estimate from the stored intraday move');
 assert.equal(numbersLine({change:15.4,high:null,low:null}),'終値 +15.4%');
 assert.ok(CARD_BAR_ROWS>=30,'8 rows did not reach 11/28 from 12/10');
 // A two-month answer: 11/28 is read for SNDK and ALAB (both in the batch).
 const days=['2026-12-09','2026-12-08','2026-12-05','2026-12-04','2026-12-03','2026-12-02','2026-12-01','2026-11-28','2026-11-26','2026-11-25'];
 const rows=days.map((d,i)=>({datetime:d,open:'100',high:String(110-i),low:String(95-i),close:String(i===7?115.4:100)}));
 let asked=null;
 const fetcher=async u=>{asked=new URL(u);const syms=asked.searchParams.get('symbol').split(',');return {ok:true,json:async()=>Object.fromEntries(syms.map(x=>[x,{values:rows}]))};};
 const read=withCardBars(async()=>({}),{apiKey:'k',fetcher,log:()=>{}});
 const m=await read(['2026-11-28']);
 assert.equal(asked.searchParams.get('outputsize'),String(CARD_BAR_ROWS));
 assert.ok(m['2026-11-28'].bars.SNDK&&m['2026-11-28'].bars.ALAB,'SNDK and ALAB have bars on 11/28');
 assert.equal(m['2026-11-28'].bars.SNDK.change,15.4);
});
test('Dec 10 memory: the related headline over 4,000 headlines builds no date formatter per headline (fast, small)',()=>{
 const titles=['Nvidia rallies','Chip stocks surge on AI demand','Ford recalls trucks','SanDisk shares jump'];
 const stories=Array.from({length:4000},(_,i)=>({title:`${titles[i%4]} ${i}`,publishedAt:new Date(Date.parse('2026-11-25T00:00:00Z')+i*300000).toISOString(),url:`https://news.example/${i}`,tickers:i%4===3?['SNDK']:[]}));
 const t=Date.now(),before=process.memoryUsage().rss;
 for(const k of ['sox','SNDK','NBIS'])relatedHeadline(stories,{ticker:k==='sox'?null:k,kind:k,change:5,session:'2026-11-28'});
 assert.ok(Date.now()-t<3000,`${Date.now()-t} ms`);
 assert.ok(process.memoryUsage().rss-before<150*1048576,'well under the 1 GB container');
});
test('Dec 10: the site feed\'s Japanese headline (translationJa) is read as stored; the card line is told the card\'s length rule',async()=>{
 const {storedJa}=await import('../services/resolute-api/shock-redo.mjs');
 const {RIZEL_NUMBERS_NOTE}=await import('../services/resolute-api/shock-numbers.mjs');
 assert.equal(storedJa({title:'Nebius deal',translationJa:'ネビウスがメタと契約'}),'ネビウスがメタと契約');
 assert.equal(storedJa({title:'x',shortTitleJa:'短い見出し'}),'短い見出し');
 assert.equal(storedJa({title:'x',translationJa:'English only'}),null);
 assert.match(RIZEL_NUMBERS_NOTE,/60 to 100/);
});

// The 4-day run of 4d58509 (Dec 10): junk related headlines, 「BE」 without a name, 2 lines of 12 (echo, title-echo, shape).
test('coordinator, Dec 10: listicles, roundups, forecasts and opinion are never a related headline; a bearish headline never on an up card',async()=>{
 const {headlineJunk,headlineLean,cardCompanyName}=await import('../services/resolute-api/shock-numbers.mjs');
 const junk=[['5 Stocks to Buy Before Year-End as Market Jitters Rise','市場に警戒感、年末に買う5銘柄',['ALAB']],
  ['SanDisk, Bloom Energy, Marvell: stocks reflecting today\'s market','SanDisk、Bloom、Marvell…など今日の相場を映す銘柄',['SNDK','BE','MRVL']],
  ['Anthropic, Nvidia, Bloom Energy and what they say about the market','アンソロピック、NVIDIA、ブルーム…が示す市場動向',['NVDA','BE']],
  ['If Palantir hits a $1 trillion market cap, how much could you make?','パランティアが時価総額1兆ドルならいくら稼げるか',['PLTR']]];
 for(const [t,j,tickers] of junk)assert.ok(headlineJunk({title:t,publisher:'X',tickers},j),t);
 for(const [t,j] of [['Nebius signs $3 billion AI cloud deal with Meta','ネビウス、メタと30億ドルのAIクラウド契約'],['Micron raises revenue forecast on strong AI memory demand','マイクロン、AIメモリー需要で売上見通しを引き上げ']])assert.equal(headlineJunk({title:t,publisher:'Reuters',tickers:[]},j),null,t);
 assert.notEqual(headlineLean('Memory chip boom over? NAND prices fall','メモリーチップ好況は終了か、NAND価格が下落'),'up');
 const at='2026-12-03T16:00:00.000Z',s=(title,titleJa)=>({title,titleJa,publishedAt:at,url:`https://news.example/${encodeURIComponent(title)}`,publisher:'Reuters',tickers:['SNDK']});
 const r=relatedHeadline([s('NAND prices slide as memory chip boom cools','NAND価格が下落、メモリー好況は終了か'),s('SanDisk NAND prices drop','サンディスク、NAND価格が下落'),s('SanDisk wins $2 billion enterprise SSD order','サンディスク、20億ドルのSSD受注')],{ticker:'SNDK',kind:'stock',change:12.3,session:'2026-12-03'});
 assert.equal(r.headline?.titleJa,'サンディスク、20億ドルのSSD受注','the bearish event (more articles) is skipped on +12.3%');
 const only=relatedHeadline([s('5 Stocks to Buy Before Year-End','年末に買う5銘柄')],{ticker:'SNDK',kind:'stock',change:12.3,session:'2026-12-03'});
 assert.equal(only.headline,null);assert.equal(only.why,'no-news-headline');
 assert.equal(cardCompanyName('BE'),'ブルーム・エナジー');assert.equal(cardCompanyName('SNDK'),'サンディスク');assert.equal(cardCompanyName('NVDA'),'エヌビディア');assert.equal(cardCompanyName('AMD'),'AMD');
});
test('coordinator, Dec 10: a card line may name the card\'s company and numbers (echo, title-echo relaxed); a short line is redrafted with the counts',async()=>{
 const {cardCandidate,cardLine,CARD_RELAXED}=await import('../services/resolute-api/shock-numbers.mjs');
 const {draftRizel}=await import('../services/resolute-api/shock-redo.mjs');
 const {redoLineIssues}=await import('../lib/resolute/shock-redo.ts');
 assert.deepEqual([...CARD_RELAXED],['echo','title-echo']);
 const rel={headline:{title:'Nebius signs $3 billion AI cloud deal with Meta',titleJa:'ネビウス、メタと30億ドルのAIクラウド契約',url:'https://news.example/n',publishedAt:'2026-12-03T16:00:00Z',publisher:'Reuters'},articles:2};
 const c=cardCandidate({key:'NBIS',kind:'stock',ticker:'NBIS',change:12.3,numbers:{change:12.3,high:13.1,low:2.0}},{day:'2026-12-04',session:'2026-12-03',stories:[],rel});
 const short='ネビウスの+12.3%は大きな数字ですが、長期では中身が大事です。';
 const good='ネビウスの+12.3%は一晩の数字としては大きいです。長く持つ人にとって大事なのは、メタとの契約が利益に変わるまでの年数の方だと私は見ています。';
 const facts={title:c.cand.ja.title,summary:c.cand.ja.content,titleEn:c.cand.en.title,measured:[],others:[],recent:[]};
 assert.ok(redoLineIssues({ja:good,en:'x'},facts).includes('title-echo'),'a story line would be refused for naming the card');
 const run=async seq=>{const seen=[];const call=async a=>{seen.push(a.instructions);return {ja:seq.shift()??'',en:'A comment.'};};
  const l=await cardLine({cand:c.cand,draft:draftRizel,others:[],recent:[],budgetPool:null,now:new Date('2026-12-04T06:30:00+09:00'),fetcher:null,call,log:()=>{}});return {l,seen};};
 const a=await run([short,good]);
 assert.equal(a.l?.ja,good);assert.equal(a.seen.length,2);
 assert.match(a.seen[1],/has 33 Japanese characters/);assert.match(a.seen[1],/MUST have 60 to 100 characters/);assert.match(a.seen[1],/27 or more characters longer/);
 assert.match(a.seen[0],/CARD OF NUMBERS/);
 const b=await run([short,short]);assert.equal(b.l,null,'the length rule itself is not relaxed');assert.equal(b.seen.length,2,'one redraft only');
});
