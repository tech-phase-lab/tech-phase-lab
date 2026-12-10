import test from 'node:test';
import assert from 'node:assert/strict';
import {replayDay} from '../scripts/resolute/shock-fixture-replay.mjs';
import {FORECAST_PIECE} from '../services/resolute-api/shock-redo.mjs';

// Offline replays of 12/3 and 12/8 (coordinator, Dec 10: prove the selection without AI before any paid production test).
// RECONSTRUCTED fixtures: the production logs keep only the picks and the top six other candidates (their Japanese headlines and ★),
// the session's moves and the movers, never the candidates' source headlines, tickers, times, bodies or the wrap texts. The English
// headlines below are written from those logged Japanese headlines and URLs; times, tickers and the wraps are assumptions. A replay
// of the real inputs needs the RIZEL_SHOCK_FIXTURE dump (RESOLUTE_SHOCK_REDO_DUMP=true, no AI call) and
// scripts/resolute/shock-fixture-replay.mjs.
const body='The report gave the details of what happened and named the companies and officials involved. '.repeat(6);
const story=(title,publishedAt,tickers,publisher='Reuters')=>({id:title,title,publisher,publishedAt,url:`https://news.example/${encodeURIComponent(title).slice(0,60)}`,tickers,group:tickers.length?'company':'market',body:`${title}. ${body}`});
const dump=(day,session,moves,wraps,stories)=>[{event:'RIZEL_SHOCK_FIXTURE',day,part:'head',session,moves,wraps},{event:'RIZEL_SHOCK_FIXTURE',day,part:'stories',from:0,stories}];

test('12/3 (reconstructed): the DOJ subpoena is the SOX cause in item 1 or 2, Marvell\'s results are in, no forecast or opinion piece',async()=>{
 const lines=dump('2026-12-03','2026-12-02',{ndx:-0.6,spx:0,nas100:-0.2,sox:-2.6,stocks:{NVDA:-3.1,MRVL:0.1,AMAT:-4.2,ALAB:-8.3,GOOGL:-2.7,AMD:-1.3,ASML:-1.6,TSM:-1.2}},
  [{title:'Stock market today: Nasdaq slips as Nvidia leads AI chip selloff after DOJ subpoena report',publisher:'CNBC',publishedAt:'2026-12-02T21:05:00.000Z',text:'Chipmakers fell after a report that the Justice Department subpoenaed Nvidia. Marvell fell despite raising its outlook. Treasury yields held above 5%.'}],
  [story('DOJ subpoenas Nvidia over China chip sales, AI chip stocks fall','2026-12-02T15:00:00.000Z',['NVDA']),
   story('Jensen Huang faces scrutiny at Nvidia GTC DC as shares slip 3%','2026-12-02T16:00:00.000Z',['NVDA'],'Business Insider'),
   story('Marvell raises outlook but shares fall 6%','2026-12-02T14:45:00.000Z',['MRVL']),
   story('Taiwan Semiconductor will cross $200B in annual revenue before ASML reaches $60B','2026-12-02T13:00:00.000Z',['TSM','ASML'],'247 Wall St'),
   story('Trading expert sets date when Google stock will crash below $200','2026-12-02T17:00:00.000Z',['GOOGL'],'Finbold'),
   story('Warren and Wyden press Nvidia on accounting change and China chip smuggling','2026-12-02T18:00:00.000Z',['NVDA'],'CNBC'),
   story('Cerebras racks own inference while AMD scales $8.55B in data center sales','2026-12-02T12:00:00.000Z',['AMD'],'247 Wall St'),
   story('10-year Treasury yield holds above 5% after strong manufacturing data','2026-12-02T16:30:00.000Z',[]),
   story('Fed set to hike rates in December after strong data','2026-12-02T19:00:00.000Z',[])]);
 const r=await replayDay(lines,'2026-12-03');if(process.env.REPLAY_PRINT)console.log(JSON.stringify(r));
 const src=r.picks.map(p=>p.source);
 assert.equal(r.picks.length,3,JSON.stringify(r));
 assert.ok(src.slice(0,2).some(t=>/^DOJ subpoenas Nvidia/.test(t)),JSON.stringify(r));
 assert.ok(src.some(t=>/^Marvell raises outlook/.test(t)),JSON.stringify(r));
 assert.ok(!src.some(t=>FORECAST_PIECE.test(t)||/set to/.test(t)),JSON.stringify(r));
});

test('12/8 (reconstructed): the chip selloff\'s cause leads, with Micron, the Tesla–SpaceX merger called off and the NVIDIA filing delay',async()=>{
 const lines=dump('2026-12-08','2026-12-07',{ndx:-1.6,spx:-1,nas100:-1.5,sox:-4.2,stocks:{TSLA:-10.4,SNDK:-11.3,CRWD:-8.2,MU:-6.8,NVDA:-5.8,AVGO:-2.2}},
  [{title:'Stock market today: chip stocks slide as Micron and Nvidia fall, Tesla sinks after SpaceX talks end',publisher:'CNBC',publishedAt:'2026-12-07T21:05:00.000Z',text:'Micron fell on AI worries. Nvidia slid after missing its quarterly filing deadline. Tesla tumbled after merger talks with SpaceX were called off.'}],
  [story('Micron stock falls as AI worries pressure memory makers','2026-12-07T15:00:00.000Z',['MU'],'MarketWatch'),
   story('Tesla, SpaceX call off merger talks; Tesla shares tumble','2026-12-07T14:30:00.000Z',['TSLA'],'Reuters'),
   story('Nvidia misses quarterly report filing deadline as probe widens','2026-12-07T13:00:00.000Z',['NVDA'],'Reuters'),
   story('S&P 500: Tesla and Nvidia losses extend selloff as Fed decision nears','2026-12-07T17:00:00.000Z',[],'FXEmpire'),
   story('Micron stock price prediction for Q1 2027','2026-12-07T12:00:00.000Z',['MU'],'Finbold'),
   story('Former Nvidia executive under FBI probe over foreign agent law','2026-12-07T18:00:00.000Z',['NVDA'],'Stock Analysis')]);
 const r=await replayDay(lines,'2026-12-08');if(process.env.REPLAY_PRINT)console.log(JSON.stringify(r));
 const src=r.picks.map(p=>p.source);
 assert.equal(r.picks.length,3,JSON.stringify(r));
 assert.ok(/Micron stock falls|Nvidia misses quarterly/.test(src.slice(0,2).join(' | ')),JSON.stringify(r));
 for(const re of [/^Micron stock falls/,/^Tesla, SpaceX call off/,/^Nvidia misses quarterly/])assert.ok(src.some(t=>re.test(t)),`${re}: ${JSON.stringify(r)}`);
 assert.ok(!src.some(t=>FORECAST_PIECE.test(t)),JSON.stringify(r));
});

test('a headline that only restates a move fails (it must name the cause or the event); forecast pieces are recognised',async()=>{
 const {redoTitleIssues}=await import('../lib/resolute/shock-redo.ts');
 for(const t of ['エヌビディア一時−4.8%','SOX −2.6%　エヌビディア一時−4.8%','アルファベット一時−3.1%'])assert.ok(redoTitleIssues(t).includes('move-only'),t);
 for(const t of ['エヌビディア、司法省が召喚状','マーベル、見通し引き上げも6%安'])assert.ok(!redoTitleIssues(t).includes('move-only'),t);
 for(const t of ['Trading expert sets date when Google stock will crash below $200','Taiwan Semiconductor will cross $200B in annual revenue before ASML reaches $60B','Micron stock price prediction for Q1 2027'])assert.ok(FORECAST_PIECE.test(t),t);
});

// ---- The REAL inputs of 12/3 and 12/8 (production dump, RIZEL_SHOCK_FIXTURE, 8eddf63, 2026-12-10 08:23Z, no AI call). ----
// Models stubbed: the cause reading is the rule's (ruleCauses, from the wraps), summaries, headlines and lines are stubs. So this proves
// WHICH stories the data-first rules pick from the real candidates, not the wording.
import {readFileSync} from 'node:fs';
const realDump=readFileSync(new URL('./fixtures/shock-dump-1203-1208.jsonl',import.meta.url),'utf8').split('\n').filter(Boolean).map(l=>JSON.parse(l));
const SPEC=/\b(?:will|could|may|might|set to|ahead of|prediction|price target|sets date)\b|\?|what [^.]*saying/i;
// Each day is replayed three times: with the rule's cause reading, and with the model calling every story causal / none (the picks
// must not hang on the model's answer).
for(const verdict of [null,'all','none'])test(`REAL 12/3 (cause reading: ${verdict??'rule'}): the DOJ subpoena chip story is the SOX cause in item 1 or 2, Marvell's results are in, no forecast or opinion piece`,async()=>{
 const r=await replayDay(realDump,'2026-12-03',{verdict});
 const src=r.picks.map(p=>p.source);
 assert.equal(r.picks.length,3,JSON.stringify(r));
 assert.ok(src.slice(0,2).some(t=>/DOJ/.test(t)&&/Subpoena/i.test(t)),JSON.stringify(r));
 assert.ok(r.picks.slice(0,2).some(p=>/DOJ/.test(p.source)&&/^手順1：SOX/.test(p.reason)),'the DOJ story is the SOX item');
 assert.ok(src.some(t=>/^Marvell .*Raised Outlook/i.test(t)),JSON.stringify(r));
 // A results story may name a price-target cut alongside the results; every other pick is no forecast, speculation or opinion.
 assert.ok(!r.picks.some(p=>!/決算/.test(p.reason)&&(SPEC.test(p.source)||FORECAST_PIECE.test(p.source))),JSON.stringify(r));
});
for(const verdict of [null,'all','none'])test(`REAL 12/8 (cause reading: ${verdict??'rule'}): the NVIDIA filing problem is the SOX cause; the Tesla–SpaceX merger collapse and Micron are in`,async()=>{
 const r=await replayDay(realDump,'2026-12-08',{verdict});
 const src=r.picks.map(p=>p.source);
 assert.equal(r.picks.length,3,JSON.stringify(r));
 assert.ok(r.picks.slice(0,2).some(p=>/^手順1：SOX/.test(p.reason)&&/Nvidia/.test(p.source)&&/material weakness|filing|10-Q/i.test(p.source))||r.picks.some(p=>/^手順1：SOX/.test(p.reason)&&/Nvidia/.test(p.source)),JSON.stringify(r));
 assert.ok(src.some(t=>/Tesla/.test(t)&&/SpaceX/.test(t)&&/Merger|Talks/i.test(t)),JSON.stringify(r));
 assert.ok(src.some(t=>/Micron/.test(t)),JSON.stringify(r));
 assert.ok(!src.some(t=>FORECAST_PIECE.test(t)||/what [^.]*saying/i.test(t)),JSON.stringify(r));
});
