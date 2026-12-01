import test from 'node:test';
import assert from 'node:assert/strict';
import {isJapaneseText,isJapaneseCopy} from '../lib/resolute/ja-text.ts';
import {measuredCap,UNMEASURED_MAX_STARS,RUBRIC_TEXT} from '../lib/resolute/shock-rubric.ts';
import {storyScope,isIndexSubject} from '../lib/resolute/risk-scope.ts';
import {candidateMarket} from '../lib/resolute/risk-market.ts';
import {priorityTopics,watchedEarnings,PRIORITY_TOPICS} from '../lib/resolute/shock-priority.ts';
import {parseCandidate} from '../lib/resolute/shock-picks.ts';
import {parseRiskArticle,SUMMARY_QUESTION} from '../lib/resolute/risk.ts';
import {OWNER_PAGE_URL,buildCandidates,planPicks,publishPicks,editionIntake,measuredPercents,withMeasuredCap,japaneseSummary,RANK_INSTRUCTIONS,candidatesMailText} from '../services/resolute-api/shock-candidates.mjs';
import {validateGeneration,generate,JAPANESE_RETRY,GENERATION_REJECTIONS} from '../services/resolute-api/risk-job.mjs';
import {WITHHELD_REASON_JA} from '../services/resolute-api/shock-owner-mail.mjs';
import {hash} from '../services/resolute-api/risk-store.mjs';

// The Dec 2 mail (owner: 「なんで英語なん？なんでこれが星5なん？…いいニュースひとつもない」).
const ENGLISH='Brent crude rose 4.7% to about 95ドル a barrel on Tuesday. Iran\'s Revolutionary Guards said three tankers hit naval mines as they tried to leave the Strait of Hormuz.';
const OIL='Oil jumps 4.7% after Iran says tankers hit mines in Strait of Hormuz';
const OIL_BODY='Brent crude rose 4.7% to about $95 a barrel on Tuesday. Iran\'s Revolutionary Guards said three tankers hit naval mines as they tried to leave the Strait of Hormuz.';
const sid=n=>hash('dec2-'+n);
const body=t=>`${t}. The report gave the details of what happened, named the companies, and said investors reacted during the session.`;
const row=(title,publishedAt,{tickers=[],lane='company'}={})=>({title,bodyEn:body(title),url:`https://news.example/${encodeURIComponent(title).slice(0,80)}`,publishedAt,publisher:'StockAnalysis',tickers,lane,sentiment:'neutral'});
const feedOf=items=>({ok:true,enabled:false,items:[],officialUpdates:[],reportUpdates:items,reportCoverage:{configured:true,marketLane:true}});
// Tue Dec 1: SOX +4.4%, the large-cap index +1.1% (a rally, not a crash).
const dec1={'2026-12-01':{nas100:{previousDate:'2026-11-30',changePercent:1.1,typicalPercent:0.9,up:70,down:30,total:100},sox:{previousDate:'2026-11-30',changePercent:4.4,typicalPercent:2,up:36,down:4,total:40},fear:{level:17,previousLevel:18}}};
const RUN=new Date('2026-12-01T21:36:00Z');

test('1: an English summary in the Japanese field is never accepted (the Dec 2 text, and half-converted mixes)',()=>{
 assert.equal(isJapaneseText(ENGLISH),false);
 assert.equal(isJapaneseText('Brent crude rose 4.7% to about 95ドル a barrel on Tuesday.'),false,'「95ドル a barrel」 mixes are English');
 assert.equal(isJapaneseText('Iranの革命防衛隊は, three tankers hit naval mines as they tried to leaveと発表しました。'),false,'an English sentence inside Japanese');
 for(const ok of ['北海ブレント原油は火曜日に4.7%上がり、1バレル95ドル前後になりました。イランの革命防衛隊は、ホルムズ海峡を出ようとしたタンカー3隻が機雷に触れたと発表しました。',
  'Example Wireが報じました。','NVIDIAのGB300やGB200が上海のデータセンターで見つかりました。','Taiwan Semiconductor Manufacturing Companyが売上高を発表しました。'])assert.equal(isJapaneseText(ok),true,ok);
 assert.equal(isJapaneseText(''),false);assert.equal(isJapaneseText(null),false);
 assert.equal(isJapaneseCopy({title:'イランの発表で原油が4.7%上昇',content:ENGLISH}),false);
});

test('1: the summary step rejects it, retries once with the reason, and the candidate is withheld as needing a summary',async()=>{
 assert.ok(GENERATION_REJECTIONS.includes('not-japanese'));
 const candidate={id:sid(1),url:'https://stockanalysis.com/news/oil-jumps-hormuz-tankers-hit-mines/',title:OIL,body:OIL_BODY,publishedAt:'2026-12-01T19:26:00.000Z',source:'report',tickers:[]};
 const english={publishable:true,ja:{title:'イランの発表で原油が4.7%上昇',source:'StockAnalysis',content:'Brent crude rose 4.7% to about $95 a barrel on Tuesday. Iran\'s Revolutionary Guards said three tankers hit naval mines as they tried to leave the Strait of Hormuz.',date:'2026年12月2日'},
  en:{title:'Oil jumps 4.7%',source:'StockAnalysis',content:OIL_BODY,date:'December 1, 2026'}};
 const why={};assert.equal(validateGeneration(english,candidate,why),null);assert.equal(why.reason,'not-japanese');
 const japanese={...english,ja:{...english.ja,content:'北海ブレント原油は火曜日に4.7%上がり、1バレル95ドル前後になりました。イランの革命防衛隊は、タンカーが機雷に触れたと発表しました。'}};
 assert.ok(validateGeneration(japanese,candidate,{}));
 // The model call: English first, then the retry with the reason fixes it.
 const env=process.env.RESOLUTE_OPENAI_API_KEY,limit=process.env.RESOLUTE_AI_MONTHLY_LIMIT_USD;process.env.RESOLUTE_OPENAI_API_KEY='test-key';process.env.RESOLUTE_AI_MONTHLY_LIMIT_USD='2';
 try{
  const bodies=[],outs=[english,japanese];const fetcher=async(_u,init)=>{bodies.push(JSON.parse(init.body));return Response.json({status:'completed',usage:{input_tokens:10,output_tokens:10},output:[{content:[{type:'output_text',text:JSON.stringify(outs[bodies.length-1])}]}]});};
  const budget={query:async()=>({rows:[{reserved_usd:0.1}]})};
  const a=await generate(candidate,budget,RUN,fetcher,{log:()=>{},cause:false});
  assert.equal(bodies.length,2);assert.ok(bodies[1].instructions.endsWith(JAPANESE_RETRY));assert.match(a.ja.content,/ブレント原油/);
 }finally{if(env===undefined)delete process.env.RESOLUTE_OPENAI_API_KEY;else process.env.RESOLUTE_OPENAI_API_KEY=env;if(limit===undefined)delete process.env.RESOLUTE_AI_MONTHLY_LIMIT_USD;else process.env.RESOLUTE_AI_MONTHLY_LIMIT_USD=limit;}
 // In the candidate build: a draft whose Japanese is English is withheld ('not-japanese'), listed for the owner, never planned.
 const feed=feedOf([row(OIL,'2026-12-01T19:26:00.000Z',{lane:'market'})]);
 const draft=c=>parseRiskArticle({id:c.id,url:c.url,publishedAt:c.publishedAt,market:{index:'nas100',session:null,reading:null},stars:null,quoteId:null,
  ja:{title:'イランの発表で原油が4.7%上昇',source:'StockAnalysis',content:`${ENGLISH}\n${SUMMARY_QUESTION.ja}`,date:'2026年12月2日'},en:{title:OIL,source:'StockAnalysis',content:`${OIL_BODY}\n${SUMMARY_QUESTION.en}`,date:'December 1, 2026'}});
 const rank=async({stories})=>({by:'ai',attempts:1,ranking:{market:stories.map((_,i)=>({key:`s${i+1}`,stars:5,reason:{ja:'ホルムズ海峡でタンカー被害報告',en:'Tankers hit in Hormuz.'}})),company:[]}});
 const built=await buildCandidates({feed,now:RUN,moves:dec1,rank,summarize:async c=>draft(c),translate:async({titles})=>titles.map(()=>'イランの発表で原油が4.7%上昇')});
 assert.equal(built.candidates.length,1);assert.equal(built.candidates[0].withheld,'not-japanese');assert.equal(built.withheld[0].reason,'not-japanese');
 assert.match(WITHHELD_REASON_JA['not-japanese'],/要約が必要/);
 const text=candidatesMailText({day:'2026-12-02',candidates:built.candidates,planned:[],withheld:built.withheld});
 assert.ok(!text.includes('Brent crude'),'never English in the mail');assert.ok(text.includes(WITHHELD_REASON_JA['not-japanese']));
 // A cached English summary (stored before the fix) is written again, not reused.
 const store=new Map(),cache={get:(k,c)=>store.get(k+c.id),put:(k,c,v)=>store.set(k+c.id,v),flush:async()=>{},stats:{}};
 cache.put('summary',{id:built.candidates[0].id},{ja:draft({id:built.candidates[0].id,url:'https://x.example/',publishedAt:'2026-12-01T19:26:00.000Z'}).ja,en:{title:'x',source:'x',content:'x',date:'x'}});
 let called=0;
 await buildCandidates({feed,now:RUN,moves:dec1,rank,cache,summarize:async c=>{called++;return draft(c);},translate:async({titles})=>titles.map(()=>null)});
 assert.equal(called,1,'the English cached summary is summarised again');
});

test('1: the publish run never publishes a stored candidate whose Japanese summary is English',async()=>{
 const c=parseCandidate({id:sid(2),url:'https://stockanalysis.com/news/oil/',publishedAt:'2026-12-01T19:26:00.000Z',group:'market',rank:1,source:{title:OIL,tickers:[],publisher:'StockAnalysis'},
  ja:{title:'イランの発表で原油が4.7%上昇',source:'StockAnalysis',content:`${ENGLISH}\n${SUMMARY_QUESTION.ja}`,date:'2026年12月2日'},en:{title:OIL,source:'StockAnalysis',content:`x\n${SUMMARY_QUESTION.en}`,date:'December 1, 2026'},
  market:{index:'nas100',session:null,reading:null},suggested:{stars:3,reason:{ja:'原油',en:'Oil.'},by:'ai'}});
 assert.equal(japaneseSummary(c.ja),false);
 // Never planned.
 assert.deepEqual(await planPicks({candidates:[c],line:async()=>({ja:'タンカー3隻の被害で原油が上げた。',en:'x',by:'ai'}),vary:async({entries})=>entries.map(e=>e.rizel)}),[]);
 // A stored plan from before the fix: skipped at publish, logged.
 const saved=[],logs=[];const row={state:'ready',candidates:[c],planned:[{id:c.id,stars:3,rizel:{ja:'タンカーの件。',en:'x',by:'ai'}}],added:[],picks:null,picked_at:null};
 const pool={query:async(sql,args)=>{
  if(sql.includes('INSERT INTO resolute.shock_candidates'))return {rows:[row]};
  if(sql.includes('INSERT INTO resolute.risk_days'))return {rows:[{day:'2026-12-02'}]};
  if(sql.includes('UPDATE resolute.risk_days')){saved.push(JSON.parse(args[1]));return {rows:[{day:'2026-12-02'}]};}
  return {rows:[]};}};
 const r=await publishPicks({pool,readFeed:async()=>{throw Error('not read');},now:new Date('2026-12-01T23:20:00Z'),build:async()=>{throw Error('x');},log:l=>logs.push(l)});
 assert.equal(r.count,0);assert.ok(logs.some(l=>l.includes('RIZEL_SHOCK_PUBLISH_SKIPPED')&&l.includes('not-japanese')));
});

test('2: ★ is capped by the measured move: no numbers → ★3 at most; ★4–5 need the table; ★5 only on a ≥5% index day',()=>{
 assert.equal(UNMEASURED_MAX_STARS,3);
 assert.equal(measuredCap(5,null),3,'the Dec 2 Hormuz story: no numbers');
 assert.equal(measuredCap(5,3),3,'SOX +4.4% is ★3 on the table');
 assert.equal(measuredCap(5,4),4);assert.equal(measuredCap(5,5),5);
 assert.equal(measuredCap(2,null),2,'never raised');assert.equal(measuredCap(3,1),3,'★3 stays without a big move');
 assert.match(RUBRIC_TEXT,/at most 3/);
 const stories=[{title:OIL,market:{index:'nas100',session:null,reading:null}},{title:'Nasdaq plunges 5.4% as AI stocks crash',market:{index:'nas100',session:'2026-12-01',reading:{from:'2026-11-30',nas100:{changePercent:-5.4,multiple:6,same:90,total:100},sox:null,fearChange:30}}}];
 const r=withMeasuredCap({market:[{key:'s1',stars:5,reason:{ja:'ホルムズ海峡でタンカー被害報告',en:'Tankers hit.'}},{key:'s2',stars:5,reason:{ja:'相場全体の急落',en:'A crash.'}}],company:[]},stories);
 assert.deepEqual(r.market.map(p=>p.stars),[3,5]);
 assert.equal(r.market[0].reason.ja,'ホルムズ海峡でタンカー被害報告（値動きの数字がないため★3まで）');
 assert.match(r.market[0].reason.en,/capped at ★3/);assert.equal(r.market[1].reason.ja,'相場全体の急落','an uncapped reason is unchanged');
});

test('2: an oil / geopolitical story is measured on the large-cap index, and its own % is not compared with the index',()=>{
 assert.equal(storyScope(OIL),'market');
 for(const t of ['Brent crude tops $95 on Iran tanker attacks','Gold jumps as Middle East tensions flare','Tankers halt in Strait of Hormuz','原油が急騰'])assert.equal(storyScope(t),'market',t);
 assert.equal(storyScope('Marvell beats estimates and raises guidance'),'company');
 assert.equal(isIndexSubject('Oil'),false);assert.equal(isIndexSubject('Stocks'),true);assert.equal(isIndexSubject('Nasdaq'),true);
 const m=candidateMarket({title:OIL,tickers:[],publishedAt:'2026-12-01T19:26:00.000Z',starred:true});assert.equal(m.index,'nas100');
 // In the intake the story is measured (no 「この銘柄の値動きは測っていません」) and not dropped as a % mismatch.
 const {stories,diagnostics}=editionIntake(feedOf([row(OIL,'2026-12-01T19:26:00.000Z',{lane:'market'})]),RUN,{moves:dec1});
 assert.equal(stories.length,1);assert.equal(diagnostics.percentMismatch,0);assert.equal(stories[0].market.index,'nas100');
 assert.equal(stories[0].market.reading.sox.changePercent,4.4);assert.deepEqual(measuredPercents(OIL,stories[0].market),[]);
});

test('3: every planned pick has a RIZEL line: a story whose line fails is replaced by the next one, and the failure is logged',async()=>{
 const cand=(n,group,rank,stars)=>parseCandidate({id:sid(10+n),url:`https://news.example/${n}`,publishedAt:'2026-12-01T19:00:00.000Z',group,rank,source:{title:`Story ${n}`,tickers:[],publisher:'Example Wire'},
  ja:{title:`ニュース${n}`,source:'Example Wire',content:`Example Wireが報じました。\n${SUMMARY_QUESTION.ja}`,date:'2026年12月2日'},en:{title:`Story ${n}`,source:'Example Wire',content:`Reported.\n${SUMMARY_QUESTION.en}`,date:'December 1, 2026'},
  market:{index:'nas100',session:null,reading:null},suggested:{stars,reason:{ja:'理由',en:'Reason.'},by:'ai'}});
 const list=[cand(1,'market',1,3),cand(2,'market',2,3),cand(3,'company',1,3),cand(4,'company',2,2)],logs=[];
 const line=async({article})=>article.ja.title==='ニュース1'?null:{ja:`${article.ja.title}の中身。`,en:'x',by:'ai'};
 const planned=await planPicks({candidates:list,line,vary:async({entries})=>entries.map(e=>e.rizel),log:l=>logs.push(l)});
 assert.equal(planned.length,3);assert.ok(planned.every(p=>p.rizel?.ja));assert.ok(!planned.some(p=>p.id===sid(11)));
 assert.ok(logs.some(l=>l.includes('RIZEL_SHOCK_PLAN_LINE')));
 // No line for anyone: nothing is planned (never 「リゼルの一言: なし」).
 assert.deepEqual(await planPicks({candidates:list,line:async()=>null,vary:async({entries})=>entries.map(e=>e.rizel),log:()=>{}}),[]);
});

test('4: a watched company\'s results (MRVL, CRDO) are must-capture, ranked high in either direction',()=>{
 assert.equal(PRIORITY_TOPICS[2].key,'earnings','right after a crash and an index event');
 for(const [t,x] of [['Marvell beats estimates and raises guidance on AI demand','MRVL'],['Credo revenue jumps 80% as AI connectivity demand surges','CRDO'],['Marvell shares fall after outlook disappoints','MRVL']])
  {assert.equal(watchedEarnings(t),x,t);assert.ok(priorityTopics(t).some(p=>p.key==='earnings'),t);}
 assert.equal(watchedEarnings('Marvell unveils a new optical chip'),null,'not results');
 assert.equal(watchedEarnings('Acme Corp beats estimates'),null,'not watched');
 assert.match(RANK_INSTRUCTIONS,/good and bad alike/);assert.match(RANK_INSTRUCTIONS,/earnings/);
 // In the intake the results come first in the company list, ahead of a small-cap downgrade.
 const feed=feedOf([row('Analyst downgrades Acme Robotics to sell','2026-12-01T20:00:00.000Z'),row('Credo revenue jumps 80% as AI connectivity demand surges','2026-12-01T21:10:00.000Z',{tickers:['CRDO']}),
  row('Marvell beats estimates and raises guidance on AI demand','2026-12-01T21:20:00.000Z',{tickers:['MRVL']})]);
 const {stories}=editionIntake(feed,RUN,{moves:dec1});
 assert.deepEqual(stories.filter(s=>s.group==='company').map(s=>s.title).slice(0,2).sort(),['Credo revenue jumps 80% as AI connectivity demand surges','Marvell beats estimates and raises guidance on AI demand']);
 assert.ok(OWNER_PAGE_URL.startsWith('https://'));
});
