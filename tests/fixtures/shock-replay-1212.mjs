// Shock Gauge replay fixtures (owner, Dec 12): the 12/9–12/12 editions as the candidate pool saw them, for buildRedoPlan with fake AI
// steps. The session moves follow the production runs (dayStars 3 on 12/12); the stories are representative headlines of the kinds the
// owner named on the 12/12 edition: two Micron stories (one of them a memory-chip headline whose Japanese summary is about Micron),
// Broadcom's results again a day after the 12/11 edition carried them, only single stocks although market-wide news was in the window,
// and a RIZEL line that commands the reader (「マイクロンの上昇を追いかけないでください」). The real candidate lists are not readable
// from here (read-only, no database query).
import {SUMMARY_QUESTION,parseRiskArticle} from '../../lib/resolute/risk.ts';
import {draftRizel} from '../../services/resolute-api/shock-redo.mjs';

const Q=SUMMARY_QUESTION.ja;
const body=t=>`${t}. The report gave the details of what happened, named the companies involved, and described how investors reacted during the session.`;
export const row=(title,publishedAt,{tickers=[],lane='market',publisher='CNBC'}={})=>({title,bodyEn:body(title),url:`https://news.example/${encodeURIComponent(title).slice(0,70)}`,publishedAt,publisher,tickers,lane,sentiment:'neutral'});
export const feedOf=items=>({ok:true,enabled:false,items:[],officialUpdates:[],reportUpdates:items,reportCoverage:{configured:true,marketLane:true}});
const idx=(prev,nas,sox,ndx)=>({nas100:{previousDate:prev,changePercent:nas,typicalPercent:0.9,up:nas>0?70:30,down:nas>0?30:70,total:100},sox:{previousDate:prev,changePercent:sox,typicalPercent:2,up:sox>0?30:10,down:sox>0?10:30,total:40},fear:{level:22,previousLevel:20},ndx:{changePercent:ndx}});
const stock=(prev,pct,typ=2.5)=>({previousDate:prev,changePercent:pct,typicalPercent:typ});

/** The Japanese headline the fake summary writes for each source headline (the trap: a memory-chip headline becomes a Micron one). */
export const JA={
 'Stocks slip as investors brace for Fed decision':'米国株が小幅安　FRBの決定を前に',
 'Nvidia shares fall after report of China antitrust probe':'エヌビディア、中国の独禁法調査報道で下落',
 'Treasury yields hold near highs before Fed meeting':'米国債利回り、FRB会合を前に高止まり',
 'Fed raises rates by a quarter point, signals two more hikes in 2027':'FRB、0.25%利上げ　2027年も2回の利上げを見込む',
 'Nasdaq falls as Fed signals more hikes ahead':'ナスダック、FRBの追加利上げ示唆で下落',
 'Micron shares climb after Japan plant subsidy approval':'マイクロン、日本工場の補助金承認で上昇',
 'Stocks fall as US consumer prices jump more than expected, CPI report shows':'米国株が下落　11月の消費者物価が予想を上回る',
 'Broadcom beats estimates as AI revenue rises':'ブロードコム、AI売上高の増加で予想を上回る',
 'Nvidia re-inspects shipments in Taiwan':'エヌビディア、台湾からの出荷を再点検',
 'U.S. Stocks Mixed as Major Indexes Slide for the Week':'米国株はまちまち　主要指数は週間で下落',
 'NY Fed to restart reserve management purchases':'NY連銀、準備金管理のための国債購入を再開へ',
 'Micron stock soars as memory prices jump':'マイクロン、メモリー価格の急騰で株価急伸',
 'Memory chip stocks surge on AI demand':'マイクロン主導でメモリー株が急騰',
 'Broadcom shares fall after earnings as margin outlook disappoints':'ブロードコム、決算後に利益率見通しで下落',
 'Broadcom stock slides as gross margin worries linger after results':'ブロードコム、決算後も粗利益率への懸念で下落',
 'Tesla and SpaceX restart merger talks, people familiar say':'テスラとスペースX、合併協議を再開',
 'SpaceX and Tesla merger talks collapse as Musk walks away':'スペースXとテスラ、合併協議決裂',
 'Anthropic to join Nasdaq-100 on December 21':'アンソロピック、ナスダック100に12月21日追加',
 'Anthropic, CoreWeave swap places in Nasdaq-100 reshuffle':'アンソロピックとコアウィーブ、ナスダック100入替',
 'Netflix pays $3.5 billion for World Cup streaming rights':'ネットフリックス、W杯放映権で35億ドル',
 "Fed's Waller says more tightening may be needed in 2027":'FRB、利上げと追加引き締め示唆です',
};
export const summarize=async c=>{const title=JA[c.title]??`${c.title.split(/\s+/)[0]}のニュース`;
 return parseRiskArticle({id:c.id,url:c.url,publishedAt:c.publishedAt,market:c.market,stars:null,quoteId:null,ja:{title,source:c.publisher??'CNBC',content:`${title}と報じられました。市場の反応も伝えています。\n${Q}`,date:'2026年12月'},
  en:{title:c.title,source:c.publisher??'CNBC',content:`Reported.\n${SUMMARY_QUESTION.en}`,date:'December 2026'}});};
/** The fake judgement: the single-stock stories are causal, the market-wide ones not (the worst case for the market-first rule). */
export const judge=async({stories})=>({by:'ai',verdicts:stories.map((s,i)=>({key:`s${i+1}`,causal:/Micron|Memory|Broadcom|Nvidia/.test(s.title),adjust:0,movedIndex:false,rehash:false,eventDate:'',
 reason:{ja:'まとめ記事が値動きの理由に挙げています',en:'x'}}))});
/** The fake RIZEL model: a Micron or memory story's first draft commands the reader (the 12/12 line); every redraft gives RIZEL's view. */
export function lineModel(){
 const calls=[];let k=0;
 const READER=['長く持つ人にとっては','配分を決めている人ほど','積立を続けている人には','一つの業種に寄せた人ほど','現金を残している人には','値動きが気になる人ほど','守りを重視する人には','分散して持つ人には'];
 const ACTION=['持ち株の比重を確かめる日です','現金の割合を見直す材料です','決めた上限を守る場面です','余力を確かめておく話です','想定の範囲内と受け止められます','守りを固める理由になります','やることは特にない話です','手元の配分を点検する機会です'];
 const call=async a=>{calls.push(a);const input=JSON.parse(a.input);const name=input.mustName?.[0]??'この件';
  if(/マイクロン|メモリー/.test(JSON.stringify(input))&&!/REDRAFT|REWRITE/.test(a.instructions))return {ja:'マイクロンの上昇を追いかけないでください。決めた配分を一度確かめてください。',en:'Do not chase Micron.'};
  const i=k++%READER.length;return {ja:`${READER[i]}${name}の件は${ACTION[i]}。`,en:'x'};};
 return {calls,draft:x=>draftRizel({...x,call})};
}

/** Each edition: the publish time (08:20 JST), the session moves, the feed and the wraps. */
export const EDITIONS=[
 {day:'2026-12-09',now:'2026-12-08T23:20:00Z',session:'2026-12-08',moves:{...idx('2026-12-07',-0.6,-1.4,-0.6),stocks:{NVDA:stock('2026-12-07',-3.4,2.4)}},
  stories:[row('Stocks slip as investors brace for Fed decision','2026-12-08T20:30:00.000Z'),row('Treasury yields hold near highs before Fed meeting','2026-12-08T18:00:00.000Z'),
   row('Nvidia shares fall after report of China antitrust probe','2026-12-08T16:00:00.000Z',{tickers:['NVDA'],lane:'company'})]},
 {day:'2026-12-10',now:'2026-12-09T23:20:00Z',session:'2026-12-09',moves:{...idx('2026-12-08',-1.2,-2.1,-1.3),stocks:{MU:stock('2026-12-08',4.6,2.8),TSLA:stock('2026-12-08',5.6,3.1)}},
  stories:[row('Fed raises rates by a quarter point, signals two more hikes in 2027','2026-12-09T19:05:00.000Z'),row('Nasdaq falls as Fed signals more hikes ahead','2026-12-09T20:40:00.000Z'),
   row('Micron shares climb after Japan plant subsidy approval','2026-12-09T17:00:00.000Z',{tickers:['MU'],lane:'company'}),
   row('Tesla and SpaceX restart merger talks, people familiar say','2026-12-09T17:30:00.000Z',{tickers:['TSLA'],lane:'company'})]},
 {day:'2026-12-11',now:'2026-12-10T23:20:00Z',session:'2026-12-10',moves:{...idx('2026-12-09',-1.6,-3.1,-1.7),stocks:{AVGO:stock('2026-12-09',4.8,2.5),NVDA:stock('2026-12-09',-3.5,2.5)}},
  stories:[row('Stocks fall as US consumer prices jump more than expected, CPI report shows','2026-12-10T16:30:00.000Z'),
   row('Broadcom beats estimates as AI revenue rises','2026-12-09T21:20:00.000Z',{tickers:['AVGO'],lane:'company'}),
   row('Nvidia re-inspects shipments in Taiwan','2026-12-10T16:00:00.000Z',{tickers:['NVDA'],lane:'company'})]},
 {day:'2026-12-12',now:'2026-12-11T23:20:00Z',session:'2026-12-11',moves:{...idx('2026-12-10',0.4,3.4,0.4),stocks:{MU:stock('2026-12-10',7.2,2.8),AVGO:stock('2026-12-10',-5.1,2.5)}},
  stories:[row('Micron stock soars as memory prices jump','2026-12-11T15:30:00.000Z',{tickers:['MU'],lane:'company'}),
   row('Memory chip stocks surge on AI demand','2026-12-11T17:10:00.000Z'),
   row('Broadcom shares fall after earnings as margin outlook disappoints','2026-12-11T15:00:00.000Z',{tickers:['AVGO'],lane:'company'}),
   row('Broadcom stock slides as gross margin worries linger after results','2026-12-11T18:30:00.000Z',{tickers:['AVGO'],lane:'company'}),
   row('U.S. Stocks Mixed as Major Indexes Slide for the Week','2026-12-11T21:31:00.000Z',{publisher:'WSJ'}),
   row('NY Fed to restart reserve management purchases','2026-12-11T20:49:00.000Z',{publisher:'Reuters'})]},
 // Saturday's edition (owner, Dec 13): no session numbers; the Tesla–SpaceX saga again (published on 12/10), Anthropic's Nasdaq-100
 // entry told alone and as the swap with CoreWeave (Bloomberg, 12/12 10:43 JST), Netflix's World Cup rights, and a Fed story whose
 // Japanese headline ends in 「です」.
 {day:'2026-12-13',now:'2026-12-12T16:00:00Z',session:'2026-12-11',moves:null,
  stories:[row('Anthropic to join Nasdaq-100 on December 21','2026-12-12T02:30:00.000Z'),
   row('Anthropic, CoreWeave swap places in Nasdaq-100 reshuffle','2026-12-12T01:43:00.000Z',{tickers:['CRWV'],publisher:'Bloomberg'}),
   row('Netflix pays $3.5 billion for World Cup streaming rights','2026-12-12T05:00:00.000Z',{tickers:['NFLX'],lane:'company'}),
   row('SpaceX and Tesla merger talks collapse as Musk walks away','2026-12-12T06:00:00.000Z',{tickers:['TSLA'],lane:'company'}),
   row("Fed's Waller says more tightening may be needed in 2027",'2026-12-12T04:00:00.000Z')]},
];
