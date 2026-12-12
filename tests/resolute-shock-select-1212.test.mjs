import test from 'node:test';
import assert from 'node:assert/strict';
import {sameEvent} from '../lib/resolute/risk-scope.ts';
import {commandsReader,redoLineIssues,redoTitleIssues,plainTitleEnding,POLITE_TITLE_END} from '../lib/resolute/shock-redo.ts';
import {buildRedoPlan,sameCompany,publishedEvent,isMarketWideStory,FALLBACK_LINES,REDO_RIZEL_INSTRUCTIONS,sameSaga,fullerStory,lowRelevance} from '../services/resolute-api/shock-redo.mjs';
import {EDITIONS,feedOf,row,summarize,judge,lineModel} from './fixtures/shock-replay-1212.mjs';

// Owner, Dec 12 (the 12/12 edition): two Micron stories; Broadcom's results again a day after the 12/11 edition carried them; a RIZEL
// line that commands the reader (「Micronの上昇を追いかけないでください」); all three single stocks although market-wide news was in the
// window. Selection fixes on the production version (its AI lines and ★ rules unchanged): (1) one story per company or event, the
// Japanese headline included; (2) never an event of the previous 3 editions; (3) a market-wide story first when the window has one;
// (4) a line that commands the reader about a stock is refused ('command') and redrafted.

/** The 12/9–12/12 editions in order, each with the previous 3 editions' published stories and lines (as runRedoBacktest passes them). */
async function replay(){
 const out=[],published=[],lines=[];const model=lineModel();
 for(const e of EDITIONS){
  const previous=published.slice(-3).flat();
  const built=await buildRedoPlan({feed:feedOf(e.stories),extra:{stories:[],wraps:[]},now:new Date(e.now),moves:e.moves?{[e.session]:e.moves}:null,judge,summarize,draft:model.draft,previous,recent:lines.slice(-9).reverse()});
  const planned=built.planned.map(p=>({p,c:built.candidates.find(c=>c.id===p.id)}));
  const window=e.stories;
  out.push({e,built,planned,previous,window});
  published.push(planned.map(({c})=>({title:c.source.title,tickers:c.source.tickers??[]})));
  for(const {p} of planned)if(p.rizel?.ja)lines.push(p.rizel.ja);
 }
 return {out,model};
}

test('(4) a line that commands the reader about a stock is refused; RIZEL\'s own view and an allocation check are not',()=>{
 for(const t of ['Micronの上昇を追いかけないでください。','マイクロンの急騰は追いかけない。','急騰した日にマイクロンを買うのは控えてください。','慌てて売らないでください。','ブロードコムに飛びつかないようにしましょう。'])
  assert.ok(commandsReader(t),t);
 for(const t of ['上がった日に追いかけないのが私の答えです。','テスラの比重が大きい人は偏りを一度確かめてください。','決めた配分と積立を崩さないでください。','長く持つ人が今日やることはありません。'])
  assert.ok(!commandsReader(t),t);
 assert.ok(redoLineIssues({ja:'マイクロンの上昇を追いかけないでください。決めた配分を一度確かめてください。'},{title:'マイクロン、メモリー価格の急騰で株価急伸',summary:'x'}).includes('command'));
 // The safe lines never command.
 for(const f of FALLBACK_LINES)for(const w of ['マイクロン','半導体','FRB'])assert.ok(!commandsReader(f(w)[0]),f(w)[0]);
 assert.match(REDO_RIZEL_INSTRUCTIONS,/Never command the reader about a stock/);
});

test('(2) the same company\'s results again within 3 editions is the same event; a new event of the company is not',()=>{
 const prev=[{title:'Broadcom beats estimates as AI revenue rises',tickers:['AVGO']}];
 assert.ok(publishedEvent(prev,{title:'Broadcom shares fall after earnings as margin outlook disappoints',tickers:['AVGO']}));
 assert.equal(publishedEvent(prev,{title:'Broadcom agrees to supply custom chips to OpenAI',tickers:['AVGO']}),null);
 assert.equal(publishedEvent(prev,{title:'Marvell raises outlook as custom chip demand grows',tickers:['MRVL']}),null);
});

test('(1) the Japanese headline names the company too: 「Memory chip stocks surge」 summarised as a Micron story is Micron',()=>{
 const a={title:'Micron stock soars as memory prices jump',tickers:['MU']},b={title:'Memory chip stocks surge on AI demand',tickers:[]};
 assert.ok(!sameCompany(a,b));assert.ok(sameCompany(a,{...b,ja:'マイクロン主導でメモリー株が急騰'}));
 assert.ok(isMarketWideStory(b));assert.ok(!isMarketWideStory({...b,ja:'マイクロン主導でメモリー株が急騰'}));
});

test('replay 12/9–12/13: none of the editions has the owner\'s failures',async()=>{
 const {out,model}=await replay();
 for(const {e,planned,previous,window} of out){
  const shown=planned.map(({c})=>({title:c.source.title,tickers:c.source.tickers??[],ja:c.ja.title}));
  const label=`${e.day}: ${shown.map(s=>s.ja).join(' | ')}`;
  assert.ok(shown.length>=1,label);
  // (1) one story per company and per event.
  for(let i=0;i<shown.length;i++)for(let j=i+1;j<shown.length;j++)assert.ok(!sameCompany(shown[i],shown[j])&&!sameEvent(shown[i],shown[j]),label);
  // (2) never an event of the previous 3 editions.
  for(const s of shown)assert.equal(publishedEvent(previous,s),null,`${label} repeats ${s.title}`);
  // (3) market-wide news first when the window has it.
  if(window.some(s=>isMarketWideStory(s)))assert.ok(isMarketWideStory(shown[0]),label);
  // (4) no line commands the reader.
  for(const {p} of planned)assert.ok(p.rizel?.ja&&!commandsReader(p.rizel.ja),`${label} line ${p.rizel?.ja}`);
 }
 const last=out.find(o=>o.e.day==='2026-12-12'),titles=last.planned.map(({c})=>c.ja.title);
 assert.equal(titles.filter(t=>/マイクロン/.test(t)).length,1,titles.join(' | '));
 assert.ok(!titles.some(t=>/ブロードコム/.test(t)),titles.join(' | '));
 assert.ok(/米国株|NY連銀/.test(titles[0]),titles.join(' | '));
 // 12/13 (owner, Dec 13): no Tesla–SpaceX saga again, the Nasdaq-100 swap (both sides) rather than Anthropic alone, no Netflix
 // World Cup rights, the Fed story first, and no headline ending in 「です」.
 const sat=out.find(o=>o.e.day==='2026-12-13'),satTitles=sat.planned.map(({c})=>c.source.title),satJa=sat.planned.map(({c})=>c.ja.title);
 assert.ok(!satTitles.some(t=>/Tesla/.test(t)),satTitles.join(' | '));
 assert.ok(satTitles.includes('Anthropic, CoreWeave swap places in Nasdaq-100 reshuffle')&&!satTitles.includes('Anthropic to join Nasdaq-100 on December 21'),satTitles.join(' | '));
 assert.ok(!satTitles.some(t=>/Netflix/.test(t)),satTitles.join(' | '));
 assert.ok(/Fed/.test(satTitles[0]),satTitles.join(' | '));
 for(const {c} of out.flatMap(o=>o.planned))assert.ok(!POLITE_TITLE_END.test(c.ja.title),c.ja.title);
 assert.equal(satJa[0],'FRB、利上げと追加引き締め示唆');
 // The commanding draft was refused and redrafted with the 'command' code.
 assert.ok(model.calls.some(a=>/REDRAFT/.test(a.instructions)&&JSON.parse(a.input).codes?.includes('command')),'redrafted for command');
});

test('Dec 13 (1): a saga of the previous 3 editions (the same companies, a deal or a legal matter) is one event at any stage, unless it moved the market at the ★4 bounds',()=>{
 const prev=[{title:'Tesla and SpaceX restart merger talks, people familiar say',tickers:['TSLA']}];
 const collapse={title:'SpaceX and Tesla merger talks collapse as Musk walks away',tickers:['TSLA']};
 assert.ok(sameSaga(prev[0],collapse));assert.ok(publishedEvent(prev,collapse));
 assert.equal(publishedEvent(prev,collapse,{strong:()=>true}),null,'a ★4 move brings it back');
 assert.equal(publishedEvent(prev,{title:'Tesla recalls 2 million vehicles over Autopilot',tickers:['TSLA']}),null,'another Tesla event is new');
 assert.ok(publishedEvent([{title:'Nvidia faces China antitrust probe',tickers:['NVDA']}],{title:'China widens Nvidia investigation to Mellanox deal terms',tickers:['NVDA']}));
});
test('Dec 13 (2): of two stories of one event, the fuller one (both sides of the Nasdaq-100 swap)',()=>{
 const one={id:'a',title:'Anthropic to join Nasdaq-100 on December 21',tickers:[]},both={id:'b',title:'Anthropic, CoreWeave swap places in Nasdaq-100 reshuffle',tickers:['CRWV']};
 assert.ok(fullerStory(one,both));assert.ok(!fullerStory(both,one));
 assert.ok(!fullerStory({id:'n',title:'Nvidia shares plunge after disclosing material weaknesses',tickers:['NVDA']},{id:'s',title:'S&P 500: Tesla and Nvidia losses extend selloff as Fed decision nears',tickers:['TSLA','NVDA']}),'12/8: a market piece naming two companies is not a fuller Nvidia story');
});
test('Dec 13 (3): a sports or entertainment deal is not a tech-market story; a tech one is',()=>{
 assert.ok(lowRelevance({title:'Netflix pays $3.5 billion for World Cup streaming rights'}));
 assert.ok(!lowRelevance({title:'Netflix shares fall after subscriber growth slows'}));
 assert.ok(!lowRelevance({title:'Nvidia AI chips to power World Cup broadcast analytics'}));
});
test('Dec 13 (4): a headline never ends politely; fixed by rule (「示唆です」→「示唆」), else the \'polite\' code',()=>{
 assert.equal(plainTitleEnding('FRB、利上げと追加引き締め示唆です'),'FRB、利上げと追加引き締め示唆');
 assert.equal(plainTitleEnding('エヌビディア、株価が上昇しました'),'エヌビディア、株価が上昇');
 assert.deepEqual(redoTitleIssues('FRB、利上げと追加引き締め示唆です'),['polite']);
 assert.deepEqual(redoTitleIssues('FRB、利上げと追加引き締め示唆'),[]);
});
test('Dec 13 (4): a weekend edition plans its market-wide story first without session numbers (the Fed story failed \'no-numbers\')',async()=>{
 const judgeWall=async({stories})=>({by:'ai',verdicts:stories.map((s,i)=>({key:`s${i+1}`,causal:/Wall Street/.test(s.title),adjust:0,movedIndex:false,rehash:false,eventDate:'',reason:{ja:'まとめ記事が挙げています',en:'x'}}))});
 const stories=[row('Anthropic, CoreWeave swap places in Nasdaq-100 reshuffle','2026-12-12T01:43:00.000Z',{tickers:['CRWV']}),
  row('Microsoft signs AI cloud deal with OpenAI','2026-12-12T03:30:00.000Z',{tickers:['MSFT'],lane:'company'}),
  row('Nvidia faces China antitrust probe over Mellanox deal','2026-12-12T03:00:00.000Z',{tickers:['NVDA'],lane:'company'}),
  row('SpaceX and Tesla merger talks collapse as Musk walks away','2026-12-12T06:00:00.000Z',{tickers:['TSLA'],lane:'company'}),
  row('Wall Street weighs the outlook for 2027','2026-12-12T04:00:00.000Z')];
 const logs=[];
 const b=await buildRedoPlan({feed:feedOf(stories),extra:{stories:[],wraps:[]},now:new Date('2026-12-12T16:00:00Z'),moves:null,judge:judgeWall,summarize,draft:lineModel().draft,log:l=>logs.push(JSON.parse(l))});
 const titles=b.planned.map(p=>b.candidates.find(c=>c.id===p.id).source.title);
 assert.equal(titles[0],'Wall Street weighs the outlook for 2027',titles.join(' | '));
 assert.ok(!logs.some(l=>l.event==='RIZEL_REDO_GATE'&&l.marketFirst&&l.codes.includes('no-numbers')));
 assert.equal(logs.find(l=>l.event==='RIZEL_SHOCK_MARKET_FIRST')?.state,'planned');
 assert.ok(b.planned[0].unmeasured);
});
