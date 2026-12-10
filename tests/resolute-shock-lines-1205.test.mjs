import test from 'node:test';
import assert from 'node:assert/strict';
import {redoLineIssues,stanceRepeats,STANCE_KEYS,STANCE,REDO_RECENT_DAYS,redoTitleIssues,redoTitleFallback,REDO_TITLE_MAX} from '../lib/resolute/shock-redo.ts';
import {SUMMARY_QUESTION,parseRiskArticle} from '../lib/resolute/risk.ts';
import {draftRizel,draftTitle,recentRedoLines,runRedoMail,buildRedoPlan,REDO_RIZEL_INSTRUCTIONS,REDO_TITLE_RULE,REDO_TITLE_INSTRUCTIONS} from '../services/resolute-api/shock-redo.mjs';
import {hash} from '../services/resolute-api/risk-store.mjs';

// The owner's Dec 5 mail: the same advice in both stories, today and yesterday (「毎回変えないと話にならん」).
const YESTERDAY=['AI株の下げは期待の剥がれが中心です。決めた配分と積立はそのまま続けます。','利下げ観測の後退で金利に敏感な株が売られました。配分を崩さず、決めた積立だけ続けます。'];
const facts={title:'OpenAIの売上減速報道でAI投資懸念',summary:'OpenAIの売上の伸びが鈍ったと報じられ、NvidiaやAMDの株が下げました。',measured:[]};
const REPEAT='期待で買われた株に効くのがOpenAIの減速です。決めた配分と積立を崩さないでください。';
const FRESH='期待で買われた株ほど効く話がOpenAIの減速です。半導体の比重が大きい人は持ち株の偏りを一度確かめてください。';

test('Dec 5: a line that reuses the recent days\' advice (配分・積立・崩さ) is refused; advice from this news passes',()=>{
 for(const k of ['配分','積立','崩さ','淡々','ルール'])assert.ok(STANCE_KEYS.includes(k),k);
 assert.equal(REDO_RECENT_DAYS,3,'at least the last three days');
 assert.ok(redoLineIssues({ja:REPEAT},{...facts,recent:YESTERDAY}).includes('stance-repeat'));
 assert.ok(redoLineIssues({ja:REPEAT},{...facts,others:[YESTERDAY[0]]}).includes('stance-repeat'),'within one edition too');
 assert.ok(!redoLineIssues({ja:REPEAT},facts).includes('stance-repeat'),'nothing earlier: no repeat');
 assert.ok(STANCE.test(FRESH),'checking one\'s own portfolio is a stance');
 assert.deepEqual(redoLineIssues({ja:FRESH},{...facts,recent:YESTERDAY}),[]);
 // The three lines of the mail repeat each other.
 const hits=stanceRepeats('配分を崩さず、決めた積立だけ続けます。',[YESTERDAY[0]]);assert.ok(hits.includes('配分')&&hits.includes('積立'),hits.join(','));
 assert.ok(stanceRepeats('決めた配分と積立を崩さないでください。',['配分を崩さず、決めた積立だけ続けます。']).includes('崩さ'));
 // A shared phrase outside the core words (4 characters with a kanji) counts too; the story's own words do not.
 assert.ok(stanceRepeats('上がった日に追いかけないのが私の答えです。',['チップ株は急伸しました。上がった日に追いかけない方針です。']).length>0);
 assert.deepEqual(stanceRepeats('半導体株の比重が大きい人は持ち株の偏りを確かめてください。',['半導体株が下げても慌てて手放さないでください。'],'半導体株が下げました'),[]);
});

const Q=SUMMARY_QUESTION.ja;
const market={index:'nas100',session:'2026-12-04',reading:{from:'2026-12-03',nas100:{changePercent:-1.2,multiple:1.3,same:20,total:100},sox:{changePercent:-3.4,multiple:1.7,same:5,total:40},fearChange:3}};
const article=parseRiskArticle({id:hash('lines-1205'),url:'https://news.example/openai',publishedAt:'2026-12-04T18:00:00.000Z',market,stars:3,quoteId:null,pick:{source:'auto'},
 ja:{title:facts.title,source:'CNBC',content:`${facts.summary}\n${Q}`,date:'2026年12月5日'},en:{title:'Nvidia, AMD, Intel shares fall as OpenAI revenue slowdown report stokes AI spending worries',source:'CNBC',content:`Reported.\n${SUMMARY_QUESTION.en}`,date:'December 4, 2026'}});

test('Dec 5: a repeated stance is redrafted with the earlier lines as "do not reuse", on the same path as copy-example and no-stance',async()=>{
 const seen=[];
 const line=await draftRizel({article,stars:3,recent:YESTERDAY,call:async x=>{seen.push(x);return seen.length===1?{ja:REPEAT,en:'x'}:{ja:FRESH,en:'Check how much of your holdings is in chips.'};}});
 assert.equal(line.ja,FRESH);assert.equal(seen.length,2);
 const first=JSON.parse(seen[0].input),second=JSON.parse(seen[1].input);
 assert.deepEqual(first.doNotReuse,YESTERDAY,'the earlier lines are given from the first draft');
 assert.ok(second.codes.includes('stance-repeat'));assert.deepEqual(second.doNotReuse,YESTERDAY);
 assert.match(seen[1].instructions,/REDRAFT/);assert.match(seen[1].instructions,/"stance-repeat"/);
 assert.match(REDO_RIZEL_INSTRUCTIONS,/doNotReuse/);assert.match(REDO_RIZEL_INSTRUCTIONS,/never reuse their phrasings or their advice/);
 assert.match(REDO_RIZEL_INSTRUCTIONS,/what to check in one\\?'s own portfolio/);assert.match(REDO_RIZEL_INSTRUCTIONS,/when it does not/);
 assert.ok(!REDO_RIZEL_INSTRUCTIONS.includes('決めた積立の金額をそのまま続ければ十分です'),'the examples no longer teach the allocation/DCA line');
 // Still the same advice after the redraft: Dec 8 (owner) the repeat rules only ask for the rewrite; the rewritten line is kept and
 // logged, and the story is never dropped for it.
 const logs=[];assert.equal((await draftRizel({article,stars:3,recent:YESTERDAY,call:async()=>({ja:REPEAT,en:'x'}),log:l=>logs.push(l)})).ja,REPEAT);
 assert.ok(logs[0].includes('RIZEL_REDO_LINE_SOFT')&&logs[0].includes('stance-repeat'));
});

test('Dec 5: recent lines are read from the mailed plans and the published days of the last 3 days',async()=>{
 const calls=[];
 const pool={query:async(sql,args)=>{calls.push({sql,args});
  if(sql.includes('shock_candidates'))return {rows:[{planned:[{id:'a',rizel:{ja:YESTERDAY[0]}},{id:'b',rizel:{ja:YESTERDAY[1]}}],picks:[{id:'c',rizel:{ja:'オーナーの一言です。'}}]}]};
  return {rows:[{articles:[{id:'a',rizel:{ja:YESTERDAY[0]}},{id:'x'}]}]};}};
 assert.deepEqual(await recentRedoLines(pool,'2026-12-05'),[...YESTERDAY,'オーナーの一言です。']);
 assert.ok(calls.every(c=>c.args[0]==='2026-12-05'&&c.args[1]===3));
 assert.ok(calls[0].sql.includes('day<$1::date'),'today\'s own lines are the edition\'s, not the recent days\'');
 assert.deepEqual(await recentRedoLines({query:async()=>{throw Error('down');}},'2026-12-05'),[]);
 // The candidate run passes them to the plan.
 let got=null;
 const run=await runRedoMail({mode:'first',now:new Date('2026-12-04T16:05:00Z'),pool:{query:async()=>({rows:[]})},readFeed:async()=>({}),readSources:async()=>({stories:[],wraps:[]}),
  readRecent:async()=>YESTERDAY,build:async x=>{got=x.recent;return {candidates:[],planned:[],wraps:[],diagnostics:{}};},mail:async()=>({state:'sent'}),log:()=>{}});
 assert.equal(run.state,'ready');assert.deepEqual(got,YESTERDAY);
});

test('Dec 5: headlines are one short line with the cause — ticker lists, 「人名：」, 「〜の理由」, a full-width space and length are redrafted',()=>{
 // Owner, Dec 10 (stronger titles): up to 32 characters, and ONE full-width space between the event and its how much or why.
 assert.equal(REDO_TITLE_MAX,32);
 for(const good of ['FRB、0.25%利上げ　2027年も2回の利上げを見込む','エヌビディア、10-Qを提出　ファンCEOの基本給1ドルに','米国、半導体の輸出規制を強化'])assert.deepEqual(redoTitleIssues(good),[],good);
 assert.ok(redoTitleIssues('半導体株が下落　AI投資の懸念で　売りが続く').includes('space'),'two full-width spaces');
 const bad1='Nvidia、AMD、Intelの株が下落　OpenAIの売上減速報道でAI投資懸念',bad2='ブライアン・サリバン：原油は来年に1バレル60ドルまで下落し得る理由';
 assert.deepEqual(redoTitleIssues(bad1),['long','ticker-list']);
 assert.deepEqual(redoTitleIssues(bad2),['long','speaker','why']);
 for(const good of ['OpenAIの売上減速報道でAI投資懸念','供給増で原油安の見方が強まる','S&P 500が最高値を更新','ジェンセン・フアンCEOが中国向け出荷を説明'])assert.deepEqual(redoTitleIssues(good),[],good);
 assert.ok(redoTitleIssues('エヌビディア、AMD、インテルが下落').includes('ticker-list'));
 assert.ok(redoTitleIssues('アナリスト：AI株は割高').includes('speaker'));
 assert.ok(redoTitleIssues('半導体株が下落 AI投資の懸念で').includes('space'));
 // The deterministic fallback: the clause after the full-width space; the prefix and 「の理由」 taken away.
 assert.equal(redoTitleFallback(bad1),'OpenAIの売上減速報道でAI投資懸念');
 assert.equal(redoTitleFallback(bad2),'原油は来年に1バレル60ドルまで下落し得る');
 assert.deepEqual(redoTitleIssues(redoTitleFallback(bad2)),[]);
 // The drafting prompt carries the rule with both examples (bad, then good).
 for(const s of [bad1,'OpenAIの売上減速報道でAI投資懸念',bad2,'供給増で原油安の見方が強まる'])assert.ok(REDO_TITLE_RULE.includes(s),s);
 assert.ok(REDO_TITLE_RULE.indexOf(bad1)<REDO_TITLE_RULE.indexOf('Good: 「OpenAI'));
 assert.ok(REDO_TITLE_INSTRUCTIONS.includes(REDO_TITLE_RULE));
});

test('Dec 5: the headline redraft path, then the fallback; the summary prompt gets the rule and the plan shows the short headline',async()=>{
 const seen=[];
 const ok=await draftTitle({title:'ブライアン・サリバン：原油は来年に1バレル60ドルまで下落し得る理由',titleEn:'Brian Sullivan: Why oil could fall to $60 a barrel next year',summary:'供給が増えるため原油は1バレル60ドルまで下がり得ると述べました。',
  call:async x=>{seen.push(x);return {title:'供給増で原油安の見方が強まる'};}});
 assert.deepEqual(ok,{title:'供給増で原油安の見方が強まる',by:'redraft'});
 assert.deepEqual(JSON.parse(seen[0].input).codes,['long','speaker','why']);assert.equal(seen[0].instructions,REDO_TITLE_INSTRUCTIONS);
 const still=await draftTitle({title:'Nvidia、AMD、Intelの株が下落　OpenAIの売上減速報道でAI投資懸念',titleEn:'x',summary:'',call:async()=>({title:'Nvidia、AMD、Intelが下落　AI懸念'})});
 assert.deepEqual(still,{title:'OpenAIの売上減速報道でAI投資懸念',by:'fallback'});
 const down=await draftTitle({title:'Nvidia、AMD、Intelの株が下落　OpenAIの売上減速報道でAI投資懸念',call:async()=>{throw Error('MODEL_UNAVAILABLE');}});
 assert.equal(down.by,'fallback');
 const kept=await draftTitle({title:'OpenAIの売上減速報道でAI投資懸念',call:async()=>{throw Error('never called');}});
 assert.deepEqual(kept,{title:'OpenAIの売上減速報道でAI投資懸念',by:'kept'});

 // In the plan: the summary is asked with the rule, and a long headline is replaced before the mail.
 const now=new Date('2026-12-04T21:00:00Z');
 const moves={'2026-12-04':{nas100:{previousDate:'2026-12-03',changePercent:-1.2,typicalPercent:0.9,up:20,down:80,total:100},sox:{previousDate:'2026-12-03',changePercent:-3.4,typicalPercent:2,up:5,down:35,total:40},fear:{level:22,previousLevel:19}}};
 const title='Nvidia, AMD, Intel shares fall as OpenAI revenue slowdown report stokes AI spending worries';
 const feed={ok:true,enabled:false,items:[],officialUpdates:[],reportUpdates:[{title,bodyEn:`${title}. The report said investors sold chip stocks during the session.`,url:'https://news.example/openai',publishedAt:'2026-12-04T18:00:00.000Z',publisher:'CNBC',tickers:[],lane:'market',sentiment:'neutral'}],reportCoverage:{configured:true,marketLane:true}};
 const judge=async({stories})=>({by:'ai',verdicts:stories.map((_,i)=>({key:`s${i+1}`,causal:true,adjust:0,movedIndex:false,reason:{ja:'まとめ記事が下げの理由に挙げています',en:'x'}}))});
 let extra=null;
 const summarize=async(c,_p,_n,_f,o)=>{extra=o.extraInstructions;return parseRiskArticle({id:c.id,url:c.url,publishedAt:c.publishedAt,market:c.market,stars:null,quoteId:null,ja:{title:'Nvidia、AMD、Intelの株が下落　OpenAIの売上減速報道でAI投資懸念',source:'CNBC',content:`OpenAIの売上の伸びが鈍ったと報じられ、半導体株が売られました。\n${Q}`,date:'2026年12月5日'},en:{title:c.title,source:'CNBC',content:`Reported.\n${SUMMARY_QUESTION.en}`,date:'December 4, 2026'}});};
 const built=await buildRedoPlan({feed,now,moves,judge,summarize,retitle:async({title:t})=>({title:redoTitleFallback(t),by:'fallback'}),draft:async()=>({ja:FRESH,en:'x',by:'ai'})});
 assert.equal(extra,REDO_TITLE_RULE);
 assert.equal(built.candidates[0].ja.title,'OpenAIの売上減速報道でAI投資懸念');assert.equal(built.diagnostics.titleFixes.fallback,1);
});
