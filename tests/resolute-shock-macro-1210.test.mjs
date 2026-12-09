import test from 'node:test';
import assert from 'node:assert/strict';
import {SUMMARY_QUESTION,parseRiskArticle} from '../lib/resolute/risk.ts';
import {redoLineIssues,redoTitleIssues,nearRepeat,titleCopy} from '../lib/resolute/shock-redo.ts';
import {macroEvents,macroTitle,macroContent,policyGuidance,macroResultsFromFeed,isPreviewHeadline,isTeaserTitle,macroMinStars,parsePolicy} from '../lib/resolute/shock-macro.ts';
import {notNewsKind,concreteCompanyEvent} from '../lib/resolute/shock-news-kind.ts';
import {buildRedoPlan,editionGuard,storyKind,FALLBACK_LINES_REMOVED} from '../services/resolute-api/shock-redo.mjs';
import * as redo from '../services/resolute-api/shock-redo.mjs';
import {stubDraft} from './fixtures/rizel-line-stub.mjs';

// Owner, Dec 10 (the 12/10 edition, run 2026-12-09 21:06 UTC): the FOMC raised rates, but the edition carried a Reuters preview
// 「米連邦準備制度が利上げ方針を発表へ、政策見通し更新」 (★3), a Barron's teaser 「FRB、Nvidia、Micron？株式市場は一波乱の様相」 (★4) and a
// Seeking Alpha thesis 「マイクロン、決算急減を織り込む市場」 (★4), with one safe RIZEL line twice.
//  A. a major event of the window is always in the edition, with the actual result and a factual headline;
//  B. a central-bank policy change is ★4 at least; a single-company story without a concrete event is ★3 at most;
//  C. never two stories about one company; never two alike lines; no line copies the headline or names a news outlet;
//  D. headlines state facts, never a teaser or a question.
const Q=SUMMARY_QUESTION.ja;
const NOW=new Date('2026-12-09T21:06:00Z'),SESSION='2026-12-09',PREV='2026-12-08';
const moves={[SESSION]:{nas100:{previousDate:PREV,changePercent:-1.4,typicalPercent:0.9,up:20,down:80,total:100},sox:{previousDate:PREV,changePercent:-1.5,typicalPercent:2,up:10,down:30,total:40},fear:{level:30,previousLevel:28},
 stocks:{MU:{previousDate:PREV,changePercent:-11.2,typicalPercent:2.8},NVDA:{previousDate:PREV,changePercent:-1.1,typicalPercent:2.4}}}};
const body=t=>`${t}. The report gave the details of what happened, named the companies and officials involved, and described how investors reacted during Wednesday's session.`;
const row=(title,publishedAt,{tickers=[],publisher='CNBC',text=null}={})=>({title,bodyEn:text??body(title),url:`https://news.example/${encodeURIComponent(title).slice(0,70)}`,publishedAt,publisher,tickers,lane:tickers.length?'company':'market',sentiment:'negative'});
const FOMC={id:'fomc-2026-12-09',titleJa:'FOMC 政策金利（12月会合）',titleEn:'FOMC rate decision (December 2026)',sourceName:'FRB',releasedAt:'2026-12-09T19:00:00Z',
 resultJa:'政策金利を0.25ポイント引き上げ（3.75〜4.00%）',resultEn:'Policy rate raised: target range 3.75% to 4.00%',
 detailJa:'FRBの声明文から、フェデラルファンド金利の誘導目標レンジを取得。賛成10・反対2の採決でした。市場予想との比較は含みません。',detailEn:'Target range from the Fed statement. The vote was 10 to 2.',
 sourceUrl:'https://www.federalreserve.gov/newsevents/pressreleases/monetary20261209a.htm',sources:[{publisher:'Federal Reserve',title:'Federal Reserve issues FOMC statement',url:'https://www.federalreserve.gov/newsevents/pressreleases/monetary20261209a.htm'}],verifiedOn:'2026-12-09'};
const feedOf=(items,eventResults=[FOMC])=>({ok:true,enabled:false,items:[],officialUpdates:[],eventResults,reportUpdates:items,reportCoverage:{configured:true,marketLane:true}});
// Today's three stories, and what came after the decision.
const PREVIEW=row('Fed set to announce rate hike, update policy outlook','2026-12-09T11:04:00.000Z',{publisher:'Reuters'});
const BARRONS=row('The Fed, Nvidia, Micron? Stock Market Looks Set for a Bumpy Ride','2026-12-09T12:44:00.000Z',{publisher:"Barron's",tickers:['NVDA','MU']});
const MU_SA=row('Micron: The Market Is Pricing In An Earnings Collapse','2026-12-09T18:34:00.000Z',{publisher:'Seeking Alpha',tickers:['MU']});
const FED_POST=row('Fed raises rates by a quarter point, signals two more hikes in 2027','2026-12-09T19:12:00.000Z',{publisher:'Reuters',
 text:'The Federal Reserve raised its benchmark rate by a quarter point to a range of 3.75% to 4.00% on Wednesday and signaled two more rate hikes in 2027, according to its projections. Two officials dissented. Stocks fell after the decision as Treasury yields rose.'});
// The owner's reference for 12/10 (moomoo 【朝イチ報】: 「FRB利上げ継続示唆　エヌビディアは10-Qを無事提出、ファンCEOの基本給1ドルに　ブロードコム、決算受け時間外で小幅高」).
const AVGO=row('Broadcom shares rise 2.4% after hours following fiscal fourth-quarter results','2026-12-09T21:04:00.000Z',{publisher:'CNBC',tickers:['AVGO'],
 text:'Broadcom reported fiscal fourth-quarter results after the bell on Wednesday, with revenue above estimates and a raised dividend. Shares rose 2.4% after hours.'});
const NVDA=row('Nvidia files 10-Q on time; Jensen Huang base salary set at $1','2026-12-09T20:40:00.000Z',{publisher:'Reuters',tickers:['NVDA']});
const MU1=row('Micron stock plunges as investors fret over memory demand','2026-12-09T17:20:00.000Z',{tickers:['MU']});
const MU2=row('Micron shares plunge after memory chip prices fall','2026-12-09T18:00:00.000Z',{tickers:['MU']});
const JA=[[/^Fed raises/,'FRB、利上げを決定','FRBは政策金利を引き上げ、来年も利上げを続ける見通しを示しました。'],[/^Fed set/,'米連邦準備制度が利上げ方針を発表へ、政策見通し更新','FRBが利上げを発表する見通しです。'],
 [/^The Fed, Nvidia/,'FRB、Nvidia、Micron？株式市場は一波乱の様相','FRBの会合とNvidia、Micronの話題で相場が揺れそうです。'],[/^Micron:/,'マイクロン、決算急減を織り込む市場','市場はマイクロンの決算の落ち込みを織り込んでいるとの分析です。'],
 [/^Broadcom/,'ブロードコム、決算受け時間外で2.4%高','ブロードコムは第4四半期決算を発表し、売上高が予想を上回りました。株価は時間外取引で2.4%上がりました。'],
 [/^Nvidia files/,'エヌビディア、10-Qを期限内に提出','エヌビディアは四半期報告書（10-Q）を期限内に提出し、ジェンセン・フアンCEOの基本給を1ドルとしました。'],
 [/^Micron stock/,'マイクロン、メモリー需要の懸念で急落','メモリー需要への懸念から、マイクロンの株価が大きく下がりました。'],[/^Micron shares/,'マイクロン、メモリー価格の下落で急落','メモリー価格の下落を受けて、マイクロンの株価が大きく下がりました。']];
const summarize=async c=>{const [,title,content]=JA.find(([re])=>re.test(c.title))??[null,'米国株、下落','米国株が下落しました。'];
 return parseRiskArticle({id:c.id,url:c.url,publishedAt:c.publishedAt,market:c.market,stars:null,quoteId:null,ja:{title,source:c.publisher??'CNBC',content:`${content}\n${Q}`,date:'2026年12月10日'},
  en:{title:c.title,source:'CNBC',content:`Reported.\n${SUMMARY_QUESTION.en}`,date:'December 9, 2026'}});};
// Lines that keep every rule (Dec 10 §7): 60–100 characters, a fact of the story, said plainly.
const GOOD={fomc:'サプライズは上げたこと自体ではありませんでした。私が重く見るのは2027年も2回という見通しで高い金利の時期が長引く点です。',
 mu:'景気の波を一番強く受けるのが半導体の中でも記憶装置の分野です。マイクロンが大きく売られたのはその弱さが表に出たからだと私は見ています。'};
const goodDraft=async({article})=>({ja:/FOMC|利上げ/.test(article.ja.title)?GOOD.fomc:GOOD.mu,en:'x',by:'ai'});
// Today's failure: the same text for every story. The second story never gets it: its line is drafted again, then the story is left out.
const SAME='相場全体より関わる業種で受け止めたい話です。マイクロンに関わる業種の比重が大きい人は偏りを点検しておきます。';
const sameDraft=async()=>({ja:SAME,en:'x',by:'ai'});
const noDraft=goodDraft;
const causal=async({stories})=>({by:'ai',verdicts:stories.map((s,i)=>({key:`s${i+1}`,causal:true,adjust:0,movedIndex:false,rehash:false,eventDate:'',reason:{ja:'まとめ記事が理由に挙げています',en:'x'}}))});
const retitle=async({title})=>({title,by:'kept'});
const plan=(items,{eventResults,draft=noDraft,log=()=>{}}={})=>buildRedoPlan({feed:feedOf(items,eventResults),now:NOW,moves,judge:causal,summarize,draft,retitle,log,translate:async({titles})=>titles.map(()=>null)});
const plannedOf=b=>b.planned.map(p=>({p,c:b.candidates.find(c=>c.id===p.id)}));

test('12/10 replay: the FOMC hike is in the edition with a factual headline and ★4; the preview and the teaser are not',async()=>{
 const logs=[];
 const b=await plan([PREVIEW,BARRONS,MU_SA,FED_POST,MU1,MU2],{log:l=>logs.push(JSON.parse(l))});
 const got=plannedOf(b);
 const fomc=got.find(x=>x.p.macro==='fomc');
 assert.ok(fomc,JSON.stringify(got.map(x=>x.c.ja.title)));
 assert.equal(fomc.c.ja.title,'FOMCで0.25%利上げ。2027年も2回の利上げ見通し');
 assert.equal(fomc.p.stars,4,`★${fomc.p.stars}`);
 assert.equal(got[0].p.macro,'fomc','the major event leads the edition');
 const titles=got.map(x=>x.c.source.title);
 assert.ok(!titles.includes(PREVIEW.title),'the pre-decision preview is dropped once the result exists');
 assert.ok(!titles.includes(BARRONS.title),'the teaser is never published');
 assert.ok(!titles.includes(MU_SA.title),'a thesis about what the market prices in is not news');
 for(const x of got)assert.ok(!isTeaserTitle(x.c.ja.title),x.c.ja.title);
 assert.ok(b.diagnostics.macro.covered.length>=1);
 assert.ok(logs.some(l=>l.event==='RIZEL_SHOCK_MACRO'&&l.state==='planned'&&l.kind==='fomc'));
});

test('12/10 replay: Micron twice → one Micron story; the lines of the edition are all different and never copy a headline',async()=>{
 const b=await plan([PREVIEW,BARRONS,MU_SA,FED_POST,MU1,MU2]);
 const got=plannedOf(b);
 assert.equal(got.filter(x=>x.c.source.tickers.includes('MU')||/Micron/.test(x.c.source.title)).length,1,got.map(x=>x.c.source.title).join(' | '));
 const lines=got.map(x=>x.p.rizel.ja);
 assert.equal(new Set(lines).size,lines.length,lines.join('\n'));
 for(let i=0;i<lines.length;i++){
  assert.ok(!nearRepeat(lines[i],lines.filter((_,j)=>j!==i)),lines.join('\n'));
  assert.ok(!/Reuters|ロイター|Barron|Seeking Alpha/.test(lines[i]),lines[i]);
  assert.ok(!titleCopy(lines[i],{title:got[i].c.ja.title,titleEn:got[i].c.source.title}),lines[i]);
 }
});

test('without an article after the decision, the edition reports the stored result itself (the Fed statement as the source)',async()=>{
 const vote=async({article})=>({ja:/FOMC/.test(article.ja.title)?'サプライズは上げたこと自体ではありませんでした。賛成10・反対2という票の割れ方に私は次の会合までの強い迷いを見ています。':GOOD.mu,en:'x',by:'ai'});
 const b=await plan([PREVIEW,BARRONS,MU1],{draft:vote});
 const fomc=plannedOf(b).find(x=>x.p.macro==='fomc');
 assert.ok(fomc);
 assert.equal(fomc.c.ja.title,'FOMCで0.25%利上げ');
 assert.equal(fomc.c.url,FOMC.sourceUrl);
 assert.match(fomc.c.ja.content,/政策金利を0\.25%引き上げ、3\.75〜4\.00%としました。賛成10・反対2の採決でした。/);
 assert.ok(fomc.p.stars>=4);
 assert.ok(!plannedOf(b).some(x=>x.c.source.title===PREVIEW.title));
});

test('no major result in the window: no macro entry, and a preview is an ordinary candidate as before',async()=>{
 const b=await plan([PREVIEW,MU1],{eventResults:[]});
 assert.ok(!b.planned.some(p=>p.macro));
 assert.equal(b.diagnostics.macro.events,0);
});

test('B: a single-company story without a concrete event is ★3 at most, whatever its move (MU −11.2% alone is ★4)',async()=>{
 const b=await plan([MU1],{eventResults:[]});
 const mu=b.candidates.find(c=>c.source.title===MU1.title);
 assert.equal(mu.suggested.stars,3);
 assert.ok(b.diagnostics.notConcrete>=1);
 assert.equal(concreteCompanyEvent(MU1.title),false);
 assert.equal(concreteCompanyEvent('Micron cuts revenue guidance as memory prices fall'),true);
 assert.equal(concreteCompanyEvent(MU_SA.title),false);
 assert.equal(macroMinStars('fomc','raise'),4);assert.equal(macroMinStars('fomc','lower'),4);assert.equal(macroMinStars('fomc','maintain'),3);assert.equal(macroMinStars('cpi'),3);
});

test('C: a market-wide teaser naming companies counts as those companies; teasers and theses are not news',()=>{
 assert.equal(storyKind({title:BARRONS.title,tickers:[],market:{index:'nas100'}}),'company');
 assert.equal(notNewsKind(BARRONS.title,"Barron's"),'opinion');
 assert.equal(notNewsKind(MU_SA.title,'Seeking Alpha'),'opinion');
 assert.equal(notNewsKind('Tesla, SpaceX call off merger talks','Seeking Alpha'),null);
});

test('12/10 acceptance (the owner\'s reference): FOMC first ★4, then Broadcom\'s results reaction and Nvidia\'s 10-Q, no preview, no teaser, no Micron thesis',async()=>{
 const b=await plan([PREVIEW,BARRONS,MU_SA,FED_POST,AVGO,NVDA],{draft:stubDraft});
 const got=plannedOf(b);
 assert.deepEqual(got.map(x=>x.c.source.title),[FED_POST.title,AVGO.title,NVDA.title],got.map(x=>x.c.ja.title).join(' | '));
 assert.equal(got[0].p.stars,4);assert.equal(got[0].c.ja.title,'FOMCで0.25%利上げ。2027年も2回の利上げ見通し');
 assert.equal(got[1].p.stars,2,'+2.4% after hours: ★2 by the results table');assert.match(got[1].c.ja.title,/ブロードコム.*2\.4%/);
 assert.ok(got[2].p.stars>=2&&got[2].p.stars<=3);
 assert.equal(new Set(got.map(x=>x.p.rizel.ja)).size,3);
});

test('the 12/10 failure: a drafted line that is a stock phrase, or the same for every story, is never published (no template exists)',async()=>{
 assert.equal(FALLBACK_LINES_REMOVED,true);
 for(const k of ['FALLBACK_LINES','FALLBACK_MOVE_LINES','fallbackPick','fallbackRizel'])assert.equal(redo[k],undefined,k);
 const b=await plan([PREVIEW,BARRONS,MU_SA,FED_POST,MU1,MU2],{draft:sameDraft});
 const lines=b.planned.map(p=>p.rizel.ja);
 assert.ok(!lines.includes(SAME),'「比重を点検」「偏りを点検」 are stock phrases');
 assert.equal(new Set(lines).size,lines.length);
 assert.ok(b.diagnostics.lineStats.dropped>=1);
});

test('C: editionGuard keeps the major event, drops the preview, one story per company, never two alike lines',()=>{
 const cand=(id,title,tickers=[])=>({id,source:{title,tickers},market:{index:tickers.length?'company':'nas100',company:tickers.length?{ticker:tickers[0]}:null}});
 const L1='相場全体より関わる業種で受け止めたい話です。マイクロンに関わる業種の比重が大きい人は偏りを点検しておきます。';
 const cands=[cand('a',BARRONS.title,['NVDA','MU']),cand('b',PREVIEW.title),cand('c',MU_SA.title,['MU']),cand('f',FED_POST.title),cand('n','Nvidia wins approval to ship H200 chips to China',['NVDA']),cand('t','Tesla recalls Cybertruck over brake issue',['TSLA'])];
 const planned=[{id:'a',stars:4,rizel:{ja:L1}},{id:'b',stars:3,rizel:{ja:'金利に弱い持ち株が多い人は守りを固めてください。'}},{id:'c',stars:4,rizel:{ja:L1}}];
 const out=editionGuard(planned,cands,{must:[{id:'f',stars:4,macro:'fomc',rizel:{ja:'利上げの続く局面は借りて投資する会社ほど効きます。FOMCの判断で金利に弱い持ち株の比重を確かめてください。'}}],drop:new Set(['b','a']),
  pool:[{id:'t',stars:3,rizel:{ja:'一日で答えが出る出来事ではありません。テスラのリコールで長く持つ人が今日やることは特にないと私は考えます。'}}]});
 assert.deepEqual(out.map(p=>p.id),['f','c','t']);
 // Identical lines: the second never stays.
 const two=editionGuard([{id:'c',stars:3,rizel:{ja:L1}},{id:'t',stars:3,rizel:{ja:L1}}],cands);
 assert.deepEqual(two.map(p=>p.id),['c']);
 // The owner's own entries always stay.
 const own=editionGuard([{id:'a',stars:4,rizel:{ja:L1},owner:{picked:true}},{id:'c',stars:4,rizel:{ja:L1},owner:{picked:true}}],cands);
 assert.equal(own.length,2);
});

test('C: the 12/10 lines are refused: an outlet named, the headline copied, a line alike to another of the edition',()=>{
 const reuters='金利に弱い持ち株が多い人は、米連邦準備制度の利上げ方針と政策見通し更新を見て守りを固めてください。Reutersの値動きに乗る場面ではありません。';
 const codes=redoLineIssues({ja:reuters},{title:'米連邦準備制度が利上げ方針を発表へ、政策見通し更新',summary:'FRBが利上げを発表する見通しです。',titleEn:PREVIEW.title,measured:[]});
 assert.ok(codes.includes('source-name'),codes.join());
 assert.ok(codes.includes('title-copy'),codes.join());
 const L1='相場全体より関わる業種で受け止めたい話です。マイクロンに関わる業種の比重が大きい人は偏りを点検しておきます。';
 const again=redoLineIssues({ja:L1},{title:'マイクロン、決算急減を織り込む市場',summary:'マイクロンの分析です。',titleEn:MU_SA.title,measured:[],others:[L1.replace('マイクロン','エヌビディア')]});
 assert.ok(again.includes('near-repeat'),again.join());
});

test('D: teaser and preview headlines are refused; the result headline states the facts',()=>{
 assert.ok(redoTitleIssues('FRB、Nvidia、Micron？株式市場は一波乱の様相').includes('teaser'));
 assert.ok(redoTitleIssues('米連邦準備制度が利上げ方針を発表へ').includes('teaser'));
 assert.ok(!redoTitleIssues('エヌビディア、中国向け出荷の承認を取得').includes('teaser'));
 assert.ok(isPreviewHeadline(PREVIEW.title));assert.ok(!isPreviewHeadline(FED_POST.title));
 assert.equal(policyGuidance(FED_POST.bodyEn,'raise'),'2027年も2回の利上げ見通し');
 assert.equal(policyGuidance('The Fed cut rates and projected one rate cut in 2027.','lower'),'2027年も1回の利下げ見通し');
 assert.equal(policyGuidance('No projections were given.'),null);
 const r={kind:'fomc',resultJa:FOMC.resultJa,policy:parsePolicy(FOMC.resultJa)};
 assert.equal(macroTitle(r),'FOMCで0.25%利上げ');
 assert.equal(macroTitle({kind:'fomc',resultJa:'政策金利を据え置き（3.50〜3.75%）',policy:parsePolicy('政策金利を据え置き（3.50〜3.75%）')}),'FOMCで金利据え置き、3.50〜3.75%を維持');
 assert.equal(macroTitle({kind:'cpi',resultJa:'米国11月CPI：総合 前月比+0.3%・前年比+2.9%／コア 前月比+0.2%・前年比+3.0%'}),'米国11月CPI、前月比+0.3%・前年比+2.9%');
 assert.equal(macroTitle({kind:'jobs',resultJa:'米国11月雇用統計：非農業部門雇用者数 -6,000人／失業率 4.0%／平均時給 前月比+0.2%（前年比+3.0%）'}),'米国11月雇用統計、非農業部門雇用者数-6,000人・失業率4.0%');
 assert.match(macroContent({...r,source:'FRB',detailJa:FOMC.detailJa}),/^FRBはFOMCで政策金利を0\.25%引き上げ、3\.75〜4\.00%としました。/);
});

test('A: the results the site holds: FOMC from eventResults, CPI / jobs / PCE from the official BLS and BEA headlines; only those in the window',()=>{
 const feed={eventResults:[FOMC],officialUpdates:[{url:'https://www.bls.gov/news.release/archives/cpi_12102026.htm',publisher:'BLS',title:'U.S. November CPI: ...',translationJa:'米国11月CPI：総合 前月比+0.3%・前年比+2.9%',publishedAt:'2026-12-10T13:30:00Z'},
  {url:'https://news.example/x',publisher:'CNBC',title:'x',translationJa:'x',publishedAt:'2026-12-10T13:30:00Z'}]};
 const all=macroResultsFromFeed(feed);
 assert.deepEqual(all.map(r=>r.kind).sort(),['cpi','fomc']);
 assert.equal(all.find(r=>r.kind==='fomc').policy.action,'raise');
 const ev=macroEvents({feed,stories:[{id:'p',...PREVIEW},{id:'f',...FED_POST,body:FED_POST.bodyEn}],from:Date.parse('2026-12-08T23:20:00Z'),to:NOW.getTime()});
 assert.deepEqual(ev.map(e=>e.kind),['fomc'],'the CPI of 12/10 is not in this window');
 assert.equal(ev[0].article.id,'f');assert.deepEqual(ev[0].covered.map(c=>c.id),['p']);assert.equal(ev[0].guidance,'2027年も2回の利上げ見通し');
});
