import test from 'node:test';
import assert from 'node:assert/strict';
import {SUMMARY_QUESTION,parseRiskArticle} from '../lib/resolute/risk.ts';
import {REDO_POLICY,RESCUE_MAX_STARS} from '../lib/resolute/shock-redo.ts';
import {buildRedoPlan} from '../services/resolute-api/shock-redo.mjs';

// Dec 8 (owner): the rescue pass also runs when the strict selection planned fewer than three stories, and fills up to three from the
// same rescue pool with the same rules. The strict picks are never replaced or reordered (only appended after), and never more than
// the normal maximum.
const Q=SUMMARY_QUESTION.ja;
const row=(title,publishedAt,{tickers=[],lane='company'}={})=>({title,bodyEn:`${title}. The report gave the details of what happened, named the companies, and said investors reacted during the session.`,url:`https://news.example/${encodeURIComponent(title).slice(0,60)}`,publishedAt,publisher:'StockAnalysis',tickers,lane,sentiment:'neutral'});
const feedOf=items=>({ok:true,enabled:false,items:[],officialUpdates:[],reportUpdates:items,reportCoverage:{configured:true,marketLane:true}});
const NOW=new Date('2026-12-01T21:00:00Z');
const MOVES={'2026-12-01':{nas100:{previousDate:'2026-11-30',changePercent:1.1,typicalPercent:0.9,up:70,down:30,total:100},sox:{previousDate:'2026-11-30',changePercent:1.4,typicalPercent:2,up:30,down:10,total:40},fear:{level:17,previousLevel:18},
 stocks:{CMCSA:{previousDate:'2026-11-30',changePercent:2.8,typicalPercent:1.2},WMT:{previousDate:'2026-11-30',changePercent:3.5,typicalPercent:1.2},NFLX:{previousDate:'2026-11-30',changePercent:4.1,typicalPercent:1.8},CSCO:{previousDate:'2026-11-30',changePercent:5.2,typicalPercent:1.5},PEP:{previousDate:'2026-11-30',changePercent:0.4,typicalPercent:1.2}}}};
const STORIES={
 chip:row('Comcast agrees to buy cable rival','2026-12-01T20:30:00.000Z',{tickers:['CMCSA']}),
 wmt:row('Walmart raises holiday sales forecast','2026-12-01T16:05:00.000Z',{tickers:['WMT']}),
 ba:row('Netflix signs live sports rights deal','2026-12-01T17:10:00.000Z',{tickers:['NFLX']}),
 pfe:row('Cisco wins federal network contract','2026-12-01T18:00:00.000Z',{tickers:['CSCO']}),
 btc:row('Bitcoin edges up as crypto stocks drift','2026-12-01T19:00:00.000Z',{lane:'market'}),
 old:row('PepsiCo recap: what the company said about last quarter','2026-12-01T15:30:00.000Z',{tickers:['PEP']}),
};
const JA={Comcast:['コムキャストが同業の買収で合意','コムキャストはケーブル大手の同業を買収することで合意しました。'],Walmart:['ウォルマートが年末商戦の予想を上げる','ウォルマートは年末商戦の売上予想を引き上げました。'],Netflix:['ネットフリックスがスポーツ中継権を獲得','ネットフリックスは人気スポーツの生中継の権利を得ました。'],
 Cisco:['シスコが政府の通信網を受注','シスコは米政府機関の通信網の契約を得ました。'],Bitcoin:['ビットコインが小幅高','ビットコインが小幅に上がりました。'],PepsiCo:['ペプシコが前期を振り返る','ペプシコが前の四半期について説明しました。']};
const summarize=async c=>{const [title,content]=JA[c.title.split(' ')[0]]??['米国株のニュース','米国株のニュースです。'];
 return parseRiskArticle({id:c.id,url:c.url,publishedAt:c.publishedAt,market:c.market,stars:null,quoteId:null,ja:{title,source:'StockAnalysis',content:`${content}\n${Q}`,date:'2026年12月2日'},en:{title:c.title,source:'StockAnalysis',content:`Reported.\n${SUMMARY_QUESTION.en}`,date:'December 1, 2026'}});};
// One line per story that passes every RIZEL rule (a word of the story, a view, no figure).
const LINES={コムキャストが同業の買収で合意:'コムキャストの買収は通信株の再編を映す動きだ。私は持ち株の比重を確かめるだけにします。',ウォルマートが年末商戦の予想を上げる:'ウォルマートの強気は個人消費の底堅さを映す話だ。決めた配分はそのままで十分だ。',
 ネットフリックスがスポーツ中継権を獲得:'ネットフリックスの中継権獲得は会員の伸びを支える話です。上がった日に飛びつかないのが私のやり方。',シスコが政府の通信網を受注:'シスコの受注は通信設備の需要の厚みを示す材料です。決めた積立をそのまま続けます。',
 ビットコインが小幅高:'ビットコインの小動きは株の配分を変える材料ではありません。決めた積立をそのまま続けます。',ペプシコが前期を振り返る:'ペプシコの説明は食品株を持つ人に効く話です。決めた積立をそのまま続けます。'};
const drafter=()=>async({article})=>({ja:LINES[article.ja.title]??'米国株の話です。',en:'x',by:'ai'});
// The cause judgement: the stories named in `causal` are causes; a recap is flagged as a rehash.
const judgeOf=causal=>async({stories})=>({by:'ai',verdicts:stories.map((s,i)=>({key:`s${i+1}`,causal:causal.some(w=>s.title.startsWith(w)),adjust:0,movedIndex:false,rehash:/recap/i.test(s.title),eventDate:'',
 reason:{ja:causal.some(w=>s.title.startsWith(w))?'まとめ記事が上げの理由に挙げています':'相場の動きの理由には挙がっていません',en:'x'}}))});
const plan=async(keys,causal)=>{
 const strict=await buildRedoPlan({feed:feedOf(keys.map(k=>STORIES[k])),now:NOW,moves:MOVES,judge:judgeOf(causal),summarize,draft:drafter()});
 const title=id=>strict.candidates.find(c=>c.id===id).source.title.split(' ')[0];
 return {built:strict,titles:strict.planned.map(p=>title(p.id))};
};
const strictPart=built=>built.planned.filter(p=>!p.rescue);

test('rescue fill: strict 1 → filled to 3; the strict pick stays first, the rescued ones are appended with ★3 at most',async()=>{
 assert.equal(REDO_POLICY.maxStories,3);
 const {built,titles}=await plan(['chip','wmt','ba'],['Comcast']);
 assert.equal(built.planned.length,3,titles.join(','));
 assert.equal(titles[0],'Comcast');assert.equal(built.planned[0].rescue,undefined);
 assert.ok(built.planned.slice(1).every(p=>p.rescue===true&&p.stars<=RESCUE_MAX_STARS));
 assert.deepEqual([...titles].sort(),['Comcast','Netflix','Walmart']);
 assert.equal(built.diagnostics.rescue.planned,2);
});

test('rescue fill: strict 2 → filled to 3; the strict picks keep their order and ★',async()=>{
 const strictOnly=await plan(['chip','wmt'],['Comcast','Walmart']);
 const {built,titles}=await plan(['chip','wmt','ba'],['Comcast','Walmart']);
 assert.equal(built.planned.length,3,titles.join(','));
 assert.deepEqual(strictPart(built).map(p=>[p.id,p.stars]),strictOnly.built.planned.map(p=>[p.id,p.stars]));
 assert.deepEqual(built.planned.slice(0,2).map(p=>p.rescue),[undefined,undefined]);
 assert.equal(titles[2],'Netflix');assert.equal(built.planned[2].rescue,true);
});

test('rescue fill: strict 3 → unchanged (no rescue, never more than three)',async()=>{
 const {built,titles}=await plan(['chip','wmt','ba','pfe'],['Comcast','Walmart','Netflix']);
 assert.equal(built.planned.length,3,titles.join(','));
 assert.ok(built.planned.every(p=>!p.rescue));
 assert.equal(built.diagnostics.rescue,undefined,'the rescue pass did not run');
 assert.ok(!titles.includes('Cisco'));
});

test('rescue fill: not enough eligible stories → as many as there are; never a crypto story on a calm bitcoin day, a rehash or a published event',async()=>{
 const previous=[{title:STORIES.pfe.title,tickers:['CSCO']}];
 const built=await buildRedoPlan({feed:feedOf([STORIES.chip,STORIES.wmt,STORIES.btc,STORIES.old,STORIES.pfe]),now:NOW,moves:MOVES,judge:judgeOf(['Comcast']),summarize,draft:drafter(),previous});
 const titles=built.planned.map(p=>built.candidates.find(c=>c.id===p.id).source.title.split(' ')[0]);
 assert.deepEqual(titles,['Comcast','Walmart']);
 assert.equal(built.planned[1].rescue,true);
});
