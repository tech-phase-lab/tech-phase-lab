import test from 'node:test';
import assert from 'node:assert/strict';
import {SUMMARY_QUESTION,parseRiskArticle} from '../lib/resolute/risk.ts';
import {BIG_TECH_TICKERS,priorityRank} from '../lib/resolute/shock-priority.ts';
import {SHOCK_WATCH_TICKERS} from '../services/resolute-api/rizel-report-source.mjs';
import {buildRedoPlan,offUniverse,selectionGate,publishedEvent,gatePlan,PREVIEW_STORY} from '../services/resolute-api/shock-redo.mjs';

// Owner, Dec 15 (12/15 edition): 「3つ目いらないな。じゃなくて、NVDAの件か、オラクルの決算に関して述べるべきじゃない？
// ネットフリックスの記事結構出てくるけど別にハイテクでもないしな。」

// The Netflix headlines of the 12/15 run (RIZEL_SHOCK_DEDUPE, 2026-12-14 21:03Z) and other non-tech consumer stories.
const NETFLIX=[
 {title:'Netflix set for biggest live sports push with World Cup rights deal',tickers:['NFLX']},
 {title:'Mamdani blasts Netflix for sticking World Cup behind paywall after $4 billion deal',tickers:['NFLX']},
 {title:'Netflix shares tumble after Warner Bros. bid raised',tickers:['NFLX']},
 {title:'Netflix stock falls 6% as subscriber growth slows',tickers:[]},
];
test('Dec 15: a story about consumer media, entertainment or retail companies only is outside the universe',()=>{
 for(const c of NETFLIX)assert.equal(offUniverse(c),true,c.title);
 assert.equal(offUniverse({title:'Disney and Warner Bros. Discovery talk merger',tickers:[]}),true);
 assert.equal(offUniverse({title:'Walmart raises holiday sales forecast',tickers:['WMT']}),true);
 // The Japanese headline the reader sees counts too.
 assert.equal(offUniverse({title:'Streaming giant raises prices',tickers:[],ja:'ネットフリックス、料金を値上げ'}),true);
});
test('Dec 15: tech stories, and a consumer story about AI, chips or cloud, stay in the universe',()=>{
 for(const c of [
  {title:'Nvidia shares slide as Lutnick testimony nears',tickers:['NVDA']},
  {title:'Oracle beats on earnings and guidance as cloud revenue jumps 80%',tickers:['ORCL']},
  {title:'Micron Heads Into Q1 Earnings After A Wave Of Price Target Cuts',tickers:['MU']},
  {title:'Netflix taps Nvidia chips for its recommendation engine',tickers:['NFLX','NVDA']},
  {title:'Walmart rolls out AI shopping agent',tickers:['WMT']},
  {title:'Fed holds rates steady',tickers:[]},
 ])assert.equal(offUniverse(c),false,c.title);
});
test('Dec 15: Netflix is no longer must-capture big-tech news nor a watched ticker',()=>{
 assert.ok(!BIG_TECH_TICKERS.has('NFLX'));assert.ok(!SHOCK_WATCH_TICKERS.includes('NFLX'));
 for(const t of ['NVDA','ORCL','MU','AVGO','AMD','TSM'])assert.ok(BIG_TECH_TICKERS.has(t),t);
 assert.equal(priorityRank(NETFLIX[0].title),null,'a Netflix deal is not big-tech hard news');
 assert.notEqual(priorityRank('Nvidia faces export probe over Megaspeed shipments'),null);
});
test('Dec 15: the one selection gate drops a Netflix story on every path, even next to nothing and with a strong move',()=>{
 for(const c of NETFLIX)assert.equal(selectionGate({id:'n',...c},{strong:()=>true}),'off-universe',c.title);
 assert.equal(selectionGate({id:'o',title:'Oracle beats on earnings and guidance as cloud revenue jumps 80%',tickers:['ORCL']}),null);
 // The 06:00 final plan reads the same gate: a stored Netflix entry is dropped, the owner's own pick is kept as the owner left it.
 const candidates=[
  {id:'a',source:{title:'Nvidia shares slide as Lutnick testimony nears',tickers:['NVDA']},ja:{title:'エヌビディア株が下落'}},
  {id:'b',source:{title:NETFLIX[0].title,tickers:['NFLX']},ja:{title:'ネットフリックス、W杯放映権で攻勢'}},
  {id:'c',source:{title:NETFLIX[3].title,tickers:['NFLX']},ja:{title:'ネットフリックス株が下落'}},
 ];
 const out=gatePlan([{id:'a'},{id:'b'},{id:'c',owner:{picked:true}}],{candidates});
 assert.deepEqual(out.planned.map(p=>p.id),['a','c']);assert.deepEqual(out.dropped,[{id:'b',why:'off-universe'}]);
});
test('Dec 15: an earlier earnings preview never stands for the results themselves (Oracle, Micron)',()=>{
 const preview={title:'Memory Giant Micron Stock Rallies With Earnings Due; Oracle, Nike Also On Deck',tickers:['MU']};
 assert.ok(PREVIEW_STORY.test(preview.title));
 assert.equal(publishedEvent([preview],{title:'Micron beats estimates as memory prices soar',tickers:['MU']}),null);
 assert.equal(publishedEvent([preview],{title:'Oracle beats on earnings and guidance as cloud revenue jumps 80%',tickers:['ORCL']}),null);
 // Another preview of the same results is still the same story; results already published still block a second results story.
 assert.equal(publishedEvent([preview],{title:'Micron Heads Into Q1 Earnings After A Wave Of Price Target Cuts',tickers:['MU']}),preview);
 const beat={title:'Broadcom beats estimates on AI revenue',tickers:['AVGO']};
 assert.equal(publishedEvent([beat],{title:'Broadcom shares fall after earnings',tickers:['AVGO']}),beat);
});

// End to end: the 12/15 shape. Netflix's own stock moved −6% on must-capture words (a measured shock before Dec 15) next to an Nvidia story.
const Q=SUMMARY_QUESTION.ja;
const row=(title,publishedAt,{tickers=[],lane='company'}={})=>({title,bodyEn:`${title}. The report gave the details of what happened, named the companies, and said investors reacted during the session.`,url:`https://news.example/${encodeURIComponent(title).slice(0,60)}`,publishedAt,publisher:'StockAnalysis',tickers,lane,sentiment:'neutral'});
const feedOf=items=>({ok:true,enabled:false,items:[],officialUpdates:[],reportUpdates:items,reportCoverage:{configured:true,marketLane:true}});
const NOW=new Date('2026-12-01T21:00:00Z');
const MOVES={'2026-12-01':{nas100:{previousDate:'2026-11-30',changePercent:-0.6,typicalPercent:0.9,up:30,down:70,total:100},sox:{previousDate:'2026-11-30',changePercent:-0.8,typicalPercent:2,up:10,down:30,total:40},fear:{level:19,previousLevel:18},
 stocks:{NFLX:{previousDate:'2026-11-30',changePercent:-6.2,typicalPercent:1.8},NVDA:{previousDate:'2026-11-30',changePercent:-4.4,typicalPercent:1.8}}}};
const STORIES=[
 row('Netflix shares tumble after Warner Bros. bid raised','2026-12-01T17:10:00.000Z',{tickers:['NFLX']}),
 row('Nvidia shares tumble as export probe widens','2026-12-01T18:00:00.000Z',{tickers:['NVDA']}),
];
const JA={Netflix:['ネットフリックス株が急落','ネットフリックスは買収提案の引き上げを受けて株価が大きく下がりました。'],Nvidia:['エヌビディア、輸出調査の拡大で株価急落','エヌビディアは輸出を巡る調査が広がり、株価が大きく下がりました。']};
const summarize=async c=>{const [title,content]=JA[c.title.split(' ')[0]];
 return parseRiskArticle({id:c.id,url:c.url,publishedAt:c.publishedAt,market:c.market,stars:null,quoteId:null,ja:{title,source:'StockAnalysis',content:`${content}\n${Q}`,date:'2026年12月2日'},en:{title:c.title,source:'StockAnalysis',content:`Reported.\n${SUMMARY_QUESTION.en}`,date:'December 1, 2026'}});};
const LINES={'ネットフリックス株が急落':'ネットフリックスの急落は買収合戦の熱を映す話です。決めた配分はそのままで十分だ。','エヌビディア、輸出調査の拡大で株価急落':'エヌビディアの調査拡大は規制の重さを映す話です。私は持ち株の比重を確かめるだけにします。'};
const draft=async({article})=>({ja:LINES[article.ja.title]??'米国株の話です。',en:'x',by:'ai'});
const judge=async({stories})=>({by:'ai',verdicts:stories.map((s,i)=>({key:`s${i+1}`,causal:true,adjust:0,movedIndex:false,rehash:false,eventDate:'',reason:{ja:'この会社の株価が大きく動きました',en:'x'}}))});
test('Dec 15: a Netflix shock never takes a place; the tech story does',async()=>{
 const built=await buildRedoPlan({feed:feedOf(STORIES),now:NOW,moves:MOVES,judge,summarize,draft});
 const titles=built.planned.map(p=>built.candidates.find(c=>c.id===p.id).source.title);
 assert.deepEqual(titles,['Nvidia shares tumble as export probe widens']);
 assert.ok(!built.candidates.some(c=>/Netflix/.test(c.source.title)),'Netflix is not even a candidate');
 assert.equal(built.diagnostics.skipped.offUniverse,1);
});

// Owner, Dec 15 (「AMDを証券法違反の調査で投資家に注意喚起」 published as story 1: 「外すでしょ。普通のニュースだと思ってたわ。まずいよ」).
test('Dec 15: a law firm investor notice or class-action solicitation is never a story, on every path',async()=>{
 const {lawFirmNotice}=await import('../services/resolute-api/shock-redo.mjs');
 for(const c of [
  {title:'Rosen Law Firm Encourages Advanced Micro Devices, Inc. Investors to Inquire About Securities Class Action Investigation - AMD',tickers:['AMD']},
  {title:'AMD INVESTOR ALERT: Pomerantz Law Firm Investigates Claims On Behalf of Investors of Advanced Micro Devices',tickers:['AMD']},
  {title:'Advanced Micro Devices investigation on behalf of investors announced',tickers:['AMD']},
  {title:'Levi & Korsinsky reminds AMD shareholders of lead plaintiff deadline',tickers:['AMD']},
  {title:'Investors who lost money on AMD should contact the firm',tickers:['AMD']},
  {title:'Class action lawsuit filed on behalf of Nvidia shareholders',tickers:['NVDA']},
  {title:'Securities fraud investigation: Kessler Topaz alerts Micron investors',tickers:['MU']},
  {title:'AMD shares',tickers:['AMD'],ja:'AMDを証券法違反の調査で投資家に注意喚起'},
  {title:'AMD news',tickers:['AMD'],publisher:'Bragar Eagel & Squire'},
  {title:'AMD update',tickers:['AMD'],body:'Attorney Advertising. Investors who purchased AMD shares may be entitled to compensation. Contact the firm.'},
 ]){assert.equal(lawFirmNotice(c),true,c.title);assert.equal(selectionGate({id:'x',...c},{strong:()=>true}),'law-firm',c.title);}
 // A report of a lawsuit, a probe or gross margins is news.
 for(const c of [
  {title:'Nvidia faces class action over disclosures',tickers:['NVDA']},
  {title:'SEC opens investigation into Nvidia chip exports',tickers:['NVDA']},
  {title:'AMD gross margin beats estimates',tickers:['AMD']},
  {title:'Oracle beats on earnings and guidance as cloud revenue jumps 80%',tickers:['ORCL']},
 ])assert.equal(lawFirmNotice(c),false,c.title);
 // The 06:00 final plan drops a stored notice too.
 const candidates=[{id:'a',source:{title:'AMD shares',tickers:['AMD']},ja:{title:'AMDを証券法違反の調査で投資家に注意喚起'}},{id:'m',source:{title:'Meta suffers major outage',tickers:['META']},ja:{title:'メタ、大規模障害'}}];
 const out=gatePlan([{id:'a'},{id:'m'}],{candidates});
 assert.deepEqual(out.planned.map(p=>p.id),['m']);assert.deepEqual(out.dropped,[{id:'a',why:'law-firm'}]);
});
test('Dec 15: a law firm notice never takes a place end to end, and is counted',async()=>{
 // The intake already drops the plain 「… Law Firm …」 headlines (shock-news-kind LAW_FIRM_AD); this one passes it on the firm's name only.
 const notice=row('Kessler Topaz alerts Nvidia shareholders to securities claims','2026-12-01T17:30:00.000Z',{tickers:['NVDA']});
 const built=await buildRedoPlan({feed:feedOf([notice,STORIES[1]]),now:NOW,moves:MOVES,judge,summarize:async c=>summarize({...c,title:c.title.startsWith('Kessler')?'Nvidia x':c.title}),draft});
 assert.deepEqual(built.planned.map(p=>built.candidates.find(c=>c.id===p.id).source.title),['Nvidia shares tumble as export probe widens']);
 assert.equal(built.diagnostics.skipped.lawFirm,1);
});
