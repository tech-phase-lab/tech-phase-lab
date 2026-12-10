// Shock Gauge replay fixtures (Dec 9 audit): the editions of 12/2–12/8 as the candidate pool saw them, for buildRedoPlan with fake
// AI steps. 12/2 and 12/8 follow the production stories (the Dec 2 backtest and the 12/8 runs: Tesla −11%, NVDA −5.8%, Micron −5.2%);
// 12/7 follows the weekend bitcoin crash (BTC −13.9%, logged on the 12/7 runs). The other days use the session moves the production
// runs logged (dayStars 3) with representative headlines of the kinds the owner named (Fed / macro, NVDA and Taiwan, an AI lab,
// a rehash of an earlier report): the real candidate lists are not readable from here (read-only, no database query).
import {SUMMARY_QUESTION,parseRiskArticle} from '../../lib/resolute/risk.ts';
import {stubDraft} from './rizel-line-stub.mjs';

const Q=SUMMARY_QUESTION.ja;
const body=t=>`${t}. The report gave the details of what happened, named the companies involved, and described how investors reacted during the session.`;
export const row=(title,publishedAt,{tickers=[],lane='market',publisher='CNBC'}={})=>({title,bodyEn:body(title),url:`https://news.example/${encodeURIComponent(title).slice(0,70)}`,publishedAt,publisher,tickers,lane,sentiment:'neutral'});
export const feedOf=items=>({ok:true,enabled:false,items:[],officialUpdates:[],reportUpdates:items,reportCoverage:{configured:true,marketLane:true}});
const idx=(prev,nas,sox,{ndx=null,fear=[20,20]}={})=>({nas100:{previousDate:prev,changePercent:nas,typicalPercent:0.9,up:nas>0?80:20,down:nas>0?20:80,total:100},sox:{previousDate:prev,changePercent:sox,typicalPercent:2,up:sox>0?34:6,down:sox>0?6:34,total:40},
 fear:{level:fear[0],previousLevel:fear[1]},...(ndx===null?{}:{ndx:{changePercent:ndx}})});
const stock=(prev,pct,typ=2.5,intra)=>({previousDate:prev,changePercent:pct,typicalPercent:typ,...(intra===undefined?{}:{intradayPercent:intra})});

/** Each day: the publish time (08:20 JST), the session moves, the feed, the wraps, and the stories that must be published (by the
 * start of their headline) and must never be (`never`). */
export const DAYS=[
 {day:'2026-12-02',now:'2026-12-01T23:20:00Z',session:'2026-12-01',moves:{...idx('2026-11-30',1.1,4.4,{ndx:1.3}),stocks:{MRVL:stock('2026-11-30',9.5,3),CRDO:stock('2026-11-30',12.1,4)}},
  stories:[row('Oil jumps 4.7% after Iran says tankers hit mines in Strait of Hormuz','2026-12-01T19:26:00.000Z'),row('Chip stocks rally as AI demand lifts semiconductors','2026-12-01T20:30:00.000Z'),
   row('Marvell raises outlook as AI data center demand surges','2026-12-01T13:05:00.000Z',{tickers:['MRVL'],lane:'company'}),row('Credo revenue jumps as AI connectivity demand surges','2026-12-01T13:10:00.000Z',{tickers:['CRDO'],lane:'company'})],
  wraps:[{title:'Stock market today: Nasdaq rises as chip stocks rally on AI demand',publisher:'CNBC',text:'Chip stocks rallied as Marvell and Credo results showed AI demand. Oil jumped after the tanker report but stocks shrugged it off.'}],
  must:['Marvell','Credo'],never:['Oil'],cause:['Marvell','Credo','Chip']},
 {day:'2026-12-03',now:'2026-12-02T23:20:00Z',session:'2026-12-02',moves:{...idx('2026-12-01',-2.4,-3.6,{ndx:-2.6,fear:[26,19]}),stocks:{AAPL:stock('2026-12-01',-1.9,1.1),NVDA:stock('2026-12-01',-3.1,2.4)}},
  stories:[row('Nasdaq tumbles as Powell signals no rush to cut interest rates','2026-12-02T19:40:00.000Z'),row('Treasury yields jump after Fed chair remarks','2026-12-02T18:10:00.000Z'),
   row('Apple unveils new AI features for Siri','2026-12-02T16:00:00.000Z',{tickers:['AAPL'],lane:'company'}),row('Oil steadies as OPEC+ weighs output','2026-12-02T15:00:00.000Z'),
   row('Asian stocks slide as chip selloff spreads','2026-12-02T23:00:00.000Z')],
  wraps:[{title:'Stock market today: Nasdaq falls 2.6% as Powell pushes back on rate cuts',publisher:'CNBC',text:'Stocks fell after Powell said the Fed is in no rush to cut interest rates; Treasury yields jumped.'}],
  must:['Nasdaq tumbles'],never:['Asian','Apple'],cause:['Nasdaq tumbles','Treasury']},
 {day:'2026-12-04',now:'2026-12-03T23:20:00Z',session:'2026-12-03',moves:{...idx('2026-12-02',-1.2,-3.9,{ndx:-1.3}),stocks:{NVDA:stock('2026-12-02',-6.2,2.4,-7.4),TSM:stock('2026-12-02',-2.0,2.2)}},
  stories:[row('Nvidia halts H20 shipments as Taiwan reviews export licences, shares drop','2026-12-03T15:20:00.000Z',{tickers:['NVDA'],lane:'company'}),
   row('Chipmakers slide as export curbs widen','2026-12-03T18:30:00.000Z'),row('Fed\'s Waller says rate path depends on data','2026-12-03T17:00:00.000Z'),
   row('Broadcom to unveil new networking chip','2026-12-03T14:00:00.000Z',{tickers:['AVGO'],lane:'company'})],
  wraps:[{title:'Stock market today: chip stocks drag Nasdaq lower as Nvidia slides',publisher:'CNBC',text:'Nvidia fell after it halted H20 shipments while Taiwan reviews export licences; chipmakers slid on wider export curbs.'}],
  must:['Nvidia halts'],never:['Broadcom'],cause:['Nvidia','Chipmakers']},
 {day:'2026-12-05',now:'2026-12-04T23:20:00Z',session:'2026-12-04',moves:{...idx('2026-12-03',-2.1,-2.8,{ndx:-2.2}),stocks:{MSFT:stock('2026-12-03',-4.4,1.2),AMZN:stock('2026-12-03',-3.0,1.5),GOOGL:stock('2026-12-03',-2.5,1.6)}},
  stories:[row('Anthropic slows AI data center buildout, rattling cloud suppliers','2026-12-04T15:10:00.000Z'),
   row('Microsoft shares slide as investors weigh AI spending','2026-12-04T17:40:00.000Z',{tickers:['MSFT'],lane:'company'}),
   row('Tech stocks sink as AI spending doubts spread','2026-12-04T19:30:00.000Z'),row('Jobs report may resurface Fed debate','2026-12-04T13:00:00.000Z')],
  wraps:[{title:'Stock market today: Nasdaq drops as AI spending doubts hit tech',publisher:'CNBC',text:'Tech stocks sank after Anthropic slowed its data center buildout; Microsoft led the fall.'}],
  must:['Microsoft','Anthropic|Tech stocks'],never:[],cause:['Anthropic','Tech stocks']},
 // Saturday's edition: the Friday 12/4 session was the 12/5 edition's; only the news of Saturday (JST) is new, without numbers.
 {day:'2026-12-06',now:'2026-12-05T23:20:00Z',session:'2026-12-04',moves:{...idx('2026-12-03',-2.1,-2.8,{ndx:-2.2})},
  stories:[row('Tesla and SpaceX explore merger, people familiar with the talks say','2026-12-05T15:00:00.000Z'),
   row('OpenAI revenue report: what last week\'s numbers mean for Microsoft','2026-12-05T16:00:00.000Z'),row('Weekend reading: how to think about your 401(k)','2026-12-05T12:00:00.000Z'),
   row('Tech stocks sink as AI spending doubts spread','2026-12-04T19:30:00.000Z')],
  wraps:[],previous:[{title:'OpenAI revenue doubles to $20 billion run rate, report says',tickers:[]},{title:'Tech stocks sink as AI spending doubts spread',tickers:[]}],
  must:['Tesla and SpaceX'],never:['OpenAI','Weekend','Tech stocks'],cause:['Tesla'],rehash:['OpenAI']},
 // Sunday's edition: bitcoin's crash (BTC −13.9% on the day the moves reader gives the edition's session).
 {day:'2026-12-07',now:'2026-12-06T23:20:00Z',session:'2026-12-04',moves:{...idx('2026-12-03',-2.1,-2.8,{ndx:-2.2}),crypto:{btc:{changePercent:-13.9,close:42100,previousClose:48900,low:41800},stocks:{COIN:{changePercent:-11.2},MSTR:{changePercent:-14.0}}}},
  stories:[row('Bitcoin falls below $42,000 as crypto stocks Coinbase, Strategy tumble','2026-12-06T14:00:00.000Z'),row('Weekend reading: how to think about your 401(k)','2026-12-06T12:00:00.000Z')],
  wraps:[],previous:[{title:'Tesla and SpaceX explore merger, people familiar with the talks say',tickers:[]}],
  must:['Bitcoin'],never:['Weekend'],cause:['Bitcoin']},
 {day:'2026-12-08',now:'2026-12-07T23:20:00Z',session:'2026-12-07',moves:{...idx('2026-12-04',-1.48,-4.16,{ndx:-1.6,fear:[24,20]}),stocks:{TSLA:stock('2026-12-04',-11.0,3.1),NVDA:stock('2026-12-04',-5.8,2.4,-8.8),MU:stock('2026-12-04',-5.2,2.8)}},
  stories:[row('Tesla Stock Dives As SpaceX Merger Talks End','2026-12-07T15:30:00.000Z',{tickers:['TSLA'],lane:'company'}),
   row('Nvidia shares plunge after disclosing material weaknesses in wake of Jensen Huang affairs','2026-12-07T16:10:00.000Z',{tickers:['NVDA'],lane:'company'}),
   row('Micron stock tumbles as AI spending worries hit memory chips','2026-12-07T17:20:00.000Z',{tickers:['MU'],lane:'company'}),
   row('Treasury yields climb as traders brace for Fed rate decision','2026-12-07T14:40:00.000Z'),row('Oil prices rise as OPEC+ extends output cuts','2026-12-07T15:00:00.000Z'),
   row('Tesla, SpaceX call off merger talks after failing to agree on terms','2026-12-06T21:00:00.000Z')],
  wraps:[{title:'Stock market today: chip stocks slide as Nvidia, Micron fall',publisher:'CNBC',text:'Chip stocks slid as Nvidia fell after disclosing material weaknesses and Micron tumbled; Tesla dropped as SpaceX merger talks ended.'}],
  must:['Tesla Stock','Nvidia','Micron'],never:[],cause:['Tesla','Nvidia','Micron']},
];
/** A Japanese summary for any story (the fake summary step). */
export const summarize=async c=>parseRiskArticle({id:c.id,url:c.url,publishedAt:c.publishedAt,market:c.market,stars:null,quoteId:null,
 ja:{title:`${c.title.split(/\s+/)[0]}のニュース`,source:c.publisher??'CNBC',content:`記事は${c.title.split(/\s+/)[0]}について伝えました。市場の反応も報じています。\n${Q}`,date:'2026年12月'},
 en:{title:c.title,source:c.publisher??'CNBC',content:`Reported.\n${SUMMARY_QUESTION.en}`,date:'December 2026'}});
// Dec 10: the line rules of shock-rebuild-1210 §7 (the old stub lines are stock phrases now refused).
export const draft=stubDraft;
const verdict=(i,{causal=false,rehash=false})=>({key:`s${i+1}`,causal,adjust:0,movedIndex:false,rehash,eventDate:'',reason:{ja:causal?'まとめ記事が理由に挙げています':'相場の動きの理由には挙がっていません',en:'x'}});
const starts=(t,list)=>list.some(k=>k.split('|').some(x=>t.startsWith(x)));
/** The fake model reads: the AI as it should answer; an AI that calls nothing causal; one that calls everything a rehash; one that
 * answers for the first three stories only; and the model down (judgeCauses with a failing call, passed in by the caller). */
export const reads=day=>({
 ai:async({stories})=>({by:'ai',verdicts:stories.map((s,i)=>verdict(i,{causal:starts(s.title,day.cause),rehash:starts(s.title,day.rehash??[])}))}),
 silent:async({stories})=>({by:'ai',verdicts:stories.map((_,i)=>verdict(i,{}))}),
 rehash:async({stories})=>({by:'ai',verdicts:stories.map((_,i)=>verdict(i,{rehash:true}))}),
 omits:async({stories})=>({by:'ai',verdicts:stories.slice(0,3).map((s,i)=>verdict(i,{causal:starts(s.title,day.cause)}))}),
});
export const mustHit=(titles,day)=>day.must.every(k=>titles.some(t=>starts(t,[k])));
export const neverHit=(titles,day)=>!titles.some(t=>starts(t,day.never));
