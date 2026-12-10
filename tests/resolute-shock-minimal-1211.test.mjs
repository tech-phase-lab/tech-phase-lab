import test from 'node:test';
import assert from 'node:assert/strict';
import {buildRedoPlan,sessionWindow,scheduledReleases,scheduledResults,REDO_RUN_REDRAFTS,draftRizel} from '../services/resolute-api/shock-redo.mjs';
import {editionAt} from '../lib/resolute/risk-edition.ts';
import {SUMMARY_QUESTION,parseRiskArticle} from '../lib/resolute/risk.ts';

// The 12/11 edition (owner, Dec 10; the 16:00Z interim of 23fa4bd planned nothing): the 12/10 session's edition carries Broadcom's
// results (reported 12/9 after the close) as ONE story and the 12/10 CPI; the FOMC decided on 12/9 belongs to the 12/10 edition and is
// not planned again; the edition is never emptied by the no-repeat rule.
const Q=SUMMARY_QUESTION.ja;
const NOW=new Date('2026-12-10T21:30:00Z');
test('the session window of the 12/11 edition: the 12/9 close to the 12/10 close; CPI and AVGO in it, the FOMC not',()=>{
 const edition=editionAt(NOW);assert.equal(edition.session,'2026-12-10');
 const w=sessionWindow(edition,NOW);
 assert.equal(new Date(w.from).toISOString(),'2026-12-09T21:00:00.000Z');assert.equal(new Date(w.to).toISOString(),'2026-12-10T21:00:00.000Z');
 assert.deepEqual(scheduledReleases(w.from,w.to).map(e=>e.kind),['cpi']);
 assert.ok(scheduledResults(w.from,w.to).some(e=>e.ticker==='AVGO'));
});
const feedOf=items=>({ok:true,enabled:false,items:[],officialUpdates:[],reportUpdates:items,reportCoverage:{configured:true,marketLane:true}});
const row=(title,publishedAt,tickers,lane='company')=>({title,bodyEn:`${title}. The report described what happened and how the shares reacted during the day in detail, with the figures the release gave.`,
 url:`https://news.example/${encodeURIComponent(title).slice(0,60)}`,publishedAt,publisher:'CNBC',tickers,lane,sentiment:'neutral'});
const MOVES={'2026-12-10':{nas100:{previousDate:'2026-12-09',changePercent:-1.6,typicalPercent:0.9,up:20,down:80,total:100},sox:{previousDate:'2026-12-09',changePercent:-3.1,typicalPercent:2,up:8,down:32,total:40},fear:{level:26,previousLevel:20},
 stocks:{AVGO:{previousDate:'2026-12-09',changePercent:-6.2,typicalPercent:2.5},NVDA:{previousDate:'2026-12-09',changePercent:-3.5,typicalPercent:2.5}}}};
const JA={Broadcom:['ブロードコム、AI需要で売上高が増加','ブロードコムはAI向け半導体の需要で売上高が増えたと発表しました。'],Stocks:['米国11月の消費者物価が上昇','11月の米消費者物価指数は前月比で上昇しました。'],
 Fed:['FRB、0.25%利上げ','FRBは政策金利を0.25%引き上げました。'],Nvidia:['エヌビディア、台湾出荷を再点検','エヌビディアは台湾からの出荷を点検し直すと発表しました。']};
const summarize=async c=>{const [title,content]=JA[c.title.split(' ')[0]];
 return parseRiskArticle({id:c.id,url:c.url,publishedAt:c.publishedAt,market:c.market,stars:null,quoteId:null,ja:{title,source:'CNBC',content:`${content}\n${Q}`,date:'2026年12月11日'},en:{title:c.title,source:'CNBC',content:`Reported.\n${SUMMARY_QUESTION.en}`,date:'December 10, 2026'}});};
const judge=async({stories})=>({by:'ai',verdicts:stories.map((s,i)=>({key:`s${i+1}`,causal:true,adjust:0,movedIndex:false,rehash:false,eventDate:'',reason:{ja:'まとめ記事が下げの理由に挙げています',en:'x'}}))});
const feed=feedOf([
 row('Broadcom beats estimates as AI revenue rises','2026-12-09T22:10:00.000Z',['AVGO']),
 row('Broadcom shares fall after results as margin outlook disappoints','2026-12-10T15:00:00.000Z',['AVGO']),
 row('Broadcom forecasts AI chip revenue to double next year','2026-12-10T12:00:00.000Z',['AVGO']),
 row('Broadcom stock slides 6% on gross margin worries','2026-12-10T18:00:00.000Z',['AVGO']),
 row('Stocks fall as US consumer prices jump more than expected, CPI report shows','2026-12-10T13:45:00.000Z',[],'market'),
 row('Fed raises rates by a quarter point, signals two more hikes in 2027','2026-12-09T19:30:00.000Z',[],'market'),
 row('Nvidia re-inspects shipments in Taiwan','2026-12-10T16:00:00.000Z',['NVDA'])]);
// The 9 lines of the 3 previous days the 16:00Z interim was given (the safe templates and drafts that share stance words).
const RECENT=['関連する銘柄を多く持つ人ほど、エヌビディアの件は響きやすいニュースです。持ち株の比重を一度確かめてください。','一日で答えが出る出来事ではありません。FRBの件で長く持つ人が今日やることは特にないと私は考えます。',
 '値動きが荒くなる日は守りを見直す日です。テスラをきっかけに現金の余力を確かめておくと安心です。','目先の値動きが大きくても見るべきは自分の配分です。マイクロンで比重が偏っていないかを確かめる価値があります。',
 '相場全体より関わる業種で受け止めたい話です。半導体に関わる業種の比重が大きい人は偏りを点検しておきます。','自分で決めた上限と照らし合わせる材料としてアップルのニュースを受け止めます。決めた上限と配分を一度読み返しておきましょう。',
 '決めた配分はそのままにします。','積立はそのまま続けます。','長く持つ人にとって−3.4%の値動きは一日分の反応です。この件で今日やることは特にありません。'];
test('12/11: Broadcom\'s results as ONE story, the CPI, no FOMC; never empty for the lines; the redrafts capped at 6',async()=>{
 const logs=[];let calls=0;
 // Every drafted line repeats a stance of the recent days (the 16:00Z interim: 'stance-repeat' on every line).
 const draft=x=>draftRizel({...x,call:async()=>{calls++;return {ja:'関連する銘柄を多く持つ人ほど響きやすいニュースです。持ち株の比重を一度確かめてください。',en:'x'};}});
 const b=await buildRedoPlan({feed,now:NOW,moves:MOVES,judge,summarize,draft,previous:[{title:'Fed raises rates by a quarter point',tickers:[]}],recent:RECENT,log:l=>logs.push(JSON.parse(l))});
 const titles=b.planned.map(p=>b.candidates.find(c=>c.id===p.id)?.source.title??'');
 assert.ok(b.planned.length>=2,JSON.stringify(titles));
 assert.equal(titles.filter(t=>/Broadcom/.test(t)).length,1,JSON.stringify(titles));
 assert.ok(titles.some(t=>/consumer prices/.test(t)),JSON.stringify(titles));
 assert.ok(!titles.some(t=>/^Fed raises/.test(t)),'the 12/9 FOMC is the 12/10 edition\'s');
 assert.ok(!logs.some(l=>l.event==='RIZEL_SHOCK_MACRO'&&l.kind==='fomc'&&l.state==='planned'));
 assert.ok(logs.some(l=>l.event==='RIZEL_SHOCK_RESULTS'&&l.ticker==='AVGO'&&['planned','in'].includes(l.state)),JSON.stringify(logs.filter(l=>l.event==='RIZEL_SHOCK_RESULTS')));
 // One Broadcom candidate in the list (the others merged, logged).
 assert.equal(b.candidates.filter(c=>/Broadcom/.test(c.source.title)&&!c.withheld).length,1,JSON.stringify(b.candidates.map(c=>c.source.title)));
 assert.ok(logs.some(l=>l.event==='RIZEL_SHOCK_DEDUPE'&&l.scope==='candidates'));
 assert.ok(b.planned.every(p=>typeof p.rizel?.ja==='string'&&p.rizel.ja&&!/[A-Za-z]{4,}/.test(p.rizel.ja)),JSON.stringify(b.planned.map(p=>p.rizel?.ja)));
 const stats=logs.find(l=>l.event==='RIZEL_REDO_LINE_STATS');
 assert.ok(calls<=REDO_RUN_REDRAFTS+12,`${calls} line calls`);assert.equal(REDO_RUN_REDRAFTS,6);
 assert.ok(stats,'stats logged');
});
