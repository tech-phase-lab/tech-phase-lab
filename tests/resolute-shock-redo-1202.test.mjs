import test from 'node:test';
import assert from 'node:assert/strict';
import {redoStars,tableStars,closeCeiling,MAX_FROM_SECTOR,MAX_FROM_INTRADAY,redoLineIssues,gateIssues,choosePublished,finalPlan,redoRunAt,isWrapTitle,wrapMention,REDO_POLICY,BLAND_PHRASES,STAR_BANDS} from '../lib/resolute/shock-redo.ts';
import {RISK_POLICY} from '../lib/resolute/risk-policy.ts';
import {parseCandidate} from '../lib/resolute/shock-picks.ts';
import {SUMMARY_QUESTION,parseRiskArticle} from '../lib/resolute/risk.ts';
import {validateCauses,ruleCauses,causeInput,buildRedoPlan,redoMailText,redoPublishedArticles,republishOwnerEdit,ownerEntries,draftRizel,REDO_RIZEL_INSTRUCTIONS,CAUSE_INSTRUCTIONS,mergeFeeds,backtestTableJa,feedWraps,redoEnabled,runRedoMail,publishRedo} from '../services/resolute-api/shock-redo.mjs';
import {parseFeed,parseLinks,robotsAllows,readExtraSources,sourceReader,REDO_SOURCES,CLIENT_NAME,MIN_BODY_CHARS} from '../services/resolute-api/shock-sources.mjs';
import {hash} from '../services/resolute-api/risk-store.mjs';

// The Dec 1 session (the Dec 2 edition): the large-cap index +1.1%, SOX +4.4% (chip stocks rallied); oil jumped on the tanker story.
const reading=(nas,sox)=>({from:'2026-11-30',nas100:{changePercent:nas,multiple:1.2,same:70,total:100},sox:{changePercent:sox,multiple:2.2,same:36,total:40},fearChange:-5});
const market=(nas=1.1,sox=4.4)=>({index:'nas100',session:'2026-12-01',reading:reading(nas,sox)});
const companyMarket=(stock,ticker='CRDO',basket='sox')=>({index:'company',session:'2026-12-01',company:{ticker,basket},reading:{...reading(1.1,4.4),company:{changePercent:stock,multiple:3}}});
const sid=n=>hash('redo-'+n);
const Q=SUMMARY_QUESTION.ja;

test('★ (owner, Dec 2): ★4/★5 only from the large-cap close; ★3 from the close ≥2% or a sector / stock move; intraday lifts to ★3 at most',()=>{
 assert.deepEqual(STAR_BANDS,RISK_POLICY.stars.bands,'the owner\'s bands as they are');
 // Dec 2: SOX +4.4% is a clear sector move (★3); the tanker story did not cause it, so it gets no ★ at all.
 assert.equal(redoStars(market(),{causal:false,adjust:1}),null);
 assert.equal(redoStars(market(),{causal:true,adjust:0}),3);
 assert.equal(redoStars(market(),{causal:true,adjust:1}),3,'never above ★3 while the large-cap close is under 3.5%');
 assert.equal(redoStars(market(),{causal:true,adjust:-1}),2);
 // The 10 days: Nov 20 (−5.6% close) and Nov 23 (+6.9%) ★5; Nov 24 (−2.0%, SOX −7.9%, intraday −9.7%) ★3.
 const day=(nas,sox,nasIn,soxIn)=>({index:'nas100',session:'2026-11-20',reading:{from:'x',nas100:{changePercent:nas,multiple:1,same:1,total:100,...(nasIn!==undefined?{intraday:{changePercent:nasIn,multiple:1,same:1}}:{})},sox:{changePercent:sox,multiple:1,same:1,total:40,...(soxIn!==undefined?{intraday:{changePercent:soxIn,multiple:1,same:1}}:{})},fearChange:null}});
 assert.equal(tableStars(day(-5.6,-10.7,-6.1,-11.4)),5);assert.equal(tableStars(day(6.9,14,8,15.7)),5);assert.equal(tableStars(day(-2.0,-7.9,-3.0,-9.7)),3);
 assert.equal(tableStars(day(-3.6,-6)),4);assert.equal(tableStars(day(-4.9,-9)),4,'SOX −9% never lifts to ★5');
 assert.equal(tableStars(day(-0.6,-0.7,-4.7,-8.0)),3,'Nov 25: intraday −4.7% / −8.0% lifts to ★3 only');
 assert.equal(tableStars(day(0.4,0.1,0.9,1.9)),2);assert.equal(tableStars(day(0.2,0.3)),1);
 assert.equal(redoStars(day(-3.6,-6),{causal:true,adjust:1}),4,'★5 only when the close gives ★5');
 assert.equal(redoStars(day(-5.6,-10.7),{causal:true,adjust:-1}),4);assert.equal(redoStars(day(-5.6,-10.7),{causal:true,adjust:0}),5);
 assert.equal(closeCeiling(day(-2,-9)),3);assert.equal(closeCeiling(day(-4,-1)),4);assert.equal(closeCeiling(day(5.2,1)),5);
 // No numbers: no ★.
 assert.equal(redoStars({index:'nas100',session:null,reading:null},{causal:true,adjust:1}),null);
 // Single company (owner, Dec 9): the stock's own close, ★4 at most and only from 10% (Credo +12%).
 assert.equal(redoStars(companyMarket(12),{causal:true,adjust:1},['CRDO']),4);assert.equal(redoStars(companyMarket(2.5),{causal:true,adjust:0},['CRDO']),2);
 // A mega-cap whose news moved the index uses the large-cap row.
 const nv=(nas)=>({index:'company',session:'2026-12-01',company:{ticker:'NVDA',basket:'sox'},reading:{...reading(nas,-9),company:{changePercent:-11,multiple:4}}});
 assert.equal(redoStars(nv(-5.2),{causal:true,adjust:0,movedIndex:true},['NVDA']),5);
 assert.equal(redoStars(nv(-5.2),{causal:true,adjust:0,movedIndex:false},['NVDA']),4,'its own −11% close (Dec 9: ★4 from 10%)');
 assert.equal(MAX_FROM_SECTOR,3);assert.equal(MAX_FROM_INTRADAY,3);
});

const facts={title:'イランの発表で原油が4.7%上昇',summary:'北海ブレント原油は4.7%上がり1バレル95ドル前後になりました。タンカー3隻が機雷に触れたと発表されました。',measured:['TP半導体40　終値 +4.4%']};
test('RIZEL draft: bland, hedging, brackets, invented numbers and other first persons are refused; the pack\'s good example passes',()=>{
 assert.deepEqual(redoLineIssues({ja:'タンカーの被害で原油が上げてもSOXは4.4%高で引けました。原油高だけで配分を動かす理由はありません。決めた積立をそのまま続けます。'},facts),[]);
 for(const bad of ['こういう時こそルールを守りましょう。','慌てずにいつも通りでいきましょう。','普段と同じです。','冷静に様子を見ましょう。','長期目線でいきます。','一喜一憂しないことです。'])
  assert.ok(redoLineIssues({ja:bad},facts).includes('bland'),bad);
 assert.ok(redoLineIssues({ja:'原油高が株に効くとは限りません。'},facts).includes('hedge'));
 assert.ok(redoLineIssues({ja:'原油（ブレント）が上がりました。'},facts).includes('brackets'));
 assert.ok(redoLineIssues({ja:'原油は120ドルまで上がりました。'},facts).includes('number'));
 assert.ok(redoLineIssues({ja:'僕は原油高を見ています。'},facts).includes('first-person'));
 assert.ok(redoLineIssues({ja:'原油が上がりました。株も上がりました。'},facts).includes('same-ending'));
 assert.ok(redoLineIssues({ja:'今が買い時です。原油が上がりました。'},facts).includes('advice'));
 assert.ok(redoLineIssues({ja:'今日は静かな一日でした。'},facts).includes('generic'));
 assert.deepEqual(redoLineIssues({ja:''},facts),['empty']);
 assert.ok(redoLineIssues({ja:'Oil rose after the tanker attack in the Strait of Hormuz.'},facts).includes('not-japanese'));
 assert.ok(redoLineIssues({ja:'原油'.repeat(70)},facts).includes('shape'),'at most 120 characters');
 assert.ok(BLAND_PHRASES.test('焦らずいきましょう'));
 for(const s of ['「私」','ルールを守りましょう','一喜一憂しない','とは限りません','crash-preparedness kit','次は雇用統計です','長く持つ人が今日やることはありません'])assert.ok(REDO_RIZEL_INSTRUCTIONS.includes(s),s);
});

test('RIZEL draft: redrafted once with the codes, then the story is dropped (never 「なし」)',async()=>{
 const article=parseRiskArticle({id:sid(1),url:'https://news.example/1',publishedAt:'2026-12-01T19:26:00.000Z',market:market(),stars:3,quoteId:null,pick:{source:'auto'},
  ja:{title:facts.title,source:'StockAnalysis',content:`${facts.summary}\n${Q}`,date:'2026年12月2日'},en:{title:'Oil jumps 4.7%',source:'StockAnalysis',content:`Oil rose.\n${SUMMARY_QUESTION.en}`,date:'December 1, 2026'}});
 const seen=[];let n=0;
 const good=await draftRizel({article,stars:3,call:async x=>{seen.push(x);n++;return n===1?{ja:'冷静にいきましょう。',en:'Stay calm.'}:{ja:'タンカーの被害で原油が上げてもSOXは4.4%高で引けました。原油高だけで配分を動かす理由はありません。決めた積立をそのまま続けます。',en:'Oil near $95, SOX still +4.4%.'};}});
 assert.equal(seen.length,2);assert.match(seen[1].instructions,/REDRAFT/);assert.deepEqual(JSON.parse(seen[1].input).codes,['bland','generic','no-stance']);assert.ok(good.ja.startsWith('タンカー'));
 const logs=[];assert.equal(await draftRizel({article,stars:3,call:async()=>({ja:'冷静にいきましょう。',en:'Stay calm.'}),log:l=>logs.push(l)}),null);
 assert.ok(logs[0].includes('RIZEL_REDO_LINE_DROPPED'));
});

const item=(n,over={})=>({id:sid(n),url:`https://news.example/${n}`,stars:3,market:market(),ja:{title:facts.title,content:`${facts.summary}\n${Q}`},rizel:{ja:'タンカーの被害で原油が上げてもSOXは4.4%高で引けました。原油高だけで配分を動かす理由はありません。決めた積立をそのまま続けます。'},...over});
test('pre-publish gate: English, no numbers, no URL, a bland or empty line — swapped for the next story, or fewer',()=>{
 assert.deepEqual(gateIssues(item(1),{question:Q,facts}),[]);
 assert.deepEqual(gateIssues(item(2,{ja:{title:'x',content:'Brent crude rose 4.7% to about 95ドル a barrel on Tuesday.'}}),{question:Q,facts}),['english']);
 assert.deepEqual(gateIssues(item(3,{market:{index:'nas100',session:null,reading:null}}),{question:Q,facts}),['no-numbers']);
 assert.deepEqual(gateIssues(item(4,{url:null}),{question:Q,facts}),['no-url']);
 assert.deepEqual(gateIssues(item(5,{rizel:{ja:'いつも通りでいきましょう。'}}),{question:Q,facts}),['bland-line']);
 assert.deepEqual(gateIssues(item(6,{rizel:null}),{question:Q,facts}),['bland-line']);
 assert.deepEqual(gateIssues(item(7,{rizel:{ja:'自分の言葉で。'},owner:true}),{question:Q,facts}),[],'the owner\'s own line is never checked');
 const list=[item(2,{url:null}),item(3),item(4,{rizel:null}),item(5),item(6),item(7)];
 const {chosen,skipped}=choosePublished(list,x=>gateIssues(x,{question:Q,facts}));
 assert.deepEqual(chosen.map(x=>x.id),[sid(3),sid(5),sid(6)]);assert.deepEqual(skipped.map(s=>s.codes),[['no-url'],['bland-line']]);
 assert.equal(choosePublished([item(1,{url:null})],x=>gateIssues(x,{question:Q,facts})).chosen.length,0,'fewer, even none');
 assert.equal(REDO_POLICY.maxStories,3);
});

test('schedule: 01:00 first mail, 06:00 final mail, 08:20 publish (JST)',()=>{
 assert.equal(redoRunAt(new Date('2026-12-01T16:00:00Z')),'first');assert.equal(redoRunAt(new Date('2026-12-01T16:20:00Z')),'first');
 assert.equal(redoRunAt(new Date('2026-12-01T21:00:00Z')),'final');assert.equal(redoRunAt(new Date('2026-12-01T23:20:00Z')),'publish');
 assert.equal(redoRunAt(new Date('2026-12-01T18:00:00Z')),null);
 assert.deepEqual([REDO_POLICY.firstMailJst,REDO_POLICY.finalMailJst,REDO_POLICY.publishJst],['01:00','06:00','08:20']);
});

test('final plan: the owner\'s picks and edits stay (owner ★ kept), others re-starred on the close, a bigger new story swapped in and marked',()=>{
 const first=[{id:'a',stars:3,rizel:{ja:'A'},owner:{picked:false,stars:true,rizel:false}},{id:'b',stars:3,rizel:{ja:'B'}},{id:'c',stars:2,rizel:{ja:'C'}}];
 const fresh=[{id:'a',stars:2},{id:'b',stars:4},{id:'c',stars:2},{id:'d',stars:4,rizel:{ja:'D'}}];
 const r=finalPlan(first,fresh);
 assert.deepEqual(r.map(e=>[e.id,e.stars]),[['a',3],['b',4],['d',4]]);
 assert.deepEqual(r[2].swappedIn,{replaced:'c'});
 // A first-plan story that no longer qualifies (no ★ on the close) leaves; a new one fills the place.
 const r2=finalPlan([{id:'x',stars:3,rizel:{ja:'X'}}],[{id:'x',stars:null},{id:'y',stars:2,rizel:{ja:'Y'}}]);
 assert.deepEqual(r2.map(e=>[e.id,e.stars,!!e.swappedIn]),[['y',2,true]]);
 assert.deepEqual(finalPlan([],[{id:'p',stars:3},{id:'q',stars:null}]),[{id:'p',stars:3}],'no 01:00 plan: nothing marked as swapped');
 // The owner's line edit survives the re-star.
 const own=ownerEntries({planned:[{id:'a',stars:3,rizel:{ja:'AI'}}],picks:[{id:'a',stars:3,rizel:{ja:'オーナーの一言'}}]});
 assert.deepEqual(own[0].owner,{picked:false,stars:false,rizel:true});
 assert.equal(finalPlan(own,[{id:'a',stars:4}])[0].rizel.ja,'オーナーの一言');assert.equal(finalPlan(own,[{id:'a',stars:4}])[0].stars,4,'★ re-starred when the owner kept the ★');
});

test('wraps: titles recognised; a story the wraps name scores, the tanker story on a chip-rally day does not',()=>{
 for(const t of ['Stock market today: Nasdaq rallies as chip stocks surge','How major US stock indexes fared Tuesday, 12/1/2026','Wall St ends higher as chipmakers rally','Stocks close higher led by semiconductors','Dow, S&P 500, Nasdaq rise'])assert.ok(isWrapTitle(t),t);
 for(const t of ['Oil jumps 4.7% after Iran says tankers hit mines','Marvell beats estimates'])assert.ok(!isWrapTitle(t),t);
 const wraps=['Stock market today: Nasdaq rallies as Marvell and Credo results lift chipmakers. Marvell jumped after raising its outlook; Credo surged.'];
 assert.ok(wrapMention('Marvell raises outlook as AI demand surges',wraps)>=0.5);
 assert.ok(wrapMention('Oil jumps after Iran says tankers hit mines in Hormuz',wraps)<0.5);
 const rc=ruleCauses([{title:'Oil jumps after Iran says tankers hit mines in Hormuz'},{title:'Marvell raises outlook as AI demand surges'}],[{title:'w',text:wraps[0]}]);
 assert.deepEqual(rc.map(x=>x.key),['s2']);assert.equal(rc[0].adjust,0);
});

test('cause judgement: validated (keys, ±1, Japanese reasons, no invented numbers); the instructions carry the tanker example',()=>{
 const input=causeInput({day:'2026-12-02',stories:[{title:'Marvell raises outlook',body:'Marvell raised its outlook.',market:market()},{title:'Oil jumps',body:'Oil rose 4.7%.',market:market()}],wraps:[{title:'Stock market today',text:'Chip stocks rallied.'}]});
 assert.equal(input.indexes.tpSemiconductor40.closePercent,4.4);assert.equal(input.stories[0].table,3);
 const ok={stories:[{key:'s1',causal:true,adjust:0,movedIndex:false,reasonJa:'まとめ記事が半導体高の理由に挙げています',reasonEn:'Wraps cite it for the chip rally.'},{key:'s2',causal:false,adjust:0,movedIndex:false,reasonJa:'原油は上げたが株の動きの理由ではありません',reasonEn:'Not the reason for the stock move.'}]};
 assert.equal(validateCauses(ok,input).length,2);
 assert.equal(validateCauses({stories:[{...ok.stories[0],adjust:2}]},input),null,'±1 only');
 assert.equal(validateCauses({stories:[{...ok.stories[0],reasonJa:'Wraps cite it.'}]},input),null,'Japanese reason');
 assert.equal(validateCauses({stories:[{...ok.stories[0],reasonJa:'半導体が9%上げた理由です'}]},input),null,'no invented number');
 assert.equal(validateCauses({stories:[{...ok.stories[0],key:'s9'}]},input),null);
 assert.match(CAUSE_INSTRUCTIONS,/tanker attack/);assert.match(CAUSE_INSTRUCTIONS,/good and bad news alike/);
});

// The Dec 2 day, end to end with fake AI steps: the tanker story is not causal; Marvell and Credo results (the wraps name them) are.
const row=(title,publishedAt,{tickers=[],lane='company',body}={})=>({title,bodyEn:body??`${title}. The report gave the details of what happened, named the companies, and said investors reacted during the session.`,url:`https://news.example/${encodeURIComponent(title).slice(0,60)}`,publishedAt,publisher:'StockAnalysis',tickers,lane,sentiment:'neutral'});
const feedOf=items=>({ok:true,enabled:false,items:[],officialUpdates:[],reportUpdates:items,reportCoverage:{configured:true,marketLane:true}});
const NOW=new Date('2026-12-01T21:00:00Z');
const MOVES={'2026-12-01':{nas100:{previousDate:'2026-11-30',changePercent:1.1,typicalPercent:0.9,up:70,down:30,total:100},sox:{previousDate:'2026-11-30',changePercent:4.4,typicalPercent:2,up:36,down:4,total:40},fear:{level:17,previousLevel:18},
 stocks:{MRVL:{previousDate:'2026-11-30',changePercent:9.5,typicalPercent:3},CRDO:{previousDate:'2026-11-30',changePercent:12.1,typicalPercent:4}}}};
const dec2Feed=()=>feedOf([row('Oil jumps 4.7% after Iran says tankers hit mines in Strait of Hormuz','2026-12-01T19:26:00.000Z',{lane:'market'}),
 row('Chip stocks rally as AI demand lifts semiconductors','2026-12-01T20:30:00.000Z',{lane:'market'}),
 row('Marvell raises outlook as AI data center demand surges','2026-12-01T13:05:00.000Z',{tickers:['MRVL']}),
 row('Credo revenue jumps as AI connectivity demand surges','2026-12-01T13:10:00.000Z',{tickers:['CRDO']})]);
const wraps=[{title:'Stock market today: Nasdaq rises as chip stocks rally on AI demand',url:'https://www.cnbc.com/x',publisher:'CNBC',text:'Chip stocks rallied as Marvell and Credo results showed AI demand. Oil jumped after the tanker report but stocks shrugged it off.'}];
const japaneseSummarize=async c=>parseRiskArticle({id:c.id,url:c.url,publishedAt:c.publishedAt,market:c.market,stars:null,quoteId:null,
 ja:{title:c.title.startsWith('Oil')?'イランの発表で原油が4.7%上昇':c.title.startsWith('Chip')?'AI需要で半導体株が上昇':c.title.startsWith('Marvell')?'マーベルが見通しを引き上げ':'クレドの売上高が急増',source:'StockAnalysis',content:`${c.title.startsWith('Chip')?'AI需要を受けて半導体株が買われました。':c.title.startsWith('Marvell')?'マーベルはAIデータセンター需要で見通しを引き上げました。':'記事は発表の内容を伝えています。'}\n${Q}`,date:'2026年12月2日'},
 en:{title:c.title,source:'StockAnalysis',content:`Reported.\n${SUMMARY_QUESTION.en}`,date:'December 1, 2026'}});
const judge=async({stories})=>({by:'ai',verdicts:stories.map((s,i)=>({key:`s${i+1}`,causal:!s.title.startsWith('Oil'),adjust:0,movedIndex:false,reason:{ja:s.title.startsWith('Oil')?'原油は上げたが株の動きの理由ではありません':'まとめ記事が上げの理由に挙げています',en:'x'}}))});
const VIEWS=['追いかけて買う理由はまだありません。','決めた配分はそのままで十分だ。','上がった日に飛びつかないのが私のやり方。'];let nDraft=0;
const draft=async({article})=>({ja:`${article.ja.title.slice(0,8)}の件でSOXは4.4%高で引けました。${VIEWS[nDraft++%3]}`,en:'x',by:'ai'});

test('the Dec 2 day: the tanker story gets no ★ and is not planned; the chip rally and the watched results are, with numbers and lines',async()=>{
 const built=await buildRedoPlan({feed:dec2Feed(),extra:{stories:[],wraps},now:NOW,moves:MOVES,judge,summarize:japaneseSummarize,draft});
 const title=id=>built.candidates.find(c=>c.id===id).ja.title;
 // Never a strict pick (no ★ from the judgement); since Dec 8 the rescue may fill the third place with it (★3 at most).
 assert.ok(!built.planned.some(p=>title(p.id).includes('原油')&&!p.rescue),'never the tanker story as a cause');
 assert.ok(built.planned.length>=1&&built.planned.length<=3);
 // Owner, Dec 9: Credo's own +12.1% close is ★4 (single company ≥10%); everything else ★3 at most on a +4.4% SOX day.
 assert.ok(built.planned.every(p=>p.rizel?.ja&&p.stars<=(title(p.id).includes('クレド')?4:3)),'lines, and ★3 at most on a +4.4% SOX day (Credo +12.1%: ★4)');
 const oil=built.candidates.find(c=>c.ja.title.includes('原油'));if(!built.planned.some(p=>p.id===oil?.id))assert.equal(oil?.suggested.stars??null,null);
 const text=redoMailText({mode:'final',day:'2026-12-02',candidates:built.candidates,planned:built.planned,wraps:built.wraps});
 assert.ok(text.includes('最終版'));assert.ok(!/リゼルの一言: なし/.test(text));assert.ok(text.includes('数字:'));assert.ok(text.includes('確かめたまとめ記事:'));
 // An English summary never reaches the plan: withheld as needing a summary.
 const english=await buildRedoPlan({feed:dec2Feed(),extra:{stories:[],wraps},now:NOW,moves:MOVES,judge,draft,summarize:async c=>{const a=await japaneseSummarize(c);return {...a,ja:{...a.ja,content:`Chip stocks rallied as AI demand lifted semiconductors on Tuesday.\n${Q}`}};}});
 assert.equal(english.planned.length,0);assert.ok(english.candidates.every(c=>c.withheld==='not-japanese'));
 // A bland line is never used (owner, Dec 8: the story stays, with the safe line).
 const bland=await buildRedoPlan({feed:dec2Feed(),extra:{stories:[],wraps},now:NOW,moves:MOVES,judge,summarize:japaneseSummarize,draft:async()=>({ja:'いつも通りでいきましょう。',en:'x',by:'ai'})});
 assert.ok(bland.planned.length>=1);assert.ok(bland.planned.every(p=>p.rizel.fallback===true));
 assert.equal(mergeFeeds(feedOf([]),{stories:[{title:'t',body:'b',url:'https://x.example/',publishedAt:'2026-12-01T20:00:00Z',publisher:'CNBC'}]}).reportUpdates.length,1);
});

// Distinct stories (the final plan's gate, owner Dec 13, treats near-identical headlines as one event).
const STORY_TITLE=n=>['Chip stocks rally on AI demand','Fed officials signal a pause in rate cuts','Oil prices jump after supply cut','Retail sales beat forecasts','Treasury yields climb to new high','Dollar weakens against yen'][(n-1)%6]+(n>6?` (${n})`:'');
const cand=(n,stars,over={})=>parseCandidate({id:sid(n),url:`https://news.example/${n}`,publishedAt:'2026-12-01T20:00:00.000Z',group:'market',rank:n,source:{title:STORY_TITLE(n),tickers:[],publisher:'CNBC'},
 ja:{title:`ニュース${n}`,source:'CNBC',content:`半導体株が買われました。\n${Q}`,date:'2026年12月2日'},en:{title:`Story ${n}`,source:'CNBC',content:`Reported.\n${SUMMARY_QUESTION.en}`,date:'December 1, 2026'},market:market(),suggested:{stars,reason:{ja:'まとめ記事が理由に挙げています',en:'x'},by:'ai'},...over});
test('publish 08:20: the final plan as stored, gate again; the owner\'s edit after the publish replaces the day at once',async()=>{
 const line={ja:'SOXは4.4%高で引けました。決めた配分はそのままで十分だ。',by:'ai'};
 const rowState={state:'ready',candidates:[cand(1,3),cand(2,3,{ja:{title:'ニュース2',source:'CNBC',content:`Chips rallied on Tuesday after strong AI demand reports.\n${Q}`,date:'2026年12月2日'}}),cand(3,2)],
  planned:[{id:sid(1),stars:3,rizel:line},{id:sid(2),stars:3,rizel:{ja:'SOXは4.4%高です。AI需要で上げた日に追いかけないのが私のやり方。',by:'ai'}},{id:sid(3),stars:2,rizel:{ja:'SOXが4.4%上げた日です。上がった日に飛びつかないのが私のやり方。',by:'ai'}}],picks:null,added:[]};
 const r=redoPublishedArticles({row:rowState,day:'2026-12-02'});
 assert.deepEqual(r.articles.map(a=>a.ja.title),['ニュース1','ニュース3']);assert.deepEqual(r.skipped.map(s=>s.codes),[['english']]);
 assert.ok(r.articles.every(a=>a.rizel?.ja));
 // The run: claims once, stores the day, never waits for an answer.
 const writes=[];const pool={query:async sql=>{writes.push(sql);if(sql.startsWith('UPDATE resolute.shock_candidates SET published_at'))return {rows:writes.filter(s=>s.startsWith('UPDATE resolute.shock_candidates SET published_at')).length===1?[rowState]:[]};
  // The day's row exists (Dec 9: a missing row is claimed with a new one; an existing one never twice).
  if(sql.trim().startsWith('INSERT INTO resolute.shock_candidates'))return {rows:[]};return {rows:[{day:'2026-12-02'}]};}};
 assert.equal((await publishRedo({pool,now:new Date('2026-12-01T23:20:00Z'),log:()=>{}})).count,2);
 assert.equal((await publishRedo({pool,now:new Date('2026-12-01T23:21:00Z'),log:()=>{}})).state,'already-published');
 // Owner edit after the publish: ★ and line as the owner set them, immediately.
 const saved=[];const pool2={query:async(sql,args)=>{if(sql.startsWith('SELECT'))return {rows:[{...rowState,picks:[{id:sid(3),stars:4,rizel:{ja:'私ならここを見ます。'}}]}]};saved.push(JSON.parse(args[1]));return {rows:[{day:'2026-12-02'}]};}};
 const e=await republishOwnerEdit({pool:pool2,day:'2026-12-02'});
 assert.equal(e.state,'republished');assert.deepEqual(saved[0].map(a=>[a.ja.title,a.stars,a.rizel.ja]),[['ニュース3',4,'私ならここを見ます。']]);
});

test('mails: first (01:00) and final (06:00) in the same shape; swapped stories are marked',()=>{
 const c=[cand(1,3),cand(2,4)];
 const first=redoMailText({mode:'first',day:'2026-12-02',candidates:c,planned:[{id:sid(1),stars:3,rizel:{ja:'ニュース1の件です。'}}]});
 assert.ok(first.includes('1回目'));assert.ok(first.includes('06:00に終値で★を付け直した最終版'));assert.ok(first.includes('このニュースを直す:'));assert.ok(first.includes('出典: CNBC https://news.example/1'));
 const fin=redoMailText({mode:'final',day:'2026-12-02',candidates:c,planned:[{id:sid(2),stars:4,rizel:{ja:'ニュース2の件です。'},swappedIn:{replaced:sid(1)}}]});
 assert.ok(fin.includes('【入れ替え】'));assert.ok(fin.includes('「ニュース1」と入れ替え'));assert.ok(fin.includes('返事は待ちません'));
});

test('first and final runs: the final run keeps the owner\'s edits from the first mail and marks a bigger new story',async()=>{
 const rowAfterFirst={state:'ready',candidates:[cand(1,3)],planned:[{id:sid(1),stars:3,rizel:{ja:'ニュース1の件です。'}}],picks:[{id:sid(1),stars:3,rizel:{ja:'私の一言です。'}}],added:[],published_at:null};
 const stored=[],mails=[];const pool={query:async(sql,args)=>{if(sql.startsWith('SELECT'))return {rows:[rowAfterFirst]};stored.push(args);return {rows:[]};}};
 const build=async()=>({candidates:[cand(1,3),cand(2,4)],planned:[{id:sid(1),stars:3,rizel:{ja:'ニュース1の件です。'}},{id:sid(2),stars:4,rizel:{ja:'ニュース2の件です。'}}],wraps:[],diagnostics:{}});
 const r=await runRedoMail({mode:'final',pool,readFeed:async()=>feedOf([]),readSources:async()=>({stories:[],wraps:[]}),now:NOW,build,mail:async x=>{mails.push(x);return {state:'sent'};},log:()=>{}});
 assert.equal(r.state,'ready');
 const plan=JSON.parse(stored[0][2]);
 assert.equal(plan[0].rizel.ja,'私の一言です。','the owner\'s line kept');assert.ok(plan.some(p=>p.id===sid(2)&&p.swappedIn),'the new bigger story is marked');
 assert.ok(redoMailText(mails[0]).includes('【オーナーの修正を反映】'));
 assert.equal(redoEnabled({}),false,'off until the owner approves the switch');assert.equal(redoEnabled({RESOLUTE_SHOCK_REDO:'true'}),true);
});

test('sources: RSS and hub links parsed, robots.txt respected, every source fails soft, teasers backfilled or dropped',async()=>{
 const rss='<rss><channel><item><title><![CDATA[Stock market today: Nasdaq rises as chip stocks rally]]></title><link>https://www.cnbc.com/2026/12/01/stock-market-today.html</link><pubDate>Tue, 01 Dec 2026 21:05:00 GMT</pubDate><description>Chips led.</description></item>'
  +'<item><title>Marvell raises outlook</title><link>https://www.cnbc.com/2026/12/01/marvell.html</link><pubDate>Tue, 01 Dec 2026 21:30:00 GMT</pubDate><description>Short teaser.</description></item>'
  +'<item><title>Bad item</title><link>http://insecure.example/</link><pubDate>x</pubDate></item></channel></rss>';
 const items=parseFeed(rss,'CNBC');assert.equal(items.length,2);assert.equal(items[0].publishedAt,'2026-12-01T21:05:00.000Z');
 assert.equal(parseLinks('<a href="/article/abc">How major US stock indexes fared Tuesday, 12/1/2026</a><a href="/x">Other</a>','https://apnews.com/hub/financial-markets',/How major US stock indexes fared/,'AP','2026-12-01T21:00:00.000Z')[0].url,'https://apnews.com/article/abc');
 const robots='User-agent: *\nDisallow: /search\nAllow: /search/ok\n\nUser-agent: GPTBot\nDisallow: /';
 assert.equal(robotsAllows(robots,'/2026/12/01/x.html'),true);assert.equal(robotsAllows(robots,'/search?q=x'),false);assert.equal(robotsAllows(robots,'/search/ok'),true);
 assert.equal(robotsAllows('User-agent: *\nDisallow: /',`/rss`),false);
 assert.ok(CLIENT_NAME.startsWith('TechPhaseNewsBot'));assert.ok(REDO_SOURCES.some(s=>s.id==='cnbc-markets'));
 // Owner, Dec 13 (weekend feeds): Yahoo (robots) and AP (403) removed; technology, Fed and AI-company feeds added, the official ones headline-only.
 assert.ok(!REDO_SOURCES.some(s=>s.id==='ap-markets'||s.id==='yahoo-indexes'));
 for(const id of ['cnbc-technology','wsj-tech','fed-press','fed-speeches','openai-news','google-ai'])assert.ok(REDO_SOURCES.some(s=>s.id===id),id);
 for(const id of ['cnbc-technology','wsj-tech','fed-press','fed-speeches','openai-news','google-ai'])assert.equal(REDO_SOURCES.find(s=>s.id===id).headlineOnly,true,id);
 assert.ok(REDO_SOURCES.every(s=>s.kind==='rss'&&s.url.startsWith('https://')));
 const article='<p>'+'Chip stocks rallied on Tuesday as Marvell and Credo reported strong results and AI demand lifted the sector. '.repeat(6)+'</p>';
 const fetcher=async url=>{const u=String(url);
  if(u.endsWith('/robots.txt'))return u.includes('dowjones')?new Response('User-agent: *\nDisallow: /',{status:200}):new Response('User-agent: *\nDisallow: /search',{status:200});
  if(u.includes('cnbc.com/id/20910258'))return new Response(rss,{status:200});
  if(u.includes('yahoo'))throw Error('network');
  if(u.includes('apnews'))return new Response('denied',{status:403});
  if(u.includes('cnbc.com/2026'))return new Response(article,{status:200});
  return new Response('',{status:404});};
 const logs=[],reader=sourceReader({fetcher,log:l=>logs.push(l)});
 const got=await readExtraSources({since:Date.parse('2026-12-01T00:00:00Z'),until:Date.parse('2026-12-01T22:00:00Z'),reader});
 assert.equal(got.wraps.length,1);assert.ok(got.wraps[0].text.length>=MIN_BODY_CHARS,'the wrap\'s article text');
 assert.equal(got.stories.length,1);assert.equal(got.stories[0].title,'Marvell raises outlook');assert.ok(got.stories[0].body.length>=MIN_BODY_CHARS,'teaser backfilled from its article');
 assert.ok(got.stats.failed.some(f=>f.id==='cnbc-technology'&&f.code==='http-404'),'a feed that fails is skipped (fails soft)');
 assert.ok(got.stats.failed.some(f=>f.code==='robots'),'MarketWatch refused by its robots.txt here: not read');
 assert.ok(logs.some(l=>l.includes('RIZEL_SHOCK_SOURCE_FAILED')));
 // A teaser whose article cannot be read is dropped; since Dec 9 a must-capture one (a watched company's results) stays as a
 // headline-only story (its own headline and teaser, never the page).
 const r2=await readExtraSources({since:Date.parse('2026-12-01T00:00:00Z'),until:Date.parse('2026-12-01T22:00:00Z'),reader:sourceReader({fetcher:async u=>String(u).endsWith('/robots.txt')?new Response('',{status:404}):String(u).includes('cnbc.com/id/20910258')?new Response(rss):new Response('',{status:500})}),sources:REDO_SOURCES.slice(0,1)});
 assert.equal(r2.stories.length,1);assert.equal(r2.stories[0].headlineOnly,true);assert.equal(r2.stories[0].body,'Marvell raises outlook. Short teaser.');assert.equal(r2.stats.teasersDropped,0);
 const rss3=rss.replace('Marvell raises outlook','Retail chain opens new stores');
 const r3=await readExtraSources({since:Date.parse('2026-12-01T00:00:00Z'),until:Date.parse('2026-12-01T22:00:00Z'),reader:sourceReader({fetcher:async u=>String(u).endsWith('/robots.txt')?new Response('',{status:404}):String(u).includes('cnbc.com/id/20910258')?new Response(rss3):new Response('',{status:500})}),sources:REDO_SOURCES.slice(0,1)});
 assert.equal(r3.stories.length,0);assert.equal(r3.stats.teasersDropped,1);
});

test('backtest: the Japanese table lists picks, ★, both indexes and the line, and explains every ★5',()=>{
 const t=backtestTableJa([{day:'2026-11-21',session:'2026-11-20',nas100:-5.6,sox:-10.7,picks:[{title:'AI株が急落',stars:5,reason:'まとめ記事が急落の理由に挙げています',rizel:'私はここを見ます。',numbers:['TP大型株100　終値 −5.6%']}]},
  {day:'2026-11-19',session:'2026-11-18',nas100:0.4,sox:0.1,picks:[]}]);
 assert.ok(t.includes('| 2026-11-21 | 2026-11-20 | -5.6% | -10.7% | AI株が急落 | ★5 |'));assert.ok(t.includes('★5は1回でした。'));assert.ok(t.includes('表で★5になる値動き'));
 assert.ok(t.includes('相場を動かしたと確かめられたニュースなし'));
 assert.equal(feedWraps(feedOf([row('Stock market today: Nasdaq falls','2026-12-01T21:00:00.000Z')]),0,Date.parse('2026-12-02T00:00:00Z')).length,1);
});

test('owner edits: accepted from the 01:00 mail, and after the publish they replace the published day at once (only with the redesign on)',async()=>{
 const {saveOwnerPicks,ownerShockDay}=await import('../services/resolute-api/risk-store.mjs');
 const {redoAnswerOpen,REDO_CRON}=await import('../lib/resolute/shock-redo.ts');
 assert.equal(redoAnswerOpen('2026-12-02',new Date('2026-12-01T16:00:00Z')),true,'01:00 JST');
 assert.equal(redoAnswerOpen('2026-12-02',new Date('2026-12-01T15:59:00Z')),false);
 assert.equal(redoAnswerOpen('2026-12-02',new Date('2026-12-02T03:00:00Z')),true,'after the publish, same day');
 assert.deepEqual(REDO_CRON,{candidates:'0 16,21 * * *',publish:'20 23 * * *'});
 const line={ja:'ニュース1の件でSOXは4.4%高で引けました。',by:'ai'};
 const state={state:'ready',candidates:[cand(1,3)],planned:[{id:sid(1),stars:3,rizel:line}],picks:null,added:[],revision:0,published_at:'2026-12-01T23:20:00.000Z'};
 const days=[];
 const pool={query:async(sql,args)=>{
  if(sql.startsWith('SELECT candidates,revision,published_at'))return {rows:[state]};
  if(sql.startsWith('UPDATE resolute.shock_candidates SET picks')){if(!args[5]&&state.published_at)return {rows:[]};state.picks=JSON.parse(args[1]);state.revision++;return {rows:[{revision:state.revision}]};}
  if(sql.startsWith('SELECT state,candidates,planned,picks,added'))return {rows:[state]};
  if(sql.startsWith('UPDATE resolute.risk_days')){days.push(JSON.parse(args[1]));return {rows:[{day:args[0]}]};}
  if(sql.startsWith('SELECT state,candidates,planned,added,picks'))return {rows:[{...state}]};
  return {rows:[]};}};
 const env=process.env.RESOLUTE_SHOCK_REDO;
 try{
  delete process.env.RESOLUTE_SHOCK_REDO;
  assert.equal((await saveOwnerPicks(pool,{day:'2026-12-02',baseRevision:0,picks:[{id:sid(1),stars:4}]},new Date('2026-12-02T00:00:00Z'))).status,409,'off: closed after the publish, as before');
  process.env.RESOLUTE_SHOCK_REDO='true';
  const r=await saveOwnerPicks(pool,{day:'2026-12-02',baseRevision:0,picks:[{id:sid(1),stars:4,rizel:{ja:'私はここを見ます。'}}]},new Date('2026-12-02T00:00:00Z'));
  assert.equal(r.status,200);assert.equal((await r.json()).republished,'republished');
  assert.deepEqual(days[0].map(a=>[a.stars,a.rizel.ja]),[[4,'私はここを見ます。']]);
  const day=await ownerShockDay(pool,new Date('2026-12-01T16:30:00Z'));assert.equal(day.day,'2026-12-02');assert.equal(day.open,true,'open from 01:00');
 }finally{if(env===undefined)delete process.env.RESOLUTE_SHOCK_REDO;else process.env.RESOLUTE_SHOCK_REDO=env;}
});

test('after-close results (Marvell, Dec 1 16:47 ET) are planned the next morning with the session that has just closed, once',async()=>{
 const {CARRY_HOURS}=await import('../services/resolute-api/shock-redo.mjs');assert.equal(CARRY_HOURS,24);
 const now=new Date('2026-12-02T21:00:00Z');
 const moves={'2026-12-02':{nas100:{previousDate:'2026-12-01',changePercent:0.3,typicalPercent:0.9,up:55,down:45,total:100},sox:{previousDate:'2026-12-01',changePercent:-0.8,typicalPercent:2,up:15,down:25,total:40},fear:{level:17,previousLevel:17},
  stocks:{MRVL:{previousDate:'2026-12-01',changePercent:-6.2,typicalPercent:3}}}};
 const feed=feedOf([row('Marvell stock falls as pending Lumentum deal clouds over upbeat earnings','2026-12-01T21:47:00.000Z',{tickers:['MRVL']})]);
 const judgeAll=async({stories})=>({by:'ai',verdicts:stories.map((_,i)=>({key:`s${i+1}`,causal:true,adjust:0,movedIndex:false,reason:{ja:'決算後の下げです',en:'x'}}))});
 const summarize=async c=>parseRiskArticle({id:c.id,url:c.url,publishedAt:c.publishedAt,market:c.market,stars:null,quoteId:null,ja:{title:'マーベル株が下落',source:'MarketWatch',content:`マーベルは決算を発表しました。ルメンタムの買収計画が重荷になりました。\n${Q}`,date:'2026年12月2日'},en:{title:c.title,source:'MarketWatch',content:`Reported.\n${SUMMARY_QUESTION.en}`,date:'December 1, 2026'}});
 const draftLine=async()=>({ja:'マーベルは決算後に6.2%下げて引けました。この下げで決めた配分を変えないのが私の答えです。',en:'x',by:'ai'});
 const built=await buildRedoPlan({feed,now,moves,judge:judgeAll,summarize,draft:draftLine});
 assert.equal(built.planned.length,1);assert.equal(built.planned[0].stars,3,'stock −6.2% is ★3 (owner, Dec 9: single company 5% to under 10%)');
 assert.equal(built.candidates[0].market.reading.company.changePercent,-6.2);
 const again=await buildRedoPlan({feed,now,moves,judge:judgeAll,summarize,draft:draftLine,exclude:new Set([built.planned[0].id])});
 assert.equal(again.planned.length,0,'never published twice');
});

test('the 01:00 first mail measures the session still trading; the 06:00 final mail the closed one',async()=>{
 const {firstEdition,sessionInProgress}=await import('../services/resolute-api/shock-redo.mjs');
 const at1=new Date('2026-12-01T16:00:00Z');assert.equal(sessionInProgress(at1),'2026-12-01');
 assert.equal(firstEdition('first',at1).session,'2026-12-01');assert.equal(firstEdition('final',new Date('2026-12-01T21:00:00Z')).session,'2026-12-01');
 assert.equal(sessionInProgress(new Date('2026-12-01T21:30:00Z')),null,'after the close');
 assert.ok(redoMailText({mode:'first',day:'2026-12-02',candidates:[],planned:[]}).includes('6:00の最終版で★を付けます'));
});

test('backtest run: one plan per day from the 06:00 view, nothing written, a story never repeated, each day logged',async()=>{
 const {runRedoBacktest}=await import('../services/resolute-api/shock-redo.mjs');
 const calls=[],logs=[];
 const build=async({now,exclude})=>{calls.push({now:now.toISOString(),exclude:[...exclude]});return {candidates:[cand(1,3)],planned:exclude.has(sid(1))?[]:[{id:sid(1),stars:3,rizel:{ja:'ニュース1の件です。'}}],diagnostics:{judged:1,causal:1,cause:'ai'}};};
 const rows=await runRedoBacktest({days:['2026-12-01','2026-12-02'],readFeed:async()=>feedOf([]),readMoves:async()=>MOVES,build,log:l=>logs.push(l)});
 assert.deepEqual(calls.map(c=>c.now),['2026-11-30T21:00:00.000Z','2026-12-01T21:00:00.000Z']);
 assert.equal(rows[0].picks.length,1);assert.equal(rows[1].picks.length,0,'not published twice');assert.deepEqual(calls[1].exclude,[sid(1)]);
 assert.equal(rows[1].nas100,1.1);assert.equal(logs.filter(l=>l.includes('RIZEL_SHOCK_REDO_BACKTEST_DAY')).length,2);
});

// ---- Backtest findings (Dec 2): each fixed with a test. ----
import {sameTopic,badSourceUrl,FUTURES,scoredOnOwnSession,indexRowStars} from '../lib/resolute/shock-redo.ts';
import {isJapaneseHeadline,isJapanesePick} from '../lib/resolute/ja-text.ts';
test('backtest 1: an English headline never passes a pick path (gate, candidate summary check, plan)',async()=>{
 const t='Nasdaq Set for Fresh Decline as Tech Selloff Deepens';
 assert.equal(isJapaneseHeadline(t),false);assert.equal(isJapaneseHeadline('Nasdaq Set for Fresh Decline…'),false);
 for(const ok of ['イランの発表で原油が4.7%上昇','GB300','NVDA決算','Story 1'])assert.equal(isJapaneseHeadline(ok),true,ok);
 assert.deepEqual(gateIssues(item(1,{ja:{title:t,content:`${facts.summary}\n${Q}`}}),{question:Q,facts}),['english']);
 const {japaneseSummary,planPicks}=await import('../services/resolute-api/shock-candidates.mjs');
 const c=cand(9,3,{ja:{title:t,source:'CNBC',content:`ナスダックが下げました。\n${Q}`,date:'2026年11月21日'}});
 assert.equal(japaneseSummary(c.ja),false);assert.equal(isJapanesePick({title:t,content:'ナスダックが下げました。'}),false);
 assert.deepEqual(await planPicks({candidates:[c],line:async()=>({ja:'ナスダックの件です。',en:'x',by:'ai'}),vary:async({entries})=>entries.map(e=>e.rizel)}),[]);
});
test('backtest 2: one pick per event or topic (three Fed speakers, three Nvidia rebound items, two Trump GDP items)',async()=>{
 assert.ok(sameTopic({title:'Fed\'s Cook says rate cuts should wait'},{title:'Fed\'s Waller sees room for a December cut'}));
 assert.ok(sameTopic({title:'Nvidia rebounds as AI trade returns'},{title:'Nvidia stock jumps 8% in rebound'}));
 assert.ok(sameTopic({title:'Trump says GDP will boom next year'},{title:'Trump touts GDP growth forecast at rally'}));
 assert.ok(!sameTopic({title:'Marvell raises outlook on AI demand'},{title:'Fed holds rates steady'}));
 const fed=['Fed\'s Cook says rate cuts should wait','Fed\'s Waller sees room for a December rate cut','Fed\'s Jefferson says inflation risks remain'];
 const f=feedOf([...fed.map((t,i)=>row(t,`2026-12-01T1${5+i}:00:00.000Z`,{lane:'market'})),row('Marvell raises outlook as AI data center demand surges','2026-12-01T15:30:00.000Z',{tickers:['MRVL']})]);
 const judgeAll=async({stories})=>({by:'ai',verdicts:stories.map((_,i)=>({key:`s${i+1}`,causal:true,adjust:0,movedIndex:false,reason:{ja:'まとめ記事が理由に挙げています',en:'x'}}))});
 const summarize=async c=>parseRiskArticle({id:c.id,url:c.url,publishedAt:c.publishedAt,market:c.market,stars:null,quoteId:null,ja:{title:c.title.startsWith('Fed')?'FRB高官の発言':'マーベルの見通し',source:'CNBC',content:`記事は発言の内容を伝えています。\n${Q}`,date:'2026年12月2日'},en:{title:c.title,source:'CNBC',content:`Reported.\n${SUMMARY_QUESTION.en}`,date:'December 1, 2026'}});
 const views=['の件でSOXは4.4%高で引けました。発言ひとつで決めた配分を変える理由はありません。','の発言のあともSOXは4.4%高だった。決めた積立はそのまま続ける。','でSOXは4.4%上げて終えた。上がった日に追いかけないのが私のやり方。','のあとSOXは4.4%高。手元の余力を確かめておけば足りる。'];let k=0;
 const built=await buildRedoPlan({feed:f,now:NOW,moves:MOVES,judge:judgeAll,summarize,draft:async({article})=>({ja:`${article.ja.title}${views[k++%4]}`,en:'x',by:'ai'})});
 const picked=built.planned.map(p=>built.candidates.find(c=>c.id===p.id).source.title);
 assert.equal(picked.filter(t=>t.startsWith('Fed')).length,1,'one Fed item');assert.ok(picked.some(t=>t.startsWith('Marvell')),'the other slot is a different story');
 assert.equal(built.diagnostics.skipped.sameTopic,2);
});
test('backtest 3 and 4: YouTube sources and futures-only items are never picked',async()=>{
 for(const u of ['https://www.youtube.com/watch?v=x','https://youtu.be/x','https://m.youtube.com/watch?v=y',null,'not a url'])assert.equal(badSourceUrl(u),true,String(u));
 assert.equal(badSourceUrl('https://www.cnbc.com/2026/12/01/x.html'),false);
 assert.deepEqual(gateIssues(item(1,{url:'https://www.youtube.com/watch?v=x'}),{question:Q,facts}),['no-url']);
 for(const t of ['Stock futures rise ahead of jobs data','Dow futures slip as yields climb','米株先物が上昇'])assert.ok(FUTURES.test(t),t);
 const f=feedOf([{...row('Nvidia unveils a new AI chip at its developer event','2026-12-01T18:30:00.000Z',{tickers:['NVDA']}),url:'https://www.youtube.com/watch?v=abc'},row('Stock futures rise ahead of the open','2026-12-01T13:00:00.000Z',{lane:'market'})]);
 const built=await buildRedoPlan({feed:f,extra:{stories:[],wraps},now:NOW,moves:MOVES,judge,summarize:japaneseSummarize,draft});
 assert.equal(built.planned.length,0);assert.equal(built.diagnostics.skipped.video,1);
});
test('backtest 5: ★4 / ★5 on the NASDAQ-100\'s own close when known (Nov 20: TP −4.6% but NDX −5.6% → ★5); TP is the fallback',async()=>{
 const m={index:'nas100',session:'2026-11-20',reading:{from:'2026-11-19',nas100:{changePercent:-4.6,multiple:1,same:1,total:100},sox:{changePercent:-10.4,multiple:1,same:1,total:40},fearChange:null}};
 assert.equal(redoStars(m,{causal:true,adjust:0}),4,'TP close −4.6%');
 assert.equal(redoStars(m,{causal:true,adjust:0},[],{ndxClose:-5.6}),5,'NASDAQ-100 close −5.6%');
 assert.equal(indexRowStars(m,{ndxClose:null}),4);
 const {withNdxClose}=await import('../services/resolute-api/shock-redo.mjs');
 const urls=[];const fetcher=async u=>{urls.push(String(u));return Response.json({values:[{datetime:'2026-11-20',close:'94.4'},{datetime:'2026-11-19',close:'100'}]});};
 const read=withNdxClose(async()=>({'2026-11-20':{nas100:{changePercent:-4.6}}}),{apiKey:'k',fetcher,log:()=>{}});
 const got=await read(['2026-11-20']);assert.equal(got['2026-11-20'].ndx.changePercent,-5.6);assert.equal(got['2026-11-20'].nas100.changePercent,-4.6);
 await read(['2026-11-20']);assert.equal(urls.length,1,'one read per run');assert.match(urls[0],/symbol=QQQ/);assert.match(urls[0],/interval=1day/);
 const none=withNdxClose(async()=>({x:{}}),{apiKey:'k',fetcher:async()=>{throw Error('down');}});assert.deepEqual(await none(['x']),{x:{}},'fails soft');
 const text=redoMailText({mode:'final',day:'2026-11-21',candidates:[cand(1,5,{market:m})],planned:[{id:sid(1),stars:5,rizel:{ja:'x'},ndxClose:-5.6}]});
 assert.ok(text.includes('ナスダック100　終値 −5.6%（★の基準、QQQで計測）'));
});
test('backtest 6: a story is scored only on the session it reports (Nov 26: after-close stories about the previous fall)',()=>{
 // The Nov 25 edition of session Nov 24 (Nov 26 was Thanksgiving): the window starts Nov 24 08:20 JST.
 const from=Date.parse('2026-11-23T23:20:00Z');
 assert.equal(scoredOnOwnSession({title:'Stocks tumble as AI selloff deepens',publishedAt:'2026-11-24T21:30:00.000Z'},'2026-11-25',from),false,'after-close recap of the previous session');
 assert.equal(scoredOnOwnSession({title:'Stocks tumble as AI selloff deepens',publishedAt:'2026-11-24T18:00:00.000Z'},'2026-11-24',from),true,'during the session');
 assert.equal(scoredOnOwnSession({title:'Marvell raises outlook in quarterly results',publishedAt:'2026-11-23T21:47:00.000Z'},'2026-11-24',from),true,'carry: a company\'s results');
 assert.equal(scoredOnOwnSession({title:'Marvell unveils a new optical chip',publishedAt:'2026-11-23T21:47:00.000Z'},'2026-11-24',from),false,'carry: not results');
 assert.equal(scoredOnOwnSession({title:'x',publishedAt:'2026-11-24T18:00:00.000Z'},null,from),false);
});
test('backtest 7: a line gives a view (not only the numbers, not the headline again) and its endings differ from the day\'s other lines',()=>{
 assert.ok(redoLineIssues({ja:'原油は4.7%上げました。SOXは4.4%高です。'},facts).includes('no-view'));
 assert.ok(redoLineIssues({ja:'北海ブレント原油は4.7%上がり1バレル95ドル前後になりました。'},facts).includes('echo'));
 assert.ok(redoLineIssues({ja:'タンカーの件でSOXは4.4%高です。物価への波及は次のCPIで分かります。'},{...facts,others:['マーベルは下げました。結論は決算説明会で分かります。']}).includes('ending-repeat'));
 assert.deepEqual(redoLineIssues({ja:'タンカーの件でもSOXは4.4%高です。原油高だけで配分を変えない方針で十分だ。'},{...facts,others:['マーベルは下げました。決めた積立はそのまま続けます。']}),[]);
 assert.match(REDO_RIZEL_INSTRUCTIONS,/NEVER restate/);
});

test('backtest days: a date list or a count of the last closed sessions; empty, invalid or a feed that is empty fails loudly',async()=>{
 const {backtestDays,checkBacktestFeed}=await import('../services/resolute-api/shock-redo.mjs');
 // Dec 2 rerun: RESOLUTE_SHOCK_REDO_BACKTEST_DAYS=10 read nothing (days=0). A count now means the last 10 sessions' editions.
 const now=new Date('2026-12-02T03:00:00Z');
 assert.deepEqual(backtestDays('10',now),['2026-11-18','2026-11-19','2026-11-20','2026-11-21','2026-11-24','2026-11-25','2026-11-26','2026-11-28','2026-12-01','2026-12-02'],'Thanksgiving (Nov 26) and weekends skipped');
 assert.deepEqual(backtestDays('2026-11-19, 2026-11-18'),['2026-11-18','2026-11-19']);
 for(const bad of ['','0','abc','2026-13-40','2026-11-18;2026-11-19',undefined])assert.throws(()=>backtestDays(bad,now),/BACKTEST_DAYS_INVALID/,String(bad));
 assert.equal(backtestDays('20',now).length,12,'at most 12');
 assert.throws(()=>checkBacktestFeed(feedOf([]),['2026-11-18']),/BACKTEST_FEED_EMPTY/);
 assert.throws(()=>checkBacktestFeed(null,['2026-11-18']),/BACKTEST_FEED_EMPTY/);
 const short=checkBacktestFeed(feedOf([row('Stocks rise','2026-11-30T15:00:00.000Z')]),['2026-11-18']);
 assert.deepEqual([short.items,short.reachesFirstDay],[1,false]);
 assert.equal(checkBacktestFeed(feedOf([row('Stocks rise','2026-11-16T15:00:00.000Z')]),['2026-11-18']).reachesFirstDay,true);
});

// ---- Rerun findings (Dec 2, e4be0551). ----
import {closeChanges,saneNdx,previousSession,NDX_PROXY,NDX_MAX_GAP} from '../services/resolute-api/shock-redo.mjs';
import {isForeignMarketStory,normalizeJaNames} from '../lib/resolute/shock-redo.ts';
// Yahoo ^NDX daily closes (the owner's reference values): the alignment must give exactly these session moves.
const NDX_BARS=[['2026-11-13',27943.74],['2026-11-16',27197.15],['2026-11-17',27001.78],['2026-11-18',27116.26],['2026-11-19',26517.05],['2026-11-20',25028.98],['2026-11-23',26746.1],['2026-11-24',26214.17],['2026-11-25',26046.9],['2026-11-27',26726.39],['2026-11-30',27065.43],['2026-12-01',27523.77]];
const YAHOO={'2026-11-17':-0.7,'2026-11-18':0.4,'2026-11-19':-2.2,'2026-11-20':-5.6,'2026-11-23':6.9,'2026-11-24':-2.0,'2026-11-25':-0.6,'2026-11-27':2.6,'2026-11-30':1.3,'2026-12-01':1.7};
test('rerun: the NASDAQ-100 close is each session against the previous regular session (Yahoo ^NDX values), in any bar order',()=>{
 const sessions=Object.keys(YAHOO),rows=NDX_BARS.map(([date,close])=>({date,close}));
 assert.deepEqual(closeChanges(rows,sessions),YAHOO);
 assert.deepEqual(closeChanges([...rows].reverse(),sessions),YAHOO,'newest-first bars give the same');
 assert.equal(previousSession('2026-11-27'),'2026-11-25','Thanksgiving skipped');assert.equal(previousSession('2026-11-23'),'2026-11-20','weekend skipped');
 assert.deepEqual(closeChanges(rows.filter(r=>r.date!=='2026-11-19'),['2026-11-20']),{},'a missing previous bar gives nothing, never the bar before it');
 assert.deepEqual(NDX_PROXY,{symbol:'QQQ',exchange:'NASDAQ'});
});
test('rerun: the NDX close is checked against TP大型株100 (sign or more than 2 points apart → TP, logged)',async()=>{
 assert.equal(NDX_MAX_GAP,2);
 assert.deepEqual(saneNdx(-5.6,-4.6),{value:-5.6,reason:null});
 assert.deepEqual(saneNdx(-5.3,0.2),{value:null,reason:'gap'},'Nov 25 in the rerun: −5.3 against TP +0.2');
 assert.deepEqual(saneNdx(1.6,-1.9),{value:null,reason:'sign'},'Nov 19 in the rerun');
 assert.deepEqual(saneNdx(0.2,-0.1),{value:0.2,reason:null},'tiny moves of either sign agree');
 assert.deepEqual(saneNdx(null,-1),{value:null,reason:'missing'});
 const {withNdxClose}=await import('../services/resolute-api/shock-redo.mjs');
 const logs=[];const fetcher=async()=>Response.json({values:[{datetime:'2026-11-25',close:'94.7'},{datetime:'2026-11-24',close:'100'}]});
 const read=withNdxClose(async()=>({'2026-11-25':{nas100:{changePercent:0.2}}}),{apiKey:'k',fetcher,log:l=>logs.push(l)});
 const got=await read(['2026-11-25']);assert.equal(got['2026-11-25'].ndx,undefined,'TP is the basis');assert.ok(logs[0].includes('RIZEL_SHOCK_NDX_DISAGREES'));
});
test('rerun: other countries\' markets are never U.S. picks; one Japanese form for Jensen Huang',async()=>{
 for(const t of ['Asian stocks slide as chip selloff spreads','Asia markets fall after Nvidia slump','Nikkei drops 3%','European shares rise','アジア株が下落'])assert.ok(isForeignMarketStory(t),t);
 for(const t of ['Nvidia slump drags Nasdaq lower','Stocks fall on Wall Street','TSMC raises outlook'])assert.ok(!isForeignMarketStory(t),t);
 for(const [a,b] of [['黄仁勲CEOが発言しました。','ジェンセン・フアンCEOが発言しました。'],['黄氏は否定しました。','ジェンセン・フアンは否定しました。'],['Jensen Huang氏が証言しました。','ジェンセン・フアン氏が証言しました。'],['Huangは議会で答えました。','ジェンセン・フアンは議会で答えました。'],['フアン氏が説明しました。','ジェンセン・フアン氏が説明しました。'],['ジェンスン・フアン氏','ジェンセン・フアン氏'],['ジェンセン・フアン氏が話した。','ジェンセン・フアン氏が話した。']])assert.equal(normalizeJaNames(a),b,a);
 const f=feedOf([row('Asian stocks slide as chip selloff spreads','2026-12-01T18:30:00.000Z',{lane:'market'})]);
 const built=await buildRedoPlan({feed:f,extra:{stories:[],wraps},now:NOW,moves:MOVES,judge,summarize:japaneseSummarize,draft});
 assert.equal(built.diagnostics.skipped.foreign,1);assert.equal(built.planned.length,0);
});
test('rerun: a Japanese summary with an English headline gets the headline translated instead of being dropped',async()=>{
 const f=feedOf([row('Marvell raises outlook as AI data center demand surges','2026-12-01T15:30:00.000Z',{tickers:['MRVL']})]);
 const judgeAll=async({stories})=>({by:'ai',verdicts:stories.map((_,i)=>({key:`s${i+1}`,causal:true,adjust:0,movedIndex:false,reason:{ja:'まとめ記事が理由に挙げています',en:'x'}}))});
 const summarize=async(c,_p,_n,_f,o)=>{assert.equal(o.japaneseTitle,false,'the headline is fixed afterwards');return parseRiskArticle({id:c.id,url:c.url,publishedAt:c.publishedAt,market:c.market,stars:null,quoteId:null,ja:{title:c.title,source:'CNBC',content:`マーベルは見通しを引き上げました。黄仁勲CEOも需要に触れました。\n${Q}`,date:'2026年12月2日'},en:{title:c.title,source:'CNBC',content:`Reported.\n${SUMMARY_QUESTION.en}`,date:'December 1, 2026'}});};
 const translated=[];const translate=async({titles})=>{translated.push(...titles);return ['マーベルが見通しを引き上げ'];};
 const built=await buildRedoPlan({feed:f,now:NOW,moves:MOVES,judge:judgeAll,summarize,translate,draft:async()=>({ja:'マーベルはSOXの4.4%高の中で買われました。上がった日に追いかけず決めた配分を守ります。',en:'x',by:'ai'})});
 assert.deepEqual(translated,['Marvell raises outlook as AI data center demand surges']);
 const c=built.candidates[0];assert.equal(c.ja.title,'マーベルが見通しを引き上げ');assert.ok(!c.withheld);assert.match(c.ja.content,/ジェンセン・フアンCEO/);
 assert.equal(built.planned.length,1);assert.equal(built.diagnostics.titlesTranslated,1);
 const none=await buildRedoPlan({feed:f,now:NOW,moves:MOVES,judge:judgeAll,summarize,translate:async()=>[null],draft:async()=>null});
 assert.equal(none.candidates[0].withheld,'not-japanese','withheld only when the headline cannot be translated');
});
test('rerun: the biggest days always have a pick (Nov 20, −5.6%): the market-wide story reporting the move when nothing was judged causal',async()=>{
 const now=new Date('2026-11-20T21:00:00Z');
 const moves={'2026-11-20':{nas100:{previousDate:'2026-11-19',changePercent:-4.6,typicalPercent:0.9,up:5,down:95,total:100},ndx:{changePercent:-5.6},sox:{previousDate:'2026-11-19',changePercent:-10.4,typicalPercent:2,up:1,down:39,total:40},fear:{level:30,previousLevel:20}}};
 const f=feedOf([row('Nasdaq plunges as AI stocks sell off','2026-11-20T19:30:00.000Z',{lane:'market'}),row('Fed\'s Goolsbee says AI froth is a worry','2026-11-20T15:00:00.000Z',{lane:'market'})]);
 const noCause=async({stories})=>({by:'ai',verdicts:stories.map((_,i)=>({key:`s${i+1}`,causal:false,adjust:0,movedIndex:false,reason:{ja:'原因とは言えません',en:'x'}}))});
 const summarize=async c=>parseRiskArticle({id:c.id,url:c.url,publishedAt:c.publishedAt,market:c.market,stars:null,quoteId:null,ja:{title:c.title.startsWith('Nasdaq')?'AI株の売りでナスダックが急落':'FRB高官がAIの過熱に懸念',source:'CNBC',content:`AI関連株が売られ、指数が大きく下げました。\n${Q}`,date:'2026年11月21日'},en:{title:c.title,source:'CNBC',content:`Reported.\n${SUMMARY_QUESTION.en}`,date:'November 20, 2026'}});
 const built=await buildRedoPlan({feed:f,now,moves,judge:noCause,summarize,draft:async()=>({ja:'AIへの資金の偏りが一気に逆回転した日です。下げた日に慌てて手放さず決めた積立を続けます。',en:'x',by:'ai'})});
 assert.equal(built.planned.length,1);assert.equal(built.planned[0].stars,5,'NASDAQ-100 close −5.6% → ★5');assert.equal(built.planned[0].ndxClose,-5.6);
 assert.equal(built.candidates.find(c=>c.id===built.planned[0].id).ja.title,'AI株の売りでナスダックが急落');
 // Dec 9: the market-wide floor makes the story that states the move causal before the fallback is needed.
 assert.equal(built.diagnostics.marketFloor,'forced');assert.equal(built.diagnostics.bigDayFallback,undefined);
 assert.match(CAUSE_INSTRUCTIONS,/large index move/);
 const {BIG_DAY_STARS}=await import('../services/resolute-api/shock-redo.mjs');assert.equal(BIG_DAY_STARS,3);
 // A quiet day (★2 at most) with nothing causal: no strict pick; the rescue re-picks only an important story (a must-capture topic:
 // here the Nasdaq plunge and the Fed speaker), never a trivial one (owner, Dec 8 §A4). The line never decides: no line → the safe line.
 const quiet={'2026-11-20':{...moves['2026-11-20'],nas100:{...moves['2026-11-20'].nas100,changePercent:-0.4},ndx:{changePercent:-0.5},sox:{...moves['2026-11-20'].sox,changePercent:-0.6}}};
 const q=await buildRedoPlan({feed:f,now,moves:quiet,judge:noCause,summarize,draft:async()=>null});
 assert.ok(q.planned.every(p=>p.rescue===true&&p.stars<=3&&p.rizel.fallback===true));assert.equal(q.diagnostics.bigDayFallback,undefined);
});

// ---- Run 4 (Dec 2, 141d0dc1). ----
test('run 4: Dec 1 (NDX +1.8%, SOX +5.1%) gets a pick: the day\'s ★ and the fallback story come from every market-wide story, wraps included',async()=>{
 const moves={'2026-12-01':{nas100:{previousDate:'2026-11-30',changePercent:1.9,typicalPercent:0.9,up:70,down:30,total:100},ndx:{changePercent:1.8},sox:{previousDate:'2026-11-30',changePercent:5.1,typicalPercent:2,up:37,down:3,total:40},fear:{level:16,previousLevel:17},
  stocks:{MRVL:{previousDate:'2026-11-30',changePercent:3.1,typicalPercent:3}}}};
 // The day's move is told only by a wrap (not a candidate); the one causal story's line fails, so nothing else is planned.
 const f=feedOf([row('Nasdaq Rises as Markets Continue to Stabilize','2026-12-01T19:20:00.000Z',{lane:'market'}),row('Marvell raises outlook as AI data center demand surges','2026-12-01T15:30:00.000Z',{tickers:['MRVL']})]);
 const judgeOne=async({stories})=>({by:'ai',verdicts:stories.map((s,i)=>({key:`s${i+1}`,causal:s.title.startsWith('Marvell'),adjust:0,movedIndex:false,reason:{ja:'黄仁勲氏の発言も材料になりました',en:'x'}}))});
 const summarize=async c=>parseRiskArticle({id:c.id,url:c.url,publishedAt:c.publishedAt,market:c.market,stars:null,quoteId:null,ja:{title:c.title.startsWith('Nasdaq')?'ナスダックが上昇、相場は落ち着きを取り戻す':'マーベルが見通しを引き上げ',source:'WSJ',content:`ハイテク株と半導体株が買われました。\n${Q}`,date:'2026年12月2日'},en:{title:c.title,source:'WSJ',content:`Reported.\n${SUMMARY_QUESTION.en}`,date:'December 1, 2026'}});
 const draftSome=async({article})=>article.ja.title.startsWith('マーベル')?null:{ja:'ナスダックの戻りは半導体株の買いが中心でした。上がった日に追いかけず決めた配分を守ります。',en:'x',by:'ai'};
 const built=await buildRedoPlan({feed:f,now:NOW,moves,judge:judgeOne,summarize,draft:draftSome});
 assert.equal(built.diagnostics.dayStars,3,'SOX +5.1% is ★3');assert.equal(built.diagnostics.bigDayFallback,'planned');
 // Dec 8: the causal Marvell story stays (its failed line replaced by the safe line), after the market-wide pick.
 assert.equal(built.planned.length,2);assert.equal(built.planned[0].stars,3);assert.equal(built.planned[1].rizel.fallback,true);
 assert.equal(built.candidates.find(c=>c.id===built.planned[0].id).ja.title,'ナスダックが上昇、相場は落ち着きを取り戻す');
 // The reasons use one Japanese form of the name too.
 assert.ok(built.candidates.some(c=>c.suggested.reason.ja==='ジェンセン・フアン氏の発言も材料になりました'));
});
test('run 4: a measured move is never phrased as a level to hold',()=>{
 const f2={...facts,measured:['ナスダック100　終値 +6.9%']};
 assert.ok(redoLineIssues({ja:'エヌビディアの件です。NASDAQ100の6.9%高のまま続くかが焦点。'},f2).includes('number-target'));
 assert.ok(redoLineIssues({ja:'タンカーの件で原油は上げました。SOXは4.4%を保てるかを見ます。'},facts).includes('number-target'));
 assert.ok(!redoLineIssues({ja:'タンカーの件でもSOXは4.4%高で引けました。原油高だけで配分を変えない方針で十分だ。'},facts).includes('number-target'));
 assert.match(REDO_RIZEL_INSTRUCTIONS,/never a level to hold or a target/);
});

// ---- Dec 3: the owner rejected both lines of the day (「繰り返しの表現はやめろ」「『次は〜です』でどっちも終わってる」「本来の目的が書かれてない」). ----
import {NEXT_CLOSING,STANCE} from '../lib/resolute/shock-redo.ts';
test('Dec 3: a line gives a long-term holder\'s stance, never restates the day\'s numbers, never closes with 「次は〜」「〜が焦点」「〜に注目」',()=>{
 const f3={title:'米長期金利が5%超え、半導体株が下落',summary:'10年債利回りが5%を超え、金利に敏感な銘柄が売られました。半導体株も下げました。',measured:['TP半導体40　終値 −2.6%　一番下げた時 −4.8%']};
 const bad='10年債利回りが5%超で、金利敏感な株に重荷が残りました。半導体40は一時-4.8%まで崩れ、終値も-2.6%です。次は雇用統計です。';
 const codes=redoLineIssues({ja:bad},f3);
 for(const c of ['numbers','next-closing','no-stance'])assert.ok(codes.includes(c),c);
 for(const x of ['長期金利が5%を超えました。次は雇用統計です。','金利の動きが焦点です。','半導体株に注目です。','雇用統計に注目。','次のCPIで分かります。'])assert.ok(NEXT_CLOSING.test(x),x);
 // Good lines: grounded in the news, one number at most, a stance, varied endings, and (owner, Dec 9) never opening with the
 // headline's subject or words.
 const good=['長期金利の5%超えは借りて投資する会社ほど効きます。長く持つ人が今日やることはありません。決めた積立をそのまま続ければ十分です。',
  '下げの理由は金利で、半導体株を作る会社の稼ぐ力が崩れた話とは違います。下げた日に慌てて手放さず、決めた配分を守ります。',
  '売られた理由が金利なら急いで動く話ではないと私は見ます。半導体株の下げが続いたときに使う余力を確かめておけば足りる。'];
 const others=[];
 for(const g of good){assert.deepEqual(redoLineIssues({ja:g},{...f3,others}),[],g);others.push(g);}
 // Endings still vary across the day's lines.
 assert.ok(redoLineIssues({ja:'金利で半導体株が売られました。決めた積立をそのまま続ければ十分です。'},{...f3,others:[good[0]]}).includes('ending-repeat'));
 assert.ok(STANCE.test('決めた配分を守ります'));assert.ok(!STANCE.test('雇用統計が出ます'));
 assert.match(REDO_RIZEL_INSTRUCTIONS,/crash-preparedness kit/);assert.match(REDO_RIZEL_INSTRUCTIONS,/at most ONE number/);
});
