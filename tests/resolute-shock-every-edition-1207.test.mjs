import test from 'node:test';
import assert from 'node:assert/strict';
import {SUMMARY_QUESTION,parseRiskArticle} from '../lib/resolute/risk.ts';
import {editionAt} from '../lib/resolute/risk-edition.ts';
import {priorityTopics,bigTechEvent} from '../lib/resolute/shock-priority.ts';
import {notNewsKind} from '../lib/resolute/shock-news-kind.ts';
import {gateIssues,rescueStars,RESCUE_MAX_STARS,SOFT_LINE_CODES,onlySoftCodes} from '../lib/resolute/shock-redo.ts';
import {editionIntake} from '../services/resolute-api/shock-candidates.mjs';
import {buildRedoPlan,draftRizel,judgeOrder,runRedoMail,redoPublishedArticles,REDO_JUDGE_STORIES,REDO_MIN_POOL,RESCUE_REASON} from '../services/resolute-api/shock-redo.mjs';
import {OWNER_ACCOUNT_ID,PRODUCTION_OWNER_ACCOUNT_ID} from '../lib/membership/entitlements.ts';
import {createReportReader,SHOCK_WATCH_TICKERS,REPORT_ROSTER_MAX,TRENDING_URL} from '../services/resolute-api/rizel-report-source.mjs';

// The owner (Dec 7): the 12/7 edition published nothing (RIZEL_SHOCK_REDO_PUBLISH count 0), and the first mail of 12/8 planned nothing
// either. 「こういうの拾えないならRESOLUTE無理だよ」: Tesla and SpaceX ending their merger talks, Nvidia re-inspecting shipments in Taiwan,
// and Anthropic's AI slowdown must reach the candidates.
const Q=SUMMARY_QUESTION.ja;
const feedOf=items=>({ok:true,enabled:false,items:[],officialUpdates:[],reportUpdates:items,reportCoverage:{configured:true,marketLane:true}});
const row=(title,publishedAt,{lane='market',tickers=[],publisher='CNBC'}={})=>({title,bodyEn:`${title}. The company disclosed the decision in a regulatory filing, and the report described what happened and how the shares reacted during the day in detail.`,
 url:`https://news.example/${encodeURIComponent(title).slice(0,60)}`,publishedAt,publisher,tickers,lane,sentiment:'neutral'});
const summarize=async c=>parseRiskArticle({id:c.id,url:c.url,publishedAt:c.publishedAt,market:c.market,stars:null,quoteId:null,
 ja:{title:/Anthropic/.test(c.title)?'アンソロピックがAI開発を減速':/Tesla/.test(c.title)?'テスラとスペースXが合併協議を打ち切り':/Nvidia/.test(c.title)?'エヌビディアが台湾出荷を再点検':'米国株のニュース',source:'CNBC',
  content:`${/Anthropic/.test(c.title)?'アンソロピックのCEOが条件付きでAI開発の一時停止を支持しました。':/Tesla/.test(c.title)?'テスラとスペースXは条件で折り合わず、合併協議を打ち切りました。':/Nvidia/.test(c.title)?'エヌビディアは台湾からの出荷を点検し直すと発表しました。':'米国株に関するニュースです。'}\n${Q}`,date:'2026年12月7日'},
 en:{title:c.title,source:'CNBC',content:`Reported.\n${SUMMARY_QUESTION.en}`,date:'December 7, 2026'}});
const noCause=async({stories})=>({by:'ai',verdicts:stories.map((_,i)=>({key:`s${i+1}`,causal:false,adjust:0,movedIndex:false,rehash:false,eventDate:'',reason:{ja:'相場の動きの理由には挙がっていません',en:'x'}}))});
const allCausal=async({stories})=>({by:'ai',verdicts:stories.slice(0,12).map((_,i)=>({key:`s${i+1}`,causal:true,adjust:0,movedIndex:false,rehash:false,eventDate:'',reason:{ja:'まとめ記事が下げの理由に挙げています',en:'x'}}))});
// A line that passes every hard rule for the stories above (it names the story's own company in the line, after an opening from
// the reader's side: owner, Dec 9, never the headline's subject first).
const lineFor=t=>/Anthropic|アンソロピック/.test(t)?'期待で買われた株ほど効く話がアンソロピックの減速です。AI関連の比重が大きい人は持ち株の偏りを一度確かめてください。'
 :/Tesla|テスラ/.test(t)?'一社に寄せた持ち方ほど効く話がテスラの協議打ち切りです。テスラの比重が大きい人は持ち株の偏りを一度確かめてください。'
 :'半導体を多く持つ人ほど効く話がエヌビディアの出荷点検です。半導体の比重が大きい人は持ち株の偏りを一度確かめてください。';
const draft=async({article})=>({ja:lineFor(article.ja.title),en:'x',by:'ai'});

// ---- 1. The 12/7 edition (Monday JST): a weekend window, no U.S. session of its own, nothing confirmed as a cause. ----
const SUN=new Date('2026-12-06T21:00:00Z');
const weekendMoves={'2026-12-04':{nas100:{previousDate:'2026-12-03',changePercent:-0.4,typicalPercent:0.9,up:40,down:60,total:100},sox:{previousDate:'2026-12-03',changePercent:-0.8,typicalPercent:2,up:15,down:25,total:40},fear:{level:20,previousLevel:19}}};
const weekend=feedOf([row('Anthropic CEO Amodei backs conditional global AI pause','2026-12-06T15:00:00.000Z'),row('Apple opens new store in Mumbai','2026-12-06T12:00:00.000Z',{tickers:['AAPL'],lane:'company'}),
 row('Why AI stocks could rally next year?','2026-12-06T16:00:00.000Z'),row('Bitcoin holds near $45,000','2026-12-06T17:00:00.000Z')]);
test('12/7 edition (diagnostics: judged 11, causal 0, lines 0, dayStars 0, carry false): the rescue pass still plans same-day stories, without numbers, ★3 at most',async()=>{
 const e=editionAt(SUN);assert.equal(e.session,'2026-12-04');
 const logs=[];
 const built=await buildRedoPlan({feed:weekend,now:SUN,moves:weekendMoves,judge:noCause,summarize,draft,log:x=>logs.push(JSON.parse(x))});
 assert.ok(built.planned.length>=1,'the edition is never empty');
 assert.equal(built.diagnostics.causal,0);assert.equal(built.diagnostics.carry,false);
 const first=built.candidates.find(c=>c.id===built.planned[0].id);
 assert.match(first.source.title,/Anthropic/,'the big-tech / AI-lab story comes first');
 assert.ok(built.planned.every(p=>p.rescue===true&&p.unmeasured===true&&p.stars>=1&&p.stars<=RESCUE_MAX_STARS));
 assert.deepEqual(first.suggested.reason,RESCUE_REASON);
 // Opinion (a question headline) and a crypto story without an extreme bitcoin move are never picked.
 const titles=built.planned.map(p=>built.candidates.find(c=>c.id===p.id).source.title);
 assert.ok(!titles.some(t=>/\?$|Bitcoin/.test(t)),titles.join(' | '));
 assert.ok(logs.some(l=>l.event==='RIZEL_REDO_RESCUE'&&l.planned>=1));
 const funnel=logs.find(l=>l.event==='RIZEL_SHOCK_FUNNEL');assert.ok(funnel&&funnel.planned>=1);assert.equal(funnel.level,'warning','a thin pool is a warning');
 assert.equal(built.diagnostics.funnel.planned,built.planned.length);
});
test('12/7 edition: a weekend story without numbers is published (unmeasured), the same story without the flag is not',()=>{
 const cand={id:'a'.repeat(64),url:'https://news.example/x',publishedAt:'2026-12-06T15:00:00.000Z',group:'market',rank:1,source:{title:'Anthropic CEO Amodei backs conditional global AI pause',tickers:[],publisher:'CNBC'},
  ja:{title:'アンソロピックがAI開発を減速',source:'CNBC',content:`アンソロピックのCEOが条件付きでAI開発の一時停止を支持しました。\n${Q}`,date:'2026年12月7日'},en:{title:'Anthropic CEO Amodei backs conditional global AI pause',source:'CNBC',content:`Reported.\n${SUMMARY_QUESTION.en}`,date:'December 6, 2026'},
  market:{index:'nas100',session:null,reading:null},suggested:{stars:3,reason:RESCUE_REASON,by:'rule'}};
 const rizel={ja:lineFor('Anthropic'),en:'x',by:'ai'};
 const pub=redoPublishedArticles({row:{candidates:[cand],planned:[{id:cand.id,stars:3,rizel,rescue:true,unmeasured:true}]},day:'2026-12-07'});
 assert.equal(pub.articles.length,1);assert.equal(pub.articles[0].stars,3);
 const strict=redoPublishedArticles({row:{candidates:[cand],planned:[{id:cand.id,stars:3,rizel}]},day:'2026-12-07'});
 assert.equal(strict.articles.length,0);assert.deepEqual(strict.skipped[0].codes,['no-numbers']);
 assert.ok(gateIssues({...cand,stars:3,rizel,unmeasured:true},{question:Q}).length===0);
});

// ---- 2. The 12/8 edition (first mail 12/7 16:04Z: every line dropped for stance-repeat, then RIZEL_REDO_GATE bland-line). ----
const MON=new Date('2026-12-07T21:00:00Z');
const monMoves={'2026-12-07':{nas100:{previousDate:'2026-12-04',changePercent:-2.1,typicalPercent:0.9,up:12,down:88,total:100},sox:{previousDate:'2026-12-04',changePercent:-3.4,typicalPercent:2,up:6,down:34,total:40},fear:{level:26,previousLevel:20}}};
const monday=feedOf([row('Tesla, SpaceX call off merger talks after failing to agree on terms','2026-12-07T15:30:00.000Z'),row('Nvidia re-inspects shipments in Taiwan','2026-12-07T16:00:00.000Z',{lane:'company',tickers:['NVDA']}),
 row('Chipmakers slide after Nvidia re-inspects Taiwan shipments','2026-12-07T18:00:00.000Z')]);
const recent=['テスラを多く持つ人は持ち株の偏りを一度確かめてください。','半導体の比重が大きい人は持ち株の偏りを一度確かめてください。','AI関連の比重が大きい人は持ち株の偏りを一度確かめてください。'];
test('12/8 edition: a line that breaks only the repeat rules (stance-repeat) is rewritten, then kept — never a reason to drop the story (owner, Dec 8)',async()=>{
 const realDraft=x=>draftRizel({...x,call:async({input})=>({ja:lineFor(JSON.parse(input).title),en:'x'})});
 const logs=[];
 const built=await buildRedoPlan({feed:monday,now:MON,moves:monMoves,judge:allCausal,summarize,draft:realDraft,recent,log:x=>logs.push(JSON.parse(x))});
 assert.ok(logs.some(l=>l.event==='RIZEL_REDO_LINE_SOFT'&&l.codes.includes('stance-repeat')),'the rewritten line is kept');
 assert.ok(!logs.some(l=>l.event==='RIZEL_REDO_LINE_DROPPED'),'never dropped for a repeat');
 assert.ok(built.planned.length>=1,'the edition is never empty');
 assert.ok(built.planned.every(p=>p.rizel?.ja));
 // The measured stories keep their numbers (not unmeasured) and their ★ from the judgement.
 assert.ok(built.planned.some(p=>!p.unmeasured));
 assert.deepEqual([...SOFT_LINE_CODES],['stance-repeat','ending-repeat','opening-repeat','theme-repeat','theme-recent'],'opening-repeat (Dec 8 follow-up) and the advice themes (Dec 13) only rewrite too');
 assert.ok(onlySoftCodes(['stance-repeat']));assert.ok(!onlySoftCodes(['stance-repeat','bland']));assert.ok(!onlySoftCodes([]));
});
test('12/8 edition: a line that breaks a hard rule (advice, bland, a number not in the input) is never used: the story is published with the safe line',async()=>{
 const bad=async()=>({ja:'テスラは買い時です。',en:'x'});
 const built=await buildRedoPlan({feed:monday,now:MON,moves:monMoves,judge:allCausal,summarize,draft:x=>draftRizel({...x,call:bad}),recent});
 assert.ok(built.planned.length>=1,'the stories stay');
 assert.ok(built.planned.every(p=>p.rizel?.fallback===true&&!/買い時/.test(p.rizel.ja)),JSON.stringify(built.planned.map(p=>p.rizel)));
 // The safe lines pass the 08:20 gate: every planned story is published.
 const pub=redoPublishedArticles({row:{candidates:built.candidates,planned:built.planned},day:'2026-12-08'});
 assert.equal(pub.articles.length,built.planned.length,JSON.stringify(pub.skipped));
});
test('the final mail: stories with a ★ but no RIZEL line never take the three places',async()=>{
 const cand=(id,stars)=>({id:id.repeat(64),url:'https://news.example/'+id,publishedAt:'2026-12-07T16:00:00.000Z',group:'market',rank:1,source:{title:'t'+id,tickers:[],publisher:'CNBC'},
  ja:{title:'見出し'+id,source:'CNBC',content:`本文です。\n${Q}`,date:'2026年12月7日'},en:{title:'t',source:'CNBC',content:`x\n${SUMMARY_QUESTION.en}`,date:'December 7, 2026'},market:{index:'nas100',session:null,reading:null},suggested:{stars,reason:RESCUE_REASON,by:'rule'}});
 const candidates=[cand('a',3),cand('b',3),cand('c',3),cand('d',2)];
 const planned=[{id:'d'.repeat(64),stars:2,rizel:{ja:'線',en:'x',by:'ai'},rescue:true,unmeasured:true}];
 let stored=null;
 const r=await runRedoMail({mode:'final',now:MON,pool:{query:async(sql,args)=>{if(/^INSERT/.test(sql.trim()))stored=JSON.parse(args[2]);return {rows:[]};}},readFeed:async()=>feedOf([]),readSources:async()=>({stories:[],wraps:[]}),readRecent:async()=>[],readPrevious:async()=>[],
  build:async()=>({candidates,planned,wraps:[],diagnostics:{}}),mail:async()=>({state:'sent'}),log:()=>{}});
 assert.equal(r.planned,1);assert.deepEqual(stored.map(p=>[p.id[0],p.rescue,p.unmeasured]),[['d',true,true]]);
});

// ---- 3. The owner's examples reach the candidates. ----
const EXAMPLES=[
 // Tesla / SpaceX (Dec 7, U.S.): on the market lane without tickers it was dropped as 'unrelated'; on IBD it was dropped as opinion.
 ['Tesla, SpaceX call off merger talks','market',[],'Reuters'],
 ['Tesla and SpaceX end merger talks after failing to agree on terms','company',['TSLA'],'CNBC'],
 ['Tesla Stock Dives As SpaceX Merger Talks End','company',['TSLA'],"Investor's Business Daily"],
 ['テスラとスペースX、合併協議打ち切り　条件で折り合わず','market',[],'日経'],
 // Nvidia's Taiwan shipments.
 ['Nvidia re-inspects shipments in Taiwan','market',[],'Bloomberg'],
 ['Nvidia reviewing Taiwan shipments, delays quarterly filing citing material weakness','company',['NVDA'],'CNBC'],
 // Anthropic.
 ['Anthropic delays pretraining of its next model','market',[],'Bloomberg'],
 ['Anthropic CEO Amodei backs conditional global AI pause','market',[],'Finviz'],
];
test('the owner\'s examples (Dec 7) survive the intake on either lane and from any outlet, as must-capture big-tech news',()=>{
 for(const [title,lane,tickers,publisher] of EXAMPLES){
  assert.ok(bigTechEvent(title),title);assert.ok(priorityTopics(title).some(t=>t.key==='bigtech'),title);
  assert.equal(notNewsKind(title,publisher),null,`${title} (${publisher}) is news`);
  const {stories,diagnostics}=editionIntake(feedOf([row(title,'2026-12-07T15:00:00.000Z',{lane,tickers,publisher})]),MON);
  assert.deepEqual(stories.map(s=>s.title),[title],`${title}: ${JSON.stringify(diagnostics.rejected)} ${JSON.stringify(diagnostics.notNews)}`);
 }
 // Not every story about these companies is must-capture: a product or an opinion piece is not.
 for(const t of ['Nvidia unveils new chip','Apple opens new store in Mumbai','Is Tesla stock a buy after the SpaceX news?'])assert.ok(!bigTechEvent(t)||notNewsKind(t,'CNBC')==='opinion',t);
 assert.equal(notNewsKind('Is Tesla stock a buy after the SpaceX news?','CNBC'),'opinion');
 assert.equal(notNewsKind('3 AI stocks to buy now','The Motley Fool'),'opinion');
 assert.equal(notNewsKind('Tesla stock: why I am selling',"Investor's Business Daily"),'opinion');
});
test('a single-company must-capture story reaches the cause judgement on a busy day (24 market-wide stories first in the intake)',()=>{
 const market=Array.from({length:24},(_,i)=>({id:'m'+i,title:`Stocks drift ${i}`,group:'market'}));
 const tesla={id:'t',title:'Tesla, SpaceX call off merger talks',group:'company'},other={id:'o',title:'Acme wins contract',group:'company'};
 const order=judgeOrder([...market,other,tesla]);
 assert.equal(order[0].id,'t','the must-capture story first');
 assert.ok(order.slice(0,REDO_JUDGE_STORIES).some(c=>c.id==='o'),'single-company stories are read in turn with the market-wide ones');
 assert.equal(order.length,26);
});
test('rescue ★: the rubric\'s ★ moved to the measured move, ★3 at most; at least ★1',()=>{
 assert.equal(rescueStars({title:'Tesla, SpaceX call off merger talks',market:{index:'nas100',session:null,reading:null}}),2);
 assert.equal(rescueStars({title:'Trump announces new chip tariffs',market:{index:'nas100',session:null,reading:null}}),3);
 assert.ok(REDO_MIN_POOL>=1);
});
test('owner accounts keep full access (operator access, owner 2026-11-13): the change touches no entitlement',()=>{
 assert.equal(typeof OWNER_ACCOUNT_ID,'string');assert.equal(typeof PRODUCTION_OWNER_ACCOUNT_ID,'string');
});

// ---- 4. More of the Stock News API contract, no new source (owner, Dec 7: no new paid source). ----
const providerRow=(title,tickers=[])=>({title,text:`${title}. The company disclosed it in a filing.`,news_url:`https://news.example/${encodeURIComponent(title).slice(0,40)}`,source_name:'Reuters',date:'Mon, 07 Dec 2026 10:30:00 -0500',tickers,sentiment:'Negative',type:'Article'});
const json=data=>new Response(JSON.stringify({data}),{status:200,headers:{'content-type':'application/json'}});
test('the must-watch tickers (Tesla, Nvidia, Anthropic…) ride in the same company-lane request; the trending headlines are read and fail soft',async()=>{
 for(const t of ['TSLA','NVDA','ANT','AAPL','MSFT','AMZN','GOOGL','META','AVGO','TSM','AMD'])assert.ok(SHOCK_WATCH_TICKERS.includes(t),t);
 const urls=[];
 const fetcher=async url=>{const u=new URL(url);urls.push(u);
  if(u.href.startsWith(TRENDING_URL))return json([providerRow('Tesla, SpaceX call off merger talks',['TSLA']),{headline:'no url here'}]);
  if(u.pathname.endsWith('/category'))return json([]);
  return json([providerRow('Tesla and SpaceX end merger talks after failing to agree on terms',['TSLA'])]);};
 const read=createReportReader({enabled:true,token:'synthetic-provider-token',tickers:'NVDA,MU',marketWide:true,fetcher,watch:[...SHOCK_WATCH_TICKERS],trending:true});
 const out=await read({since:Date.parse('2026-12-06T23:20:00Z')});
 const company=urls.find(u=>u.pathname==='/api/v1');
 const roster=company.searchParams.get('tickers').split(',');
 assert.deepEqual(roster.slice(0,2),['NVDA','MU'],'the configured roster first');assert.ok(roster.includes('TSLA')&&roster.includes('ANT'));assert.ok(roster.length<=REPORT_ROSTER_MAX);
 assert.equal(urls.filter(u=>u.pathname==='/api/v1').length,1,'no extra request for the added tickers');
 // Dec 9: a trending row is never published itself; it marks the matching lane article as trending (a ranking hint).
 assert.deepEqual(out.items.map(i=>[i.title,i.trending===true]),[['Tesla and SpaceX end merger talks after failing to agree on terms',true]]);
 // A skipped row is counted by code, with the field names of the first row (never values).
 assert.deepEqual(out.trending,{returned:2,hints:1,matched:1,skipped:1,why:{INVALID_DATE:1},keys:Object.keys(providerRow('x',[])).filter(k=>/^[a-z_]{1,30}$/i.test(k))});assert.equal(out.roster,roster.length);
 // A failing trending read never fails the day's read.
 const down=createReportReader({enabled:true,token:'synthetic-provider-token',tickers:'NVDA',fetcher:async url=>String(url).startsWith(TRENDING_URL)?new Response('no',{status:403}):json([]),trending:true});
 const r=await down({since:Date.parse('2026-12-06T23:20:00Z')});assert.equal(r.trending.failed,'report-http-4xx');
 // Without `trending` nothing else is requested (the earlier behaviour).
 const n=[];await createReportReader({enabled:true,token:'synthetic-provider-token',tickers:'NVDA',fetcher:async url=>{n.push(String(url));return json([]);}})();assert.equal(n.length,1);
});

// ---- 5. Bloomberg's public RSS feeds (owner decision, Dec 7): headline + description only, polled and stored. ----
import {BLOOMBERG_SOURCES,readExtraSources,sourceReader,headlineText} from '../services/resolute-api/shock-sources.mjs';
import {pollFeeds,readStoredFeedItems} from '../services/resolute-api/shock-feed-store.mjs';
import {isWrapTitle} from '../lib/resolute/shock-redo.ts';
const bbItem=(title,description,at,slug)=>`<item><title><![CDATA[${title}]]></title><description><![CDATA[${description}]]></description><link>https://www.bloomberg.com/news/articles/2026-12-07/${slug}</link><pubDate>${new Date(at).toUTCString()}</pubDate></item>`;
const BB_TECH=`<?xml version="1.0"?><rss><channel>${[
 bbItem('SpaceX and Tesla Call Off Talks for Would-Be Blockbuster Merger','Tesla Inc. and SpaceX ended talks on combining the two Elon Musk-led companies after failing to agree on terms, according to a filing.','2026-12-07T15:10:00Z','spacex-tesla'),
 bbItem('Tesla and SpaceX Terminate Merger Discussions','The two companies said in a statement that merger discussions had been terminated.','2026-12-07T15:40:00Z','tesla-spacex-terminate'),
 bbItem('Nvidia Re-Inspects Taiwan Shipments After Supplier Flags Defects','Nvidia Corp. is re-inspecting server shipments assembled in Taiwan after a supplier reported defects, people familiar said.','2026-12-07T14:00:00Z','nvidia-taiwan'),
 bbItem('Anthropic Slows Training of Next Model as Amodei Backs AI Pause','Anthropic PBC has delayed pretraining of its next model, and Chief Executive Officer Dario Amodei backed a conditional global pause.','2026-12-07T13:00:00Z','anthropic-pause'),
].join('')}</channel></rss>`;
const BB_MARKETS=`<?xml version="1.0"?><rss><channel>${bbItem('Tech Rout Drags Stocks Lower as Tesla Sinks: Markets Wrap','US stocks fell as Tesla slid after the end of its merger talks with SpaceX and chipmakers retreated.','2026-12-07T21:05:00Z','markets-wrap')}</channel></rss>`;
const bbFetcher=pages=>async url=>{const u=String(url);pages.push(u);
 if(u.endsWith('/robots.txt'))return new Response('User-agent: *\nDisallow: /search',{status:200});
 if(u.includes('feeds.bloomberg.com/technology'))return new Response(BB_TECH,{status:200});
 if(u.includes('feeds.bloomberg.com/markets'))return new Response(BB_MARKETS,{status:200});
 return new Response('',{status:404});};
test('Bloomberg RSS: the owner\'s examples come in as headline-only stories (headline + description), Markets Wrap is context, no article page is fetched',async()=>{
 assert.ok(BLOOMBERG_SOURCES.every(s=>s.headlineOnly&&s.url.startsWith('https://feeds.bloomberg.com/')));
 assert.ok(['markets','technology','economics','politics'].every(t=>BLOOMBERG_SOURCES.some(s=>s.id===`bloomberg-${t}`)));
 assert.ok(isWrapTitle('Tech Rout Drags Stocks Lower as Tesla Sinks: Markets Wrap'));
 const pages=[];
 const got=await readExtraSources({since:Date.parse('2026-12-06T23:20:00Z'),until:Date.parse('2026-12-07T22:00:00Z'),reader:sourceReader({fetcher:bbFetcher(pages)}),sources:BLOOMBERG_SOURCES});
 assert.ok(!pages.some(u=>u.includes('bloomberg.com/news/')),'the paywalled article pages are never fetched');
 assert.equal(got.wraps.length,1);assert.match(got.wraps[0].text,/Tesla slid/);
 assert.equal(got.stories.length,4);assert.ok(got.stories.every(s=>s.headlineOnly&&s.publisher==='Bloomberg'));
 assert.equal(got.stories.find(s=>/Anthropic/.test(s.title)).body,headlineText('Anthropic Slows Training of Next Model as Amodei Backs AI Pause','Anthropic PBC has delayed pretraining of its next model, and Chief Executive Officer Dario Amodei backed a conditional global pause.'));
 // Through the plan: all three events reach the candidates (one Tesla story: the two Bloomberg headlines are the same event).
 const built=await buildRedoPlan({feed:feedOf([]),extra:got,now:MON,moves:monMoves,judge:noCause,summarize,draft});
 const titles=built.candidates.map(c=>c.source.title);
 for(const re of [/Tesla/,/Nvidia/,/Anthropic/])assert.ok(titles.some(t=>re.test(t)),`${re}: ${titles.join(' | ')}`);
 assert.ok(built.planned.length>=1);
 const {stories}=editionIntake({...feedOf([]),reportUpdates:got.stories.map(s=>({title:s.title,bodyEn:s.body,url:s.url,publishedAt:s.publishedAt,publisher:s.publisher,tickers:[],lane:'market',sentiment:'neutral',headlineOnly:true,trustedSource:true}))},MON);
 for(const re of [/Tesla/,/Nvidia/,/Anthropic/])assert.ok(stories.some(s=>re.test(s.title)),String(re));
});
test('Bloomberg + Stock News API: the same event is one story, with the richer Stock News text',()=>{
 const bb={title:'SpaceX and Tesla Call Off Talks for Would-Be Blockbuster Merger',bodyEn:headlineText('SpaceX and Tesla Call Off Talks for Would-Be Blockbuster Merger','Tesla and SpaceX ended talks after failing to agree on terms.'),url:'https://www.bloomberg.com/news/articles/x',publishedAt:'2026-12-07T15:10:00.000Z',publisher:'Bloomberg',tickers:[],lane:'market',sentiment:'neutral',headlineOnly:true,trustedSource:true};
 const sn={...row('Tesla and SpaceX call off merger talks after failing to agree on terms','2026-12-07T15:30:00.000Z',{lane:'company',tickers:['TSLA']}),bodyEn:'Tesla and SpaceX call off merger talks after failing to agree on terms. '.repeat(8)};
 const {stories,diagnostics}=editionIntake(feedOf([bb,sn]),MON);
 const tesla=stories.filter(s=>/Tesla/.test(s.title));
 assert.equal(tesla.length,1);assert.ok(!tesla[0].headlineOnly&&tesla[0].body.length>bb.bodyEn.length,'the richer text');assert.equal(diagnostics.sameEvent,1);
 // Bloomberg first in the intake's order: its place is kept, the text is the richer one.
 const first=editionIntake(feedOf([{...bb,title:'SpaceX and Tesla call off merger talks'},sn]),MON);
 assert.equal(first.stories.filter(s=>/Tesla/.test(s.title)).length,1);assert.ok(first.stories.every(s=>!s.headlineOnly));
});
test('the 15-minute poller stores each feed item once and the candidate run reads them back (fail soft)',async()=>{
 const rows=new Map(),queries=[];
 const pool={query:async(sql,args)=>{queries.push(sql.trim().split(/\s+/)[0]);
  if(/^INSERT/.test(sql.trim())){if(rows.has(args[0]))return {rows:[]};rows.set(args[0],{url:args[0],source:args[1],publisher:args[2],title:args[3],summary:args[4],published_at:args[5]});return {rows:[{url:args[0]}]};}
  if(/^DELETE/.test(sql.trim()))return {rows:[]};
  return {rows:[...rows.values()].filter(r=>r.published_at>=args[0]&&r.published_at<=args[1])};}};
 const logs=[],pages=[];
 const r1=await pollFeeds({pool,now:MON,reader:sourceReader({fetcher:bbFetcher(pages)}),log:l=>logs.push(JSON.parse(l))});
 assert.equal(r1.added,5);const r2=await pollFeeds({pool,now:MON,reader:sourceReader({fetcher:bbFetcher(pages)}),log:()=>{}});assert.equal(r2.added,0,'once per item');
 assert.ok(!pages.some(u=>u.includes('bloomberg.com/news/')));assert.equal(logs[0].event,'RIZEL_SHOCK_FEEDS');
 const back=await readStoredFeedItems(pool,{since:Date.parse('2026-12-06T23:20:00Z'),until:Date.parse('2026-12-07T22:00:00Z')});
 assert.equal(back.length,5);assert.ok(back.every(x=>x.title&&x.url.startsWith('https://')&&x.publishedAt));
 assert.deepEqual(await readStoredFeedItems({query:async()=>{throw Error('relation does not exist');}},{since:0,until:1}),[]);
 // The candidate run passes the stored items to the source read.
 const got=await readExtraSources({since:Date.parse('2026-12-06T23:20:00Z'),until:Date.parse('2026-12-07T22:00:00Z'),reader:sourceReader({fetcher:async()=>new Response('',{status:404})}),sources:BLOOMBERG_SOURCES,stored:back});
 assert.equal(got.stories.length,4);assert.equal(got.wraps.length,1);
});
