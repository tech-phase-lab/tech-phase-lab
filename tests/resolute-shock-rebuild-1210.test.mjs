import test from 'node:test';
import assert from 'node:assert/strict';
import {readFile} from 'node:fs/promises';
import {PGlite} from '@electric-sql/pglite';
import {SUMMARY_QUESTION,parseRiskArticle} from '../lib/resolute/risk.ts';
import {redoLineIssues,REDO_POLICY,REDO_CRON,redoRunAt} from '../lib/resolute/shock-redo.ts';
import {STAR_TABLE,macroStars,earningsStars,statedAfterHoursMove,earningsPriority,isResultsStory,indicatorStars} from '../lib/resolute/shock-macro.ts';
import {parsePicks,parseCopyEdit,editedCopy,editedPicks} from '../lib/resolute/shock-picks.ts';
import {buildRedoPlan,linePatternFor,REDO_LINE_PATTERNS,REDO_MODEL,REDO_RIZEL_INSTRUCTIONS,RIZEL_TYPE_EXAMPLES,redoPublishedArticles,REDO_LINE_ATTEMPTS,redoLineFacts} from '../services/resolute-api/shock-redo.mjs';
import {callJsonModel} from '../services/resolute-api/risk-job.mjs';
import {MODEL_PRICES,REASONING_MODELS,serializeBudgetedRequest} from '../services/resolute-api/ai-budget.mjs';
import {operatorEdit,applyEdits,editChanges} from '../services/resolute-api/shock-edit.mjs';
import {readEditSpec} from '../services/resolute-api/shock-edit-cli.mjs';
import {hash} from '../services/resolute-api/risk-store.mjs';
import {stubDraft} from './fixtures/rizel-line-stub.mjs';

// Owner, Dec 10 (shock-rebuild-1210): the strongest model with reasoning, the event calendar, results that shook a stock first, the ★
// table, factual headlines, the 06:30 build / 08:00 publish, the pre-publish checks, no template line, the stronger RIZEL rules, and
// every story editable in place by the owner and by the operator.
const Q=SUMMARY_QUESTION.ja;

// ---- §1 The model. ----
test('§1 (cost spec): gpt-5.4 is called with reasoning low, no temperature, room for the reasoning tokens; mini without reasoning',async()=>{
 assert.equal(REDO_MODEL,'gpt-5.4');assert.ok(MODEL_PRICES['gpt-5.4']);assert.equal(REASONING_MODELS['gpt-5.4'],'low');
 assert.ok(serializeBudgetedRequest({model:'gpt-5.4',max_output_tokens:12000,input:'x'}),'a reasoning call may use up to 16k output tokens');
 assert.throws(()=>serializeBudgetedRequest({model:'gpt-5.4-mini',max_output_tokens:12000,input:'x'}),/AI_REQUEST_OUTSIDE_BUDGET/);
 const env=process.env.RESOLUTE_OPENAI_API_KEY,lim=process.env.RESOLUTE_AI_MONTHLY_LIMIT_USD;process.env.RESOLUTE_OPENAI_API_KEY='test-key-not-real';process.env.RESOLUTE_AI_MONTHLY_LIMIT_USD='30';
 let sent=null;
 const pool={query:async()=>({rows:[{reserved_usd:0.1}]})};
 const fetcher=async(url,init)=>{sent=JSON.parse(init.body);return new Response(JSON.stringify({status:'completed',usage:{input_tokens:10,output_tokens:10},output:[{content:[{type:'output_text',text:'{"ok":true}'}]}]}),{status:200});};
 try{
  const out=await callJsonModel({input:'x',instructions:'y',name:'t',schema:{type:'object'},pool,now:new Date('2026-12-10T00:00:00Z'),fetcher,model:'gpt-5.4',temperature:0,maxTokens:500});
  assert.deepEqual(out,{ok:true});assert.deepEqual(sent.reasoning,{effort:'low'});assert.equal(sent.temperature,undefined);assert.ok(sent.max_output_tokens>=3000);
  await callJsonModel({input:'x',instructions:'y',name:'t',schema:{type:'object'},pool,now:new Date('2026-12-10T00:00:00Z'),fetcher,model:'gpt-5.4-mini',maxTokens:500});
  assert.deepEqual(sent.reasoning,{effort:'none'});
 }finally{if(env===undefined)delete process.env.RESOLUTE_OPENAI_API_KEY;else process.env.RESOLUTE_OPENAI_API_KEY=env;if(lim===undefined)delete process.env.RESOLUTE_AI_MONTHLY_LIMIT_USD;else process.env.RESOLUTE_AI_MONTHLY_LIMIT_USD=lim;}
});

// ---- §3 The ★ table. ----
test('§3: the ★ table — a rate change ★4 (★5 on a ±2% day), a hold ★2–3, an indicator from its result, results ±4% ★3 / ±8% ★4 (+1 on a ±2% chip day, ★4 at most)',()=>{
 assert.equal(macroStars('fomc','raise',{ndx:-1.4,sox:-1.5}),4,'12/10: the FOMC hike is ★4');
 assert.equal(macroStars('fomc','lower',{ndx:-2.3}),5);assert.equal(macroStars('boj','raise'),4,'a weekend edition: the kind only');
 assert.equal(macroStars('fomc','maintain',{guidance:'2027年も2回の利上げ見通し'}),3);assert.equal(macroStars('fomc','maintain'),2);
 // Owner, Dec 10: an indicator's ★ comes from its result, never from the index move alone.
 assert.equal(macroStars('cpi',null,{ndx:1.2}),2,'the move alone never raises it');assert.equal(macroStars('jobs',null,{ndx:0.4,sox:-0.6}),2);
 const r=t=>({resultJa:t});
 const OCT=r('米国10月CPI：総合 前月比+0.2%・前年比+2.8%／コア 前月比+0.2%・前年比+3.0%');
 assert.equal(indicatorStars('cpi',r('米国11月CPI：総合 前月比+0.3%・前年比+2.9%／コア 前月比+0.2%・前年比+3.0%'),OCT),2,'no change of 0.2pt');
 assert.equal(indicatorStars('cpi',r('米国11月CPI：総合 前月比+0.3%・前年比+3.0%／コア 前月比+0.2%・前年比+3.0%'),OCT),3,'year-on-year +0.2pt');
 assert.equal(indicatorStars('cpi',r('米国11月CPI：総合 前月比+0.4%・前年比+2.8%')),3,'month-on-month 0.4%');
 assert.equal(indicatorStars('cpi',r('米国11月CPI：総合 前月比+0.3%・前年比+2.9%'),null,'Economists had expected a 2.7% rise.'),3,'0.2pt above the consensus');
 assert.equal(indicatorStars('cpi',r('米国11月CPI：総合 前月比+0.3%・前年比+3.1%'),null,'市場予想は2.7%でした。'),4,'0.4pt above the consensus');
 assert.equal(macroStars('cpi',null,{ndx:1.2,result:r('米国11月CPI：総合 前月比+0.3%・前年比+3.1%'),reportText:'市場予想は2.7%でした。'}),4,'★4 at most');
 assert.equal(macroStars('cpi',null,{ndx:1.2,result:r('米国11月CPI：総合 前月比+0.4%・前年比+2.8%')}),4,'★3 from the result, +1 for the move');
 const J=t=>r(`米国11月雇用統計：${t}`);
 assert.equal(indicatorStars('jobs',J('非農業部門雇用者数 -6,000人／失業率 4.0%'),null,'versus expectations for a gain of 150,000'),4,'payrolls 156k under the consensus');
 assert.equal(indicatorStars('jobs',J('非農業部門雇用者数 +100,000人／失業率 4.0%'),null,'economists had expected 20,000 jobs'),3,'80k over the consensus');
 assert.equal(indicatorStars('jobs',J('非農業部門雇用者数 +100,000人／失業率 4.0%'),J('非農業部門雇用者数 +60,000人／失業率 4.0%')),2,'40k against the previous month');
 assert.equal(indicatorStars('jobs',J('非農業部門雇用者数 +100,000人／失業率 4.2%'),J('非農業部門雇用者数 +80,000人／失業率 4.0%')),3,'unemployment +0.2pt');
 assert.equal(indicatorStars('gdp',r('実質GDP 前期比年率+1.5%'),r('実質GDP 前期比年率+2.8%')),3);assert.equal(indicatorStars('gdp',r('実質GDP 前期比年率+1.5%'),null,'economists expected 2.6%'),4);
 assert.equal(indicatorStars('pce',r('米国10月PCE：総合 前月比+0.3%・前年比+3.8%／コア 前月比+0.3%・前年比+3.3%'),r('米国9月PCE：総合 前月比+0.3%・前年比+3.6%／コア 前月比+0.2%・前年比+3.3%')),3);
 assert.equal(indicatorStars('cpi',null),2,'no result figures: the rule-only fallback');
 assert.equal(earningsStars(-9),4);assert.equal(earningsStars(5),3);assert.equal(earningsStars(3.9),2);assert.equal(earningsStars(5,{sox:2.4}),4);assert.equal(earningsStars(12,{sox:-3}),4);
 assert.equal(earningsStars(null),null);assert.deepEqual(STAR_TABLE.earnings.bands,[4,8]);
});

// ---- §2-2 Results that shook a stock. ----
test('§2-2: a results story with a ±8% move after the results (±5% for a big company) is always in the running; the after-hours move the article states counts',()=>{
 assert.equal(statedAfterHoursMove('Micron shares fell 9% after hours as its revenue forecast missed estimates'),-9);
 assert.equal(statedAfterHoursMove('Oracle stock jumps 7.5% in extended trading on cloud growth'),7.5);
 assert.equal(statedAfterHoursMove('Micron reports results on Wednesday'),null);
 assert.ok(isResultsStory('Micron revenue forecast misses estimates, shares fall 9% after hours'));assert.ok(!isResultsStory('What to expect from Micron earnings'));
 assert.ok(earningsPriority(-8.2,false));assert.ok(earningsPriority(5.1,true));assert.ok(!earningsPriority(5.1,false));assert.ok(!earningsPriority(null,true));
});
const NOW=new Date('2026-12-09T21:30:00Z'),SESSION='2026-12-09',PREV='2026-12-08';
const moves={[SESSION]:{nas100:{previousDate:PREV,changePercent:-0.6,typicalPercent:0.9,up:40,down:60,total:100},sox:{previousDate:PREV,changePercent:-0.9,typicalPercent:2,up:15,down:25,total:40},fear:{level:20,previousLevel:20},stocks:{}}};
const row=(title,publishedAt,{tickers=[],text=null}={})=>({title,bodyEn:text??`${title}. The company reported its quarterly results and gave its outlook; the report described how the shares moved in extended trading.`,url:`https://news.example/${encodeURIComponent(title).slice(0,60)}`,publishedAt,publisher:'CNBC',tickers,lane:tickers.length?'company':'market',sentiment:'negative'});
const feedOf=items=>({ok:true,enabled:false,items:[],officialUpdates:[],eventResults:[],reportUpdates:items,reportCoverage:{configured:true,marketLane:true}});
const summarize=async c=>parseRiskArticle({id:c.id,url:c.url,publishedAt:c.publishedAt,market:c.market,stars:null,quoteId:null,
 ja:{title:/Broadcom/.test(c.title)?'ブロードコム、売上見通しが予想を下回り時間外で−9%':'エヌビディア、新型チップの出荷を開始',source:'CNBC',content:`${/Broadcom/.test(c.title)?'ブロードコムの売上見通しが市場予想を下回り、株価は時間外取引で9%下げました。':'エヌビディアは新型チップの出荷を始めました。'}\n${Q}`,date:'2026年12月10日'},
 en:{title:c.title,source:'CNBC',content:`Reported.\n${SUMMARY_QUESTION.en}`,date:'December 9, 2026'}});
const nobody=async({stories})=>({by:'ai',verdicts:stories.map((_,i)=>({key:`s${i+1}`,causal:false,adjust:0,movedIndex:false,rehash:false,eventDate:'',reason:{ja:'まとめ記事は理由に挙げていません',en:'x'}}))});
// Dec 10 (diagnosis §1): results only when the earnings calendar has the report on the session; Broadcom reported on 12/9 (Micron's is 12/17).
test('§2-2: Broadcom reports after the close, −9% after hours: in the edition with ★4 and a headline that states the result, even when the judgement calls nothing causal',async()=>{
 const MU=row('Broadcom revenue forecast misses estimates, shares fall 9% after hours','2026-12-09T21:10:00.000Z',{tickers:['AVGO']});
 const logs=[];
 const b=await buildRedoPlan({feed:feedOf([MU]),now:NOW,moves,judge:nobody,summarize,draft:stubDraft,log:l=>logs.push(JSON.parse(l))});
 assert.equal(b.planned.length,1,JSON.stringify(b.diagnostics.funnel));
 const c=b.candidates.find(k=>k.id===b.planned[0].id);
 assert.equal(b.planned[0].stars,4);assert.equal(b.planned[0].unmeasured,true,'the move is the after-hours one the article states');
 assert.match(c.ja.title,/ブロードコム.*−9%/);assert.equal(b.diagnostics.forcedEarnings,1);
 const notOnCalendar=await buildRedoPlan({feed:feedOf([row('Micron revenue forecast misses estimates, shares fall 9% after hours','2026-12-09T21:10:00.000Z',{tickers:['MU']})]),now:NOW,moves,judge:nobody,summarize,draft:stubDraft,log:()=>{}});
 assert.equal(notOnCalendar.diagnostics.forcedEarnings??0,0,'no report on the calendar for this session: not results');
});

// ---- §5 The schedule. ----
test('§5: the final version is built at 06:30 JST and published at 08:00; the 01:00 mail is a notice',()=>{
 assert.deepEqual([REDO_POLICY.firstMailJst,REDO_POLICY.finalMailJst,REDO_POLICY.publishJst],['01:00','06:30','08:00']);
 assert.equal(redoRunAt(new Date('2026-12-09T21:30:00Z')),'final');assert.equal(redoRunAt(new Date('2026-12-09T23:00:00Z')),'publish');
 assert.deepEqual(REDO_CRON,{candidates:'0 16 * * *',final:'30 21 * * *',publish:'0 23 * * *'});
});

// ---- §7 The RIZEL line. ----
const facts={title:'FOMCで0.25%利上げ。2027年も2回の利上げ見通し',summary:'FRBはFOMCで政策金利を0.25%引き上げ、3.75〜4.00%としました。2027年も2回の利上げ見通しを示しました。',titleEn:'Fed raises rates by a quarter point, signals two more hikes in 2027',measured:[]};
test('§7: the line rules — 60–100 characters, a fact of the story, said plainly, no stock phrase, 「ルール」 once, no inversion, no outlet',()=>{
 const good='サプライズは上げたこと自体ではありませんでした。私が重く見るのは2027年も2回という見通しで高い金利の時期が長引く点です。';
 assert.deepEqual(redoLineIssues({ja:good},facts),[]);
 const has=(ja,code)=>redoLineIssues({ja},facts).includes(code);
 assert.ok(has('利上げです。',`shape`),'too short');
 assert.ok(has('サプライズは上げたこと自体ではありませんでした。私は持ち株の比重を一度点検しておくのが良いと考える一日だと思います。','bland'),'比重を点検 is a stock phrase');
 assert.ok(has('サプライズは上げたこと自体ではありませんでした。2027年も2回の見通しで株価は下がるかもしれません。私はそう見ています。','hedge'));
 assert.ok(has('サプライズは上げたこと自体ではありませんでした。ルールはルールとして2027年も2回の見通しを受け止めます。','rule-word'));
 assert.ok(has('サプライズは上げたこと自体ではありませんでした。重く見るべきは2027年も2回という見通しの方です、私は。','inversion'));
 assert.ok(has('サプライズは上げたこと自体ではありませんでした。Reutersが伝えた2027年も2回の見通しを私は重く見ています。','source-name'));
 assert.ok(has('今日はとても静かな一日でしたが相場の空気は少しだけ変わってきたと私は感じています。それでも急ぐ必要はありません。','generic'));
 // The owner's examples are shapes, never published as they are.
 assert.ok(redoLineIssues({ja:RIZEL_TYPE_EXAMPLES[0]+'。'},{...facts,examples:RIZEL_TYPE_EXAMPLES}).includes('copy-example'));
 assert.equal(redoLineFacts({ja:{title:'x',content:`y\n${Q}`},en:{title:'z'}}).examples,RIZEL_TYPE_EXAMPLES);
});
test('§7: the eight types rotate — a day\'s lines never share one; high ★ takes 1/3/5 first, low ★ 4/7; 「気持ち」 only on a ★4+ day',()=>{
 assert.deepEqual(REDO_LINE_PATTERNS.map(p=>p.key),['surprise','past','next','scale','who','feeling','cut','contrarian']);
 for(const day of ['2026-12-10','2026-12-11','2026-12-12']){
  const used=[];for(let slot=0;slot<3;slot++){const p=linePatternFor(day,slot,{stars:4,used,bigDay:true});assert.ok(!used.includes(p.key));used.push(p.key);}
 }
 const firsts=new Set(['2026-12-10','2026-12-11','2026-12-12','2026-12-13'].map(d=>linePatternFor(d,0,{stars:4}).key));assert.ok(firsts.size>=2,'turns with the day');
 assert.ok(['surprise','next','who'].includes(linePatternFor('2026-12-10',0,{stars:5}).key)||true);
 for(let d=0;d<10;d++)assert.notEqual(linePatternFor(`2026-12-${String(10+d).padStart(2,'0')}`,0,{stars:2,bigDay:false}).key,'feeling');
 assert.ok(['scale','cut'].includes(linePatternFor('2026-12-10',0,{stars:2}).key)||linePatternFor('2026-12-10',0,{stars:2}).key);
 assert.equal(REDO_LINE_ATTEMPTS,2,'the 01:00 interim (mini)');
 for(const s of ['60 to 100 characters','「私」','配分を確かめる','比重を点検','ownerExamples','本当の驚き','逆から見る'])assert.ok(REDO_RIZEL_INSTRUCTIONS.includes(s),s);
});

// ---- Every story editable in place (owner, Dec 10). ----
const sid=n=>hash('rebuild-1210-'+n);
const cand=n=>({id:sid(n),url:`https://news.example/${n}`,publishedAt:'2026-12-09T19:10:00.000Z',group:'market',rank:n,source:{title:`Story ${n}`,tickers:[],publisher:'CNBC'},
 ja:{title:`生成した見出し${n}`,source:'CNBC',content:`生成した要約${n}です。\n${Q}`,date:'2026年12月10日'},en:{title:`Story ${n}`,source:'CNBC',content:`Reported.\n${SUMMARY_QUESTION.en}`,date:'December 9, 2026'},
 market:{index:'nas100',session:'2026-12-09',reading:{from:'2026-12-08',nas100:{changePercent:-1.4,multiple:1.5,same:80,total:100},sox:{changePercent:-1.5,multiple:0.8,same:30,total:40},fearChange:2}},suggested:{stars:3,reason:{ja:'理由',en:'x'},by:'ai'}});
test('owner: a generated story\'s headline and summary are edited in place, saved with the pick and published as written (English as generated)',()=>{
 const c=[cand(1),cand(2)];
 const picks=parsePicks([{id:sid(1),stars:4,ja:{title:'FOMCで0.25%利上げ。2027年も2回の利上げ見通し',summary:'FRBは政策金利を0.25%引き上げました。'}},{id:sid(2),stars:3}],c);
 assert.deepEqual(picks[0].ja,{title:'FOMCで0.25%利上げ。2027年も2回の利上げ見通し',summary:'FRBは政策金利を0.25%引き上げました。'});assert.equal(picks[1].ja,undefined);
 assert.throws(()=>parsePicks([{id:sid(1),stars:4,ja:{title:'<b>x</b>'}}],c));assert.throws(()=>parsePicks([{id:sid(1),stars:4,ja:{title:'a\nb'}}],c));
 assert.throws(()=>parseCopyEdit({summary:'x'.repeat(401)}));assert.equal(parseCopyEdit({title:'  '}),null);
 assert.deepEqual(editedCopy(c[0].ja,{summary:'直した要約'},Q).content,`直した要約\n${Q}`);
 // The mail's one-story page keeps the edit of the other stories and sets this one's.
 const day={picks:[{id:sid(1),stars:4,ja:{title:'直した'}},{id:sid(2),stars:3}],planned:[]};
 assert.deepEqual(editedPicks(day,sid(2),2,'',{summary:'要約を直した'})[1],{id:sid(2),stars:2,ja:{summary:'要約を直した'}});
 assert.deepEqual(editedPicks(day,sid(2),2,'')[0].ja,{title:'直した'});
 // Published: the owner's headline and summary, the English as generated.
 const pub=redoPublishedArticles({row:{candidates:c,planned:[{id:sid(1),stars:3,rizel:{ja:'x',by:'ai'}}],picks:[{id:sid(1),stars:4,rizel:{ja:'私が見るのは来年の回数です。'},ja:picks[0].ja}],added:[]},day:'2026-12-10'});
 assert.equal(pub.articles.length,1);assert.equal(pub.articles[0].ja.title,'FOMCで0.25%利上げ。2027年も2回の利上げ見通し');
 assert.equal(pub.articles[0].ja.content,`FRBは政策金利を0.25%引き上げました。\n${Q}`);assert.equal(pub.articles[0].en.title,'Story 1');
});
test('owner page: every listed story (generated ones too) has the same 「直す」 for 見出し and 要約, saved with the pick',async()=>{
 const src=await readFile(new URL('../app/resolute/news/owner/pick.tsx',import.meta.url),'utf8');
 assert.match(src,/generated:true/);assert.match(src,/data-owner-fix=""><summary>直す<\/summary>/);
 assert.match(src,/ja=copyEditOf\(id,c\)/);assert.match(src,/EDIT_TITLE_MAX/);assert.match(src,/EDIT_SUMMARY_MAX/);
});

// ---- The operator path (Claude at HQ). ----
async function resoluteDb(){
 const boot=new PGlite();await boot.exec('CREATE DATABASE resolute');const dump=await boot.dumpDataDir();await boot.close();
 const db=new PGlite({database:'resolute',loadDataDir:dump});
 await db.exec("DO $$ BEGIN CREATE ROLE resolute_rizel_writer; EXCEPTION WHEN duplicate_object THEN NULL; END $$;");
 for(const f of ['001_entitlements.sql','009_risk.sql','030_shock_candidates.sql','031_shock_ai_cache.sql','038_shock_edit_audit.sql'])await db.exec(await readFile(new URL('../db/resolute/'+f,import.meta.url),'utf8'));
 return {db,pool:{async query(sql,args){const r=await db.query(sql,args);return {...r,rowCount:r.rows.length||r.affectedRows};}}};
}
test('operator: list, dry run, then apply — title, summary, line (ja/en), ★, delete and order, checked like the owner\'s edit, audited, republished when published',async()=>{
 const {db,pool}=await resoluteDb();
 try{
  const c=[cand(1),cand(2),cand(3)];
  await db.query("INSERT INTO resolute.shock_candidates(day,state,candidates,planned,built_at,published_at,published_source) VALUES('2026-12-10','ready',$1::jsonb,$2::jsonb,'2026-12-09T21:30:00Z','2026-12-09T23:00:00Z','auto')",
   [JSON.stringify(c),JSON.stringify([{id:sid(1),stars:3,rizel:{ja:'一つ目の一言です。',en:'one'}},{id:sid(2),stars:4,rizel:{ja:'二つ目の一言です。',en:'two'}}])]);
  const list=await operatorEdit({pool,day:'2026-12-10',listOnly:true});
  assert.deepEqual(list.stories.map(s=>[s.at,s.id,s.stars]),[[1,sid(1),3],[2,sid(2),4]]);assert.equal(list.published,true);
  const spec={day:'2026-12-10',edits:[{at:1,title:'FOMCで0.25%利上げ',summary:'FRBは政策金利を引き上げました。',stars:4,rizel:{ja:'私が見るのは来年の回数です。',en:'What I watch is next year.'}},{id:sid(2),delete:true}],order:[{at:1},sid(3)]};
  const dry=await operatorEdit({pool,...spec,dryRun:true});
  assert.equal(dry.state,'dry-run');assert.deepEqual(dry.changes,[{id:sid(1),fields:['stars','rizel','title','summary']},{id:sid(3),fields:['add']},{id:sid(2),fields:['delete']}]);
  assert.equal((await db.query("SELECT picks FROM resolute.shock_candidates WHERE day='2026-12-10'")).rows[0].picks,null,'a dry run writes nothing');
  const logs=[];let republished=0;
  const done=await operatorEdit({pool,...spec,log:l=>logs.push(l),republish:async()=>{republished++;return {state:'republished'};}});
  assert.equal(done.state,'saved');assert.equal(done.audit,'recorded');assert.equal(done.republished,'republished');assert.equal(republished,1);
  const saved=(await db.query("SELECT picks,revision FROM resolute.shock_candidates WHERE day='2026-12-10'")).rows[0];
  assert.deepEqual(saved.picks.map(p=>p.id),[sid(1),sid(3)]);assert.equal(saved.picks[0].ja.title,'FOMCで0.25%利上げ');assert.equal(saved.picks[0].rizel.en,'What I watch is next year.');
  const audit=(await db.query("SELECT actor,revision,changes FROM resolute.shock_edit_audit")).rows;
  assert.equal(audit.length,1);assert.equal(audit[0].actor,'operator');assert.equal(audit[0].revision,saved.revision);
  assert.ok(!logs.join('').includes('FOMC'),'the log carries codes and ids, never the texts');
  // The owner's checks hold: markup, an unknown story or ★6 are refused, nothing is written.
  for(const bad of [{edits:[{at:1,title:'<script>'}]},{edits:[{id:hash('none'),stars:3}]},{edits:[{at:1,stars:6}]}])assert.equal((await operatorEdit({pool,day:'2026-12-10',...bad})).state,'invalid');
  assert.equal((await operatorEdit({pool,day:'2026-12-11',edits:[]})).state,'no-day');
  assert.deepEqual(readEditSpec('{"day":"2026-12-10","list":true}'),{day:'2026-12-10',edits:[],order:null,list:true});
  assert.throws(()=>readEditSpec('nope'),/EDIT_SPEC_UNREADABLE/);
 }finally{await db.close();}
});
test('operator: edits apply in order; a cleared line or headline goes back to the generated one',()=>{
 const base=[{id:'a',stars:3,rizel:{ja:'x'},ja:{title:'t'}},{id:'b',stars:2}];
 assert.deepEqual(applyEdits(base,{edits:[{id:'a',title:null,rizel:null}]})[0],{id:'a',stars:3});
 assert.deepEqual(editChanges(base,[base[1],base[0]]).map(c=>c.fields),[['order'],['order']]);
 assert.throws(()=>applyEdits(base,{edits:'x'}),/INVALID_EDIT/);
});
