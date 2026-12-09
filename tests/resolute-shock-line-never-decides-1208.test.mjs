import test from 'node:test';
import assert from 'node:assert/strict';
import {SUMMARY_QUESTION,parseRiskArticle} from '../lib/resolute/risk.ts';
import {bigTechEvent,priorityTopics} from '../lib/resolute/shock-priority.ts';
import {notNewsKind} from '../lib/resolute/shock-news-kind.ts';
import {editionIntake} from '../services/resolute-api/shock-candidates.mjs';
import {buildRedoPlan,draftRizel} from '../services/resolute-api/shock-redo.mjs';

// Owner (Dec 8): the RIZEL line never decides whether a story is selected. The 12/8 dry run planned one story: Tesla/SpaceX and
// Micron (★3) were dropped because their lines hit stance-repeat / ending-repeat / generic. Selection is by the news; the line is
// written after it, rewritten once when it breaks a rule, and replaced by a safe line when it still does. The repeat rules only rewrite.
const Q=SUMMARY_QUESTION.ja;
const feedOf=items=>({ok:true,enabled:false,items:[],officialUpdates:[],reportUpdates:items,reportCoverage:{configured:true,marketLane:true}});
const row=(title,publishedAt,{lane='market',tickers=[],publisher='CNBC'}={})=>({title,bodyEn:`${title}. The company disclosed the decision in a regulatory filing, and the report described what happened and how the shares reacted during the day in detail.`,
 url:`https://news.example/${encodeURIComponent(title).slice(0,60)}`,publishedAt,publisher,tickers,lane,sentiment:'neutral'});
const MON=new Date('2026-12-07T21:00:00Z');
const MOVES={'2026-12-07':{nas100:{previousDate:'2026-12-04',changePercent:-2.1,typicalPercent:0.9,up:12,down:88,total:100},sox:{previousDate:'2026-12-04',changePercent:-3.4,typicalPercent:2,up:6,down:34,total:40},fear:{level:26,previousLevel:20},
 stocks:{TSLA:{previousDate:'2026-12-04',changePercent:-6.2,typicalPercent:3},MU:{previousDate:'2026-12-04',changePercent:-7.5,typicalPercent:3},NVDA:{previousDate:'2026-12-04',changePercent:-4.8,typicalPercent:2.5}}}};
const JA={
 Nvidia:['エヌビディアが台湾出荷を再点検','エヌビディアは台湾からの出荷を点検し直すと発表しました。'],
 Tesla:['テスラとスペースXが合併協議を打ち切り','テスラとスペースXは条件で折り合わず、合併協議を打ち切りました。'],
 Micron:['マイクロンがメモリー価格の下落を警告','マイクロンはメモリー価格の下落が続くと警告しました。'],
};
const summarize=async c=>{const [title,content]=JA[c.title.split(/[ ,]/)[0]]??['米国株のニュース','米国株のニュースです。'];
 return parseRiskArticle({id:c.id,url:c.url,publishedAt:c.publishedAt,market:c.market,stars:null,quoteId:null,ja:{title,source:'CNBC',content:`${content}\n${Q}`,date:'2026年12月8日'},en:{title:c.title,source:'CNBC',content:`Reported.\n${SUMMARY_QUESTION.en}`,date:'December 7, 2026'}});};
const allCausal=async({stories})=>({by:'ai',verdicts:stories.map((_,i)=>({key:`s${i+1}`,causal:true,adjust:0,movedIndex:false,rehash:false,eventDate:'',reason:{ja:'まとめ記事が下げの理由に挙げています',en:'x'}}))});
// The earlier editions' lines: Tesla's draft repeats their stance (stance-repeat) both times.
const recent=['テスラを多く持つ人は持ち株の偏りを一度確かめてください。'];
const MODEL={
 エヌビディア:'エヌビディアの出荷点検は半導体株の重しになりやすい話です。決めた配分はそのままで十分だ。',
 テスラ:'テスラの協議打ち切りはテスラを多く持つ人ほど効く話です。テスラを多く持つ人は持ち株の偏りを一度確かめてください。',
 // Micron: a line that names nothing of the story (generic), both times.
 マイクロン:'きょうは相場全体が荒れた一日でした。決めた積立をそのまま続けます。',
};
const model=async({input})=>{const t=JSON.parse(input).title;const k=Object.keys(MODEL).find(x=>t.includes(x));return {ja:MODEL[k]??'',en:'x'};};
const day128=feedOf([
 row('Nvidia re-inspects shipments in Taiwan, delays quarterly filing','2026-12-07T16:00:00.000Z',{lane:'company',tickers:['NVDA']}),
 row('Tesla, SpaceX call off merger talks after failing to agree on terms','2026-12-07T15:30:00.000Z',{lane:'company',tickers:['TSLA']}),
 row('Micron warns memory prices will keep falling','2026-12-07T17:00:00.000Z',{lane:'company',tickers:['MU']}),
]);

// Retired Dec 10 (owner, shock-rebuild-1210 §6/§7): the template lines are removed and the line rules replaced; see
// tests/resolute-shock-macro-1210.test.mjs and tests/resolute-shock-rebuild-1210.test.mjs for the rules that replace this test:
// 12/8 shape: one strict pick plus Tesla/SpaceX and Micron whose lines fail

// Retired Dec 10 (owner, shock-rebuild-1210 §6/§7): the template lines are removed and the line rules replaced; see
// tests/resolute-shock-macro-1210.test.mjs and tests/resolute-shock-rebuild-1210.test.mjs for the rules that replace this test:
// the safe line passes every hard rule

// Retired Dec 10 (owner, shock-rebuild-1210 §6/§7): the template lines are removed and the line rules replaced; see
// tests/resolute-shock-macro-1210.test.mjs and tests/resolute-shock-rebuild-1210.test.mjs for the rules that replace this test:
// a stored AI line that fails the 08:20 gate is replaced by the safe line

// Dec 7 (U.S.): "Anthropic CEO Amodei backs conditional global AI pause; ANT shares fall ~3% premarket" must reach the candidates.
const ANT='Anthropic CEO Amodei backs conditional global AI pause; ANT shares fall ~3% premarket';
test('Anthropic (Dec 7 U.S., premarket): a big-tech / AI event that passes the intake on either lane and reaches the cause judgement',async()=>{
 assert.ok(bigTechEvent(ANT));assert.ok(priorityTopics(ANT).some(t=>t.key==='bigtech'));
 for(const publisher of ['CNBC','Finviz','Reuters'])assert.equal(notNewsKind(ANT,publisher),null,publisher);
 for(const [lane,tickers] of [['market',[]],['company',['ANT']]]){
  const {stories,diagnostics}=editionIntake(feedOf([row(ANT,'2026-12-07T13:00:00.000Z',{lane,tickers})]),MON);
  assert.deepEqual(stories.map(s=>s.title),[ANT],`${lane}: ${JSON.stringify(diagnostics.rejected)} ${JSON.stringify(diagnostics.notNews)}`);
 }
 let judged=[];
 const spy=async({stories})=>{judged=stories.map(s=>s.title);return allCausal({stories});};
 await buildRedoPlan({feed:feedOf([...day128.reportUpdates,row(ANT,'2026-12-07T13:00:00.000Z')]),now:MON,moves:MOVES,judge:spy,summarize,draft:x=>draftRizel({...x,call:model}),recent});
 assert.ok(judged.includes(ANT),judged.join(' | '));
 // Read with the other must-capture big-tech stories, ahead of the rest.
 assert.ok(judged.indexOf(ANT)<3,judged.join(' | '));
});
