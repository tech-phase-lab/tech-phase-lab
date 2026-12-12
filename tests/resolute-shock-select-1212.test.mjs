import test from 'node:test';
import assert from 'node:assert/strict';
import {sameEvent} from '../lib/resolute/risk-scope.ts';
import {commandsReader,redoLineIssues} from '../lib/resolute/shock-redo.ts';
import {buildRedoPlan,sameCompany,publishedEvent,isMarketWideStory,FALLBACK_LINES,REDO_RIZEL_INSTRUCTIONS} from '../services/resolute-api/shock-redo.mjs';
import {EDITIONS,feedOf,summarize,judge,lineModel} from './fixtures/shock-replay-1212.mjs';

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
  const built=await buildRedoPlan({feed:feedOf(e.stories),extra:{stories:[],wraps:[]},now:new Date(e.now),moves:{[e.session]:e.moves},judge,summarize,draft:model.draft,previous,recent:lines.slice(-9).reverse()});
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

test('replay 12/9–12/12: none of the editions has the owner\'s failures',async()=>{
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
 const last=out.at(-1),titles=last.planned.map(({c})=>c.ja.title);
 assert.equal(titles.filter(t=>/マイクロン/.test(t)).length,1,titles.join(' | '));
 assert.ok(!titles.some(t=>/ブロードコム/.test(t)),titles.join(' | '));
 assert.ok(/米国株|NY連銀/.test(titles[0]),titles.join(' | '));
 // The commanding draft was refused and redrafted with the 'command' code.
 assert.ok(model.calls.some(a=>/REDRAFT/.test(a.instructions)&&JSON.parse(a.input).codes?.includes('command')),'redrafted for command');
});
