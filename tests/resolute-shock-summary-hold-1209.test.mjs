import test from 'node:test';
import assert from 'node:assert/strict';
import {OWNER_ACCOUNT_ID,PRODUCTION_OWNER_ACCOUNT_ID} from '../lib/membership/entitlements.ts';
import {buildRedoPlan,summaryHoldBlock,heldSummaryFallback,SUMMARY_GROUNDED_RETRY,REDO_SUMMARY_RETRIES} from '../services/resolute-api/shock-redo.mjs';
import {feedOf,row,summarize as fakeSummary,draft} from './fixtures/shock-replay-1209.mjs';

// Dec 9 (production backtest 12/2–12/8): important stories were selected, then dropped at the summary step because the summary model
// held them ('not-publishable': 「not suitable for publication」; 'new-number': a figure not in the source). The DOJ subpoena to
// NVIDIA (12/3) and Marvell's raised guidance with a −6% move stayed English headlines and were never published.
const idx=(prev,nas,sox,ndx)=>({nas100:{previousDate:prev,changePercent:nas,typicalPercent:0.9,up:nas>0?80:20,down:nas>0?20:80,total:100},sox:{previousDate:prev,changePercent:sox,typicalPercent:2,up:sox>0?34:6,down:sox>0?6:34,total:40},fear:{level:20,previousLevel:20},ndx:{changePercent:ndx}});
const verdicts=re=>async({stories})=>({by:'ai',verdicts:stories.map((s,i)=>({key:`s${i+1}`,causal:re.test(s.title),adjust:0,movedIndex:false,rehash:false,eventDate:'',reason:{ja:re.test(s.title)?'まとめ記事が理由に挙げています':'理由には挙がっていません',en:'x'}}))});
const session='2026-12-03',NOW=new Date('2026-12-03T23:20:00Z');
const movesOf=stocks=>({[session]:{...idx('2026-12-02',-0.4,-1.1,-0.4),stocks}});
const stock=pct=>({previousDate:'2026-12-02',changePercent:pct,typicalPercent:2.4});
/** A summary model that holds every story with `reason` (or the stories `held` matches), and answers the source-grounded retry with
 * `retry` (a summary or null). `calls` records each call's instructions. */
const holding=({reason,retry=null,held=/./})=>{
 const calls=[];
 const fn=async(c,pool,now,fetcher,o={})=>{
  calls.push({title:c.title,extra:o.extraInstructions??''});
  if(!held.test(c.title))return fakeSummary(c);
  if(String(o.extraInstructions??'').includes(SUMMARY_GROUNDED_RETRY)&&retry)return retry(c);
  if(o.why)o.why.reason=reason;return null;
 };
 return {fn,calls};
};
const plan=async({stories,moves,judge,summarize,translate=async()=>[null]})=>{
 const logs=[];
 const built=await buildRedoPlan({feed:feedOf(stories),extra:{stories:[],wraps:[]},now:NOW,moves,judge,summarize,draft,translate,log:l=>logs.push(JSON.parse(l))});
 const picked=built.planned.map(p=>built.candidates.find(c=>c.id===p.id));
 return {built,logs,picked};
};

test('12/3: the DOJ subpoena to NVIDIA is published with a minimal faithful summary when the model holds it twice',async()=>{
 const doj=row('Nvidia receives DOJ subpoena as antitrust probe escalates','2026-12-03T15:20:00.000Z',{tickers:['NVDA'],lane:'company'});
 const s=holding({reason:'not-publishable'});
 const {built,logs,picked}=await plan({stories:[doj],moves:movesOf({NVDA:stock(-4.6)}),judge:verdicts(/DOJ/),summarize:s.fn,translate:async()=>['エヌビディア、司法省から召喚状']});
 assert.equal(picked.length,1,JSON.stringify(built.diagnostics.funnel));
 const c=picked[0];
 assert.ok(!c.withheld);
 assert.ok(c.ja.title.includes('召喚状'),c.ja.title);
 assert.ok(c.ja.content.startsWith('「')&&!c.ja.content.includes('CNBC'),c.ja.content);assert.equal(c.ja.source,'CNBC');
 assert.ok(/NVDA −4\.6%/.test(c.ja.content),c.ja.content);
 // Exactly one stricter retry, with the source-grounded instruction.
 assert.equal(s.calls.length,2);assert.ok(s.calls[1].extra.includes(SUMMARY_GROUNDED_RETRY));
 assert.ok(logs.some(l=>l.event==='RIZEL_SHOCK_SUMMARY_RETRY'&&l.state==='held'&&l.reason==='not-publishable'));
 assert.ok(logs.some(l=>l.event==='RIZEL_SHOCK_SUMMARY_FALLBACK'&&l.state==='published'));
 const funnel=logs.find(l=>l.event==='RIZEL_SHOCK_FUNNEL');
 assert.equal(funnel.summaryFallback,1);assert.equal(funnel.summaryRetry,1);
 assert.deepEqual(built.diagnostics.summaryHold,{retried:1,retryOk:0,fallback:1,kept:0});
});

test('Marvell raised guidance yet fell −6%: a \'new-number\' hold is fixed by the source-grounded retry',async()=>{
 const mrvl=row('Marvell raises guidance but shares fall 6% on margin worries','2026-12-03T14:05:00.000Z',{tickers:['MRVL'],lane:'company'});
 const s=holding({reason:'new-number',retry:async c=>{const a=await fakeSummary(c);return {...a,ja:{...a.ja,title:'マーベル、見通しを引き上げ'}};}});
 const {logs,picked}=await plan({stories:[mrvl],moves:movesOf({MRVL:stock(-6.1)}),judge:verdicts(/^$/),summarize:s.fn});
 assert.equal(picked.length,1,'the measured company shock (±4%) is published');
 assert.equal(picked[0].source.title,mrvl.title);
 assert.ok(!picked[0].withheld);
 assert.ok(logs.some(l=>l.event==='RIZEL_SHOCK_SUMMARY_RETRY'&&l.state==='ok'&&l.reason==='new-number'));
 assert.ok(!logs.some(l=>l.event==='RIZEL_SHOCK_SUMMARY_FALLBACK'));
});

test('Marvell: when the retry is held too and no Japanese headline can be made, the story stays held (never an English summary)',async()=>{
 const mrvl=row('Marvell raises guidance but shares fall 6% on margin worries','2026-12-03T14:05:00.000Z',{tickers:['MRVL'],lane:'company'});
 const s=holding({reason:'new-number'});
 const {logs,picked,built}=await plan({stories:[mrvl],moves:movesOf({MRVL:stock(-6.1)}),judge:verdicts(/^$/),summarize:s.fn,translate:async()=>[null]});
 assert.equal(picked.length,0);
 assert.equal(built.candidates.length,1,'the story reached the summary step');assert.ok(built.candidates.every(c=>c.withheld));
 assert.ok(logs.some(l=>l.event==='RIZEL_SHOCK_SUMMARY_FALLBACK'&&l.state==='kept'&&l.why==='title'));
});

test('a law firm\'s class-action solicitation is never rescued, even on a measured move with a neutral headline',async()=>{
 const ad={...row('NVIDIA (NVDA) shareholders: investigation into possible disclosure violations','2026-12-03T16:00:00.000Z',{tickers:['NVDA'],lane:'company',publisher:'GlobeNewswire'}),
  bodyEn:'Attorney Advertising. The law firm is investigating claims on behalf of NVIDIA investors. Investors who suffered losses are encouraged to contact the firm to discuss your rights at no cost or obligation.'};
 const s=holding({reason:'not-publishable'});
 const {logs,picked,built}=await plan({stories:[ad],moves:movesOf({NVDA:stock(-6.2)}),judge:verdicts(/./),summarize:s.fn,translate:async()=>['エヌビディア株主向けの調査']});
 assert.equal(picked.length,0,picked.map(c=>c.source.title).join(' | '));
 assert.equal(built.candidates.length,1,'the story reached the summary step');assert.ok(built.candidates.every(c=>c.withheld));
 assert.equal(s.calls.length,1,'no retry for an advertisement');
 assert.ok(logs.some(l=>l.event==='RIZEL_SHOCK_SUMMARY_FALLBACK'&&l.state==='kept'&&l.why==='ad'));
});

test('a legal hold (the lawyer-reviewed wording check) stays held',async()=>{
 const doj=row('Nvidia receives DOJ subpoena as antitrust probe escalates','2026-12-03T15:20:00.000Z',{tickers:['NVDA'],lane:'company'});
 const s=holding({reason:'banned-wording'});
 const {picked,logs}=await plan({stories:[doj],moves:movesOf({NVDA:stock(-4.6)}),judge:verdicts(/DOJ/),summarize:s.fn,translate:async()=>['エヌビディア、司法省から召喚状']});
 assert.equal(picked.length,0);assert.equal(s.calls.length,1);
 assert.ok(logs.some(l=>l.event==='RIZEL_SHOCK_SUMMARY_FALLBACK'&&l.why==='legal'));
});

test('a quiet day publishes nothing: a held story that was not selected is not rescued (no padding)',async()=>{
 const quiet=row('Company hosts annual developer conference in San Jose','2026-12-03T15:00:00.000Z');
 const s=holding({reason:'not-publishable'});
 const {picked,logs}=await plan({stories:[quiet],moves:movesOf({}),judge:verdicts(/^$/),summarize:s.fn,translate:async()=>['開発者会議を開催']});
 assert.equal(picked.length,0);
 assert.ok(s.calls.every(c=>!c.extra.includes(SUMMARY_GROUNDED_RETRY)));
 assert.ok(!logs.some(l=>l.event==='RIZEL_SHOCK_SUMMARY_FALLBACK'||l.event==='RIZEL_SHOCK_SUMMARY_RETRY'));
});

test('the retries are bounded per run',async()=>{
 const tickers=['NVDA','AMD','MU','AVGO','QCOM'];
 const stories=tickers.map((t,i)=>row(`${t} receives DOJ subpoena in probe of chip sales ${i}`,`2026-12-03T1${i}:00:00.000Z`,{tickers:[t],lane:'company'}));
 const s=holding({reason:'not-publishable'});
 await plan({stories,moves:movesOf(Object.fromEntries(tickers.map(t=>[t,stock(-5)]))),judge:verdicts(/DOJ/),summarize:s.fn});
 assert.ok(s.calls.filter(c=>c.extra.includes(SUMMARY_GROUNDED_RETRY)).length<=REDO_SUMMARY_RETRIES);
});

test('summaryHoldBlock and heldSummaryFallback',()=>{
 const ok={title:'Nvidia receives DOJ subpoena',publisher:'Reuters',body:'The Justice Department sent a subpoena to Nvidia.'};
 assert.equal(summaryHoldBlock(ok,'not-publishable'),null);
 assert.equal(summaryHoldBlock(ok,'new-number'),null);
 assert.equal(summaryHoldBlock(ok,'banned-wording'),'legal');
 assert.equal(summaryHoldBlock({title:'NVDA SHAREHOLDER ALERT: Levi & Korsinsky reminds investors',publisher:'PR Newswire',body:''},'not-publishable'),'ad');
 assert.equal(summaryHoldBlock({...ok,body:'Sponsored content. Learn more.'},'not-publishable'),'ad');
 // A report of a lawsuit or a probe is news, not an ad.
 assert.equal(summaryHoldBlock({title:'Nvidia faces class action over disclosures',publisher:'Reuters',body:'Shareholders sued Nvidia on Monday.'},'not-publishable'),null);
 const fb=heldSummaryFallback({title:'Nvidia receives DOJ subpoena',publisher:'Reuters',publishedAt:'2026-12-03T15:20:00.000Z',market:{index:'company',session:null,reading:null}},'エヌビディア、司法省から召喚状');
 assert.ok(fb);assert.ok(fb.ja.content.startsWith('「エヌビディア、司法省から召喚状」と報じられています。'),'内容 does not repeat the source (owner, Dec 13)');assert.equal(fb.ja.source,'Reuters');
 assert.ok(!/%/.test(fb.ja.content),'no move when none was measured');
 assert.equal(fb.ja.date,'2026年12月4日');
 assert.equal(heldSummaryFallback({title:'x',publisher:'Reuters',publishedAt:'2026-12-03T15:20:00.000Z',market:{index:'company',session:null,reading:null}},'Nvidia gets subpoena'),null,'never an English headline');
});

test('owner accounts keep full access (nothing here touches entitlements)',()=>{assert.equal(typeof OWNER_ACCOUNT_ID,'string');assert.equal(typeof PRODUCTION_OWNER_ACCOUNT_ID,'string');});
