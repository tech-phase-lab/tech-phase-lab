import test from 'node:test';
import assert from 'node:assert/strict';
import {SUMMARY_QUESTION,parseRiskArticle} from '../lib/resolute/risk.ts';
import {buildRedoPlan,strongFinal,STRONG_MODEL,STRONG_REASONING,STRONG_REDRAFTS,STRONG_SHORTLIST,REDO_COST_ESTIMATE} from '../services/resolute-api/shock-redo.mjs';
import {MODEL_PRICES} from '../services/resolute-api/ai-budget.mjs';
import {STUB_LINES,stubDraft} from './fixtures/rizel-line-stub.mjs';

// Owner, Dec 10 (shock-cost-1210: 月500円以内): gpt-5.4 (reasoning low) only for the 06:30 final version's two calls — the picks with
// their kind and headline, and the lines of the picked stories — with headlines, short summaries and the day's numbers only (never an
// article body), at most two strong redrafts a run, the English lines by gpt-5.4-mini; the 01:00 interim is gpt-5.4-mini only.
const Q=SUMMARY_QUESTION.ja;
const NOW=new Date('2026-12-09T21:30:00Z'),SESSION='2026-12-09',PREV='2026-12-08';
const moves={[SESSION]:{nas100:{previousDate:PREV,changePercent:-1.4,typicalPercent:0.9,up:20,down:80,total:100},sox:{previousDate:PREV,changePercent:-1.5,typicalPercent:2,up:10,down:30,total:40},fear:{level:30,previousLevel:28},
 stocks:{NVDA:{previousDate:PREV,changePercent:-1.1,typicalPercent:2.4}}}};
const BODY='The report gave the details of what happened, named the companies and officials involved, and described how investors reacted during Wednesday\'s session. ';
const row=(title,publishedAt,{tickers=[],publisher='CNBC',text=null}={})=>({title,bodyEn:text??`${title}. ${BODY.repeat(8)}`,url:`https://news.example/${encodeURIComponent(title).slice(0,70)}`,publishedAt,publisher,tickers,lane:tickers.length?'company':'market',sentiment:'negative'});
const FOMC={id:'fomc-2026-12-09',titleJa:'FOMC 政策金利（12月会合）',titleEn:'FOMC rate decision (December 2026)',sourceName:'FRB',releasedAt:'2026-12-09T19:00:00Z',
 resultJa:'政策金利を0.25ポイント引き上げ（3.75〜4.00%）',resultEn:'Policy rate raised: target range 3.75% to 4.00%',detailJa:'FRBの声明文から取得。賛成10・反対2の採決でした。',detailEn:'x',
 sourceUrl:'https://www.federalreserve.gov/newsevents/pressreleases/monetary20261209a.htm',sources:[{publisher:'Federal Reserve',title:'Federal Reserve issues FOMC statement',url:'https://www.federalreserve.gov/newsevents/pressreleases/monetary20261209a.htm'}],verifiedOn:'2026-12-09'};
const feedOf=items=>({ok:true,enabled:false,items:[],officialUpdates:[],eventResults:[FOMC],reportUpdates:items,reportCoverage:{configured:true,marketLane:true}});
const PREVIEW=row('Fed set to announce rate hike, update policy outlook','2026-12-09T11:04:00.000Z',{publisher:'Reuters'});
const FED_POST=row('Fed raises rates by a quarter point, signals two more hikes in 2027','2026-12-09T19:12:00.000Z',{publisher:'Reuters',text:'The Federal Reserve raised its benchmark rate by a quarter point to a range of 3.75% to 4.00% on Wednesday and signaled two more rate hikes in 2027, according to its projections. '+BODY.repeat(8)});
const AVGO=row('Broadcom shares rise 2.4% after hours following fiscal fourth-quarter results','2026-12-09T21:20:00.000Z',{tickers:['AVGO'],text:'Broadcom reported fiscal fourth-quarter results after the bell on Wednesday, with revenue above estimates. Shares rose 2.4% after hours. '+BODY.repeat(8)});
const NVDA=row('Nvidia files 10-Q on time; Jensen Huang base salary set at $1','2026-12-09T20:40:00.000Z',{publisher:'Reuters',tickers:['NVDA']});
const JA=[[/^Fed raises/,'FRB、利上げを決定','FRBは政策金利を引き上げました。'],[/^Fed set/,'米連邦準備制度が利上げ方針を発表へ','FRBが利上げを発表する見通しです。'],
 [/^Broadcom/,'ブロードコム、決算受け時間外で2.4%高','ブロードコムは第4四半期決算を発表し、売上高が予想を上回りました。株価は時間外取引で2.4%上がりました。'],
 [/^Nvidia files/,'エヌビディア、10-Qを期限内に提出','エヌビディアは四半期報告書を期限内に提出し、ジェンセン・フアンCEOの基本給を1ドルとしました。']];
const summarize=async c=>{const [,title,content]=JA.find(([re])=>re.test(c.title))??[null,'米国株、下落','米国株が下落しました。'];
 return parseRiskArticle({id:c.id,url:c.url,publishedAt:c.publishedAt,market:c.market,stars:null,quoteId:null,ja:{title,source:c.publisher??'CNBC',content:`${content}\n${Q}`,date:'2026年12月10日'},en:{title:c.title,source:'CNBC',content:`Reported.\n${SUMMARY_QUESTION.en}`,date:'December 9, 2026'}});};
const causal=async({stories})=>({by:'ai',verdicts:stories.map((s,i)=>({key:`s${i+1}`,causal:true,adjust:0,movedIndex:false,rehash:false,eventDate:'',reason:{ja:'まとめ記事が理由に挙げています',en:'x'}}))});
const FOMC_LINE='サプライズは上げたこと自体ではありませんでした。私が重く見るのは2027年も2回という見通しで高い金利の時期が長引く点です。';
/** A fake gpt-5.4: picks FOMC, Broadcom and Nvidia, writes their lines; `bad` keys always get a stock phrase. Records every call. */
function strongModel({bad=[],fail=false}={}){
 const calls=[];
 const call=async args=>{calls.push(args);if(fail)throw Error('MODEL_UNAVAILABLE');const input=JSON.parse(args.input);
  if(args.name==='resolute_shock_pick'){const key=re=>input.candidates.find(c=>re.test(c.headlineEn))?.key;
   return {picks:[{key:key(/^FOMC|^Fed raises|Policy rate/),kind:'policy-change',title:'FRBが利上げ'},{key:key(/^Broadcom/),kind:'results',title:'ブロードコム、決算受け時間外で2.4%高'},{key:key(/^Nvidia files/),kind:'company-event',title:'エヌビディア、10-Qを期限内に提出'}].filter(p=>p.key)};}
  if(args.name==='resolute_shock_lines')return {lines:input.stories.map(s=>({key:s.key,ja:bad.some(b=>s.title.includes(b))?'持ち株の比重を一度点検しておくのが良い一日だと私は考えています。今日は静かに過ごします。':/FOMC/.test(s.title)?FOMC_LINE:/ブロードコム/.test(s.title)?STUB_LINES.scale('ブロードコム'):STUB_LINES.who('エヌビディア')}))};
  throw Error('UNEXPECTED');};
 return {calls,call};
}
function miniModel(){
 const calls=[];
 const call=async args=>{calls.push(args);const input=JSON.parse(args.input);
  if(args.name==='resolute_shock_lines_en')return {en:input.lines.map((_,i)=>`English line ${i+1}.`)};
  if(args.name==='resolute_rizel_redo'){const l=await stubDraft({article:{ja:{title:input.title,content:input.summary},en:{title:input.titleEn}},pattern:input.pattern?{key:input.pattern.name}:null});return {ja:l.ja,en:'x'};}
  throw Error('UNEXPECTED');};
 return {calls,call};
}
const final=(o={})=>buildRedoPlan({feed:feedOf([PREVIEW,FED_POST,AVGO,NVDA]),now:NOW,moves,judge:causal,summarize,draft:stubDraft,strong:true,log:()=>{},translate:async({titles})=>titles.map(()=>null),...o});
const plannedOf=b=>b.planned.map(p=>({p,c:b.candidates.find(c=>c.id===p.id)}));

test('12/10 acceptance at 06:30 (strong): FOMC first ★4 with the decision in its headline and its line; Broadcom and Nvidia follow; one gpt-5.4 call (data first), one mini translation',async()=>{
 const s=strongModel(),m=miniModel();
 const b=await final({strongCall:s.call,miniCall:m.call});
 const got=plannedOf(b);
 assert.equal(got[0].p.macro,'fomc');assert.equal(got[0].p.stars,4);assert.equal(got[0].c.ja.title,'FOMCで0.25%利上げ。2027年も2回の利上げ見通し','the official result\'s headline stays');
 assert.match(got[0].p.rizel.ja,/2027年も2回/,'the line names the decision\'s content');
 assert.deepEqual(got.slice(1).map(x=>x.c.ja.title),['ブロードコム、決算受け時間外で2.4%高','エヌビディア、10-Qを期限内に提出']);
 // Dec 10 (data first): the picks are fixed by the rules, so one gpt-5.4 call writes the headlines and the lines together.
 assert.equal(s.calls.length,1);assert.deepEqual(s.calls.map(c=>c.name),['resolute_shock_lines']);
 for(const c of s.calls){assert.equal(c.model,STRONG_MODEL);assert.equal(c.reasoning,'medium');}
 assert.equal(m.calls.length,1);assert.equal(m.calls[0].name,'resolute_shock_lines_en');assert.equal(m.calls[0].model,undefined,'gpt-5.4-mini (the default model)');
 assert.deepEqual(got.map(x=>x.p.rizel.en),['English line 1.','English line 2.','English line 3.']);
 // Never an article body to the strong model: headlines, short summaries and numbers only; at most STRONG_SHORTLIST candidates.
 const lines=JSON.parse(s.calls[0].input);assert.ok(lines.stories.length<=3);
 for(const c of lines.stories){assert.ok([...c.summary].length<=120);}
 assert.ok(!s.calls.some(c=>c.input.includes('The report gave the details')),'no article text');
 assert.ok(Buffer.byteLength(s.calls[0].input)<6000);assert.equal(typeof STRONG_SHORTLIST,'number');
 assert.equal(b.diagnostics.strong.strongCalls,1);assert.equal(b.diagnostics.strong.picked,'strong');
});
test('a line that keeps failing gets at most three strong redrafts a run; a story the edition must keep (a big company\'s filing) then gets a gpt-5.4-mini line',async()=>{
 const s=strongModel({bad:['エヌビディア']}),m=miniModel();
 const b=await final({strongCall:s.call,miniCall:m.call});
 assert.equal(s.calls.length,1+STRONG_REDRAFTS,'data first: one call for headlines and lines, then the redrafts');assert.equal(STRONG_REDRAFTS,3);
 // Owner, Dec 10 (production backtest): Nvidia's 10-Q is a must; its line comes from one gpt-5.4-mini draft instead of dropping it.
 const nv=plannedOf(b).find(x=>/エヌビディア/.test(x.c.ja.title));
 assert.ok(nv&&nv.p.rizel.ja&&!/比重/.test(nv.p.rizel.ja));assert.ok(m.calls.some(c=>c.name==='resolute_rizel_redo'));assert.equal(plannedOf(b)[0].p.macro,'fomc');
});
test('gpt-5.4 unreachable: the rules\' choice stays, the lines come from gpt-5.4-mini, the edition is not empty',async()=>{
 const s=strongModel({fail:true}),m=miniModel();
 const b=await final({strongCall:s.call,miniCall:m.call});
 assert.ok(b.planned.length>=1);assert.equal(plannedOf(b)[0].p.macro,'fomc');
 assert.ok(m.calls.some(c=>c.name==='resolute_rizel_redo'));assert.ok(b.diagnostics.strong.fallback>=1);
});
test('the 01:00 interim never calls gpt-5.4',async()=>{
 const s=strongModel();
 await buildRedoPlan({feed:feedOf([PREVIEW,FED_POST,AVGO,NVDA]),now:NOW,moves,judge:causal,summarize,draft:stubDraft,strongCall:s.call,log:()=>{}});
 assert.equal(s.calls.length,0);
});
test('the cost estimate at the repo\'s list prices (¥155/$): the month near ¥1,000–1,200 (owner, Dec 10: reasoning medium, gpt-5.4 cause judgement)',()=>{
 assert.deepEqual(MODEL_PRICES['gpt-5.4'],{input:2.5,cachedInput:0.25,output:15});assert.deepEqual(MODEL_PRICES['gpt-5.4-mini'],{input:0.75,cachedInput:0.075,output:4.5});
 assert.ok(REDO_COST_ESTIMATE.monthUsd[1]*155<=1250,'the month stays near ¥1,000–1,200 (owner, Dec 10: gpt-5.4 for the cause judgement)');assert.equal(STRONG_REASONING,'medium');
 assert.equal(typeof strongFinal,'function');
});
test('the real spend is counted per model and per step (logged once per run as RIZEL_SHOCK_AI_USAGE)',async()=>{
 const {callJsonModel,takeAiUsage}=await import('../services/resolute-api/risk-job.mjs');
 const env={k:process.env.RESOLUTE_OPENAI_API_KEY,l:process.env.RESOLUTE_AI_MONTHLY_LIMIT_USD};process.env.RESOLUTE_OPENAI_API_KEY='test-key-not-real';process.env.RESOLUTE_AI_MONTHLY_LIMIT_USD='5';
 const pool={query:async()=>({rows:[{reserved_usd:0.1}]})};
 const fetcher=async()=>new Response(JSON.stringify({status:'completed',usage:{input_tokens:2000,output_tokens:1000,input_tokens_details:{cached_tokens:1000}},output:[{content:[{type:'output_text',text:'{}'}]}]}),{status:200});
 try{
  takeAiUsage();
  await callJsonModel({input:'x',instructions:'y',name:'resolute_shock_pick',schema:{type:'object'},pool,now:new Date('2026-12-10T00:00:00Z'),fetcher,model:'gpt-5.4'});
  await callJsonModel({input:'x',instructions:'y',name:'resolute_shock_lines_en',schema:{type:'object'},pool,now:new Date('2026-12-10T00:00:00Z'),fetcher});
  const u=takeAiUsage();
  assert.deepEqual(u['gpt-5.4'],{calls:1,input:2000,cached:1000,output:1000,usd:0.0178,steps:{resolute_shock_pick:1}});
  assert.equal(u['gpt-5.4-mini'].calls,1);assert.deepEqual(takeAiUsage(),{},'read and reset');
 }finally{for(const [k,v] of [['RESOLUTE_OPENAI_API_KEY',env.k],['RESOLUTE_AI_MONTHLY_LIMIT_USD',env.l]])if(v===undefined)delete process.env[k];else process.env[k]=v;}
});
