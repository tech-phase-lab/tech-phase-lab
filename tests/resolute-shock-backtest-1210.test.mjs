import test from 'node:test';
import assert from 'node:assert/strict';
import {SUMMARY_QUESTION,parseRiskArticle} from '../lib/resolute/risk.ts';
import {macroStars,isMajorFiling} from '../lib/resolute/shock-macro.ts';
import {redoLineIssues,redoTitleIssues,naturalJaTitle} from '../lib/resolute/shock-redo.ts';
import {buildRedoPlan,runRedoBacktest} from '../services/resolute-api/shock-redo.mjs';
import {STUB_LINES,stubDraft} from './fixtures/rizel-line-stub.mjs';

// Owner, Dec 10: the production backtest of 38886dc (12/1–12/10, Railway RIZEL_SHOCK_REDO_BACKTEST) did not pass. These tests hold
// each fix: ★5 needs the broad index; big companies' results and filings reach the final pick; the cause of a big day leads; weekend
// editions say what they are; natural Japanese headlines, never our own indexes; tighter RIZEL line checks; English-only headlines
// translated; the backtest runs the 06:30 path and logs its spend.

test('★5 for a rate change needs the broad index ±2% (NDX / TP大型株100), never the chip index alone (12/10: SOX +3.2% → ★4)',()=>{
 assert.equal(macroStars('fomc','raise',{ndx:0.6,sox:3.2}),4);
 assert.equal(macroStars('fomc','raise',{ndx:1.1,sox:3.5}),4);
 assert.equal(macroStars('fomc','raise',{ndx:-2.1,sox:-1}),5);
 assert.equal(macroStars('fomc','raise',{ndx:null,sox:5}),4);
});

test('a big company\'s major filing is recognised (10-Q, late report, material weakness, $1 salary); a preview is not',()=>{
 for(const t of ['Nvidia files 10-Q on time; Jensen Huang base salary set at $1','Nvidia misses quarterly report deadline','Nvidia discloses material weakness in internal controls','Nvidia delays 10-Q filing'])assert.ok(isMajorFiling(t),t);
 for(const t of ['Nvidia shares rise on AI demand','What to expect from Nvidia earnings next week'])assert.ok(!isMajorFiling(t),t);
});

test('headlines: our own indexes are never the news; Chinese wording and 「2.2百万台」 are not Japanese, and are fixed by rule',()=>{
 assert.ok(redoTitleIssues('TP大型株100とTP半導体40上昇').includes('own-index'));
 const bad='テスラ2.2百万台召回請願を却下';
 assert.ok(redoTitleIssues(bad).includes('unnatural'));
 assert.equal(naturalJaTitle(bad),'テスラ220万台リコール請願を却下');
 assert.ok(!redoTitleIssues(naturalJaTitle(bad)).includes('unnatural'));
 assert.ok(!redoTitleIssues('アマゾン、インドのKindleストアを閉鎖').length);
});

const FACTS_TSLA={title:'スペースXとテスラ、統合交渉終了',summary:'テスラとスペースXは統合に向けた交渉を終えました。',titleEn:'Tesla, SpaceX end merger talks',measured:['SPCX　終値 +5.4%']};
const FACTS_MSFT={title:'データセンターの騒音でMSFT提訴',summary:'ニュージャージー州の住民が、データセンターの騒音を理由にマイクロソフトを提訴しました。住民の一人は5歳の娘が眠れないと訴えています。',titleEn:'New Jersey residents sue Microsoft over data center noise',measured:['MSFT　終値 +4.0%']};
const FACTS_AMZN={title:'アマゾン、AWSのAIツールと好調な決算で上昇',summary:'アマゾン株はブラックフライデーの売上とAWSのAIツールで上がりました。',titleEn:'Amazon stock gains',measured:['AMZN　終値 +1.8%']};
const FACTS_NVDA={title:'エヌビディア元幹部、外国代理人法を捜査',summary:'FBIはエヌビディアの元幹部Aliceを外国代理人法違反の疑いで捜査しています。',titleEn:'FBI probes former Nvidia executive under foreign agent law',measured:[]};
const FACTS_BTC={title:'ビッグテックの暗号警告でビットコイン下落',summary:'暗号化をめぐるビッグテックの警告で、ビットコインが急落しました。',titleEn:'Bitcoin falls',measured:['ビットコイン　−10.3%','1BTC＝52,853ドル']};
const codes=(ja,facts)=>redoLineIssues({ja},facts);

test('RIZEL lines of the production backtest that broke the rules are now caught by code',()=>{
 // Outlet names and who reported it.
 assert.ok(codes('一言で斬るなら、月曜の+1.8%は売上の強さとAWSのAIツールが支えました。Invezzが伝えた好調な決算が次の焦点です。',FACTS_AMZN).includes('source-name'));
 // A number from another story (the Fed's 0.25% from a wrap) and an 「Xではなく」 whose X is not in the story.
 const t=codes('0.25%の話ではなく、統合交渉終了がSPCXを+5.4%まで押し上げました。テスラとスペースXの一体感に見直しが入った形です。',{...FACTS_TSLA,wraps:['Fed raises rates by 0.25%']});
 assert.ok(t.includes('number'),t.join());assert.ok(t.includes('contrast-foreign'),t.join());
 // A measured move set against a private person's family.
 const m=codes('争点は4.0%高ではなく、DataOne近くの騒音で5歳の娘が眠れない点です。MSFTの強さより、訴訟で何が認められるかを見ます。',FACTS_MSFT);
 assert.ok(m.includes('contrast-foreign'),m.join());assert.ok(m.includes('private-person'),m.join());
 // A private person's name.
 assert.ok(codes('これはエヌビディアだけの話ではありません。元幹部のAliceをFBIが外国代理人法で捜査しており、メガスピードにも警戒が広がります。',FACTS_NVDA).includes('private-person'));
 // A price level as a verdict.
 assert.ok(codes('急速なAIの警告で、ビットコインは−10.3%まで崩れました。暗号の弱点が表に出た形で、1BTC＝52,853ドルが重いです。',FACTS_BTC).includes('price-level'));
 // Natural counting and no English words the story's copy does not carry (backtest of 0c59aa4).
 assert.ok(codes('約2.2百万台で区切りでも、テスラで次に効くのは個別事故の積み上がりです。当局の判断の後に同種案件が増えるかを見ます。',{...FACTS_TSLA,summary:'米当局は220万台のリコール請願を退けました。'}).includes('unnatural'));
 assert.ok(codes('Wall Streetの見方より、テスラとスペースXの統合が消えた事実の方が重いと私は見ます。SPCXの+5.4%もその表れです。',FACTS_TSLA).includes('english-word'));
 // A good line passes these checks.
 const ok=codes('テスラとスペースXの統合が消えても、SPCXの+5.4%は交渉の終わりを安心材料と読んだ動きです。私は両社の資金の流れを別々に見ます。',FACTS_TSLA);
 for(const c of ['source-name','number','contrast-foreign','private-person','price-level'])assert.ok(!ok.includes(c),`${c}: ${ok.join()}`);
});

// ---- The 06:30 final pick (12/10 replay with a model that prefers other stories). ----
const Q=SUMMARY_QUESTION.ja;
const NOW=new Date('2026-12-09T21:30:00Z'),SESSION='2026-12-09',PREV='2026-12-08';
const moves={[SESSION]:{ndx:{changePercent:0.6},nas100:{previousDate:PREV,changePercent:1.1,typicalPercent:0.9,up:70,down:30,total:100},sox:{previousDate:PREV,changePercent:3.2,typicalPercent:2,up:35,down:5,total:40},fear:{level:20,previousLevel:22},
 stocks:{NVDA:{previousDate:PREV,changePercent:1.1,typicalPercent:2.4},MRVL:{previousDate:PREV,changePercent:1.5,typicalPercent:3}}}};
const BODY='The report gave the details of what happened, named the companies and officials involved, and described how investors reacted during Wednesday\'s session. ';
const row=(title,publishedAt,{tickers=[],publisher='CNBC',text=null}={})=>({title,bodyEn:text??`${title}. ${BODY.repeat(8)}`,url:`https://news.example/${encodeURIComponent(title).slice(0,70)}`,publishedAt,publisher,tickers,lane:tickers.length?'company':'market',sentiment:'positive'});
const FOMC={id:'fomc-2026-12-09',titleJa:'FOMC 政策金利（12月会合）',titleEn:'FOMC rate decision (December 2026)',sourceName:'FRB',releasedAt:'2026-12-09T19:00:00Z',
 resultJa:'政策金利を0.25ポイント引き上げ（3.75〜4.00%）',resultEn:'Policy rate raised: target range 3.75% to 4.00%',detailJa:'FRBの声明文から取得。',detailEn:'x',
 sourceUrl:'https://www.federalreserve.gov/newsevents/pressreleases/monetary20261209a.htm',sources:[{publisher:'Federal Reserve',title:'Federal Reserve issues FOMC statement',url:'https://www.federalreserve.gov/newsevents/pressreleases/monetary20261209a.htm'}],verifiedOn:'2026-12-09'};
const feedOf=items=>({ok:true,enabled:false,items:[],officialUpdates:[],eventResults:[FOMC],reportUpdates:items,reportCoverage:{configured:true,marketLane:true}});
const FED_POST=row('Fed raises rates by a quarter point, signals two more hikes in 2027','2026-12-09T19:12:00.000Z',{publisher:'Reuters',text:'The Federal Reserve raised its benchmark rate by a quarter point on Wednesday and signaled two more rate hikes in 2027. '+BODY.repeat(8)});
const AVGO=row('Broadcom reports fiscal fourth-quarter results','2026-12-09T21:12:00.000Z',{tickers:['AVGO']});
const NVDA=row('Nvidia files 10-Q on time; Jensen Huang base salary set at $1','2026-12-09T20:40:00.000Z',{publisher:'Reuters',tickers:['NVDA']});
const MRVL=row('Marvell and Intel rise on earnings hopes','2026-12-09T17:40:00.000Z',{tickers:['MRVL']});
const WARSH=row('Warsh says inflation is too high','2026-12-09T20:10:00.000Z');
const JA=[[/^Fed raises/,'FRB、利上げを決定','FRBは政策金利を引き上げました。'],[/^Broadcom/,'ブロードコム、第4四半期決算を発表','ブロードコムは第4四半期決算を発表しました。'],
 [/^Nvidia files/,'エヌビディア、10-Qを期限内に提出','エヌビディアは四半期報告書を期限内に提出し、ジェンセン・フアンCEOの基本給を1ドルとしました。'],
 [/^Marvell/,'マーベルとインテル、業績期待で上昇','マーベルとインテルの株が業績への期待で上がりました。'],[/^Warsh/,'ウォーシュ氏、インフレは高すぎる','ウォーシュ氏はインフレが高すぎると述べました。']];
const summarize=async c=>{const [,title,content]=JA.find(([re])=>re.test(c.title))??[null,'米国株、上昇','米国株が上がりました。'];
 return parseRiskArticle({id:c.id,url:c.url,publishedAt:c.publishedAt,market:c.market,stars:null,quoteId:null,ja:{title,source:c.publisher??'CNBC',content:`${content}\n${Q}`,date:'2026年12月10日'},en:{title:c.title,source:'CNBC',content:`Reported.\n${SUMMARY_QUESTION.en}`,date:'December 9, 2026'}});};
const causal=async({stories})=>({by:'ai',verdicts:stories.map((s,i)=>({key:`s${i+1}`,causal:!/^(?:Broadcom|Nvidia files)/.test(s.title),adjust:0,movedIndex:false,rehash:false,eventDate:'',reason:{ja:'まとめ記事が理由に挙げています',en:'x'}}))});
const FOMC_LINE='サプライズは上げたこと自体ではありませんでした。私が重く見るのは2027年も2回という見通しで高い金利の時期が長引く点です。';
/** A fake gpt-5.4 that prefers the Fed speaker and Marvell to Broadcom and Nvidia. */
function preferOthers(){
 const calls=[];
 const call=async args=>{calls.push(args);const input=JSON.parse(args.input);
  if(args.name==='resolute_shock_pick'){const key=re=>input.candidates.find(c=>re.test(c.headlineEn))?.key;
   return {picks:[{key:key(/^FOMC|^Fed raises|Policy rate/),kind:'policy-change',title:'FRBが利上げ'},{key:key(/^Warsh/),kind:'other',title:'ウォーシュ氏、インフレは高すぎる'},{key:key(/^Marvell/),kind:'company-event',title:'マーベルとインテル、業績期待で上昇'}].filter(p=>p.key)};}
  if(args.name==='resolute_shock_lines')return {lines:input.stories.map(s=>({key:s.key,ja:/FOMC/.test(s.title)?FOMC_LINE:/ブロードコム/.test(s.title)?STUB_LINES.scale('ブロードコム'):/エヌビディア/.test(s.title)?STUB_LINES.who('エヌビディア'):/ウォーシュ/.test(s.title)?STUB_LINES.next('ウォーシュ'):STUB_LINES.past('マーベル')}))};
  throw Error('UNEXPECTED');};
 return {calls,call};
}
const mini=async args=>{const input=JSON.parse(args.input);if(args.name==='resolute_shock_lines_en')return {en:input.lines.map((_,i)=>`English line ${i+1}.`)};
 if(args.name==='resolute_rizel_redo'){const l=await stubDraft({article:{ja:{title:input.title,content:input.summary},en:{title:input.titleEn}},pattern:input.pattern?{key:input.pattern.name}:null});return {ja:l.ja,en:'x'};}
 throw Error('UNEXPECTED');};

test('12/10 at 06:30 (data first): FOMC ★4 leads, the cause of SOX +3.2% is item 1 or 2 with the move in its headline, Broadcom\'s results are in, three items',async()=>{
 const s=preferOthers();
 const b=await buildRedoPlan({feed:feedOf([FED_POST,AVGO,NVDA,MRVL,WARSH]),now:NOW,moves,judge:causal,summarize,draft:stubDraft,strong:true,strongCall:s.call,miniCall:mini,log:()=>{},translate:async({titles})=>titles.map(()=>null)});
 const got=b.planned.map(p=>({p,c:b.candidates.find(c=>c.id===p.id)}));
 assert.equal(got.length,3,'always three items');
 assert.equal(got[0].p.macro,'fomc');assert.equal(got[0].p.stars,4,'SOX +3.2% alone never makes the FOMC ★5');
 const titles=got.map(x=>x.c.source.title);
 assert.ok(titles.some(t=>/^Broadcom/.test(t)),titles.join(' | '));
 assert.ok(got.slice(0,2).some(x=>x.c.ja.title.startsWith('SOX +3.2%\u3000')),got.map(x=>x.c.ja.title).join(' | '));
 assert.equal(got.find(x=>/^Broadcom/.test(x.c.source.title)).p.unmeasured,true,'results after the close are published without numbers');
 assert.ok(got.every(x=>x.p.rizel?.ja),'every story has its line');
 const df=b.diagnostics.dataFirst;assert.ok(df.numbers.some(l=>/^SOX/.test(l)));assert.ok(df.movers.some(m=>/^SOX \+3\.2%/.test(m)));
});

test('an English-only story is translated (gpt-5.4-mini headline) instead of being withheld as not-japanese',async()=>{
 const EN=row('Nvidia, OpenAI and the anatomy of a market panic','2026-12-09T18:00:00.000Z',{tickers:['NVDA']});
 const sum=async c=>/anatomy/.test(c.title)?null:summarize(c);
 const b=await buildRedoPlan({feed:feedOf([FED_POST,EN]),now:NOW,moves,judge:causal,summarize:sum,draft:stubDraft,log:()=>{},translate:async({titles})=>titles.map(t=>/anatomy/.test(t)?'エヌビディアとOpenAI、相場急落の構図':null)});
 const c=b.candidates.find(k=>/anatomy/.test(k.source.title));
 assert.ok(c,'listed');assert.equal(c.withheld??null,null);assert.equal(c.ja.title,'エヌビディアとOpenAI、相場急落の構図');
});

test('the backtest runs the 06:30 final path (strong) and logs RIZEL_SHOCK_AI_USAGE per day and in total',async()=>{
 const logs=[],seen=[];
 const build=async o=>{seen.push(o.strong);return {planned:[],candidates:[],diagnostics:{judged:0,causal:0,cause:'ai'}};};
 await runRedoBacktest({days:['2026-12-09','2026-12-10'],readFeed:async()=>({items:[]}),readMoves:async()=>({}),budgetPool:null,build,log:l=>logs.push(JSON.parse(l))});
 assert.deepEqual(seen,[true,true]);
 const usage=logs.filter(l=>l.event==='RIZEL_SHOCK_AI_USAGE');
 assert.deepEqual(usage.map(u=>u.mode),['backtest','backtest','backtest-total']);
 assert.equal(usage[2].days,2);
});

// ---- Data first: a SOX ±2% day (12/2-like) and a Sunday edition. ----
const plainStrong=()=>{const calls=[];return {calls,call:async args=>{calls.push(args);const input=JSON.parse(args.input);
 if(args.name==='resolute_shock_pick')return {picks:input.candidates.slice(0,3).map(c=>({key:c.key,kind:'other',title:''}))};
 if(args.name==='resolute_shock_lines'){const kinds=['surprise','next','who'];return {lines:input.stories.map((s,i)=>({key:s.key,ja:STUB_LINES[kinds[i%3]](s.mustName?.[0]??'この件')}))};}
 throw Error('UNEXPECTED');}};};
const JA2={'Nvidia shares jump as AI chip orders surge':'エヌビディア、AI半導体の受注急増で株価上昇','Microsoft signs cloud deal with OpenAI':'マイクロソフト、OpenAIとクラウド契約','Amazon opens new AI data center':'アマゾン、新しいAIデータセンターを開設',
 'Anthropic CEO Amodei backs conditional global AI pause':'アンソロピックCEO、AI停止を支持','Apple unveils new AI chip for iPhone':'アップル、iPhone向け新AIチップを発表'};
const summarizeAny=async c=>parseRiskArticle({id:c.id,url:c.url,publishedAt:c.publishedAt,market:c.market,stars:null,quoteId:null,ja:{title:JA2[c.title]??'米国株の話題',source:c.publisher??'CNBC',content:`${JA2[c.title]??'米国株の話題'}と報じられました。\n${Q}`,date:'2026年12月2日'},
 en:{title:c.title,source:'CNBC',content:`Reported.\n${SUMMARY_QUESTION.en}`,date:'December 1, 2026'}});
const plainFeed=items=>({ok:true,enabled:false,items:[],officialUpdates:[],eventResults:[],reportUpdates:items,reportCoverage:{configured:true,marketLane:true}});
test('a SOX +5.1% day (data first): the cause the market wrap names leads with the move in its headline; three items',async()=>{
 const NOW2=new Date('2026-12-01T21:30:00Z'),S2='2026-12-01',P2='2026-11-30';
 const mv={[S2]:{ndx:{changePercent:1.8},nas100:{previousDate:P2,changePercent:1.9,typicalPercent:0.9,up:80,down:20,total:100},sox:{previousDate:P2,changePercent:5.1,typicalPercent:2,up:38,down:2,total:40},fear:{level:18,previousLevel:20},
  stocks:{NVDA:{previousDate:P2,changePercent:6.2,typicalPercent:2.4},MSFT:{previousDate:P2,changePercent:1.2,typicalPercent:1.5},AMZN:{previousDate:P2,changePercent:0.8,typicalPercent:1.5}}}};
 const items=[row('Nvidia shares jump as AI chip orders surge','2026-12-01T16:00:00.000Z',{tickers:['NVDA']}),row('Microsoft signs cloud deal with OpenAI','2026-12-01T15:00:00.000Z',{tickers:['MSFT']}),row('Amazon opens new AI data center','2026-12-01T14:00:00.000Z',{tickers:['AMZN']}),row('Amazon sales jump on Black Friday demand','2026-12-01T13:00:00.000Z',{tickers:['AMZN']})];
 const wrap={title:'Stock market today: chip stocks rally as Nvidia leads gains',url:'https://news.example/wrap',publishedAt:'2026-12-01T21:05:00.000Z',publisher:'CNBC',text:'Semiconductor shares surged after Nvidia said AI chip orders were surging.'};
 const judge=async({stories})=>({by:'ai',verdicts:stories.map((s,i)=>({key:`s${i+1}`,causal:/Nvidia/.test(s.title),adjust:0,movedIndex:false,rehash:false,eventDate:'',reason:{ja:'まとめ記事が理由に挙げています',en:'x'}}))});
 const s=plainStrong();
 const b=await buildRedoPlan({feed:plainFeed(items),extra:{stories:[],wraps:[wrap]},now:NOW2,moves:mv,judge,summarize:summarizeAny,draft:stubDraft,strong:true,strongCall:s.call,miniCall:mini,log:()=>{},translate:async({titles})=>titles.map(()=>null)});
 const got=b.planned.map(p=>b.candidates.find(c=>c.id===p.id));
 assert.equal(got.length,3,got.map(c=>c.ja.title).join(' | '));
 assert.ok(got.slice(0,2).some(c=>c.ja.title.startsWith('SOX +5.1%　')&&/Nvidia/.test(c.source.title)),got.map(c=>c.ja.title).join(' | '));
 assert.ok(!got.some(c=>/TP(?:大型株|半導体)/.test(c.ja.title)));
 // No report in the window, no earnings mover (backtest of 0c59aa4: 「AMZN 決算 +1.5%」 for an India Kindle story); a move under the
 // threshold is no mover at all; each mover once.
 const mv1=b.diagnostics.dataFirst.movers;assert.ok(!mv1.some(m=>/決算/.test(m)),mv1.join());assert.ok(!mv1.some(m=>/^(?:AMZN|MSFT)/.test(m)),mv1.join());assert.equal(new Set(mv1).size,mv1.length);
 assert.ok(b.diagnostics.dataFirst.confirmCalls>=1,'the cause confirmation runs');
});
test('a Sunday edition (data first): the weekend\'s big news and next week\'s schedule, ★3 at most, always three items',async()=>{
 // Monday JST 12/7 06:30: the second edition on Friday's session (12/6 JST, the first, is still Friday's edition).
 const NOW3=new Date('2026-12-06T21:30:00Z'),S3='2026-12-04';
 const mv={[S3]:{nas100:{previousDate:'2026-12-03',changePercent:-1.9,typicalPercent:0.9,up:20,down:80,total:100},sox:{previousDate:'2026-12-03',changePercent:-6.5,typicalPercent:2,up:2,down:38,total:40}}};
 const items=[row('Anthropic CEO Amodei backs conditional global AI pause','2026-12-06T15:00:00.000Z',{text:'Anthropic CEO Amodei backs conditional global AI pause. '+'The report gave the details of what happened and named the companies and officials involved. '.repeat(8)}),row('Apple unveils new AI chip for iPhone','2026-12-06T12:00:00.000Z',{tickers:['AAPL'],text:'Apple unveils new AI chip for iPhone. '+'The report gave the details of what happened and named the companies and officials involved. '.repeat(8)})];
 const judge=async({stories})=>({by:'ai',verdicts:stories.map((s,i)=>({key:`s${i+1}`,causal:false,adjust:0,movedIndex:false,rehash:false,eventDate:'',reason:{ja:'週末のニュースです',en:'x'}}))});
 const s=plainStrong();
 const b=await buildRedoPlan({feed:plainFeed(items),now:NOW3,moves:mv,judge,summarize:summarizeAny,draft:stubDraft,strong:true,strongCall:s.call,miniCall:mini,log:()=>{},translate:async({titles})=>titles.map(()=>null)});
 assert.equal(b.diagnostics.dataFirst.weekend,true);
 const sat=await buildRedoPlan({feed:plainFeed(items),now:new Date('2026-12-05T21:30:00Z'),moves:mv,judge,summarize:summarizeAny,draft:stubDraft,strong:true,strongCall:plainStrong().call,miniCall:mini,log:()=>{},translate:async({titles})=>titles.map(()=>null)});
 assert.equal(sat.diagnostics.dataFirst.weekend,false,'the first edition after the session\'s own is still that session\'s edition');
 assert.equal(b.planned.length,3,JSON.stringify(b.diagnostics.dataFirst));
 assert.ok(b.planned.every(p=>p.stars<=3&&p.unmeasured===true),JSON.stringify(b.planned.map(p=>[p.stars,p.unmeasured])));
 const got=b.planned.map(p=>b.candidates.find(c=>c.id===p.id));
 assert.ok(got.some(c=>/来週の相場に効く予定/.test(c.suggested.reason.ja)),got.map(c=>c.suggested.reason.ja).join(' | '));
 assert.ok(got.some(c=>/Anthropic/.test(c.source.title)),'the weekend\'s big news');
});

// ---- Production backtest of cee6929 (12/1): the gpt-5.4 cause call ran out of time, 34 mini line drafts in one day. ----
test('the gpt-5.4 cause judgement asks batches of 6 at the same time, and does not retry after a timeout',async()=>{
 const {judgeCauses,CAUSE_STRONG_BATCH}=await import('../services/resolute-api/shock-redo.mjs');
 assert.equal(CAUSE_STRONG_BATCH,6);
 const stories=Array.from({length:12},(_,i)=>({id:`x${i}`,title:`Nvidia shares jump ${i}`,publisher:'CNBC',body:'Body. '.repeat(50),publishedAt:'2026-11-30T15:00:00Z',market:{index:'nas100',session:'2026-11-30',reading:null}}));
 let open=0,peak=0;const calls=[];
 const call=async args=>{calls.push(args);open++;peak=Math.max(peak,open);await new Promise(r=>setTimeout(r,20));open--;const input=JSON.parse(args.input);return {stories:input.stories.map(s=>({key:s.key,causal:false,adjust:0,movedIndex:false,rehash:false,eventDate:'',reasonJa:'理由はありません',reasonEn:'none'}))};};
 const r=await judgeCauses({day:'2026-12-01',stories,wraps:[],budgetPool:null,now:new Date('2026-12-01T00:00:00Z'),call,model:'gpt-5.4',reasoning:'medium'});
 assert.equal(calls.length,2);assert.equal(peak,2,'both batches at once');assert.equal(r.verdicts.length,12);assert.deepEqual(r.verdicts.map(v=>v.key),stories.map((_,i)=>`s${i+1}`));
 assert.ok(calls.every(c=>c.model==='gpt-5.4'&&c.reasoning==='medium'&&c.temperature===undefined));
 const slow=[];const timeout=async args=>{slow.push(args);const e=Error('x');e.name='TimeoutError';throw e;};
 const t=await judgeCauses({day:'2026-12-01',stories:stories.slice(0,6),wraps:[],budgetPool:null,now:new Date('2026-12-01T00:00:00Z'),call:timeout,model:'gpt-5.4',reasoning:'medium'});
 assert.equal(slow.length,1,'no second attempt after a timeout');assert.deepEqual(t.failures,['timeout']);
});
test('the 06:30 version\'s gpt-5.4-mini line drafts are capped per run, and every dropped item is logged with its reason',async()=>{
 const {REDO_FINAL_MINI_LINE_CALLS}=await import('../services/resolute-api/shock-redo.mjs');
 const logs=[];let redo=0;
 const badMini=async args=>{if(args.name==='resolute_rizel_redo'){redo++;return {ja:'持ち株の比重を一度点検しておくのが良い一日だと私は考えています。今日は静かに過ごします。',en:'x'};}if(args.name==='resolute_shock_lines_en'){const input=JSON.parse(args.input);return {en:input.lines.map(()=>'x')};}throw Error('UNEXPECTED');};
 const down=async()=>{throw Error('MODEL_UNAVAILABLE');};
 await buildRedoPlan({feed:feedOf([FED_POST,AVGO,NVDA,MRVL,WARSH]),now:NOW,moves,judge:causal,summarize,draft:stubDraft,strong:true,strongCall:down,miniCall:badMini,log:l=>logs.push(JSON.parse(l)),translate:async({titles})=>titles.map(()=>null)});
 assert.ok(redo<=REDO_FINAL_MINI_LINE_CALLS,`${redo} mini line calls`);
 const dropped=logs.filter(l=>l.event==='RIZEL_SHOCK_ITEM_DROPPED');
 assert.ok(dropped.length>=1&&dropped.every(l=>l.stage&&Array.isArray(l.codes)&&l.codes.length),JSON.stringify(dropped));
});
test('a single backtest day can be chosen (RESOLUTE_SHOCK_REDO_BACKTEST_DAYS=2026-12-04)',async()=>{
 const {backtestDays}=await import('../services/resolute-api/shock-redo.mjs');
 assert.deepEqual(backtestDays('2026-12-04'),['2026-12-04']);
});

// ---- Owner's diagnosis pack (shock-diagnosis-1210). ----
test('§1 results only when the earnings calendar has the report on the session (or after the previous close)',async()=>{
 const {reportsOnSession}=await import('../services/resolute-api/shock-redo.mjs');
 assert.equal(reportsOnSession('AVGO','2026-12-09'),true,'Broadcom reported on 12/9 after the close');
 assert.equal(reportsOnSession('MU','2026-12-07'),false,'Micron reports on 12/17');
 assert.equal(reportsOnSession('AMZN','2026-12-01'),false);
});
test('§2 a gpt-5.4 response larger than 50,000 bytes is read (it failed as INVALID_INPUT), the output still bounded by its tokens',async()=>{
 const {RESPONSE_MAX_BYTES}=await import('../services/resolute-api/risk-job.mjs');
 const {STRONG_LINES_MAX_TOKENS,STRONG_REASONING}=await import('../services/resolute-api/shock-redo.mjs');
 assert.ok(RESPONSE_MAX_BYTES>=200000);assert.equal(STRONG_REASONING,'low');assert.ok(STRONG_LINES_MAX_TOKENS<=3000);
});
test('§3 once the budget refuses a call, the run makes no more AI calls; at most 6 line redrafts in a run',async()=>{
 const {callJsonModel,resetAiStop,aiStopState}=await import('../services/resolute-api/risk-job.mjs');
 const {REDO_RUN_REDRAFTS}=await import('../services/resolute-api/shock-redo.mjs');
 assert.equal(REDO_RUN_REDRAFTS,6);
 const env={k:process.env.RESOLUTE_OPENAI_API_KEY,l:process.env.RESOLUTE_AI_MONTHLY_LIMIT_USD};process.env.RESOLUTE_OPENAI_API_KEY='test-key-not-real';process.env.RESOLUTE_AI_MONTHLY_LIMIT_USD='5';
 let fetched=0;const fetcher=async()=>{fetched++;return new Response('{}',{status:200});};
 const full={query:async()=>({rows:[]})};
 try{
  resetAiStop();
  await assert.rejects(callJsonModel({input:'x',instructions:'y',name:'n',schema:{type:'object'},pool:full,now:new Date('2026-12-10T00:00:00Z'),fetcher}),/BUDGET_LIMIT/);
  assert.equal(aiStopState(),true);
  await assert.rejects(callJsonModel({input:'x',instructions:'y',name:'n',schema:{type:'object'},pool:{query:async()=>{throw Error('not reached');}},now:new Date('2026-12-10T00:00:00Z'),fetcher}),/BUDGET_LIMIT/);
  assert.equal(fetched,0,'no request after the refusal');
 }finally{resetAiStop();for(const [k,v] of [['RESOLUTE_OPENAI_API_KEY',env.k],['RESOLUTE_AI_MONTHLY_LIMIT_USD',env.l]])if(v===undefined)delete process.env[k];else process.env[k]=v;}
 // A run where every mini line breaks the rules: the redrafts (second calls) stay within the run's 6.
 let redo=0,firsts=0;const seen=new Set();
 const badMini=async args=>{if(args.name==='resolute_rizel_redo'){const input=JSON.parse(args.input);if(input.previous)redo++;else firsts++;return {ja:'持ち株の比重を一度点検しておくのが良い一日だと私は考えています。今日は静かに過ごします。',en:'x'};}if(args.name==='resolute_shock_lines_en'){const input=JSON.parse(args.input);return {en:input.lines.map(()=>'x')};}throw Error('UNEXPECTED');};
 await buildRedoPlan({feed:feedOf([FED_POST,AVGO,NVDA,MRVL,WARSH]),now:NOW,moves,judge:causal,summarize,draft:stubDraft,strong:true,strongCall:async()=>{throw Error('MODEL_UNAVAILABLE');},miniCall:badMini,log:()=>{},translate:async({titles})=>titles.map(()=>null)});
 assert.ok(redo<=REDO_RUN_REDRAFTS,`${redo} redrafts`);void seen;void firsts;
});

// ---- 12/3 single-day test of eabc537: two items, seven fill items dropped for their lines. ----
test('always three: with gpt-5.4 down and every mini line broken, the stories keep a safe line built from their own facts',async()=>{
 const {safeLine,HARD_LINE_CODES}=await import('../services/resolute-api/shock-redo.mjs');
 const facts={title:'アプライド・マテリアルズが5%安',summary:'半導体株の下落でアプライド・マテリアルズが下げました。',titleEn:'Applied Materials drops 5% as chip stocks retreat',measured:['AMAT　終値 −4.2%　一番下げた時 −5.6%']};
 const l=safeLine(facts,[]);assert.ok(l);assert.ok(!redoLineIssues(l,facts).some(c=>HARD_LINE_CODES.includes(c)),redoLineIssues(l,facts).join());
 const badMini=async args=>{if(args.name==='resolute_rizel_redo')return {ja:'持ち株の比重を一度点検しておくのが良い一日だと私は考えています。今日は静かに過ごします。',en:'x'};if(args.name==='resolute_shock_lines_en'){const input=JSON.parse(args.input);return {en:input.lines.map(()=>'x')};}throw Error('UNEXPECTED');};
 const b=await buildRedoPlan({feed:feedOf([FED_POST,AVGO,NVDA,MRVL,WARSH]),now:NOW,moves,judge:causal,summarize,draft:stubDraft,strong:true,strongCall:async()=>{throw Error('MODEL_UNAVAILABLE');},miniCall:badMini,log:()=>{},translate:async({titles})=>titles.map(()=>null)});
 assert.equal(b.planned.length,3,'never fewer than three for want of a line');
 assert.ok(b.planned.every(p=>p.rizel?.ja&&!/比重/.test(p.rizel.ja)));
});
