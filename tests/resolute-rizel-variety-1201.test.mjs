import test from 'node:test';
import assert from 'node:assert/strict';
import {rizelVarietyIssues,rizelEcho,sameRizelShape,rizelIssues,parseCandidate,RIZEL_ECHO_MAX} from '../lib/resolute/shock-picks.ts';
import {parseRiskArticle,SUMMARY_QUESTION} from '../lib/resolute/risk.ts';
import {varyRizelLines,rizelInput,planPicks,RIZEL_INSTRUCTIONS,RIZEL_VARY_INSTRUCTIONS,RIZEL_VARY_MAX_TOKENS,RIZEL_TONES} from '../services/resolute-api/shock-candidates.mjs';
import {hash} from '../services/resolute-api/risk-store.mjs';

// Owner, Dec 1: 「リゼルの一言」 only repeated the headline and every note followed the same pattern. The three notes of the Dec 1
// candidate mail, with their headlines.
const DEC1=[
 {title:'米中貿易の合意に新関税が試練',ja:'新たな米国関税案で米中の脆い合意が揺れるのか…。WSJの報道、北京とワシントンの空気がまた重くなる。'},
 {title:'テスラ株が急伸、スペースXとの合併協議が進展と報道',ja:'テスラとスペースXの合併協議が進展か。話が大きいけど、まだ報道ベースで見ておく。'},
 {title:'米国債利回り上昇、リスク選好改善で株高、原油も上昇',ja:'米国債利回りが上がって株高、原油も上向き。気になるのはこのリスク選好が続くかだな。'},
];
// Notes for the same stories that add something (a plan, the next thing to watch, the measured move, a reframing).
const VARIED=[
 '関税案はまだ案の段階で、米中の合意そのものは残っている。次の節目は正式な発表が出る日。',
 '条件も時期もまだ出ていない協議の話。テスラの持ち高を動かす理由にするには早すぎる。',
 '金利が上がっても株高になった一日。次に見る数字は、利回りがこの水準で落ち着くかどうか。',
];

test('Dec 1: the three notes of the candidate mail are refused (restating the headline, stock patterns)',()=>{
 for(const n of DEC1){const codes=rizelVarietyIssues({ja:n.ja},{title:n.title});assert.ok(codes.includes('stock'),n.ja);}
 // The two that copy the headline almost word for word are refused for that too.
 assert.ok(rizelVarietyIssues({ja:DEC1[1].ja},{title:DEC1[1].title}).includes('echo'));
 assert.ok(rizelVarietyIssues({ja:DEC1[2].ja},{title:DEC1[2].title}).includes('echo'));
 assert.ok(rizelEcho(DEC1[1].ja,{title:DEC1[1].title})>RIZEL_ECHO_MAX&&rizelEcho(DEC1[2].ja,{title:DEC1[2].title})>RIZEL_ECHO_MAX);
 // Each stock pattern on its own.
 for(const ja of ['GB300の件か。輸出の許可が焦点。','米中の合意が揺れるのか…','テスラの件はまだ様子を見ておく。','気になるのは関税の範囲。','関税が続くかだな。','関税の話はまだ報道ベース。','GB300の流れを崩すなよ…。'])
  assert.ok(rizelVarietyIssues({ja},{title:'関税'}).includes('stock'),ja);
});

test('Dec 1: varied notes that add something pass, and the summary counts as a source too',()=>{
 VARIED.forEach((ja,i)=>assert.deepEqual(rizelVarietyIssues({ja},{title:DEC1[i].title},VARIED.filter((_,j)=>j!==i)),[],ja));
 assert.deepEqual(rizelVarietyIssues({ja:'TP大型株100は+0.8%で、株高といっても普段並みの一日だった。'},{title:DEC1[2].title}),[]);
 // A note that copies a summary sentence is a restatement.
 const summary='中国は米国産大豆の購入を再開した。合意の見直しは来年1月に予定されている。';
 assert.ok(rizelVarietyIssues({ja:'合意の見直しは来年1月に予定されている。'},{title:DEC1[0].title,summary}).includes('echo'));
 assert.deepEqual(rizelVarietyIssues({ja:'次の節目は来年1月の見直し。それまでは米中の合意を前提に計画を組んでおけばいい。'},{title:DEC1[0].title,summary}),[]);
});

test('Dec 1: two notes of one edition may not open or close the same way',()=>{
 assert.equal(sameRizelShape('テスラの話はまだ先。決算の日に数字で確かめる。','関税の話も同じ。発表の日に中身を確かめる。'),true,'same closing');
 assert.equal(sameRizelShape('関税案はまだ案の段階。','関税案の中身次第で話が変わる。'),true,'same opening');
 assert.equal(sameRizelShape(VARIED[0],VARIED[1]),false);
 assert.ok(rizelVarietyIssues({ja:'テスラの話はまだ先。決算の日に数字で確かめる。'},{title:DEC1[1].title},['関税の話も同じ。発表の日に中身を確かめる。']).includes('same-pattern'));
});

test('Dec 1: the instructions ask for something the headline does not say, from one of four angles, with no example phrases to copy',()=>{
 for(const s of ['MUST add something they do not already say','daily routine or plan','next thing to watch','"measured"','calm reframing','never invent a number, a date or a fact','「見ておく」','「報道ベース」','one or two short sentences'])
  assert.ok(RIZEL_INSTRUCTIONS.includes(s),s);
 assert.ok(!/気になるのは〜の対象|気にしすぎなくていい/.test(RIZEL_TONES.calm+RIZEL_TONES.steady),'the tones no longer carry the copied example sentences');
 assert.ok(RIZEL_VARY_INSTRUCTIONS.includes('"echo"'));assert.match(RIZEL_VARY_INSTRUCTIONS,/never advise buying or selling/i);
});

const art=(title,content,market={index:'nas100',session:null,reading:null})=>parseRiskArticle({id:hash(title),url:'https://news.example/'+hash(title).slice(0,8),publishedAt:'2026-11-30T12:00:00.000Z',stars:3,quoteId:null,market,pick:{source:'auto'},
 ja:{title,source:'Example Wire',content:`${content}\n${SUMMARY_QUESTION.ja}`,date:'2026年11月30日'},en:{title,source:'Example Wire',content:`Reported.\n${SUMMARY_QUESTION.en}`,date:'November 30, 2026'}});
const MEASURED={index:'nas100',session:'2026-11-27',reading:{from:'2026-11-26',nas100:{changePercent:0.8,multiple:1.1,same:70,total:100},sox:{changePercent:1.5,multiple:0.9,same:30,total:40},fearChange:-2}};
const stories=[art(DEC1[0].title,'米国の新たな関税案が米中の貿易合意を揺さぶっている。'),art(DEC1[1].title,'テスラとスペースXの合併協議が進んでいると報じられた。'),art(DEC1[2].title,'米国債利回りが上昇し、株と原油も上がった。',MEASURED)];
const entries=lines=>stories.map((article,i)=>({article,stars:3,rizel:lines[i]?{ja:lines[i],en:'A short note.',by:'ai'}:null,fixed:false}));

test('Dec 1: the measured move is given to the model and its numbers may be used (never invented ones)',()=>{
 const input=rizelInput(stories[2],3);
 assert.deepEqual(input.measured,['TP大型株100　+0.8%','TP半導体40　+1.5%']);
 assert.equal(rizelInput(stories[0],3).measured,undefined);
 const story={title:input.title,summary:input.summary,titleEn:input.titleEn,measured:input.measured};
 assert.deepEqual(rizelIssues({ja:'米国債の利回り上昇でも大型株は+0.8%どまり。株高といっても普段並みの一日だった。',en:'Large caps only +0.8% despite higher yields.'},story),[]);
 assert.ok(rizelIssues({ja:'米国債の利回り上昇でも大型株は+2.4%。',en:'Large caps +2.4%.'},story).includes('number'));
});

test('Dec 1: one rewrite call for the whole edition; good rewrites replace the failing notes, nothing is called when all pass',async()=>{
 const calls=[],logs=[];
 const call=async args=>{calls.push(args);const x=JSON.parse(args.input);
  return {lines:x.stories.map(s=>({key:s.key,ja:VARIED[Number(s.key)],en:'A note that adds something.'}))};};
 const out=await varyRizelLines({entries:entries(DEC1.map(n=>n.ja)),call,log:l=>logs.push(JSON.parse(l))});
 assert.equal(calls.length,1,'one call per edition, not per story');
 assert.equal(calls[0].maxTokens,RIZEL_VARY_MAX_TOKENS);
 const sent=JSON.parse(calls[0].input);
 assert.deepEqual(sent.stories.map(s=>s.key),['0','1','2']);assert.ok(sent.stories[1].codes.includes('stock'));assert.deepEqual(sent.stories[2].measured,['TP大型株100　+0.8%','TP半導体40　+1.5%']);
 assert.deepEqual(out.map(l=>l.ja),VARIED);
 assert.deepEqual(logs,[{event:'RIZEL_LINE_VARIETY',state:'rewritten',checked:3,failed:3,rewritten:3,kept:0,codes:['echo','stock']}]);
 // Varied notes: no call at all, no log line.
 const quiet=[];const same=await varyRizelLines({entries:entries(VARIED),call:async()=>{throw Error('not called');},log:l=>quiet.push(l)});
 assert.deepEqual(same.map(l=>l.ja),VARIED);assert.deepEqual(quiet,[]);
});

test('Dec 1: a rewrite that still fails, or a failed call, keeps the note written before, with a code-only warning; never throws',async()=>{
 const logs=[];
 // The model repeats a stock pattern for story 0, invents a number for story 1, and writes a good note for story 2.
 const call=async()=>({lines:[{key:'0',ja:'米中の合意はまだ報道ベース。',en:'x'},{key:'1',ja:'テスラは合併で3倍になる。',en:'x'},{key:'2',ja:VARIED[2],en:'A note.'}]});
 const out=await varyRizelLines({entries:entries(DEC1.map(n=>n.ja)),call,log:l=>logs.push(JSON.parse(l))});
 assert.deepEqual(out.map(l=>l.ja),[DEC1[0].ja,DEC1[1].ja,VARIED[2]]);
 assert.deepEqual(logs,[{event:'RIZEL_LINE_VARIETY',state:'fallback',level:'warning',checked:3,failed:3,rewritten:1,kept:2,codes:['echo','stock']}]);
 assert.ok(!JSON.stringify(logs).includes('テスラ'),'no note text in the log');
 // The model is unavailable (or the budget is used up): every note stays as written, with the error code.
 const down=[];const kept=await varyRizelLines({entries:entries(DEC1.map(n=>n.ja)),call:async()=>{throw Error('BUDGET_LIMIT');},log:l=>down.push(JSON.parse(l))});
 assert.deepEqual(kept.map(l=>l.ja),DEC1.map(n=>n.ja));
 assert.equal(down[0].state,'fallback');assert.equal(down[0].error,'BUDGET_LIMIT');
 // Two rewrites that close the same way: the second goes back to its note.
 const twin=await varyRizelLines({entries:entries(DEC1.map(n=>n.ja)),call:async()=>({lines:[{key:'0',ja:'関税案はまだ案の段階。米中の次の会合で中身を確かめる。',en:'x'},{key:'1',ja:'条件も時期もまだ出ていない協議。テスラの決算で中身を確かめる。',en:'x'},{key:'2',ja:VARIED[2],en:'x'}]}),log:()=>{}});
 assert.equal(twin[0].ja,'関税案はまだ案の段階。米中の次の会合で中身を確かめる。');assert.equal(twin[1].ja,DEC1[1].ja);
});

test('Dec 1: the owner\'s own and the mailed notes are never rewritten, only compared with; a missing note stays missing',async()=>{
 const e=entries(DEC1.map(n=>n.ja));e[0].fixed=true;e[1].rizel={...e[1].rizel,by:'owner'};e[2].rizel=null;
 const out=await varyRizelLines({entries:e,call:async()=>{throw Error('not called');},log:()=>{}});
 assert.deepEqual(out.map(l=>l?.ja??null),[DEC1[0].ja,DEC1[1].ja,null]);
});

test('Dec 1: planPicks runs the edition check once after the notes are written',async()=>{
 const cands=stories.map((x,i)=>parseCandidate({id:x.id,url:x.url,publishedAt:x.publishedAt,group:'market',rank:i+1,source:{title:'Story '+i,tickers:[],publisher:'Example Wire'},ja:x.ja,en:x.en,market:x.market,suggested:{stars:3,reason:{ja:'理由',en:'Reason.'},by:'ai'}}));
 const seen=[];
 const planned=await planPicks({candidates:cands,line:async({article})=>({ja:DEC1.find(n=>n.title===article.ja.title).ja,en:'x',by:'ai'}),vary:async args=>{seen.push(args.entries.length);return args.entries.map((_,i)=>({ja:VARIED[i],en:'x',by:'ai'}));}});
 assert.deepEqual(seen,[planned.length]);
 assert.ok(planned.every(p=>VARIED.includes(p.rizel.ja)));
});
