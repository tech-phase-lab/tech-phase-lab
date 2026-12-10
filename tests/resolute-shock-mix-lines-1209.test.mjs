import test from 'node:test';
import assert from 'node:assert/strict';
import {SUMMARY_QUESTION,parseRiskArticle} from '../lib/resolute/risk.ts';
import {redoLineIssues,titleEcho,lineFirstClause,openingKey,openingShape,gateIssues,SOFT_LINE_CODES} from '../lib/resolute/shock-redo.ts';
import {buildRedoPlan,draftRizel,fallbackPick,redoPublishedArticles,FALLBACK_LINES,FALLBACK_MOVE_LINES,REDO_RIZEL_INSTRUCTIONS,REDO_LINE_PATTERNS,linePatternFor,
 storyKind,sameCompany,REDO_COMPANY_SLOTS} from '../services/resolute-api/shock-redo.mjs';

// Owner, Dec 9 (the 12/9 edition, three stories at 08:23 JST):
//  (1) 「3つとも個別株のニュースはダメ」: an edition is a mix. When a market-wide, sector or macro story qualifies, at most
//      REDO_COMPANY_SLOTS single-company stories; a company-only edition only when no such story qualifies; never padded.
//  (2) The RIZEL lines all began the same way and repeated the headline (「テスラとスペースXの統合白紙は〜」「テスラをめぐる値動きは〜」):
//      a line that opens with the headline's subject or words is refused (hard, 'title-echo'); lines of an edition and of the recent
//      days begin differently ('opening-repeat'); the safe lines never open with the story's name; several line patterns rotate.
const Q=SUMMARY_QUESTION.ja;
const NOW=new Date('2026-12-07T23:20:00Z'),SESSION='2026-12-07',PREV='2026-12-04';
const moves=(sox=-4.16)=>({[SESSION]:{nas100:{previousDate:PREV,changePercent:-1.48,typicalPercent:0.9,up:20,down:80,total:100},sox:{previousDate:PREV,changePercent:sox,typicalPercent:2,up:5,down:35,total:40},fear:{level:24,previousLevel:20},
 ndx:{changePercent:-1.6},
 stocks:{TSLA:{previousDate:PREV,changePercent:-11.0,typicalPercent:3.1},NVDA:{previousDate:PREV,changePercent:-5.8,typicalPercent:2.4,intradayPercent:-8.8},MU:{previousDate:PREV,changePercent:-5.2,typicalPercent:2.8},
  AAPL:{previousDate:PREV,changePercent:-0.3,typicalPercent:1.1}}}});
const body=t=>`${t}. The report gave the details of what happened, named the companies involved, and described how investors reacted during Monday's session.`;
const row=(title,publishedAt,{tickers=[],lane='market',publisher='CNBC'}={})=>({title,bodyEn:body(title),url:`https://news.example/${encodeURIComponent(title).slice(0,70)}`,publishedAt,publisher,tickers,lane,sentiment:'negative'});
const feedOf=items=>({ok:true,enabled:false,items:[],officialUpdates:[],reportUpdates:items,reportCoverage:{configured:true,marketLane:true}});
const TESLA=row('Tesla Stock Dives As SpaceX Merger Talks End','2026-12-07T15:30:00.000Z',{tickers:['TSLA'],lane:'company'});
const TESLA2=row('Tesla faces SEC probe over Musk statements as shares slide','2026-12-07T19:30:00.000Z',{tickers:['TSLA'],lane:'company'});
const NVDA=row('Nvidia shares plunge after disclosing material weaknesses','2026-12-07T16:10:00.000Z',{tickers:['NVDA'],lane:'company'});
const MICRON=row('Micron stock tumbles as AI spending worries hit memory chips','2026-12-07T17:20:00.000Z',{tickers:['MU'],lane:'company'});
const CHIPS=row('Commerce Department widens chip export controls to China','2026-12-07T18:00:00.000Z');
// A headline that states the stock market's own move (read as a wrap: never a judged story, only the big-day floor's).
const SLIDE=row('Chip stocks slide as export controls widen','2026-12-07T18:30:00.000Z');
const JA={Tesla:['テスラ、スペースXとの合併協議の終了で急落','テスラとスペースXの合併協議が終わり、テスラの株価が大きく下がりました。'],
 Nvidia:['エヌビディア、内部統制の不備の開示で急落','エヌビディアは財務報告の内部統制に重要な不備があると開示しました。'],
 Micron:['マイクロン、AI投資への懸念で急落','マイクロンの株価がAI投資への懸念から大きく下がりました。'],
 Chip:['半導体株、輸出規制の拡大で下落','輸出規制の対象が広がり、半導体株が売られました。']};
const keyOf=t=>Object.keys(JA).find(k=>t.startsWith(k))??(/chip|Chip/.test(t)?'Chip':undefined);
const summarize=async c=>{const k=keyOf(c.title)??'Chip',[title,content]=/SEC/.test(c.title)?['テスラ、SECの調査で下落','テスラはSECの調査を受けていると報じられました。']:JA[k];
 return parseRiskArticle({id:c.id,url:c.url,publishedAt:c.publishedAt,market:c.market,stars:null,quoteId:null,ja:{title,source:'CNBC',content:`${content}\n${Q}`,date:'2026年12月8日'},
  en:{title:c.title,source:'CNBC',content:`Reported.\n${SUMMARY_QUESTION.en}`,date:'December 7, 2026'}});};
// Lines that open from the reader's side (never with the headline's subject), each with its own opening and endings.
const LINES={Tesla:'一社に寄せた持ち方ほど効く話がテスラの急落です。テスラの比重が大きい人は持ち株の偏りを一度確かめてください。',
 Nvidia:'数年持つ前提なら一日の下げで慌てる話ではありません。エヌビディアを多く持つ人も手元の現金の割合を確かめておきます。',
 Micron:'値動きの荒い日ほど守りを見直す機会です。マイクロンの下げで半導体に寄せた人は余力を点検しておくと安心できます。',
 Chip:'業種全体が売られた日は配分の偏りが表に出ます。半導体株の下げで比重が高い人は決めた上限を守る日にします。'};
const draft=async({article})=>({ja:LINES[keyOf(article.en.title)??'Chip'],en:'x',by:'ai'});
const causal=re=>async({stories})=>({by:'ai',verdicts:stories.map((s,i)=>({key:`s${i+1}`,causal:re.test(s.title),adjust:0,movedIndex:false,rehash:false,eventDate:'',reason:{ja:'まとめ記事が理由に挙げています',en:'x'}}))});
const plan=(items,judge,opts={})=>buildRedoPlan({feed:feedOf(items),now:NOW,moves:moves(opts.sox),judge,summarize,draft,log:opts.log??(()=>{})});
const plannedTitles=b=>b.planned.map(p=>b.candidates.find(c=>c.id===p.id).source.title);

// ---- (1) The mix. ----
test('3 company stories + 1 qualifying market-wide story: the market story is in the edition, at most 2 company stories (the biggest)',async()=>{
 const logs=[];
 const b=await plan([TESLA,NVDA,MICRON,CHIPS],causal(/./),{log:l=>logs.push(JSON.parse(l))});
 const t=plannedTitles(b);
 assert.equal(b.planned.length,3,t.join(' | '));
 assert.ok(t.includes(CHIPS.title),t.join(' | '));
 assert.ok(t.includes(TESLA.title)&&t.includes(NVDA.title),'the two biggest measured moves keep the company places');
 assert.ok(!t.includes(MICRON.title),'the third company story waits and is listed only');
 assert.ok(b.candidates.some(c=>c.source.title===MICRON.title));
 assert.equal(REDO_COMPANY_SLOTS,2);
 const mix=logs.find(l=>l.event==='RIZEL_SHOCK_MIX');
 assert.ok(mix);assert.equal(mix.companySlots,2);assert.equal(mix.marketPicked,1);assert.equal(mix.company,2);assert.ok(mix.companyHeld>=1);assert.equal(mix.droppedSameCompany,0);
 assert.deepEqual(b.diagnostics.mix.companySlots,2);
});

test('a big chip-sector day whose company stories fill the edition: the floor\'s stated market move takes the smallest company place',async()=>{
 const logs=[];
 const b=await plan([TESLA,NVDA,MICRON,SLIDE],causal(/^(Tesla|Nvidia|Micron)/),{log:l=>logs.push(JSON.parse(l))});
 const t=plannedTitles(b);
 assert.ok(t.includes(SLIDE.title),t.join(' | '));assert.equal(b.diagnostics.bigDayFallback,'planned');
 assert.ok(t.includes(TESLA.title)&&t.includes(NVDA.title));assert.ok(!t.includes(MICRON.title));
 assert.equal(logs.find(l=>l.event==='RIZEL_SHOCK_MIX').companyEvicted,1);
});

test('Tesla twice (the merger news and another Tesla story): one Tesla story; logged (Dec 10: merged already in the candidate list)',async()=>{
 const logs=[];
 const b=await plan([TESLA,TESLA2,NVDA,CHIPS],causal(/./),{log:l=>logs.push(JSON.parse(l))});
 const t=plannedTitles(b);
 assert.equal(t.filter(x=>/Tesla/.test(x)).length,1,t.join(' | '));
 assert.ok(t.includes(NVDA.title)&&t.includes(CHIPS.title),t.join(' | '));
 assert.ok(logs.find(l=>l.event==='RIZEL_SHOCK_MIX').droppedSameCompany>=1||logs.some(l=>l.event==='RIZEL_SHOCK_DEDUPE'&&l.scope==='candidates'));
 // The rule itself: the same rostered company, or the same unlisted company (SpaceX) named by both.
 assert.ok(sameCompany({title:'Tesla, SpaceX call off merger talks'},{title:'Tesla shares slide 11%',tickers:['TSLA']}));
 assert.ok(sameCompany({title:'SpaceX valuation questioned'},{title:'Tesla, SpaceX call off merger talks'}));
 assert.ok(!sameCompany({title:'Nvidia shares plunge'},{title:'Micron stock tumbles'}));
});

test('no market-wide story qualifies: a company-only edition is allowed (the qualifying company stories, never padded)',async()=>{
 // A quiet index (no floor) and only the companies judged causal.
 const b=await plan([TESLA,NVDA,MICRON,CHIPS],causal(/^(Tesla|Nvidia|Micron)/),{sox:-0.4});
 const t=plannedTitles(b);
 assert.equal(t.length,3,t.join(' | '));
 assert.ok(!t.includes(CHIPS.title));
 assert.ok(b.planned.every(p=>b.candidates.find(c=>c.id===p.id).market.index==='company'));
});

test('a quiet day publishes nothing: no causal story, no must-capture story',async()=>{
 const quiet=[row('Apple opens new store in Mumbai','2026-12-07T15:40:00.000Z',{tickers:['AAPL'],lane:'company'}),row('Retailer posts holiday hiring plan','2026-12-07T16:40:00.000Z')];
 const b=await buildRedoPlan({feed:feedOf(quiet),now:NOW,moves:moves(-0.3),judge:causal(/^$/),summarize,draft});
 assert.equal(b.planned.length,0);
});

test('storyKind: company news, market-wide / sector / macro news, crypto',()=>{
 assert.equal(storyKind({title:'Tesla Stock Dives As SpaceX Merger Talks End',market:{index:'company'}}),'company');
 assert.equal(storyKind({title:'Chip stocks slide as export controls widen',market:{index:'sox'}}),'market');
 assert.equal(storyKind({title:'Treasury yields climb as traders brace for Fed rate decision',market:{index:'nas100'}}),'market');
 assert.equal(storyKind({c:{title:'Bitcoin falls below $42,000'},crypto:true}),'crypto');
});

// ---- (2) The lines. ----
const TF={title:'テスラとスペースXの統合計画が白紙に',summary:'テスラとスペースXは統合計画を白紙に戻しました。',titleEn:'Tesla, SpaceX scrap merger plan',measured:[]};
test('the owner\'s 12/9 examples are refused as title-echo (a hard rule); a line from the reader\'s side passes',()=>{
 for(const bad of ['テスラとスペースXの統合白紙は、一社の事情で相場全体の話ではありません。テスラの比重が大きい人は偏りを一度確かめてください。',
  'テスラをめぐる値動きは、一日分の反応です。長く持つ人が今日やることは特にありません。']){
  assert.ok(titleEcho(bad,TF),bad);
  assert.ok(redoLineIssues({ja:bad},TF).includes('title-echo'),bad);
 }
 assert.ok(!SOFT_LINE_CODES.includes('title-echo'),'never published as a last resort');
 const good='長く持つ人にとって一社の事情と相場全体は別の話です。テスラの比重が大きい人は偏りを一度確かめてください。';
 assert.deepEqual(redoLineIssues({ja:good},TF),[]);
 assert.equal(lineFirstClause('テスラとスペースXの統合白紙は、一社の事情です。'),'テスラとスペースXの統合白紙');
 // Two headline words in the first clause are an echo too (「統合計画」 and 「白紙」).
 assert.ok(titleEcho('統合の白紙で、テスラの比重が大きい人は偏りを確かめてください。',TF));
});

test('two lines of an edition (or of the recent days) never begin alike: the same first four characters or the same 〜は、 / 〜をめぐる shape',()=>{
 const f={title:'マイクロン、AI投資への懸念で急落',summary:'マイクロンの株価が下がりました。',measured:[]};
 const a='持ち株の偏りは、半導体に寄せた人ほど大きく出ます。マイクロンの下げで余力を確かめてください。';
 const b='持ち株の比重は、マイクロンの下げで見直す価値があります。決めた上限を守ります。';
 assert.equal(openingKey(a),openingKey(b));assert.equal(openingShape(a),'は、');
 assert.ok(redoLineIssues({ja:b},{...f,others:[a]}).includes('opening-repeat'));
 assert.ok(redoLineIssues({ja:b},{...f,recent:[a]}).includes('opening-repeat'),'the recent days too');
 const other='値動きの荒い日ほど守りを見直す機会です。マイクロンの下げで半導体に寄せた人は余力を点検しておくと安心できます。';
 assert.ok(!redoLineIssues({ja:other},{...f,others:[a]}).includes('opening-repeat'));
});

test('the safe lines never open with the story\'s name, and a stored echo is replaced at the 08:20 publish (the bland-line path)',()=>{
 for(const t of ['テスラとスペースX','エヌビディア','マイクロン']){
  for(const ja of [...FALLBACK_LINES.map(f=>f(t)[0]),...FALLBACK_MOVE_LINES.map(f=>f(t,'−3.4%')[0])])assert.ok(!lineFirstClause(ja).includes(t),ja);
 }
 assert.equal(new Set([...FALLBACK_LINES.map(f=>openingKey(f('テスラ')[0])),...FALLBACK_MOVE_LINES.map(f=>openingKey(f('テスラ','−3.4%')[0]))]).size,FALLBACK_LINES.length+FALLBACK_MOVE_LINES.length,'every template begins differently');
 const p=fallbackPick({...TF,measured:['テスラ　終値 −11.0%'],others:[],recent:[]});
 assert.ok(p);assert.ok(!titleEcho(p.line.ja,TF),p.line.ja);
 const echo='テスラをめぐる値動きは、一日分の反応です。長く持つ人が今日やることは特にありません。';
 const cand={id:'c'.repeat(64),url:'https://news.example/tesla',publishedAt:'2026-12-07T17:00:00.000Z',group:'company',rank:1,source:{title:TF.titleEn,tickers:['TSLA'],publisher:'CNBC'},
  ja:{title:TF.title,source:'CNBC',content:`${TF.summary}\n${Q}`,date:'2026年12月8日'},en:{title:TF.titleEn,source:'CNBC',content:`Reported.\n${SUMMARY_QUESTION.en}`,date:'December 7, 2026'},
  market:{index:'nas100',session:'2026-12-07',reading:{from:'2026-12-04',nas100:{changePercent:-2.1,multiple:2.3,same:88,total:100},sox:{changePercent:-3.4,multiple:1.7,same:34,total:40},fearChange:6}},
  suggested:{stars:3,reason:{ja:'まとめ記事が理由に挙げています',en:'x'},by:'ai'}};
 assert.ok(gateIssues({...cand,stars:3,rizel:{ja:echo,by:'ai'}},{question:Q}).includes('bland-line'));
 const pub=redoPublishedArticles({row:{candidates:[cand],planned:[{id:cand.id,stars:3,rizel:{ja:echo,by:'ai'}}]},day:'2026-12-08'});
 assert.equal(pub.articles.length,1,'never dropped for its line');
 assert.notEqual(pub.articles[0].rizel.ja,echo);assert.ok(!titleEcho(pub.articles[0].rizel.ja,TF),pub.articles[0].rizel.ja);
 // The owner's own line is never checked.
 const own=redoPublishedArticles({row:{candidates:[cand],planned:[{id:cand.id,stars:3,rizel:{ja:echo,by:'owner'},owner:{rizel:true}}]},day:'2026-12-08'});
 assert.equal(own.articles[0].rizel.ja,echo);
});

const article=parseRiskArticle({id:'d'.repeat(64),url:'https://news.example/t',publishedAt:'2026-12-07T16:00:00.000Z',market:{index:'nas100',session:'2026-12-07',reading:null},stars:null,quoteId:null,
 ja:{title:TF.title,source:'CNBC',content:`${TF.summary}\n${Q}`,date:'2026年12月8日'},en:{title:TF.titleEn,source:'CNBC',content:`Reported.\n${SUMMARY_QUESTION.en}`,date:'December 7, 2026'}});
const ECHO='テスラとスペースXの統合白紙は、一社の事情で相場全体の話ではありません。テスラの比重が大きい人は偏りを一度確かめてください。';
const GOOD='長く持つ人にとって一社の事情と相場全体は別の話です。テスラの比重が大きい人は偏りを一度確かめてください。';
test('an echoing draft is redrafted (then rewritten from another angle within the budget); one that still echoes is dropped, never kept',async()=>{
 const asked=[];
 const line=await draftRizel({article,stars:3,extra:{left:6},pattern:linePatternFor('2026-12-09',0),call:async({input,instructions})=>{asked.push({x:JSON.parse(input),instructions});return asked.length<3?{ja:ECHO,en:'x'}:{ja:GOOD,en:'x'};}});
 assert.equal(line.ja,GOOD);assert.equal(asked.length,3,'draft, redraft, one rewrite');
 assert.ok(asked[1].x.codes.includes('title-echo'));assert.match(asked[1].instructions,/"title-echo"/);
 assert.ok(asked[0].x.doNotOpenWith.includes('テスラ'));assert.ok(asked[0].x.pattern?.name&&asked[0].x.pattern?.shape);
 assert.equal(line.pattern,linePatternFor('2026-12-09',0).key);
 const logs=[];
 const none=await draftRizel({article,stars:3,extra:{left:6},call:async()=>({ja:ECHO,en:'x'}),log:l=>logs.push(JSON.parse(l))});
 assert.equal(none,null,'the caller then takes a safe line');
 assert.ok(logs.some(l=>l.event==='RIZEL_REDO_LINE_DROPPED'&&l.codes.includes('title-echo')));
 assert.ok(!logs.some(l=>l.event==='RIZEL_REDO_LINE_SOFT'));
});

test('the drafting prompt: start from the reader, never the subject; several patterns rotate, the owner\'s rewrite is one of them',()=>{
 assert.match(REDO_RIZEL_INSTRUCTIONS,/start from the reader\\?'s situation or from the implication/);
 assert.match(REDO_RIZEL_INSTRUCTIONS,/No 「〜は、」 topic opening on the news subject, no 「〜をめぐる」/);
 assert.ok(REDO_RIZEL_INSTRUCTIONS.includes('テスラとスペースXの統合白紙は'),'the rejected 12/9 openings are shown');
 assert.match(REDO_RIZEL_INSTRUCTIONS,/one pattern among the others/);
 // The examples shown no longer open with the news subject.
 for(const m of REDO_RIZEL_INSTRUCTIONS.matchAll(/(?:holding|contrast|unchanged): 「([^」]+)」/g))assert.ok(!/^(?:テスラ|チップ株|長期金利|関税|マイクロン)/.test(m[1]),m[1]);
 assert.ok(REDO_LINE_PATTERNS.length>=6);
 assert.equal(new Set(REDO_LINE_PATTERNS.map(p=>p.key)).size,REDO_LINE_PATTERNS.length);
 // One day's three lines never share a pattern, and the same slot never repeats on the next day.
 const days=['2026-12-07','2026-12-08','2026-12-09','2026-12-10','2026-12-11'];
 for(const d of days)assert.equal(new Set([0,1,2].map(s=>linePatternFor(d,s).key)).size,3,d);
 for(let i=1;i<days.length;i++){const y=new Set([0,1,2].map(s=>linePatternFor(days[i-1],s).key));for(const s of [0,1,2])assert.ok(!y.has(linePatternFor(days[i],s).key),`${days[i]} ${s}`);}
});

test('the plan logs which pattern each line used',async()=>{
 const logs=[];
 await plan([TESLA,NVDA,CHIPS],causal(/./),{log:l=>logs.push(JSON.parse(l))});
 const pats=logs.filter(l=>l.event==='RIZEL_REDO_LINE_PATTERN');
 assert.ok(pats.length>=1);assert.ok(pats.every(p=>REDO_LINE_PATTERNS.some(x=>x.key===p.pattern)));
 assert.ok(Array.isArray(logs.find(l=>l.event==='RIZEL_SHOCK_MIX').linePatterns));
});
