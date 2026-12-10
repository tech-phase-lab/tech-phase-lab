import test from 'node:test';
import assert from 'node:assert/strict';
import {SUMMARY_QUESTION,parseRiskArticle} from '../lib/resolute/risk.ts';
import {redoLineIssues,lineBans,lineEndings,STANCE_KEYS} from '../lib/resolute/shock-redo.ts';
import {storyTerms} from '../lib/resolute/shock-picks.ts';
import {buildRedoPlan,draftRizel,fallbackPick,fallbackRizel,redoPublishedArticles,FALLBACK_LINES,REDO_LINE_ANGLES,REDO_LINE_EXTRA_TRIES,REDO_LINE_EXTRA_CALLS} from '../services/resolute-api/shock-redo.mjs';

// Owner (Dec 8, follow-up to #1246): a RIZEL line that repeats the day's or the recent lines (ending or advice) may be published only
// as a last resort. A redraft that still repeats gets up to two more rewrites from other angles, with the lines and the banned endings
// and stance words given explicitly; the safe line itself varies and avoids the recent endings; how often a safe line or a repeat
// survives is logged.
const Q=SUMMARY_QUESTION.ja;
const article=(id,title,content)=>parseRiskArticle({id,url:`https://news.example/${id}`,publishedAt:'2026-12-07T16:00:00.000Z',market:{index:'nas100',session:'2026-12-07',reading:null},stars:null,quoteId:null,
 ja:{title,source:'CNBC',content:`${content}\n${Q}`,date:'2026年12月8日'},en:{title:'x',source:'CNBC',content:`Reported.\n${SUMMARY_QUESTION.en}`,date:'December 7, 2026'}});
const MU=article('a'.repeat(64),'マイクロン、メモリー価格の下落を警告','マイクロンはメモリー価格の下落が続くと警告しました。');
// A line of today that ends 「〜ください」 and uses 比重 / 確かめ.
const today=['半導体株の重しになる話がエヌビディアの出荷点検です。半導体株の比重を一度確かめてください。'];
const REPEAT='値動きの大きい株ほど効く話がマイクロンの警告です。メモリー株の比重を一度確かめてください。';
const FRESH='数年持つ前提なら値下がりが長引くかどうかを見る材料になります。マイクロンの警告でも急いで動かずにいます。';

test('lineBans: the day\'s endings and the shared stance words are listed for the rewrite',()=>{
 const bans=lineBans(REPEAT,{title:MU.ja.title,summary:'マイクロンはメモリー価格の下落が続くと警告しました。',others:today,recent:['決めた配分はそのままにします。']});
 assert.ok(bans.endings.includes('ださい'));assert.deepEqual(bans.endings,[...new Set(today.flatMap(lineEndings))]);
 assert.ok(bans.stances.some(s=>/比重|確かめ/.test(s)),JSON.stringify(bans));assert.ok(bans.stances.includes('配分'));
 assert.ok(bans.stances.every(s=>typeof s==='string'&&s.length));
});

test('a redraft that still repeats gets up to two more rewrites from other angles, with the bans given explicitly',async()=>{
 const asked=[];
 const call=async({input,instructions})=>{const x=JSON.parse(input);asked.push({x,instructions});return asked.length<4?{ja:REPEAT,en:'x'}:{ja:FRESH,en:'x'};};
 const stats={extraCalls:0,extraFixed:0},extra={left:6};
 const line=await draftRizel({article:MU,stars:3,call,avoid:today,recent:[],extra,stats});
 assert.equal(asked.length,4,'draft, redraft, then two more');assert.equal(line.ja,FRESH);
 assert.deepEqual(redoLineIssues(line,{title:MU.ja.title,summary:'マイクロンはメモリー価格の下落が続くと警告しました。',others:today,recent:[]}),[]);
 const [a,b]=asked.slice(2);
 for(const r of [a,b]){
  assert.ok(Array.isArray(r.x.recentLines)&&r.x.recentLines.includes(today[0]));
  assert.ok(r.x.bannedEndings.includes('ださい'));assert.ok(r.x.bannedStances.length);
  assert.match(r.instructions,/REWRITE FROM ANOTHER ANGLE/);assert.ok(r.instructions.includes(REDO_LINE_ANGLES[r.x.angle]));
 }
 assert.notEqual(a.x.angle,b.x.angle,'each rewrite takes another angle');
 assert.deepEqual(stats,{extraCalls:2,extraFixed:1});assert.equal(extra.left,4);
});

test('the extra rewrites stop at the run\'s budget, and a clean redraft asks none',async()=>{
 let n=0;const call=async()=>{n++;return {ja:REPEAT,en:'x'};};
 const kept=await draftRizel({article:MU,stars:3,call,avoid:today,extra:{left:1}});
 assert.equal(n,3,'draft, redraft, one more (the budget)');assert.equal(kept.ja,REPEAT,'the repeat is returned; the caller decides');
 n=0;const clean=await draftRizel({article:MU,stars:3,call:async()=>{n++;return {ja:FRESH,en:'x'};},avoid:today,extra:{left:6}});
 assert.equal(n,1);assert.equal(clean.ja,FRESH);
 assert.equal(REDO_LINE_EXTRA_TRIES,2);assert.equal(REDO_LINE_EXTRA_CALLS,6);
});

test('a rewrite that breaks a hard rule is never taken over the repeat',async()=>{
 let n=0;const call=async()=>(++n<=2?{ja:REPEAT,en:'x'}:{ja:'マイクロンは買い時です。次は決算に注目です。',en:'x'});
 const kept=await draftRizel({article:MU,stars:3,call,avoid:today,extra:{left:6}});
 assert.equal(kept.ja,REPEAT);
});

test('the safe line varies: several templates, each a different stance and endings, chosen to avoid the recent endings',()=>{
 assert.ok(FALLBACK_LINES.length>=5);
 const facts={title:MU.ja.title,summary:'マイクロンはメモリー価格の下落が続くと警告しました。',measured:[]};
 const made=FALLBACK_LINES.map(f=>f('マイクロン')[0]);
 for(const ja of made)assert.deepEqual(redoLineIssues({ja},{...facts,others:[],recent:[]}),[],ja);
 assert.ok(new Set(made.map(ja=>lineEndings(ja).join('|'))).size===made.length,'no two templates end the same way');
 // Every template's line, given as today's line, is avoided by the next pick.
 const seen=new Set();
 for(const ja of made){const p=fallbackPick({...facts,others:[ja],recent:[]});assert.ok(p&&p.tier!=='repeat',ja);assert.notEqual(p.line.ja,ja);
  assert.ok(!lineEndings(p.line.ja).some(e=>lineEndings(ja).includes(e)));seen.add(p.line.ja);}
 assert.ok(seen.size>=2,'not one fixed answer');
 // The recent days' endings are avoided too ('fresh').
 const recent=made.slice(0,3),p=fallbackPick({...facts,others:[],recent});
 assert.equal(p.tier,'fresh');assert.ok(!lineEndings(p.line.ja).some(e=>recent.flatMap(lineEndings).includes(e)));
 assert.match(p.line.ja,/マイクロン|メモリー/,'uses the story\'s terms');
 // The order turns with the story, so another story's first choice can differ.
 const firsts=new Set(['マイクロン、メモリー価格の下落を警告','テスラとスペースXが合併協議を打ち切り','エヌビディアが台湾出荷を再点検','アップル、新型端末の出荷を延期','オラクル、データセンター投資を拡大'].map(title=>{
  const l=fallbackRizel({title,summary:title,measured:[]});return FALLBACK_LINES.findIndex(f=>storyTerms(title).some(t=>f(t)[0]===l.ja));}));
 assert.ok(firsts.size>=2,[...firsts].join(','));
 // When every template repeats, the last resort still gives a line (tier 'repeat').
 const all=fallbackPick({...facts,others:made,recent:[]});assert.ok(all);
});

// ---- The plan: a repeat that survives is replaced by a safe line that repeats nothing, and both are counted. ----
const feedOf=items=>({ok:true,enabled:false,items:[],officialUpdates:[],reportUpdates:items,reportCoverage:{configured:true,marketLane:true}});
const row=(title,publishedAt,tickers)=>({title,bodyEn:`${title}. The company disclosed the decision in a regulatory filing, and the report described what happened and how the shares reacted during the day in detail.`,
 url:`https://news.example/${encodeURIComponent(title).slice(0,60)}`,publishedAt,publisher:'CNBC',tickers,lane:'company',sentiment:'neutral'});
const MON=new Date('2026-12-07T21:00:00Z');
const MOVES={'2026-12-07':{nas100:{previousDate:'2026-12-04',changePercent:-2.1,typicalPercent:0.9,up:12,down:88,total:100},sox:{previousDate:'2026-12-04',changePercent:-3.4,typicalPercent:2,up:6,down:34,total:40},fear:{level:26,previousLevel:20},
 stocks:{MU:{previousDate:'2026-12-04',changePercent:-7.5,typicalPercent:3},NVDA:{previousDate:'2026-12-04',changePercent:-5.8,typicalPercent:2.5}}}}; // Dec 9: both ★3 (5% to under 10%), the drafting order of the case
const JA={Nvidia:['エヌビディアが台湾出荷を再点検','エヌビディアは台湾からの出荷を点検し直すと発表しました。'],Micron:['マイクロンがメモリー価格の下落を警告','マイクロンはメモリー価格の下落が続くと警告しました。']};
const summarize=async c=>{const [title,content]=JA[c.title.split(' ')[0]];
 return parseRiskArticle({id:c.id,url:c.url,publishedAt:c.publishedAt,market:c.market,stars:null,quoteId:null,ja:{title,source:'CNBC',content:`${content}\n${Q}`,date:'2026年12月8日'},en:{title:c.title,source:'CNBC',content:`Reported.\n${SUMMARY_QUESTION.en}`,date:'December 7, 2026'}});};
const allCausal=async({stories})=>({by:'ai',verdicts:stories.map((_,i)=>({key:`s${i+1}`,causal:true,adjust:0,movedIndex:false,rehash:false,eventDate:'',reason:{ja:'まとめ記事が下げの理由に挙げています',en:'x'}}))});
const day=feedOf([row('Nvidia re-inspects shipments in Taiwan','2026-12-07T16:00:00.000Z',['NVDA']),row('Micron warns memory prices will keep falling','2026-12-07T17:00:00.000Z',['MU'])]);
const LINES={エヌビディア:today[0],マイクロン:REPEAT};
const model=calls=>async({input})=>{calls.n++;const t=JSON.parse(input).title;return {ja:LINES[Object.keys(LINES).find(k=>t.includes(k))],en:'x'};};

test('plan: Micron\'s line still repeats after all rewrites → a safe line that repeats nothing; logged and counted',async()=>{
 const logs=[],calls={n:0};
 const built=await buildRedoPlan({feed:day,now:MON,moves:MOVES,judge:allCausal,summarize,draft:x=>draftRizel({...x,call:model(calls)}),recent:[],log:l=>logs.push(JSON.parse(l))});
 assert.equal(built.planned.length,2);
 const mu=built.planned.find(p=>p.rizel.ja!==today[0]);
 assert.equal(mu.rizel.fallback,true);
 const facts={title:JA.Micron[0],summary:JA.Micron[1],others:[today[0]],recent:[]};
 // The safe line may name the story's measured move (from its measured lines, which this check does not carry).
 assert.deepEqual(redoLineIssues(mu.rizel,facts).filter(c=>c!=='number'),[],'the safe line repeats nothing of the day');
 assert.equal(calls.n,1+4,'Nvidia once; Micron: draft, redraft and two more');
 const stats=logs.find(l=>l.event==='RIZEL_REDO_LINE_STATS');
 assert.ok(stats);assert.equal(stats.state,'ok');assert.equal(stats.fallback,1);assert.equal(stats.duplicate,0);assert.equal(stats.extraCalls,2);assert.equal(stats.clean,1);
 assert.deepEqual(built.diagnostics.lineStats,{drafted:2,clean:1,extraCalls:2,extraFixed:0,fallback:1,fallbackRepeat:0,duplicate:0});
 assert.ok(logs.some(l=>l.event==='RIZEL_REDO_LINE_FALLBACK'&&l.reason==='repeat'));
});

// Owner, Dec 10 (no repeated lines): the drafted line that repeats is never kept; a safe line that repeats nothing, else no line.
test('plan: a line that repeats the recent days is blocked: a safe line that repeats nothing, never the repeat',async()=>{
 const logs=[];
 // Every template line already used on the recent days: no safe line is free of a repeat.
 const recent=FALLBACK_LINES.flatMap(f=>storyTerms(JA.Micron[0],JA.Micron[1]).map(t=>f(t)[0]));
 const built=await buildRedoPlan({feed:feedOf([day.reportUpdates[1]]),now:MON,moves:MOVES,judge:allCausal,summarize,
  draft:x=>draftRizel({...x,call:async()=>({ja:'マイクロンの警告は値下がりが長引くかどうかの話です。持ち株の比重を一度確かめてください。',en:'x'})}),recent,log:l=>logs.push(JSON.parse(l))});
 assert.ok(logs.some(l=>l.event==='RIZEL_REDO_LINE_REPEAT_BLOCKED'),JSON.stringify(logs.map(l=>l.event)));
 for(const p of built.planned){const codes=redoLineIssues(p.rizel,{title:'',summary:'',others:[],recent});assert.ok(!codes.includes('opening-repeat')&&!codes.includes('stance-repeat')&&!recent.includes(p.rizel.ja),p.rizel.ja);}
 const check=logs.find(l=>l.event==='RIZEL_SHOCK_LINE_CHECK');assert.equal(check.openingRepeats+check.phraseRepeats+check.exactRepeats,0,JSON.stringify(check));
});

test('08:20: a safe line swapped in at publish avoids the other published lines',()=>{
 const cand=(id,[title,content])=>({id,url:`https://news.example/${id.slice(0,4)}`,publishedAt:'2026-12-07T17:00:00.000Z',group:'company',rank:1,source:{title:'x',tickers:[],publisher:'CNBC'},
  ja:{title,source:'CNBC',content:`${content}\n${Q}`,date:'2026年12月8日'},en:{title:'x',source:'CNBC',content:`Reported.\n${SUMMARY_QUESTION.en}`,date:'December 7, 2026'},
  market:{index:'nas100',session:'2026-12-07',reading:{from:'2026-12-04',nas100:{changePercent:-2.1,multiple:2.3,same:88,total:100},sox:{changePercent:-3.4,multiple:1.7,same:34,total:40},fearChange:6}},
  suggested:{stars:3,reason:{ja:'まとめ記事が理由に挙げています',en:'x'},by:'ai'}});
 const a=cand('c'.repeat(64),JA.Micron),b=cand('d'.repeat(64),JA.Nvidia);
 const other=FALLBACK_LINES[0]('エヌビディア')[0];
 const pub=redoPublishedArticles({row:{candidates:[a,b],planned:[{id:a.id,stars:3,rizel:{ja:'買い時です。',by:'ai'}},{id:b.id,stars:3,rizel:{ja:other,by:'ai'}}]},day:'2026-12-08'});
 assert.equal(pub.articles.length,2,JSON.stringify(pub.skipped));
 const swapped=pub.articles.find(x=>x.id===a.id).rizel.ja;
 assert.ok(!lineEndings(swapped).some(e=>lineEndings(other).includes(e)),swapped);
 assert.ok(STANCE_KEYS.every(k=>!(swapped.includes(k)&&other.includes(k))));
});
