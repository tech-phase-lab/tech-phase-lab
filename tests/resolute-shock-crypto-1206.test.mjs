import test from 'node:test';
import assert from 'node:assert/strict';
import {redoLineIssues,RESTRICTIVE} from '../lib/resolute/shock-redo.ts';
import {isCryptoStory,cryptoShockHeadline,cryptoShock,cryptoStars,cryptoLines,CRYPTO_POLICY,CRYPTO_STOCKS} from '../lib/resolute/shock-crypto.ts';
import {priorityTopics} from '../lib/resolute/shock-priority.ts';
import {storyScope} from '../lib/resolute/risk-scope.ts';
import {SUMMARY_QUESTION,parseRiskArticle} from '../lib/resolute/risk.ts';
import {editionIntake} from '../services/resolute-api/shock-candidates.mjs';
import {marketRelevant} from '../services/resolute-api/shock-sources.mjs';
import {CANDIDATE_PUBLISHABLE_RULE} from '../services/resolute-api/risk-job.mjs';
import {REDO_RIZEL_INSTRUCTIONS,draftRizel,buildRedoPlan,redoMailText,cryptoMoveOn,withCryptoMoves,CRYPTO_SYMBOLS,causeInput,CAUSE_INSTRUCTIONS} from '../services/resolute-api/shock-redo.mjs';
import {hash} from '../services/resolute-api/risk-store.mjs';

const Q=SUMMARY_QUESTION.ja;
// ---- 1. 「だけ」 (owner, Dec 6 01:00 mail). ----
const facts={title:'半導体株が金利上昇で下落',summary:'長期金利が上がり、半導体株が売られました。',measured:[]};
test('Dec 6: a line that limits what the reader does (だけ / のみ / しか) is redrafted; the owner\'s own wording passes',()=>{
 const mailed='半導体を多く持つ人は、保有比率と現金の余力だけ確認してください。';
 const owner='半導体を多く持つ人は、保有比率と現金の余力を確認してください。';
 assert.ok(redoLineIssues({ja:mailed},facts).includes('restrictive'));
 assert.ok(!redoLineIssues({ja:owner},facts).includes('restrictive'));
 for(const bad of ['決めた積立だけ続けます。','やれることはこれしかありません。','余力の確認だけで十分です。','保有比率のみ確かめてください。'])assert.ok(RESTRICTIVE.test(bad),bad);
 for(const ok of ['原油高だけで配分を動かす理由はありません。','上がった日に追いかけないのが私の答えです。','保有比率を確認してください。'])assert.ok(!RESTRICTIVE.test(ok),ok);
 assert.match(REDO_RIZEL_INSTRUCTIONS,/SUGGEST, never limit or command absolutely/);
 assert.ok(REDO_RIZEL_INSTRUCTIONS.includes('保有比率と現金の余力を確認してください'));
});
test('Dec 6: the restrictive line goes through the same redraft path',async()=>{
 const market={index:'nas100',session:'2026-12-04',reading:{from:'2026-12-03',nas100:{changePercent:-1.2,multiple:1.3,same:20,total:100},sox:{changePercent:-3.4,multiple:1.7,same:5,total:40},fearChange:3}};
 const article=parseRiskArticle({id:hash('crypto-1206-a'),url:'https://news.example/a',publishedAt:'2026-12-04T18:00:00.000Z',market,stars:3,quoteId:null,pick:{source:'auto'},
  ja:{title:facts.title,source:'CNBC',content:`${facts.summary}\n${Q}`,date:'2026年12月5日'},en:{title:'Chip stocks fall as yields rise',source:'CNBC',content:`Reported.\n${SUMMARY_QUESTION.en}`,date:'December 4, 2026'}});
 const seen=[];
 const line=await draftRizel({article,stars:3,call:async x=>{seen.push(x);return seen.length===1?{ja:'下げの理由が金利にあるなら稼ぐ力の話とは別です。半導体株を多く持つ人は保有比率と現金の余力だけ確認してください。',en:'x'}:{ja:'下げの理由が金利にあるなら稼ぐ力の話とは別です。半導体株を多く持つ人は保有比率と現金の余力を確認してください。',en:'x'};}});
 assert.equal(seen.length,2);assert.ok(JSON.parse(seen[1].input).codes.includes('restrictive'));assert.match(seen[1].instructions,/"restrictive"/);
 assert.ok(line.ja.endsWith('余力を確認してください。'));
});

// ---- 2. The missed crypto crash (Dec 6). ----
test('Dec 6: a bitcoin crash is market-wide news, a must-capture topic, and passes the feed screens',()=>{
 const t='Bitcoin falls below $42,000 as crypto stocks Coinbase, Strategy tumble';
 assert.ok(isCryptoStory(t));assert.ok(cryptoShockHeadline(t));assert.ok(isCryptoStory('Coinbase and Robinhood shares drop'));
 assert.ok(!isCryptoStory('Nvidia unveils new chip'));assert.ok(!cryptoShockHeadline('Bitcoin ETF filing update'));
 assert.equal(storyScope('Bitcoin plunges below $42,000'),'market');assert.equal(storyScope('ビットコインが急落'),'market');
 assert.ok(priorityTopics('Bitcoin slides 8% to $41,800').some(x=>x.key==='crypto'));
 assert.ok(marketRelevant('Bitcoin slides 8% to $41,800'),'the wider sources fetch its article first');
 assert.match(CANDIDATE_PUBLISHABLE_RULE,/bitcoin/);assert.match(CAUSE_INSTRUCTIONS,/bitcoin/);
 assert.deepEqual([...CRYPTO_STOCKS],['COIN','MSTR','MARA','RIOT','HOOD']);
 // Before: a bitcoin headline with no index, chip word or rostered company was dropped as unrelated / a bare price move.
 const row=(title,publishedAt)=>({title,bodyEn:`${title}. Bitcoin fell sharply during the session and crypto-related stocks such as Coinbase, MARA and Riot dropped with it.`,url:`https://news.example/${encodeURIComponent(title).slice(0,40)}`,publishedAt,publisher:'CNBC',tickers:[],lane:'market',sentiment:'neutral'});
 const feed={ok:true,enabled:false,items:[],officialUpdates:[],reportUpdates:[row('Bitcoin slides 8% to $41,800','2026-12-04T18:00:00.000Z')],reportCoverage:{configured:true,marketLane:true}};
 const {stories}=editionIntake(feed,new Date('2026-12-04T21:00:00Z'));
 assert.deepEqual(stories.map(s=>s.title),['Bitcoin slides 8% to $41,800']);assert.equal(stories[0].group,'market');
});
test('Dec 6 (owner: U.S. stocks first): only an extreme bitcoin move counts — 10% or more on the day, or 15% or more over 3 days; ★3 at most',()=>{
 assert.equal(CRYPTO_POLICY.dayPercent,10);assert.equal(CRYPTO_POLICY.threeDayPercent,15);
 const m=(changePercent,previousClose,close,threeDayPercent)=>({changePercent,previousClose,close,...(threeDayPercent!==undefined?{threeDayPercent}:{})});
 assert.deepEqual(cryptoShock(m(-13.9,52853,45500)),{shock:true,reason:'day'},'Dec 4: 52,853 → 45,500');
 assert.deepEqual(cryptoShock(m(-6.5,45500,42546,-16.6)),{shock:true,reason:'three-day'},'Dec 5: −6.5% on the day, about −17% over 3 days');
 assert.equal(cryptoShock(m(-8.2,45600,41860)).shock,false,'the old 7% rule is gone');
 assert.equal(cryptoShock(m(-5.1,46000,43650,-9)).shock,false,'the old level-break rule is gone');
 assert.equal(cryptoShock(m(-9.9,50000,45050,-14.9)).shock,false);
 assert.equal(cryptoShock(m(11,40000,44400)).shock,true,'a rally of the same size too');
 assert.equal(cryptoStars(m(-13.9,52853,45500)),3);assert.equal(cryptoStars(m(-8.2,45600,41860)),null,'not extreme: never picked');assert.equal(cryptoStars(null),null);
 assert.deepEqual(cryptoLines({btc:m(-13.9,52853,45500,-15.2),stocks:{COIN:{changePercent:-6.2},MSTR:{changePercent:-9.2}}}),['ビットコイン　−13.9%、3日で−15.2%（1BTC＝45,500ドル）','暗号資産関連株　COIN −6.2%、MSTR −9.2%']);
});
test('Dec 6: bitcoin and the crypto stocks are read through Twelve Data (BTC/USD, one daily batch) with the session\'s moves',async()=>{
 assert.deepEqual(CRYPTO_SYMBOLS,['BTC/USD','COIN','MSTR','MARA','RIOT','HOOD']);
 const bars=[{date:'2026-12-04',close:'45500',low:'42000',high:'53000'},{date:'2026-12-03',close:'52853.16'},{date:'2026-12-02',close:'54000'},{date:'2026-12-01',close:'56000'}];
 assert.deepEqual(cryptoMoveOn(bars,'2026-12-04'),{changePercent:-13.9,close:45500,previousClose:52853.16,threeDayPercent:-18.7,low:42000,high:53000});
 assert.equal(cryptoMoveOn(bars,'2026-12-03').threeDayPercent,undefined,'no bar 3 days before');
 assert.equal(cryptoMoveOn(bars,'2026-12-01'),null);
 const urls=[];const fetcher=async u=>{urls.push(String(u));return Response.json({'BTC/USD':{values:bars.map(b=>({datetime:b.date,...b}))},COIN:{values:[{datetime:'2026-12-04',close:'200'},{datetime:'2026-12-03',close:'225'}]}});};
 const read=withCryptoMoves(async()=>({'2026-12-04':{nas100:{changePercent:-0.6}}}),{apiKey:'k',fetcher,log:()=>{}});
 const got=await read(['2026-12-04']);
 assert.equal(got['2026-12-04'].nas100.changePercent,-0.6);assert.equal(got['2026-12-04'].crypto.btc.changePercent,-13.9);assert.deepEqual(got['2026-12-04'].crypto.stocks,{COIN:{changePercent:-11.1}});
 assert.equal(urls.length,1);assert.match(urls[0],/^https:\/\/api\.twelvedata\.com\/time_series\?/);assert.match(decodeURIComponent(urls[0]),/symbol=BTC\/USD,COIN,MSTR,MARA,RIOT,HOOD/);
 // Fails soft.
 const down=withCryptoMoves(async()=>({'2026-12-04':{}}),{apiKey:'k',fetcher:async()=>new Response('',{status:500}),log:()=>{}});
 assert.equal((await down(['2026-12-04']))['2026-12-04'].crypto,undefined);
 assert.equal(causeInput({day:'d',stories:[],wraps:[],crypto:{btc:{changePercent:-8.2,close:41860.4}}}).bitcoin.dayPercent,-8.2);
});
test('Dec 6: on a bitcoin crash day the crypto story is planned with ★3 even when the large-cap index barely moved',async()=>{
 const now=new Date('2026-12-04T21:00:00Z');
 const crypto={btc:{changePercent:-13.9,close:45500,previousClose:52853},stocks:{COIN:{changePercent:-6.2},MSTR:{changePercent:-9.2}}};
 const moves={'2026-12-04':{nas100:{previousDate:'2026-12-03',changePercent:-0.6,typicalPercent:0.9,up:40,down:60,total:100},sox:{previousDate:'2026-12-03',changePercent:-0.8,typicalPercent:2,up:15,down:25,total:40},fear:{level:22,previousLevel:19},crypto}};
 const title='Bitcoin slides 8% to $41,800, dragging Coinbase and Strategy';
 const feed={ok:true,enabled:false,items:[],officialUpdates:[],reportUpdates:[{title,bodyEn:`${title}. Crypto-related stocks fell sharply as bitcoin dropped during the session.`,url:'https://news.example/btc',publishedAt:'2026-12-04T18:00:00.000Z',publisher:'CNBC',tickers:[],lane:'market',sentiment:'neutral'}],reportCoverage:{configured:true,marketLane:true}};
 // The judgement says the story did not move the large-cap index: the bitcoin move still puts it in.
 const judge=async({stories,crypto:c})=>{assert.equal(c.btc.changePercent,-13.9);return {by:'ai',verdicts:stories.map((_,i)=>({key:`s${i+1}`,causal:false,adjust:0,movedIndex:false,reason:{ja:'指数の動きの理由ではありません',en:'x'}}))};};
 const summarize=async c=>parseRiskArticle({id:c.id,url:c.url,publishedAt:c.publishedAt,market:c.market,stars:null,quoteId:null,ja:{title:'ビットコインが8%下落し関連株も安い',source:'CNBC',content:`ビットコインが8%下がり、コインベースなどの関連株も売られました。\n${Q}`,date:'2026年12月5日'},en:{title:c.title,source:'CNBC',content:`Reported.\n${SUMMARY_QUESTION.en}`,date:'December 4, 2026'}});
 const built=await buildRedoPlan({feed,now,moves,judge,summarize,draft:async()=>({ja:'ビットコインの急落は暗号資産関連株に直接響きます。関連株を多く持つ人は保有比率を確かめてください。',en:'x',by:'ai'})});
 assert.equal(built.planned.length,1);assert.equal(built.planned[0].stars,3);
 assert.deepEqual(built.planned[0].crypto,['ビットコイン　−13.9%（1BTC＝45,500ドル）','暗号資産関連株　COIN −6.2%、MSTR −9.2%']);
 assert.equal(built.diagnostics.crypto.shock,'day');
 const c=built.candidates.find(x=>x.id===built.planned[0].id);assert.equal(c.suggested.stars,3);assert.match(c.suggested.reason.ja,/ビットコイン/);
 const text=redoMailText({mode:'first',day:'2026-12-05',candidates:built.candidates,planned:built.planned});
 assert.match(text,/ビットコイン　−13\.9%/);assert.match(text,/★3/);
 // A quiet bitcoin day: no crypto ★.
 // An 8% day (the old 7% rule) is not extreme: the crypto story is listed but never picked, even when judged causal.
 const calm={'2026-12-04':{...moves['2026-12-04'],crypto:{btc:{changePercent:-8.2,close:41860,previousClose:45600,threeDayPercent:-11}}}};
 const causal=async({stories})=>({by:'ai',verdicts:stories.map((_,i)=>({key:`s${i+1}`,causal:true,adjust:0,movedIndex:false,reason:{ja:'まとめ記事が理由に挙げています',en:'x'}}))});
 const quiet=await buildRedoPlan({feed,now,moves:calm,judge:causal,summarize,draft:async()=>({ja:'ビットコインの急落は暗号資産関連株に直接響きます。関連株を多く持つ人は保有比率を確かめてください。',en:'x',by:'ai'})});
 assert.equal(quiet.planned.length,0);assert.equal(quiet.candidates[0].suggested.stars,null);
 const unread=await buildRedoPlan({feed,now,moves:{'2026-12-04':{...moves['2026-12-04'],crypto:undefined}},judge:causal,summarize,draft:async()=>({ja:'x',en:'x',by:'ai'})});
 assert.equal(unread.planned.length,0,'without the bitcoin move, no crypto pick');
});
